import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .config_manager import RESULTS_DIR, ensure_dirs, load_config, load_etf_universe
from .market_data import fetch_batch_ohlcv, generate_demo_ohlcv
from .technicals_store import (
    build_symbol_tech_entry,
    compute_atr14,
    compute_beta_vs_spy,
    save_or_merge_technicals,
)

RRG_SECTORS = ["XLK", "XLF", "XLV", "XLE", "XLI", "XLP", "XLY", "XLU", "XLB", "XLC", "XLRE"]
RRG_THEMES = ["SMH", "IGV", "IBB", "XBI", "PHO", "ITA", "GLD", "TLT", "IWM", "INDA", "IBIT"]


def _compute_rrg_points(
    data_map: Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]],
    spy_df: pd.DataFrame,
    meta_by_sym: Dict[str, Dict[str, Any]],
    score_by_sym: Dict[str, float],
) -> List[Dict[str, Any]]:
    """
    Computes JdK-style normalized Relative Rotation Graph (RS-Ratio & RS-Momentum)
    around benchmark SPY (100, 100) with 5 weekly trail points (T-4w -> Now).
    """
    target_syms = RRG_SECTORS + RRG_THEMES
    rs_ratio_series: Dict[str, pd.Series] = {}
    rs_mom_series: Dict[str, pd.Series] = {}

    spy_sub = spy_df[["date", "close"]].rename(columns={"close": "spy"})
    for sym in target_syms:
        if sym not in data_map:
            continue
        df = data_map[sym][0]
        if len(df) < 110:
            continue
        m = pd.merge(df[["date", "close"]], spy_sub, on="date", how="inner")
        if len(m) < 110:
            continue
        rs = (m["close"] / m["spy"]) * 100.0
        rs_fast = rs.ewm(span=14, adjust=False).mean()
        rs_slow = rs.ewm(span=55, adjust=False).mean()
        raw_ratio = (rs_fast / rs_slow) * 100.0
        ratio_mean = raw_ratio.rolling(60).mean()
        ratio_std = raw_ratio.rolling(60).std().replace(0, np.nan)
        jdk_ratio = 100.0 + ((raw_ratio - ratio_mean) / ratio_std).clip(-3.5, 3.5) * 2.5

        mom_roc = jdk_ratio - jdk_ratio.shift(10)
        mom_sm = mom_roc.ewm(span=8, adjust=False).mean()
        mom_mean = mom_sm.rolling(60).mean()
        mom_std = mom_sm.rolling(60).std().replace(0, np.nan)
        jdk_mom = 100.0 + ((mom_sm - mom_mean) / mom_std).clip(-3.5, 3.5) * 2.5

        if pd.isna(jdk_ratio.iloc[-1]) or pd.isna(jdk_mom.iloc[-1]):
            continue
        rs_ratio_series[sym] = jdk_ratio
        rs_mom_series[sym] = jdk_mom

    points: List[Dict[str, Any]] = []
    offsets = [-21, -16, -11, -6, -1]
    for sym in target_syms:
        if sym not in rs_ratio_series:
            continue
        jr = rs_ratio_series[sym]
        jm = rs_mom_series[sym]
        trail = []
        for off in offsets:
            if abs(off) <= len(jr):
                xr = jr.iloc[off]
                ym = jm.iloc[off]
                if not (pd.isna(xr) or pd.isna(ym)):
                    trail.append([round(float(xr), 2), round(float(ym), 2)])
        if not trail:
            continue
        cur_x, cur_y = trail[-1]
        if cur_x >= 100 and cur_y >= 100:
            quad = "LEADING"
        elif cur_x >= 100 and cur_y < 100:
            quad = "WEAKENING"
        elif cur_x < 100 and cur_y >= 100:
            quad = "IMPROVING"
        else:
            quad = "LAGGING"

        info = meta_by_sym.get(sym, {})
        points.append({
            "symbol": sym,
            "name": info.get("name", sym),
            "bucket": "sector" if sym in RRG_SECTORS else "theme",
            "x": cur_x,
            "y": cur_y,
            "quadrant": quad,
            "deemer_score": score_by_sym.get(sym, 50.0),
            "trail": trail,
        })
    return points


