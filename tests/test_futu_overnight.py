import base64
import io
import json
import os
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import requests
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, padding, rsa

from engine.buy_signals import generate_buy_opportunities
from engine.catalyst_scans import (
    merge_fresh_scan_quotes,
    run_fresh_catalyst_scans,
    scan_overnight_session,
    visible_fresh_scan_sections,
)
from engine.futu_overnight import (
    FUTU_US_OVERNIGHT_PATH,
    FUTU_US_SNAPSHOT_PATH,
    FUTU_WEBAPI_BASE,
    build_futu_auth_headers,
    build_signature_payload,
    fetch_futu_capital_flow,
    fetch_futu_us_overnight_rank,
    fetch_futu_us_snapshots,
)

NOW = datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)
REPO_ROOT = Path(__file__).resolve().parent.parent


def _generate_ephemeral_rsa_pem():
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = priv.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("ascii")
    return priv.public_key(), pem


def _generate_ephemeral_ed25519_pem():
    priv = ed25519.Ed25519PrivateKey.generate()
    pem = priv.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("ascii")
    return priv.public_key(), pem


class _FakeResp:
    def __init__(self, status_code=200, payload=None):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload


def _base_injected():
    return {
        "known_tickers": {"NEWZ", "CSBR", "TROO", "WETO"},
        "news_items": [
            {
                "title": "NEWZ announces fresh catalyst",
                "published_ts": (NOW - timedelta(hours=2)).timestamp(),
                "tickers": ["NEWZ"],
                "source": "Test Wire",
            }
        ],
        "premarket_rows": [
            {
                "symbol": "CSBR",
                "company": "Champions Oncology",
                "price": 11.3,
                "change_pct": 67.4,
                "volume": 3_284_749,
                "source": "StockAnalysis",
            }
        ],
        "afterhours_rows": [
            {
                "symbol": "TROO",
                "company": "TROOPS, Inc.",
                "price": 0.9,
                "change_pct": 55.16,
                "volume": 1_200_000,
                "source": "StockAnalysis",
            }
        ],
        "x_posts": [],
        "skip_live_probes": False,
    }


