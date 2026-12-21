import argparse
import json

from engine.buy_signals import generate_buy_opportunities
from engine.deemer_etf_scan import run_deemer_etf_scan
from engine.journal_manager import export_journal_csv, export_journal_excel
from engine.macro_desk import run_macro_desk_scan
from engine.market_data import check_sec_dilution, fetch_dynamic_market_screeners
from engine.minervini_vcp_scan import run_minervini_vcp_scan
from engine.notifier import build_morning_desk_note, detect_alert_reason, send_configured_notifications
from engine.risk_engine import calculate_position_size
from engine.signal_audit import update_signal_ledger
from engine.smallcap_radar import run_smallcap_radar


def _print_etf_summary(res: dict) -> None:
    if res.get("status") != "ok":
        print("[ERROR]", res.get("message"))
        return
    reg = res["regime"]
    print("=" * 76)
    print(f" [引擎一] Walter Deemer ETF 掃描 ({res['data_as_of']} | {res['mode'].upper()})")
    print(f" 市場燈號：{reg['light_zh']} ({reg['score']}/100) | 建議敞口：Level {reg['recommended_exposure_level']}")
    print(f" 市場廣度：{reg['breadth']['etfs_above_50sma_pct']}% ETF > 50MA | {reg['breadth']['etfs_above_200sma_pct']}% > 200MA")
    print("=" * 76)
    print(" Top 5 強勢板塊/主題 ETF:")
    for i, r in enumerate(res["top_sectors"], 1):
        print(
            f"  {i}. {r['symbol']:5s} | {r['name']:18s} | Deemer={r['deemer_score']:5.1f} | "
            f"SCTR={r['sctr_score']:4.1f} | 20D={r['ret_20d']:+6.2f}% | DownDayRS={r['down_day_rs']:+5.2f}%"
        )


def _print_vcp_summary(res: dict) -> None:
    print("=" * 76)
    print(
        f" [引擎二] Mark Minervini VCP 掃描 ({res['mode'].upper()}) | "
        f"掃描 {res['total_scanned']} 檔 (動態發現 +{res.get('dynamic_discovered', 0)}) -> "
        f"Stage2 {res['stage2_passed']} 檔 -> 樞紐/突破 {res['actionable_count']} 檔"
    )
    print("=" * 76)
    for c in res["candidates"][:12]:
        sec = f"{c['sector_etf']}★" if c["sector_aligned"] else c["sector_etf"]
        print(
            f"  {c['symbol']:5s} | {c['grade']:12s} | Score={c['vcp_score']:5.1f} | RS={c['rs_rank']:4.1f} | "
            f"{sec:6s} | Pivot={c['pivot_buy']:7.2f} | Stop={c['suggested_stop']:7.2f} ({c['stop_dist_pct']:4.1f}%) | "
            f"DryUp={c['vol_dryup_ratio']:.2f}x | pRVOL={c.get('projected_rvol', c['today_rvol']):.2f}x | {c['setup_status']}"
        )


def _print_smallcap_summary(res: dict) -> None:
    print("=" * 76)
    print(f" [引擎三] 小體量爆升 / EP 雷達 ({res['mode'].upper()}) | 偵測 {res['total_found']} 檔")
    fresh = res.get("fresh_scans") or {}
    visible = fresh.get("display_sections") or []
    news_n = len(((fresh.get("news") or {}).get("items")) or [])
    pre_n = len(((fresh.get("premarket") or {}).get("items")) or [])
    ah_n = len(((fresh.get("afterhours") or {}).get("items")) or [])
    shown = "、".join(visible) if visible else "無"
    print(f" 新鮮掃描（只列有資料）：{shown} | 新聞 {news_n} 則 | 盤前 {pre_n} 檔 | 盤後 {ah_n} 檔")
    print("=" * 76)
    for m in res["movers"][:10]:
        dil = m.get("dilution", {}).get("risk_level", "?")
        mcap = f"${m['market_cap_m']:.0f}M" if m.get("market_cap_m") else "N/A"
        print(
            f"  {m['symbol']:5s} | ${m['price']:6.2f} ({m['change_pct']:+6.1f}%) | "
            f"pRVOL={m.get('projected_rvol', m['rvol']):5.1f}x | Cap={mcap:7s} | "
            f"Score={m['readiness_score']:4.1f} | SEC={dil:6s} | {m['setup_type']}"
        )


