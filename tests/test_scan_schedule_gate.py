#!/usr/bin/env python3
"""Open-session scan cadence: 15-minute interval, plus a scan soon after the open."""

from __future__ import annotations

import unittest
from datetime import datetime, timezone

from scan_schedule_gate import regular_open_utc, should_scan, us_session_code


def utc(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)


class ScanScheduleGateTests(unittest.TestCase):
    def test_push_always_scans(self):
        run, reason = should_scan("push", utc("2026-12-30T14:00:00"), now=utc("2026-12-30T14:01:00"))
        self.assertTrue(run)
        self.assertIn("always scans", reason)

    def test_regular_open_is_0930_et(self):
        # 2026-12-30 is a Wednesday. 14:30 UTC is 09:30 America/New_York in December.
        open_at = regular_open_utc(utc("2026-12-30T15:00:00"))
        self.assertEqual(open_at, utc("2026-12-30T14:30:00"))
        self.assertEqual(us_session_code(utc("2026-12-30T14:29:00")), "PRE_MARKET")
        self.assertEqual(us_session_code(utc("2026-12-30T14:30:00")), "REGULAR")

    def test_open_rescans_even_if_premarket_scan_is_younger_than_15_minutes(self):
        # Premarket scan at 14:22 UTC, open at 14:30 UTC. Age is only 8 minutes,
        # but the open session still needs a fresh recommendation scan.
        run, reason = should_scan(
            "loop",
            utc("2026-12-30T14:22:00"),
            now=utc("2026-12-30T14:30:00"),
        )
        self.assertTrue(run)
        self.assertIn("before 09:30 ET", reason)

    def test_missed_open_scan_from_today_is_due_immediately(self):
        # Last scan 09:58 UTC = 04:58 ET, well before the 14:30 UTC open.
        run, reason = should_scan(
            "schedule",
            utc("2026-12-30T09:58:47"),
            now=utc("2026-12-30T14:31:00"),
        )
        self.assertTrue(run)
        self.assertIn("before 09:30 ET", reason)

    def test_regular_session_waits_until_15_minutes_after_an_open_scan(self):
        run, reason = should_scan(
            "loop",
            utc("2026-12-30T14:31:00"),
            now=utc("2026-12-30T14:40:00"),
        )
        self.assertFalse(run)
        self.assertIn("15 minutes", reason)

    def test_regular_session_rescans_once_15_minutes_have_passed(self):
        run, reason = should_scan(
            "loop",
            utc("2026-12-30T14:31:00"),
            now=utc("2026-12-30T14:46:00"),
        )
        self.assertTrue(run)
        self.assertIn("scheduled scan proceeds", reason)

    def test_before_open_a_fresh_scan_is_not_repeated(self):
        run, _reason = should_scan(
            "loop",
            utc("2026-12-30T14:20:00"),
            now=utc("2026-12-30T14:28:00"),
        )
        self.assertFalse(run)


if __name__ == "__main__":
    unittest.main()
