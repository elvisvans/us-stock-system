import csv
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import xlsxwriter

from .config_manager import DATA_DIR, RESULTS_DIR, ensure_dirs
from .risk_engine import ENGINE_BUCKET_MAP

DB_PATH = DATA_DIR / "journal.db"


def _connect() -> sqlite3.Connection:
    ensure_dirs()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS trades (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT NOT NULL,
            engine_type TEXT NOT NULL,
            bucket TEXT NOT NULL,
            broker TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'OPEN',
            setup_grade TEXT DEFAULT 'A',
            entry_date TEXT NOT NULL,
            exit_date TEXT,
            entry_price REAL NOT NULL,
            initial_stop REAL NOT NULL,
            current_stop REAL NOT NULL,
            exit_price REAL,
            shares REAL NOT NULL,
            initial_risk_usd REAL NOT NULL,
            realized_pnl REAL DEFAULT 0.0,
            return_pct REAL DEFAULT 0.0,
            r_multiple REAL DEFAULT 0.0,
            discipline_ok INTEGER DEFAULT 1,
            rule_violation TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            created_at TEXT NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def list_trades(status: Optional[str] = None) -> List[Dict[str, Any]]:
    with _connect() as conn:
        if status:
            rows = conn.execute(
                "SELECT * FROM trades WHERE status = ? ORDER BY id DESC", (status.upper(),)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM trades ORDER BY id DESC").fetchall()
    return [dict(r) for r in rows]


def add_trade(payload: Dict[str, Any]) -> Dict[str, Any]:
    sym = str(payload["symbol"]).strip().upper()
    eng = str(payload.get("engine_type", "VCP_SWING")).upper()
    bucket = payload.get("bucket") or ENGINE_BUCKET_MAP.get(eng, "core_swing")
    broker = payload.get("broker") or ("FUTU" if bucket == "smallcap" else "IBKR")
    entry_price = float(payload["entry_price"])
    initial_stop = float(payload["initial_stop"])
    current_stop = float(payload.get("current_stop", initial_stop))
    shares = float(payload["shares"])
    initial_risk_usd = round(max(0.01, abs(entry_price - initial_stop) * shares), 2)
    entry_date = str(payload.get("entry_date") or datetime.now(timezone.utc).strftime("%Y-%m-%d"))
    setup_grade = str(payload.get("setup_grade") or "A")
    discipline_ok = 1 if payload.get("discipline_ok", True) else 0
    rule_violation = str(payload.get("rule_violation") or "")
    notes = str(payload.get("notes") or "")
    created_at = datetime.now(timezone.utc).isoformat()

    status = str(payload.get("status", "OPEN")).upper()
    exit_price = payload.get("exit_price")
    exit_date = payload.get("exit_date")
    realized_pnl = 0.0
    return_pct = 0.0
    r_multiple = 0.0

    if status == "CLOSED" and exit_price is not None:
        ep = float(exit_price)
        realized_pnl = round((ep - entry_price) * shares, 2)
        return_pct = round(((ep / entry_price) - 1.0) * 100.0, 2) if entry_price > 0 else 0.0
        r_multiple = round(realized_pnl / initial_risk_usd, 2) if initial_risk_usd > 0 else 0.0
        exit_date = str(exit_date or entry_date)
    else:
        status = "OPEN"
        exit_price = None
        exit_date = None

    with _connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO trades (
                symbol, engine_type, bucket, broker, status, setup_grade,
                entry_date, exit_date, entry_price, initial_stop, current_stop,
                exit_price, shares, initial_risk_usd, realized_pnl, return_pct,
                r_multiple, discipline_ok, rule_violation, notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sym, eng, bucket, broker, status, setup_grade,
                entry_date, exit_date, entry_price, initial_stop, current_stop,
                exit_price, shares, initial_risk_usd, realized_pnl, return_pct,
                r_multiple, discipline_ok, rule_violation, notes, created_at,
            ),
        )
        tid = cur.lastrowid
        row = conn.execute("SELECT * FROM trades WHERE id = ?", (tid,)).fetchone()
    return dict(row)


def update_trade(trade_id: int, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM trades WHERE id = ?", (trade_id,)).fetchone()
        if not row:
            return None
        cur_data = dict(row)

        if "current_stop" in updates and updates["current_stop"] is not None:
            cur_data["current_stop"] = float(updates["current_stop"])
        if "notes" in updates and updates["notes"] is not None:
            cur_data["notes"] = str(updates["notes"])
        if "setup_grade" in updates and updates["setup_grade"] is not None:
            cur_data["setup_grade"] = str(updates["setup_grade"])
        if "discipline_ok" in updates:
            cur_data["discipline_ok"] = 1 if updates["discipline_ok"] else 0
        if "rule_violation" in updates:
            cur_data["rule_violation"] = str(updates["rule_violation"] or "")

        if updates.get("action") == "move_to_breakeven":
            cur_data["current_stop"] = cur_data["entry_price"]

        if updates.get("status") == "CLOSED" or ("exit_price" in updates and updates["exit_price"] is not None):
            ep = float(updates["exit_price"])
            entry_p = float(cur_data["entry_price"])
            shares = float(cur_data["shares"])
            init_r = float(cur_data["initial_risk_usd"])
            pnl = round((ep - entry_p) * shares, 2)
            ret = round(((ep / entry_p) - 1.0) * 100.0, 2) if entry_p > 0 else 0.0
            rmult = round(pnl / init_r, 2) if init_r > 0 else 0.0
            cur_data["status"] = "CLOSED"
            cur_data["exit_price"] = ep
            cur_data["exit_date"] = str(
                updates.get("exit_date") or datetime.now(timezone.utc).strftime("%Y-%m-%d")
            )
            cur_data["realized_pnl"] = pnl
            cur_data["return_pct"] = ret
            cur_data["r_multiple"] = rmult

        conn.execute(
            """
            UPDATE trades
            SET status=?, setup_grade=?, exit_date=?, current_stop=?, exit_price=?,
                realized_pnl=?, return_pct=?, r_multiple=?, discipline_ok=?,
                rule_violation=?, notes=?
            WHERE id=?
            """,
            (
                cur_data["status"],
                cur_data["setup_grade"],
                cur_data["exit_date"],
                cur_data["current_stop"],
                cur_data["exit_price"],
                cur_data["realized_pnl"],
                cur_data["return_pct"],
                cur_data["r_multiple"],
                cur_data["discipline_ok"],
                cur_data["rule_violation"],
                cur_data["notes"],
                trade_id,
            ),
        )
        updated = conn.execute("SELECT * FROM trades WHERE id = ?", (trade_id,)).fetchone()
    return dict(updated)


def delete_trade(trade_id: int) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM trades WHERE id = ?", (trade_id,))
        return cur.rowcount > 0


def _stats_for_group(closed: List[Dict[str, Any]]) -> Dict[str, Any]:
    n = len(closed)
    if n == 0:
        return {
            "count": 0,
            "win_rate_pct": 0.0,
            "avg_win_r": 0.0,
            "avg_loss_r": 0.0,
            "expectancy_r": 0.0,
            "profit_factor": 0.0,
            "total_r": 0.0,
            "total_pnl_usd": 0.0,
            "discipline_rate_pct": 100.0,
            "violation_pnl_usd": 0.0,
        }
    wins = [t for t in closed if float(t["realized_pnl"]) > 0]
    losses = [t for t in closed if float(t["realized_pnl"]) <= 0]
    win_rate = len(wins) / n
    loss_rate = 1.0 - win_rate

    avg_win_r = sum(float(t["r_multiple"]) for t in wins) / len(wins) if wins else 0.0
    avg_loss_r = abs(sum(float(t["r_multiple"]) for t in losses) / len(losses)) if losses else 0.0
    # Brent Penfold Expectancy formula: E = (Win% * AvgWinR) - (Loss% * AvgLossR)
    expectancy_r = (win_rate * avg_win_r) - (loss_rate * avg_loss_r)

    gross_profit = sum(float(t["realized_pnl"]) for t in wins)
    gross_loss = abs(sum(float(t["realized_pnl"]) for t in losses))
    pf = (gross_profit / gross_loss) if gross_loss > 0 else (99.0 if gross_profit > 0 else 0.0)

    total_r = sum(float(t["r_multiple"]) for t in closed)
    total_pnl = sum(float(t["realized_pnl"]) for t in closed)
    disc_ok = sum(1 for t in closed if int(t.get("discipline_ok", 1)) == 1)
    viol_pnl = sum(float(t["realized_pnl"]) for t in closed if int(t.get("discipline_ok", 1)) == 0)

    return {
        "count": n,
        "win_rate_pct": round(win_rate * 100.0, 1),
        "avg_win_r": round(avg_win_r, 2),
        "avg_loss_r": round(avg_loss_r, 2),
        "expectancy_r": round(expectancy_r, 3),
        "profit_factor": round(min(99.0, pf), 2),
        "total_r": round(total_r, 2),
        "total_pnl_usd": round(total_pnl, 2),
        "discipline_rate_pct": round((disc_ok / n) * 100.0, 1),
        "violation_pnl_usd": round(viol_pnl, 2),
    }


def compute_analytics(trades: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    """Compute overall & per-engine Penfold Expectancy + Cumulative R equity curve."""
    all_trades = trades if trades is not None else list_trades()
    closed = [t for t in all_trades if t["status"] == "CLOSED"]
    closed_chrono = sorted(closed, key=lambda x: (str(x.get("exit_date") or ""), int(x["id"])))

    by_engine: Dict[str, Dict[str, Any]] = {}
    for eng in ["VCP_SWING", "ETF_DEEMER", "EP_GAP", "SMALLCAP_INTRA"]:
        grp = [t for t in closed if t["engine_type"] == eng]
        by_engine[eng] = _stats_for_group(grp)

    curve = []
    cum_r = 0.0
    cum_pnl = 0.0
    for idx, t in enumerate(closed_chrono, 1):
        cum_r += float(t["r_multiple"])
        cum_pnl += float(t["realized_pnl"])
        curve.append(
            {
                "seq": idx,
                "date": t.get("exit_date") or t.get("entry_date"),
                "symbol": t["symbol"],
                "engine_type": t["engine_type"],
                "r_multiple": round(float(t["r_multiple"]), 2),
                "cum_r": round(cum_r, 2),
                "cum_pnl": round(cum_pnl, 2),
            }
        )

    return {
        "overall": _stats_for_group(closed),
        "by_engine": by_engine,
        "open_count": sum(1 for t in all_trades if t["status"] == "OPEN"),
        "closed_count": len(closed),
        "equity_curve": curve,
    }


def export_journal_csv() -> Path:
    ensure_dirs()
    trades = list_trades()
    out_path = RESULTS_DIR / "trading_journal_export.csv"
    fields = [
        "id", "symbol", "engine_type", "bucket", "broker", "status", "setup_grade",
        "entry_date", "exit_date", "entry_price", "initial_stop", "current_stop",
        "exit_price", "shares", "initial_risk_usd", "realized_pnl", "return_pct",
        "r_multiple", "discipline_ok", "rule_violation", "notes",
    ]
    with open(out_path, "w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for t in trades:
            writer.writerow({k: t.get(k, "") for k in fields})
    return out_path


def export_journal_excel() -> Path:
    """Export formatted Excel workbook with Trade Log + Penfold Expectancy summary."""
    ensure_dirs()
    trades = list_trades()
    analytics = compute_analytics(trades)
    out_path = RESULTS_DIR / "trading_journal_export.xlsx"

    wb = xlsxwriter.Workbook(str(out_path))
    hdr_fmt = wb.add_format({"bold": True, "bg_color": "#1E293B", "font_color": "#FFFFFF", "border": 1})
    money_fmt = wb.add_format({"num_format": "$#,##0.00", "border": 1})
    pct_fmt = wb.add_format({"num_format": "0.00", "border": 1})
    cell_fmt = wb.add_format({"border": 1})

    # Sheet 1: Trade Journal
    ws1 = wb.add_worksheet("Trade_Journal")
    headers = [
        "ID", "代號", "策略引擎", "帳戶桶", "券商", "狀態", "評級",
        "進場日", "出場日", "進場價", "初始止損", "目前止損", "出場價",
        "股數", "初始風險($)", "已實現盈虧($)", "報酬(%)", "R倍數", "守紀律", "違紀說明", "筆記",
    ]
    for c, h in enumerate(headers):
        ws1.write(0, c, h, hdr_fmt)
    for r, t in enumerate(trades, 1):
        ws1.write(r, 0, t["id"], cell_fmt)
        ws1.write(r, 1, t["symbol"], cell_fmt)
        ws1.write(r, 2, t["engine_type"], cell_fmt)
        ws1.write(r, 3, t["bucket"], cell_fmt)
        ws1.write(r, 4, t["broker"], cell_fmt)
        ws1.write(r, 5, t["status"], cell_fmt)
        ws1.write(r, 6, t["setup_grade"], cell_fmt)
        ws1.write(r, 7, t["entry_date"], cell_fmt)
        ws1.write(r, 8, t["exit_date"] or "", cell_fmt)
        ws1.write(r, 9, t["entry_price"], money_fmt)
        ws1.write(r, 10, t["initial_stop"], money_fmt)
        ws1.write(r, 11, t["current_stop"], money_fmt)
        ws1.write(r, 12, t["exit_price"] if t["exit_price"] is not None else "", money_fmt if t["exit_price"] is not None else cell_fmt)
        ws1.write(r, 13, t["shares"], cell_fmt)
        ws1.write(r, 14, t["initial_risk_usd"], money_fmt)
        ws1.write(r, 15, t["realized_pnl"], money_fmt)
        ws1.write(r, 16, t["return_pct"], pct_fmt)
        ws1.write(r, 17, t["r_multiple"], pct_fmt)
        ws1.write(r, 18, "YES" if t["discipline_ok"] else "NO", cell_fmt)
        ws1.write(r, 19, t["rule_violation"], cell_fmt)
        ws1.write(r, 20, t["notes"], cell_fmt)
    ws1.set_column(0, 20, 14)

    # Sheet 2: Engine Expectancy Summary
    ws2 = wb.add_worksheet("Penfold_Expectancy")
    sum_headers = ["引擎", "已平倉筆數", "勝率(%)", "平均獲利(R)", "平均虧損(R)", "Penfold期望值(R)", "獲利因子(PF)", "累積R", "累積盈虧($)", "紀律率(%)"]
    for c, h in enumerate(sum_headers):
        ws2.write(0, c, h, hdr_fmt)
    rows_sum = [("OVERALL (總計)", analytics["overall"])] + list(analytics["by_engine"].items())
    for r, (name, st) in enumerate(rows_sum, 1):
        ws2.write(r, 0, name, cell_fmt)
        ws2.write(r, 1, st["count"], cell_fmt)
        ws2.write(r, 2, st["win_rate_pct"], pct_fmt)
        ws2.write(r, 3, st["avg_win_r"], pct_fmt)
        ws2.write(r, 4, st["avg_loss_r"], pct_fmt)
        ws2.write(r, 5, st["expectancy_r"], pct_fmt)
        ws2.write(r, 6, st["profit_factor"], pct_fmt)
        ws2.write(r, 7, st["total_r"], pct_fmt)
        ws2.write(r, 8, st["total_pnl_usd"], money_fmt)
        ws2.write(r, 9, st["discipline_rate_pct"], pct_fmt)
    ws2.set_column(0, 9, 16)

    wb.close()
    return out_path
