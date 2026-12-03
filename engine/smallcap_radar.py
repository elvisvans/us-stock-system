import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from .config_manager import RESULTS_DIR, ensure_dirs, load_config
from .market_data import (
    check_sec_dilution,
    fetch_finviz_smallcap_movers,
    fetch_ticker_news,
    fetch_yahoo_chart,
    fetch_yahoo_day_gainers,
)


def _parse_num(val: str) -> Optional[float]:
    if not val or val == "-":
        return None
    s = val.replace("%", "").replace(",", "").replace("$", "").strip()
    mult = 1.0
    if s.endswith("B"):
        mult = 1e9
        s = s[:-1]
    elif s.endswith("M"):
        mult = 1e6
        s = s[:-1]
    elif s.endswith("K"):
        mult = 1e3
        s = s[:-1]
    try:
        return float(s) * mult
    except Exception:
        return None


def _demo_smallcap_results() -> Dict[str, Any]:
    """Deterministic demo payload showcasing C1 Low-Float, C2 Episodic Pivot, and SEC Dilution Trap."""
    movers = [
        {
            "symbol": "QBIO",
            "company": "Quantum BioLabs Inc. (Demo)",
            "price": 6.45,
            "change_pct": 38.4,
            "volume": 24_800_000,
            "avg_volume": 1_900_000,
            "rvol": 13.05,
            "market_cap_m": 115.0,
            "setup_type": "C1_LOW_FLOAT_RUNNER (低流通盤催化爆升)",
            "setup_action": "僅限日內首 2 小時 (5m ORB / 回踩 VWAP)，+1.5R 先出一半，不留隔夜",
            "readiness_score": 84,
            "dilution": {
                "symbol": "QBIO",
                "risk_level": "LOW",
                "label_zh": "近期無明顯稀釋申報 (過去1年無 S-3/424B5/S-1)",
                "recent_offering_90d": False,
                "active_shelf_365d": False,
                "filings": [],
                "edgar_url": "https://www.sec.gov/edgar/browse/?CIK=QBIO",
            },
            "news": [
                {
                    "title": "Quantum BioLabs Receives FDA Fast Track Designation for Phase 2 Candidate",
                    "publisher": "GlobeNewswire",
                    "published": "Pre-market",
                    "link": "",
                }
            ],
            "checklist_warnings": [],
        },
        {
            "symbol": "AIVX",
            "company": "AI Vision Photonics (Demo)",
            "price": 14.80,
            "change_pct": 18.2,
            "volume": 11_200_000,
            "avg_volume": 2_100_000,
            "rvol": 5.33,
            "market_cap_m": 620.0,
            "setup_type": "C2_EPISODIC_PIVOT (業績/重大催化跳空)",
            "setup_action": "觀察 5m ORB 並以當日低點(LOD)設緊止損，收盤強勢可轉 3天–3週短波段",
            "readiness_score": 88,
            "dilution": {
                "symbol": "AIVX",
                "risk_level": "LOW",
                "label_zh": "近期無明顯稀釋申報 (過去1年無 S-3/424B5/S-1)",
                "recent_offering_90d": False,
                "active_shelf_365d": False,
                "filings": [],
                "edgar_url": "https://www.sec.gov/edgar/browse/?CIK=AIVX",
            },
            "news": [
                {
                    "title": "AI Vision Beats Q4 EPS by 45% and Raises Full-Year Revenue Guidance",
                    "publisher": "Business Wire",
                    "published": "Pre-market",
                    "link": "",
                }
            ],
            "checklist_warnings": [],
        },
        {
            "symbol": "ZDLT",
            "company": "ZeroDilute Trap Corp (Demo)",
            "price": 3.12,
            "change_pct": 62.5,
            "volume": 38_500_000,
            "avg_volume": 1_200_000,
            "rvol": 32.08,
            "market_cap_m": 42.0,
            "setup_type": "DILUTION_TRAP_WARNING (高稀釋陷阱警戒)",
            "setup_action": "90天內剛申報 424B5 ATM 增發！極易盤中突發砸盤，建議跳過或極小倉快進快出",
            "readiness_score": 32,
            "dilution": {
                "symbol": "ZDLT",
                "risk_level": "HIGH",
                "label_zh": "高稀釋警報 (90天內有 424B5/S-1 增發或 ATM 申報 — 嚴禁留隔夜!)",
                "recent_offering_90d": True,
                "active_shelf_365d": True,
                "filings": [
                    {
                        "form": "424B5",
                        "date": "2026-10-18",
                        "days_ago": 46,
                        "description": "PROSPECTUS SUPPLEMENT (ATM OFFERING)",
                        "severity": "HIGH",
                        "url": "",
                    },
                    {
                        "form": "S-3",
                        "date": "2026-08-05",
                        "days_ago": 120,
                        "description": "SHELF REGISTRATION",
                        "severity": "SHELF",
                        "url": "",
                    },
                ],
                "edgar_url": "https://www.sec.gov/edgar/browse/?CIK=ZDLT",
            },
            "news": [
                {
                    "title": "ZeroDilute Announces Non-Binding MOU for Regional Distribution",
                    "publisher": "Accesswire",
                    "published": "Pre-market",
                    "link": "",
                }
            ],
            "checklist_warnings": [
                "SEC 90天內有 424B5 增發紀錄，慎防盤中 ATM 倒貨",
                "盤前/盤中漲幅已超 50%，切勿追第一根拉高紅綠柱",
            ],
        },
    ]
    return {
        "status": "ok",
        "mode": "demo",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_found": len(movers),
        "movers": movers,
    }


