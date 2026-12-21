#!/usr/bin/env python3
"""Publish a secret-free public quote snapshot for the GitHub Pages dashboard.

Reads Futu credentials only from the environment. Never prints keys, signatures,
or auth headers. Read-only quote endpoints only.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from engine.live_quotes import (
    collect_public_quote_symbols,
    public_payload_contains_secrets,
    refresh_public_quotes,
)

ROOT = Path(__file__).resolve().parent


def _load_json(path: Path):
    if not path or not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Publish sanitized public live quotes")
    parser.add_argument("--data-dir", default="", help="Directory with latest scan JSON files")
    parser.add_argument("--universe-dir", default=str(ROOT / "data"), help="Directory with universe JSON files")
    parser.add_argument("--prev", default="", help="Previous public quotes.json to preserve on failure")
    parser.add_argument("--out", required=True, help="Output quotes.json path")
    parser.add_argument("--session", default="", help="Optional session override")
    args = parser.parse_args()

    data_dir = Path(args.data_dir) if args.data_dir else None
    universe_dir = Path(args.universe_dir) if args.universe_dir else None
    prev_path = Path(args.prev) if args.prev else None
    out_path = Path(args.out)
    previous = _load_json(prev_path) if prev_path else None

    symbols = collect_public_quote_symbols(data_dir=data_dir, universe_dir=universe_dir)
    payload, status = refresh_public_quotes(
        symbols,
        previous_payload=previous if isinstance(previous, dict) else None,
        session_code=args.session or None,
    )
    if public_payload_contains_secrets(payload):
        print("quote publish aborted: secret markers detected", file=sys.stderr)
        return 3

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(
        f"quotes status={status} symbols_requested={len(symbols)} "
        f"quote_count={payload.get('quote_count', 0)} session={payload.get('session')}"
    )
    if status in {"ok", "partial", "kept_previous"} and payload.get("quote_count", 0) > 0:
        return 0
    if status == "no_credentials" and payload.get("quote_count", 0) == 0:
        return 4
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