def _print_signals_summary(sig: dict) -> None:
    pos = sig["posture"]
    cnt = sig["counts"]
    print("=" * 76)
    print(f" [買入機會推薦] {pos['title']} | 候選 {cnt['total_buy_ideas']} (VCP {cnt['vcp_buys']} / ETF {cnt['etf_buys']} / 小盤 {cnt['smallcap_buys']}) | 避雷 {cnt['avoid_traps']}")
    print("=" * 76)
    for p in sig["top_picks"][:8]:
        print(
            f"  {p['symbol']:5s} | {p['engine_type']:14s} | {p['action_zh']:16s} | "
            f"信心={p['confidence']:4.1f} | 進=${p['entry_price']:7.2f} | 損=${p['stop_price']:7.2f} ({p['stop_dist_pct']:4.1f}%) | 2R=${p['target_2r']:7.2f}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="US Equity 3-Engine Speculation System CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_all = sub.add_parser("scan-all", help="依序執行全市場三引擎掃描並產生買入機會推薦")
    p_all.add_argument("--expand-finviz", action="store_true", help="啟用全市場動態篩選器擴展（Yahoo 5大榜 + Finviz）")
    p_all.add_argument("--no-expand", action="store_true", help="僅掃描核心股票池（不呼叫動態篩選器）")
    p_all.add_argument("--force", action="store_true", help="忽略快取強制重抓行情")
    p_all.add_argument("--demo", action="store_true", help="使用離線示範數據測試")

    p_etf = sub.add_parser("scan-etf", help="執行引擎一：Walter Deemer ETF 相對強弱掃描")
    p_etf.add_argument("--force", action="store_true")
    p_etf.add_argument("--demo", action="store_true")

    p_vcp = sub.add_parser("scan-vcp", help="執行引擎二：Mark Minervini VCP + 威科夫量縮掃描")
    p_vcp.add_argument("--expand-finviz", action="store_true", default=True)
    p_vcp.add_argument("--no-expand", action="store_true")
    p_vcp.add_argument("--symbols", type=str, default="", help="指定個股清單 (逗號分隔)")
    p_vcp.add_argument("--force", action="store_true")
    p_vcp.add_argument("--demo", action="store_true")

    p_sc = sub.add_parser("scan-smallcap", help="執行引擎三：小體量爆升股雷達 + SEC 稀釋掃雷")
    p_sc.add_argument("--symbols", type=str, default="", help="手動指定欲深查之小盤股 (逗號分隔)")
    p_sc.add_argument("--demo", action="store_true")

    sub.add_parser("signals", help="依最新掃描結果重新產生買入機會推薦")

    p_mac = sub.add_parser("scan-macro", help="執行宏觀事件日曆、O'Neil 派發日/FTD 與跨資產風險掃描")
    p_mac.add_argument("--force", action="store_true")
    p_mac.add_argument("--demo", action="store_true")

    p_not = sub.add_parser("notify", help="產生晨會簡報並依環境變數推播至 Telegram / Discord")
    p_not.add_argument("--prev-history", type=str, default="")
    p_not.add_argument("--force", action="store_true", help="忽略智慧防洗版條件強制推播")
    p_not.add_argument("--print-only", action="store_true", help="僅印出簡報文字不發送")

    p_sec = sub.add_parser("sec-check", help="單股 SEC EDGAR 424B5/S-3 稀釋風險速查")
    p_sec.add_argument("symbol", type=str)

    p_sz = sub.add_parser("size", help="計算單筆倉位股數與分批止盈階梯")
    p_sz.add_argument("--engine", default="VCP_SWING", choices=["VCP_SWING", "ETF_DEEMER", "EP_GAP", "SMALLCAP_INTRA"])
    p_sz.add_argument("--symbol", default="")
    p_sz.add_argument("--entry", type=float, required=True)
    p_sz.add_argument("--stop", type=float, required=True)
    p_sz.add_argument("--risk-pct", type=float, default=None)
    p_sz.add_argument("--level", type=int, default=2)

    sub.add_parser("export-journal", help="匯出交易日誌為 CSV 與 Excel 報表")

    p_srv = sub.add_parser("serve", help="啟動本機互動式交易指揮中心儀表板")
    p_srv.add_argument("--port", type=int, default=8765)
    p_srv.add_argument("--no-browser", action="store_true")

    args = parser.parse_args()

    if args.cmd == "scan-all":
        expand = (not args.no_expand)
        shared_quotes = {} if (args.demo or not expand) else fetch_dynamic_market_screeners()
        if shared_quotes:
            print(f"[INFO] 已從 Yahoo Finance 5 大即時篩選器動態取得 {len(shared_quotes)} 檔市場活躍標的。")
        r1 = run_deemer_etf_scan(force_refresh=args.force, demo=args.demo)
        _print_etf_summary(r1)
        rmac = run_macro_desk_scan(force_refresh=args.force, demo=args.demo)
        spy_dd = (rmac.get("distribution_ftd") or {}).get("SPY") or {}
        qqq_dd = (rmac.get("distribution_ftd") or {}).get("QQQ") or {}
        print(f" [宏觀台] SPY派發={spy_dd.get('distribution_count','?')}日 ({spy_dd.get('ftd_state','')}) | QQQ派發={qqq_dd.get('distribution_count','?')}日 | {(rmac.get('calendar') or {}).get('flag_zh','')}")
        r2 = run_minervini_vcp_scan(
            expand_finviz=expand,
            force_refresh=args.force,
            demo=args.demo,
            screener_quotes=shared_quotes,
        )
        _print_vcp_summary(r2)
        r3 = run_smallcap_radar(demo=args.demo, screener_quotes=shared_quotes)
        _print_smallcap_summary(r3)
        sig = generate_buy_opportunities(etf_res=r1, vcp_res=r2, sc_res=r3)
        _print_signals_summary(sig)
        from pathlib import Path as _Path
        from engine.config_manager import RESULTS_DIR as _RES
        prev_led = _RES / "signal_ledger.json"
        led = update_signal_ledger(sig, prev_ledger_path=prev_led if prev_led.exists() else None, fetch_prices=(not args.demo))
        print(f" [訊號驗證帳本] 追蹤 {led['total_signals']} 筆 ({led['trading_days_logged']} 個交易日)")
    elif args.cmd == "scan-etf":
        r1 = run_deemer_etf_scan(force_refresh=args.force, demo=args.demo)
        _print_etf_summary(r1)
        generate_buy_opportunities(etf_res=r1)
    elif args.cmd == "scan-vcp":
        syms = [s.strip() for s in args.symbols.split(",") if s.strip()] or None
        r2 = run_minervini_vcp_scan(
            expand_finviz=(not args.no_expand),
            force_refresh=args.force,
            demo=args.demo,
            custom_symbols=syms,
        )
        _print_vcp_summary(r2)
        generate_buy_opportunities(vcp_res=r2)
    elif args.cmd == "scan-smallcap":
        syms = [s.strip() for s in args.symbols.split(",") if s.strip()] or None
        r3 = run_smallcap_radar(custom_symbols=syms, demo=args.demo)
        _print_smallcap_summary(r3)
        generate_buy_opportunities(sc_res=r3)
    elif args.cmd == "signals":
        _print_signals_summary(generate_buy_opportunities())
    elif args.cmd == "scan-macro":
        rmac = run_macro_desk_scan(force_refresh=args.force, demo=args.demo)
        print(json.dumps(rmac.get("calendar", {}).get("flag_zh"), ensure_ascii=False))
        print("SPY:", rmac.get("distribution_ftd", {}).get("SPY", {}).get("dd_label"), "|", rmac.get("distribution_ftd", {}).get("SPY", {}).get("ftd_label"))
        print("QQQ:", rmac.get("distribution_ftd", {}).get("QQQ", {}).get("dd_label"), "|", rmac.get("distribution_ftd", {}).get("QQQ", {}).get("ftd_label"))
    elif args.cmd == "notify":
        from pathlib import Path as _Path
        ph = _Path(args.prev_history) if args.prev_history else None
        reason = detect_alert_reason(prev_history_path=ph, force=(args.force or args.print_only))
        if not reason:
            print("[NOTIFY] No alert trigger met (anti-spam skip).")
        else:
            note = build_morning_desk_note(trigger_reason=reason)
            if args.print_only:
                print(note)
            else:
                res_n = send_configured_notifications(note)
                if not res_n["configured"]:
                    print(f"[NOTIFY] Trigger={reason}, but TELEGRAM/DISCORD env vars not configured (skipped).")
                else:
                    print(f"[NOTIFY] Trigger={reason}, sent={res_n['sent']}, errors={res_n['errors']}")
    elif args.cmd == "sec-check":
        print(json.dumps(check_sec_dilution(args.symbol), indent=2, ensure_ascii=False))
    elif args.cmd == "size":
        res = calculate_position_size(
            engine_type=args.engine,
            entry_price=args.entry,
            stop_price=args.stop,
            symbol=args.symbol,
            risk_pct_override=args.risk_pct,
            exposure_level=args.level,
        )
        print(json.dumps(res, indent=2, ensure_ascii=False))
    elif args.cmd == "export-journal":
        cpath = export_journal_csv()
        xpath = export_journal_excel()
        print(f"已匯出 CSV:   {cpath}")
        print(f"已匯出 Excel: {xpath}")
    elif args.cmd == "serve":
        from server import run_server
        run_server(port=args.port, open_browser=not args.no_browser)


if __name__ == "__main__":
    main()
