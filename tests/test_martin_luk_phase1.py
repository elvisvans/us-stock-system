import unittest
import numpy as np
import pandas as pd

from engine.buy_signals import generate_buy_opportunities
from engine.minervini_vcp_scan import (
    classify_luk_tier,
    detect_pullback_reclaim,
    summarize_leaders_health,
)


def _make_pullback_df(undercut: bool = True, extended: bool = False) -> pd.DataFrame:
    dates = pd.bdate_range("2025-05-01", periods=210)
    base = np.linspace(60.0, 118.0, 210)
    close = base.copy()
    high = close * 1.012
    low = close * 0.988
    opn = close * 0.998
    vol = np.full(210, 1_500_000.0)

    if extended:
        # Parabolic surge way above 21EMA
        close[-5:] = np.array([124.0, 130.0, 137.0, 144.0, 152.0])
        high[-5:] = close[-5:] * 1.015
        low[-5:] = close[-5:] * 0.99
        opn[-5:] = close[-5:] * 0.992
    elif undercut:
        # Controlled pullback below 9/10 EMA then clean bullish reclaim on final bar
        close[-4] = 117.2
        close[-3] = 115.6
        close[-2] = 114.6
        low[-2] = 113.8
        high[-2] = 115.4
        vol[-4:-1] = 1_000_000.0
        opn[-1] = 115.2
        low[-1] = 114.9
        close[-1] = 117.6
        high[-1] = 118.1
        vol[-1] = 1_900_000.0

    return pd.DataFrame(
        {"date": dates, "open": opn, "high": high, "low": low, "close": close, "volume": vol}
    )


class TestMartinLukPhase1(unittest.TestCase):
    def test_classify_luk_tier(self):
        self.assertEqual(classify_luk_tier(120, 110, 100, 118, 88), "LEADING")
        self.assertEqual(classify_luk_tier(109, 110, 100, 112, 74), "AVERAGE")
        self.assertEqual(classify_luk_tier(95, 102, 100, 99, 60), "LAGGING")

    def test_pullback_reclaim_qualified_tight_stop(self):
        df = _make_pullback_df(undercut=True)
        res = detect_pullback_reclaim(df, rs_rank=88.0, avg_dollar_vol_m=175.0, sector_aligned=True)
        self.assertTrue(res["qualified"])
        self.assertIn(res["reclaim_ma"], ("9/10 EMA", "21 EMA"))
        self.assertGreater(res["entry_price"], res["stop_price"])
        self.assertLessEqual(res["stop_dist_pct"], 6.5)
        risk = res["entry_price"] - res["stop_price"]
        self.assertAlmostEqual(res["target_1r"], round(res["entry_price"] + risk, 2), places=2)
        self.assertAlmostEqual(res["target_2r"], round(res["entry_price"] + 2 * risk, 2), places=2)
        self.assertAlmostEqual(res["target_3r"], round(res["entry_price"] + 3 * risk, 2), places=2)

    def test_pullback_rejects_extended_and_illiquid(self):
        ext_df = _make_pullback_df(extended=True)
        self.assertFalse(detect_pullback_reclaim(ext_df, rs_rank=90.0, avg_dollar_vol_m=200.0)["qualified"])
        good_df = _make_pullback_df(undercut=True)
        self.assertFalse(detect_pullback_reclaim(good_df, rs_rank=90.0, avg_dollar_vol_m=5.0)["qualified"])

    def test_leaders_health_summary(self):
        rows = [
            {"symbol": "NVDA", "price": 140, "ret_1d": -2.1, "rs_rank": 95, "avg_dollar_vol_m": 5000, "above_10ema": False, "above_21ema": False, "above_50sma": False, "dist_21ema_pct": -4.2, "dist_50sma_pct": -2.1},
            {"symbol": "PLTR", "price": 80, "ret_1d": -1.5, "rs_rank": 92, "avg_dollar_vol_m": 2200, "above_10ema": False, "above_21ema": False, "above_50sma": True, "dist_21ema_pct": -1.8, "dist_50sma_pct": 3.0},
            {"symbol": "GEV", "price": 320, "ret_1d": 1.2, "rs_rank": 88, "avg_dollar_vol_m": 900, "above_10ema": True, "above_21ema": True, "above_50sma": True, "dist_21ema_pct": 2.4, "dist_50sma_pct": 8.0},
        ]
        summary = summarize_leaders_health(rows)
        self.assertEqual(summary["leaders_count"], 3)
        self.assertEqual(summary["status"], "DETERIORATING")
        self.assertEqual(summary["broken_21ema_count"], 2)
        self.assertEqual(summary["top_broken_leaders"][0]["symbol"], "NVDA")

    def test_buy_signals_emits_pullback_buys(self):
        df = _make_pullback_df(undercut=True)
        pb = detect_pullback_reclaim(df, rs_rank=91.0, avg_dollar_vol_m=210.0, sector_aligned=True)
        fake_cand = {
            "symbol": "TESTPB",
            "name": "Test Leader Corp",
            "sector_etf": "XLK",
            "sector_aligned": True,
            "aligned_via": "XLK",
            "price": pb["entry_price"],
            "ret_1d": 2.1,
            "rs_rank": 91.0,
            "avg_dollar_vol_m": 210.0,
            "luk_tier": "LEADING",
            "vcp_score": 78.0,
            "grade": "A (優質 VCP)",
            "setup_status": "BUILDING_BASE (右緣築底中)",
            "stop_dist_pct": pb["stop_dist_pct"],
            "stop_within_8pct": True,
            "pivot_buy": pb["entry_price"] + 2.0,
            "suggested_stop": pb["stop_price"],
            "dist_to_pivot_pct": -1.5,
            "contractions": "14% -> 8% -> 4%",
            "right_range_10d_pct": 4.0,
            "template_score": "8/8",
            "earnings_warning": False,
            "pullback_setup": pb,
        }
        out = generate_buy_opportunities(
            etf_res={"mode": "demo", "regime": {"score": 72, "light": "GREEN", "recommended_exposure_level": 2}, "rankings": [], "top_sectors": []},
            vcp_res={"mode": "demo", "total_scanned": 50, "candidates": [fake_cand], "pullback_candidates": [fake_cand]},
            sc_res={"mode": "demo", "movers": []},
            write_files=False,
        )
        self.assertEqual(len(out["pullback_buys"]), 1)
        item = out["pullback_buys"][0]
        self.assertEqual(item["engine_type"], "PULLBACK_RECLAIM")
        self.assertEqual(item["symbol"], "TESTPB")
        self.assertEqual(item["luk_tier"], "LEADING")
        self.assertEqual(out["counts"]["pullback_buys"], 1)


if __name__ == "__main__":
    unittest.main()
