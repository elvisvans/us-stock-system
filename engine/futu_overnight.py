"""Read-only Futu OpenAPI US quote client (overnight rank, batch snapshots, capital flow).

Uses official Futu OpenAPI legacy AppKey + asymmetric private-key request signing:
- GET  https://webapi.futunn.com/api/v1.0/quote/rank/us-overnight
- POST https://webapi.futunn.com/api/v1.0/quote/snapshot
- GET  https://webapi.futunn.com/api/v1.0/quote/{code}/capital-distribution
- GET  https://webapi.futunn.com/api/v1.0/quote/{code}/capital-flow
- Headers: X-Api-Key, X-Timestamp (ms), X-Nonce, Authorization (Base64 signature)
- Signature payload (5 lines joined by '\\n', never omitting blank lines):
    {timestamp_ms}\\n{http_method}\\n{request_path}\\n{query_string}\\n{body_part}
- Strictly read-only market quote scope only (no trading or private user data).
- Never logs or returns API keys, private keys, signatures, or auth headers.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import time
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

import requests

FUTU_WEBAPI_BASE = "https://webapi.futunn.com"
FUTU_US_OVERNIGHT_PATH = "/api/v1.0/quote/rank/us-overnight"
FUTU_US_SNAPSHOT_PATH = "/api/v1.0/quote/snapshot"
FUTU_CAPITAL_DIST_TEMPLATE = "/api/v1.0/quote/{code}/capital-distribution"
FUTU_CAPITAL_FLOW_TEMPLATE = "/api/v1.0/quote/{code}/capital-flow"
DEFAULT_QUERY_STRING = "page_size=20&sort_dir=DESCENDING"
VALID_US_SYMBOL_RE = re.compile(r"^[A-Z][A-Z0-9.-]{0,9}$")


def get_futu_credentials_from_env() -> Tuple[str, str]:
    """Read Futu AppKey and Private Key strictly from environment variables."""
    app_key = (os.environ.get("FUTU_APP_KEY") or "").strip()
    private_key = (os.environ.get("FUTU_PRIVATE_KEY") or "").strip()
    return app_key, private_key


def has_futu_credentials(
    app_key: Optional[str] = None,
    private_key: Optional[str] = None,
) -> bool:
    if app_key is None or private_key is None:
        env_key, env_priv = get_futu_credentials_from_env()
        app_key = env_key if app_key is None else app_key
        private_key = env_priv if private_key is None else private_key
    return bool((app_key or "").strip() and (private_key or "").strip())


def normalize_private_key_pem(private_key_text: str) -> bytes:
    """Normalize PEM string from GitHub Secrets (handles escaped '\\n' and CRLF)."""
    cleaned = (private_key_text or "").strip().replace("\r\n", "\n").replace("\\n", "\n")
    if "-----BEGIN " not in cleaned:
        raise ValueError("private_key_not_pem")
    return cleaned.encode("utf-8")


def build_signature_payload(
    timestamp_ms: str,
    http_method: str,
    request_path: str,
    query_string: str = "",
    body_bytes: bytes = b"",
) -> str:
    """Construct Futu OpenAPI canonical 5-line signature payload."""
    method = (http_method or "GET").strip().upper()
    path = (request_path or "").strip()
    query = (query_string or "").lstrip("?")
    body_part = hashlib.sha256(body_bytes).hexdigest() if body_bytes else ""
    return f"{timestamp_ms}\n{method}\n{path}\n{query}\n{body_part}"


def sign_futu_payload(payload: str, private_key_pem: str) -> str:
    """Sign payload using Futu asymmetric private key (RSA PKCS#1 v1.5 SHA256, Ed25519, or ECDSA SHA256)."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec, ed25519, padding, rsa
    from cryptography.hazmat.primitives.serialization import load_pem_private_key

    pem_bytes = normalize_private_key_pem(private_key_pem)
    key = load_pem_private_key(pem_bytes, password=None)
    payload_bytes = payload.encode("utf-8")

    if isinstance(key, rsa.RSAPrivateKey):
        sig_bytes = key.sign(payload_bytes, padding.PKCS1v15(), hashes.SHA256())
    elif isinstance(key, ed25519.Ed25519PrivateKey):
        sig_bytes = key.sign(payload_bytes)
    elif isinstance(key, ec.EllipticCurvePrivateKey):
        sig_bytes = key.sign(payload_bytes, ec.ECDSA(hashes.SHA256()))
    else:
        raise ValueError("unsupported_private_key_type")

    return base64.b64encode(sig_bytes).decode("ascii")


def build_futu_auth_headers(
    app_key: str,
    private_key_pem: str,
    http_method: str,
    request_path: str,
    query_string: str = "",
    body_bytes: bytes = b"",
    timestamp_ms: Optional[str] = None,
    nonce: Optional[str] = None,
) -> Dict[str, str]:
    """Build signed Futu REST request headers without logging sensitive values."""
    ts = str(timestamp_ms if timestamp_ms is not None else int(time.time() * 1000))
    req_nonce = str(nonce if nonce is not None else secrets.token_hex(16))
    payload = build_signature_payload(
        timestamp_ms=ts,
        http_method=http_method,
        request_path=request_path,
        query_string=query_string,
        body_bytes=body_bytes,
    )
    signature_b64 = sign_futu_payload(payload, private_key_pem)
    return {
        "X-Api-Key": app_key.strip(),
        "X-Timestamp": ts,
        "X-Nonce": req_nonce,
        "Authorization": signature_b64,
        "Accept": "application/json",
    }


def _safe_float(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        num = float(str(value).replace(",", "").replace("%", "").strip())
        return num if num == num else None  # guard NaN
    except Exception:
        return None


def _safe_int(value: Any) -> Optional[int]:
    num = _safe_float(value)
    if num is None:
        return None
    try:
        return int(round(num))
    except Exception:
        return None


def _normalize_us_symbol(raw_code: str) -> str:
    code = str(raw_code or "").strip().upper()
    if code.startswith("US."):
        code = code[3:]
    return code


def parse_futu_overnight_items(payload: Any, limit: int = 20) -> List[Dict[str, Any]]:
    """Parse and sanitize Futu us-overnight ranking JSON into normalized rows."""
    if not isinstance(payload, dict):
        return []
    # Futu OpenAPI standard envelope: {"code": 0, "msg": "success", "data": {"items": [...]}}
    if "code" in payload and payload.get("code") not in (0, "0", None):
        return []
    data_obj = payload.get("data")
    raw_items = None
    if isinstance(data_obj, dict):
        raw_items = data_obj.get("items")
    elif isinstance(payload.get("items"), list):
        raw_items = payload.get("items")
    if not isinstance(raw_items, list):
        return []

    rows: List[Dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        raw_code = str(item.get("code") or "").strip().upper()
        symbol = _normalize_us_symbol(raw_code)
        if not symbol or not VALID_US_SYMBOL_RE.fullmatch(symbol) or symbol in seen:
            continue
        price = _safe_float(item.get("overnight_price"))
        change_ratio = _safe_float(item.get("overnight_change_ratio"))
        change_amount = _safe_float(item.get("overnight_change_amount"))
        volume = _safe_int(item.get("overnight_volume"))
        turnover = _safe_float(item.get("overnight_turnover"))
        if price is None and change_ratio is None:
            continue
        name = str(item.get("name") or symbol).strip() or symbol
        seen.add(symbol)
        rows.append(
            {
                "symbol": symbol,
                "code": raw_code or f"US.{symbol}",
                "name": name,
                "company": name,
                "price": price,
                "overnight_price": price,
                "change_pct": change_ratio,
                "overnight_change_ratio": change_ratio,
                "overnight_change_amount": change_amount,
                "volume": volume,
                "overnight_volume": volume,
                "turnover": turnover,
                "overnight_turnover": turnover,
                "kind": "overnight",
                "kind_zh": "隔夜",
                "source": "Futu OpenAPI",
            }
        )
        if len(rows) >= limit:
            break
    return rows


def fetch_futu_us_overnight_rank(
    app_key: Optional[str] = None,
    private_key_pem: Optional[str] = None,
    page_size: int = 20,
    sort_dir: str = "DESCENDING",
    timeout: int = 12,
    http_get: Optional[Callable[..., Any]] = None,
    timestamp_ms: Optional[str] = None,
    nonce: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], str]:
    """Fetch US overnight gainers ranking from Futu OpenAPI.

    Returns (rows, status_code_reason) where status_code_reason is one of:
    - "ok"
    - "no_credentials"
    - "empty"
    - "invalid_key"
    - "request_error"
    - "http_error"
    - "api_error"
    Never raises and never includes secrets in return values.
    """
    if app_key is None or private_key_pem is None:
        env_key, env_priv = get_futu_credentials_from_env()
        app_key = env_key if app_key is None else app_key
        private_key_pem = env_priv if private_key_pem is None else private_key_pem

    app_key = (app_key or "").strip()
    private_key_pem = (private_key_pem or "").strip()
    if not app_key or not private_key_pem:
        return [], "no_credentials"

    clamped_size = max(1, min(200, int(page_size or 20)))
    direction = "ASCENDING" if str(sort_dir).upper() == "ASCENDING" else "DESCENDING"
    query_string = f"page_size={clamped_size}&sort_dir={direction}"
    url = f"{FUTU_WEBAPI_BASE}{FUTU_US_OVERNIGHT_PATH}?{query_string}"

    try:
        headers = build_futu_auth_headers(
            app_key=app_key,
            private_key_pem=private_key_pem,
            http_method="GET",
            request_path=FUTU_US_OVERNIGHT_PATH,
            query_string=query_string,
            body_bytes=b"",
            timestamp_ms=timestamp_ms,
            nonce=nonce,
        )
    except Exception:
        return [], "invalid_key"

    getter = http_get or requests.get
    try:
        resp = getter(url, headers=headers, timeout=timeout)
    except Exception:
        return [], "request_error"

    if resp is None or getattr(resp, "status_code", None) != 200:
        return [], "http_error"

    try:
        payload = resp.json()
    except Exception:
        return [], "api_error"

    if not isinstance(payload, dict):
        return [], "api_error"
    if "code" in payload and payload.get("code") not in (0, "0", None):
        return [], "api_error"

    rows = parse_futu_overnight_items(payload, limit=clamped_size)
    if not rows:
        return [], "empty"
    return rows, "ok"


def _payload_is_ok(payload: Any) -> bool:
    if not isinstance(payload, dict):
        return False
    if "code" in payload and payload.get("code") not in (0, "0", None):
        return False
    if "ret_code" in payload and payload.get("ret_code") not in (0, "0", None):
        return False
    return True


def _clean_us_symbols(symbols: Iterable[str], limit: Optional[int] = None) -> List[str]:
    out: List[str] = []
    seen: set[str] = set()
    for raw in symbols or []:
        sym = _normalize_us_symbol(str(raw or ""))
        if not sym or sym in seen or not VALID_US_SYMBOL_RE.fullmatch(sym):
            continue
        seen.add(sym)
        out.append(sym)
        if limit is not None and len(out) >= limit:
            break
    return out


def parse_futu_snapshot_items(payload: Any) -> Dict[str, Dict[str, Any]]:
    """Parse Futu POST /api/v1.0/quote/snapshot JSON into a symbol-keyed map."""
    if not _payload_is_ok(payload):
        return {}
    data_obj = payload.get("data")
    raw_items = None
    if isinstance(data_obj, dict):
        for key in ("snapshot_list", "items", "list", "snapshots"):
            if isinstance(data_obj.get(key), list):
                raw_items = data_obj.get(key)
                break
    elif isinstance(data_obj, list):
        raw_items = data_obj
    if raw_items is None:
        for key in ("snapshot_list", "items", "list"):
            if isinstance(payload.get(key), list):
                raw_items = payload.get(key)
                break
    if not isinstance(raw_items, list):
        return {}

    out: Dict[str, Dict[str, Any]] = {}
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        sym = _normalize_us_symbol(str(item.get("code") or item.get("symbol") or ""))
        if not sym or not VALID_US_SYMBOL_RE.fullmatch(sym):
            continue
        price = _safe_float(item.get("last_price") if item.get("last_price") is not None else item.get("price"))
        prev_close = _safe_float(item.get("prev_close_price"))
        turnover = _safe_float(item.get("turnover"))
        turnover_rate = _safe_float(item.get("turnover_rate"))
        volume = _safe_int(item.get("volume"))
        bid = _safe_float(item.get("bid_price"))
        ask = _safe_float(item.get("ask_price"))
        amplitude = _safe_float(item.get("amplitude"))
        spread_pct: Optional[float] = None
        if bid is not None and ask is not None and bid > 0 and ask >= bid:
            mid = (bid + ask) / 2.0
            if mid > 0:
                spread_pct = round(((ask - bid) / mid) * 100.0, 2)
        change_pct: Optional[float] = None
        if price is not None and prev_close is not None and prev_close > 0:
            change_pct = round(((price / prev_close) - 1.0) * 100.0, 2)

        def _session_price(raw_key: str) -> Optional[float]:
            num = _safe_float(item.get(raw_key))
            return num if num is not None and num > 0 else None

        out[sym] = {
            "symbol": sym,
            "code": f"US.{sym}",
            "price": price,
            "prev_close": prev_close,
            "change_pct": change_pct,
            "volume": volume,
            "turnover_usd": turnover,
            "turnover_rate": turnover_rate,
            "bid_price": bid,
            "ask_price": ask,
            "spread_pct": spread_pct,
            "amplitude": amplitude,
            "is_suspend": bool(item.get("is_suspend", False)),
            "pre_price": _session_price("pre_price"),
            "pre_change_pct": _safe_float(item.get("pre_change_rate")),
            "after_price": _session_price("after_price"),
            "after_change_pct": _safe_float(item.get("after_change_rate")),
            "overnight_price": _session_price("overnight_price"),
            "overnight_change_pct": _safe_float(item.get("overnight_change_rate")),
            "source": "Futu OpenAPI",
        }
    return out


def fetch_futu_us_snapshots(
    symbols: Iterable[str],
    app_key: Optional[str] = None,
    private_key_pem: Optional[str] = None,
    timeout: int = 12,
    http_post: Optional[Callable[..., Any]] = None,
    timestamp_ms: Optional[str] = None,
    nonce: Optional[str] = None,
) -> Tuple[Dict[str, Dict[str, Any]], str]:
    """Batch-fetch read-only US market snapshots (turnover, bid/ask spread, last price).

    Uses POST /api/v1.0/quote/snapshot (up to 400 symbols per request).
    Fails silently and never exposes credentials or headers.
    """
    if app_key is None or private_key_pem is None:
        env_key, env_priv = get_futu_credentials_from_env()
        app_key = env_key if app_key is None else app_key
        private_key_pem = env_priv if private_key_pem is None else private_key_pem

    app_key = (app_key or "").strip()
    private_key_pem = (private_key_pem or "").strip()
    if not app_key or not private_key_pem:
        return {}, "no_credentials"

    clean_syms = _clean_us_symbols(symbols)
    if not clean_syms:
        return {}, "empty"

    poster = http_post or requests.post
    url = f"{FUTU_WEBAPI_BASE}{FUTU_US_SNAPSHOT_PATH}"
    merged: Dict[str, Dict[str, Any]] = {}
    last_err = "empty"

    for i in range(0, len(clean_syms), 400):
        batch = clean_syms[i : i + 400]
        body_obj = {"code_list": [f"US.{s}" for s in batch]}
        body_bytes = json.dumps(body_obj, separators=(",", ":")).encode("utf-8")
        try:
            headers = build_futu_auth_headers(
                app_key=app_key,
                private_key_pem=private_key_pem,
                http_method="POST",
                request_path=FUTU_US_SNAPSHOT_PATH,
                query_string="",
                body_bytes=body_bytes,
                timestamp_ms=timestamp_ms,
                nonce=nonce,
            )
            headers["Content-Type"] = "application/json"
        except Exception:
            return {}, "invalid_key"

        try:
            resp = poster(url, data=body_bytes, headers=headers, timeout=timeout)
        except Exception:
            last_err = "request_error"
            break

        status_code = getattr(resp, "status_code", None) if resp is not None else None
        if status_code != 200:
            last_err = "http_error"
            if status_code in (401, 403):
                break
            continue

        try:
            payload = resp.json()
        except Exception:
            last_err = "api_error"
            continue

        if not _payload_is_ok(payload):
            last_err = "api_error"
            continue

        parsed = parse_futu_snapshot_items(payload)
        merged.update(parsed)

    if not merged:
        return {}, last_err
    return merged, "ok"


def parse_futu_capital_distribution(payload: Any) -> Optional[Dict[str, Any]]:
    """Parse Futu GET /api/v1.0/quote/{code}/capital-distribution response."""
    if not _payload_is_ok(payload):
        return None
    data_obj = payload.get("data")
    if not isinstance(data_obj, dict):
        return None
    if isinstance(data_obj.get("capital_distribution"), dict):
        data_obj = data_obj["capital_distribution"]

    dist_keys = (
        "capital_in_super",
        "capital_in_big",
        "capital_out_super",
        "capital_out_big",
    )
    if not any(data_obj.get(k) is not None for k in dist_keys):
        return None

    in_super = _safe_float(data_obj.get("capital_in_super")) or 0.0
    in_big = _safe_float(data_obj.get("capital_in_big")) or 0.0
    in_mid = _safe_float(data_obj.get("capital_in_mid")) or 0.0
    in_small = _safe_float(data_obj.get("capital_in_small")) or 0.0
    out_super = _safe_float(data_obj.get("capital_out_super")) or 0.0
    out_big = _safe_float(data_obj.get("capital_out_big")) or 0.0
    out_mid = _safe_float(data_obj.get("capital_out_mid")) or 0.0
    out_small = _safe_float(data_obj.get("capital_out_small")) or 0.0

    in_main = in_super + in_big
    out_main = out_super + out_big
    main_net = round(in_main - out_main, 2)
    retail_net = round((in_mid + in_small) - (out_mid + out_small), 2)
    total_flow = in_main + out_main + in_mid + in_small + out_mid + out_small
    if total_flow <= 0:
        return None

    ratio_pct = round((main_net / total_flow) * 100.0, 2)
    tone = "inflow" if main_net > 0 else ("outflow" if main_net < 0 else "neutral")
    return {
        "main_net_usd": main_net,
        "retail_net_usd": retail_net,
        "in_main_usd": round(in_main, 2),
        "out_main_usd": round(out_main, 2),
        "main_net_ratio_pct": ratio_pct,
        "tone": tone,
        "source": "Futu OpenAPI",
    }


def parse_futu_capital_flow(payload: Any) -> Optional[Dict[str, Any]]:
    """Fallback parser for Futu GET /api/v1.0/quote/{code}/capital-flow response."""
    if not _payload_is_ok(payload):
        return None
    data_obj = payload.get("data")
    if not isinstance(data_obj, dict):
        return None
    items = None
    for key in ("capital_flow_list", "items", "list"):
        if isinstance(data_obj.get(key), list) and data_obj.get(key):
            items = data_obj.get(key)
            break
    if not items:
        return None
    latest = items[-1]
    if not isinstance(latest, dict):
        return None
    in_flow = _safe_float(latest.get("in_flow"))
    main_in = _safe_float(latest.get("main_in_flow"))
    super_in = _safe_float(latest.get("super_in_flow"))
    big_in = _safe_float(latest.get("big_in_flow"))
    if main_in is not None:
        main_net = round(main_in, 2)
    elif super_in is not None or big_in is not None:
        main_net = round((super_in or 0.0) + (big_in or 0.0), 2)
    elif in_flow is not None:
        main_net = round(in_flow, 2)
    else:
        return None
    tone = "inflow" if main_net > 0 else ("outflow" if main_net < 0 else "neutral")
    return {
        "main_net_usd": main_net,
        "retail_net_usd": None,
        "in_main_usd": None,
        "out_main_usd": None,
        "main_net_ratio_pct": None,
        "tone": tone,
        "source": "Futu OpenAPI",
    }


def fetch_futu_capital_flow(
    symbols: Iterable[str],
    max_symbols: int = 10,
    app_key: Optional[str] = None,
    private_key_pem: Optional[str] = None,
    timeout: int = 8,
    http_get: Optional[Callable[..., Any]] = None,
    sleep_sec: float = 0.0,
) -> Tuple[Dict[str, Dict[str, Any]], str]:
    """Fetch read-only institutional vs retail capital distribution for priority symbols.

    Tries GET /api/v1.0/quote/US.{sym}/capital-distribution first, then falls back to
    /capital-flow if needed. Short-circuits on 401/403 or repeated unsupported responses
    so scans never slow down if permissions don't include capital distribution.
    """
    if app_key is None or private_key_pem is None:
        env_key, env_priv = get_futu_credentials_from_env()
        app_key = env_key if app_key is None else app_key
        private_key_pem = env_priv if private_key_pem is None else private_key_pem

    app_key = (app_key or "").strip()
    private_key_pem = (private_key_pem or "").strip()
    if not app_key or not private_key_pem:
        return {}, "no_credentials"

    clean_syms = _clean_us_symbols(symbols, limit=max(1, int(max_symbols or 10)))
    if not clean_syms:
        return {}, "empty"

    getter = http_get or requests.get
    out: Dict[str, Dict[str, Any]] = {}
    consecutive_misses = 0
    last_err = "empty"

    for idx, sym in enumerate(clean_syms):
        if idx > 0 and sleep_sec > 0:
            time.sleep(sleep_sec)
        code = f"US.{sym}"
        dist_path = FUTU_CAPITAL_DIST_TEMPLATE.format(code=code)
        try:
            headers = build_futu_auth_headers(
                app_key=app_key,
                private_key_pem=private_key_pem,
                http_method="GET",
                request_path=dist_path,
                query_string="",
                body_bytes=b"",
            )
        except Exception:
            return {}, "invalid_key"

        parsed: Optional[Dict[str, Any]] = None
        unauthorized = False
        try:
            resp = getter(f"{FUTU_WEBAPI_BASE}{dist_path}", headers=headers, timeout=timeout)
            status_code = getattr(resp, "status_code", None) if resp is not None else None
            if status_code in (401, 403):
                unauthorized = True
                last_err = "unauthorized"
            elif status_code == 200:
                payload = resp.json()
                parsed = parse_futu_capital_distribution(payload)
                if parsed is None and not _payload_is_ok(payload):
                    last_err = "api_error"
            else:
                last_err = "http_error"
        except Exception:
            last_err = "request_error"

        if unauthorized:
            break

        # Optional fallback to /capital-flow if distribution returned nothing
        if parsed is None:
            flow_path = FUTU_CAPITAL_FLOW_TEMPLATE.format(code=code)
            flow_qs = "period_type=INTRADAY"
            try:
                f_headers = build_futu_auth_headers(
                    app_key=app_key,
                    private_key_pem=private_key_pem,
                    http_method="GET",
                    request_path=flow_path,
                    query_string=flow_qs,
                    body_bytes=b"",
                )
                f_resp = getter(f"{FUTU_WEBAPI_BASE}{flow_path}?{flow_qs}", headers=f_headers, timeout=timeout)
                f_code = getattr(f_resp, "status_code", None) if f_resp is not None else None
                if f_code in (401, 403):
                    last_err = "unauthorized"
                    break
                if f_code == 200:
                    parsed = parse_futu_capital_flow(f_resp.json())
            except Exception:
                pass

        if parsed is not None:
            out[sym] = parsed
            consecutive_misses = 0
        else:
            consecutive_misses += 1
            # Fail fast if first 2 symbols both yield no data (e.g., entitlement unavailable or off-hours)
            if not out and consecutive_misses >= 2:
                break

    if not out:
        return {}, last_err
    return out, "ok"
