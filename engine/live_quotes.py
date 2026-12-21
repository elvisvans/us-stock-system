"""Build a public, secret-free live quote snapshot from read-only Futu quotes.

The GitHub Actions publisher uses this module with FUTU_APP_KEY / FUTU_PRIVATE_KEY
from the environment. The public JSON contains only prices and session metadata.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from .futu_overnight import (
    VALID_US_SYMBOL_RE,
    _clean_us_symbols,
    fetch_futu_us_overnight_rank,
    fetch_futu_us_snapshots,
    has_futu_credentials,
)
from .market_data import get_us_market_session

PUBLIC_QUOTE_FIELDS = (
    "price",
    "change_pct",
    "session",
    "price_kind",
    "prev_close",
    "last_price",
    "pre_price",
    "pre_change_pct",
    "after_price",
    "after_change_pct",
    "overnight_price",
    "overnight_change_pct",
)
PUBLIC_PAYLOAD_FIELDS = (
    "updated_at",
    "quoted_at",
    "session",
    "interval_sec",
    "source",
    "status",
    "quote_count",
    "quotes",
)
SECRET_MARKERS = (
    "BEGIN PRIVATE KEY",
    "BEGIN RSA PRIVATE KEY",
    "BEGIN OPENSSH PRIVATE KEY",
    "FUTU_APP_KEY",
    "FUTU_PRIVATE_KEY",
    "X-Api-Key",
    "Authorization",
)
DEFAULT_INDEX_SYMBOLS = ("SPY", "QQQ", "IWM", "DIA")
QUOTE_INTERVAL_SEC = 20
SCAN_JSON_FILES = (
    "buy_opportunities_latest.json",
    "minervini_vcp_latest.json",
    "deemer_etf_latest.json",
    "smallcap_radar_latest.json",
    "macro_desk_latest.json",
    "portfolio_technicals_latest.json",
)


def _now_iso(now: Optional[datetime] = None) -> str:
    ts = now or datetime.now(timezone.utc)
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return ts.astimezone(timezone.utc).isoformat()


def _positive_price(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if num != num or num <= 0:
        return None
    return num


def _optional_float(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if num != num:
        return None
    return num


def _load_json(path: Path) -> Any:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _walk_symbols(obj: Any, out: set[str]) -> None:
    if isinstance(obj, dict):
        raw = obj.get("symbol")
        if isinstance(raw, str):
            sym = raw.strip().upper()
            if VALID_US_SYMBOL_RE.fullmatch(sym):
                out.add(sym)
        tickers = obj.get("tickers")
        if isinstance(tickers, list):
            for item in tickers:
                if isinstance(item, str):
                    sym = item.strip().upper()
                    if VALID_US_SYMBOL_RE.fullmatch(sym):
                        out.add(sym)
        discovered = obj.get("discovered_tickers")
        if isinstance(discovered, list):
            for item in discovered:
                if isinstance(item, str):
                    sym = item.strip().upper()
                    if VALID_US_SYMBOL_RE.fullmatch(sym):
                        out.add(sym)
        for value in obj.values():
            _walk_symbols(value, out)
    elif isinstance(obj, list):
        for item in obj:
            _walk_symbols(item, out)


def collect_public_quote_symbols(
    data_dir: Optional[Path] = None,
    universe_dir: Optional[Path] = None,
    extra_symbols: Optional[Iterable[str]] = None,
) -> List[str]:
    """Collect symbols whose prices can appear on the public dashboard."""
    found: set[str] = set(DEFAULT_INDEX_SYMBOLS)
    if extra_symbols:
        found.update(_clean_us_symbols(extra_symbols))

    if universe_dir:
        stocks = _load_json(universe_dir / "stock_universe.json") or {}
        for row in stocks.get("stocks") or []:
            if isinstance(row, dict):
                found.update(_clean_us_symbols([row.get("symbol")]))
                found.update(_clean_us_symbols([row.get("sector_etf"), row.get("broad_sector")]))
        etfs = _load_json(universe_dir / "etf_universe.json") or {}
        for row in etfs.get("etfs") or []:
            if isinstance(row, dict):
                found.update(_clean_us_symbols([row.get("symbol")]))
        proxies = ((etfs.get("meta") or {}).get("breadth_proxies") or {})
        if isinstance(proxies, dict):
            found.update(_clean_us_symbols(proxies.values()))

    if data_dir:
        for name in SCAN_JSON_FILES:
            _walk_symbols(_load_json(data_dir / name), found)

    return _clean_us_symbols(sorted(found))


def select_session_quote(snapshot: Dict[str, Any], session_code: str) -> Optional[Dict[str, Any]]:
    """Pick the current session price when Futu provides it; otherwise last price."""
    if not isinstance(snapshot, dict):
        return None
    last_price = _positive_price(snapshot.get("price") if snapshot.get("price") is not None else snapshot.get("last_price"))
    pre_price = _positive_price(snapshot.get("pre_price"))
    after_price = _positive_price(snapshot.get("after_price"))
    overnight_price = _positive_price(snapshot.get("overnight_price"))
    prev_close = _positive_price(snapshot.get("prev_close"))

    session = (session_code or "").upper()
    price = None
    change_pct = None
    price_kind = "last"
    if session in {"PRE", "PRE_MARKET"} and pre_price is not None:
        price = pre_price
        change_pct = _optional_float(snapshot.get("pre_change_pct"))
        price_kind = "premarket"
    elif session in {"POST", "AFTER_HOURS"} and after_price is not None:
        price = after_price
        change_pct = _optional_float(snapshot.get("after_change_pct"))
        price_kind = "afterhours"
    elif session == "OVERNIGHT" and overnight_price is not None:
        price = overnight_price
        change_pct = _optional_float(snapshot.get("overnight_change_pct"))
        price_kind = "overnight"
    elif last_price is not None:
        price = last_price
        change_pct = _optional_float(snapshot.get("change_pct"))
        price_kind = "last"

    if price is None:
        return None
    if change_pct is None and prev_close:
        change_pct = round(((price / prev_close) - 1.0) * 100.0, 2)

    return {
        "price": round(price, 4),
        "change_pct": None if change_pct is None else round(float(change_pct), 2),
        "session": session or "UNKNOWN",
        "price_kind": price_kind,
        "prev_close": prev_close,
        "last_price": last_price,
        "pre_price": pre_price,
        "pre_change_pct": _optional_float(snapshot.get("pre_change_pct")),
        "after_price": after_price,
        "after_change_pct": _optional_float(snapshot.get("after_change_pct")),
        "overnight_price": overnight_price,
        "overnight_change_pct": _optional_float(snapshot.get("overnight_change_pct")),
    }


def sanitize_quote_row(row: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(row, dict):
        return None
    price = _positive_price(row.get("price"))
    if price is None:
        return None
    clean = {"price": round(price, 4)}
    for key in PUBLIC_QUOTE_FIELDS:
        if key == "price":
            continue
        if key not in row:
            continue
        if key in {"session", "price_kind"}:
            val = str(row.get(key) or "").strip()
            if val:
                clean[key] = val
            continue
        num = _optional_float(row.get(key))
        if key.endswith("price") or key == "prev_close" or key == "last_price":
            pos = _positive_price(row.get(key))
            if pos is not None:
                clean[key] = round(pos, 4)
        elif num is not None:
            clean[key] = round(num, 2)
    return clean


def merge_quote_maps(
    previous: Optional[Dict[str, Any]],
    incoming: Optional[Dict[str, Any]],
) -> Dict[str, Dict[str, Any]]:
    """Keep last known prices for symbols missing from a partial or failed refresh."""
    merged: Dict[str, Dict[str, Any]] = {}
    prev_quotes = {}
    if isinstance(previous, dict):
        raw_prev = previous.get("quotes") if isinstance(previous.get("quotes"), dict) else previous
        if isinstance(raw_prev, dict):
            prev_quotes = raw_prev
    for sym, row in prev_quotes.items():
        clean_sym = str(sym or "").strip().upper()
        clean_row = sanitize_quote_row(row)
        if clean_sym and VALID_US_SYMBOL_RE.fullmatch(clean_sym) and clean_row:
            merged[clean_sym] = clean_row
    if isinstance(incoming, dict):
        for sym, row in incoming.items():
            clean_sym = str(sym or "").strip().upper()
            clean_row = sanitize_quote_row(row)
            if clean_sym and VALID_US_SYMBOL_RE.fullmatch(clean_sym) and clean_row:
                merged[clean_sym] = clean_row
    return merged


def public_payload_contains_secrets(payload: Any) -> bool:
    try:
        blob = json.dumps(payload, ensure_ascii=False)
    except Exception:
        blob = str(payload)
    return any(marker.lower() in blob.lower() for marker in SECRET_MARKERS)


def build_public_quotes_payload(
    quotes: Dict[str, Dict[str, Any]],
    session_code: str,
    status: str,
    quoted_at: Optional[str],
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    clean_quotes = merge_quote_maps(None, quotes)
    payload = {
        "updated_at": _now_iso(now),
        "quoted_at": quoted_at,
        "session": session_code,
        "interval_sec": QUOTE_INTERVAL_SEC,
        "source": "Futu OpenAPI",
        "status": status,
        "quote_count": len(clean_quotes),
        "quotes": clean_quotes,
    }
    if public_payload_contains_secrets(payload):
        raise RuntimeError("refusing_to_publish_secret_markers")
    return payload


def refresh_public_quotes(
    symbols: Sequence[str],
    previous_payload: Optional[Dict[str, Any]] = None,
    session_code: Optional[str] = None,
    snapshot_fetcher=None,
    overnight_fetcher=None,
    now: Optional[datetime] = None,
) -> Tuple[Dict[str, Any], str]:
    """Fetch read-only quotes and merge them onto the previous public snapshot.

    On failure, previous prices are preserved. No prices are invented.
    """
    session = session_code or (get_us_market_session(now).get("session") or "UNKNOWN")
    prev = previous_payload if isinstance(previous_payload, dict) else {}
    prev_quoted_at = prev.get("quoted_at") if isinstance(prev, dict) else None

    if snapshot_fetcher is None and not has_futu_credentials():
        kept = merge_quote_maps(prev, None)
        status = "kept_previous" if kept else "no_credentials"
        payload = build_public_quotes_payload(kept, session, status, prev_quoted_at, now=now)
        return payload, status

    snap_fn = snapshot_fetcher or fetch_futu_us_snapshots
    try:
        snaps, snap_status = snap_fn(symbols)
    except Exception:
        snaps, snap_status = {}, "request_error"

    incoming: Dict[str, Dict[str, Any]] = {}
    if isinstance(snaps, dict):
        for sym, snap in snaps.items():
            selected = select_session_quote(snap if isinstance(snap, dict) else {}, session)
            if selected:
                incoming[str(sym).upper()] = selected

    if session == "OVERNIGHT":
        ov_fn = overnight_fetcher or fetch_futu_us_overnight_rank
        try:
            rows, _ov_status = ov_fn(page_size=50)
        except Exception:
            rows = []
        for row in rows or []:
            if not isinstance(row, dict):
                continue
            sym = str(row.get("symbol") or "").strip().upper()
            px = _positive_price(row.get("overnight_price") if row.get("overnight_price") is not None else row.get("price"))
            if not sym or px is None:
                continue
            current = incoming.get(sym) or {}
            if current.get("overnight_price"):
                continue
            incoming[sym] = {
                "price": round(px, 4),
                "change_pct": _optional_float(row.get("overnight_change_ratio") if row.get("overnight_change_ratio") is not None else row.get("change_pct")),
                "session": session,
                "price_kind": "overnight",
                "prev_close": current.get("prev_close"),
                "last_price": current.get("last_price"),
                "pre_price": current.get("pre_price"),
                "pre_change_pct": current.get("pre_change_pct"),
                "after_price": current.get("after_price"),
                "after_change_pct": current.get("after_change_pct"),
                "overnight_price": round(px, 4),
                "overnight_change_pct": _optional_float(row.get("overnight_change_ratio") if row.get("overnight_change_ratio") is not None else row.get("change_pct")),
            }

    if incoming:
        merged = merge_quote_maps(prev, incoming)
        quoted_at = _now_iso(now)
        status = "ok" if snap_status == "ok" else "partial"
        payload = build_public_quotes_payload(merged, session, status, quoted_at, now=now)
        return payload, status

    kept = merge_quote_maps(prev, None)
    status = "kept_previous" if kept else (snap_status or "empty")
    payload = build_public_quotes_payload(kept, session, status, prev_quoted_at, now=now)
    return payload, status
