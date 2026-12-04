import argparse
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
RESULTS_DIR = ROOT / "data" / "scan_results"
CONFIG_PATH = ROOT / "config.json"


def build_pages(out_dir: Path) -> None:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    data_out = out_dir / "data"
    data_out.mkdir(parents=True, exist_ok=True)

    # Copy static frontend assets
    for fname in ["index.html", "styles.css", "app.js"]:
        shutil.copy2(WEB_DIR / fname, out_dir / fname)

    # Copy latest scan JSON snapshots
    copied = []
    for fname in [
        "deemer_etf_latest.json",
        "minervini_vcp_latest.json",
        "smallcap_radar_latest.json",
    ]:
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

    # Write deployment manifest with exact UTC timestamp & repository metadata
    repo = os.environ.get("GITHUB_REPOSITORY", "elvisvans/us-stock-system")
    manifest = {
        "deployed_at": datetime.now(timezone.utc).isoformat(),
        "github_repository": repo,
        "workflow_file": "deploy_and_refresh.yml",
        "github_event": os.environ.get("GITHUB_EVENT_NAME", "local_build"),
        "github_run_id": os.environ.get("GITHUB_RUN_ID", ""),
        "files": copied,
    }
    with open(data_out / "manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    # Disable Jekyll on GitHub Pages
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    print(f"Built GitHub Pages bundle at: {out_dir}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build static GitHub Pages bundle")
    parser.add_argument("--out", type=str, default="_site")
    args = parser.parse_args()
    build_pages(ROOT / args.out)
