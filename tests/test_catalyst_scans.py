import unittest
from datetime import datetime, timedelta, timezone

from engine.catalyst_scans import (
    candidate_ready_fresh_scans,
    collect_recent_market_news,
    extract_tickers_from_text,
    filter_recent_news,
    merge_fresh_scan_quotes,
    reserved_fresh_symbols,
    run_fresh_catalyst_scans,
    scan_overnight_session,
    scan_premarket_movers,
    scan_x_discussion,
    visible_fresh_scan_sections,
)
from engine.market_data import fetch_ticker_news, get_us_market_session


NOW = datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)


class CatalystScanTests(unittest.TestCase):
    def test_stale_news_is_dropped(self):
        items = [
            {
                "title": "Fresh catalyst for NEWZ",
                "published_ts": (NOW - timedelta(hours=2)).timestamp(),
                "tickers": ["NEWZ"],
            },
            {
                "title": "Old headline for OLDZ",
                "published_ts": (NOW - timedelta(hours=30)).timestamp(),
                "tickers": ["OLDZ"],
            },
            {
                "title": "Headline without a timestamp",
                "tickers": ["NONE"],
            },
        ]
        kept = filter_recent_news(items, now=NOW, hours=24)
        titles = [x["title"] for x in kept]
        self.assertEqual(titles, ["Fresh catalyst for NEWZ"])
        self.assertTrue(kept[0]["published"])

        bundled = collect_recent_market_news(
            now=NOW,
            known_tickers={"NEWZ", "OLDZ"},
            injected_items=items,
        )
        self.assertEqual(bundled["tickers"], ["NEWZ"])
        self.assertGreaterEqual(bundled["dropped_stale"], 1)

    def test_extract_tickers_from_headline(self):
        known = {"NVDA", "PLTR", "QBIO"}
        self.assertEqual(
            extract_tickers_from_text("Nvidia (NVDA) unveils new chip", known),
            ["NVDA"],
        )
        self.assertEqual(
            extract_tickers_from_text("PLTR Stock Rises Premarket", known),
            ["PLTR"],
        )
        self.assertEqual(
            extract_tickers_from_text("FDA approval helps patients", known),
            [],
        )

    def test_news_can_add_ticker_before_candidate_selection(self):
        yahoo_five = {
            "AAA": {
                "symbol": "AAA",
                "regularMarketPrice": 4.2,
                "regularMarketChangePercent": 6.0,
                "regularMarketVolume": 500_000,
                "_sources": ["day_gainers"],
            }
        }
        news = collect_recent_market_news(
            now=NOW,
            known_tickers={"NEWZ", "AAA"},
            injected_items=[
                {
                    "title": "NEWZ wins FDA clearance",
                    "publisher": "Test Wire",
                    "source": "Test Wire",
                    "published_ts": (NOW - timedelta(hours=1)).timestamp(),
                    "tickers": ["NEWZ"],
                    "kind": "news",
                    "kind_zh": "新聞",
                }
            ],
        )
        fresh = {
            "news": news,
            "premarket": {"tickers": [], "items": []},
            "afterhours": {"tickers": [], "items": []},
            "overnight": {"tickers": [], "items": []},
        }

        def fake_quote(sym):
            if sym != "NEWZ":
                return None
            return {
                "symbol": "NEWZ",
                "company": "News Added Inc.",
                "regularMarketPrice": 3.5,
                "regularMarketChangePercent": 1.2,
                "regularMarketVolume": 50_000,
                "previousClose": 3.46,
                "session_kind": "premarket",
                "fulldayPrice": 3.8,
                "session_change_pct": 9.8,
            }

        merged = merge_fresh_scan_quotes(yahoo_five, fresh, quote_fetcher=fake_quote)
        self.assertIn("NEWZ", merged)
        self.assertIn("news_catalyst", merged["NEWZ"]["_sources"])
        self.assertNotIn("NEWZ", yahoo_five)

        reserved = reserved_fresh_symbols(fresh, already=["AAA"], limit=8)
        self.assertIn("NEWZ", reserved)

        crowded = {
            "news": {"tickers": [f"N{i:02d}" for i in range(20)], "items": []},
            "premarket": {
                "tickers": ["CSBR"],
                "items": [{"symbol": "CSBR", "company": "Champions Oncology", "price": 11.3, "change_pct": 67.4, "kind": "premarket"}],
            },
            "afterhours": {"tickers": [], "items": []},
            "overnight": {"tickers": [], "items": []},
        }

        def quote_any(sym):
            return {
                "symbol": sym,
                "company": sym,
                "regularMarketPrice": 11.3 if sym == "CSBR" else 20.0,
                "regularMarketChangePercent": 2.0,
                "regularMarketVolume": 400_000,
                "previousClose": 6.7 if sym == "CSBR" else 19.5,
                "session_kind": "premarket" if sym == "CSBR" else "regular",
                "fulldayPrice": 11.3 if sym == "CSBR" else 20.0,
                "session_change_pct": 67.4 if sym == "CSBR" else 2.0,
            }

        merged2 = merge_fresh_scan_quotes({}, crowded, quote_fetcher=quote_any, max_extra_quotes=8)
        self.assertIn("CSBR", merged2)
        self.assertIn("premarket_scan", merged2["CSBR"]["_sources"])

    def test_premarket_and_overnight_paths_are_labeled(self):
        pre = scan_premarket_movers(
            existing_symbols=["RGTI"],
            injected_rows=[
                {
                    "symbol": "CSBR",
                    "company": "Champions Oncology, Inc.",
                    "price": 11.3,
                    "change_pct": 67.41,
                    "volume": 3_284_749,
                    "source": "StockAnalysis",
                }
            ],
            now=NOW,
        )
        self.assertEqual(pre["kind"], "premarket")
        self.assertEqual(pre["kind_zh"], "盤前")
        self.assertEqual(pre["items"][0]["kind_zh"], "盤前")
        self.assertTrue(pre["items"][0]["outside_yahoo_five"])
        self.assertEqual(pre["status"], "ok")

        overnight = scan_overnight_session(injected_rows=[], now=NOW, probe_live=False)
        self.assertEqual(overnight["kind"], "overnight")
        self.assertEqual(overnight["kind_zh"], "隔夜")
        self.assertEqual(overnight["status"], "unavailable")
        self.assertEqual(overnight["items"], [])
        self.assertIn("隔夜", overnight["reason_zh"])

        labeled = scan_overnight_session(
            injected_rows=[
                {
                    "symbol": "SPY",
                    "company": "SPDR S&P 500",
                    "price": 730.1,
                    "change_pct": 0.2,
                    "source": "Test Overnight",
                }
            ],
            now=NOW,
            probe_live=False,
        )
        self.assertEqual(labeled["status"], "ok")
        self.assertEqual(labeled["items"][0]["kind_zh"], "隔夜")

        overnight_clock = get_us_market_session(datetime(2026, 12, 22, 3, 0, tzinfo=timezone.utc))
        # 2026-12-22 03:00 UTC = 2026-12-21 22:00 ET, weekday overnight window
        self.assertEqual(overnight_clock["session"], "OVERNIGHT")
        self.assertIn("隔夜", overnight_clock["label_zh"])

    def test_missing_social_data_is_unavailable_not_invented(self):
        social = scan_x_discussion(injected_posts=[], now=NOW, probe_live=False)
        self.assertEqual(social["status"], "unavailable")
        self.assertEqual(social["items"], [])
        self.assertEqual(social["tickers"], [])
        self.assertTrue(social["reason_zh"])

        live_shaped = run_fresh_catalyst_scans(
            existing_symbols=["AAA"],
            now=NOW,
            injected={
                "known_tickers": {"NEWZ"},
                "news_items": [
                    {
                        "title": "NEWZ announces contract",
                        "published_ts": (NOW - timedelta(hours=3)).timestamp(),
                        "tickers": ["NEWZ"],
                        "source": "Test",
                    }
                ],
                "premarket_rows": [
                    {
                        "symbol": "CSBR",
                        "company": "Champions Oncology",
                        "price": 11.3,
                        "change_pct": 67.4,
                        "source": "StockAnalysis",
                    }
                ],
                "afterhours_rows": [],
                "overnight_rows": [],
                "x_posts": [],
                "skip_live_probes": True,
            },
        )
        self.assertEqual(live_shaped["x_discussion"]["status"], "unavailable")
        self.assertEqual(live_shaped["x_discussion"]["items"], [])
        self.assertEqual(live_shaped["overnight"]["status"], "unavailable")
        self.assertEqual(live_shaped["premarket"]["items"][0]["kind_zh"], "盤前")
        self.assertIn("NEWZ", live_shaped["news"]["tickers"])

    def test_unavailable_overnight_and_x_are_omitted_from_display(self):
        fresh = run_fresh_catalyst_scans(
            existing_symbols=["AAA"],
            now=NOW,
            injected={
                "known_tickers": {"NEWZ"},
                "news_items": [
                    {
                        "title": "NEWZ announces contract",
                        "published_ts": (NOW - timedelta(hours=3)).timestamp(),
                        "tickers": ["NEWZ"],
                        "source": "Test",
                    }
                ],
                "premarket_rows": [
                    {
                        "symbol": "CSBR",
                        "company": "Champions Oncology",
                        "price": 11.3,
                        "change_pct": 67.4,
                        "source": "StockAnalysis",
                    }
                ],
                "afterhours_rows": [
                    {
                        "symbol": "TROO",
                        "company": "TROOPS, Inc.",
                        "price": 0.90,
                        "change_pct": 55.16,
                        "source": "StockAnalysis",
                    }
                ],
                "overnight_rows": [],
                "x_posts": [],
                "skip_live_probes": True,
            },
        )
        visible = visible_fresh_scan_sections(fresh)
        self.assertEqual(visible, ["news", "premarket", "afterhours"])
        self.assertEqual(fresh["display_sections"], visible)
        self.assertNotIn("overnight", visible)
        self.assertNotIn("x_discussion", visible)
        self.assertTrue(fresh["news"]["items"])
        self.assertTrue(fresh["premarket"]["items"])
        self.assertTrue(fresh["afterhours"]["items"])

        ready = candidate_ready_fresh_scans(fresh)
        self.assertEqual(ready["overnight"]["tickers"], [])
        self.assertEqual(ready["x_discussion"]["tickers"], [])
        reserved = reserved_fresh_symbols(fresh, already=[], limit=8)
        self.assertIn("CSBR", reserved)
        self.assertIn("TROO", reserved)
        self.assertIn("NEWZ", reserved)

        later = run_fresh_catalyst_scans(
            existing_symbols=["AAA"],
            now=NOW,
            injected={
                "known_tickers": {"NEWZ"},
                "news_items": [
                    {
                        "title": "NEWZ announces contract",
                        "published_ts": (NOW - timedelta(hours=3)).timestamp(),
                        "tickers": ["NEWZ"],
                        "source": "Test",
                    }
                ],
                "premarket_rows": [
                    {
                        "symbol": "CSBR",
                        "company": "Champions Oncology",
                        "price": 11.3,
                        "change_pct": 67.4,
                        "source": "StockAnalysis",
                    }
                ],
                "afterhours_rows": [],
                "overnight_rows": [
                    {
                        "symbol": "SPY",
                        "company": "SPDR S&P 500",
                        "price": 730.1,
                        "change_pct": 0.2,
                        "source": "Test Overnight",
                    }
                ],
                "x_posts": [
                    {
                        "text": "$GME seeing sudden chatter",
                        "tickers": ["GME"],
                        "published_ts": (NOW - timedelta(minutes=20)).timestamp(),
                        "source": "X",
                    }
                ],
                "skip_live_probes": True,
            },
        )
        later_visible = visible_fresh_scan_sections(later)
        self.assertIn("news", later_visible)
        self.assertIn("premarket", later_visible)
        self.assertIn("overnight", later_visible)
        self.assertIn("x_discussion", later_visible)
        self.assertNotIn("afterhours", later_visible)

    def test_fetch_ticker_news_filters_stale_headlines(self):
        class FakeResp:
            status_code = 200

            def json(self):
                return {
                    "news": [
                        {
                            "title": "Fresh",
                            "publisher": "Wire",
                            "providerPublishTime": (NOW - timedelta(hours=2)).timestamp(),
                            "link": "https://example.com/fresh",
                        },
                        {
                            "title": "Stale",
                            "publisher": "Wire",
                            "providerPublishTime": (NOW - timedelta(days=5)).timestamp(),
                            "link": "https://example.com/stale",
                        },
                    ]
                }

        import engine.market_data as md

        original = md.requests.get
        md.requests.get = lambda *args, **kwargs: FakeResp()
        try:
            rows = fetch_ticker_news("TEST", count=4, max_age_hours=24, now_utc=NOW)
        finally:
            md.requests.get = original
        self.assertEqual([r["title"] for r in rows], ["Fresh"])
        self.assertTrue(rows[0]["published"])


if __name__ == "__main__":
    unittest.main()