def _pct_return(series: pd.Series, periods: int) -> float:
    if len(series) <= periods:
        return float("nan")
    prev = float(series.iloc[-1 - periods])
    curr = float(series.iloc[-1])
    if prev <= 0:
        return float("nan")
    return (curr / prev - 1.0) * 100.0


def _compute_rsi(series: pd.Series, period: int = 14) -> float:
    if len(series) < period + 2:
        return 50.0
    delta = series.diff()
    gain = delta.clip(lower=0).rolling(period).mean()
    loss = (-delta.clip(upper=0)).rolling(period).mean()
    last_loss = float(loss.iloc[-1])
    if last_loss == 0:
        return 100.0
    rs = float(gain.iloc[-1]) / last_loss
    return 100.0 - (100.0 / (1.0 + rs))


def _compute_sctr_raw(df: pd.DataFrame) -> float:
    """
    SCTR-inspired multi-timeframe technical indicator score before universe percentile ranking:
    Long-term (60%): % above 200 EMA (30%) + 125-day ROC (30%)
    Medium-term (30%): % above 50 EMA (15%) + 20-day ROC (15%)
    Short-term (10%): 14-day RSI centered around 50 (5%) + 10-day EMA slope/PPO proxy (5%)
    """
    close = df["close"]
    last = float(close.iloc[-1])
    ema200 = float(close.ewm(span=200, adjust=False).mean().iloc[-1])
    ema50 = float(close.ewm(span=50, adjust=False).mean().iloc[-1])
    ema12 = float(close.ewm(span=12, adjust=False).mean().iloc[-1])
    ema26 = float(close.ewm(span=26, adjust=False).mean().iloc[-1])

    pct_200 = ((last / ema200) - 1.0) * 100.0 if ema200 > 0 else 0.0
    pct_50 = ((last / ema50) - 1.0) * 100.0 if ema50 > 0 else 0.0
    roc_125 = _pct_return(close, min(125, len(close) - 1))
    roc_20 = _pct_return(close, min(20, len(close) - 1))
    ppo = ((ema12 - ema26) / ema26) * 100.0 if ema26 > 0 else 0.0
    rsi14 = _compute_rsi(close, 14)

    roc_125 = 0.0 if np.isnan(roc_125) else roc_125
    roc_20 = 0.0 if np.isnan(roc_20) else roc_20

    return (
        0.30 * pct_200
        + 0.30 * roc_125
        + 0.15 * pct_50
        + 0.15 * roc_20
        + 0.05 * (rsi14 - 50.0)
        + 0.05 * (ppo * 4.0)
    )


def _compute_down_day_rs(
    df: pd.DataFrame, spy_df: pd.DataFrame, lookback: int = 40
) -> float:
    """
    Walter Deemer signature tape-reading check:
    Average excess return (ETF - SPY) on SPY down days in the last 40 sessions.
    """
    merged = pd.merge(
        df[["date", "close"]].rename(columns={"close": "etf"}),
        spy_df[["date", "close"]].rename(columns={"close": "spy"}),
        on="date",
        how="inner",
    ).tail(lookback + 1)
    if len(merged) < 10:
        return 0.0
    merged["etf_ret"] = merged["etf"].pct_change() * 100.0
    merged["spy_ret"] = merged["spy"].pct_change() * 100.0
    merged = merged.dropna()
    down_days = merged[merged["spy_ret"] <= -0.6]
    if len(down_days) < 3:
        down_days = merged.nsmallest(min(6, len(merged)), "spy_ret")
    if down_days.empty:
        return 0.0
    return float((down_days["etf_ret"] - down_days["spy_ret"]).mean())


def _compute_rs_line_metrics(
    df: pd.DataFrame, spy_df: pd.DataFrame
) -> Tuple[bool, bool, float]:
    """Compute ETF/SPY RS line vs 20d SMA and proximity to 60d RS high."""
    merged = pd.merge(
        df[["date", "close"]].rename(columns={"close": "etf"}),
        spy_df[["date", "close"]].rename(columns={"close": "spy"}),
        on="date",
        how="inner",
    )
    if len(merged) < 25:
        return False, False, 0.0
    rs = merged["etf"] / merged["spy"]
    rs_sma20 = rs.rolling(20).mean()
    rs_above_20 = bool(rs.iloc[-1] > rs_sma20.iloc[-1])
    recent_high = float(rs.tail(60).max())
    dist_rs_high = (float(rs.iloc[-1]) / recent_high - 1.0) * 100.0 if recent_high > 0 else -99.0
    rs_new_high = bool(dist_rs_high >= -1.5)
    return rs_above_20, rs_new_high, round(dist_rs_high, 2)


