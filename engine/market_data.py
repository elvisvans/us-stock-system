import json
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import requests
from bs4 import BeautifulSoup

from .config_manager import CACHE_DIR, ensure_dirs

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/128.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json,text/html,application/xhtml+xml,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

DILUTION_HIGH_FORMS = {"424B5", "424B3", "424B4", "S-1", "S-1/A", "F-1", "F-1/A"}
DILUTION_SHELF_FORMS = {"S-3", "S-3/A", "S-3ASR", "F-3", "F-3/A", "EFFECT"}

ET_TZ = ZoneInfo("America/New_York")
HKT_TZ = ZoneInfo("Asia/Hong_Kong")


def get_us_market_session(now_utc: Optional[datetime] = None) -> Dict[str, Any]:
    """
    Determine live US equity market session (America/New_York, DST-aware)
    and intraday volume pace multiplier for accurate hourly RVOL projection.
    """
    now = now_utc or datetime.now(timezone.utc)
    et = now.astimezone(ET_TZ)
    hkt = now.astimezone(HKT_TZ)
    wd = et.weekday()  # 0=Mon .. 6=Sun
    mins = et.hour * 60 + et.minute

    if wd >= 5:
        session = "CLOSED"
        label_zh = "美股週末休市"
        elapsed = 0
        pace_mult = 1.0
    elif 240 <= mins < 570:  # 04:00 - 09:30 ET
        session = "PRE_MARKET"
        label_zh = "美股盤前交易 (Pre-Market)"
        elapsed = 0
        pace_mult = 1.0
    elif 570 <= mins < 960:  # 09:30 - 16:00 ET (390 min regular session)
        session = "REGULAR"
        label_zh = "美股盤中交易 (LIVE)"
        elapsed = max(1, mins - 570)
        # Mild U-shape adjustment: US opening hour has higher share of daily volume
        frac = elapsed / 390.0
        # Approximate cumulative volume fraction at time t (0..1)
        cum_vol_frac = min(1.0, max(0.08, 0.24 * (frac ** 0.55) + 0.76 * frac))
        pace_mult = round(min(6.5, 1.0 / cum_vol_frac), 2)
    elif 960 <= mins < 1200:  # 16:00 - 20:00 ET
        session = "AFTER_HOURS"
        label_zh = "美股盤後交易 (After-Hours)"
        elapsed = 390
        pace_mult = 1.0
    else:
        # Weekday overnight / 24h session window: 20:00 - 04:00 ET
        session = "OVERNIGHT"
        label_zh = "美股隔夜盤 (Overnight 20:00–04:00 ET)"
        elapsed = 0
        pace_mult = 1.0

    return {
        "session": session,
        "label_zh": label_zh,
        "et_time": et.strftime("%Y-%m-%d %H:%M ET"),
        "hkt_time": hkt.strftime("%Y-%m-%d %H:%M HKT"),
        "is_dst": bool(et.dst() and et.dst().total_seconds() > 0),
        "minutes_elapsed_regular": elapsed,
        "volume_pace_multiplier": pace_mult,
    }


def _cache_file(symbol: str, range_str: str = "1y") -> Path:
    safe = symbol.upper().replace("^", "_IDX_").replace("/", "_")
    return CACHE_DIR / f"ohlcv_{safe}_{range_str}.json"


def _is_fresh(path: Path, ttl_seconds: int) -> bool:
    if not path.exists():
        return False
    age = time.time() - path.stat().st_mtime
    return age < ttl_seconds


