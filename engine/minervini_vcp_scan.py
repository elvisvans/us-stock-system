import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .config_manager import RESULTS_DIR, ensure_dirs, load_config, load_stock_universe
from .sector_classify import enrich_rows_with_public_sectors
from .market_data import (
    days_until_earnings,
    fetch_batch_ohlcv,
    fetch_dynamic_market_screeners,
    fetch_finviz_vcp_tickers,
    generate_demo_ohlcv,
    get_us_market_session,
)


def _ret(series: pd.Series, periods: int) -> float:
    if len(series) <= periods:
        return 0.0
    p0 = float(series.iloc[-1 - periods])
    p1 = float(series.iloc[-1])
    return ((p1 / p0) - 1.0) * 100.0 if p0 > 0 else 0.0


def _compute_ibd_rs_raw(close: pd.Series) -> float:
    """IBD-style weighted Relative Strength: 40% 3M + 20% 6M + 20% 9M + 20% 12M."""
    n = len(close) - 1
    r63 = _ret(close, min(63, n))
    r126 = _ret(close, min(126, n))
    r189 = _ret(close, min(189, n))
    r252 = _ret(close, min(252, n))
    return 0.40 * r63 + 0.20 * r126 + 0.20 * r189 + 0.20 * r252


def _window_range_pct(df: pd.DataFrame, lookback: int) -> float:
    sub = df.tail(lookback)
    hi = float(sub["high"].max())
    lo = float(sub["low"].min())
    return ((hi - lo) / hi) * 100.0 if hi > 0 else 99.0


def _compute_atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    hi = df["high"]
    lo = df["low"]
    prev_c = df["close"].shift(1)
    tr = pd.concat([(hi - lo), (hi - prev_c).abs(), (lo - prev_c).abs()], axis=1).max(axis=1)
    return tr.rolling(period).mean()


def classify_luk_tier(
    price: float,
    sma50: float,
    sma150: float,
    ema21: float,
    rs_rank: float,
) -> str:
    """
    Martin Luk 3-tier daily watchlist taxonomy (Leading / Average / Lagging)
    based on price vs 50MA & 150MA structure and relative strength.
    """
    if price > sma50 and sma50 > sma150 and price >= ema21 * 0.995 and rs_rank >= 78.0:
        return "LEADING"
    if price >= sma150 and (price >= sma50 * 0.97 or rs_rank >= 70.0):
        return "AVERAGE"
    return "LAGGING"


