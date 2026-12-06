"""
Active Desk Notification & Morning Briefing Engine.
- Generates an institutional one-page Morning Desk Note (plain text / Markdown)
- Optionally pushes to Telegram Bot API and/or Discord Webhook via env vars:
    TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID
    DISCORD_WEBHOOK_URL
- Smart anti-spam gating prevents alert fatigue (never sends routine unchanged closed-market runs
  unless inside the 20:30–21:15 HKT pre-open window, regime flips, FTD triggers, or an A+ VCP breaks out).
"""

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

import requests

from engine.config_manager import RESULTS_DIR

HKT_TZ = ZoneInfo("Asia/Hong_Kong")
DASHBOARD_URL = "https://elvisvans.github.io/us-stock-system/"


def _load(name: str) -> Dict[str, Any]:
    p = RESULTS_DIR / name
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


def build_morning_desk_note(
    etf_res: Optional[Dict[str, Any]] = None,
    buy_ops: Optional[Dict[str, Any]] = None,
    macro_res: Optional[Dict[str, Any]] = None,
    trigger_reason: str = "MORNING_BRIEF",
) -> str:
    etf = etf_res if etf_res is not None else _load("deemer_etf_latest.json")
    bo = buy_ops if buy_ops is not None else _load("buy_opportunities_latest.json")
    mac = macro_res if macro_res is not None else _load("macro_desk_latest.json")

    now_hkt = datetime.now(HKT_TZ).strftime("%Y-%m-%d %H:%M HKT")
    reg = etf.get("regime") or {}
    pos = bo.get("posture") or {}
    cal = mac.get("calendar") or {}
    df_spy = (mac.get("distribution_ftd") or {}).get("SPY") or {}
    df_qqq = (mac.get("distribution_ftd") or {}).get("QQQ") or {}
    raw = mac.get("raw") or {}

    header_map = {
        "MORNING_BRIEF": "Meridian Desk｜開盤前晨會簡報",
        "REGIME_FLIP": "⚠️ Meridian Desk｜大盤燈號切換警示",
        "FTD_TRIGGER": "🟢 Meridian Desk｜FTD 反彈跟進日確認！",
        "A_PLUS_BREAKOUT": "🚀 Meridian Desk｜A+ VCP 放量突破警示",
        "MANUAL": "Meridian Desk｜即時戰情簡報",
    }
    lines: List[str] = [
        f"【{header_map.get(trigger_reason, 'Meridian Desk 簡報')}】",
        f"時間：{now_hkt}（日線：{etf.get('data_as_of', '--')}）",
        "",
        f"■ 大盤燈號：{reg.get('light_zh', '--')} ({reg.get('score', '--')}/100 · Level {reg.get('recommended_exposure_level', '--')})",
        f"■ SPY 派發日：{df_spy.get('distribution_count', '--')} 日 ({df_spy.get('ftd_label', '--')})",
        f"■ QQQ 派發日：{df_qqq.get('distribution_count', '--')} 日 ({df_qqq.get('ftd_label', '--')})",
    ]

    vix_str = f"VIX {raw['vix']:.2f}" if raw.get("vix") is not None else "VIX --"
    vr_str = f" (VIX/3M {raw['vix_ratio']:.2f}x)" if raw.get("vix_ratio") is not None else ""
    tnx_str = f"US10Y {raw['us10y']:.2f}% ({raw['us10y_1d_bps']:+.1f}bps)" if raw.get("us10y") is not None and raw.get("us10y_1d_bps") is not None else "US10Y --"
    lines.append(f"■ 跨資產：{vix_str}{vr_str} ｜ {tnx_str}")

    if cal.get("flag_zh"):
        lines.append(f"■ 宏觀日曆：{cal['flag_zh']}")

    picks = (bo.get("top_picks") or [])[:4]
    if picks:
        lines.append("")
        lines.append("■ TOP 候選標的（進場 / 硬止損 / 2R）：")
        for p in picks:
            ext_txt = f" · 乖離 {p['ext_21ema_atr']:+.1f}ATR" if p.get("ext_21ema_atr") is not None else ""
            lines.append(
                f"  • {p['symbol']} [{p.get('grade', '')}] ${p['entry_price']:.2f} / 損 ${p['stop_price']:.2f} "
                f"({p['stop_dist_pct']:.1f}%) / 2R ${p['target_2r']:.2f}{ext_txt}"
            )

    rs_leaders = (bo.get("rs_early_leaders") or [])[:4]
    if rs_leaders:
        syms = ", ".join(f"{r['symbol']}(RS {r['rs_rank']:.0f})" for r in rs_leaders)
        lines.append("")
        lines.append(f"■ 紅燈蓄勢 RS 先行創高：{syms}")

    traps = [t for t in (bo.get("avoid_traps") or []) if "SEC" in str(t.get("trap_type", ""))][:3]
    if traps:
        t_syms = ", ".join(t["symbol"] for t in traps)
        lines.append(f"■ SEC 高稀釋避雷：{t_syms}")

    if pos.get("summary"):
        lines.append("")
        lines.append(f"紀律提示：{pos['summary']}")
    lines.append(f"儀表板：{DASHBOARD_URL}")
    return "\n".join(lines)


