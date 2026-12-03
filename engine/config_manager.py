import json
from pathlib import Path
from typing import Any, Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
CACHE_DIR = DATA_DIR / "cache"
RESULTS_DIR = DATA_DIR / "scan_results"
CONFIG_PATH = ROOT_DIR / "config.json"
ETF_UNIVERSE_PATH = DATA_DIR / "etf_universe.json"
STOCK_UNIVERSE_PATH = DATA_DIR / "stock_universe.json"


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)


def load_config() -> Dict[str, Any]:
    ensure_dirs()
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    return cfg


def save_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    ensure_dirs()
    acct = cfg.get("account", {})
    total = float(acct.get("total_equity_usd", 100000))
    core_pct = float(acct.get("core_swing_allocation_pct", 85.0))
    small_pct = round(100.0 - core_pct, 2)
    acct["smallcap_allocation_pct"] = small_pct
    acct["core_swing_equity_usd"] = round(total * core_pct / 100.0, 2)
    acct["smallcap_equity_usd"] = round(total * small_pct / 100.0, 2)
    cfg["account"] = acct
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)
    return cfg


def load_etf_universe() -> Dict[str, Any]:
    with open(ETF_UNIVERSE_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def load_stock_universe() -> List[Dict[str, Any]]:
    with open(STOCK_UNIVERSE_PATH, "r", encoding="utf-8") as f:
        return json.load(f).get("stocks", [])
