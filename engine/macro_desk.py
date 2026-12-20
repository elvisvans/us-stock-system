"""
Institutional Macro Desk Engine:
1. Official US Macro Event Calendar (FOMC SEP, BLS CPI, BLS PPI, NFP, BEA PCE, Quad Witching)
   with DST-aware US Eastern -> Hong Kong (UTC+8) conversion & pre-event de-risk flags.
2. O'Neil / IBD Distribution Days (D-Days) with 25-day window + 5% rally expiration rule.
3. Rally Attempt & Follow-Through Day (FTD) confirmation tracker on SPY and QQQ.
4. Cross-Asset Risk Thermometer (VIX/VIX3M term structure, US10Y bps, DXY, HYG/IEF credit, GLD, BTC).
"""

import calendar
import json
from datetime import date, datetime, time as dtime, timezone
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from engine.config_manager import RESULTS_DIR, ensure_dirs
from engine.market_data import fetch_batch_ohlcv, generate_demo_ohlcv

ET_TZ = ZoneInfo("America/New_York")
HKT_TZ = ZoneInfo("Asia/Hong_Kong")

# Official FOMC policy decision dates (day 2, 14:00 ET) from federalreserve.gov
FOMC_DATES: List[Tuple[str, bool, str]] = [
    # (YYYY-MM-DD, has_sep_dot_plot, note)
    ("2026-12-09", True, "含 SEP 經濟預測與點陣圖"),
    ("2027-01-27", False, "利率決議與記者會"),
    ("2027-03-17", True, "含 SEP 經濟預測與點陣圖"),
    ("2027-04-28", False, "利率決議與記者會"),
    ("2027-06-09", True, "含 SEP 經濟預測與點陣圖"),
    ("2027-07-28", False, "利率決議與記者會"),
    ("2027-09-15", True, "含 SEP 經濟預測與點陣圖"),
    ("2027-10-27", False, "貨幣政策策略會議"),
    ("2027-11-17", True, "利率決議與記者會"),
    ("2028-01-26", False, "利率決議與記者會"),
]

# Official BLS CPI release dates (08:30 ET)
CPI_DATES: List[str] = [
    "2026-12-10",
    "2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13",
    "2027-05-12", "2027-06-10", "2027-07-14", "2027-08-11",
    "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10",
]

# Official BLS PPI release dates (08:30 ET)
PPI_DATES: List[str] = [
    "2026-12-15",
    "2027-01-14", "2027-02-12", "2027-03-12", "2027-04-14",
    "2027-05-13", "2027-06-11", "2027-07-15", "2027-08-10",
    "2027-09-10", "2027-10-15", "2027-11-12", "2027-12-15",
]

# Official BLS Employment Situation (Nonfarm Payrolls / NFP) release dates (08:30 ET)
NFP_EXACT: Dict[Tuple[int, int], str] = {
    (2027, 1): "2027-01-08",
    (2027, 2): "2027-02-05",
    (2027, 3): "2027-03-05",
    (2027, 4): "2027-04-02",
    (2027, 5): "2027-05-07",
    (2027, 6): "2027-06-04",
    (2027, 7): "2027-07-02",
    (2027, 8): "2027-08-06",
    (2027, 9): "2027-09-03",
    (2027, 10): "2027-10-08",
    (2027, 11): "2027-11-05",
    (2027, 12): "2027-12-03",
}

# Official BEA PCE date for Dec 2026 (shifted before Christmas Eve)
PCE_EXACT: Dict[Tuple[int, int], str] = {
    (2026, 12): "2026-12-23",
}


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    """Return nth weekday (Mon=0..Fri=4) of year/month (n=-1 for last)."""
    cal = calendar.monthcalendar(year, month)
    days = [wk[weekday] for wk in cal if wk[weekday] != 0]
    return date(year, month, days[n - 1] if n > 0 else days[n])