def _evaluate_mover(
    sym: str,
    company: str,
    price: float,
    change_pct: float,
    volume: int,
    avg_volume: int,
    market_cap_m: Optional[float],
    check_sec: bool,
    sec_ua: str,
) -> Dict[str, Any]:
    rvol = round(volume / avg_volume, 2) if avg_volume and avg_volume > 0 else 1.0
    news = fetch_ticker_news(sym, count=3)
    dilution = (
        check_sec_dilution(sym, user_agent=sec_ua)
        if check_sec
        else {
            "symbol": sym,
            "risk_level": "SKIPPED",
            "label_zh": "未啟用 SEC 檢查",
            "recent_offering_90d": False,
            "active_shelf_365d": False,
            "filings": [],
            "edgar_url": f"https://www.sec.gov/edgar/browse/?CIK={sym}",
        }
    )

    warnings: List[str] = []
    if dilution["risk_level"] == "HIGH":
        warnings.append("SEC 90天內有 424B5/S-1 增發紀錄，慎防盤中 ATM 砸盤，絕不留隔夜！")
    elif dilution["risk_level"] == "MEDIUM":
        warnings.append("存在有效 S-3/F-3 貨架註冊，拉高需提防突發增發，務必分批落袋。")
    if not news:
        warnings.append("未偵測到最新催化劑新聞，請手動確認是否有實質利好（無新聞拉升易回落）。")
    if change_pct > 80:
        warnings.append("漲幅已極度延伸 (>80%)，切勿盲目追高，僅等待回踩 VWAP 或放棄。")
    if rvol < 3.0:
        warnings.append(f"相對成交量 RVOL 僅 {rvol}x（低於 3x 標準），動能延續性較弱。")

    # Classify C1 vs C2 vs Dilution Trap
    if dilution["risk_level"] == "HIGH":
        setup_type = "DILUTION_TRAP_WARNING (高稀釋陷阱警戒)"
        setup_action = "建議跳過；若強勢博弈僅用半倉、+1.5R 速退、絕不留過夜"
    elif (market_cap_m is not None and market_cap_m >= 300) and price >= 5.0 and change_pct >= 10.0:
        setup_type = "C2_EPISODIC_PIVOT (業績/催化跳空候選)"
        setup_action = "確認財報/重磅合約催化；5m ORB 進場、LOD 設止損，收強可轉短波段"
    else:
        setup_type = "C1_LOW_FLOAT_RUNNER (低流通盤催化爆升)"
        setup_action = "僅限開盤首 2 小時日內操作（5m ORB / 回踩 VWAP），+1.5R 減半，原則不過夜"

    # Readiness Score (0 - 100)
    score = 45
    if 10 <= change_pct <= 60:
        score += 18
    elif change_pct > 60:
        score += 8
    elif change_pct >= 5:
        score += 10

    if rvol >= 5.0:
        score += 20
    elif rvol >= 3.0:
        score += 12

    if news:
        score += 12
    if dilution["risk_level"] == "LOW":
        score += 10
    elif dilution["risk_level"] == "MEDIUM":
        score -= 10
    elif dilution["risk_level"] == "HIGH":
        score -= 35

    score = max(5, min(100, score))

    return {
        "symbol": sym,
        "company": company or sym,
        "price": round(price, 2),
        "change_pct": round(change_pct, 2),
        "volume": int(volume),
        "avg_volume": int(avg_volume),
        "rvol": rvol,
        "market_cap_m": round(market_cap_m, 1) if market_cap_m is not None else None,
        "setup_type": setup_type,
        "setup_action": setup_action,
        "readiness_score": score,
        "dilution": dilution,
        "news": news,
        "checklist_warnings": warnings,
    }