class FutuOvernightTests(unittest.TestCase):
    def test_official_rsa_and_ed25519_signing_format(self):
        pub_rsa, pem_rsa = _generate_ephemeral_rsa_pem()
        # Simulate escaped \n as commonly pasted into GitHub Secrets
        pem_escaped = pem_rsa.replace("\n", "\\n")
        ts = "1782357937000"
        nonce = "test_nonce_123456"
        qs = "page_size=20&sort_dir=DESCENDING"
        headers = build_futu_auth_headers(
            app_key="DUMMY_TEST_APP_KEY",
            private_key_pem=pem_escaped,
            http_method="GET",
            request_path=FUTU_US_OVERNIGHT_PATH,
            query_string=qs,
            body_bytes=b"",
            timestamp_ms=ts,
            nonce=nonce,
        )
        self.assertEqual(headers["X-Api-Key"], "DUMMY_TEST_APP_KEY")
        self.assertEqual(headers["X-Timestamp"], ts)
        self.assertEqual(headers["X-Nonce"], nonce)
        self.assertFalse(headers["Authorization"].startswith("Bearer "))

        expected_payload = build_signature_payload(ts, "GET", FUTU_US_OVERNIGHT_PATH, qs, b"")
        self.assertEqual(expected_payload, f"{ts}\nGET\n{FUTU_US_OVERNIGHT_PATH}\n{qs}\n")
        sig_bytes = base64.b64decode(headers["Authorization"])
        # Raises InvalidSignature if anything in canonical payload or padding is wrong
        pub_rsa.verify(sig_bytes, expected_payload.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256())

        # Also verify Ed25519 private keys
        pub_ed, pem_ed = _generate_ephemeral_ed25519_pem()
        ed_headers = build_futu_auth_headers(
            app_key="DUMMY_ED_KEY",
            private_key_pem=pem_ed,
            http_method="GET",
            request_path=FUTU_US_OVERNIGHT_PATH,
            query_string=qs,
            body_bytes=b"",
            timestamp_ms=ts,
            nonce=nonce,
        )
        pub_ed.verify(base64.b64decode(ed_headers["Authorization"]), expected_payload.encode("utf-8"))

    def test_case1_with_keys_and_data_overnight_visible_and_complete(self):
        _, pem_rsa = _generate_ephemeral_rsa_pem()
        captured = {}

        def fake_get(url, headers=None, timeout=None):
            captured["url"] = url
            captured["headers"] = dict(headers or {})
            captured["timeout"] = timeout
            return _FakeResp(
                200,
                {
                    "code": 0,
                    "msg": "success",
                    "data": {
                        "items": [
                            {
                                "code": "US.WETO",
                                "name": "Webus International",
                                "overnight_price": "12.55",
                                "overnight_change_ratio": "425",
                                "overnight_change_amount": "10.16",
                                "overnight_turnover": "1250400.00",
                                "overnight_volume": "99632",
                            },
                            {
                                "code": "US.NVDA",
                                "name": "NVIDIA Corp",
                                "overnight_price": "142.30",
                                "overnight_change_ratio": "4.25",
                                "overnight_volume": "1520400",
                            },
                        ]
                    },
                },
            )

        injected = _base_injected()
        injected["futu_fetcher"] = lambda: fetch_futu_us_overnight_rank(
            app_key="DUMMY_APP_KEY_SENTINEL_111",
            private_key_pem=pem_rsa,
            http_get=fake_get,
        )
        buf_out, buf_err = io.StringIO(), io.StringIO()
        with redirect_stdout(buf_out), redirect_stderr(buf_err):
            fresh = run_fresh_catalyst_scans(existing_symbols=["NVDA"], now=NOW, injected=injected)

        self.assertTrue(captured["url"].startswith(f"{FUTU_WEBAPI_BASE}{FUTU_US_OVERNIGHT_PATH}?"))
        self.assertIn("X-Api-Key", captured["headers"])
        self.assertIn("X-Timestamp", captured["headers"])
        self.assertIn("X-Nonce", captured["headers"])
        self.assertIn("Authorization", captured["headers"])

        ov = fresh["overnight"]
        self.assertEqual(ov["status"], "ok")
        self.assertEqual(ov["kind"], "overnight")
        self.assertEqual(ov["kind_zh"], "隔夜")
        self.assertEqual(ov["source"], "Futu OpenAPI")
        self.assertIn("overnight", visible_fresh_scan_sections(fresh))
        self.assertIn("overnight", fresh["display_sections"])
        self.assertEqual(ov["tickers"], ["WETO", "NVDA"])

        first = ov["items"][0]
        self.assertEqual(first["symbol"], "WETO")
        self.assertEqual(first["code"], "US.WETO")
        self.assertEqual(first["name"], "Webus International")
        self.assertEqual(first["company"], "Webus International")
        self.assertEqual(first["overnight_price"], 12.55)
        self.assertEqual(first["price"], 12.55)
        self.assertEqual(first["overnight_change_ratio"], 425.0)
        self.assertEqual(first["change_pct"], 425.0)
        self.assertEqual(first["overnight_volume"], 99632)
        self.assertEqual(first["volume"], 99632)
        self.assertEqual(first["overnight_turnover"], 1250400.0)
        self.assertEqual(first["turnover"], 1250400.0)
        self.assertEqual(first["overnight_change_amount"], 10.16)
        self.assertTrue(first["outside_yahoo_five"])
        self.assertFalse(ov["items"][1]["outside_yahoo_five"])

        # News, premarket, afterhours unaffected
        self.assertEqual(fresh["news"]["status"], "ok")
        self.assertEqual(fresh["premarket"]["status"], "ok")
        self.assertEqual(fresh["afterhours"]["status"], "ok")

        # Secret hygiene check across JSON + stdout + stderr
        dumped = json.dumps(fresh, ensure_ascii=False) + buf_out.getvalue() + buf_err.getvalue()
        for forbidden in (
            "DUMMY_APP_KEY_SENTINEL_111",
            "BEGIN PRIVATE KEY",
            captured["headers"]["Authorization"],
            captured["headers"]["X-Nonce"],
            pem_rsa.splitlines()[1],
        ):
            self.assertNotIn(forbidden, dumped)

        # Merge into quotes preserves overnight prices
        merged = merge_fresh_scan_quotes({}, fresh, quote_fetcher=lambda _s: None)
        self.assertIn("WETO", merged)
        self.assertEqual(merged["WETO"]["overnightPrice"], 12.55)
        self.assertEqual(merged["WETO"]["overnightChangePercent"], 425.0)

    def test_case2_no_keys_hides_overnight_without_error(self):
        called = {"count": 0}

        def should_not_call(*args, **kwargs):
            called["count"] += 1
            raise AssertionError("HTTP should not be called without credentials")

        env_clean = {k: v for k, v in os.environ.items() if k not in {"FUTU_APP_KEY", "FUTU_PRIVATE_KEY"}}
        with patch.dict(os.environ, env_clean, clear=True):
            injected = _base_injected()
            injected["futu_fetcher"] = lambda: fetch_futu_us_overnight_rank(http_get=should_not_call)
            fresh = run_fresh_catalyst_scans(existing_symbols=["AAA"], now=NOW, injected=injected)

        self.assertEqual(called["count"], 0)
        self.assertEqual(fresh["overnight"]["status"], "unavailable")
        self.assertEqual(fresh["overnight"]["items"], [])
        self.assertEqual(fresh["overnight"]["tickers"], [])
        self.assertEqual(visible_fresh_scan_sections(fresh), ["news", "premarket", "afterhours"])
        self.assertNotIn("overnight", fresh["display_sections"])
        self.assertTrue(fresh["news"]["items"])
        self.assertTrue(fresh["premarket"]["items"])
        self.assertTrue(fresh["afterhours"]["items"])

    def test_case3_futu_timeout_http_error_api_error_and_bad_key_hide_overnight(self):
        _, pem_rsa = _generate_ephemeral_rsa_pem()
        secret_key = "DUMMY_SECRET_KEY_FAIL_TEST_777"

        def raise_timeout(*args, **kwargs):
            raise requests.Timeout("connect timed out")

        scenarios = [
            ("timeout", lambda: fetch_futu_us_overnight_rank(app_key=secret_key, private_key_pem=pem_rsa, http_get=raise_timeout)),
            ("http_500", lambda: fetch_futu_us_overnight_rank(app_key=secret_key, private_key_pem=pem_rsa, http_get=lambda *a, **k: _FakeResp(500, {"error": "server"}))),
            ("api_error", lambda: fetch_futu_us_overnight_rank(app_key=secret_key, private_key_pem=pem_rsa, http_get=lambda *a, **k: _FakeResp(200, {"code": -12006, "msg": "timestamp expired"}))),
            ("bad_pem", lambda: fetch_futu_us_overnight_rank(app_key=secret_key, private_key_pem="NOT_A_VALID_PRIVATE_KEY_999")),
        ]

        for label, fetcher in scenarios:
            with self.subTest(scenario=label):
                injected = _base_injected()
                injected["futu_fetcher"] = fetcher
                buf_out, buf_err = io.StringIO(), io.StringIO()
                with redirect_stdout(buf_out), redirect_stderr(buf_err):
                    fresh = run_fresh_catalyst_scans(existing_symbols=["AAA"], now=NOW, injected=injected)
                self.assertEqual(fresh["overnight"]["status"], "unavailable")
                self.assertEqual(fresh["overnight"]["items"], [])
                self.assertEqual(visible_fresh_scan_sections(fresh), ["news", "premarket", "afterhours"])
                self.assertTrue(fresh["news"]["items"])
                self.assertTrue(fresh["premarket"]["items"])
                self.assertTrue(fresh["afterhours"]["items"])
                dumped = json.dumps(fresh, ensure_ascii=False) + buf_out.getvalue() + buf_err.getvalue()
                self.assertNotIn(secret_key, dumped)
                self.assertNotIn("NOT_A_VALID_PRIVATE_KEY_999", dumped)
                self.assertNotIn("BEGIN PRIVATE KEY", dumped)

    def test_case4_futu_success_but_empty_items_hides_overnight(self):
        _, pem_rsa = _generate_ephemeral_rsa_pem()
        injected = _base_injected()
        injected["futu_fetcher"] = lambda: fetch_futu_us_overnight_rank(
            app_key="DUMMY_EMPTY_KEY",
            private_key_pem=pem_rsa,
            http_get=lambda *a, **k: _FakeResp(200, {"code": 0, "msg": "success", "data": {"items": []}}),
        )
        fresh = run_fresh_catalyst_scans(existing_symbols=["AAA"], now=NOW, injected=injected)
        self.assertEqual(fresh["overnight"]["status"], "unavailable")
        self.assertEqual(fresh["overnight"]["items"], [])
        self.assertEqual(visible_fresh_scan_sections(fresh), ["news", "premarket", "afterhours"])
        self.assertTrue(fresh["news"]["items"])
        self.assertTrue(fresh["premarket"]["items"])
        self.assertTrue(fresh["afterhours"]["items"])

    def test_case5_workflow_and_code_scope_and_secret_hygiene(self):
        wf = (REPO_ROOT / ".github" / "workflows" / "hourly_scan.yml").read_text(encoding="utf-8")
        self.assertIn("FUTU_APP_KEY: ${{ secrets.FUTU_APP_KEY }}", wf)
        self.assertIn("FUTU_PRIVATE_KEY: ${{ secrets.FUTU_PRIVATE_KEY }}", wf)
        self.assertNotIn("BEGIN PRIVATE KEY", wf)

        futu_src = (REPO_ROOT / "engine" / "futu_overnight.py").read_text(encoding="utf-8")
        self.assertIn("/api/v1.0/quote/rank/us-overnight", futu_src)
        self.assertIn("/api/v1.0/quote/snapshot", futu_src)
        self.assertIn("/capital-distribution", futu_src)
        # Ensure strictly read-only quote scope: no trading/account endpoints
        for forbidden_ep in ("/trade/", "/order", "/position", "/account", "/funds"):
            self.assertNotIn(forbidden_ep, futu_src.lower())

    def test_case6_futu_batch_snapshot_signing_spread_and_fail_silent(self):
        pub_rsa, pem_rsa = _generate_ephemeral_rsa_pem()
        captured = {}

        def fake_post(url, data=None, headers=None, timeout=None):
            captured["url"] = url
            captured["data"] = data
            captured["headers"] = dict(headers or {})
            return _FakeResp(
                200,
                {
                    "code": 0,
                    "msg": "success",
                    "data": {
                        "snapshot_list": [
                            {
                                "code": "US.HALO",
                                "last_price": "74.50",
                                "prev_close_price": "72.00",
                                "volume": "1820000",
                                "turnover": "135590000.00",
                                "turnover_rate": "1.45",
                                "bid_price": "74.45",
                                "ask_price": "74.55",
                                "is_suspend": False,
                            },
                            {
                                "code": "US.THIN",
                                "last_price": "4.00",
                                "prev_close_price": "3.80",
                                "volume": "150000",
                                "turnover": "600000.00",
                                "bid_price": "3.95",
                                "ask_price": "4.05",
                            },
                        ]
                    },
                },
            )

        snaps, status = fetch_futu_us_snapshots(
            ["HALO", "US.THIN", "HALO"],
            app_key="DUMMY_SNAP_KEY_888",
            private_key_pem=pem_rsa,
            http_post=fake_post,
            timestamp_ms="1782357999000",
            nonce="snap_nonce_abc",
        )
        self.assertEqual(status, "ok")
        self.assertEqual(captured["url"], f"{FUTU_WEBAPI_BASE}{FUTU_US_SNAPSHOT_PATH}")
        self.assertEqual(captured["headers"]["Content-Type"], "application/json")
        self.assertEqual(json.loads(captured["data"].decode("utf-8")), {"code_list": ["US.HALO", "US.THIN"]})

        # Verify cryptographic RSA signature over exact POST body SHA-256
        expected_payload = build_signature_payload(
            "1782357999000", "POST", FUTU_US_SNAPSHOT_PATH, "", captured["data"]
        )
        pub_rsa.verify(
            base64.b64decode(captured["headers"]["Authorization"]),
            expected_payload.encode("utf-8"),
            padding.PKCS1v15(),
            hashes.SHA256(),
        )

        self.assertEqual(snaps["HALO"]["turnover_usd"], 135590000.0)
        self.assertAlmostEqual(snaps["HALO"]["spread_pct"], 0.13, places=2)
        self.assertAlmostEqual(snaps["THIN"]["spread_pct"], 2.50, places=2)

        # Missing credentials -> fail silent without calling HTTP
        env_clean = {k: v for k, v in os.environ.items() if k not in {"FUTU_APP_KEY", "FUTU_PRIVATE_KEY"}}
        with patch.dict(os.environ, env_clean, clear=True):
            empty_snaps, empty_status = fetch_futu_us_snapshots(
                ["HALO"],
                http_post=lambda *a, **k: (_ for _ in ()).throw(AssertionError("should not call")),
            )
        self.assertEqual(empty_snaps, {})
        self.assertEqual(empty_status, "no_credentials")

        # HTTP 500 -> fail silent
        err_snaps, err_status = fetch_futu_us_snapshots(
            ["HALO"],
            app_key="DUMMY_SNAP_KEY_888",
            private_key_pem=pem_rsa,
            http_post=lambda *a, **k: _FakeResp(500, {"error": "down"}),
        )
        self.assertEqual(err_snaps, {})
        self.assertEqual(err_status, "http_error")

    def test_case7_futu_capital_flow_parsing_fallback_and_short_circuit(self):
        _, pem_rsa = _generate_ephemeral_rsa_pem()

        def fake_get_dist(url, headers=None, timeout=None):
            if "US.HALO/capital-distribution" in url:
                return _FakeResp(
                    200,
                    {
                        "code": 0,
                        "data": {
                            "capital_in_super": "5000000",
                            "capital_in_big": "3000000",
                            "capital_in_mid": "1000000",
                            "capital_in_small": "500000",
                            "capital_out_super": "1500000",
                            "capital_out_big": "1700000",
                            "capital_out_mid": "1200000",
                            "capital_out_small": "600000",
                        },
                    },
                )
            if "US.DIST/capital-distribution" in url:
                return _FakeResp(200, {"code": -1, "msg": "not available"})
            if "US.DIST/capital-flow" in url:
                return _FakeResp(
                    200,
                    {
                        "code": 0,
                        "data": {
                            "capital_flow_list": [
                                {"main_in_flow": "-2100000.50"},
                            ]
                        },
                    },
                )
            return _FakeResp(404, {})

        flows, status = fetch_futu_capital_flow(
            ["HALO", "DIST"],
            app_key="DUMMY_FLOW_KEY_999",
            private_key_pem=pem_rsa,
            http_get=fake_get_dist,
        )
        self.assertEqual(status, "ok")
        # (5M + 3M) - (1.5M + 1.7M) = +4.8M
        self.assertEqual(flows["HALO"]["main_net_usd"], 4800000.0)
        self.assertEqual(flows["HALO"]["tone"], "inflow")
        self.assertEqual(flows["DIST"]["main_net_usd"], -2100000.5)
        self.assertEqual(flows["DIST"]["tone"], "outflow")

        # Short-circuit on 403 Unauthorized: must NOT call remaining symbols
        calls = {"n": 0}

        def fake_unauth(url, headers=None, timeout=None):
            calls["n"] += 1
            return _FakeResp(403, {"code": 403, "msg": "forbidden"})

        unauth_flows, unauth_status = fetch_futu_capital_flow(
            ["AAA", "BBB", "CCC", "DDD"],
            app_key="DUMMY_FLOW_KEY_999",
            private_key_pem=pem_rsa,
            http_get=fake_unauth,
        )
        self.assertEqual(unauth_flows, {})
        self.assertEqual(unauth_status, "unauthorized")
        self.assertEqual(calls["n"], 1)

    def test_case8_buy_opportunities_futu_enrichment_and_dedup_warning(self):
        fake_etf = {
            "mode": "live",
            "data_as_of": "2026-12-21",
            "regime": {
                "score": 78.0,
                "light": "GREEN",
                "light_zh": "綠燈",
                "recommended_exposure_level": 2,
                "guidance": "ok",
            },
            "rankings": [],
            "top_sectors": [],
        }
        fake_vcp = {
            "mode": "live",
            "total_scanned": 50,
            "candidates": [
                {
                    "symbol": "HALO",
                    "name": "Halozyme",
                    "setup_status": "NEAR_PIVOT (貼近樞紐)",
                    "stop_dist_pct": 4.2,
                    "stop_within_8pct": True,
                    "vcp_score": 82.0,
                    "rs_rank": 92.0,
                    "dist_to_pivot_pct": -0.6,
                    "projected_rvol": 1.3,
                    "vol_dryup_ratio": 0.65,
                    "earnings_warning": False,
                    "price": 74.5,
                    "pivot_buy": 75.0,
                    "suggested_stop": 71.8,
                    "template_score": "8/8",
                    "contractions": "14%->7%->3%",
                    "right_range_10d_pct": 3.1,
                    "sector_etf": "XLV",
                    "grade": "A+",
                    "ret_1d": 1.4,
                }
            ],
        }
        fake_sc = {"mode": "live", "movers": []}

        out = generate_buy_opportunities(
            etf_res=fake_etf,
            vcp_res=fake_vcp,
            sc_res=fake_sc,
            futu_snapshot_fetcher=lambda syms: (
                {
                    "HALO": {
                        "turnover_usd": 48500000.0,
                        "turnover_rate": 1.2,
                        "bid_price": 73.80,
                        "ask_price": 75.20,
                        "spread_pct": 1.88,
                    }
                },
                "ok",
            ),
            futu_flow_fetcher=lambda syms: (
                {"HALO": {"main_net_usd": 6200000.0, "tone": "inflow", "main_net_ratio_pct": 12.8}},
                "ok",
            ),
            write_files=False,
        )
        self.assertEqual(out["futu_enrichment"]["snapshots_enriched"], 1)
        self.assertEqual(out["futu_enrichment"]["capital_flow_enriched"], 1)
        pick = out["top_picks"][0]
        self.assertEqual(pick["futu_turnover_usd"], 48500000.0)
        self.assertEqual(pick["futu_spread_pct"], 1.88)
        self.assertEqual(pick["futu_main_flow_usd"], 6200000.0)
        spread_warnings = [r for r in pick["reasons"] if "買賣價差偏寬" in r]
        # Must be appended exactly once (no duplication across top_picks & vcp_buys)
        self.assertEqual(len(spread_warnings), 1)


if __name__ == "__main__":
    unittest.main()
