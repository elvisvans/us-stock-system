import argparse
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
RESULTS_DIR = ROOT / "data" / "scan_results"
CONFIG_PATH = ROOT / "config.json"

DATA_FILES = [
    "deemer_etf_latest.json",
    "minervini_vcp_latest.json",
    "smallcap_radar_latest.json",
    "buy_opportunities_latest.json",
    "macro_desk_latest.json",
    "portfolio_technicals_latest.json",
]


def _load_json(path: Path) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def _update_scan_history(
    prev_history_path: Optional[Path],
    now_iso: str,
    event_name: str,
    etf: Optional[Dict[str, Any]],
    vcp: Optional[Dict[str, Any]],
    buy_ops: Optional[Dict[str, Any]],
    max_entries: int = 72,
) -> Dict[str, Any]:
    runs: List[Dict[str, Any]] = []
    if prev_history_path and prev_history_path.exists():
        try:
            old = json.loads(prev_history_path.read_text(encoding="utf-8"))
            if isinstance(old, dict):
                runs = list(old.get("runs", []))
            elif isinstance(old, list):
                runs = list(old)
        except Exception:
            runs = []

    regime = (etf or {}).get("regime") or {}
    posture = (buy_ops or {}).get("posture") or {}
    counts = (buy_ops or {}).get("counts") or {}
    top_picks = [p["symbol"] for p in (buy_ops or {}).get("top_picks", [])[:4]]
    top_sectors = posture.get("top_sectors") or [s["symbol"] for s in (etf or {}).get("top_sectors", [])[:3]]

    entry = {
        "scanned_at": now_iso,
        "event": event_name,
        "session": ((buy_ops or {}).get("market_session") or {}).get("session", ""),
        "data_as_of": (etf or {}).get("data_as_of", ""),
        "spy_price": posture.get("spy_price"),
        "spy_1d": posture.get("spy_1d"),
        "regime_light": regime.get("light", ""),
        "regime_score": regime.get("score"),
        "stocks_scanned": (vcp or {}).get("total_scanned", 0),
        "buy_ideas": counts.get("total_buy_ideas", 0),
        "vcp_buys": counts.get("vcp_buys", 0),
        "smallcap_buys": counts.get("smallcap_buys", 0),
        "top_sectors": top_sectors[:3],
        "top_picks": top_picks,
    }
    runs.insert(0, entry)
    return {"updated_at": now_iso, "runs": runs[:max_entries]}