def _compute_ratio_above_sma(
    num_df: Optional[pd.DataFrame], den_df: Optional[pd.DataFrame], window: int = 20
) -> Optional[bool]:
    if num_df is None or den_df is None:
        return None
    merged = pd.merge(
        num_df[["date", "close"]].rename(columns={"close": "a"}),
        den_df[["date", "close"]].rename(columns={"close": "b"}),
        on="date",
        how="inner",
    )
    if len(merged) < window + 2:
        return None
    ratio = merged["a"] / merged["b"]
    return bool(ratio.iloc[-1] > ratio.rolling(window).mean().iloc[-1])


def _load_demo_etf_data(etfs: List[Dict[str, Any]]) -> Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]]:
    leaders = {"SMH", "SOXX", "IGV", "CIBR", "ITA", "URA", "PAVE", "MTUM", "FFTY", "GLD", "GDX", "IBIT", "XLK", "XLI", "XLF"}
    laggards = {"UNG", "TAN", "LIT", "TLT", "XLRE", "SQQQ", "SPXU", "UVXY"}
    out = {}
    for idx, item in enumerate(etfs):
        sym = item["symbol"]
        if sym == "SPY":
            prof = "benchmark_spy"
        elif sym in leaders:
            prof = "leader_etf"
        elif sym in laggards:
            prof = "downtrend"
        else:
            prof = "uptrend"
        out[sym] = generate_demo_ohlcv(sym, profile=prof, days=260, seed=1000 + idx)
    return out