def _make_event(
    code: str,
    title: str,
    d_str: str,
    et_hour: int,
    et_minute: int,
    impact: str,
    note: str,
    now_utc: datetime,
    estimated: bool = False,
) -> Dict[str, Any]:
    y, m, d = [int(x) for x in d_str.split("-")]
    dt_et = datetime(y, m, d, et_hour, et_minute, tzinfo=ET_TZ)
    dt_utc = dt_et.astimezone(timezone.utc)
    dt_hkt = dt_et.astimezone(HKT_TZ)
    diff_hours = (dt_utc - now_utc).total_seconds() / 3600.0
    days_away = round(diff_hours / 24.0, 1)
    is_overnight_hkt = dt_hkt.hour < 6
    return {
        "code": code,
        "title": title,
        "impact": impact,  # HIGH | MEDIUM
        "date_et": d_str,
        "time_et": dt_et.strftime("%H:%M ET"),
        "datetime_hkt": dt_hkt.strftime("%m/%d %H:%M HKT"),
        "weekday_hkt": ["週一", "週二", "週三", "週四", "週五", "週六", "週日"][dt_hkt.weekday()],
        "iso_utc": dt_utc.isoformat(),
        "hours_away": round(diff_hours, 1),
        "days_away": days_away,
        "overnight_hkt": is_overnight_hkt,
        "estimated": estimated,
        "note": note,
    }


def build_macro_calendar(now_utc: Optional[datetime] = None, max_items: int = 8) -> Dict[str, Any]:
    now = now_utc or datetime.now(timezone.utc)
    events: List[Dict[str, Any]] = []

    for d_str, has_sep, note in FOMC_DATES:
        title = "FOMC 利率決議 (SEP 點陣圖)" if has_sep else "FOMC 利率決議"
        events.append(_make_event("FOMC", title, d_str, 14, 0, "HIGH", f"睡夢中公布 · {note}", now))

    for d_str in CPI_DATES:
        events.append(_make_event("CPI", "美國 CPI 消費者物價指數", d_str, 8, 30, "HIGH", "盤前 1 小時公布，易引發大幅跳空", now))

    for d_str in PPI_DATES:
        events.append(_make_event("PPI", "美國 PPI 生產者物價指數", d_str, 8, 30, "MEDIUM", "盤前通膨先行指標", now))

    # Add NFP (1st Friday), PCE (exact or last Friday), and Quad Witching (3rd Friday Mar/Jun/Sep/Dec)
    for year in (now.year, now.year + 1):
        for month in range(1, 13):
            if (year, month) in NFP_EXACT:
                nfp_str = NFP_EXACT[(year, month)]
                nfp_est = False
            else:
                nfp_d = _nth_weekday(year, month, calendar.FRIDAY, 1)
                if month == 1 and nfp_d.day == 1:
                    nfp_d = _nth_weekday(year, month, calendar.FRIDAY, 2)
                nfp_str = nfp_d.isoformat()
                nfp_est = True
            events.append(_make_event(
                "NFP", "美國非農就業報告 (NFP)", nfp_str, 8, 30, "HIGH",
                "盤前重磅就業數據，波動劇烈", now, estimated=nfp_est,
            ))

            if (year, month) in PCE_EXACT:
                pce_str = PCE_EXACT[(year, month)]
                pce_est = False
            else:
                pce_str = _nth_weekday(year, month, calendar.FRIDAY, -1).isoformat()
                pce_est = True
            events.append(_make_event(
                "PCE", "美國核心 PCE 物價指數", pce_str, 8, 30, "HIGH",
                "聯準會最重視之通膨指標", now, estimated=pce_est,
            ))

            if month in (3, 6, 9, 12):
                qw_d = _nth_weekday(year, month, calendar.FRIDAY, 3)
                events.append(_make_event(
                    "OPEX", "四巫日 (Quad Witching)", qw_d.isoformat(), 9, 30, "MEDIUM",
                    "股指/個股期權期貨同步結算，尾盤量能放大", now, estimated=False,
                ))

    # Keep upcoming events within the next 60 days (or just released within last 6 hours)
    upcoming = [e for e in events if -6.0 <= e["hours_away"] <= 60 * 24]
    upcoming.sort(key=lambda x: x["hours_away"])
    next_high = next((e for e in upcoming if e["impact"] == "HIGH" and e["hours_away"] >= -2.0), None)

    risk_flag = "CLEAR"
    flag_zh = "近 72 小時無重大宏觀數據"
    advice = "無即將公布之 FOMC / CPI / NFP / PCE，可依正常燈號與倉位規則操作。"

    if next_high:
        h = next_high["hours_away"]
        if h <= 24.0:
            risk_flag = "IMMINENT"
            flag_zh = f"24h 內重磅事件：{next_high['code']} ({next_high['datetime_hkt']})"
            advice = (
                "投行風控規範：重大數據前 24 小時暫緩追買高 Beta 新倉，"
                "無厚利緩衝部位嚴防跳空穿過 GTC 止損（特別是 HKT 02:00/03:00 FOMC）。"
            )
        elif h <= 96.0:
            risk_flag = "CAUTION"
            d_txt = f"{max(1, int(round(h / 24.0)))} 天內"
            flag_zh = f"{d_txt}重磅事件：{next_high['code']} ({next_high['datetime_hkt']})"
            advice = (
                f"距 {next_high['title']} 僅 {next_high['days_away']:.1f} 天"
                + ("（香港凌晨公布）" if next_high["overnight_hkt"] else "（香港晚間盤前公布）")
                + "，新開波段倉位宜控管單筆規模，避免隔夜雙向掃損。"
            )
        elif h <= 168.0:
            risk_flag = "WATCH"
            flag_zh = f"本週留意：{next_high['code']} ({next_high['datetime_hkt']})"
            advice = f"下一個重磅事件為 {next_high['title']}（{next_high['datetime_hkt']}），留意持倉獲利緩衝。"

    return {
        "risk_flag": risk_flag,
        "flag_zh": flag_zh,
        "advice": advice,
        "next_high_event": next_high,
        "upcoming": upcoming[:max_items],
    }


