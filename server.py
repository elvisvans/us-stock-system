import json
import mimetypes
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import parse_qs, urlparse

from engine.buy_signals import generate_buy_opportunities
from engine.config_manager import RESULTS_DIR, ROOT_DIR, load_config, save_config
from engine.deemer_etf_scan import run_deemer_etf_scan
from engine.journal_manager import (
    add_trade,
    compute_analytics,
    delete_trade,
    export_journal_csv,
    export_journal_excel,
    list_trades,
    update_trade,
)
from engine.market_data import (
    check_sec_dilution,
    fetch_dynamic_market_screeners,
    fetch_yahoo_chart,
)
from engine.minervini_vcp_scan import run_minervini_vcp_scan
from engine.risk_engine import calculate_position_size, evaluate_portfolio_risk_status
from engine.smallcap_radar import run_smallcap_radar

WEB_DIR = ROOT_DIR / "web"


def _load_json_if_exists(path: Path) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


class TradingHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        pass

    def _send_json(self, data: Any, status: int = 200) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _send_file(self, path: Path, download_name: Optional[str] = None) -> None:
        if not path.exists() or not path.is_file():
            self._send_json({"error": "File not found"}, status=404)
            return
        ctype, _ = mimetypes.guess_type(str(path))
        if path.suffix == ".css":
            ctype = "text/css; charset=utf-8"
        elif path.suffix == ".js":
            ctype = "application/javascript; charset=utf-8"
        elif path.suffix == ".html":
            ctype = "text/html; charset=utf-8"
        elif not ctype:
            ctype = "application/octet-stream"
        raw = path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.end_headers()
        self.wfile.write(raw)

    def _read_body_json(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/api/health":
            self._send_json({"status": "ok"})
            return

        if path == "/api/overview":
            cfg = load_config()
            etf_res = _load_json_if_exists(RESULTS_DIR / "deemer_etf_latest.json")
            vcp_res = _load_json_if_exists(RESULTS_DIR / "minervini_vcp_latest.json")
            sc_res = _load_json_if_exists(RESULTS_DIR / "smallcap_radar_latest.json")
            buy_ops = _load_json_if_exists(RESULTS_DIR / "buy_opportunities_latest.json")
            if buy_ops is None and (etf_res or vcp_res or sc_res):
                buy_ops = generate_buy_opportunities(etf_res, vcp_res, sc_res, cfg)
            history = _load_json_if_exists(RESULTS_DIR / "scan_history.json")
            macro_desk = _load_json_if_exists(RESULTS_DIR / "macro_desk_latest.json")
            signal_ledger = _load_json_if_exists(RESULTS_DIR / "signal_ledger.json")
            portfolio_tech = _load_json_if_exists(RESULTS_DIR / "portfolio_technicals_latest.json")
            trades = list_trades()
            regime_level = (
                etf_res["regime"]["recommended_exposure_level"]
                if etf_res and etf_res.get("regime")
                else 2
            )
            risk_status = evaluate_portfolio_risk_status(trades, cfg=cfg, regime_level=regime_level)
            analytics = compute_analytics(trades)
            self._send_json(
                {
                    "config": cfg,
                    "risk_status": risk_status,
                    "analytics": analytics,
                    "etf_scan": etf_res,
                    "vcp_scan": vcp_res,
                    "smallcap_scan": sc_res,
                    "buy_opportunities": buy_ops,
                    "macro_desk": macro_desk,
                    "signal_ledger": signal_ledger,
                    "portfolio_technicals": portfolio_tech,
                    "scan_history": (history.get("runs", []) if isinstance(history, dict) else (history or [])),
                    "trades": trades,
                }
            )
            return

        if path == "/api/quotes":
            syms_raw = qs.get("symbols", [""])[0]
            syms = [s.strip().upper() for s in syms_raw.split(",") if s.strip()][:40]
            quotes: Dict[str, Any] = {}
            for s in syms:
                ch = fetch_yahoo_chart(s, range_str="5d", interval="1d", cache_ttl=15, force_refresh=True, timeout=6)
                if ch and ch.get("meta"):
                    m = ch["meta"]
                    quotes[s] = {
                        "price": m.get("regularMarketPrice"),
                        "change_pct": m.get("regularMarketChangePercent"),
                        "volume": m.get("regularMarketVolume"),
                    }
            self._send_json({"status": "ok", "quotes": quotes})
            return

        if path == "/api/config":
            self._send_json(load_config())
            return

        if path == "/api/trades":
            status = qs.get("status", [None])[0]
            self._send_json({"trades": list_trades(status=status)})
            return

        if path == "/api/analytics":
            self._send_json(compute_analytics())
            return

        if path == "/api/sec-check":
            sym = (qs.get("symbol", [""])[0]).strip().upper()
            if not sym:
                self._send_json({"error": "Missing symbol"}, status=400)
                return
            cfg = load_config()
            ua = cfg["scanners"]["smallcap_radar"].get("sec_user_agent", "USStockSpecSystem/1.0")
            self._send_json(check_sec_dilution(sym, user_agent=ua))
            return

        if path == "/api/export/csv":
            out = export_journal_csv()
            self._send_file(out, download_name="trading_journal_export.csv")
            return

        if path == "/api/export/excel":
            out = export_journal_excel()
            self._send_file(out, download_name="trading_journal_export.xlsx")
            return

        if path == "/" or path == "":
            self._send_file(WEB_DIR / "index.html")
            return

        safe_rel = path.lstrip("/")
        target = (WEB_DIR / safe_rel).resolve()
        if str(target).startswith(str(WEB_DIR.resolve())) and target.exists():
            self._send_file(target)
            return
        self._send_json({"error": "Not found"}, status=404)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        body = self._read_body_json()

        if path == "/api/config":
            cfg = load_config()
            if "total_equity_usd" in body:
                cfg["account"]["total_equity_usd"] = float(body["total_equity_usd"])
            if "core_swing_allocation_pct" in body:
                cfg["account"]["core_swing_allocation_pct"] = float(body["core_swing_allocation_pct"])
            if "core_swing_broker" in body:
                cfg["account"]["core_swing_broker"] = str(body["core_swing_broker"])
            if "smallcap_broker" in body:
                cfg["account"]["smallcap_broker"] = str(body["smallcap_broker"])
            if "default_core_risk_pct" in body:
                cfg["risk_rules"]["core_swing"]["default_risk_per_trade_pct_of_bucket"] = float(
                    body["default_core_risk_pct"]
                )
            if "default_smallcap_risk_pct" in body:
                cfg["risk_rules"]["smallcap"]["default_risk_per_trade_pct_of_bucket"] = float(
                    body["default_smallcap_risk_pct"]
                )
            saved = save_config(cfg)
            self._send_json({"status": "ok", "config": saved})
            return

        if path == "/api/scan/etf":
            res = run_deemer_etf_scan(
                force_refresh=bool(body.get("force_refresh", False)),
                demo=bool(body.get("demo", False)),
            )
            generate_buy_opportunities(etf_res=res)
            self._send_json(res)
            return

        if path == "/api/scan/vcp":
            syms = body.get("custom_symbols")
            if isinstance(syms, str):
                syms = [s.strip() for s in syms.split(",") if s.strip()]
            res = run_minervini_vcp_scan(
                expand_finviz=bool(body.get("expand_finviz", True)),
                force_refresh=bool(body.get("force_refresh", False)),
                demo=bool(body.get("demo", False)),
                custom_symbols=syms or None,
            )
            generate_buy_opportunities(vcp_res=res)
            self._send_json(res)
            return

        if path == "/api/scan/smallcap":
            syms = body.get("custom_symbols")
            if isinstance(syms, str):
                syms = [s.strip() for s in syms.split(",") if s.strip()]
            res = run_smallcap_radar(
                custom_symbols=syms or None,
                demo=bool(body.get("demo", False)),
            )
            generate_buy_opportunities(sc_res=res)
            self._send_json(res)
            return

        if path == "/api/scan/all":
            demo = bool(body.get("demo", False))
            force = bool(body.get("force_refresh", False))
            expand_fv = bool(body.get("expand_finviz", True))
            shared = {} if (demo or not expand_fv) else fetch_dynamic_market_screeners()
            r1 = run_deemer_etf_scan(force_refresh=force, demo=demo)
            r2 = run_minervini_vcp_scan(expand_finviz=expand_fv, force_refresh=force, demo=demo, screener_quotes=shared)
            r3 = run_smallcap_radar(demo=demo, screener_quotes=shared)
            sig = generate_buy_opportunities(etf_res=r1, vcp_res=r2, sc_res=r3)
            self._send_json({"status": "ok", "etf": r1, "vcp": r2, "smallcap": r3, "buy_opportunities": sig})
            return

        if path == "/api/risk/calc":
            try:
                res = calculate_position_size(
                    engine_type=str(body.get("engine_type", "VCP_SWING")),
                    entry_price=float(body.get("entry_price", 0)),
                    stop_price=float(body.get("stop_price", 0)),
                    symbol=str(body.get("symbol", "")),
                    risk_pct_override=(
                        float(body["risk_pct_override"])
                        if body.get("risk_pct_override") not in (None, "")
                        else None
                    ),
                    exposure_level=int(body.get("exposure_level", 2)),
                    bucket_override=body.get("bucket_override") or None,
                )
                self._send_json(res)
            except Exception as exc:
                self._send_json({"status": "error", "message": str(exc)}, status=400)
            return

        if path == "/api/trades":
            try:
                created = add_trade(body)
                self._send_json({"status": "ok", "trade": created}, status=201)
            except Exception as exc:
                self._send_json({"status": "error", "message": str(exc)}, status=400)
            return

        self._send_json({"error": "Not found"}, status=404)

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/trades/"):
            try:
                tid = int(path.split("/")[-1])
            except ValueError:
                self._send_json({"error": "Invalid trade id"}, status=400)
                return
            body = self._read_body_json()
            updated = update_trade(tid, body)
            if not updated:
                self._send_json({"error": "Trade not found"}, status=404)
                return
            self._send_json({"status": "ok", "trade": updated})
            return
        self._send_json({"error": "Not found"}, status=404)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/trades/"):
            try:
                tid = int(path.split("/")[-1])
            except ValueError:
                self._send_json({"error": "Invalid trade id"}, status=400)
                return
            ok = delete_trade(tid)
            self._send_json({"status": "ok" if ok else "not_found"})
            return
        self._send_json({"error": "Not found"}, status=404)


def run_server(host: str = "127.0.0.1", port: int = 8765, open_browser: bool = True) -> None:
    server = ThreadingHTTPServer((host, port), TradingHandler)
    url = f"http://{host}:{port}"
    print("=" * 64)
    print(f" 美股三引擎投機指揮中心已啟動: {url}")
    print(" 按 Ctrl+C 停止伺服器")
    print("=" * 64)
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n伺服器已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    run_server()
