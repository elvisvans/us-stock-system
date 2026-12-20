"""
Forward Signal Performance Audit Engine (No lookahead / no synthetic history).
Persists a rolling ledger of real daily buy recommendations (signal_ledger.json)
and automatically backfills T+1 / T+5 / T+10 / T+20 forward returns, MFE (max favorable R),
MAE (max adverse R), and Stop vs +2R outcome on every subsequent scan.
"""

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd

from engine.config_manager import RESULTS_DIR, ensure_dirs
from engine.market_data import fetch_batch_ohlcv


def _load_ledger(path: Optional[Path]) -> List[Dict[str, Any]]:
    if not path or not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return list(raw.get("signals", []))
        if isinstance(raw, list):
            return list(raw)
    except Exception:
        pass
    return []


def _compute_engine_stats(signals: List[Dict[str, Any]], engine_key: str) -> Dict[str, Any]:
    rows = signals if engine_key == "ALL" else [s for s in signals if s.get("engine_type") == engine_key]
    t1_vals = [s["ret_t1"] for s in rows if s.get("ret_t1") is not None]
    t5_vals = [s["ret_t5"] for s in rows if s.get("ret_t5") is not None]
    t10_vals = [s["ret_t10"] for s in rows if s.get("ret_t10") is not None]
    t20_vals = [s["ret_t20"] for s in rows if s.get("ret_t20") is not None]
    mfe_r = [s["mfe_r"] for s in rows if s.get("mfe_r") is not None]
    mae_r = [s["mae_r"] for s in rows if s.get("mae_r") is not None]

    hit_2r = sum(1 for s in rows if s.get("outcome") == "TARGET_2R")
    hit_stop = sum(1 for s in rows if s.get("outcome") == "STOP_HIT")
    resolved = hit_2r + hit_stop

    return {
        "engine": engine_key,
        "tracked": len(rows),
        "t1_count": len(t1_vals),
        "t5_count": len(t5_vals),
        "win_rate_t5": round(sum(1 for v in t5_vals if v > 0) / len(t5_vals) * 100.0, 1) if t5_vals else None,
        "avg_ret_t1": round(sum(t1_vals) / len(t1_vals), 2) if t1_vals else None,
        "avg_ret_t5": round(sum(t5_vals) / len(t5_vals), 2) if t5_vals else None,
        "avg_ret_t10": round(sum(t10_vals) / len(t10_vals), 2) if t10_vals else None,
        "avg_ret_t20": round(sum(t20_vals) / len(t20_vals), 2) if t20_vals else None,
        "avg_mfe_r": round(sum(mfe_r) / len(mfe_r), 2) if mfe_r else None,
        "avg_mae_r": round(sum(mae_r) / len(mae_r), 2) if mae_r else None,
        "hit_2r": hit_2r,
        "hit_stop": hit_stop,
        "resolved": resolved,
        "target_2r_rate": round(hit_2r / resolved * 100.0, 1) if resolved else None,
    }