def compute_distribution_and_ftd(df: pd.DataFrame, symbol: str) -> Dict[str, Any]:
    """
    O'Neil / IBD Distribution Days (25-session window + 5% rally expiration rule)
    and Rally Attempt / Follow-Through Day (FTD) detection.
    """
    if df is None or len(df) < 35:
        return {"symbol": symbol, "error": "數據不足"}

    sub = df.tail(45).reset_index(drop=True)
    n = len(sub)
    win_start = max(1, n - 25)

    active_ddays: List[Dict[str, Any]] = []
    expired_count = 0

    for i in range(win_start, n):
        prev_c = float(sub["close"].iloc[i - 1])
        cur_c = float(sub["close"].iloc[i])
        prev_v = float(sub["volume"].iloc[i - 1])
        cur_v = float(sub["volume"].iloc[i])
        if prev_c <= 0 or prev_v <= 0:
            continue
        pct = ((cur_c / prev_c) - 1.0) * 100.0
        vol_ratio = cur_v / prev_v

        # Distribution Day: down >= 0.20% on strictly higher volume
        if pct <= -0.20 and cur_v > prev_v:
            # 5% Rally expiration rule: check subsequent highs/closes
            fut_high = float(sub["high"].iloc[i + 1:].max()) if i + 1 < n else cur_c
            fut_close = float(sub["close"].iloc[i + 1:].max()) if i + 1 < n else cur_c
            if max(fut_high, fut_close) >= cur_c * 1.05:
                expired_count += 1
                continue
            active_ddays.append({
                "date": str(sub["date"].iloc[i].date()),
                "pct": round(pct, 2),
                "vol_ratio": round(vol_ratio, 2),
                "close": round(cur_c, 2),
                "days_ago": (n - 1) - i,
            })

    dd_cnt = len(active_ddays)
    if dd_cnt >= 5:
        dd_status = "HIGH_RISK"
        dd_label = f"{dd_cnt} 日（機構密集派發）"
    elif dd_cnt >= 3:
        dd_status = "PRESSURE"
        dd_label = f"{dd_cnt} 日（上升承壓）"
    else:
        dd_status = "HEALTHY"
        dd_label = f"{dd_cnt} 日（籌碼健康）"

    # Follow-Through Day (FTD) & Rally Attempt tracker on last 25 sessions
    recent = sub.iloc[max(0, n - 25):].reset_index(drop=True)
    rn = len(recent)
    low_idx = int(recent["low"].idxmin())
    swing_low = float(recent["low"].iloc[low_idx])
    swing_low_date = str(recent["date"].iloc[low_idx].date())

    # Determine if index is already near highs (within 3% of 60d high -> uptrend, no FTD needed)
    high_60 = float(df["high"].tail(60).max())
    last_close = float(recent["close"].iloc[-1])
    off_high_pct = ((last_close / high_60) - 1.0) * 100.0 if high_60 > 0 else 0.0

    rally_day_1_idx: Optional[int] = None
    for j in range(low_idx, rn):
        c_j = float(recent["close"].iloc[j])
        h_j = float(recent["high"].iloc[j])
        l_j = float(recent["low"].iloc[j])
        prev_c_j = float(recent["close"].iloc[j - 1]) if j > 0 else c_j
        bar_mid = (h_j + l_j) / 2.0
        # Day 1: closes up vs prior day OR closes in upper half on reversal low day
        if (j > low_idx and c_j > prev_c_j) or (j == low_idx and h_j > l_j and c_j >= bar_mid):
            # Ensure swing_low isn't undercut after Day 1
            after_low = float(recent["low"].iloc[j:].min())
            if after_low >= swing_low * 0.999:
                rally_day_1_idx = j
                break

    ftd_state = "CORRECTION"
    ftd_label = "探底修正中（尚無反彈 Day 1）"
    ftd_day_count = 0
    ftd_event: Optional[Dict[str, Any]] = None

    if off_high_pct >= -2.5 and dd_cnt <= 3:
        ftd_state = "CONFIRMED_UPTREND"
        ftd_label = f"多頭主升（距 60 日高 {off_high_pct:+.1f}%）"
    elif rally_day_1_idx is not None:
        ftd_day_count = (rn - 1) - rally_day_1_idx + 1
        # Check for Follow-Through Day on Rally Day 4+
        for k in range(rally_day_1_idx + 3, rn):
            if k <= 0:
                continue
            pc = float(recent["close"].iloc[k - 1])
            cc = float(recent["close"].iloc[k])
            pv = float(recent["volume"].iloc[k - 1])
            cv = float(recent["volume"].iloc[k])
            if pc > 0 and pv > 0:
                gain = ((cc / pc) - 1.0) * 100.0
                if gain >= 1.25 and cv > pv:
                    ftd_event = {
                        "date": str(recent["date"].iloc[k].date()),
                        "rally_day": (k - rally_day_1_idx) + 1,
                        "gain_pct": round(gain, 2),
                        "vol_ratio": round(cv / pv, 2),
                    }
                    break
        if ftd_event:
            ftd_state = "FTD_CONFIRMED"
            ftd_label = f"FTD 確認（{ftd_event['date'][5:]} +{ftd_event['gain_pct']:.2f}% 放量）"
        else:
            ftd_state = "RALLY_ATTEMPT"
            need_txt = "等待 Day 4+ 放量 ≥+1.25%" if ftd_day_count < 4 else "已入窗口！留意放量 ≥+1.25%"
            ftd_label = f"反彈嘗試 Day {ftd_day_count}（{need_txt}）"

    return {
        "symbol": symbol,
        "last_close": round(last_close, 2),
        "off_60d_high_pct": round(off_high_pct, 2),
        "distribution_count": dd_cnt,
        "expired_by_5pct_rally": expired_count,
        "dd_status": dd_status,
        "dd_label": dd_label,
        "active_ddays": list(reversed(active_ddays)),  # newest first
        "swing_low": round(swing_low, 2),
        "swing_low_date": swing_low_date,
        "ftd_state": ftd_state,
        "ftd_label": ftd_label,
        "rally_day_count": ftd_day_count,
        "ftd_event": ftd_event,
    }


