"""Read-only Futu OpenAPI US overnight ranking client.

Uses official Futu OpenAPI legacy AppKey + asymmetric private-key request signing:
- Endpoint: GET https://webapi.futunn.com/api/v1.0/quote/rank/us-overnight
- Headers: X-Api-Key, X-Timestamp (ms), X-Nonce, Authorization (Base64 signature)
- Signature payload (5 lines joined by '\\n', never omitting blank lines):
    {timestamp_ms}\\n{http_method}\\n{request_path}\\n{query_string}\\n{body_part}
- Read-only market quote scope only (no trading, account, positions, or funds).
- Never logs or returns API keys, private keys, signatures, or auth headers.
"""

from __future__ import annotations

import base64
import hashlib
import os
import re
import secrets
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

import requests

FUTU_WEBAPI_BASE = "https://webapi.futunn.com"
FUTU_US_OVERNIGHT_PATH = "/api/v1.0/quote/rank/us-overnight"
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
        volume = _safe_int(item.get("overnight_volume"))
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
                "volume": volume,
                "overnight_volume": volume,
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