def fetch_yahoo_chart(
    symbol: str,
    range_str: str = "1y",
    interval: str = "1d",
    cache_ttl: int = 1800,
    force_refresh: bool = False,
    timeout: int = 12,
) -> Optional[Dict[str, Any]]:
    """Fetch OHLCV + metadata from Yahoo Finance v8 Chart API with local caching."""
    ensure_dirs()
    cpath = _cache_file(symbol, f"{range_str}_{interval}")
    if not force_refresh and _is_fresh(cpath, cache_ttl):
        try:
            with open(cpath, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass

    urls = [
        f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range={range_str}&interval={interval}&includePrePost=true",
        f"https://query2.finance.yahoo.com/v8/finance/chart/{symbol}?range={range_str}&interval={interval}&includePrePost=true",
    ]
    for url in urls:
        try:
            resp = requests.get(url, headers=DEFAULT_HEADERS, timeout=timeout)
            if resp.status_code != 200:
                continue
            payload = resp.json()
            results = payload.get("chart", {}).get("result")
            if not results:
                continue
            res = results[0]
            timestamps = res.get("timestamp") or []
            quote = (res.get("indicators", {}).get("quote") or [{}])[0]
            adj = (res.get("indicators", {}).get("adjclose") or [{}])[0]
            if not timestamps or not quote.get("close"):
                continue

            rows = []
            opens = quote.get("open", [])
            highs = quote.get("high", [])
            lows = quote.get("low", [])
            closes = quote.get("close", [])
            vols = quote.get("volume", [])
            adjcloses = adj.get("adjclose", closes)

            for i, ts in enumerate(timestamps):
                c = closes[i] if i < len(closes) else None
                if c is None or (isinstance(c, float) and math.isnan(c)):
                    continue
                o = opens[i] if i < len(opens) and opens[i] is not None else c
                h = highs[i] if i < len(highs) and highs[i] is not None else max(o, c)
                l = lows[i] if i < len(lows) and lows[i] is not None else min(o, c)
                v = vols[i] if i < len(vols) and vols[i] is not None else 0
                ac = adjcloses[i] if i < len(adjcloses) and adjcloses[i] is not None else c
                dt = datetime.fromtimestamp(ts, tz=ET_TZ).strftime("%Y-%m-%d")
                rows.append(
                    {
                        "date": dt,
                        "open": float(o),
                        "high": float(h),
                        "low": float(l),
                        "close": float(c),
                        "adj_close": float(ac),
                        "volume": int(v),
                    }
                )
            if len(rows) < 10:
                continue

            meta = res.get("meta", {})
            data = {
                "symbol": symbol.upper(),
                "fetched_at": datetime.now(timezone.utc).isoformat(),
                "meta": {
                    "regularMarketPrice": meta.get("regularMarketPrice"),
                    "regularMarketChangePercent": meta.get("regularMarketChangePercent"),
                    "regularMarketDayHigh": meta.get("regularMarketDayHigh"),
                    "regularMarketDayLow": meta.get("regularMarketDayLow"),
                    "regularMarketTime": meta.get("regularMarketTime"),
                    "fulldayPrice": meta.get("fulldayPrice"),
                    "chartPreviousClose": meta.get("chartPreviousClose"),
                    "previousClose": meta.get("previousClose"),
                    "fiftyTwoWeekHigh": meta.get("fiftyTwoWeekHigh"),
                    "fiftyTwoWeekLow": meta.get("fiftyTwoWeekLow"),
                    "regularMarketVolume": meta.get("regularMarketVolume"),
                    "shortName": meta.get("shortName") or meta.get("longName") or symbol.upper(),
                    "exchangeName": meta.get("exchangeName"),
                },
                "rows": rows,
            }
            with open(cpath, "w", encoding="utf-8") as f:
                json.dump(data, f)
            return data
        except Exception:
            continue
    return None


def chart_to_df(chart_data: Dict[str, Any]) -> pd.DataFrame:
    df = pd.DataFrame(chart_data["rows"])
    df["date"] = pd.to_datetime(df["date"])
    df = df.drop_duplicates(subset=["date"], keep="last").sort_values("date").reset_index(drop=True)
    return df


def fetch_batch_ohlcv(
    symbols: List[str],
    range_str: str = "1y",
    cache_ttl: int = 1800,
    force_refresh: bool = False,
    max_workers: int = 14,
) -> Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]]:
    """Fetch multiple symbols concurrently with graceful error handling."""
    out: Dict[str, Tuple[pd.DataFrame, Dict[str, Any]]] = {}
    unique_syms = list(dict.fromkeys([s.strip().upper() for s in symbols if s.strip()]))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        fut_map = {
            pool.submit(
                fetch_yahoo_chart, sym, range_str, "1d", cache_ttl, force_refresh
            ): sym
            for sym in unique_syms
        }
        for fut in as_completed(fut_map):
            sym = fut_map[fut]
            try:
                res = fut.result()
                if res and res.get("rows"):
                    out[sym] = (chart_to_df(res), res.get("meta", {}))
            except Exception:
                continue
    return out


