"""
Smart silent live-data scanner & GitHub pusher.
- Runs full 3-engine US market scan + Buy Opportunity recommendations (76 ETFs + 260+ stocks + SEC dilution)
- Preserves rolling 72-entry scan_history.json from origin/live-data
- Pushes lightweight single-commit JSON snapshot straight to origin/live-data (zero Pages rebuild, zero CDN cache)
- Smart cadence with --smart flag:
    * US Pre-market / Regular / After-hours (Mon-Fri 04:00-20:00 ET): pushes every run (30 min task interval)
    * Off-hours / Weekend: skips if last successful push was < 55 minutes ago (effective 60 min cadence)
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LOG_PATH = ROOT / "data" / "hourly_push.log"
STAMP_PATH = ROOT / "data" / "last_push_ts.json"


def _log(msg: str) -> None:
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    if sys.stdout is not None:
        try:
            print(line, flush=True)
        except Exception:
            pass
    try:
        # Keep log under ~200 KB
        if LOG_PATH.exists() and LOG_PATH.stat().st_size > 200_000:
            old = LOG_PATH.read_text(encoding="utf-8", errors="ignore").splitlines()[-200:]
            LOG_PATH.write_text("\n".join(old) + "\n", encoding="utf-8")
        with open(LOG_PATH, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def _should_run_now(smart: bool) -> bool:
    if not smart:
        return True
    try:
        sys.path.insert(0, str(ROOT))
        from engine.market_data import get_us_market_session

        sess = get_us_market_session()["session"]
        # Active trading / extended hours -> run every 30 min
        min_gap_sec = 25 * 60 if sess in ("PRE_MARKET", "REGULAR", "AFTER_HOURS") else 55 * 60
        if STAMP_PATH.exists():
            last_ts = float(json.loads(STAMP_PATH.read_text(encoding="utf-8")).get("epoch", 0))
            elapsed = time.time() - last_ts
            if elapsed < min_gap_sec:
                _log(f"SKIP ({sess}): last push was {int(elapsed // 60)}m ago (< {int(min_gap_sec // 60)}m cadence).")
                return False
    except Exception:
        pass
    return True


def _run(cmd, cwd=None, check=True, timeout=180):
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return subprocess.run(
        cmd,
        cwd=str(cwd or ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=check,
        creationflags=creationflags,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--smart", action="store_true", help="30m during US active hours, 60m during closed hours")
    parser.add_argument("--event", type=str, default="local_hourly_push")
    args = parser.parse_args()

    if not _should_run_now(args.smart):
        return 0

    t0 = time.time()
    _log("=== START full-market 3-engine scan & live-data push ===")

    # 1. Run full live scan
    res_scan = _run([sys.executable, str(ROOT / "cli.py"), "scan-all", "--expand-finviz", "--force"], check=False, timeout=240)
    if res_scan.returncode != 0:
        _log(f"ERROR: scan-all failed (rc={res_scan.returncode}): {res_scan.stderr[-300:]}")
        return 1

    # 2. Fetch existing live-data scan_history.json (best-effort)
    origin_res = _run(["git", "remote", "get-url", "origin"], check=False, timeout=15)
    origin_url = origin_res.stdout.strip()
    if not origin_url:
        _log("ERROR: git remote origin not configured.")
        return 1

    tmp_dir = Path(tempfile.mkdtemp(prefix="us_stock_livedata_"))
    bundle_dir = tmp_dir / "bundle"
    prev_hist = tmp_dir / "prev_history.json"
    prev_led = tmp_dir / "prev_ledger.json"
    try:
        _run(["git", "-c", "http.sslBackend=openssl", "fetch", "origin", "live-data", "--depth=1"], check=False, timeout=45)
        show_res = _run(["git", "show", "origin/live-data:scan_history.json"], check=False, timeout=15)
        has_prev = show_res.returncode == 0 and show_res.stdout.strip().startswith("{")
        if has_prev:
            prev_hist.write_text(show_res.stdout, encoding="utf-8")

        led_res = _run(["git", "show", "origin/live-data:signal_ledger.json"], check=False, timeout=15)
        has_led = led_res.returncode == 0 and led_res.stdout.strip().startswith("{")
        if has_led:
            prev_led.write_text(led_res.stdout, encoding="utf-8")

        # 3. Build data-only bundle with rolling 72-entry history + forward signal audit ledger
        sys.path.insert(0, str(ROOT))
        from build_pages import build_pages

        build_pages(
            bundle_dir,
            data_only=True,
            prev_history=prev_hist if has_prev else None,
            prev_ledger=prev_led if has_led else None,
            event_override=args.event,
            record_history=True,
        )

        # Optional Telegram / Discord push if user configured env vars locally
        _run(
            [sys.executable, str(ROOT / "cli.py"), "notify", "--prev-history", str(prev_hist if has_prev else "")],
            check=False,
            timeout=25,
        )

        # 4. Push single-commit orphan branch to origin/live-data
        _run(["git", "init", "-b", "live-data"], cwd=bundle_dir, timeout=15)
        _run(["git", "config", "http.sslBackend", "openssl"], cwd=bundle_dir, timeout=10)
        _run(["git", "config", "user.name", "US-Stock-Trader"], cwd=bundle_dir, timeout=10)
        _run(["git", "config", "user.email", "trader@users.noreply.github.com"], cwd=bundle_dir, timeout=10)
        _run(["git", "add", "."], cwd=bundle_dir, timeout=15)
        stamp_utc = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        _run(["git", "commit", "-m", f"chore(data): auto live push {stamp_utc}"], cwd=bundle_dir, timeout=20)
        push_res = _run(["git", "push", "--force", origin_url, "live-data"], cwd=bundle_dir, check=False, timeout=90)
        if push_res.returncode != 0:
            _log(f"ERROR: git push failed: {push_res.stderr[-300:]}")
            return 1

        STAMP_PATH.write_text(
            json.dumps({"epoch": time.time(), "utc": stamp_utc}, indent=2),
            encoding="utf-8",
        )
        elapsed = round(time.time() - t0, 1)
        _log(f"=== SUCCESS pushed live-data ({stamp_utc}) in {elapsed}s ===")
        return 0
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
