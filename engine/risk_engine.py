import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from .config_manager import load_config


ENGINE_BUCKET_MAP = {
    "VCP_SWING": "core_swing",
    "ETF_DEEMER": "core_swing",
    "EP_GAP": "smallcap",
    "SMALLCAP_INTRA": "smallcap",
}


def calculate_position_size(
    engine_type: str,
    entry_price: float,
    stop_price: float,
    symbol: str = "",
    risk_pct_override: Optional[float] = None,
    exposure_level: int = 2,
    bucket_override: Optional[str] = None,
    cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Compute position size, R-multiples, Minervini staggered exit ladder,
    IBKR/Futu order ticket, and Elder/Minervini guardrail warnings.
    """
    cfg = cfg or load_config()
    acct = cfg["account"]
    rules_all = cfg["risk_rules"]

    eng = engine_type.upper()
    bucket = bucket_override or ENGINE_BUCKET_MAP.get(eng, "core_swing")
    total_equity = float(acct["total_equity_usd"])

    if bucket == "smallcap":
        bucket_equity = float(acct["smallcap_equity_usd"])
        broker = acct.get("smallcap_broker", "FUTU")
        rules = rules_all["smallcap"]
        default_risk_pct = float(rules["default_risk_per_trade_pct_of_bucket"])
        max_stop_pct = float(rules["max_stop_distance_pct"])
        max_pos_pct = float(rules["max_single_position_pct_of_bucket"])
        elder_max_pct = 2.5
    else:
        bucket_equity = float(acct["core_swing_equity_usd"])
        broker = acct.get("core_swing_broker", "IBKR")
        rules = rules_all["core_swing"]
        default_risk_pct = float(rules["default_risk_per_trade_pct_of_bucket"])
        max_stop_pct = float(rules["max_stop_distance_pct"])
        max_pos_pct = float(
            rules["max_etf_position_pct_of_bucket"]
            if eng == "ETF_DEEMER"
            else rules["max_single_position_pct_of_bucket"]
        )
        elder_max_pct = float(rules["max_risk_per_trade_pct_of_bucket"])

    # Progressive exposure multiplier (only applies to Core Swing; Small-Cap stays strictly capped)
    pe_levels = {lv["level"]: lv for lv in cfg["progressive_exposure"]["levels"]}
    lv_info = pe_levels.get(int(exposure_level), pe_levels[2])
    pe_mult = float(lv_info["risk_multiplier"]) if bucket == "core_swing" else 1.0

    if entry_price <= 0 or stop_price <= 0 or stop_price >= entry_price:
        return {
            "status": "error",
            "message": "進場價必須大於止損價，且兩者均須 > 0。",
        }

    risk_per_share = round(entry_price - stop_price, 6)
    stop_dist_pct = (risk_per_share / entry_price) * 100.0

    base_risk_pct = float(risk_pct_override) if risk_pct_override is not None else default_risk_pct
    effective_risk_pct = round(base_risk_pct * pe_mult, 3)
    target_risk_usd = round(bucket_equity * (effective_risk_pct / 100.0), 6)

    # Cap smallcap risk against total equity hard limit
    warnings: List[Dict[str, str]] = []
    if bucket == "smallcap":
        max_total_risk_usd = total_equity * (float(rules["max_risk_per_trade_pct_of_total_equity"]) / 100.0)
        if target_risk_usd > max_total_risk_usd:
            target_risk_usd = max_total_risk_usd
            warnings.append(
                {
                    "level": "amber",
                    "text": f"已觸及小盤單筆總資金上限 ({rules['max_risk_per_trade_pct_of_total_equity']}% = ${max_total_risk_usd:,.0f})，自動壓低風險金額。",
                }
            )

    shares_by_risk = math.floor((target_risk_usd / risk_per_share) + 1e-9)
    max_pos_usd = bucket_equity * (max_pos_pct / 100.0)
    shares_by_cap = math.floor((max_pos_usd / entry_price) + 1e-9)

    recommended_shares = max(0, min(shares_by_risk, shares_by_cap))
    capped_by_position_limit = shares_by_risk > shares_by_cap

    actual_pos_usd = round(recommended_shares * entry_price, 2)
    actual_risk_usd = round(recommended_shares * risk_per_share, 2)
    actual_pos_pct_bucket = round((actual_pos_usd / bucket_equity) * 100.0, 2) if bucket_equity > 0 else 0.0
    actual_pos_pct_total = round((actual_pos_usd / total_equity) * 100.0, 2) if total_equity > 0 else 0.0
    actual_risk_pct_bucket = round((actual_risk_usd / bucket_equity) * 100.0, 2) if bucket_equity > 0 else 0.0
    actual_risk_pct_total = round((actual_risk_usd / total_equity) * 100.0, 2) if total_equity > 0 else 0.0

    # Guardrail checks
    blocked = False
    if stop_dist_pct > max_stop_pct:
        blocked = True
        warnings.append(
            {
                "level": "red",
                "text": f"止損距離 {stop_dist_pct:.2f}% 超過硬上限 {max_stop_pct:.1f}%！圖形過寬或已追高，依 Minervini 鐵律應放棄或等待更緊收縮。",
            }
        )
    elif bucket == "core_swing" and stop_dist_pct > float(rules.get("ideal_stop_distance_pct", 5.0)):
        warnings.append(
            {
                "level": "amber",
                "text": f"止損距離 {stop_dist_pct:.2f}% 高於理想區間 (≤5%)，留意盈虧比是否足夠。",
            }
        )

    if effective_risk_pct > elder_max_pct:
        blocked = True
        warnings.append(
            {
                "level": "red",
                "text": f"單筆風險 {effective_risk_pct:.2f}% 違反 Elder 單筆風險上限 ({elder_max_pct}%)！請調降風險比例。",
            }
        )

    if capped_by_position_limit:
        warnings.append(
            {
                "level": "info",
                "text": f"因止損極緊，依風險可買 {shares_by_risk} 股，但受單檔倉位上限 ({max_pos_pct}% = ${max_pos_usd:,.0f}) 保護，自動鎖定為 {recommended_shares} 股。",
            }
        )

    if exposure_level == 0 and bucket == "core_swing":
        warnings.append(
            {
                "level": "red",
                "text": "目前處於 Level 0 防守現金模式，不建議開立新突破倉位！",
            }
        )

    # Staggered Exit Ladder (Minervini + Small-Cap Intraday)
    p_1r = round(entry_price + 1.0 * risk_per_share, 2)
    p_1_5r = round(entry_price + 1.5 * risk_per_share, 2)
    p_2r = round(entry_price + 2.0 * risk_per_share, 2)
    p_3r = round(entry_price + 3.0 * risk_per_share, 2)

    if bucket == "smallcap":
        half_shares = recommended_shares // 2
        rem_shares = recommended_shares - half_shares
        exit_ladder = [
            {
                "stage": "止損離場 (-1R)",
                "price": round(stop_price, 2),
                "pct_from_entry": round(-stop_dist_pct, 2),
                "shares": recommended_shares,
                "action": "跌破即市價/止損離場，嚴禁攤平",
            },
            {
                "stage": "第一批止盈 (+1.5R)",
                "price": p_1_5r,
                "pct_from_entry": round(1.5 * stop_dist_pct, 2),
                "shares": half_shares,
                "action": "先賣出一半鎖利，剩餘止損立即上移至進場價/VWAP",
            },
            {
                "stage": "第二批強勢出清 (+2.5R~3R)",
                "price": p_3r,
                "pct_from_entry": round(3.0 * stop_dist_pct, 2),
                "shares": rem_shares,
                "action": "趁拉升或 Halt 復牌分批清倉；開盤 2 小時後原則不留隔夜",
            },
        ]
    else:
        third = recommended_shares // 3
        rem = recommended_shares - third
        exit_ladder = [
            {
                "stage": "硬止損 (-1R)",
                "price": round(stop_price, 2),
                "pct_from_entry": round(-stop_dist_pct, 2),
                "shares": recommended_shares,
                "action": "IBKR GTC Hard Stop 伺服器端自動保護",
            },
            {
                "stage": "移至保本 (+1R)",
                "price": p_1r,
                "pct_from_entry": round(stop_dist_pct, 2),
                "shares": 0,
                "action": "將止損上移至成本價 (BE)，釋放 Elder 6% 月度風險熱度",
            },
            {
                "stage": "強勢減碼 (+2R)",
                "price": p_2r,
                "pct_from_entry": round(2.0 * stop_dist_pct, 2),
                "shares": third,
                "action": "賣出 1/3 鎖定利潤，打造零心理壓力免費倉",
            },
            {
                "stage": "主升段追蹤 (+3R+)",
                "price": p_3r,
                "pct_from_entry": round(3.0 * stop_dist_pct, 2),
                "shares": rem,
                "action": "剩餘 2/3 沿 10 EMA（快牛）或 21 EMA（標準波段）移動止損，遇爆量高潮分批賣出",
            },
        ]

    # Broker order ticket
    limit_cap = round(entry_price * (1.008 if bucket == "core_swing" else 1.015), 2)
    order_ticket = {
        "broker": broker,
        "symbol": symbol.upper() or "TICKER",
        "action": "BUY",
        "quantity": recommended_shares,
        "entry_order": (
            f"BUY STOP-LIMIT @ Trigger {entry_price:.2f} / Limit {limit_cap:.2f} (DAY)"
            if bucket == "core_swing"
            else f"LIMIT / MARKETABLE LIMIT <= {limit_cap:.2f} (於 5m ORB 或回踩 VWAP 觸發)"
        ),
        "stop_order": f"SELL STOP @ {stop_price:.2f} ({'GTC' if bucket == 'core_swing' else 'DAY'})",
        "partial_tp_order": f"SELL LIMIT {exit_ladder[2]['shares'] if bucket == 'core_swing' else exit_ladder[1]['shares']} sh @ {p_2r if bucket == 'core_swing' else p_1_5r:.2f}",
    }

    return {
        "status": "ok",
        "blocked": blocked,
        "symbol": symbol.upper(),
        "engine_type": eng,
        "bucket": bucket,
        "broker": broker,
        "bucket_equity_usd": bucket_equity,
        "exposure_level": exposure_level,
        "exposure_level_name": lv_info["name"],
        "entry_price": round(entry_price, 2),
        "stop_price": round(stop_price, 2),
        "risk_per_share": round(risk_per_share, 4),
        "stop_dist_pct": round(stop_dist_pct, 2),
        "effective_risk_pct": effective_risk_pct,
        "recommended_shares": recommended_shares,
        "position_usd": actual_pos_usd,
        "position_pct_of_bucket": actual_pos_pct_bucket,
        "position_pct_of_total": actual_pos_pct_total,
        "dollar_risk_usd": actual_risk_usd,
        "risk_pct_of_bucket": actual_risk_pct_bucket,
        "risk_pct_of_total": actual_risk_pct_total,
        "exit_ladder": exit_ladder,
        "order_ticket": order_ticket,
        "warnings": warnings,
    }


def evaluate_portfolio_risk_status(
    trades: List[Dict[str, Any]],
    cfg: Optional[Dict[str, Any]] = None,
    regime_level: int = 2,
) -> Dict[str, Any]:
    """
    Evaluate live Elder 6% Monthly Heat (Core Swing), Small-Cap -2R Daily/-5R Weekly Lockouts,
    Progressive Exposure status, and consecutive loss protection.
    """
    cfg = cfg or load_config()
    acct = cfg["account"]
    core_eq = float(acct["core_swing_equity_usd"])
    small_eq = float(acct["smallcap_equity_usd"])
    core_rules = cfg["risk_rules"]["core_swing"]
    small_rules = cfg["risk_rules"]["smallcap"]

    now = datetime.now(timezone.utc)
    month_prefix = now.strftime("%Y-%m")
    today_str = now.strftime("%Y-%m-%d")
    week_start = (now - timedelta(days=now.weekday())).strftime("%Y-%m-%d")

    core_open_exposure = 0.0
    core_open_risk = 0.0
    core_open_count = 0
    core_monthly_realized_pnl = 0.0

    small_open_exposure = 0.0
    small_open_risk = 0.0
    small_open_count = 0
    small_daily_r = 0.0
    small_weekly_r = 0.0
    small_monthly_pnl = 0.0

    closed_core = []
    closed_small = []

    for t in trades:
        bucket = t.get("bucket") or ENGINE_BUCKET_MAP.get(t.get("engine_type", "VCP_SWING"), "core_swing")
        status = t.get("status", "OPEN")
        entry = float(t.get("entry_price") or 0.0)
        shares = float(t.get("shares") or 0.0)
        curr_stop = float(t.get("current_stop") or t.get("initial_stop") or 0.0)
        pnl = float(t.get("realized_pnl") or 0.0)
        r_mult = float(t.get("r_multiple") or 0.0)
        exit_date = str(t.get("exit_date") or t.get("entry_date") or "")

        if status == "OPEN":
            pos_val = entry * shares
            # Unprotected open risk: if stop was raised >= entry (BE or profit lock), open risk is 0!
            open_r_usd = max(0.0, (entry - curr_stop) * shares)
            if bucket == "smallcap":
                small_open_exposure += pos_val
                small_open_risk += open_r_usd
                small_open_count += 1
            else:
                core_open_exposure += pos_val
                core_open_risk += open_r_usd
                core_open_count += 1
        elif status == "CLOSED":
            if bucket == "smallcap":
                closed_small.append(t)
                if exit_date.startswith(month_prefix):
                    small_monthly_pnl += pnl
                if exit_date[:10] == today_str:
                    small_daily_r += r_mult
                if exit_date[:10] >= week_start:
                    small_weekly_r += r_mult
            else:
                closed_core.append(t)
                if exit_date.startswith(month_prefix):
                    core_monthly_realized_pnl += pnl

    # Consecutive losses in Core Swing (most recent closed trades)
    closed_core_sorted = sorted(closed_core, key=lambda x: str(x.get("exit_date") or x.get("id")), reverse=True)
    consec_losses_core = 0
    for t in closed_core_sorted:
        if float(t.get("realized_pnl") or 0.0) < 0:
            consec_losses_core += 1
        else:
            break

    # Elder 6% Monthly Heat = max(0, -monthly_realized_pnl) + open_unprotected_risk
    core_monthly_loss_only = max(0.0, -core_monthly_realized_pnl)
    elder_heat_usd = core_monthly_loss_only + core_open_risk
    elder_heat_pct = round((elder_heat_usd / core_eq) * 100.0, 2) if core_eq > 0 else 0.0
    elder_limit_pct = float(core_rules["elder_monthly_max_drawdown_pct"])
    elder_remaining_usd = round(max(0.0, core_eq * (elder_limit_pct / 100.0) - elder_heat_usd), 2)

    if elder_heat_pct >= elder_limit_pct:
        elder_status = "LOCKED"
        elder_status_zh = "紅燈熔斷 — 已達 Elder 6% 月度上限，本月停止開新倉！"
    elif elder_heat_pct >= elder_limit_pct * 0.67:
        elder_status = "WARNING"
        elder_status_zh = "黃燈警戒 — 已耗逾 4% 月度額度，單筆風險強制減半！"
    else:
        elder_status = "OK"
        elder_status_zh = "安全 — 月度風控額度充足"

    # Effective Progressive Exposure Level (capped by Elder breaker & consecutive loss rule)
    eff_level = int(regime_level)
    pe_override_reason = None
    if elder_status == "LOCKED":
        eff_level = 0
        pe_override_reason = "觸發 Elder 6% 月度熔斷，強制降至 Level 0 防守"
    elif consec_losses_core >= int(core_rules.get("consecutive_loss_halve_threshold", 3)):
        eff_level = min(eff_level, 1)
        pe_override_reason = f"主帳戶連續虧損 {consec_losses_core} 筆，依 Minervini 紀律自動降至 Level 1 試探倉（風險減半）"
    elif elder_status == "WARNING":
        eff_level = min(eff_level, 1)
        pe_override_reason = "Elder 月度熱度逾 4%，風險自動減半"

    pe_levels = {lv["level"]: lv for lv in cfg["progressive_exposure"]["levels"]}
    lv_meta = pe_levels.get(eff_level, pe_levels[1])

    # Small-Cap Daily/Weekly circuit breakers
    daily_limit_r = float(small_rules["daily_max_loss_r"])
    weekly_limit_r = float(small_rules["weekly_max_loss_r"])
    small_daily_locked = small_daily_r <= -daily_limit_r
    small_weekly_locked = small_weekly_r <= -weekly_limit_r

    if small_daily_locked or small_weekly_locked:
        small_status = "LOCKED"
        small_status_zh = (
            f"小盤專桶熔斷鎖定！（今日 {small_daily_r:+.1f}R / 本週 {small_weekly_r:+.1f}R，嚴禁再下單！）"
        )
    else:
        small_status = "OK"
        small_status_zh = f"可操作（今日 {small_daily_r:+.1f}R / 上限 -{daily_limit_r}R；本週 {small_weekly_r:+.1f}R / 上限 -{weekly_limit_r}R）"

    core_invested_pct = round((core_open_exposure / core_eq) * 100.0, 1) if core_eq > 0 else 0.0
    small_invested_pct = round((small_open_exposure / small_eq) * 100.0, 1) if small_eq > 0 else 0.0

    return {
        "core_swing": {
            "broker": acct.get("core_swing_broker", "IBKR"),
            "equity_usd": core_eq,
            "open_positions": core_open_count,
            "max_positions": int(core_rules["max_concurrent_positions"]),
            "open_exposure_usd": round(core_open_exposure, 2),
            "invested_pct": core_invested_pct,
            "allowed_max_invested_pct": lv_meta["max_invested_pct"],
            "open_risk_usd": round(core_open_risk, 2),
            "monthly_realized_pnl_usd": round(core_monthly_realized_pnl, 2),
            "elder_heat_usd": round(elder_heat_usd, 2),
            "elder_heat_pct": elder_heat_pct,
            "elder_limit_pct": elder_limit_pct,
            "elder_remaining_usd": elder_remaining_usd,
            "elder_status": elder_status,
            "elder_status_zh": elder_status_zh,
            "consecutive_losses": consec_losses_core,
            "effective_exposure_level": eff_level,
            "effective_exposure_name": lv_meta["name"],
            "risk_multiplier": lv_meta["risk_multiplier"],
            "override_reason": pe_override_reason,
        },
        "smallcap": {
            "broker": acct.get("smallcap_broker", "FUTU"),
            "equity_usd": small_eq,
            "open_positions": small_open_count,
            "max_positions": int(small_rules["max_concurrent_positions"]),
            "open_exposure_usd": round(small_open_exposure, 2),
            "invested_pct": small_invested_pct,
            "open_risk_usd": round(small_open_risk, 2),
            "daily_r": round(small_daily_r, 2),
            "daily_limit_r": daily_limit_r,
            "weekly_r": round(small_weekly_r, 2),
            "weekly_limit_r": weekly_limit_r,
            "monthly_realized_pnl_usd": round(small_monthly_pnl, 2),
            "status": small_status,
            "status_zh": small_status_zh,
        },
    }
