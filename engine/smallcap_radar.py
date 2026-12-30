import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from .config_manager import RESULTS_DIR, ensure_dirs, load_config
from .catalyst_scans import (
    demo_fresh_scans,
    merge_fresh_scan_quotes,
    reserved_fresh_symbols,
    run_fresh_catalyst_scans,
)
from .sector_classify import enrich_rows_with_public_sectors
from .market_data import (
    check_sec_dilution,
    fetch_dynamic_market_screeners,
    fetch_finviz_smallcap_movers,
    fetch_ticker_news,
    fetch_yahoo_chart,
    get_us_market_session,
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
            "ext_price": None,
            "ext_change_pct": None,
            "ext_label": "",
            "volume": 24_800_000,
            "avg_volume": 1_900_000,
            "rvol": 13.05,
            "projected_rvol": 13.05,
            "market_cap_m": 115.0,
            "day_high": 6.62,
            "day_low": 5.88,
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
            "ext_price": None,
            "ext_change_pct": None,
            "ext_label": "",
            "volume": 11_200_000,
            "avg_volume": 2_100_000,
            "rvol": 5.33,
            "projected_rvol": 5.33,
            "market_cap_m": 620.0,
            "day_high": 15.10,
            "day_low": 13.95,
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
            "ext_price": None,
            "ext_change_pct": None,
            "ext_label": "",
            "volume": 38_500_000,
            "avg_volume": 1_200_000,
            "rvol": 32.08,
            "projected_rvol": 32.08,
            "market_cap_m": 42.0,
            "day_high": 3.45,
            "day_low": 2.65,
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
                        "days_ago": 49,
                        "description": "PROSPECTUS SUPPLEMENT (ATM OFFERING)",
                        "severity": "HIGH",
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
                "漲幅已超 50%，切勿追第一根拉高紅綠柱",
            ],
        },
    ]
    return {
        "status": "ok",
        "mode": "demo",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "market_session": get_us_market_session(),
        "total_found": len(movers),
        "movers": movers,
        "fresh_scans": demo_fresh_scans(),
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
    pace_mult: float = 1.0,
    day_high: Optional[float] = None,
    day_low: Optional[float] = None,
    ext_price: Optional[float] = None,
    ext_change_pct: Optional[float] = None,
    ext_label: str = "",
) -> Dict[str, Any]:
    rvol = round(volume / avg_volume, 2) if avg_volume and avg_volume > 0 else 1.0
    projected_rvol = round(rvol * pace_mult, 2)
    eff_rvol = max(rvol, projected_rvol)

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

    eff_chg = max(change_pct, ext_change_pct or -999.0)
    warnings: List[str] = []
    if dilution["risk_level"] == "HIGH":
        warnings.append("SEC 90天內有 424B5/S-1 增發紀錄，慎防盤中 ATM 砸盤，絕不留隔夜！")
    elif dilution["risk_level"] == "MEDIUM":
        warnings.append("存在有效 S-3/F-3 貨架註冊，拉高需提防突發增發，務必分批落袋。")
    if not news:
        warnings.append("未偵測到最新催化劑新聞，請手動確認是否有實質利好（無新聞拉升易回落）。")
    if eff_chg > 80:
        warnings.append("漲幅已極度延伸 (>80%)，切勿盲目追高，僅等待回踩 VWAP 或放棄。")
    if eff_rvol < 2.5:
        warnings.append(f"預估相對成交量僅 {eff_rvol}x（低於 2.5x–3x 爆量門檻），動能延續性較弱。")

    if dilution["risk_level"] == "HIGH":
        setup_type = "DILUTION_TRAP_WARNING (高稀釋陷阱警戒)"
        setup_action = "建議跳過；若強勢博弈僅用半倉、+1.5R 速退、絕不留過夜"
    elif (market_cap_m is not None and market_cap_m >= 500) and price >= 5.0 and eff_chg >= 9.0:
        setup_type = "C2_EPISODIC_PIVOT (業績/催化跳空候選)"
        setup_action = "確認財報/重磅合約催化；5m ORB 進場、LOD 設止損，收強可轉短波段"
    else:
        setup_type = "C1_LOW_FLOAT_RUNNER (小體量催化爆升)"
        setup_action = "僅限開盤首 2 小時日內操作（5m ORB / 回踩 VWAP），+1.5R 減半，原則不過夜"

    # Continuous nuanced readiness score (avoids artificial 100-pt tie clustering across multiple movers)
    score = 40.0
    if 10 <= eff_chg <= 60:
        score += 14.0 + min(8.0, (eff_chg - 10.0) * 0.25)
    elif eff_chg > 60:
        score += 10.0
    elif eff_chg >= 5:
        score += 6.0 + (eff_chg - 5.0) * 1.4

    if eff_rvol >= 1.5:
        score += min(22.0, 5.0 + eff_rvol * 2.4)

    if market_cap_m is not None and market_cap_m <= 1500:
        score += 4.5 if market_cap_m <= 300 else 3.0

    if news:
        score += 7.0
    if dilution["risk_level"] == "LOW":
        score += 8.0
    elif dilution["risk_level"] == "MEDIUM":
        score -= 10.0
    elif dilution["risk_level"] == "HIGH":
        score -= 35.0

    score = round(max(5.0, min(99.5, score)), 1)

    return {
        "symbol": sym,
        "company": company or sym,
        "price": round(price, 2),
        "change_pct": round(change_pct, 2),
        "ext_price": round(ext_price, 2) if ext_price else None,
        "ext_change_pct": round(ext_change_pct, 2) if ext_change_pct is not None else None,
        "ext_label": ext_label,
        "volume": int(volume),
        "avg_volume": int(avg_volume),
        "rvol": rvol,
        "projected_rvol": projected_rvol,
        "market_cap_m": round(market_cap_m, 1) if market_cap_m is not None else None,
        "day_high": round(day_high, 2) if day_high else None,
        "day_low": round(day_low, 2) if day_low else None,
        "setup_type": setup_type,
        "setup_action": setup_action,
        "readiness_score": score,
        "dilution": dilution,
        "news": news,
        "checklist_warnings": warnings,
    }