def fetch_yahoo_screener(scr_id: str, count: int = 50, timeout: int = 12) -> List[Dict[str, Any]]:
    """Fetch live structured quotes from Yahoo Finance predefined screeners with retry backoff."""
    urls = [
        f"https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds={scr_id}&count={count}",
        f"https://query2.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds={scr_id}&count={count}",
    ]
    for attempt in range(2):
        for url in urls:
            try:
                resp = requests.get(url, headers=DEFAULT_HEADERS, timeout=timeout)
                if resp.status_code != 200:
                    continue
                quotes = (
                    resp.json()
                    .get("finance", {})
                    .get("result", [{}])[0]
                    .get("quotes", [])
                )
                if quotes:
                    return quotes
            except Exception:
                continue
        if attempt == 0:
            time.sleep(0.4)
    return []


def fetch_yahoo_day_gainers(count: int = 40, timeout: int = 12) -> List[Dict[str, Any]]:
    """Backward-compatible helper for Yahoo Finance day gainers."""
    return fetch_yahoo_screener("day_gainers", count=count, timeout=timeout)


def fetch_dynamic_market_screeners() -> Dict[str, Dict[str, Any]]:
    """
    Sweep 5 live Yahoo Finance screeners concurrently to discover breaking-out US stocks
    across the entire market (reliable on cloud IPs where Finviz HTML scraping fails).
    Returns a dict keyed by ticker symbol with rich quote & earnings metadata.
    """
    scr_ids = [
        ("growth_technology_stocks", 45),
        ("aggressive_small_caps", 45),
        ("small_cap_gainers", 45),
        ("day_gainers", 45),
        ("most_actives", 35),
    ]
    merged: Dict[str, Dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        futs = [(sid, pool.submit(fetch_yahoo_screener, sid, cnt)) for sid, cnt in scr_ids]
        # Iterate in deterministic scr_ids order (not as_completed) so duplicate ticker metadata never drifts
        for sid, fut in futs:
            try:
                quotes = fut.result() or []
            except Exception:
                continue
            for q in quotes:
                sym = str(q.get("symbol") or "").strip().upper()
                # Skip OTC/foreign dotted tickers, warrants, funds without clean symbols
                if not sym or "." in sym or "-" in sym or "=" in sym or "^" in sym or len(sym) > 5:
                    continue
                if sym not in merged:
                    q_copy = dict(q)
                    q_copy["_sources"] = [sid]
                    merged[sym] = q_copy
                else:
                    if sid not in merged[sym]["_sources"]:
                        merged[sym]["_sources"].append(sid)
    return merged


def days_until_earnings(quote_meta: Optional[Dict[str, Any]]) -> Optional[int]:
    """Calculate calendar days until next reported earnings timestamp if in the future."""
    if not quote_meta:
        return None
    ts = quote_meta.get("earningsTimestampStart") or quote_meta.get("earningsTimestamp")
    if not ts:
        return None
    try:
        edate = datetime.fromtimestamp(float(ts), tz=timezone.utc).date()
        today = datetime.now(timezone.utc).date()
        delta = (edate - today).days
        if -1 <= delta <= 120:
            return delta
    except Exception:
        pass
    return None


def fetch_finviz_table(url: str, timeout: int = 12) -> List[Dict[str, str]]:
    """Parse Finviz overview screener HTML table (optional bonus source when not blocked)."""
    try:
        resp = requests.get(url, headers=DEFAULT_HEADERS, timeout=timeout)
        if resp.status_code != 200:
            return []
        soup = BeautifulSoup(resp.text, "lxml")
        table = soup.find("table", class_="screener_table")
        if not table:
            for t in soup.find_all("table"):
                headers = [th.get_text(strip=True) for th in t.find_all("th")]
                if "Ticker" in headers and "Price" in headers:
                    table = t
                    break
        if not table:
            return []
        headers = [th.get_text(strip=True) for th in table.find_all("th")]
        rows_out: List[Dict[str, str]] = []
        for tr in table.find_all("tr")[1:]:
            tds = [td.get_text(strip=True) for td in tr.find_all("td")]
            if len(tds) == len(headers) and tds:
                rows_out.append(dict(zip(headers, tds)))
        return rows_out
    except Exception:
        return []


def fetch_finviz_vcp_tickers(max_pages: int = 2) -> List[Dict[str, str]]:
    """Dynamically fetch Stage-2 momentum stocks from Finviz if accessible."""
    base = (
        "https://finviz.com/screener.ashx?v=111"
        "&f=sh_avgvol_o300,sh_price_o10,ta_highlow52w_b0to25h,ta_sma200_pa,ta_sma50_pa"
        "&o=-perf13w"
    )
    all_rows: List[Dict[str, str]] = []
    seen = set()
    for p in range(max_pages):
        r_idx = p * 20 + 1
        url = base if p == 0 else f"{base}&r={r_idx}"
        rows = fetch_finviz_table(url)
        if not rows:
            break
        added = 0
        for row in rows:
            tk = row.get("Ticker", "").strip().upper()
            if tk and tk not in seen:
                seen.add(tk)
                all_rows.append(row)
                added += 1
        if added == 0:
            break
        time.sleep(0.25)
    return all_rows


def fetch_finviz_smallcap_movers(
    max_price: float = 25.0, min_change: float = 5.0
) -> List[Dict[str, str]]:
    """Fetch small-cap / low-float high-RVOL gainers from Finviz if accessible."""
    price_filter = "sh_price_u20" if max_price <= 20 else "sh_price_u30"
    chg_filter = "ta_change_u10" if min_change >= 10 else "ta_change_u5"
    url = (
        f"https://finviz.com/screener.ashx?v=111"
        f"&f=cap_smallunder,sh_float_u50,{price_filter},sh_relvol_o2,{chg_filter}"
        f"&o=-change"
    )
    rows = fetch_finviz_table(url)
    if not rows:
        url2 = (
            f"https://finviz.com/screener.ashx?v=111"
            f"&f=cap_smallunder,{price_filter},sh_relvol_o2,{chg_filter}&o=-change"
        )
        rows = fetch_finviz_table(url2)
    return rows


def fetch_ticker_news(
    symbol: str,
    count: int = 4,
    timeout: int = 8,
    max_age_hours: int = 24,
    now_utc: Optional[datetime] = None,
) -> List[Dict[str, str]]:
    """Fetch latest news headlines for catalyst verification, keeping only recent items."""
    url = f"https://query1.finance.yahoo.com/v1/finance/search?q={symbol}&newsCount={max(count * 3, 8)}&quotesCount=0"
    now = now_utc or datetime.now(timezone.utc)
    try:
        resp = requests.get(url, headers=DEFAULT_HEADERS, timeout=timeout)
        if resp.status_code != 200:
            return []
        news = resp.json().get("news", [])
        out = []
        for item in news:
            ts = item.get("providerPublishTime")
            published_dt = None
            if ts:
                try:
                    published_dt = datetime.fromtimestamp(float(ts), tz=timezone.utc)
                except Exception:
                    published_dt = None
            if published_dt is None:
                continue
            age_hours = (now - published_dt).total_seconds() / 3600.0
            if age_hours < 0 or age_hours > float(max_age_hours):
                continue
            pub = published_dt.astimezone(HKT_TZ).strftime("%m/%d %H:%M HKT")
            out.append(
                {
                    "title": item.get("title", ""),
                    "publisher": item.get("publisher", ""),
                    "published": pub,
                    "published_iso": published_dt.isoformat(),
                    "link": item.get("link", ""),
                }
            )
            if len(out) >= count:
                break
        return out
    except Exception:
        return []


def _load_sec_ticker_map(user_agent: str) -> Dict[str, int]:
    """Download and cache SEC official ticker -> CIK map."""
    ensure_dirs()
    cpath = CACHE_DIR / "sec_company_tickers.json"
    if _is_fresh(cpath, 7 * 86400):
        try:
            with open(cpath, "r", encoding="utf-8") as f:
                raw = json.load(f)
            return {v["ticker"].upper(): int(v["cik_str"]) for v in raw.values()}
        except Exception:
            pass
    try:
        resp = requests.get(
            "https://www.sec.gov/files/company_tickers.json",
            headers={"User-Agent": user_agent, "Accept-Encoding": "gzip, deflate"},
            timeout=15,
        )
        if resp.status_code == 200:
            raw = resp.json()
            with open(cpath, "w", encoding="utf-8") as f:
                json.dump(raw, f)
            return {v["ticker"].upper(): int(v["cik_str"]) for v in raw.values()}
    except Exception:
        pass
    return {}


def check_sec_dilution(
    symbol: str,
    user_agent: str = "USStockSpecSystem/1.0 (personal-research@example.com)",
    lookback_days: int = 365,
) -> Dict[str, Any]:
    """
    Check SEC EDGAR filings for active shelf registrations (S-3/F-3) or offerings (424B5/S-1).
    Applies Financial Shenanigans anti-dilution defense for small-cap speculation.
    """
    sym = symbol.strip().upper()
    result: Dict[str, Any] = {
        "symbol": sym,
        "risk_level": "UNKNOWN",
        "label_zh": "無法查詢 (離線或非美股申報實體)",
        "recent_offering_90d": False,
        "active_shelf_365d": False,
        "filings": [],
        "edgar_url": f"https://www.sec.gov/edgar/browse/?CIK={sym}",
    }
    ticker_map = _load_sec_ticker_map(user_agent)
    cik = ticker_map.get(sym)
    if not cik:
        return result

    cik_str = f"{cik:010d}"
    result["cik"] = cik_str
    result["edgar_url"] = f"https://www.sec.gov/edgar/browse/?CIK={cik_str}"

    try:
        url = f"https://data.sec.gov/submissions/CIK{cik_str}.json"
        resp = None
        for attempt in range(2):
            r_try = requests.get(url, headers={"User-Agent": user_agent}, timeout=12)
            if r_try.status_code == 200:
                resp = r_try
                break
            if attempt == 0 and r_try.status_code in (429, 500, 502, 503, 504):
                time.sleep(0.5)
        if resp is None:
            return result
        sub = resp.json()
        recent = sub.get("filings", {}).get("recent", {})
        forms = recent.get("form", [])
        dates = recent.get("filingDate", [])
        acc_nums = recent.get("accessionNumber", [])
        descs = recent.get("primaryDocDescription", [])

        now = datetime.now(timezone.utc).date()
        cutoff_365 = now - timedelta(days=lookback_days)
        cutoff_90 = now - timedelta(days=90)

        hits = []
        recent_offering_90d = False
        active_shelf_365d = False

        for form, fdate_str, acc, desc in zip(forms, dates, acc_nums, descs):
            try:
                fdate = datetime.strptime(fdate_str, "%Y-%m-%d").date()
            except Exception:
                continue
            if fdate < cutoff_365:
                break
            f_upper = form.upper()
            is_high = f_upper in DILUTION_HIGH_FORMS
            is_shelf = f_upper in DILUTION_SHELF_FORMS
            if is_high or is_shelf:
                if is_high and fdate >= cutoff_90:
                    recent_offering_90d = True
                if is_shelf or is_high:
                    active_shelf_365d = True
                acc_clean = acc.replace("-", "")
                hits.append(
                    {
                        "form": f_upper,
                        "date": fdate_str,
                        "days_ago": (now - fdate).days,
                        "description": desc or f_upper,
                        "severity": "HIGH" if is_high else "SHELF",
                        "url": f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc_clean}/",
                    }
                )

        result["filings"] = hits[:8]
        result["recent_offering_90d"] = recent_offering_90d
        result["active_shelf_365d"] = active_shelf_365d
        if recent_offering_90d:
            result["risk_level"] = "HIGH"
            result["label_zh"] = "高稀釋警報 (90天內有 424B5/S-1 增發或 ATM 申報 — 嚴禁留隔夜!)"
        elif active_shelf_365d:
            result["risk_level"] = "MEDIUM"
            result["label_zh"] = "貨架註冊警戒 (1年內有 S-3/F-3/EFFECT — 拉高慎防盤中砸盤增發)"
        else:
            result["risk_level"] = "LOW"
            result["label_zh"] = "近期無明顯稀釋申報 (過去1年無 S-3/424B5/S-1)"
    except Exception:
        pass
    return result