def run_deemer_etf_scan(
    force_refresh: bool = False,
    demo: bool = False,
) -> Dict[str, Any]:
    """
    Engine 1: Walter Deemer Top-Down ETF RS Scan + Market Regime Traffic Light.
    """
    ensure_dirs()
    cfg = load_config()
    etf_cfg = cfg["scanners"]["deemer_etf"]
    universe = load_etf_universe()
    etfs = universe["etfs"]
    symbols = [e["symbol"] for e in etfs]

    if demo:
        data_map = _load_demo_etf_data(etfs)
    else:
        data_map = fetch_batch_ohlcv(symbols, range_str="1y", force_refresh=force_refresh)

    benchmark = etf_cfg.get("benchmark", "SPY")
    if benchmark not in data_map:
        return {
            "status": "error",
            "mode": "demo" if demo else "live",
            "message": f"無法取得基準指數 {benchmark} 數據（請確認網路連線，或使用 --demo 離線測試模式）。",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "regime": None,
            "top_sectors": [],
            "rankings": [],
        }

    spy_df = data_map[benchmark][0]
    windows = etf_cfg.get("roc_windows_days", [20, 40, 80, 120])
    weights = etf_cfg.get("roc_weights", [0.25, 0.30, 0.25, 0.20])

    raw_rows: List[Dict[str, Any]] = []
    for item in etfs:
        sym = item["symbol"]
        if sym not in data_map:
            continue
        df, _meta = data_map[sym]
        if len(df) < 60:
            continue

        close = df["close"]
        vol = df["volume"]
        last = float(close.iloc[-1])
        sma20 = float(close.rolling(20).mean().iloc[-1])
        sma50 = float(close.rolling(50).mean().iloc[-1])
        sma200 = float(close.rolling(min(200, len(close))).mean().iloc[-1])
        ema10 = float(close.ewm(span=10, adjust=False).mean().iloc[-1])
        ema21 = float(close.ewm(span=21, adjust=False).mean().iloc[-1])

        r1 = _pct_return(close, 1)
        r5 = _pct_return(close, 5)
        r20 = _pct_return(close, 20)
        r40 = _pct_return(close, 40)
        r80 = _pct_return(close, 80)
        r120 = _pct_return(close, min(120, len(close) - 1))

        # Deemer multi-period weighted ROC
        w_vals = [_pct_return(close, min(w, len(close) - 1)) for w in windows]
        deemer_roc = sum(
            (0.0 if np.isnan(v) else v) * wt for v, wt in zip(w_vals, weights)
        )
        sctr_raw = _compute_sctr_raw(df)
        down_day_rs = _compute_down_day_rs(df, spy_df, lookback=40)
        rs_above_20, rs_new_high, rs_dist_60h = _compute_rs_line_metrics(df, spy_df)

        avg_vol_50 = float(vol.tail(50).mean())
        avg_vol_5 = float(vol.tail(5).mean())
        vol_ratio = (avg_vol_5 / avg_vol_50) if avg_vol_50 > 0 else 1.0
        avg_dollar_vol = avg_vol_50 * last

        above_50 = last > sma50
        above_200 = last > sma200
        above_21e = last > ema21
        dual_mom_pass = bool(above_50 and above_200 and (0.0 if np.isnan(r120) else r120) > 0)

        dist_50_pct = ((last / sma50) - 1.0) * 100.0 if sma50 > 0 else 0.0
        dist_200_pct = ((last / sma200) - 1.0) * 100.0 if sma200 > 0 else 0.0
        atr14 = compute_atr14(df)
        atr_pct = (atr14 / last * 100.0) if last > 0 else 0.0
        ext_21_atr = ((last - ema21) / atr14) if atr14 > 1e-6 else 0.0
        beta_spy = compute_beta_vs_spy(df, spy_df, window=60)

        # Trend status badge
        if above_21e and above_50 and above_200 and rs_above_20:
            trend_state = "LEADING (強勢主升)"
        elif above_50 and above_200:
            trend_state = "UPTREND (多頭排列)"
        elif above_200 and not above_50:
            trend_state = "PULLBACK (回調整理)"
        else:
            trend_state = "WEAK (空頭/弱勢)"

        raw_rows.append(
            {
                "symbol": sym,
                "name": item["name"],
                "category": item["category"],
                "group": item["group"],
                "tactical": bool(item.get("tactical", False)),
                "price": round(last, 2),
                "ret_1d": round(0.0 if np.isnan(r1) else r1, 2),
                "ret_5d": round(0.0 if np.isnan(r5) else r5, 2),
                "ret_20d": round(0.0 if np.isnan(r20) else r20, 2),
                "ret_40d": round(0.0 if np.isnan(r40) else r40, 2),
                "ret_80d": round(0.0 if np.isnan(r80) else r80, 2),
                "ret_120d": round(0.0 if np.isnan(r120) else r120, 2),
                "deemer_roc": round(deemer_roc, 2),
                "sctr_raw": sctr_raw,
                "down_day_rs": round(down_day_rs, 2),
                "rs_above_20": rs_above_20,
                "rs_new_high": rs_new_high,
                "rs_dist_60h": rs_dist_60h,
                "above_21ema": above_21e,
                "above_50sma": above_50,
                "above_200sma": above_200,
                "dist_50sma_pct": round(dist_50_pct, 2),
                "dist_200sma_pct": round(dist_200_pct, 2),
                "ema10": round(ema10, 2),
                "ema21": round(ema21, 2),
                "sma50": round(sma50, 2),
                "atr14": round(atr14, 3),
                "atr_pct": round(atr_pct, 2),
                "ext_21ema_atr": round(ext_21_atr, 2),
                "beta_spy": beta_spy,
                "dual_momentum": dual_mom_pass,
                "vol_ratio_5_50": round(vol_ratio, 2),
                "avg_dollar_vol_m": round(avg_dollar_vol / 1e6, 1),
                "trend_state": trend_state,
            }
        )

    # Percentile rank SCTR & Deemer Score among non-tactical ETFs (then map tactical against distribution)
    non_tactical = [r for r in raw_rows if not r["tactical"]]
    sctr_vals = np.array([r["sctr_raw"] for r in non_tactical], dtype=float)
    deemer_vals = np.array([r["deemer_roc"] for r in non_tactical], dtype=float)
    dd_vals = np.array([r["down_day_rs"] for r in non_tactical], dtype=float)

    for r in raw_rows:
        sctr_pct = float((sctr_vals < r["sctr_raw"]).mean() * 99.0) if len(sctr_vals) else 50.0
        deemer_pct = float((deemer_vals < r["deemer_roc"]).mean() * 99.0) if len(deemer_vals) else 50.0
        dd_pct = float((dd_vals < r["down_day_rs"]).mean() * 99.0) if len(dd_vals) else 50.0
        # Blended Composite Score: 45% Deemer Multi-ROC + 35% SCTR + 20% Down-Day Resilience + RS New High Bonus
        composite = 0.45 * deemer_pct + 0.35 * sctr_pct + 0.20 * dd_pct + (5.0 if r["rs_new_high"] else 0.0)
        r["sctr_score"] = round(min(99.9, max(0.1, sctr_pct)), 1)
        r["deemer_score"] = round(min(100.0, composite), 1)
        del r["sctr_raw"]

    rankings = sorted(raw_rows, key=lambda x: x["deemer_score"], reverse=True)

    # Market Regime Traffic Light
    def _above(sym: str, ma: int, ema: bool = False) -> Optional[bool]:
        if sym not in data_map:
            return None
        c = data_map[sym][0]["close"]
        if len(c) < ma:
            return None
        val = c.ewm(span=ma, adjust=False).mean().iloc[-1] if ema else c.rolling(ma).mean().iloc[-1]
        return bool(c.iloc[-1] > val)

    spy_gt_21e = _above("SPY", 21, ema=True)
    spy_gt_50 = _above("SPY", 50)
    spy_gt_200 = _above("SPY", 200)
    qqq_gt_21e = _above("QQQ", 21, ema=True)
    qqq_gt_50 = _above("QQQ", 50)
    iwm_gt_50 = _above("IWM", 50)
    rsp_vs_spy = _compute_ratio_above_sma(
        data_map["RSP"][0] if "RSP" in data_map else None,
        spy_df,
        window=20,
    )
    qqqe_vs_qqq = _compute_ratio_above_sma(
        data_map["QQQE"][0] if "QQQE" in data_map else None,
        data_map["QQQ"][0] if "QQQ" in data_map else None,
        window=20,
    )
    hyg_vs_ief = _compute_ratio_above_sma(
        data_map["HYG"][0] if "HYG" in data_map else None,
        data_map["IEF"][0] if "IEF" in data_map else None,
        window=50,
    )

    pct_above_50 = (
        round(sum(1 for r in non_tactical if r["above_50sma"]) / len(non_tactical) * 100.0, 1)
        if non_tactical
        else 0.0
    )
    pct_above_200 = (
        round(sum(1 for r in non_tactical if r["above_200sma"]) / len(non_tactical) * 100.0, 1)
        if non_tactical
        else 0.0
    )

    score = 0.0
    if spy_gt_50:
        score += 15
    if spy_gt_200:
        score += 10
    if spy_gt_21e:
        score += 10
    if qqq_gt_50:
        score += 10
    if qqq_gt_21e:
        score += 5
    if rsp_vs_spy:
        score += 10
    if qqqe_vs_qqq:
        score += 5
    if iwm_gt_50:
        score += 10
    if hyg_vs_ief:
        score += 10
    score += round(min(15.0, (pct_above_50 / 100.0) * 15.0), 1)
    regime_score = round(min(100.0, score), 1)

    if regime_score >= 70:
        light = "GREEN"
        light_zh = "綠燈 — 強勢多頭進攻"
        rec_level = 2 if regime_score < 85 else 3
        guidance = "市場趨勢與廣度健康，積極執行引擎二 VCP 波段與強勢板塊 ETF，可逐步推進至標準／全速倉位。"
    elif regime_score >= 45:
        light = "YELLOW"
        light_zh = "黃燈 — 震盪輪動精選"
        rec_level = 1
        guidance = "大盤內部出現分化或短線整理，降至 Level 1 試探倉（風險減半），只做前 3 名最強板塊中的緊緻 VCP，+2R 果斷先落袋。"
    else:
        light = "RED"
        light_zh = "紅燈 — 防守現金保護"
        rec_level = 0
        guidance = "趨勢與廣度同步惡化！主帳戶降至 Level 0 防守現金（≤15% 倉位），停止追買突破，僅保留極強防禦／商品趨勢或觀望。"

    sector_theme_candidates = [
        r
        for r in rankings
        if not r["tactical"]
        and r["category"] in ("US Sector", "Industry Theme", "Commodity & Macro")
        and r["dual_momentum"]
    ]
    top_n = int(etf_cfg.get("top_n_sectors", 5))
    top_sectors = sector_theme_candidates[:top_n]
    down_day_leaders = sorted(
        [r for r in non_tactical if r["above_50sma"]],
        key=lambda x: x["down_day_rs"],
        reverse=True,
    )[:8]

    regime = {
        "score": regime_score,
        "light": light,
        "light_zh": light_zh,
        "recommended_exposure_level": rec_level,
        "guidance": guidance,
        "signals": {
            "SPY > 21EMA": spy_gt_21e,
            "SPY > 50SMA": spy_gt_50,
            "SPY > 200SMA": spy_gt_200,
            "QQQ > 21EMA": qqq_gt_21e,
            "QQQ > 50SMA": qqq_gt_50,
            "IWM > 50SMA (小型股廣度)": iwm_gt_50,
            "RSP/SPY 轉強 (等權廣度)": rsp_vs_spy,
            "QQQE/QQQ 轉強 (科技廣度)": qqqe_vs_qqq,
            "HYG/IEF 轉強 (信用風險偏好)": hyg_vs_ief,
        },
        "breadth": {
            "etfs_above_50sma_pct": pct_above_50,
            "etfs_above_200sma_pct": pct_above_200,
            "total_non_tactical_scanned": len(non_tactical),
        },
    }

    meta_by_sym = {e["symbol"]: e for e in etfs}
    score_by_sym = {r["symbol"]: r["deemer_score"] for r in rankings}
    rrg_points = _compute_rrg_points(data_map, spy_df, meta_by_sym, score_by_sym)

    ref_dates = spy_df["date"].tail(60).dt.strftime("%Y-%m-%d").tolist()
    etf_tech: Dict[str, Dict[str, Any]] = {}
    for item in etfs:
        sym = item["symbol"]
        if sym in data_map:
            ent = build_symbol_tech_entry(
                data_map[sym][0], spy_df, ref_dates,
                sector=item.get("category", ""), group=item.get("group", ""),
            )
            if ent:
                etf_tech[sym] = ent
    save_or_merge_technicals(etf_tech, ref_dates=ref_dates, reset=True)

    output = {
        "status": "ok",
        "mode": "demo" if demo else "live",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "data_as_of": str(spy_df["date"].iloc[-1].date()),
        "regime": regime,
        "top_sectors": top_sectors,
        "down_day_leaders": down_day_leaders,
        "rrg_points": rrg_points,
        "rankings": rankings,
    }

    # Persist JSON + Markdown + TradingView watchlist
    with open(RESULTS_DIR / "deemer_etf_latest.json", "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)

    tv_list = ",".join([r["symbol"] for r in rankings if not r["tactical"]][:20])
    with open(RESULTS_DIR / "deemer_top20_tradingview.txt", "w", encoding="utf-8") as f:
        f.write(tv_list)

    md_lines = [
        f"# Walter Deemer ETF 相對強弱掃描報告 ({output['data_as_of']})",
        f"- 模式：`{output['mode']}` ｜ 市場燈號：**{regime['light_zh']}**（{regime['score']}/100，建議敞口 Level {rec_level}）",
        f"- 廣度：`{pct_above_50}%` ETF 站上 50SMA ｜ `{pct_above_200}%` 站上 200SMA",
        f"- 操作指引：{guidance}",
        "",
        "## 前 10 名強勢領頭 ETF（非槓桿）",
        "| 排名 | 代號 | 名稱 | 類別 | 價格 | Deemer分 | SCTR | 20D% | 40D% | 80D% | 下跌日超額RS | RS近60日新高 | 雙動能 |",
        "|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|",
    ]
    for i, r in enumerate([x for x in rankings if not x["tactical"]][:10], 1):
        md_lines.append(
            f"| {i} | **{r['symbol']}** | {r['name']} | {r['category']} | {r['price']} | "
            f"{r['deemer_score']} | {r['sctr_score']} | {r['ret_20d']}% | {r['ret_40d']}% | "
            f"{r['ret_80d']}% | {r['down_day_rs']:+.2f}% | {'YES' if r['rs_new_high'] else '-'} | "
            f"{'PASS' if r['dual_momentum'] else '-'} |"
        )
    with open(RESULTS_DIR / "deemer_etf_latest.md", "w", encoding="utf-8") as f:
        f.write("\n".join(md_lines))

    return output