def run_smallcap_radar(
    custom_symbols: Optional[List[str]] = None,
    max_candidates: int = 14,
    demo: bool = False,
    screener_quotes: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Engine 3: Small-Cap / Low-Float Catalyst Radar + Episodic Pivot + SEC EDGAR Dilution Shield.
    Strictly filters out mega-cap mature stocks (e.g. Ford) so only true small-caps (<= $3B)
    or explosive EP gappers (<= $15B & >= +10%) appear.
    """
    ensure_dirs()
    cfg = load_config()
    scfg = cfg["scanners"]["smallcap_radar"]
    session_info = get_us_market_session()
    pace_mult = float(session_info["volume_pace_multiplier"]) if not demo else 1.0

    if demo:
        output = _demo_smallcap_results()
        with open(RESULTS_DIR / "smallcap_radar_latest.json", "w", encoding="utf-8") as f:
            json.dump(output, f, indent=2, ensure_ascii=False)
        return output

    min_p = float(scfg.get("min_price", 1.0))
    max_p = float(scfg.get("max_price", 25.0))
    check_sec = bool(scfg.get("check_sec_dilution", True))
    sec_ua = scfg.get("sec_user_agent", "USStockSpecSystem/1.0 (personal-research@example.com)")

    raw_jobs: List[Dict[str, Any]] = []
    seen = set()
    fresh_scans: Dict[str, Any] = {}

    if custom_symbols:
        for raw_sym in custom_symbols:
            sym = raw_sym.strip().upper()
            if not sym or sym in seen:
                continue
            seen.add(sym)
            chart = fetch_yahoo_chart(sym, range_str="3mo", interval="1d", cache_ttl=120, force_refresh=True)
            if not chart or not chart.get("rows"):
                raw_jobs.append({"manual_missing": True, "symbol": sym})
                continue
            rows = chart["rows"]
            meta = chart.get("meta", {})
            price = float(meta.get("regularMarketPrice") or rows[-1]["close"])
            prev = float(meta.get("previousClose") or (rows[-2]["close"] if len(rows) >= 2 else price))
            chg = float(meta["regularMarketChangePercent"]) if meta.get("regularMarketChangePercent") is not None else (((price / prev) - 1.0) * 100.0 if prev > 0 else 0.0)
            vol = int(meta.get("regularMarketVolume") or rows[-1]["volume"])
            avg_v = int(sum(r["volume"] for r in rows[-21:-1]) / max(1, len(rows[-21:-1])))
            raw_jobs.append(
                {
                    "sym": sym,
                    "company": meta.get("shortName", sym),
                    "price": price,
                    "chg": chg,
                    "vol": vol,
                    "avg_v": avg_v,
                    "mcap_m": None,
                    "day_high": meta.get("regularMarketDayHigh") or rows[-1]["high"],
                    "day_low": meta.get("regularMarketDayLow") or rows[-1]["low"],
                    "ext_price": None,
                    "ext_chg": None,
                    "ext_label": "",
                }
            )
    else:
        # 0. Fresh catalyst / session scans BEFORE the candidate list is locked.
        yahoo_five = dict(screener_quotes or fetch_dynamic_market_screeners())
        fresh_scans = run_fresh_catalyst_scans(existing_symbols=yahoo_five.keys())
        quotes_map = merge_fresh_scan_quotes(yahoo_five, fresh_scans)
        ranked_quotes = []
        for sym, q in quotes_map.items():
            price = float(q.get("regularMarketPrice") or 0.0)
            chg = float(q.get("regularMarketChangePercent") or 0.0)
            ext_p, ext_c, ext_lbl = None, None, ""
            if q.get("preMarketPrice") and q.get("preMarketChangePercent") is not None:
                ext_p = float(q["preMarketPrice"])
                ext_c = float(q["preMarketChangePercent"])
                ext_lbl = "盤前"
            elif q.get("postMarketPrice") and q.get("postMarketChangePercent") is not None:
                ext_p = float(q["postMarketPrice"])
                ext_c = float(q["postMarketChangePercent"])
                ext_lbl = "盤後"
            elif q.get("overnightPrice") and q.get("overnightChangePercent") is not None:
                ext_p = float(q["overnightPrice"])
                ext_c = float(q["overnightChangePercent"])
                ext_lbl = "隔夜"
            eff_chg = max(chg, ext_c if ext_c is not None else -999.0)
            vol = int(q.get("regularMarketVolume") or 0)
            avg_v = int(q.get("averageDailyVolume3Month") or q.get("averageDailyVolume10Day") or 0)
            mcap = q.get("marketCap")
            mcap_m = (float(mcap) / 1e6) if mcap else None

            sources = q.get("_sources") or []
            from_fresh = any(s in {"news_catalyst", "premarket_scan", "afterhours_scan", "overnight_scan"} for s in sources)
            session_price = float(ext_p or price or 0.0)
            if session_price < min_p or (vol < 200_000 and not from_fresh):
                continue

            # Strict Small-Cap (<= $3B, price <= max_p, change >= +5%) OR Mid-Cap Episodic Pivot (<= $15B, change >= +10%)
            is_true_smallcap = (session_price <= max_p) and (eff_chg >= 5.0) and (mcap_m is None or mcap_m <= 3000.0)
            is_ep_gap = (session_price >= 3.0) and (session_price <= 150.0) and (eff_chg >= 10.0) and (mcap_m is not None and mcap_m <= 15000.0)
            # Fresh news / pre-market names can enter before the old +5% lock, without flooding mega-caps.
            is_fresh_catalyst = from_fresh and (
                (session_price <= max_p) or (3.0 <= session_price <= 150.0 and eff_chg >= 8.0)
            )
            if not (is_true_smallcap or is_ep_gap or is_fresh_catalyst):
                continue

            rvol_est = (vol / avg_v) * pace_mult if avg_v > 0 else 1.0
            sort_key = eff_chg * 1.4 + min(30.0, rvol_est * 3.0)
            ranked_quotes.append((sort_key, sym, q, price, chg, vol, avg_v, mcap_m, ext_p, ext_c, ext_lbl))

        ranked_quotes.sort(key=lambda x: (-x[0], x[1]))
        for _sk, sym, q, price, chg, vol, avg_v, mcap_m, ext_p, ext_c, ext_lbl in ranked_quotes[:max_candidates]:
            seen.add(sym)
            raw_jobs.append(
                {
                    "sym": sym,
                    "company": q.get("shortName") or q.get("longName") or sym,
                    "price": price,
                    "chg": chg,
                    "vol": vol,
                    "avg_v": avg_v,
                    "mcap_m": mcap_m,
                    "day_high": q.get("regularMarketDayHigh"),
                    "day_low": q.get("regularMarketDayLow"),
                    "ext_price": ext_p,
                    "ext_chg": ext_c,
                    "ext_label": ext_lbl,
                    "sources": q.get("_sources") or [],
                }
            )

        # 1b. Reserve slots for fresh news / pre-market names that ranking did not already lock in.
        for sym in reserved_fresh_symbols(fresh_scans, seen, limit=8):
            q = quotes_map.get(sym) or {}
            price = float(q.get("regularMarketPrice") or q.get("preMarketPrice") or q.get("postMarketPrice") or 0.0)
            chg = float(q.get("regularMarketChangePercent") or 0.0)
            ext_p, ext_c, ext_lbl = None, None, ""
            if q.get("preMarketPrice") and q.get("preMarketChangePercent") is not None:
                ext_p = float(q["preMarketPrice"])
                ext_c = float(q["preMarketChangePercent"])
                ext_lbl = "盤前"
            elif q.get("postMarketPrice") and q.get("postMarketChangePercent") is not None:
                ext_p = float(q["postMarketPrice"])
                ext_c = float(q["postMarketChangePercent"])
                ext_lbl = "盤後"
            session_price = float(ext_p or price or 0.0)
            if session_price < min_p or session_price > 150.0:
                continue
            vol = int(q.get("regularMarketVolume") or 0)
            avg_v = int(q.get("averageDailyVolume3Month") or q.get("averageDailyVolume10Day") or 0)
            mcap = q.get("marketCap")
            mcap_m = (float(mcap) / 1e6) if mcap else None
            seen.add(sym)
            raw_jobs.append(
                {
                    "sym": sym,
                    "company": q.get("shortName") or q.get("longName") or sym,
                    "price": price,
                    "chg": chg,
                    "vol": vol,
                    "avg_v": avg_v,
                    "mcap_m": mcap_m,
                    "day_high": q.get("regularMarketDayHigh"),
                    "day_low": q.get("regularMarketDayLow"),
                    "ext_price": ext_p,
                    "ext_chg": ext_c,
                    "ext_label": ext_lbl,
                    "sources": q.get("_sources") or [],
                }
            )

        # 2. Optional Finviz supplement when accessible
        if len(raw_jobs) < max_candidates:
            fv_rows = fetch_finviz_smallcap_movers(max_price=max_p, min_change=6.0)
            for row in fv_rows:
                if len(raw_jobs) >= max_candidates:
                    break
                sym = row.get("Ticker", "").strip().upper()
                if not sym or sym in seen:
                    continue
                price = _parse_num(row.get("Price", "")) or 0.0
                chg = _parse_num(row.get("Change", "")) or 0.0
                vol = int(_parse_num(row.get("Volume", "")) or 0)
                mcap = _parse_num(row.get("Market Cap", ""))
                mcap_m = (mcap / 1e6) if mcap else None
                if price < min_p or price > max_p or (mcap_m and mcap_m > 3000.0):
                    continue
                seen.add(sym)
                raw_jobs.append(
                    {
                        "sym": sym,
                        "company": row.get("Company", sym),
                        "price": price,
                        "chg": chg,
                        "vol": vol,
                        "avg_v": 0,
                        "mcap_m": mcap_m,
                        "day_high": None,
                        "day_low": None,
                        "ext_price": None,
                        "ext_chg": None,
                        "ext_label": "",
                    }
                )

    movers: List[Dict[str, Any]] = []

    def _run_job(job: Dict[str, Any]) -> Dict[str, Any]:
        if job.get("manual_missing"):
            sym = job["symbol"]
            dilution = check_sec_dilution(sym, user_agent=sec_ua) if check_sec else {}
            return {
                "symbol": sym,
                "company": sym,
                "price": 0.0,
                "change_pct": 0.0,
                "ext_price": None,
                "ext_change_pct": None,
                "ext_label": "",
                "volume": 0,
                "avg_volume": 0,
                "rvol": 0.0,
                "projected_rvol": 0.0,
                "market_cap_m": None,
                "day_high": None,
                "day_low": None,
                "setup_type": "MANUAL_CHECK",
                "setup_action": "無法取得即時報價，僅顯示 SEC 稀釋與新聞檢核結果",
                "readiness_score": 0,
                "dilution": dilution,
                "news": fetch_ticker_news(sym, count=3),
                "checklist_warnings": ["未能取得即時報價"],
            }
        return _evaluate_mover(
            sym=job["sym"],
            company=job["company"],
            price=job["price"],
            change_pct=job["chg"],
            volume=job["vol"],
            avg_volume=job["avg_v"],
            market_cap_m=job["mcap_m"],
            check_sec=check_sec,
            sec_ua=sec_ua,
            pace_mult=pace_mult,
            day_high=job["day_high"],
            day_low=job["day_low"],
            ext_price=job["ext_price"],
            ext_change_pct=job["ext_chg"],
            ext_label=job["ext_label"],
        )

    # Concurrent enrichment (respect SEC 10 req/sec limit with max_workers=3, preserve deterministic order)
    with ThreadPoolExecutor(max_workers=3) as pool:
        futs = [pool.submit(_run_job, j) for j in raw_jobs]
        for fut in futs:
            try:
                movers.append(fut.result())
            except Exception:
                continue

    movers.sort(
        key=lambda x: (
            float(x["readiness_score"]),
            float(x.get("projected_rvol") or x.get("rvol") or 0),
            float(x.get("change_pct") or 0),
            -(float(x["market_cap_m"]) if x.get("market_cap_m") is not None else 999999.0),
            x["symbol"],
        ),
        reverse=True,
    )
    if not demo:
        enrich_rows_with_public_sectors(movers)

    output = {
        "status": "ok",
        "mode": "live",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "market_session": session_info,
        "total_found": len(movers),
        "movers": movers,
        "fresh_scans": fresh_scans if not custom_symbols else run_fresh_catalyst_scans(),
        "candidate_sources": {
            "yahoo_five_count": len(screener_quotes or {}) if screener_quotes is not None else None,
            "fresh_tickers": (fresh_scans.get("discovered_tickers") if not custom_symbols else []),
        },
    }
    with open(RESULTS_DIR / "smallcap_radar_latest.json", "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)
    return output
