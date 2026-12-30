"""Attach a real sector from the project universe or Finviz public classifications."""

from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

import requests
from bs4 import BeautifulSoup

from .config_manager import CACHE_DIR, ensure_dirs, load_stock_universe
from .market_data import DEFAULT_HEADERS

PLACEHOLDER_SECTORS = {
    "",
    "MKT",
    "SPY",
    "US",
    "CUSTOM",
    "FINVIZ",
    "UNKNOWN",
}

CACHE_PATH = CACHE_DIR / "finviz_sector_classifications.json"
CACHE_TTL_SEC = 7 * 24 * 3600


def is_placeholder_sector(value: Any) -> bool:
    raw = str(value or "").strip().upper()
    if not raw or raw in PLACEHOLDER_SECTORS or raw.startswith("SEC:"):
        return True
    return False


def _load_cache() -> Dict[str, Any]:
    if not CACHE_PATH.exists():
        return {}
    try:
        with open(CACHE_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_cache(data: Dict[str, Any]) -> None:
    ensure_dirs()
    try:
        with open(CACHE_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception:
        pass


def parse_finviz_quote_classification(html: str) -> Optional[Dict[str, str]]:
    soup = BeautifulSoup(html or "", "lxml")
    sector = ""
    industry = ""
    for anchor in soup.select("a.quote-header_category"):
        href = str(anchor.get("href") or "")
        title = str(anchor.get("title") or anchor.get_text(strip=True) or "").strip()
        if "f=sec_" in href and title:
            sector = title
        elif "f=industry_" in href and title:
            industry = title
    if not sector:
        return None
    return {"sector": sector, "industry": industry, "source": "finviz"}


def fetch_finviz_classification(symbol: str, timeout: int = 12) -> Optional[Dict[str, str]]:
    sym = str(symbol or "").strip().upper()
    if not sym:
        return None
    try:
        resp = requests.get(
            f"https://finviz.com/quote.ashx?t={sym}",
            headers=DEFAULT_HEADERS,
            timeout=timeout,
        )
        if resp.status_code != 200:
            return None
        return parse_finviz_quote_classification(resp.text)
    except Exception:
        return None


def classify_symbols(symbols: Iterable[str], max_workers: int = 6) -> Dict[str, Dict[str, str]]:
    wanted = [str(s).strip().upper() for s in symbols if str(s).strip()]
    cache = _load_cache()
    now = time.time()
    out: Dict[str, Dict[str, str]] = {}
    missing = []
    for sym in dict.fromkeys(wanted):
        row = cache.get(sym) if isinstance(cache.get(sym), dict) else None
        fetched_at = float(row.get("fetched_at") or 0) if row else 0
        if row and row.get("sector") and (now - fetched_at) < CACHE_TTL_SEC:
            out[sym] = {
                "sector": str(row["sector"]),
                "industry": str(row.get("industry") or ""),
                "source": str(row.get("source") or "finviz"),
            }
        else:
            missing.append(sym)

    if missing:
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futs = {pool.submit(fetch_finviz_classification, sym): sym for sym in missing}
            for fut in as_completed(futs):
                sym = futs[fut]
                try:
                    info = fut.result()
                except Exception:
                    info = None
                if not info:
                    continue
                out[sym] = info
                cache[sym] = {**info, "fetched_at": now}
        _save_cache(cache)
    return out


def universe_sector_map() -> Dict[str, Dict[str, str]]:
    out: Dict[str, Dict[str, str]] = {}
    for row in load_stock_universe():
        sym = str(row.get("symbol") or "").strip().upper()
        sector_etf = str(row.get("sector_etf") or "").strip().upper()
        broad = str(row.get("broad_sector") or "").strip().upper()
        if not sym or is_placeholder_sector(sector_etf):
            continue
        out[sym] = {
            "sector_etf": sector_etf,
            "broad_sector": "" if is_placeholder_sector(broad) else broad,
            "theme": str(row.get("theme") or ""),
            "source": "universe",
        }
    return out


def apply_classification(target: Dict[str, Any], info: Optional[Dict[str, str]]) -> None:
    if not info:
        return
    if info.get("sector"):
        target["sector_name"] = info["sector"]
    if info.get("industry"):
        target["industry"] = info["industry"]
    if info.get("source"):
        target["sector_source"] = info["source"]


def enrich_rows_with_public_sectors(rows: Iterable[Dict[str, Any]]) -> None:
    pending = []
    universe = universe_sector_map()
    for row in rows:
        if not isinstance(row, dict):
            continue
        sym = str(row.get("symbol") or "").strip().upper()
        if not sym:
            continue
        known = universe.get(sym)
        if known:
            if is_placeholder_sector(row.get("sector_etf")):
                row["sector_etf"] = known["sector_etf"]
            if is_placeholder_sector(row.get("broad_sector")) and known.get("broad_sector"):
                row["broad_sector"] = known["broad_sector"]
            row["sector_source"] = "universe"
            continue
        if is_placeholder_sector(row.get("sector_etf")) and is_placeholder_sector(row.get("sector_name")):
            pending.append(sym)
    classified = classify_symbols(pending) if pending else {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        sym = str(row.get("symbol") or "").strip().upper()
        if row.get("sector_name") or not is_placeholder_sector(row.get("sector_etf")):
            continue
        apply_classification(row, classified.get(sym))


def classification_snapshot(symbols: Iterable[str]) -> Dict[str, Any]:
    universe = universe_sector_map()
    public = classify_symbols([s for s in symbols if str(s).strip().upper() not in universe])
    merged: Dict[str, Any] = {}
    for sym, info in universe.items():
        merged[sym] = info
    for sym, info in public.items():
        merged[sym] = info
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "universe+finviz",
        "symbols": merged,
    }
