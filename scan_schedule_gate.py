#!/usr/bin/env python3
"""Decide whether a GitHub Actions scan should run.

Scheduled workflows on GitHub are best-effort: they can start hours late and
some queued runs are dropped. This gate keeps a practical ~15 minute cadence
when GitHub does fire, and skips extra scheduled runs so delayed jobs do not
stack full-market scans.

Non-schedule events (push, workflow_dispatch, repository_dispatch) always run.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional


DEFAULT_MIN_INTERVAL_MINUTES = 15


def _parse_iso(value: Any) -> Optional[datetime]:
    if not value or not isinstance(value, str):
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _load_json(path: Optional[Path]) -> Optional[Any]:
    if path is None or not path.exists() or path.stat().st_size <= 0:
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def latest_published_at(manifest_path: Optional[Path], history_path: Optional[Path]) -> Optional[datetime]:
    stamps = []
    manifest = _load_json(manifest_path)
    if isinstance(manifest, dict):
        parsed = _parse_iso(manifest.get("deployed_at"))
        if parsed:
            stamps.append(parsed)
    history = _load_json(history_path)
    if isinstance(history, dict):
        parsed = _parse_iso(history.get("updated_at"))
        if parsed:
            stamps.append(parsed)
        runs = history.get("runs")
        if isinstance(runs, list) and runs:
            first = runs[0] if isinstance(runs[0], dict) else None
            if first:
                parsed = _parse_iso(first.get("scanned_at"))
                if parsed:
                    stamps.append(parsed)
    return max(stamps) if stamps else None


def should_scan(
    event_name: str,
    published_at: Optional[datetime],
    now: Optional[datetime] = None,
    min_interval_minutes: int = DEFAULT_MIN_INTERVAL_MINUTES,
) -> tuple[bool, str]:
    event = (event_name or "").strip() or "unknown"
    if event != "schedule":
        return True, f"event {event} always scans"
    if published_at is None:
        return True, "no previous live-data timestamp; scheduled scan proceeds"
    current = now or datetime.now(timezone.utc)
    age_sec = (current - published_at).total_seconds()
    min_age_sec = max(1, int(min_interval_minutes)) * 60
    if age_sec < min_age_sec:
        remain = int(min_age_sec - age_sec)
        return False, (
            f"live-data is {int(age_sec)}s old; skip scheduled scan "
            f"until {min_interval_minutes} minutes have passed ({remain}s remaining)"
        )
    return True, f"live-data is {int(age_sec)}s old; scheduled scan proceeds"


def main() -> int:
    parser = argparse.ArgumentParser(description="Gate scheduled live-data scans")
    parser.add_argument("--event", required=True, help="GitHub event name")
    parser.add_argument("--manifest", default="", help="Path to live-data manifest.json")
    parser.add_argument("--history", default="", help="Path to live-data scan_history.json")
    parser.add_argument("--min-interval-minutes", type=int, default=DEFAULT_MIN_INTERVAL_MINUTES)
    parser.add_argument("--now", default="", help="Optional ISO timestamp for tests")
    parser.add_argument("--github-output", default="", help="Path to GITHUB_OUTPUT")
    args = parser.parse_args()

    published_at = latest_published_at(
        Path(args.manifest) if args.manifest else None,
        Path(args.history) if args.history else None,
    )
    now = _parse_iso(args.now) if args.now else None
    run, reason = should_scan(
        args.event,
        published_at,
        now=now,
        min_interval_minutes=args.min_interval_minutes,
    )
    flag = "true" if run else "false"
    print(f"should_scan={flag}")
    print(reason)
    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as fh:
            fh.write(f"should_scan={flag}\n")
            fh.write(f"reason={reason}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