def update_signal_ledger(
    buy_ops: Optional[Dict[str, Any]],
    prev_ledger_path: Optional[Path] = None,
    max_entries: int = 240,
    fetch_prices: bool = True,
    price_frames: Optional[Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]]] = None,
) -> Dict[str, Any]:
    """
    Appends today's unique (market_date, symbol) buy signals and backfills forward performance
    from subsequent daily OHLCV bars. Never fabricates historical calls.
    """
    ensure_dirs()
    now_iso = datetime.now(timezone.utc).isoformat()
    signals = _load_ledger(prev_ledger_path)

    existing_keys = {(s.get("market_date"), s.get("symbol")) for s in signals}

    # 1. Record new real signals from buy_opportunities_latest.json
    if buy_ops:
        m_date = str(buy_ops.get("data_as_of") or now_iso[:10])
        light = (buy_ops.get("posture") or {}).get("light", "")
        pool: List[Dict[str, Any]] = []
        pool.extend(buy_ops.get("top_picks") or [])
        pool.extend((buy_ops.get("etf_buys") or [])[:5])
        pool.extend((buy_ops.get("vcp_buys") or [])[:6])
        pool.extend((buy_ops.get("smallcap_buys") or [])[:6])

        seen_today = set()
        for item in pool:
            sym = (item.get("symbol") or "").upper().strip()
            if not sym or sym in seen_today:
                continue
            seen_today.add(sym)
            if (m_date, sym) in existing_keys:
                continue
            entry = float(item.get("entry_price") or item.get("price") or 0)
            stop = float(item.get("stop_price") or 0)
            if entry <= 0 or stop <= 0 or stop >= entry:
                continue
            r_dist = round(entry - stop, 4)
            target_2r = round(entry + 2.0 * r_dist, 2)
            signals.insert(0, {
                "id": f"{m_date}_{sym}",
                "market_date": m_date,
                "recorded_at": now_iso,
                "symbol": sym,
                "name": (item.get("name") or sym)[:28],
                "engine_type": item.get("engine_type", "UNKNOWN"),
                "grade": item.get("grade", ""),
                "action_zh": item.get("action_zh", ""),
                "confidence": round(float(item.get("confidence") or 0), 1),
                "regime_light": light,
                "entry_ref": round(entry, 2),
                "stop_price": round(stop, 2),
                "target_2r": round(target_2r, 2),
                "r_dist": round(r_dist, 4),
                "days_elapsed": 0,
                "last_price": round(float(item.get("price") or entry), 2),
                "current_ret_pct": 0.0,
                "current_r": 0.0,
                "ret_t1": None,
                "ret_t5": None,
                "ret_t10": None,
                "ret_t20": None,
                "mfe_pct": None,
                "mae_pct": None,
                "mfe_r": None,
                "mae_r": None,
                "outcome": "TRACKING",
                "outcome_date": "",
            })
            existing_keys.add((m_date, sym))

    # 2. Backfill forward performance for any entry with < 20 completed trading days
    need_syms = sorted({
        s["symbol"]
        for s in signals
        if int(s.get("days_elapsed") or 0) < 20
    })

    frames: Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]] = dict(price_frames or {})
    missing = [sym for sym in need_syms if sym not in frames]
    if fetch_prices and missing:
        try:
            fetched = fetch_batch_ohlcv(missing, range_str="3mo", force_refresh=False, max_workers=10)
            frames.update(fetched)
        except Exception:
            pass

    for s in signals:
        entry = float(s.get("entry_ref") or 0)
        stop = float(s.get("stop_price") or 0)
        if entry > 0 and stop > 0 and entry > stop:
            r_dist_norm = max(0.0001, float(s.get("r_dist") or (entry - stop)))
            s["r_dist"] = round(r_dist_norm, 4)
            s["target_2r"] = round(entry + 2.0 * r_dist_norm, 2)

        sym = s["symbol"]
        if sym not in frames:
            continue
        df = frames[sym][0]
        if df is None or df.empty:
            continue
        try:
            m_dt = pd.to_datetime(s["market_date"]).date()
            fwd = df[df["date"].dt.date > m_dt].reset_index(drop=True)
        except Exception:
            continue

        if fwd.empty:
            s["days_elapsed"] = 0
            continue

        r_dist = max(0.0001, float(s.get("r_dist") or (entry - stop)))
        t2r = round(entry + 2.0 * r_dist, 2)
        s["target_2r"] = t2r
        n_fwd = len(fwd)
        s["days_elapsed"] = n_fwd

        last_c = float(fwd["close"].iloc[-1])
        s["last_price"] = round(last_c, 2)
        s["current_ret_pct"] = round(((last_c / entry) - 1.0) * 100.0, 2)
        s["current_r"] = round((last_c - entry) / r_dist, 2)

        for horizon, field in ((1, "ret_t1"), (5, "ret_t5"), (10, "ret_t10"), (20, "ret_t20")):
            if n_fwd >= horizon:
                hc = float(fwd["close"].iloc[horizon - 1])
                s[field] = round(((hc / entry) - 1.0) * 100.0, 2)

        win = fwd.iloc[:20]
        max_h = float(win["high"].max())
        min_l = float(win["low"].min())
        s["mfe_pct"] = round(((max_h / entry) - 1.0) * 100.0, 2)
        s["mae_pct"] = round(((min_l / entry) - 1.0) * 100.0, 2)
        s["mfe_r"] = round((max_h - entry) / r_dist, 2)
        s["mae_r"] = round((min_l - entry) / r_dist, 2)

        # Conservative chronological check: if both hit same bar, count STOP_HIT first
        outcome = "TRACKING"
        out_date = ""
        for _, row in win.iterrows():
            lo = float(row["low"])
            hi = float(row["high"])
            d_txt = str(row["date"].date())
            if lo <= stop:
                outcome = "STOP_HIT"
                out_date = d_txt
                break
            if hi >= t2r:
                outcome = "TARGET_2R"
                out_date = d_txt
                break
        if outcome == "TRACKING" and n_fwd >= 20:
            outcome = "EXPIRED_20D"
            out_date = str(win["date"].iloc[-1].date())
        s["outcome"] = outcome
        s["outcome_date"] = out_date

    # Sort newest first and cap length
    signals.sort(key=lambda x: (x.get("market_date", ""), float(x.get("confidence") or 0)), reverse=True)
    signals = signals[:max_entries]

    by_engine = [
        _compute_engine_stats(signals, eng)
        for eng in ("ALL", "ETF_DEEMER", "VCP_SWING", "EP_GAP", "SMALLCAP_INTRA")
    ]
    unique_dates = sorted({s["market_date"] for s in signals}, reverse=True)

    output = {
        "updated_at": now_iso,
        "total_signals": len(signals),
        "trading_days_logged": len(unique_dates),
        "first_date": unique_dates[-1] if unique_dates else "",
        "latest_date": unique_dates[0] if unique_dates else "",
        "by_engine": by_engine,
        "signals": signals,
    }

    (RESULTS_DIR / "signal_ledger.json").write_text(
        json.dumps(output, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return output