def run_smallcap_radar(
    custom_symbols: Optional[List[str]] = None,
    max_candidates: int = 12,
    demo: bool = False,
) -> Dict[str, Any]:
    """
    Engine 3: Small-Cap / Low-Float Catalyst Radar + SEC EDGAR Dilution Shield.
    Supports both live automated discovery (Finviz + Yahoo Gainers) and manual ticker deep-check.
    """
    ensure_dirs()
    cfg = load_config()
    scfg = cfg["scanners"]["smallcap_radar"]

    if demo:
        output = _demo_smallcap_results()
        with open(RESULTS_DIR / "smallcap_radar_latest.json", "w", encoding="utf-8") as f:
            json.dump(output, f, indent=2, ensure_ascii=False)
        return output

    min_p = float(scfg.get("min_price", 1.0))
    max_p = float(scfg.get("max_price", 25.0))
    check_sec = bool(scfg.get("check_sec_dilution", True))
    sec_ua = scfg.get("sec_user_agent", "USStockSpecSystem/1.0 (personal-research@example.com)")

    movers: List[Dict[str, Any]] = []
    seen = set()

    # Mode A: Manual Ticker Deep Check (great for checking a hot pre-market ticker from Futu!)
    if custom_symbols:
        for raw_sym in custom_symbols:
            sym = raw_sym.strip().upper()
            if not sym or sym in seen:
                continue
            seen.add(sym)
            chart = fetch_yahoo_chart(sym, range_str="3mo", interval="1d", cache_ttl=300, force_refresh=True)
            if not chart or not chart.get("rows"):
                # Still run SEC dilution & news check even if price API fails
                dilution = check_sec_dilution(sym, user_agent=sec_ua) if check_sec else {}
                movers.append(
                    {
                        "symbol": sym,
                        "company": sym,
                        "price": 0.0,
                        "change_pct": 0.0,
                        "volume": 0,
                        "avg_volume": 0,
                        "rvol": 0.0,
                        "market_cap_m": None,
                        "setup_type": "MANUAL_CHECK",
                        "setup_action": "無法取得即時報價，僅顯示 SEC 稀釋與新聞檢核結果",
                        "readiness_score": 0,
                        "dilution": dilution,
                        "news": fetch_ticker_news(sym, count=3),
                        "checklist_warnings": ["未能取得即時報價"],
                    }
                )
                continue
            rows = chart["rows"]
            meta = chart.get("meta", {})
            price = float(meta.get("regularMarketPrice") or rows[-1]["close"])
            prev = float(meta.get("previousClose") or (rows[-2]["close"] if len(rows) >= 2 else price))
            chg = ((price / prev) - 1.0) * 100.0 if prev > 0 else 0.0
            vol = int(meta.get("regularMarketVolume") or rows[-1]["volume"])
            avg_v = int(sum(r["volume"] for r in rows[-21:-1]) / max(1, len(rows[-21:-1])))
            movers.append(
                _evaluate_mover(sym, meta.get("shortName", sym), price, chg, vol, avg_v, None, check_sec, sec_ua)
            )
    else:
        # Mode B: Auto-discover from Finviz + Yahoo Day Gainers
        fv_rows = fetch_finviz_smallcap_movers(max_price=max_p, min_change=5.0)
        for row in fv_rows[:max_candidates]:
            sym = row.get("Ticker", "").strip().upper()
            if not sym or sym in seen:
                continue
            price = _parse_num(row.get("Price", "")) or 0.0
            chg = _parse_num(row.get("Change", "")) or 0.0
            vol = int(_parse_num(row.get("Volume", "")) or 0)
            mcap = _parse_num(row.get("Market Cap", ""))
            mcap_m = (mcap / 1e6) if mcap else None
            if price < min_p or price > max_p:
                continue
            seen.add(sym)
            # Get avg volume via quick 1mo chart
            chart = fetch_yahoo_chart(sym, range_str="1mo", interval="1d", cache_ttl=1800)
            avg_v = 0
            if chart and chart.get("rows"):
                rs = chart["rows"]
                avg_v = int(sum(r["volume"] for r in rs[:-1]) / max(1, len(rs[:-1])))
            movers.append(
                _evaluate_mover(sym, row.get("Company", sym), price, chg, vol, avg_v, mcap_m, check_sec, sec_ua)
            )

        if len(movers) < 5:
            yg = fetch_yahoo_day_gainers(count=35)
            for q in yg:
                if len(movers) >= max_candidates:
                    break
                sym = str(q.get("symbol", "")).upper()
                if not sym or sym in seen or "." in sym:
                    continue
                price = float(q.get("regularMarketPrice") or 0.0)
                chg = float(q.get("regularMarketChangePercent") or 0.0)
                vol = int(q.get("regularMarketVolume") or 0)
                avg_v = int(q.get("averageDailyVolume3Month") or q.get("averageDailyVolume10Day") or 0)
                mcap = q.get("marketCap")
                mcap_m = (float(mcap) / 1e6) if mcap else None
                if price < min_p or price > max_p or chg < 5.0:
                    continue
                seen.add(sym)
                movers.append(
                    _evaluate_mover(sym, q.get("shortName", sym), price, chg, vol, avg_v, mcap_m, check_sec, sec_ua)
                )

    movers.sort(key=lambda x: x["readiness_score"], reverse=True)

    output = {
        "status": "ok",
        "mode": "live",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_found": len(movers),
        "movers": movers,
    }
    with open(RESULTS_DIR / "smallcap_radar_latest.json", "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)
    return output