# ---------------------------------------------------------------------------
# Deterministic Synthetic Market Generator (ONLY for --demo / offline testing)
# ---------------------------------------------------------------------------
def generate_demo_ohlcv(
    symbol: str,
    profile: str = "uptrend",
    days: int = 260,
    seed: Optional[int] = None,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """Generate realistic synthetic daily OHLCV for offline testing & UI verification."""
    rng = np.random.default_rng(seed if seed is not None else abs(hash(symbol)) % (2**31))
    dates = pd.bdate_range(end=datetime.now().date(), periods=days)
    base_price = float(rng.uniform(25, 220))
    prices = [base_price]

    for i in range(1, days):
        if profile == "vcp_textbook":
            if i < 185:
                drift, sigma = 0.0028, 0.018
            elif i < 215:
                drift = -0.004 if i < 200 else 0.0042
                sigma = 0.015
            elif i < 238:
                drift = -0.002 if i < 226 else 0.0022
                sigma = 0.009
            elif i < 256:
                drift = 0.0005
                sigma = 0.0045
            else:
                drift = 0.005
                sigma = 0.006
        elif profile == "vcp_breakout":
            if i < 190:
                drift, sigma = 0.0026, 0.017
            elif i < 225:
                drift = -0.003 if i < 208 else 0.0032
                sigma = 0.013
            elif i < 257:
                drift = 0.0004
                sigma = 0.005
            else:
                drift = 0.014
                sigma = 0.006
        elif profile == "leader_etf":
            drift, sigma = 0.0014, 0.010
        elif profile == "benchmark_spy":
            drift, sigma = 0.0008, 0.0085
        elif profile == "downtrend":
            drift, sigma = -0.0009, 0.014
        else:
            drift, sigma = 0.0009, 0.015

        ret = float(rng.normal(drift, sigma))
        prices.append(max(2.0, prices[-1] * (1.0 + ret)))

    base_vol = int(rng.uniform(800_000, 6_000_000))
    rows = []
    for i, dt in enumerate(dates):
        c = prices[i]
        intraday_rng = abs(float(rng.normal(0.012, 0.005)))
        if profile == "vcp_textbook" and i >= 238:
            intraday_rng *= 0.36
            vol = int(base_vol * rng.uniform(0.35, 0.58))
        elif profile == "vcp_breakout" and 238 <= i < 258:
            intraday_rng *= 0.38
            vol = int(base_vol * rng.uniform(0.38, 0.62))
        elif profile == "vcp_breakout" and i >= 258:
            intraday_rng *= 1.3
            vol = int(base_vol * rng.uniform(1.8, 2.6))
        else:
            vol = int(base_vol * rng.uniform(0.75, 1.35))
        o = c * (1.0 + float(rng.normal(0, intraday_rng * 0.3)))
        h = max(o, c) * (1.0 + intraday_rng * 0.5)
        l = min(o, c) * (1.0 - intraday_rng * 0.5)
        rows.append(
            {
                "date": dt.strftime("%Y-%m-%d"),
                "open": round(o, 2),
                "high": round(h, 2),
                "low": round(l, 2),
                "close": round(c, 2),
                "adj_close": round(c, 2),
                "volume": max(50_000, vol),
            }
        )
    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"])
    meta = {
        "regularMarketPrice": float(df["close"].iloc[-1]),
        "previousClose": float(df["close"].iloc[-2]),
        "fiftyTwoWeekHigh": float(df["high"].max()),
        "fiftyTwoWeekLow": float(df["low"].min()),
        "regularMarketVolume": int(df["volume"].iloc[-1]),
        "shortName": f"{symbol} (Demo)",
    }
    return df, meta
