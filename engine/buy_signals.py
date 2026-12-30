import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from .config_manager import RESULTS_DIR, ensure_dirs, load_config
from .futu_overnight import (
    fetch_futu_capital_flow,
    fetch_futu_us_snapshots,
    has_futu_credentials,
)
from .market_data import get_us_market_session
from .sector_classify import enrich_rows_with_public_sectors
from .risk_engine import calculate_position_size


def _load_json(name: str) -> Optional[Dict[str, Any]]:
    p = RESULTS_DIR / name
    if not p.exists():
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def generate_buy_opportunities(
    etf_res: Optional[Dict[str, Any]] = None,
    vcp_res: Optional[Dict[str, Any]] = None,
    sc_res: Optional[Dict[str, Any]] = None,
    cfg: Optional[Dict[str, Any]] = None,
    futu_snapshot_fetcher=None,
    futu_flow_fetcher=None,
    write_files: bool = True,
) -> Dict[str, Any]:
    """
    Hourly Actionable Buy Opportunity Engine.
    Synthesizes:
      - Engine 1: Walter Deemer ETF Relative Strength & Market Regime Traffic Light
      - Engine 2: Mark Minervini Stage-2 / VCP + Wyckoff Volume Dry-Up
      - Engine 3: Small-Cap Low-Float Runners / Episodic Pivots + SEC EDGAR Dilution Shield
    Outputs prioritized concrete buy setups (Entry, Max Limit, Hard Stop, 1R/2R/3R, Shares,
    Chinese rationale) AND an explicit Avoid / Trap list (SEC 424B5 dilution, earnings mines, wide stops).
    """
    ensure_dirs()
    cfg = cfg or load_config()
    etf_res = etf_res or _load_json("deemer_etf_latest.json") or {}
    vcp_res = vcp_res or _load_json("minervini_vcp_latest.json") or {}
    sc_res = sc_res or _load_json("smallcap_radar_latest.json") or {}
    session = get_us_market_session()

    regime = etf_res.get("regime") or {
        "score": 50.0,
        "light": "YELLOW",
        "light_zh": "黃燈 — 尚未取得大盤燈號",
        "recommended_exposure_level": 1,
        "guidance": "請先執行 Deemer ETF 掃描確認大盤環境。",
    }
    light = regime.get("light", "YELLOW")
    rec_level = int(regime.get("recommended_exposure_level", 1))

    if light == "GREEN":
        posture_title = "🟢 進攻訊號（積極把握強勢突破）"
        posture_summary = (
            f"大盤廣度與趨勢健康（{regime['score']}/100，Level {rec_level}）。"
            "優先執行『與 Deemer 前 5 板塊共振』的 A+/A 級 VCP 突破與樞紐買單，並可配置領頭板塊 ETF。"
        )
    elif light == "YELLOW":
        posture_title = "🟡 精選訊號（半倉試探、寧缺勿濫）"
        posture_summary = (
            f"大盤處於震盪輪動（{regime['score']}/100，Level {rec_level}，風險自動 0.5x）。"
            "只挑止損 ≤ 5–6%、量縮極緊的 A+/A 級樞紐，獲利達 +2R 果斷先落袋一半。"
        )
    else:
        posture_title = "🔴 防守訊號（暫緩追買個股突破）"
        posture_summary = (
            f"大盤趨勢與廣度偏弱（{regime['score']}/100，Level 0 防守現金）。"
            "依 Minervini 與 Elder 鐵律不硬做個股突破，僅觀察抗跌防禦型/商品 ETF 或保留現金等待轉強。"
        )

    vcp_buys: List[Dict[str, Any]] = []
    pullback_buys: List[Dict[str, Any]] = []
    etf_buys: List[Dict[str, Any]] = []
    smallcap_buys: List[Dict[str, Any]] = []
    avoid_traps: List[Dict[str, Any]] = []

    # ------------------------------------------------------------------
    # 1. Minervini VCP & Wyckoff Swing Buy Opportunities (IBKR 85% Core)
    # ------------------------------------------------------------------
    for c in vcp_res.get("candidates", []):
        sym = c["symbol"]
        status = c.get("setup_status", "")
        stop_pct = float(c.get("stop_dist_pct", 99.0))
        score = float(c.get("vcp_score", 0.0))
        rs = float(c.get("rs_rank", 0.0))
        dist_piv = float(c.get("dist_to_pivot_pct", 0.0))
        proj_rvol = float(c.get("projected_rvol") or c.get("today_rvol") or 1.0)
        dryup = float(c.get("vol_dryup_ratio", 1.0))
        earn_warn = bool(c.get("earnings_warning", False))
        dte = c.get("days_to_earnings")

        # Trap detection: earnings within 6 days OR wide stop > 8% OR extended > 6%
        if earn_warn and (status.startswith("NEAR_PIVOT") or status.startswith("BREAKING_OUT")):
            avoid_traps.append(
                {
                    "symbol": sym,
                    "source": "VCP_SWING",
                    "price": c["price"],
                    "trap_type": f"⏰ 財報地雷 ({dte} 天後公佈財報)",
                    "reason": "依作戰手冊鐵律：5–6 天內有財報禁止新開 VCP 突破倉，以免隔夜跳空穿過止損。",
                }
            )
            continue

        if status.startswith("EXTENDED") and score >= 62:
            avoid_traps.append(
                {
                    "symbol": sym,
                    "source": "VCP_SWING",
                    "price": c["price"],
                    "trap_type": f"🚫 已延伸勿追高 (高於樞紐 {dist_piv:+.1f}%)",
                    "reason": "已遠離 Minervini 低風險買點，追高易遇震盪洗盤；等待回踩 10/21 EMA 或新收縮。",
                }
            )
            continue

        if not c.get("stop_within_8pct", False):
            if status.startswith("NEAR_PIVOT") or status.startswith("BREAKING_OUT"):
                avoid_traps.append(
                    {
                        "symbol": sym,
                        "source": "VCP_SWING",
                        "price": c["price"],
                        "trap_type": f"📏 止損過寬 ({stop_pct:.1f}% > 8%)",
                        "reason": "右緣波動尚未收斂緊緻，止損超過 Minervini 8% 硬上限，等待更緊收縮再出手。",
                    }
                )
            continue

        is_bo = status.startswith("BREAKING_OUT")
        is_np = status.startswith("NEAR_PIVOT")
        if not (is_bo or is_np):
            continue
        if score < 55:
            continue

        if light == "RED":
            action_code = "WATCH_ONLY"
            action_zh = "紅燈觀察 (待大盤轉強)"
        elif is_bo:
            action_code = "BUY_BREAKOUT"
            action_zh = "⚡ 現價放量突破買點"
        elif -2.5 <= dist_piv <= 1.5 and score >= 68:
            action_code = "BUY_STOP_ORDER"
            action_zh = "🎯 預掛樞紐突破買單"
        else:
            action_code = "WATCH_PIVOT"
            action_zh = "👀 貼近樞紐列入焦點"

        entry_px = c["price"] if is_bo else c["pivot_buy"]
        stop_px = c["suggested_stop"]
        if stop_px >= entry_px:
            stop_px = round(entry_px * 0.95, 2)
        sizing = calculate_position_size(
            engine_type="VCP_SWING",
            entry_price=entry_px,
            stop_price=stop_px,
            symbol=sym,
            exposure_level=max(1, rec_level) if light != "RED" else 0,
            cfg=cfg,
        )

        reasons = [
            f"Stage-2 趨勢模板 {c['template_score']}，RS 相對強度 {rs:.0f}（跑贏 {rs:.0f}% 股票）",
            f"波動逐級收斂：{c['contractions']}（最緊 10 日振幅 {c['right_range_10d_pct']}%）",
        ]
        if is_bo:
            reasons.append(f"威科夫放量確認：預估全天量能 {proj_rvol:.2f}x（價漲量增）")
        elif dryup <= 0.78:
            reasons.append(f"威科夫賣壓枯竭：5日/50日量比僅 {dryup:.2f}x（籌碼鎖定安靜）")
        if c.get("sector_aligned"):
            via = c.get("aligned_via") or c.get("sector_etf")
            reasons.append(f"★ 頂層共振：所屬板塊 {via} 位列 Deemer 前 5 強勢領頭 ETF")
        if stop_pct <= 5.0:
            reasons.append(f"極緊風控優勢：止損距離僅 {stop_pct:.1f}%（理想 ≤5%，盈虧比極佳）")

        ext_atr = c.get("ext_21ema_atr")
        if ext_atr is not None:
            if ext_atr > 3.0:
                reasons.append(f"⚠️ 乖離偏高：距 21EMA 達 {ext_atr:+.1f}× ATR（宜等回踩勿追高）")
            elif ext_atr <= 1.5:
                reasons.append(f"低乖離優勢：距 21EMA 僅 {ext_atr:+.1f}× ATR（貼線低風險區）")
        if c.get("rs_new_high_before_price"):
            reasons.append("★ RS 先行創高：大盤整理期間 RS 線先創 60 日新高（潛在領頭羊）")

        conf = min(
            99.0,
            round(
                score
                + (5.0 if is_bo else 0.0)
                + (3.0 if stop_pct <= 5.0 else 0.0)
                - (18.0 if light == "RED" else 0.0),
                1,
            ),
        )
        max_limit = round(entry_px * 1.008, 2)
        risk_sh = max(0.01, entry_px - stop_px)

        vcp_buys.append(
            {
                "symbol": sym,
                "name": c.get("name", sym),
                "engine_type": "VCP_SWING",
                "broker": cfg["account"].get("core_swing_broker", "IBKR"),
                "horizon": "波段 3 天 – 1 個月",
                "action_code": action_code,
                "action_zh": action_zh,
                "confidence": conf,
                "grade": c["grade"],
                "price": c["price"],
                "ret_1d": c["ret_1d"],
                "sector_tag": f"{c['sector_etf']}" + (" ★" if c.get("sector_aligned") else ""),
                "sector_etf": c.get("sector_etf"),
                "broad_sector": c.get("broad_sector"),
                "sector_name": c.get("sector_name") or "",
                "industry": c.get("industry") or "",
                "sector_source": c.get("sector_source") or "",
                "ext_21ema_atr": c.get("ext_21ema_atr"),
                "atr_pct": c.get("atr_pct"),
                "beta_spy": c.get("beta_spy"),
                "rs_new_high_before_price": bool(c.get("rs_new_high_before_price", False)),
                "entry_price": round(entry_px, 2),
                "max_chase_limit": max_limit,
                "stop_price": round(stop_px, 2),
                "stop_dist_pct": round(((entry_px - stop_px) / entry_px) * 100.0, 2),
                "target_1r": round(entry_px + risk_sh, 2),
                "target_2r": round(entry_px + 2 * risk_sh, 2),
                "target_3r": round(entry_px + 3 * risk_sh, 2),
                "suggested_shares_default": sizing.get("recommended_shares", 0),
                "order_hint": (
                    f"IBKR 限價買進 ≤ ${max_limit:.2f}，掛 GTC 止損 ${stop_px:.2f}"
                    if is_bo
                    else f"IBKR Buy Stop-Limit 觸發 ${entry_px:.2f} / 上限 ${max_limit:.2f}，止損 ${stop_px:.2f}"
                ),
                "metrics_summary": f"RS {rs:.0f} | 量縮 {dryup:.2f}x | 預估量 {proj_rvol:.2f}x | 距樞紐 {dist_piv:+.1f}%",
                "reasons": reasons,
                "caution": "進場前確認開盤首 30 分鐘量能步速 ≥1.5x 且無突發利空；+1R 移止損至保本。",
            }
        )

    vcp_buys.sort(
        key=lambda x: (
            2 if x["action_code"] == "BUY_BREAKOUT" else (1 if x["action_code"] == "BUY_STOP_ORDER" else 0),
            x["confidence"],
        ),
        reverse=True,
    )

    # ------------------------------------------------------------------
    # 1B. Martin Luk Pullback & Short-MA Reclaim Setups (Tight-Stop Core)
    # ------------------------------------------------------------------
    pb_pool = vcp_res.get("pullback_candidates") or [
        c for c in vcp_res.get("candidates", []) if (c.get("pullback_setup") or {}).get("qualified")
    ]
    for c in pb_pool:
        pb = c.get("pullback_setup") or {}
        if not pb.get("qualified") or c.get("earnings_warning"):
            continue
        sym = c["symbol"]
        entry_px = float(pb.get("entry_price") or c["price"])
        stop_px = float(pb.get("stop_price") or round(entry_px * 0.96, 2))
        if stop_px >= entry_px:
            stop_px = round(entry_px * 0.96, 2)
        risk_sh = max(0.01, entry_px - stop_px)
        stop_pct = round((risk_sh / entry_px) * 100.0, 2)
        reclaim_ma = pb.get("reclaim_ma") or "9/10 EMA"
        adv_m = c.get("avg_dollar_vol_m")
        if adv_m is None and c.get("avg_vol_50d_k") is not None:
            adv_m = round((float(c["avg_vol_50d_k"]) * 1000.0 * entry_px) / 1e6, 1)

        sizing = calculate_position_size(
            engine_type="VCP_SWING",
            entry_price=entry_px,
            stop_price=stop_px,
            symbol=sym,
            exposure_level=max(1, rec_level) if light != "RED" else 0,
            cfg=cfg,
        )
        pb_conf = min(
            99.0,
            round(float(pb.get("pullback_score") or c.get("vcp_score") or 65.0) - (14.0 if light == "RED" else 0.0), 1),
        )
        pb_reasons = [
            pb.get("reason_zh") or f"強勢領頭股回踩並收回 {reclaim_ma}，止損空間僅 -{stop_pct:.1f}%",
            f"RS 相對強度 {float(c.get('rs_rank', 0)):.0f} ｜ 結構分層 {c.get('luk_tier', 'LEADING')}（價 > 50MA > 150MA）",
            "建議切至 TradingView 15m 圖確認收回低點微調窄止損，單股倉位上限 ≤ 25%",
        ]
        if c.get("sector_aligned"):
            via = c.get("aligned_via") or c.get("sector_etf")
            pb_reasons.append(f"★ 板塊共振：所屬 {via} 位列 Deemer 前 5 強勢領頭 ETF")

        pullback_buys.append(
            {
                "symbol": sym,
                "name": c.get("name", sym),
                "engine_type": "PULLBACK_RECLAIM",
                "broker": cfg["account"].get("core_swing_broker", "IBKR"),
                "horizon": "回調波段 3 天 – 3 週",
                "action_code": "WATCH_PULLBACK" if light == "RED" else "BUY_PULLBACK",
                "action_zh": f"紅燈回調觀察 ({reclaim_ma})" if light == "RED" else f"回調收回 {reclaim_ma} 低吸",
                "confidence": pb_conf,
                "grade": c.get("grade", "A"),
                "price": c["price"],
                "ret_1d": c.get("ret_1d", 0),
                "sector_tag": f"{c.get('sector_etf', 'US')}" + (" ★" if c.get("sector_aligned") else ""),
                "luk_tier": c.get("luk_tier", "LEADING"),
                "reclaim_ma": reclaim_ma,
                "avg_dollar_vol_m": adv_m,
                "ext_21ema_atr": c.get("ext_21ema_atr"),
                "atr_pct": c.get("atr_pct"),
                "beta_spy": c.get("beta_spy"),
                "entry_price": round(entry_px, 2),
                "max_chase_limit": round(entry_px * 1.008, 2),
                "stop_price": round(stop_px, 2),
                "stop_dist_pct": stop_pct,
                "target_1r": round(entry_px + risk_sh, 2),
                "target_2r": round(entry_px + 2.0 * risk_sh, 2),
                "target_3r": round(entry_px + 3.0 * risk_sh, 2),
                "suggested_shares_default": sizing.get("recommended_shares", 0),
                "order_hint": f"回調收回 {reclaim_ma} 進場 ${entry_px:.2f}，15m/3日低點止損 ${stop_px:.2f}（單股上限 ≤25%）",
                "metrics_summary": f"RS {float(c.get('rs_rank', 0)):.0f} | 收回 {reclaim_ma} | 止損 -{stop_pct:.1f}% | 日成交額 ${adv_m or 0:.0f}M",
                "reasons": pb_reasons,
                "caution": "強勢拉升逢 +2R 可先鎖部分利潤，餘倉守原止損或均線避免過早全賣飛。",
            }
        )

    pullback_buys.sort(key=lambda x: (float(x["confidence"]), -float(x["stop_dist_pct"])), reverse=True)

    # ------------------------------------------------------------------
    # 2. Walter Deemer Top Sector / Macro ETF Swing Opportunities (IBKR)
    # ------------------------------------------------------------------
    rankings = [
        r
        for r in etf_res.get("rankings", [])
        if not r.get("tactical")
        and r.get("dual_momentum")
        and r.get("category") in ("US Sector", "Industry Theme", "Commodity & Macro", "International", "Factor")
        and float(r.get("avg_dollar_vol_m", 0)) >= 10.0
    ]
    for r in rankings[:10]:
        sym = r["symbol"]
        px = float(r["price"])
        dist50 = float(r.get("dist_50sma_pct", 0.0))
        dd_rs = float(r.get("down_day_rs", 0.0))
        d_score = float(r.get("deemer_score", 0.0))
        sctr = float(r.get("sctr_score", 0.0))

        # Tight ETF swing stop (4.5% default or right below 50SMA if closer than 6.5%)
        stop_pct_target = min(6.0, max(3.5, dist50 + 1.5)) if dist50 > 0 else 4.5
        stop_px = round(px * (1.0 - stop_pct_target / 100.0), 2)
        risk_sh = max(0.01, px - stop_px)

        if dist50 <= 4.5 and r.get("above_21ema"):
            action_code = "ETF_PULLBACK_BUY"
            action_zh = "🔵 貼近均線低風險買點"
        elif dist50 <= 9.0:
            action_code = "ETF_LEADER_BUY"
            action_zh = "🔵 強勢板塊順勢配置"
        else:
            action_code = "ETF_WAIT_DIP"
            action_zh = "⏳ 乖離偏大等回踩 21EMA"

        is_defensive = r.get("group") in (
            "Gold", "Gold Miners", "Silver", "Utilities", "Consumer Defensive",
            "Long Treasury", "Healthcare", "Water",
        )
        if light == "RED" and not is_defensive:
            action_code = "WATCH_ONLY"
            action_zh = "紅燈觀望 (非防禦型)"

        reasons = [
            f"Deemer 綜合動能 {d_score:.1f} / SCTR {sctr:.1f}（通過雙動能絕對＋相對濾網）",
            f"多週期表現：20D {r['ret_20d']:+.1f}% ｜ 40D {r['ret_40d']:+.1f}% ｜ 80D {r['ret_80d']:+.1f}%",
            f"大盤下跌日超額抗跌 RS：{dd_rs:+.2f}%（機構資金護盤特徵）",
        ]
        if r.get("rs_new_high"):
            reasons.append("★ 對 SPY 相對強弱線創近 60 日新高（領頭板塊確認）")

        ext_atr_e = r.get("ext_21ema_atr")
        if ext_atr_e is not None:
            if ext_atr_e > 3.0:
                reasons.append(f"⚠️ 乖離偏高：距 21EMA 達 {ext_atr_e:+.1f}× ATR（宜等回踩）")
            elif ext_atr_e <= 1.5:
                reasons.append(f"低乖離優勢：距 21EMA 僅 {ext_atr_e:+.1f}× ATR（貼線低風險區）")

        conf = min(96.0, round(d_score - (8.0 if dist50 > 9.0 else 0.0) - (15.0 if (light == "RED" and not is_defensive) else 0.0), 1))
        sizing = calculate_position_size(
            engine_type="ETF_DEEMER",
            entry_price=px,
            stop_price=stop_px,
            symbol=sym,
            exposure_level=max(1, rec_level) if (light != "RED" or is_defensive) else 0,
            cfg=cfg,
        )

        etf_buys.append(
            {
                "symbol": sym,
                "name": r["name"],
                "engine_type": "ETF_DEEMER",
                "broker": cfg["account"].get("core_swing_broker", "IBKR"),
                "horizon": "波段 1 週 – 1 個月",
                "action_code": action_code,
                "action_zh": action_zh,
                "confidence": conf,
                "grade": "TOP ETF" if d_score >= 82 else "LEADER",
                "price": px,
                "ret_1d": r["ret_1d"],
                "sector_tag": r["category"],
                "ext_21ema_atr": r.get("ext_21ema_atr"),
                "atr_pct": r.get("atr_pct"),
                "beta_spy": r.get("beta_spy"),
                "rs_new_high_before_price": False,
                "entry_price": round(px, 2),
                "max_chase_limit": round(px * 1.005, 2),
                "stop_price": stop_px,
                "stop_dist_pct": round(stop_pct_target, 2),
                "target_1r": round(px + risk_sh, 2),
                "target_2r": round(px + 2 * risk_sh, 2),
                "target_3r": round(px + 3 * risk_sh, 2),
                "suggested_shares_default": sizing.get("recommended_shares", 0),
                "order_hint": f"IBKR 建議回踩 10/21 EMA 分批建倉（止損 ${stop_px:.2f} / 跌破 50SMA 輪出）",
                "metrics_summary": f"SCTR {sctr:.0f} | 下跌日RS {dd_rs:+.2f}% | 距50MA {dist50:+.1f}%",
                "reasons": reasons,
                "caution": "ETF 波動較溫和，若找不到乾淨 VCP 個股可直接以此捕捉板塊主流；絕勿換成 3x 槓桿長抱。",
            }
        )

    etf_buys = [e for e in etf_buys if e["action_code"] != "ETF_WAIT_DIP"][:5] + [
        e for e in etf_buys if e["action_code"] == "ETF_WAIT_DIP"
    ][:2]

    # ------------------------------------------------------------------
    # 3. Small-Cap Explosive Runner & EP Opportunities (FUTU ≤15% Bucket)
    # ------------------------------------------------------------------
    for m in sc_res.get("movers", []):
        sym = m["symbol"]
        dil = m.get("dilution") or {}
        dil_lv = dil.get("risk_level", "UNKNOWN")
        px = float(m.get("price") or 0)
        chg = float(m.get("change_pct") or 0)
        eff_rvol = float(m.get("projected_rvol") or m.get("rvol") or 1.0)
        r_score = float(m.get("readiness_score") or 0)

        if dil_lv == "HIGH":
            avoid_traps.append(
                {
                    "symbol": sym,
                    "source": "SMALLCAP",
                    "price": px,
                    "trap_type": f"☢️ SEC 高稀釋增發雷 ({chg:+.1f}%)",
                    "reason": dil.get("label_zh", "90天內有 424B5/S-1 增發紀錄，極易盤中突發砸盤！"),
                }
            )
            continue

        if px <= 0 or r_score < 58:
            continue

        is_ep = (m.get("setup_type") or "").startswith("C2")
        day_low = m.get("day_low")
        raw_stop = float(day_low) * 0.992 if (day_low and day_low < px) else px * 0.92
        stop_dist = ((px - raw_stop) / px) * 100.0
        if stop_dist > 10.0:
            raw_stop = round(px * 0.92, 2)
            stop_dist = 8.0
        elif stop_dist < 2.5:
            raw_stop = round(px * 0.95, 2)
            stop_dist = 5.0
        stop_px = round(raw_stop, 2)
        risk_sh = max(0.01, px - stop_px)

        eng_type = "EP_GAP" if is_ep else "SMALLCAP_INTRA"
        sizing = calculate_position_size(
            engine_type=eng_type,
            entry_price=px,
            stop_price=stop_px,
            symbol=sym,
            exposure_level=2,
            cfg=cfg,
        )
        top_news = (m.get("news") or [{}])[0].get("title", "")
        reasons = [
            f"今日動能 {chg:+.1f}% ｜ 預估相對量 RVOL {eff_rvol:.1f}x" + (f" ｜ 市值 ${m['market_cap_m']}M" if m.get("market_cap_m") else ""),
            f"SEC 稀釋掃雷：{dil_lv}（{dil.get('label_zh', '請手動覆核')}）",
        ]
        if top_news:
            reasons.append(f"催化新聞：{top_news[:90]}")
        if m.get("ext_price"):
            reasons.append(f"{m['ext_label']}延伸報價：${m['ext_price']:.2f} ({m['ext_change_pct']:+.1f}%)")

        sc_conf = round(max(10.0, min(92.0, r_score - (12.0 if light == "RED" else 0.0))), 1)
        smallcap_buys.append(
            {
                "symbol": sym,
                "name": m.get("company", sym),
                "engine_type": eng_type,
                "broker": cfg["account"].get("smallcap_broker", "FUTU"),
                "horizon": "短波段 3 天–3 週 (EP)" if is_ep else "日內首 2 小時（不過夜）",
                "action_code": "EP_BREAKOUT" if is_ep else "INTRADAY_ORB",
                "action_zh": "🔥 EP 催化跳空買點" if is_ep else "🔥 5m ORB / 回踩 VWAP",
                "confidence": sc_conf,
                "grade": "C2 EP" if is_ep else "C1 小盤",
                "price": px,
                "ret_1d": chg,
                "sector_tag": f"SEC:{dil_lv}",
                "sector_name": m.get("sector_name") or "",
                "industry": m.get("industry") or "",
                "sector_etf": m.get("sector_etf") or "",
                "broad_sector": m.get("broad_sector") or "",
                "sector_source": m.get("sector_source") or "",
                "entry_price": round(px, 2),
                "max_chase_limit": round(px * 1.015, 2),
                "stop_price": stop_px,
                "stop_dist_pct": round(stop_dist, 2),
                "target_1r": round(px + risk_sh, 2),
                "target_1_5r": round(px + 1.5 * risk_sh, 2),
                "target_2r": round(px + 2.0 * risk_sh, 2),
                "target_3r": round(px + 3.0 * risk_sh, 2),
                "partial_tp_label": "+1.5R 減半",
                "partial_tp_price": round(px + 1.5 * risk_sh, 2),
                "eff_rvol": round(eff_rvol, 2),
                "market_cap_m": m.get("market_cap_m"),
                "suggested_shares_default": sizing.get("recommended_shares", 0),
                "order_hint": f"富途 15% 專桶：等 5m ORB 或回踩 VWAP 進場，止損 ${stop_px:.2f}，+1.5R (${round(px + 1.5 * risk_sh, 2):.2f}) 先出一半",
                "metrics_summary": f"漲幅 {chg:+.1f}% | 預估RVOL {eff_rvol:.1f}x | SEC {dil_lv}",
                "reasons": reasons,
                "caution": "嚴禁攤平虧損！小盤單日達 -2R 立即關機停手。" + (" 存在 S-3 貨架註冊，見好就收。" if dil_lv == "MEDIUM" else ""),
            }
        )

    # Deterministic multi-key sort so identical-tier small-caps never shuffle between runs
    smallcap_buys.sort(
        key=lambda x: (
            float(x["confidence"]),
            float(x.get("eff_rvol") or 0),
            float(x.get("ret_1d") or 0),
            -(float(x["market_cap_m"]) if x.get("market_cap_m") is not None else 999999.0),
            x["symbol"],
        ),
        reverse=True,
    )

    # Combined Top Picks (balanced across Swing Breakout, Pullback Reclaim, ETF, and Small-Cap)
    raw_top = (
        etf_buys[:4] + pullback_buys[:2] + vcp_buys[:2] + smallcap_buys[:2]
        if light == "RED"
        else pullback_buys[:3] + vcp_buys[:4] + etf_buys[:3] + smallcap_buys[:2]
    )
    top_picks = []
    seen_top_syms: set[str] = set()
    for item in raw_top:
        s = item["symbol"]
        if s not in seen_top_syms:
            seen_top_syms.add(s)
            top_picks.append(item)
    top_picks.sort(
        key=lambda x: (
            float(x["confidence"]),
            2 if x.get("engine_type") in ("ETF_DEEMER", "PULLBACK_RECLAIM") else (1 if x.get("engine_type") == "VCP_SWING" else 0),
            -float(x.get("stop_dist_pct") or 99),
            x["symbol"],
        ),
        reverse=True,
    )
    top_picks = top_picks[:9]

    spy_row = next((r for r in etf_res.get("rankings", []) if r["symbol"] == "SPY"), None)
    qqq_row = next((r for r in etf_res.get("rankings", []) if r["symbol"] == "QQQ"), None)
    top_sec_names = [s["symbol"] for s in etf_res.get("top_sectors", [])[:5]]

    # ------------------------------------------------------------------
    # 4. Red-Light Stealth Watchlist: RS New High BEFORE Price New High
    # ------------------------------------------------------------------
    rs_early_raw = [
        c for c in vcp_res.get("candidates", [])
        if (c.get("rs_new_high_before_price") or (c.get("rs_line_60d_high") and float(c.get("rs_rank", 0)) >= 80))
        and not c.get("earnings_warning")
    ]
    rs_early_raw.sort(
        key=lambda x: (
            1 if x.get("rs_new_high_before_price") else 0,
            float(x.get("rs_rank", 0)),
            -float(x.get("right_range_10d_pct", 99)),
        ),
        reverse=True,
    )
    rs_early_leaders: List[Dict[str, Any]] = []
    for c in rs_early_raw[:12]:
        px = float(c["price"])
        piv = float(c.get("pivot_buy") or px)
        stp = float(c.get("suggested_stop") or round(px * 0.94, 2))
        if stp >= piv:
            stp = round(piv * 0.94, 2)
        rsh = max(0.01, piv - stp)
        ext_v = c.get("ext_21ema_atr")
        rs_early_leaders.append({
            "symbol": c["symbol"],
            "name": c.get("name", c["symbol"]),
            "engine_type": "VCP_SWING",
            "broker": cfg["account"].get("core_swing_broker", "IBKR"),
            "horizon": "蓄勢觀察 · 等待大盤轉強 / FTD",
            "action_code": "RS_EARLY_LEADER",
            "action_zh": "RS 先行創 60 日新高",
            "confidence": round(float(c.get("vcp_score", 0)), 1),
            "grade": c.get("grade", ""),
            "rs_rank": c.get("rs_rank", 0),
            "price": px,
            "ret_1d": c.get("ret_1d", 0),
            "below_52w_high_pct": c.get("below_52w_high_pct", 0),
            "sector_tag": f"{c.get('sector_etf', 'US')}" + (" ★" if c.get("sector_aligned") else ""),
            "ext_21ema_atr": ext_v,
            "atr_pct": c.get("atr_pct"),
            "beta_spy": c.get("beta_spy"),
            "entry_price": round(piv, 2),
            "max_chase_limit": round(piv * 1.008, 2),
            "stop_price": round(stp, 2),
            "stop_dist_pct": round(((piv - stp) / piv) * 100.0, 2),
            "target_1r": round(piv + rsh, 2),
            "target_2r": round(piv + 2 * rsh, 2),
            "target_3r": round(piv + 3 * rsh, 2),
            "order_hint": f"列入牛市反轉首選清單；樞紐 ${piv:.2f} / 參考止損 ${stp:.2f}",
            "metrics_summary": f"RS {c.get('rs_rank', 0):.0f} | 距52W高 -{c.get('below_52w_high_pct', 0):.1f}% | 10D振幅 {c.get('right_range_10d_pct', 0):.1f}%",
            "reasons": [
                f"對 SPY 相對強弱線距 60 日高僅 {c.get('rs_dist_60h_pct', 0):+.1f}%（領先股價創高）",
                f"股價仍距 52 週高點 -{c.get('below_52w_high_pct', 0):.1f}%，處於抗跌築底結構",
                f"波動收斂 {c.get('contractions', '--')} ｜ 距 21EMA {ext_v:+.1f}× ATR" if ext_v is not None else f"波動收斂 {c.get('contractions', '--')}",
            ],
            "caution": "大盤紅燈期勿提前滿倉追進；等 FTD 或個股放量突破樞紐時優先上車。",
        })

    vcp_shown = vcp_buys[:12]
    pb_shown = pullback_buys[:12]
    etf_shown = etf_buys[:7]
    sc_shown = smallcap_buys[:12]
    traps_shown = avoid_traps[:16]

    # ------------------------------------------------------------------
    # 5. Optional Read-Only Futu Quote Enrichment (Turnover, Bid/Ask Spread, Main Flow)
    # ------------------------------------------------------------------
    is_demo = (
        str(etf_res.get("mode") or "").lower() == "demo"
        or str(vcp_res.get("mode") or "").lower() == "demo"
        or str(sc_res.get("mode") or "").lower() == "demo"
    )
    all_pick_lists = (top_picks, vcp_shown, pb_shown, etf_shown, sc_shown, rs_early_leaders)
    all_symbols: List[str] = []
    seen_syms: set[str] = set()
    for plist in all_pick_lists:
        for item in plist:
            sym = str(item.get("symbol") or "").strip().upper()
            if sym and sym not in seen_syms:
                seen_syms.add(sym)
                all_symbols.append(sym)

    priority_flow_syms: List[str] = []
    seen_flow: set[str] = set()
    for item in list(top_picks) + list(vcp_shown[:4]) + list(sc_shown[:4]):
        sym = str(item.get("symbol") or "").strip().upper()
        if sym and sym not in seen_flow:
            seen_flow.add(sym)
            priority_flow_syms.append(sym)
            if len(priority_flow_syms) >= 10:
                break

    futu_snaps: Dict[str, Dict[str, Any]] = {}
    futu_flows: Dict[str, Dict[str, Any]] = {}
    snap_status = "skipped"
    flow_status = "skipped"

    should_enrich = (
        futu_snapshot_fetcher is not None
        or futu_flow_fetcher is not None
        or (not is_demo and has_futu_credentials())
    )
    if should_enrich and all_symbols:
        snap_fn = futu_snapshot_fetcher or fetch_futu_us_snapshots
        try:
            futu_snaps, snap_status = snap_fn(all_symbols)
        except Exception:
            futu_snaps, snap_status = {}, "request_error"

        if priority_flow_syms:
            flow_fn = futu_flow_fetcher or (lambda syms: fetch_futu_capital_flow(syms, max_symbols=10))
            try:
                futu_flows, flow_status = flow_fn(priority_flow_syms)
            except Exception:
                futu_flows, flow_status = {}, "request_error"

    if futu_snaps or futu_flows:
        seen_obj_ids: set[int] = set()
        for plist in all_pick_lists:
            for item in plist:
                if id(item) in seen_obj_ids:
                    continue
                seen_obj_ids.add(id(item))
                sym = str(item.get("symbol") or "").strip().upper()
                snap = futu_snaps.get(sym)
                if snap:
                    if snap.get("turnover_usd") is not None:
                        item["futu_turnover_usd"] = snap["turnover_usd"]
                    if snap.get("turnover_rate") is not None:
                        item["futu_turnover_rate"] = snap["turnover_rate"]
                    if snap.get("bid_price") is not None:
                        item["futu_bid"] = snap["bid_price"]
                    if snap.get("ask_price") is not None:
                        item["futu_ask"] = snap["ask_price"]
                    if snap.get("spread_pct") is not None:
                        item["futu_spread_pct"] = snap["spread_pct"]
                        if snap["spread_pct"] >= 1.5:
                            reasons_list = item.setdefault("reasons", [])
                            spread_note = f"⚠️ 富途盤口買賣價差偏寬 ({snap['spread_pct']:.2f}%)，請務必使用限價單"
                            if spread_note not in reasons_list:
                                reasons_list.append(spread_note)
                flow = futu_flows.get(sym)
                if flow and flow.get("main_net_usd") is not None:
                    item["futu_main_flow_usd"] = flow["main_net_usd"]
                    item["futu_main_flow_tone"] = flow.get("tone") or "neutral"
                    if flow.get("main_net_ratio_pct") is not None:
                        item["futu_main_flow_ratio_pct"] = flow["main_net_ratio_pct"]

    output = {
        "status": "ok",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "data_as_of": etf_res.get("data_as_of", ""),
        "market_session": session,
        "futu_enrichment": {
            "snapshots_enriched": len(futu_snaps),
            "capital_flow_enriched": len(futu_flows),
            "snapshot_status": snap_status,
            "capital_flow_status": flow_status,
        },
        "posture": {
            "light": light,
            "score": regime.get("score", 50.0),
            "recommended_exposure_level": rec_level,
            "title": posture_title,
            "summary": posture_summary,
            "spy_price": spy_row["price"] if spy_row else None,
            "spy_1d": spy_row["ret_1d"] if spy_row else None,
            "qqq_price": qqq_row["price"] if qqq_row else None,
            "qqq_1d": qqq_row["ret_1d"] if qqq_row else None,
            "top_sectors": top_sec_names,
        },
        "counts": {
            "total_buy_ideas": len(vcp_shown) + len(pb_shown) + len(etf_shown) + len(sc_shown),
            "vcp_buys": len(vcp_shown),
            "pullback_buys": len(pb_shown),
            "etf_buys": len(etf_shown),
            "smallcap_buys": len(sc_shown),
            "rs_early_leaders": len(rs_early_leaders),
            "avoid_traps": len(traps_shown),
            "stocks_scanned": vcp_res.get("total_scanned", 0),
        },
        "top_picks": top_picks,
        "vcp_buys": vcp_shown,
        "pullback_buys": pb_shown,
        "etf_buys": etf_shown,
        "smallcap_buys": sc_shown,
        "rs_early_leaders": rs_early_leaders,
        "avoid_traps": traps_shown,
        "disclaimer": "以上買入候選均依 Walter Deemer / Mark Minervini / 威科夫 / Elder / SEC EDGAR 量化規則自動篩出，僅供個人交易研究與作戰規劃，下單前請務必看圖確認型態、新聞與嚴格掛好止損單。",
    }
    enrich_rows_with_public_sectors(
        [
            *(output.get("top_picks") or []),
            *(output.get("vcp_buys") or []),
            *(output.get("pullback_buys") or []),
            *(output.get("smallcap_buys") or []),
        ]
    )

    if not write_files:
        return output

    with open(RESULTS_DIR / "buy_opportunities_latest.json", "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)

    # TradingView quick import list of Top Picks
    tv_syms = ",".join(dict.fromkeys([p["symbol"] for p in top_picks]))
    with open(RESULTS_DIR / "opportunities_tradingview.txt", "w", encoding="utf-8") as f:
        f.write(tv_syms)

    md = [
        f"# 🎯 每小時買入機會推薦 ({session['hkt_time']} | {session['label_zh']})",
        f"- **大盤態度**：{posture_title}（`{regime.get('score')}/100`，建議 Level {rec_level}）",
        f"- **指引**：{posture_summary}",
        f"- **掃描涵蓋**：`{vcp_res.get('total_scanned', 0)}` 檔個股 ＋ `76` 檔 ETF ｜ 候選買點：`{output['counts']['total_buy_ideas']}` ｜ 避雷警示：`{len(avoid_traps)}`",
        "",
        "## 綜合優先行動清單 (Top Picks)",
        "| 代號 | 引擎 | 券商 | 動作建議 | 信心分 | 現價 | 建議進場 | 硬止損(距%) | 2R / 3R |",
        "|---|---|---|---|---:|---:|---:|---|---|",
    ]
    for p in top_picks:
        md.append(
            f"| **{p['symbol']}** | {p['engine_type']} | {p['broker']} | {p['action_zh']} | "
            f"{p['confidence']} | ${p['price']:.2f} | ${p['entry_price']:.2f} | "
            f"${p['stop_price']:.2f} ({p['stop_dist_pct']}%) | ${p['target_2r']:.2f} / ${p['target_3r']:.2f} |"
        )
    with open(RESULTS_DIR / "buy_opportunities_latest.md", "w", encoding="utf-8") as f:
        f.write("\n".join(md))

    return output