def detect_alert_reason(
    prev_history_path: Optional[Path] = None,
    etf_res: Optional[Dict[str, Any]] = None,
    buy_ops: Optional[Dict[str, Any]] = None,
    macro_res: Optional[Dict[str, Any]] = None,
    force: bool = False,
) -> Optional[str]:
    if force:
        return "MANUAL"

    etf = etf_res if etf_res is not None else _load("deemer_etf_latest.json")
    bo = buy_ops if buy_ops is not None else _load("buy_opportunities_latest.json")
    mac = macro_res if macro_res is not None else _load("macro_desk_latest.json")

    cur_light = (etf.get("regime") or {}).get("light", "")
    prev_light = ""
    if prev_history_path and prev_history_path.exists():
        try:
            old = json.loads(prev_history_path.read_text(encoding="utf-8"))
            runs = old.get("runs", []) if isinstance(old, dict) else []
            if runs:
                prev_light = runs[0].get("regime_light", "")
        except Exception:
            pass

    if prev_light and cur_light and prev_light != cur_light:
        return "REGIME_FLIP"

    df_map = mac.get("distribution_ftd") or {}
    for idx in ("SPY", "QQQ"):
        evt = (df_map.get(idx) or {}).get("ftd_event")
        if evt and evt.get("date") == etf.get("data_as_of"):
            return "FTD_TRIGGER"

    # A+ VCP breaking out with strong intraday volume pace
    for item in (bo.get("vcp_buys") or []):
        if str(item.get("grade", "")).startswith("A+") and item.get("action_code") == "BUY_BREAKOUT":
            return "A_PLUS_BREAKOUT"

    # Weekday Morning Desk Note: 20:25–21:20 HKT (just before US open 21:30/22:30 HKT)
    now_hkt = datetime.now(HKT_TZ)
    if now_hkt.weekday() < 5:
        mins = now_hkt.hour * 60 + now_hkt.minute
        if (20 * 60 + 25) <= mins <= (21 * 60 + 20):
            return "MORNING_BRIEF"

    return None


def send_configured_notifications(text: str) -> Dict[str, Any]:
    sent: List[str] = []
    errors: List[str] = []

    tg_token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    tg_chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if tg_token and tg_chat:
        try:
            r = requests.post(
                f"https://api.telegram.org/bot{tg_token}/sendMessage",
                json={"chat_id": tg_chat, "text": text, "disable_web_page_preview": True},
                timeout=12,
            )
            if r.ok:
                sent.append("telegram")
            else:
                errors.append(f"telegram HTTP {r.status_code}")
        except Exception as exc:
            errors.append(f"telegram: {exc}")

    dc_hook = os.environ.get("DISCORD_WEBHOOK_URL", "").strip()
    if dc_hook:
        try:
            r = requests.post(
                dc_hook,
                json={"content": f"```\n{text[:1900]}\n```"},
                timeout=12,
            )
            if r.ok:
                sent.append("discord")
            else:
                errors.append(f"discord HTTP {r.status_code}")
        except Exception as exc:
            errors.append(f"discord: {exc}")

    return {"sent": sent, "errors": errors, "configured": bool((tg_token and tg_chat) or dc_hook)}
