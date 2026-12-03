import argparse
import json
import sys

from engine.deemer_etf_scan import run_deemer_etf_scan
from engine.journal_manager import export_journal_csv, export_journal_excel
from engine.market_data import check_sec_dilution
from engine.minervini_vcp_scan import run_minervini_vcp_scan
from engine.risk_engine import calculate_position_size
from engine.smallcap_radar import run_smallcap_radar


def _print_etf_summary(res: dict) -> None:
    if res.get("status") != "ok":
        print("[ERROR]", res.get("message"))
        return
    reg = res["regime"]
    print("=" * 72)
    print(f" [引擎一] Walter Deemer ETF 掃描 ({res['data_as_of']} | {res['mode'].upper()})")
    print(f" 市場燈號：{reg['light_zh']} ({reg['score']}/100) | 建議敞口：Level {reg['recommended_exposure_level']}")
    print(f" 市場廣度：{reg['breadth']['etfs_above_50sma_pct']}% ETF > 50MA | {reg['breadth']['etfs_above_200sma_pct']}% > 200MA")
    print("=" * 72)
    print(" Top 5 強勢板塊/主題 ETF:")
    for i, r in enumerate(res["top_sectors"], 1):
        print(
            f"  {i}. {r['symbol']:5s} | {r['name']:18s} | Deemer={r['deemer_score']:5.1f} | "
            f"SCTR={r['sctr_score']:4.1f} | 20D={r['ret_20d']:+6.2f}% | DownDayRS={r['down_day_rs']:+5.2f}%"
        )


def _print_vcp_summary(res: dict) -> None:
    print("=" * 72)
    print(
        f" [引擎二] Mark Minervini VCP 掃描 ({res['mode'].upper()}) | "
        f"掃描 {res['total_scanned']} 檔 -> Stage2 通過 {res['stage2_passed']} 檔 -> 貼近樞紐/突破 {res['actionable_count']} 檔"
    )
    print("=" * 72)
    for c in res["candidates"][:12]:
        sec = f"{c['sector_etf']}★" if c["sector_aligned"] else c["sector_etf"]
        print(
            f"  {c['symbol']:5s} | {c['grade']:12s} | Score={c['vcp_score']:5.1f} | RS={c['rs_rank']:4.1f} | "
            f"{sec:6s} | Pivot={c['pivot_buy']:7.2f} | Stop={c['suggested_stop']:7.2f} ({c['stop_dist_pct']:4.1f}%) | "
            f"DryUp={c['vol_dryup_ratio']:.2f}x | {c['setup_status']}"
        )


def _print_smallcap_summary(res: dict) -> None:
    print("=" * 72)
    print(f" [引擎三] 小體量爆升雷達 ({res['mode'].upper()}) | 偵測 {res['total_found']} 檔")
    print("=" * 72)
    for m in res["movers"][:10]:
        dil = m.get("dilution", {}).get("risk_level", "?")
        print(
            f"  {m['symbol']:5s} | ${m['price']:6.2f} ({m['change_pct']:+6.1f}%) | RVOL={m['rvol']:5.1f}x | "
            f"Score={m['readiness_score']:3d} | SEC稀釋={dil:6s} | {m['setup_type']}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="US Equity 3-Engine Speculation System CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_all = sub.add_parser("scan-all", help="依序執行三引擎完整掃描 (Deemer ETF -> Minervini VCP -> Small-Cap)")
    p_all.add_argument("--expand-finviz", action="store_true", help="動態從 Finviz 擴展 Stage-2 個股清單")
    p_all.add_argument("--force", action="store_true", help="忽略快取強制重抓行情")
    p_all.add_argument("--demo", action="store_true", help="使用離線示範數據測試")

    p_etf = sub.add_parser("scan-etf", help="執行引擎一：Walter Deemer ETF 相對強弱掃描")
    p_etf.add_argument("--force", action="store_true")
    p_etf.add_argument("--demo", action="store_true")

    p_vcp = sub.add_parser("scan-vcp", help="執行引擎二：Mark Minervini VCP + 威科夫量縮掃描")
    p_vcp.add_argument("--expand-finviz", action="store_true")
    p_vcp.add_argument("--symbols", type=str, default="", help="指定個股清單 (逗號分隔)")
    p_vcp.add_argument("--force", action="store_true")
    p_vcp.add_argument("--demo", action="store_true")

    p_sc = sub.add_parser("scan-smallcap", help="執行引擎三：小體量爆升股雷達 + SEC 稀釋掃雷")
    p_sc.add_argument("--symbols", type=str, default="", help="手動指定欲深查之小盤股 (逗號分隔)")
    p_sc.add_argument("--demo", action="store_true")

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
        r1 = run_deemer_etf_scan(force_refresh=args.force, demo=args.demo)
        _print_etf_summary(r1)
        r2 = run_minervini_vcp_scan(expand_finviz=args.expand_finviz, force_refresh=args.force, demo=args.demo)
        _print_vcp_summary(r2)
        r3 = run_smallcap_radar(demo=args.demo)
        _print_smallcap_summary(r3)
    elif args.cmd == "scan-etf":
        _print_etf_summary(run_deemer_etf_scan(force_refresh=args.force, demo=args.demo))
    elif args.cmd == "scan-vcp":
        syms = [s.strip() for s in args.symbols.split(",") if s.strip()] or None
        _print_vcp_summary(
            run_minervini_vcp_scan(
                expand_finviz=args.expand_finviz, force_refresh=args.force, demo=args.demo, custom_symbols=syms
            )
        )
    elif args.cmd == "scan-smallcap":
        syms = [s.strip() for s in args.symbols.split(",") if s.strip()] or None
        _print_smallcap_summary(run_smallcap_radar(custom_symbols=syms, demo=args.demo))
    elif args.cmd == "sec-check":
        res = check_sec_dilution(args.symbol)
        print(json.dumps(res, indent=2, ensure_ascii=False))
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