def _write_data_bundle(
    data_out: Path,
    prev_history_path: Optional[Path] = None,
    prev_ledger_path: Optional[Path] = None,
    event_override: Optional[str] = None,
    record_history: bool = True,
) -> None:
    data_out.mkdir(parents=True, exist_ok=True)
    copied = []
    for fname in DATA_FILES:
        src = RESULTS_DIR / fname
        if src.exists():
            shutil.copy2(src, data_out / fname)
            copied.append(fname)

    # Write sanitized default config (never expose personal equity balances publicly)
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    cfg["account"]["total_equity_usd"] = 100000
    cfg["account"]["core_swing_allocation_pct"] = 85.0
    cfg["account"]["core_swing_equity_usd"] = 85000
    cfg["account"]["smallcap_allocation_pct"] = 15.0
    cfg["account"]["smallcap_equity_usd"] = 15000
    with open(data_out / "config.default.json", "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)

    now_iso = datetime.now(timezone.utc).isoformat()
    event_name = event_override or os.environ.get("GITHUB_EVENT_NAME", "local_build")

    if record_history:
        etf = _load_json(RESULTS_DIR / "deemer_etf_latest.json")
        vcp = _load_json(RESULTS_DIR / "minervini_vcp_latest.json")
        buy_ops = _load_json(RESULTS_DIR / "buy_opportunities_latest.json")
        hist = _update_scan_history(prev_history_path, now_iso, event_name, etf, vcp, buy_ops)
        (data_out / "scan_history.json").write_text(
            json.dumps(hist, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        copied.append("scan_history.json")
    elif prev_history_path and prev_history_path.exists():
        shutil.copy2(prev_history_path, data_out / "scan_history.json")
        copied.append("scan_history.json")
    else:
        (data_out / "scan_history.json").write_text(
            json.dumps({"updated_at": now_iso, "runs": []}, indent=2), encoding="utf-8"
        )
        copied.append("scan_history.json")

    # Forward Signal Audit Ledger (rolling real daily recommendations + T+1/5/10/20 backfill)
    local_ledger = RESULTS_DIR / "signal_ledger.json"
    if record_history and prev_ledger_path and prev_ledger_path.exists():
        try:
            from engine.signal_audit import update_signal_ledger
            buy_ops_l = _load_json(RESULTS_DIR / "buy_opportunities_latest.json")
            led = update_signal_ledger(buy_ops_l, prev_ledger_path=prev_ledger_path, fetch_prices=True)
            (data_out / "signal_ledger.json").write_text(
                json.dumps(led, indent=2, ensure_ascii=False), encoding="utf-8"
            )
            copied.append("signal_ledger.json")
        except Exception:
            shutil.copy2(prev_ledger_path, data_out / "signal_ledger.json")
            copied.append("signal_ledger.json")
    elif local_ledger.exists():
        shutil.copy2(local_ledger, data_out / "signal_ledger.json")
        copied.append("signal_ledger.json")
    elif prev_ledger_path and prev_ledger_path.exists():
        shutil.copy2(prev_ledger_path, data_out / "signal_ledger.json")
        copied.append("signal_ledger.json")
    else:
        (data_out / "signal_ledger.json").write_text(
            json.dumps({"updated_at": now_iso, "total_signals": 0, "trading_days_logged": 0, "by_engine": [], "signals": []}, indent=2),
            encoding="utf-8",
        )
        copied.append("signal_ledger.json")

    repo = os.environ.get("GITHUB_REPOSITORY", "elvisvans/us-stock-system")
    manifest = {
        "deployed_at": now_iso,
        "github_repository": repo,
        "workflow_file": "hourly_scan.yml",
        "data_branch": "live-data",
        "github_event": event_name,
        "github_run_id": os.environ.get("GITHUB_RUN_ID", ""),
        "files": copied,
    }
    with open(data_out / "manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)


def build_pages(
    out_dir: Path,
    data_only: bool = False,
    prev_history: Optional[Path] = None,
    prev_ledger: Optional[Path] = None,
    event_override: Optional[str] = None,
    record_history: bool = True,
) -> None:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    if data_only:
        _write_data_bundle(
            out_dir,
            prev_history_path=prev_history,
            prev_ledger_path=prev_ledger,
            event_override=event_override,
            record_history=record_history,
        )
        print(f"Built live-data JSON bundle at: {out_dir}")
        return

    for fname in ["index.html", "styles.css", "i18n.js", "app.js"]:
        shutil.copy2(WEB_DIR / fname, out_dir / fname)

    _write_data_bundle(
        out_dir / "data",
        prev_history_path=prev_history,
        prev_ledger_path=prev_ledger,
        event_override=event_override,
        record_history=record_history,
    )
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    print(f"Built GitHub Pages bundle at: {out_dir}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build static GitHub Pages or live-data bundle")
    parser.add_argument("--out", type=str, default="_site")
    parser.add_argument("--data-only", action="store_true", help="Only write JSON data files (for live-data branch)")
    parser.add_argument("--prev-history", type=str, default="", help="Path to existing scan_history.json to append")
    parser.add_argument("--prev-ledger", type=str, default="", help="Path to existing signal_ledger.json to update")
    parser.add_argument("--event", type=str, default="", help="Override event label in manifest/history")
    parser.add_argument("--no-history", action="store_true", help="Do not append a new scan_history row")
    args = parser.parse_args()
    prev_p = Path(args.prev_history) if args.prev_history else None
    prev_l = Path(args.prev_ledger) if args.prev_ledger else None
    build_pages(
        ROOT / args.out,
        data_only=args.data_only,
        prev_history=prev_p,
        prev_ledger=prev_l,
        event_override=args.event or None,
        record_history=not args.no_history,
    )