def detect_pullback_reclaim(
    df: pd.DataFrame,
    rs_rank: float,
    avg_dollar_vol_m: float,
    sector_aligned: bool = False,
    pace_mult: float = 1.0,
) -> Dict[str, Any]:
    """
    Martin Luk Pullback & Short-MA Reclaim detector (>=80% of his 2025-2026 entries).
    Finds liquid RS leaders above stacked 50/150MA that recently pulled into or briefly
    undercut 9/10/21 EMA and reclaimed with a tight swing-low stop (1.5%-6.5%).
    """
    empty = {
        "qualified": False,
        "reclaim_ma": "",
        "entry_price": None,
        "stop_price": None,
        "stop_dist_pct": None,
        "target_1r": None,
        "target_2r": None,
        "target_3r": None,
        "pullback_score": 0.0,
        "reason_zh": "",
    }
    if len(df) < 155 or rs_rank < 75.0 or avg_dollar_vol_m < 15.0:
        return empty

    close = df["close"]
    high = df["high"]
    low = df["low"]
    opn = df["open"]
    vol = df["volume"]

    last = float(close.iloc[-1])
    if last < 10.0:
        return empty

    ema9_s = close.ewm(span=9, adjust=False).mean()
    ema10_s = close.ewm(span=10, adjust=False).mean()
    ema21_s = close.ewm(span=21, adjust=False).mean()
    sma50_v = float(close.rolling(50).mean().iloc[-1])
    sma150_v = float(close.rolling(150).mean().iloc[-1])

    if not (last > sma50_v and sma50_v > sma150_v):
        return empty

    ema9 = float(ema9_s.iloc[-1])
    ema10 = float(ema10_s.iloc[-1])
    ema21 = float(ema21_s.iloc[-1])
    atr14 = float(_compute_atr(df, 14).iloc[-1])
    dist_ema21_pct = ((last / ema21) - 1.0) * 100.0 if ema21 > 0 else 99.0
    ext_21_atr = ((last - ema21) / atr14) if atr14 > 1e-6 else 99.0

    # Reject overextended chases
    if dist_ema21_pct > 5.5 or ext_21_atr > 2.2:
        return empty

    recent4_low = float(low.tail(4).min())
    touched_21 = recent4_low <= ema21 * 1.015
    touched_10 = recent4_low <= max(ema9, ema10) * 1.008
    if not (touched_21 or touched_10):
        return empty

    hi_today = float(high.iloc[-1])
    lo_today = float(low.iloc[-1])
    bar_span = max(0.01, hi_today - lo_today)
    close_pos = (last - lo_today) / bar_span
    bullish_bar = last >= float(opn.iloc[-1]) * 0.997 or close_pos >= 0.55

    reclaimed_9_10 = last >= min(ema9, ema10) * 0.996 and touched_10
    reclaimed_21 = last >= ema21 * 0.996 and touched_21 and bullish_bar
    if not (reclaimed_9_10 or reclaimed_21):
        return empty

    reclaim_ma = "9/10 EMA" if reclaimed_9_10 else "21 EMA"
    undercut = (recent4_low < min(ema9, ema10) * 0.998) if reclaimed_9_10 else (recent4_low < ema21 * 0.998)

    # Tight stop right beneath 3-day pullback swing low
    swing_low_3d = float(low.tail(3).min())
    raw_stop = round(swing_low_3d * 0.996, 2)
    if raw_stop >= last:
        raw_stop = round(last * 0.975, 2)
    stop_dist_pct = ((last - raw_stop) / last) * 100.0 if last > 0 else 99.0
    if stop_dist_pct < 1.2:
        raw_stop = round(last * 0.985, 2)
        stop_dist_pct = ((last - raw_stop) / last) * 100.0
    if stop_dist_pct > 6.5:
        return empty

    vol50 = float(vol.tail(50).mean())
    vol3_prev = float(vol.iloc[-4:-1].mean()) if len(vol) >= 4 else vol50
    dry_pullback = (vol3_prev / vol50) if vol50 > 0 else 1.0
    today_rvol = (float(vol.iloc[-1]) / vol50) * pace_mult if vol50 > 0 else 1.0

    score = 52.0
    score += min(18.0, (rs_rank - 75.0) * 0.72)
    if stop_dist_pct <= 3.5:
        score += 12.0
    elif stop_dist_pct <= 5.0:
        score += 7.0
    if undercut:
        score += 6.0
    if dry_pullback <= 0.85:
        score += 5.0
    if today_rvol >= 1.1:
        score += 4.0
    if avg_dollar_vol_m >= 50.0:
        score += 5.0
    if sector_aligned:
        score += 6.0
    score = round(min(99.0, score), 1)

    risk = max(0.01, last - raw_stop)
    action_desc = "跌穿後收回" if undercut else "回踩守穩"
    reason_zh = (
        f"強勢領頭股（RS {rs_rank:.0f}，日成交額 ${avg_dollar_vol_m:.0f}M）{action_desc} {reclaim_ma}，"
        f"止損僅 -{stop_dist_pct:.1f}%（建議切 15m 圖確認收回低點微調止損）"
    )

    return {
        "qualified": True,
        "reclaim_ma": reclaim_ma,
        "undercut_reclaim": bool(undercut),
        "entry_price": round(last, 2),
        "stop_price": round(raw_stop, 2),
        "stop_dist_pct": round(stop_dist_pct, 2),
        "target_1r": round(last + risk, 2),
        "target_2r": round(last + 2.0 * risk, 2),
        "target_3r": round(last + 3.0 * risk, 2),
        "pullback_score": score,
        "reason_zh": reason_zh,
    }