def _safe_last_chg(df: Optional[pd.DataFrame]) -> Tuple[Optional[float], Optional[float], Optional[float]]:
    if df is None or len(df) < 2:
        return None, None, None
    c = df["close"]
    last = float(c.iloc[-1])
    prev = float(c.iloc[-2])
    pct_1d = ((last / prev) - 1.0) * 100.0 if prev != 0 else 0.0
    prev_5 = float(c.iloc[-6]) if len(c) >= 6 else prev
    pct_5d = ((last / prev_5) - 1.0) * 100.0 if prev_5 != 0 else 0.0
    return last, pct_1d, pct_5d


def run_macro_desk_scan(
    force_refresh: bool = False,
    demo: bool = False,
    existing_data_map: Optional[Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]]] = None,
) -> Dict[str, Any]:
    """
    Runs full institutional macro desk snapshot and persists macro_desk_latest.json.
    Reuses existing SPY/QQQ/HYG/IEF/GLD frames when provided to avoid duplicate fetches.
    """
    ensure_dirs()
    macro_syms = [
        "^VIX", "^VIX3M", "^TNX", "DX-Y.NYB", "UUP",
        "BTC-USD", "ETH-USD", "SOL-USD", "BNB-USD", "XRP-USD",
        "SPY", "QQQ", "HYG", "IEF", "GLD",
    ]
    data_map: Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]] = {}

    if existing_data_map:
        for s in macro_syms:
            if s in existing_data_map:
                data_map[s] = existing_data_map[s]

    missing = [s for s in macro_syms if s not in data_map]
    if demo:
        for idx, s in enumerate(missing):
            data_map[s] = generate_demo_ohlcv(s, profile="benchmark_spy", days=120, seed=9000 + idx)
    elif missing:
        fetched = fetch_batch_ohlcv(missing, range_str="6mo", force_refresh=force_refresh, max_workers=8)
        data_map.update(fetched)

    spy_df = data_map["SPY"][0] if "SPY" in data_map else None
    qqq_df = data_map["QQQ"][0] if "QQQ" in data_map else None

    spy_dd = compute_distribution_and_ftd(spy_df, "SPY")
    qqq_dd = compute_distribution_and_ftd(qqq_df, "QQQ")

    # Cross-Asset Risk Strip
    vix_last, vix_1d, _ = _safe_last_chg(data_map["^VIX"][0] if "^VIX" in data_map else None)
    vix3m_last, _, _ = _safe_last_chg(data_map["^VIX3M"][0] if "^VIX3M" in data_map else None)
    vix_ratio = round(vix_last / vix3m_last, 3) if (vix_last and vix3m_last and vix3m_last > 0) else None
    if vix_ratio is None:
        vix_regime, vix_tone = "N/A", "neutral"
    elif vix_ratio >= 1.0:
        vix_regime, vix_tone = "逆價差 · 恐慌升溫", "red"
    elif vix_ratio >= 0.92:
        vix_regime, vix_tone = "偏緊 · 警戒區", "amber"
    else:
        vix_regime, vix_tone = "正價差 · 波動平穩", "green"

    tnx_df = data_map["^TNX"][0] if "^TNX" in data_map else None
    tnx_last, _, _ = _safe_last_chg(tnx_df)
    tnx_1d_bps = None
    tnx_tone = "neutral"
    tnx_note = "長債殖利率溫和"
    if tnx_df is not None and len(tnx_df) >= 2:
        # Yahoo ^TNX quotes e.g. 4.25 (or occasionally 42.5 on legacy feeds)
        c_last = float(tnx_df["close"].iloc[-1])
        c_prev = float(tnx_df["close"].iloc[-2])
        if c_last > 20.0:
            c_last /= 10.0
            c_prev /= 10.0
        tnx_last = c_last
        tnx_1d_bps = round((c_last - c_prev) * 100.0, 1)
        if tnx_1d_bps >= 8.0:
            tnx_tone = "red"
            tnx_note = "單日急彈 ≥+8bps · 壓抑成長股"
        elif tnx_1d_bps >= 4.0:
            tnx_tone = "amber"
            tnx_note = "殖利率偏升 · 留意高估值股"
        elif tnx_1d_bps <= -6.0:
            tnx_tone = "green"
            tnx_note = "殖利率回落 · 舒緩估值壓力"

    dxy_sym = "DX-Y.NYB" if "DX-Y.NYB" in data_map else ("UUP" if "UUP" in data_map else None)
    dxy_last, dxy_1d, dxy_5d = _safe_last_chg(data_map[dxy_sym][0] if dxy_sym else None)
    dxy_label = "DXY 美元指數" if dxy_sym == "DX-Y.NYB" else "UUP 美元 ETF"

    hyg_ief_ratio, hyg_ief_20d_pct, credit_note, credit_tone = None, None, "N/A", "neutral"
    if "HYG" in data_map and "IEF" in data_map:
        m = pd.merge(
            data_map["HYG"][0][["date", "close"]].rename(columns={"close": "h"}),
            data_map["IEF"][0][["date", "close"]].rename(columns={"close": "i"}),
            on="date",
            how="inner",
        )
        if len(m) >= 22:
            r = m["h"] / m["i"]
            hyg_ief_ratio = round(float(r.iloc[-1]), 4)
            hyg_ief_20d_pct = round(((float(r.iloc[-1]) / float(r.iloc[-21])) - 1.0) * 100.0, 2)
            above_ma = bool(r.iloc[-1] > r.rolling(20).mean().iloc[-1])
            if above_ma and hyg_ief_20d_pct >= 0:
                credit_note, credit_tone = "信用擴張 · Risk-On", "green"
            elif not above_ma and hyg_ief_20d_pct <= -0.8:
                credit_note, credit_tone = "利差走闊 · 信用承壓", "red"
            else:
                credit_note, credit_tone = "信用中性震盪", "amber"

    gld_last, gld_1d, gld_5d = _safe_last_chg(data_map["GLD"][0] if "GLD" in data_map else None)
    btc_last, btc_1d, btc_5d = _safe_last_chg(data_map["BTC-USD"][0] if "BTC-USD" in data_map else None)

    crypto_defs = [
        ("BTC", "Bitcoin", "BTC-USD", "BINANCE:BTCUSDT"),
        ("ETH", "Ethereum", "ETH-USD", "BINANCE:ETHUSDT"),
        ("SOL", "Solana", "SOL-USD", "BINANCE:SOLUSDT"),
        ("BNB", "BNB", "BNB-USD", "BINANCE:BNBUSDT"),
        ("XRP", "XRP", "XRP-USD", "BINANCE:XRPUSDT"),
    ]
    crypto_snapshot = []
    for code, cname, ysym, tv_sym in crypto_defs:
        clast, c1d, c5d = _safe_last_chg(data_map[ysym][0] if ysym in data_map else None)
        crypto_snapshot.append({
            "symbol": code,
            "name": cname,
            "tv_symbol": tv_sym,
            "price": round(clast, 4) if clast is not None else None,
            "change_24h": round(c1d, 2) if c1d is not None else None,
            "change_5d": round(c5d, 2) if c5d is not None else None,
        })

    cross_asset = [
        {
            "key": "vix_term",
            "label": "VIX / VIX3M",
            "value": f"{vix_last:.2f}" if vix_last is not None else "N/A",
            "sub": f"比值 {vix_ratio:.2f}x" if vix_ratio is not None else (f"1D {vix_1d:+.1f}%" if vix_1d is not None else "--"),
            "note": vix_regime,
            "tone": vix_tone,
        },
        {
            "key": "us10y",
            "label": "US 10Y 殖利率",
            "value": f"{tnx_last:.2f}%" if tnx_last is not None else "N/A",
            "sub": f"1D {tnx_1d_bps:+.1f} bps" if tnx_1d_bps is not None else "--",
            "note": tnx_note,
            "tone": tnx_tone,
        },
        {
            "key": "dxy",
            "label": dxy_label,
            "value": f"{dxy_last:.2f}" if dxy_last is not None else "N/A",
            "sub": f"1D {dxy_1d:+.2f}% · 5D {dxy_5d:+.2f}%" if dxy_1d is not None else "--",
            "note": "美元走強壓抑風險資產" if (dxy_5d is not None and dxy_5d >= 1.0) else ("美元轉弱利多風險資產" if (dxy_5d is not None and dxy_5d <= -1.0) else "匯率區間中性"),
            "tone": "amber" if (dxy_5d is not None and dxy_5d >= 1.0) else ("green" if (dxy_5d is not None and dxy_5d <= -1.0) else "neutral"),
        },
        {
            "key": "credit",
            "label": "HYG / IEF 信用",
            "value": f"{hyg_ief_ratio:.3f}" if hyg_ief_ratio is not None else "N/A",
            "sub": f"20D {hyg_ief_20d_pct:+.2f}%" if hyg_ief_20d_pct is not None else "--",
            "note": credit_note,
            "tone": credit_tone,
        },
        {
            "key": "gld",
            "label": "GLD 黃金避險",
            "value": f"${gld_last:.2f}" if gld_last is not None else "N/A",
            "sub": f"1D {gld_1d:+.2f}% · 5D {gld_5d:+.2f}%" if gld_1d is not None else "--",
            "note": "避險買盤升溫" if (gld_5d is not None and gld_5d >= 1.5) else "黃金常態波動",
            "tone": "amber" if (gld_5d is not None and gld_5d >= 2.0) else "neutral",
        },
        {
            "key": "btc",
            "label": "BTC 流動性代理",
            "value": f"${btc_last:,.0f}" if btc_last is not None else "N/A",
            "sub": f"1D {btc_1d:+.2f}% · 5D {btc_5d:+.2f}%" if btc_1d is not None else "--",
            "note": "投機流動性偏弱" if (btc_5d is not None and btc_5d <= -5.0) else ("投機風險偏好轉強" if (btc_5d is not None and btc_5d >= 5.0) else "流動性中性"),
            "tone": "red" if (btc_5d is not None and btc_5d <= -5.0) else ("green" if (btc_5d is not None and btc_5d >= 5.0) else "neutral"),
        },
    ]

    cal = build_macro_calendar()

    output = {
        "status": "ok",
        "mode": "demo" if demo else "live",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "data_as_of": str(spy_df["date"].iloc[-1].date()) if spy_df is not None else "",
        "calendar": cal,
        "distribution_ftd": {
            "SPY": spy_dd,
            "QQQ": qqq_dd,
        },
        "cross_asset": cross_asset,
        "crypto_snapshot": crypto_snapshot,
        "raw": {
            "vix": round(vix_last, 2) if vix_last is not None else None,
            "vix3m": round(vix3m_last, 2) if vix3m_last is not None else None,
            "vix_ratio": vix_ratio,
            "us10y": round(tnx_last, 3) if tnx_last is not None else None,
            "us10y_1d_bps": tnx_1d_bps,
        },
    }

    with open(RESULTS_DIR / "macro_desk_latest.json", "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)

    return output
