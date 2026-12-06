"""
Compact Portfolio Technicals & 60D Return Vector Store.
Powers 100% client-side (zero backend required on GitHub Pages):
  - 60-day date-aligned Pearson correlation check between candidate & open trades
  - Portfolio Beta-weighted SPY exposure
  - Sector concentration guardrails
  - Overnight gap stress test (SPY -3% / 1.5x ATR)
  - Post-entry dynamic trailing stop monitor (10/21 EMA, 50 SMA, Chandelier Exit, Climax, Earnings)
"""

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from engine.config_manager import RESULTS_DIR, ensure_dirs

TECH_FILE = RESULTS_DIR / "portfolio_technicals_latest.json"


def compute_atr14(df: pd.DataFrame) -> float:
    if df is None or len(df) < 15:
        return 0.0
    h = df["high"]
    l = df["low"]
    pc = df["close"].shift(1)
    tr = pd.concat([(h - l), (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    val = float(tr.rolling(14).mean().iloc[-1])
    return 0.0 if np.isnan(val) else val


def compute_beta_vs_spy(df: pd.DataFrame, spy_df: Optional[pd.DataFrame], window: int = 60) -> float:
    if df is None or spy_df is None or len(df) < 25 or len(spy_df) < 25:
        return 1.0
    m = pd.merge(
        df[["date", "close"]].rename(columns={"close": "s"}),
        spy_df[["date", "close"]].rename(columns={"close": "m"}),
        on="date",
        how="inner",
    ).tail(window + 1)
    if len(m) < 22:
        return 1.0
    rs = m["s"].pct_change().dropna().values
    rm = m["m"].pct_change().dropna().values
    var_m = float(np.var(rm))
    if var_m <= 1e-10:
        return 1.0
    beta = float(np.cov(rs, rm, ddof=0)[0, 1] / var_m)
    return round(max(-3.0, min(4.0, beta)), 2)


def build_symbol_tech_entry(
    df: pd.DataFrame,
    spy_df: Optional[pd.DataFrame],
    ref_dates: List[str],
    sector: str = "",
    group: str = "",
    days_to_earnings: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    if df is None or len(df) < 25:
        return None
    close = df["close"]
    last = float(close.iloc[-1])
    if last <= 0:
        return None
    ema10 = float(close.ewm(span=10, adjust=False).mean().iloc[-1])
    ema21 = float(close.ewm(span=21, adjust=False).mean().iloc[-1])
    sma50 = float(close.rolling(min(50, len(close))).mean().iloc[-1])
    atr14 = compute_atr14(df)
    atr_pct = (atr14 / last * 100.0) if last > 0 else 0.0
    high_20d = float(df["high"].tail(20).max())
    ext_21_atr = ((last - ema21) / atr14) if atr14 > 1e-6 else 0.0
    beta = compute_beta_vs_spy(df, spy_df, window=60)

    # Align 60-day % returns to canonical SPY date axis
    tmp = df[["date", "close"]].copy()
    tmp["d"] = tmp["date"].dt.strftime("%Y-%m-%d")
    tmp["ret"] = tmp["close"].pct_change() * 100.0
    rmap = dict(zip(tmp["d"], tmp["ret"]))
    r60: List[Optional[float]] = []
    for d in ref_dates:
        v = rmap.get(d)
        r60.append(None if (v is None or np.isnan(v)) else round(float(v), 2))

    entry: Dict[str, Any] = {
        "p": round(last, 2),
        "e10": round(ema10, 2),
        "e21": round(ema21, 2),
        "s50": round(sma50, 2),
        "atr": round(atr14, 3),
        "atrp": round(atr_pct, 2),
        "ext": round(ext_21_atr, 2),
        "h20": round(high_20d, 2),
        "beta": beta,
        "sec": sector or "",
        "grp": group or "",
        "r60": r60,
    }
    if days_to_earnings is not None:
        entry["dte"] = int(days_to_earnings)
    return entry


def save_or_merge_technicals(
    new_entries: Dict[str, Dict[str, Any]],
    ref_dates: Optional[List[str]] = None,
    reset: bool = False,
) -> Dict[str, Any]:
    ensure_dirs()
    existing: Dict[str, Any] = {"dates": [], "symbols": {}}
    if not reset and TECH_FILE.exists():
        try:
            existing = json.loads(TECH_FILE.read_text(encoding="utf-8"))
        except Exception:
            existing = {"dates": [], "symbols": {}}

    dates = ref_dates if ref_dates else existing.get("dates", [])
    syms = {} if reset else dict(existing.get("symbols", {}))
    syms.update(new_entries)

    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "dates": dates,
        "count": len(syms),
        "symbols": syms,
    }
    # Compact JSON (no pretty whitespace) keeps bundle fast (~45 KB)
    TECH_FILE.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return payload
