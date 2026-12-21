import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from engine.futu_overnight import parse_futu_snapshot_items
from engine.live_quotes import (
    collect_public_quote_symbols,
    merge_quote_maps,
    public_payload_contains_secrets,
    refresh_public_quotes,
    select_session_quote,
)
from publish_live_quotes import main as publish_main

REPO_ROOT = Path(__file__).resolve().parent.parent
NOW = datetime(2026, 12, 21, 14, 50, tzinfo=timezone.utc)


class LiveQuoteTests(unittest.TestCase):
    def test_snapshot_parser_keeps_session_prices(self):
        parsed = parse_futu_snapshot_items(
            {
                "code": 0,
                "data": {
                    "snapshot_list": [
                        {
                            "code": "US.NVDA",
                            "last_price": "100.00",
                            "prev_close_price": "99.00",
                            "pre_price": "101.50",
                            "pre_change_rate": "2.53",
                            "after_price": "0",
                            "overnight_price": "102.25",
                            "overnight_change_rate": "3.28",
                        }
                    ]
                },
            }
        )
        row = parsed["NVDA"]
        self.assertEqual(row["price"], 100.0)
        self.assertEqual(row["pre_price"], 101.5)
        self.assertIsNone(row["after_price"])
        self.assertEqual(row["overnight_price"], 102.25)
        self.assertEqual(row["overnight_change_pct"], 3.28)

    def test_session_price_selection(self):
        snap = {
            "price": 100.0,
            "change_pct": 1.0,
            "prev_close": 99.0,
            "pre_price": 101.5,
            "pre_change_pct": 2.53,
            "after_price": 100.8,
            "after_change_pct": 1.82,
            "overnight_price": 102.25,
            "overnight_change_pct": 3.28,
        }
        pre = select_session_quote(snap, "PRE_MARKET")
        post = select_session_quote(snap, "AFTER_HOURS")
        overnight = select_session_quote(snap, "OVERNIGHT")
        regular = select_session_quote(snap, "REGULAR")
        self.assertEqual(pre["price"], 101.5)
        self.assertEqual(pre["price_kind"], "premarket")
        self.assertEqual(post["price"], 100.8)
        self.assertEqual(overnight["price"], 102.25)
        self.assertEqual(regular["price"], 100.0)

    def test_missing_session_price_falls_back_to_last_and_never_invents(self):
        snap = {"price": 50.0, "prev_close": 49.0, "pre_price": 0, "overnight_price": None}
        chosen = select_session_quote(snap, "PRE_MARKET")
        self.assertEqual(chosen["price"], 50.0)
        self.assertEqual(chosen["price_kind"], "last")
        self.assertIsNone(select_session_quote({"price": 0, "pre_price": 0}, "PRE_MARKET"))

    def test_failed_refresh_keeps_last_known_prices(self):
        previous = {
            "quoted_at": "2026-12-21T14:00:00+00:00",
            "quotes": {"SPY": {"price": 500.0, "change_pct": 0.4}},
        }

        def boom(_symbols):
            raise RuntimeError("network down")

        payload, status = refresh_public_quotes(
            ["SPY", "QQQ"],
            previous_payload=previous,
            session_code="REGULAR",
            snapshot_fetcher=boom,
            now=NOW,
        )
        self.assertEqual(status, "kept_previous")
        self.assertEqual(payload["quotes"]["SPY"]["price"], 500.0)
        self.assertNotIn("QQQ", payload["quotes"])
        self.assertEqual(payload["quoted_at"], previous["quoted_at"])

    def test_partial_refresh_updates_one_symbol_and_keeps_the_other(self):
        previous = {"quotes": {"SPY": {"price": 500.0}, "QQQ": {"price": 400.0}}}

        def partial(_symbols):
            return {"SPY": {"price": 501.25, "change_pct": 0.5, "prev_close": 500.0}}, "ok"

        payload, status = refresh_public_quotes(
            ["SPY", "QQQ"],
            previous_payload=previous,
            session_code="REGULAR",
            snapshot_fetcher=partial,
            now=NOW,
        )
        self.assertEqual(status, "ok")
        self.assertEqual(payload["quotes"]["SPY"]["price"], 501.25)
        self.assertEqual(payload["quotes"]["QQQ"]["price"], 400.0)

    def test_collects_overview_opportunity_watch_universe_and_fresh_scan_symbols(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            (data_dir / "buy_opportunities_latest.json").write_text(
                json.dumps({"top_picks": [{"symbol": "PLTR"}], "smallcap_buys": [{"symbol": "SOUN"}]}),
                encoding="utf-8",
            )
            (data_dir / "smallcap_radar_latest.json").write_text(
                json.dumps(
                    {
                        "movers": [{"symbol": "BBAI"}],
                        "fresh_scans": {
                            "news": {"items": [{"tickers": ["NVDA"]}]},
                            "premarket": {"items": [{"symbol": "MYND", "price": 1.58}]},
                            "afterhours": {"items": [{"symbol": "TROO", "price": 0.9}]},
                            "overnight": {"items": [{"symbol": "DXLG", "overnight_price": 0.68}]},
                        },
                    }
                ),
                encoding="utf-8",
            )
            symbols = collect_public_quote_symbols(data_dir=data_dir, universe_dir=REPO_ROOT / "data")
        for expected in ("SPY", "QQQ", "IWM", "PLTR", "SOUN", "BBAI", "NVDA", "MYND", "TROO", "DXLG", "AAPL"):
            self.assertIn(expected, symbols)

    def test_public_payload_and_frontend_files_contain_no_futu_secrets(self):
        previous = {"quotes": {"SPY": {"price": 500.0}}}
        payload, _status = refresh_public_quotes(
            ["SPY"],
            previous_payload=previous,
            session_code="REGULAR",
            snapshot_fetcher=lambda _s: ({"SPY": {"price": 501.0, "prev_close": 500.0}}, "ok"),
            now=NOW,
        )
        self.assertFalse(public_payload_contains_secrets(payload))
        blob = json.dumps(payload)
        for marker in ("BEGIN PRIVATE KEY", "FUTU_APP_KEY", "FUTU_PRIVATE_KEY", "X-Api-Key", "Authorization"):
            self.assertNotIn(marker, blob)

        public_files = [
            REPO_ROOT / "web" / "app.js",
            REPO_ROOT / "web" / "index.html",
            REPO_ROOT / "web" / "i18n.js",
            REPO_ROOT / "cloudflare_worker" / "worker.js",
            REPO_ROOT / ".github" / "workflows" / "live_quotes.yml",
        ]
        for path in public_files:
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("BEGIN PRIVATE KEY", text)
            self.assertNotIn("BEGIN RSA PRIVATE KEY", text)
            self.assertNotRegex(text, r"FUTU_PRIVATE_KEY\s*[:=]\s*['\"][^'\"]+['\"]")

        wf = (REPO_ROOT / ".github" / "workflows" / "live_quotes.yml").read_text(encoding="utf-8")
        self.assertIn("FUTU_APP_KEY: ${{ secrets.FUTU_APP_KEY }}", wf)
        self.assertIn("FUTU_PRIVATE_KEY: ${{ secrets.FUTU_PRIVATE_KEY }}", wf)
        self.assertNotIn("/trade/", wf)
        self.assertNotIn("/account", wf)
        frontend = (REPO_ROOT / "web" / "app.js").read_text(encoding="utf-8")
        self.assertIn("live-quotes", frontend)
        self.assertIn("PUBLIC_QUOTE_INTERVAL_MS = 20000", frontend)
        self.assertIn("slots/${slot}.json", frontend)
        self.assertNotIn("webapi.futunn.com", frontend)
        self.assertIn("slots/${SLOT}.json", wf)

    def test_publisher_cli_writes_sanitized_json_and_keeps_previous_on_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            prev = Path(tmp) / "prev.json"
            out = Path(tmp) / "quotes.json"
            prev.write_text(json.dumps({"quoted_at": "2026-12-21T14:00:00+00:00", "quotes": {"SPY": {"price": 500.0}}}), encoding="utf-8")
            env_clean = {k: v for k, v in os.environ.items() if k not in {"FUTU_APP_KEY", "FUTU_PRIVATE_KEY"}}
            with patch.dict(os.environ, env_clean, clear=True):
                with patch("sys.argv", ["publish_live_quotes.py", "--prev", str(prev), "--out", str(out), "--universe-dir", str(REPO_ROOT / "data")]):
                    rc = publish_main()
            self.assertEqual(rc, 0)
            saved = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(saved["quotes"]["SPY"]["price"], 500.0)
            self.assertEqual(saved["status"], "kept_previous")
            self.assertFalse(public_payload_contains_secrets(saved))

    def test_merge_ignores_zero_or_invalid_prices(self):
        merged = merge_quote_maps(
            {"quotes": {"SPY": {"price": 500.0}}},
            {"SPY": {"price": 0}, "QQQ": {"price": -1}, "IWM": {"price": 200.5}},
        )
        self.assertEqual(merged["SPY"]["price"], 500.0)
        self.assertNotIn("QQQ", merged)
        self.assertEqual(merged["IWM"]["price"], 200.5)


if __name__ == "__main__":
    unittest.main()