def summarize_leaders_health(leader_rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Early-warning market health gauge inspired by Martin Luk:
    tracks what % of high-RS leading stocks still hold 10EMA / 21EMA / 50SMA,
    plus the top former leaders currently cracking below 21EMA.
    """
    n = len(leader_rows)
    if n == 0:
        return {
            "leaders_count": 0,
            "above_10ema_pct": 0.0,
            "above_21ema_pct": 0.0,
            "above_50sma_pct": 0.0,
            "broken_21ema_count": 0,
            "status": "UNKNOWN",
            "top_broken_leaders": [],
        }

    ab10 = sum(1 for r in leader_rows if r.get("above_10ema"))
    ab21 = sum(1 for r in leader_rows if r.get("above_21ema"))
    ab50 = sum(1 for r in leader_rows if r.get("above_50sma"))
    p10 = round((ab10 / n) * 100.0, 1)
    p21 = round((ab21 / n) * 100.0, 1)
    p50 = round((ab50 / n) * 100.0, 1)

    broken = [r for r in leader_rows if not r.get("above_21ema")]
    broken.sort(key=lambda x: (float(x.get("rs_rank", 0)), float(x.get("avg_dollar_vol_m", 0))), reverse=True)

    if p21 >= 65.0 and p50 >= 75.0:
        status = "HEALTHY"
    elif p21 >= 42.0 and p50 >= 55.0:
        status = "WARNING"
    else:
        status = "DETERIORATING"

    return {
        "leaders_count": n,
        "above_10ema_pct": p10,
        "above_21ema_pct": p21,
        "above_50sma_pct": p50,
        "broken_21ema_count": len(broken),
        "status": status,
        "top_broken_leaders": [
            {
                "symbol": b["symbol"],
                "price": b["price"],
                "ret_1d": b["ret_1d"],
                "rs_rank": b["rs_rank"],
                "dist_21ema_pct": b["dist_21ema_pct"],
                "dist_50sma_pct": b["dist_50sma_pct"],
                "avg_dollar_vol_m": b["avg_dollar_vol_m"],
            }
            for b in broken[:6]
        ],
    }


def _detect_vcp_and_wyckoff(df: pd.DataFrame, pace_mult: float = 1.0) -> Dict[str, Any]:
    """
    Quantitative Minervini VCP + Wyckoff Volume Dry-Up Detector.
    Includes intraday volume pace projection (`projected_rvol`) during US regular hours
    so hourly scans catch live breakouts immediately without waiting for market close.
    """
    close = df["close"]
    high = df["high"]
    low = df["low"]
    vol = df["volume"]
    last = float(close.iloc[-1])

    # Progressive base contractions (T1 -> T2 -> T3 -> Tight Right Edge)
    t1_60d = _window_range_pct(df.iloc[-65:-25] if len(df) >= 65 else df, 40)
    t2_25d = _window_range_pct(df.iloc[-30:-10] if len(df) >= 30 else df, 20)
    t3_10d = _window_range_pct(df, 10)
    t4_5d = _window_range_pct(df, 5)

    contraction_steps = 0
    if t1_60d > t2_25d:
        contraction_steps += 1
    if t2_25d > t3_10d:
        contraction_steps += 1
    if t3_10d >= t4_5d:
        contraction_steps += 1

    # ATR compression & ADR%
    atr10 = float(_compute_atr(df, 10).iloc[-1])
    atr14 = float(_compute_atr(df, 14).iloc[-1])
    atr50 = float(_compute_atr(df, 50).iloc[-1])
    atr_ratio = (atr10 / atr50) if atr50 > 0 else 1.0
    atr_pct = (atr14 / last * 100.0) if last > 0 else 0.0
    adr20_pct = float(((high - low) / close * 100.0).tail(20).mean())

    # Wyckoff Volume Dry-Up & Accumulation Footprint (exclude partial today bar if mid-session)
    vol50 = float(vol.tail(50).mean())
    if pace_mult > 1.15 and len(vol) >= 6:
        vol5_completed = float(vol.iloc[-6:-1].mean())
    else:
        vol5_completed = float(vol.tail(5).mean())
    today_vol = float(vol.iloc[-1])
    vol_dryup_ratio = (vol5_completed / vol50) if vol50 > 0 else 1.0
    today_rvol = (today_vol / vol50) if vol50 > 0 else 1.0
    projected_rvol = round(today_rvol * pace_mult, 2)

    recent20 = df.tail(21).copy()
    recent20["chg"] = recent20["close"].diff()
    up_vol = float(recent20.loc[recent20["chg"] > 0, "volume"].sum())
    dn_vol = float(recent20.loc[recent20["chg"] < 0, "volume"].sum())
    up_down_vol_ratio = (up_vol / dn_vol) if dn_vol > 0 else 2.0

    quiet_days_10d = int((vol.tail(10) < (vol50 * 0.70)).sum()) if vol50 > 0 else 0

    # Pivot & Stop calculation
    prev_15_high = float(high.iloc[-16:-1].max()) if len(high) >= 16 else float(high.tail(15).max())
    pivot_buy = round(prev_15_high * 1.001, 2)
    dist_to_pivot_pct = ((last / pivot_buy) - 1.0) * 100.0 if pivot_buy > 0 else 0.0

    tight_low = float(low.tail(10).min())
    suggested_stop = round(tight_low * 0.995, 2)
    stop_dist_pct = ((pivot_buy - suggested_stop) / pivot_buy) * 100.0 if pivot_buy > 0 else 8.0
    stop_within_8pct = stop_dist_pct <= 8.0

    ema10 = float(close.ewm(span=10, adjust=False).mean().iloc[-1])
    ema21 = float(close.ewm(span=21, adjust=False).mean().iloc[-1])
    sma50_v = float(close.rolling(min(50, len(close))).mean().iloc[-1])
    dist_ema21_pct = ((last / ema21) - 1.0) * 100.0 if ema21 > 0 else 0.0
    ext_21ema_atr = ((last - ema21) / atr14) if atr14 > 1e-6 else 0.0
    dist_sma50_pct = ((last / sma50_v) - 1.0) * 100.0 if sma50_v > 0 else 0.0

    eff_rvol = max(today_rvol, projected_rvol)
    if -0.5 <= dist_to_pivot_pct <= 4.5 and eff_rvol >= 1.35 and float(close.iloc[-1]) > float(df["open"].iloc[-1]):
        setup_status = "BREAKING_OUT (放量突破中)"
    elif -5.0 <= dist_to_pivot_pct <= 1.5 and t3_10d <= 12.5:
        setup_status = "NEAR_PIVOT (貼近樞紐待突破)"
    elif dist_to_pivot_pct > 5.0:
        setup_status = "EXTENDED (已延伸勿追)"
    else:
        setup_status = "BUILDING_BASE (右緣築底中)"

    # VCP + Wyckoff Quality Score (0 - 70 before RS & Sector bonus)
    vcp_pts = 0.0
    if t3_10d <= 6.0:
        vcp_pts += 22
    elif t3_10d <= 9.0:
        vcp_pts += 17
    elif t3_10d <= 12.0:
        vcp_pts += 11
    elif t3_10d <= 16.0:
        vcp_pts += 5

    vcp_pts += contraction_steps * 5.0

    if atr_ratio <= 0.72:
        vcp_pts += 10
    elif atr_ratio <= 0.85:
        vcp_pts += 7
    elif atr_ratio <= 0.95:
        vcp_pts += 3

    if setup_status.startswith("BREAKING_OUT"):
        vcp_pts += 15
    elif vol_dryup_ratio <= 0.60:
        vcp_pts += 15
    elif vol_dryup_ratio <= 0.78:
        vcp_pts += 10
    elif quiet_days_10d >= 4:
        vcp_pts += 7

    if up_down_vol_ratio >= 1.4:
        vcp_pts += 8
    elif up_down_vol_ratio >= 1.1:
        vcp_pts += 5

    risk_per_share = max(0.01, pivot_buy - suggested_stop)
    target_2r = round(pivot_buy + 2.0 * risk_per_share, 2)
    target_3r = round(pivot_buy + 3.0 * risk_per_share, 2)

    return {
        "contractions": f"{round(t1_60d,1)}% → {round(t2_25d,1)}% → {round(t3_10d,1)}%",
        "t1_range_pct": round(t1_60d, 1),
        "t2_range_pct": round(t2_25d, 1),
        "right_range_10d_pct": round(t3_10d, 1),
        "right_range_5d_pct": round(t4_5d, 1),
        "contraction_steps": contraction_steps,
        "atr_squeeze_ratio": round(atr_ratio, 2),
        "atr14": round(atr14, 3),
        "atr_pct": round(atr_pct, 2),
        "adr20_pct": round(adr20_pct, 2),
        "vol_dryup_ratio": round(vol_dryup_ratio, 2),
        "today_rvol": round(today_rvol, 2),
        "projected_rvol": projected_rvol,
        "up_down_vol_ratio": round(up_down_vol_ratio, 2),
        "quiet_days_10d": quiet_days_10d,
        "ema10": round(ema10, 2),
        "ema21": round(ema21, 2),
        "sma50": round(sma50_v, 2),
        "dist_ema21_pct": round(dist_ema21_pct, 2),
        "ext_21ema_atr": round(ext_21ema_atr, 2),
        "dist_sma50_pct": round(dist_sma50_pct, 2),
        "pivot_buy": pivot_buy,
        "dist_to_pivot_pct": round(dist_to_pivot_pct, 2),
        "suggested_stop": suggested_stop,
        "stop_dist_pct": round(stop_dist_pct, 2),
        "stop_within_8pct": stop_within_8pct,
        "target_2r": target_2r,
        "target_3r": target_3r,
        "setup_status": setup_status,
        "vcp_raw_pts": round(vcp_pts, 1),
    }


def _load_top_sectors_from_latest() -> List[str]:
    p = RESULTS_DIR / "deemer_etf_latest.json"
    if not p.exists():
        return []
    try:
        with open(p, "r", encoding="utf-8") as f:
            d = json.load(f)
        return [x["symbol"] for x in d.get("top_sectors", [])]
    except Exception:
        return []


def _load_demo_stocks(stocks: List[Dict[str, Any]]) -> Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]]:
    textbook = {"NVDA", "PLTR", "CRWD", "GEV", "CEG", "AXON", "APP", "ANET", "VRT", "ISRG", "AEM", "HOOD"}
    breakouts = {"AVGO", "MU", "NET", "RKLB", "PWR", "IBKR"}
    weak = {"SMCI", "SNOW", "NVO", "LEN"}
    out = {}
    for idx, item in enumerate(stocks):
        sym = item["symbol"]
        if sym in textbook:
            prof = "vcp_textbook"
        elif sym in breakouts:
            prof = "vcp_breakout"
        elif sym in weak:
            prof = "downtrend"
        else:
            prof = "uptrend"
        out[sym] = generate_demo_ohlcv(sym, profile=prof, days=260, seed=5000 + idx)
    return out


def run_minervini_vcp_scan(
    expand_finviz: bool = True,
    force_refresh: bool = False,
    demo: bool = False,
    custom_symbols: Optional[List[str]] = None,
    screener_quotes: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Engine 2: Mark Minervini Stage-2 Trend Template + Quantitative VCP & Wyckoff VPA Scanner.
    Dynamically merges core universe with 5 live Yahoo Finance market screeners (+ optional Finviz)
    so every hourly scan sweeps 220–280+ active US growth stocks across the whole market.
    """
    ensure_dirs()
    cfg = load_config()
    vcfg = cfg["scanners"]["minervini_vcp"]
    base_universe = load_stock_universe()
    meta_map: Dict[str, Dict[str, Any]] = {s["symbol"]: dict(s) for s in base_universe}
    session_info = get_us_market_session()
    pace_mult = float(session_info["volume_pace_multiplier"]) if not demo else 1.0
    dynamic_quotes: Dict[str, Dict[str, Any]] = dict(screener_quotes or {})
    discovered_count = 0

    if custom_symbols:
        for cs in custom_symbols:
            s = cs.strip().upper()
            if s and s not in meta_map:
                meta_map[s] = {"symbol": s, "sector_etf": "CUSTOM", "broad_sector": "SPY", "theme": "Custom Watch"}
    elif expand_finviz and not demo:
        if not dynamic_quotes:
            dynamic_quotes = fetch_dynamic_market_screeners()
        for sym, q in dynamic_quotes.items():
            px = float(q.get("regularMarketPrice") or 0)
            avg_v = float(q.get("averageDailyVolume3Month") or q.get("averageDailyVolume10Day") or 0)
            if px >= 10.0 and avg_v >= 250_000 and sym not in meta_map:
                srcs = q.get("_sources", [])
                tag = "動態強勢股"
                if "growth_technology_stocks" in srcs:
                    tag = "動態科技成長"
                elif "aggressive_small_caps" in srcs:
                    tag = "動態高成長小盤"
                elif "day_gainers" in srcs:
                    tag = "當日領漲發現"
                meta_map[sym] = {
                    "symbol": sym,
                    "sector_etf": "MKT",
                    "broad_sector": "SPY",
                    "theme": tag,
                }
                discovered_count += 1

        # Optional Finviz supplement when accessible
        fv_rows = fetch_finviz_vcp_tickers(max_pages=2)
        for row in fv_rows:
            tk = row.get("Ticker", "").strip().upper()
            if tk and tk not in meta_map:
                meta_map[tk] = {
                    "symbol": tk,
                    "sector_etf": "FINVIZ",
                    "broad_sector": row.get("Sector", "US"),
                    "theme": row.get("Industry", "Finviz Stage 2"),
                    "sector_name": row.get("Sector") or "",
                    "industry": row.get("Industry") or "",
                    "sector_source": "finviz" if row.get("Sector") else "",
                }
                discovered_count += 1

    if not demo:
        enrich_rows_with_public_sectors(meta_map.values())

    symbols = list(meta_map.keys())
    if demo:
        data_map = _load_demo_stocks(list(meta_map.values()))
        spy_df = generate_demo_ohlcv("SPY", profile="benchmark_spy", days=260, seed=1000)[0]
    else:
        fetch_list = list(dict.fromkeys(symbols + ["SPY"]))
        data_map = fetch_batch_ohlcv(fetch_list, range_str="1y", force_refresh=force_refresh, max_workers=14)
        spy_df = data_map["SPY"][0] if "SPY" in data_map else None

    top_sectors = set(_load_top_sectors_from_latest())
    ref_dates = spy_df["date"].tail(60).dt.strftime("%Y-%m-%d").tolist() if spy_df is not None else []
    stock_tech: Dict[str, Dict[str, Any]] = {}

    # Step 1: Compute IBD raw RS across all fetched stocks so percentile ranking is accurate
    rs_raw_map: Dict[str, float] = {}
    for sym, (df, _m) in data_map.items():
        if len(df) >= 150:
            rs_raw_map[sym] = _compute_ibd_rs_raw(df["close"])

    rs_values = np.array(list(rs_raw_map.values()), dtype=float)
    rs_rank_map: Dict[str, float] = {}
    for sym, val in rs_raw_map.items():
        pct = float((rs_values < val).mean() * 98.0 + 1.0) if len(rs_values) else 50.0
        rs_rank_map[sym] = round(min(99.0, max(1.0, pct)), 1)

    candidates: List[Dict[str, Any]] = []
    pullback_candidates: List[Dict[str, Any]] = []
    leader_rows: List[Dict[str, Any]] = []
    luk_tier_counts: Dict[str, int] = {"LEADING": 0, "AVERAGE": 0, "LAGGING": 0}
    min_price = float(vcfg.get("min_price", 10.0))
    min_vol = float(vcfg.get("min_avg_volume_50d", 300000))
    min_above_low = float(vcfg.get("min_above_52w_low_pct", 25.0))
    max_below_high = float(vcfg.get("max_below_52w_high_pct", 25.0))
    min_rs = float(vcfg.get("min_rs_rank", 70.0))

    for sym, (df, chart_meta) in data_map.items():
        if len(df) < 200:
            continue
        close = df["close"]
        high = df["high"]
        low = df["low"]
        vol = df["volume"]
        last = float(chart_meta.get("regularMarketPrice") or close.iloc[-1])
        avg_vol_50 = float(vol.tail(50).mean())

        if last < min_price or avg_vol_50 < min_vol:
            continue

        ema9 = float(close.ewm(span=9, adjust=False).mean().iloc[-1])
        ema10_pre = float(close.ewm(span=10, adjust=False).mean().iloc[-1])
        ema21_pre = float(close.ewm(span=21, adjust=False).mean().iloc[-1])
        sma50 = float(close.rolling(50).mean().iloc[-1])
        sma150 = float(close.rolling(150).mean().iloc[-1])
        sma200_series = close.rolling(200).mean()
        sma200 = float(sma200_series.iloc[-1])
        sma200_20d_ago = float(sma200_series.iloc[-21]) if len(sma200_series) >= 21 else sma200
        avg_dollar_vol_m = round((avg_vol_50 * last) / 1e6, 1)

        hi_52w = float(high.tail(252).max())
        lo_52w = float(low.tail(252).min())
        above_52w_low_pct = ((last / lo_52w) - 1.0) * 100.0 if lo_52w > 0 else 0.0
        below_52w_high_pct = ((hi_52w - last) / hi_52w) * 100.0 if hi_52w > 0 else 99.0
        rs_rank = rs_rank_map.get(sym, 50.0)
        luk_tier = classify_luk_tier(last, sma50, sma150, ema21_pre, rs_rank)

        if rs_rank >= 65.0:
            luk_tier_counts[luk_tier] = luk_tier_counts.get(luk_tier, 0) + 1

        # Record ALL liquid RS >= 80 leaders BEFORE Stage-2 filtering (avoids survivorship bias)
        if rs_rank >= 80.0 and sym != "SPY":
            r1_raw = chart_meta.get("regularMarketChangePercent")
            r1_pre = round(float(r1_raw), 2) if r1_raw is not None else round(_ret(close, 1), 2)
            leader_rows.append(
                {
                    "symbol": sym,
                    "price": round(last, 2),
                    "ret_1d": r1_pre,
                    "rs_rank": rs_rank,
                    "avg_dollar_vol_m": avg_dollar_vol_m,
                    "above_10ema": bool(last >= ema10_pre),
                    "above_21ema": bool(last >= ema21_pre),
                    "above_50sma": bool(last >= sma50),
                    "dist_21ema_pct": round(((last / ema21_pre) - 1.0) * 100.0, 2) if ema21_pre > 0 else 0.0,
                    "dist_50sma_pct": round(((last / sma50) - 1.0) * 100.0, 2) if sma50 > 0 else 0.0,
                }
            )

        checks = {
            "price_gt_150_200": bool(last > sma150 and last > sma200),
            "sma150_gt_200": bool(sma150 > sma200),
            "sma200_trending_up": bool(sma200 > sma200_20d_ago),
            "sma50_gt_150_200": bool(sma50 > sma150 and sma50 > sma200),
            "price_gt_50": bool(last >= sma50 * 0.99),
            "above_52w_low": bool(above_52w_low_pct >= min_above_low),
            "near_52w_high": bool(below_52w_high_pct <= max_below_high),
            "rs_leader": bool(rs_rank >= min_rs),
        }
        template_passed = sum(1 for v in checks.values() if v)
        if template_passed < 7:
            continue

        vcp = _detect_vcp_and_wyckoff(df, pace_mult=pace_mult)
        s_meta = meta_map[sym]
        sector_etf = s_meta.get("sector_etf", "")
        broad_sector = s_meta.get("broad_sector", "")
        direct_align = sector_etf in top_sectors
        broad_align = broad_sector in top_sectors
        sector_aligned = bool(direct_align or broad_align)
        aligned_via = sector_etf if direct_align else (broad_sector if broad_align else "")

        # Optional screener enrichment (earnings warning + extended-hours price)
        dq = dynamic_quotes.get(sym)
        dte = days_until_earnings(dq)
        earnings_warning = bool(dte is not None and 0 <= dte <= 6)
        ext_price, ext_chg, ext_label = None, None, ""
        if dq:
            if dq.get("preMarketPrice"):
                ext_price = round(float(dq["preMarketPrice"]), 2)
                ext_chg = round(float(dq.get("preMarketChangePercent") or 0), 2)
                ext_label = "盤前"
            elif dq.get("postMarketPrice"):
                ext_price = round(float(dq["postMarketPrice"]), 2)
                ext_chg = round(float(dq.get("postMarketChangePercent") or 0), 2)
                ext_label = "盤後"

        rs_pts = round((rs_rank / 100.0) * 15.0, 1)
        tt_pts = 7.0 if template_passed == 8 else 3.0
        sec_pts = 8.0 if direct_align else (5.0 if broad_align else 0.0)
        total_score = round(min(100.0, vcp["vcp_raw_pts"] + rs_pts + tt_pts + sec_pts), 1)

        if total_score >= 82 and vcp["stop_within_8pct"] and not vcp["setup_status"].startswith("EXTENDED"):
            grade = "A+ (黃金樞紐)"
        elif total_score >= 70 and not vcp["setup_status"].startswith("EXTENDED"):
            grade = "A (優質 VCP)"
        elif total_score >= 58:
            grade = "B (強勢觀察)"
        else:
            grade = "C (延伸/鬆散)"

        ret_1d = chart_meta.get("regularMarketChangePercent")
        ret_1d_val = round(float(ret_1d), 2) if ret_1d is not None else round(_ret(close, 1), 2)

        # RS line vs SPY (detect RS New High BEFORE Price New High — red-light leader tell)
        rs_line_60h = False
        rs_dist_60h_pct = -99.0
        if spy_df is not None and len(df) >= 65:
            rm = pd.merge(
                df[["date", "close"]].rename(columns={"close": "s"}),
                spy_df[["date", "close"]].rename(columns={"close": "b"}),
                on="date",
                how="inner",
            ).tail(65)
            if len(rm) >= 55:
                rline = rm["s"] / rm["b"]
                r60_max = float(rline.tail(60).max())
                rcur = float(rline.iloc[-1])
                rs_dist_60h_pct = ((rcur / r60_max) - 1.0) * 100.0 if r60_max > 0 else -99.0
                rs_line_60h = bool(rs_dist_60h_pct >= -1.5)
        rs_new_high_before_price = bool(
            rs_line_60h and (2.5 <= below_52w_high_pct <= 24.0) and rs_rank >= 75.0
        )

        from engine.technicals_store import build_symbol_tech_entry, compute_beta_vs_spy
        beta_spy = compute_beta_vs_spy(df, spy_df, window=60)
        if ref_dates:
            t_ent = build_symbol_tech_entry(
                df, spy_df, ref_dates,
                sector=broad_sector or sector_etf,
                group=sector_etf,
                days_to_earnings=dte,
            )
            if t_ent:
                stock_tech[sym] = t_ent

        pullback_setup = detect_pullback_reclaim(
            df,
            rs_rank=rs_rank,
            avg_dollar_vol_m=avg_dollar_vol_m,
            sector_aligned=sector_aligned,
            pace_mult=pace_mult,
        )

        cand_entry = {
            "symbol": sym,
            "name": chart_meta.get("shortName") or sym,
            "sector_etf": sector_etf,
            "broad_sector": broad_sector,
            "sector_name": s_meta.get("sector_name") or "",
            "industry": s_meta.get("industry") or "",
            "sector_source": s_meta.get("sector_source") or "",
            "aligned_via": aligned_via,
            "theme": s_meta.get("theme", ""),
            "sector_aligned": sector_aligned,
            "price": round(last, 2),
            "ret_1d": ret_1d_val,
            "ret_20d": round(_ret(close, 20), 2),
            "ext_price": ext_price,
            "ext_change_pct": ext_chg,
            "ext_label": ext_label,
            "days_to_earnings": dte,
            "earnings_warning": earnings_warning,
            "rs_rank": rs_rank,
            "rs_line_60d_high": rs_line_60h,
            "rs_dist_60h_pct": round(rs_dist_60h_pct, 2),
            "rs_new_high_before_price": rs_new_high_before_price,
            "beta_spy": beta_spy,
            "template_score": f"{template_passed}/8",
            "template_passed": template_passed,
            "template_checks": checks,
            "above_52w_low_pct": round(above_52w_low_pct, 1),
            "below_52w_high_pct": round(below_52w_high_pct, 1),
            "avg_vol_50d_k": round(avg_vol_50 / 1000.0, 0),
            "avg_dollar_vol_m": avg_dollar_vol_m,
            "ema9": round(ema9, 2),
            "sma150": round(sma150, 2),
            "luk_tier": luk_tier,
            "pullback_setup": pullback_setup,
            "vcp_score": total_score,
            "grade": grade,
            **vcp,
        }
        candidates.append(cand_entry)
        if pullback_setup.get("qualified"):
            pullback_candidates.append(cand_entry)

    candidates.sort(key=lambda x: (x["vcp_score"], x["rs_rank"]), reverse=True)
    pullback_candidates.sort(
        key=lambda x: (
            float((x.get("pullback_setup") or {}).get("pullback_score", 0)),
            float(x.get("rs_rank", 0)),
            float(x.get("avg_dollar_vol_m", 0)),
        ),
        reverse=True,
    )
    leaders_health = summarize_leaders_health(leader_rows)
    if stock_tech:
        from engine.technicals_store import save_or_merge_technicals
        save_or_merge_technicals(stock_tech, ref_dates=ref_dates if ref_dates else None, reset=False)

    rs_early_count = sum(1 for c in candidates if c.get("rs_new_high_before_price"))
    actionable = [
        c
        for c in candidates
        if c["setup_status"].startswith("NEAR_PIVOT") or c["setup_status"].startswith("BREAKING_OUT")
    ]

    output = {
        "status": "ok",
        "mode": "demo" if demo else "live",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "market_session": session_info,
        "total_scanned": len(data_map),
        "dynamic_discovered": discovered_count,
        "stage2_passed": len(candidates),
        "actionable_count": len(actionable),
        "pullback_count": len(pullback_candidates),
        "rs_early_leaders_count": rs_early_count,
        "deemer_top_sectors_used": sorted(list(top_sectors)),
        "leaders_health": leaders_health,
        "luk_tier_counts": luk_tier_counts,
        "pullback_candidates": pullback_candidates[:20],
        "candidates": candidates,
    }

    with open(RESULTS_DIR / "minervini_vcp_latest.json", "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)

    tv_syms = ",".join([c["symbol"] for c in candidates[:25]])
    with open(RESULTS_DIR / "vcp_watchlist_tradingview.txt", "w", encoding="utf-8") as f:
        f.write(tv_syms)

    md_lines = [
        "# Mark Minervini VCP ＋ 威科夫量價掃描報告",
        f"- 模式：`{output['mode']}` ｜ 掃描總數：`{len(data_map)}`（含全市場動態發現 `{discovered_count}` 檔）｜ Stage 2 通過：`{len(candidates)}` ｜ 貼近樞紐/突破中：`{len(actionable)}`",
        f"- 時段：`{session_info['label_zh']}`（盤中預估量乘數 `{pace_mult}x`）",
        f"- 連動 Deemer 強勢板塊：`{', '.join(sorted(list(top_sectors))) or '尚未執行 ETF 掃描'}`",
        "",
        "## 前 15 名高分 VCP 候選股",
        "| 代號 | 評級 | 總分 | RS | 板塊ETF | 價位 | 狀態 | 波動收縮 | 5d/50d量比 | 預估RVOL | 樞紐買點 | 建議止損(距%) | 2R / 3R |",
        "|---|---|---:|---:|---|---:|---|---|---:|---:|---:|---|---|",
    ]
    for c in candidates[:15]:
        sec_tag = f"{c['sector_etf']} ★" if c["sector_aligned"] else c["sector_etf"]
        md_lines.append(
            f"| **{c['symbol']}** | {c['grade']} | {c['vcp_score']} | {c['rs_rank']} | {sec_tag} | "
            f"{c['price']} | {c['setup_status']} | {c['contractions']} | {c['vol_dryup_ratio']}x | "
            f"{c['projected_rvol']}x | {c['pivot_buy']} | {c['suggested_stop']} ({c['stop_dist_pct']}%) | "
            f"{c['target_2r']} / {c['target_3r']} |"
        )
    with open(RESULTS_DIR / "minervini_vcp_latest.md", "w", encoding="utf-8") as f:
        f.write("\n".join(md_lines))

    return output
