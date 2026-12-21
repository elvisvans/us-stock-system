"""Fresh catalyst and session-move scans that run before candidate lock-in.

These scans discover tickers from recent news and from dedicated pre-market /
after-hours mover lists. Overnight and X/Twitter scans record an honest
unavailable status when public sources do not provide usable quotes or posts.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo

import requests

from .futu_overnight import fetch_futu_us_overnight_rank
from .market_data import DEFAULT_HEADERS, _load_sec_ticker_map, get_us_market_session

HKT_TZ = ZoneInfo("Asia/Hong_Kong")
ET_TZ = ZoneInfo("America/New_York")
NEWS_MAX_AGE_HOURS = 24

TICKER_STOPWORDS = {
    "A", "I", "AM", "PM", "CEO", "CFO", "COO", "CTO", "FDA", "SEC", "ETF", "ETFS",
    "USA", "USD", "US", "UK", "EU", "AI", "EPS", "GDP", "CPI", "IPO", "ATH", "CEO",
    "NYSE", "NASDAQ", "AMEX", "OTC", "CEO", "INC", "LTD", "PLC", "LLC", "CORP",
    "THE", "FOR", "AND", "NEW", "NOW", "TOP", "BIG", "ALL", "CEO", "IRS", "FED",
    "FOMC", "IMF", "WHO", "CEO", "YOY", "QOQ", "EPS", "CEO", "PDF", "HTML",
    "CEO", "LIVE", "NEWS", "STOCK", "STOCKS", "SHARE", "SHARES", "PRE", "POST",
}

EXCHANGE_TICKER_RE = re.compile(
    r"\((?:NASDAQ|NYSE(?:\s+AMERICAN)?|AMEX|NYSEARCA|NYSE\s+MKT)\s*:\s*([A-Z]{1,5})\)",
    re.I,
)
DOLLAR_TICKER_RE = re.compile(r"\$([A-Z]{1,5})\b")
PAREN_TICKER_RE = re.compile(r"\(([A-Z]{1,5})\)")
LEADING_TICKER_RE = re.compile(r"^([A-Z]{1,5})\s+(?:Stock|Shares|stock|shares)\b")

GOOGLE_NEWS_QUERIES = [
    "premarket gainers when:1d",
    "shares jump when:1d",
    "FDA approval stock when:1d",
    "earnings beat stock when:1d",
    "stock rises premarket when:1d",
]

YAHOO_NEWS_QUERIES = [
    "stock market",
    "earnings",
    "FDA approval",
]


def _now_utc(now: Optional[datetime] = None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def format_hkt(ts: Optional[datetime]) -> str:
    if ts is None:
        return ""
    return ts.astimezone(HKT_TZ).strftime("%m/%d %H:%M HKT")


def parse_any_time(value: Any) -> Optional[datetime]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value), tz=timezone.utc)
        except Exception:
            return None
    text = str(value).strip()
    if not text:
        return None
    try:
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        pass
    try:
        dt = parsedate_to_datetime(text)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def is_recent(ts: Optional[datetime], now: Optional[datetime] = None, hours: int = NEWS_MAX_AGE_HOURS) -> bool:
    if ts is None:
        return False
    now_utc = _now_utc(now)
    age = now_utc - ts.astimezone(timezone.utc)
    return timedelta(0) <= age <= timedelta(hours=hours)


def filter_recent_news(
    items: Sequence[Dict[str, Any]],
    now: Optional[datetime] = None,
    hours: int = NEWS_MAX_AGE_HOURS,
) -> List[Dict[str, Any]]:
    kept: List[Dict[str, Any]] = []
    for item in items:
        ts = parse_any_time(item.get("published_ts") or item.get("published_iso") or item.get("published"))
        if not is_recent(ts, now=now, hours=hours):
            continue
        row = dict(item)
        row["published_iso"] = ts.astimezone(timezone.utc).isoformat() if ts else ""
        row["published"] = format_hkt(ts)
        kept.append(row)
    kept.sort(key=lambda x: x.get("published_iso") or "", reverse=True)
    return kept


def load_known_tickers(user_agent: str = "USStockSpecSystem/1.0 (personal-research@example.com)") -> Set[str]:
    try:
        mapping = _load_sec_ticker_map(user_agent)
        return {str(k).upper() for k in mapping.keys()}
    except Exception:
        return set()


def extract_tickers_from_text(text: str, known_tickers: Optional[Set[str]] = None) -> List[str]:
    if not text:
        return []
    found: List[str] = []
    seen: Set[str] = set()
    candidates: List[str] = []
    candidates.extend(EXCHANGE_TICKER_RE.findall(text))
    candidates.extend(DOLLAR_TICKER_RE.findall(text))
    candidates.extend(PAREN_TICKER_RE.findall(text))
    lead = LEADING_TICKER_RE.search(text.strip())
    if lead:
        candidates.append(lead.group(1))
    known = known_tickers or set()
    for raw in candidates:
        sym = str(raw).upper().strip()
        if not sym or sym in seen or sym in TICKER_STOPWORDS:
            continue
        if "." in sym or "-" in sym or len(sym) > 5:
            continue
        if known and sym not in known:
            continue
        seen.add(sym)
        found.append(sym)
    return found


def _http_get(url: str, timeout: int = 12, headers: Optional[Dict[str, str]] = None) -> Optional[requests.Response]:
    try:
        resp = requests.get(url, headers=headers or DEFAULT_HEADERS, timeout=timeout)
        return resp
    except Exception:
        return None


def _news_item(
    title: str,
    publisher: str,
    published_ts: Optional[datetime],
    link: str,
    source: str,
    related: Optional[Iterable[str]] = None,
    known_tickers: Optional[Set[str]] = None,
) -> Dict[str, Any]:
    tickers = extract_tickers_from_text(title, known_tickers)
    for raw in related or []:
        sym = str(raw).upper().strip()
        if not sym or "." in sym or "-" in sym or "^" in sym or "=" in sym or len(sym) > 5:
            continue
        if known_tickers and sym not in known_tickers:
            continue
        if sym not in tickers:
            tickers.append(sym)
    return {
        "title": unescape(title or "").strip(),
        "publisher": publisher or source,
        "source": publisher or source,
        "feed": source,
        "link": link or "",
        "published_ts": published_ts.timestamp() if published_ts else None,
        "published_iso": published_ts.astimezone(timezone.utc).isoformat() if published_ts else "",
        "published": format_hkt(published_ts),
        "tickers": tickers,
        "kind": "news",
        "kind_zh": "新聞",
    }


def parse_rss_items(xml_text: str, source: str, known_tickers: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    try:
        root = ET.fromstring(xml_text)
    except Exception:
        return items
    for node in root.findall(".//item"):
        title = (node.findtext("title") or "").strip()
        link = (node.findtext("link") or "").strip()
        pub = parse_any_time(node.findtext("pubDate"))
        publisher = (node.findtext("source") or source).strip()
        if title:
            items.append(_news_item(title, publisher, pub, link, source, known_tickers=known_tickers))
    return items


def fetch_yahoo_rss_news(known_tickers: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    url = "https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC&region=US&lang=en-US"
    resp = _http_get(url)
    if resp is None or resp.status_code != 200:
        return []
    return parse_rss_items(resp.text, "Yahoo Finance RSS", known_tickers)


def fetch_google_news(known_tickers: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for query in GOOGLE_NEWS_QUERIES:
        url = (
            "https://news.google.com/rss/search?q="
            + requests.utils.quote(query)
            + "&hl=en-US&gl=US&ceid=US:en"
        )
        resp = _http_get(url, timeout=12)
        if resp is None or resp.status_code != 200:
            continue
        out.extend(parse_rss_items(resp.text, "Google News", known_tickers))
    return out


def fetch_yahoo_search_news(
    queries: Optional[Sequence[str]] = None,
    known_tickers: Optional[Set[str]] = None,
) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for query in queries or YAHOO_NEWS_QUERIES:
        url = "https://query1.finance.yahoo.com/v1/finance/search"
        try:
            resp = requests.get(
                url,
                params={"q": query, "newsCount": 8, "quotesCount": 0},
                headers=DEFAULT_HEADERS,
                timeout=10,
            )
            if resp.status_code != 200:
                continue
            for item in resp.json().get("news") or []:
                ts = parse_any_time(item.get("providerPublishTime"))
                out.append(
                    _news_item(
                        item.get("title") or "",
                        item.get("publisher") or "Yahoo Finance",
                        ts,
                        item.get("link") or "",
                        "Yahoo Finance Search",
                        related=item.get("relatedTickers") or [],
                        known_tickers=known_tickers,
                    )
                )
        except Exception:
            continue
    return out


def fetch_yahoo_trending_symbols(limit: int = 12) -> List[str]:
    resp = _http_get("https://query1.finance.yahoo.com/v1/finance/trending/US", timeout=10)
    if resp is None or resp.status_code != 200:
        return []
    try:
        quotes = (((resp.json().get("finance") or {}).get("result") or [{}])[0].get("quotes") or [])
    except Exception:
        return []
    out: List[str] = []
    for q in quotes:
        sym = str(q.get("symbol") or "").strip().upper()
        if not sym or "." in sym or "-" in sym or "^" in sym or "=" in sym or len(sym) > 5:
            continue
        if sym not in out:
            out.append(sym)
        if len(out) >= limit:
            break
    return out


def fetch_finviz_news(known_tickers: Optional[Set[str]] = None, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    resp = _http_get("https://finviz.com/news.ashx", timeout=12)
    if resp is None or resp.status_code != 200 or "Just a moment" in resp.text:
        return []
    now_et = _now_utc(now).astimezone(ET_TZ)
    items: List[Dict[str, Any]] = []
    rows = re.findall(r'<tr class="styled-row[\s\S]*?</tr>', resp.text)
    for row in rows:
        time_m = re.search(r'news_first-time-cell[\s\S]*?</svg>\s*([^<]+)', row)
        title_m = re.search(r'class="nn-tab-link"[^>]*>(.*?)</a>', row)
        href_m = re.search(r"trackAndOpenNews\(event, \d+, '([^']+)'\)", row)
        if not title_m:
            continue
        title = unescape(re.sub(r"<[^>]+>", "", title_m.group(1))).strip()
        clock = (time_m.group(1).strip() if time_m else "")
        published = None
        if clock:
            try:
                parsed = datetime.strptime(clock, "%I:%M%p")
                published = now_et.replace(hour=parsed.hour, minute=parsed.minute, second=0, microsecond=0)
                if published > now_et + timedelta(minutes=5):
                    published = published - timedelta(days=1)
                published = published.astimezone(timezone.utc)
            except Exception:
                published = None
        link = href_m.group(1).encode("utf-8").decode("unicode_escape") if href_m else ""
        items.append(_news_item(title, "Finviz", published, link, "Finviz News", known_tickers=known_tickers))
    return items


def collect_recent_market_news(
    now: Optional[datetime] = None,
    known_tickers: Optional[Set[str]] = None,
    injected_items: Optional[Sequence[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    known = known_tickers if known_tickers is not None else load_known_tickers()
    raw: List[Dict[str, Any]] = []
    sources_ok: List[str] = []
    sources_failed: List[str] = []
    if injected_items is not None:
        raw = [dict(x) for x in injected_items]
        sources_ok.append("injected")
    else:
        fetchers: List[Tuple[str, Callable[[], List[Dict[str, Any]]]]] = [
            ("Yahoo Finance RSS", lambda: fetch_yahoo_rss_news(known)),
            ("Google News", lambda: fetch_google_news(known)),
            ("Yahoo Finance Search", lambda: fetch_yahoo_search_news(known_tickers=known)),
            ("Finviz News", lambda: fetch_finviz_news(known, now=now)),
        ]
        trending = fetch_yahoo_trending_symbols()
        if trending:
            fetchers.append(
                (
                    "Yahoo Trending News",
                    lambda: fetch_yahoo_search_news(trending[:8], known),
                )
            )
        for name, fn in fetchers:
            try:
                rows = fn() or []
            except Exception:
                rows = []
            if rows:
                sources_ok.append(name)
                raw.extend(rows)
            else:
                sources_failed.append(name)

    deduped: List[Dict[str, Any]] = []
    seen_titles: Set[str] = set()
    for item in raw:
        title = (item.get("title") or "").strip().lower()
        if not title or title in seen_titles:
            continue
        seen_titles.add(title)
        if not item.get("tickers"):
            item["tickers"] = extract_tickers_from_text(item.get("title") or "", known)
        deduped.append(item)

    recent = filter_recent_news(deduped, now=now, hours=NEWS_MAX_AGE_HOURS)
    recent.sort(
        key=lambda x: (
            0 if x.get("tickers") else 1,
            -(parse_any_time(x.get("published_iso")).timestamp() if parse_any_time(x.get("published_iso")) else 0),
        )
    )
    ticker_map: Dict[str, List[Dict[str, Any]]] = {}
    for item in recent:
        for sym in item.get("tickers") or []:
            ticker_map.setdefault(sym, []).append(item)

    return {
        "status": "ok" if recent else "empty",
        "kind": "news",
        "kind_zh": "新聞",
        "max_age_hours": NEWS_MAX_AGE_HOURS,
        "sources_ok": sources_ok,
        "sources_failed": sources_failed,
        "headline_count": len(recent),
        "dropped_stale": max(0, len(deduped) - len(recent)),
        "items": recent[:40],
        "tickers": sorted(ticker_map.keys()),
        "by_ticker": {k: v[:3] for k, v in ticker_map.items()},
        "note_zh": "只保留過去 24 小時新聞。新聞提到的代號會在價量篩選前加入候選。",
    }


def parse_stockanalysis_mover_table(html: str, kind: str) -> List[Dict[str, Any]]:
    table_m = re.search(r'<table[^>]*id="main-table"[\s\S]*?</table>', html) or re.search(
        r"<table[\s\S]*?</table>", html
    )
    if not table_m:
        return []
    rows = re.findall(r"<tr[\s\S]*?</tr>", table_m.group(0))
    out: List[Dict[str, Any]] = []
    kind_zh = {"premarket": "盤前", "afterhours": "盤後", "overnight": "隔夜"}.get(kind, kind)
    for row in rows:
        cells = re.findall(r"<t[dh][^>]*>([\s\S]*?)</t[dh]>", row)
        clean = [re.sub(r"<[^>]+>", "", unescape(c)).strip() for c in cells]
        if len(clean) < 5 or clean[0] in {"No.", "#"}:
            continue
        symbol = clean[1].upper().strip()
        if not symbol or not re.fullmatch(r"[A-Z]{1,5}", symbol):
            continue
        change_txt = clean[3].replace("%", "").replace(",", "")
        price_txt = clean[4].replace(",", "").replace("$", "")
        try:
            change_pct = float(change_txt)
        except Exception:
            continue
        try:
            price = float(price_txt)
        except Exception:
            price = None
        volume = None
        if len(clean) >= 6:
            vol_txt = clean[5].replace(",", "")
            if vol_txt.replace(".", "", 1).isdigit():
                volume = int(float(vol_txt))
        out.append(
            {
                "symbol": symbol,
                "company": clean[2],
                "price": price,
                "change_pct": change_pct,
                "volume": volume,
                "kind": kind,
                "kind_zh": kind_zh,
                "source": "StockAnalysis",
            }
        )
    return out


def fetch_stockanalysis_movers(path: str, kind: str) -> Tuple[List[Dict[str, Any]], str]:
    url = f"https://stockanalysis.com{path}"
    resp = _http_get(url, timeout=15)
    if resp is None:
        return [], f"{url} 無法連線"
    if resp.status_code != 200:
        return [], f"{url} HTTP {resp.status_code}"
    rows = parse_stockanalysis_mover_table(resp.text, kind)
    if not rows:
        return [], f"{url} 沒有解析到漲跌表"
    return rows, ""


def fetch_yahoo_session_quote(symbol: str) -> Optional[Dict[str, Any]]:
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
        "?range=1d&interval=5m&includePrePost=true"
    )
    resp = _http_get(url, timeout=10)
    if resp is None or resp.status_code != 200:
        return None
    try:
        result = ((resp.json().get("chart") or {}).get("result") or [None])[0]
        if not result:
            return None
        meta = result.get("meta") or {}
        timestamps = result.get("timestamp") or []
        quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
        closes = quote.get("close") or []
        last_ts = timestamps[-1] if timestamps else None
        last_close = None
        for c in reversed(closes):
            if c is not None:
                last_close = float(c)
                break
        regular = meta.get("regularMarketPrice")
        prev = meta.get("previousClose") or meta.get("chartPreviousClose") or regular
        fullday = meta.get("fulldayPrice") or last_close or regular
        session_kind = "regular"
        if last_ts:
            et = datetime.fromtimestamp(int(last_ts), tz=ET_TZ)
            mins = et.hour * 60 + et.minute
            if et.hour >= 20 or et.hour < 4:
                session_kind = "overnight"
            elif 240 <= mins < 570:
                session_kind = "premarket"
            elif 960 <= mins < 1200:
                session_kind = "afterhours"
        change_pct = None
        if fullday and prev:
            change_pct = ((float(fullday) / float(prev)) - 1.0) * 100.0
        return {
            "symbol": symbol.upper(),
            "company": meta.get("shortName") or meta.get("longName") or symbol.upper(),
            "regularMarketPrice": regular,
            "regularMarketChangePercent": meta.get("regularMarketChangePercent"),
            "regularMarketVolume": meta.get("regularMarketVolume") or 0,
            "previousClose": prev,
            "fulldayPrice": fullday,
            "session_kind": session_kind,
            "session_change_pct": change_pct,
            "last_bar_ts": last_ts,
            "has_overnight_bar": session_kind == "overnight",
        }
    except Exception:
        return None


def scan_premarket_movers(
    existing_symbols: Optional[Iterable[str]] = None,
    injected_rows: Optional[Sequence[Dict[str, Any]]] = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    existing = {str(s).upper() for s in (existing_symbols or [])}
    session = get_us_market_session(now)
    errors: List[str] = []
    rows: List[Dict[str, Any]] = []
    source = "StockAnalysis"
    if injected_rows is not None:
        rows = [dict(r) for r in injected_rows]
        source = "injected"
    else:
        rows, err = fetch_stockanalysis_movers("/markets/premarket/gainers/", "premarket")
        if err:
            errors.append(err)
        if not rows:
            # Yahoo HTML fallback: look for escaped preMarket quotes.
            resp = _http_get("https://finance.yahoo.com/markets/stocks/pre-market/", timeout=15)
            if resp is not None and resp.status_code == 200:
                source = "Yahoo Finance Pre-Market"
                found = re.findall(
                    r'\\"symbol\\":\\"([A-Z]{1,5})\\".{0,1200}?\\"preMarketChangePercent\\":\{\\"raw\\":([-0-9.]+)',
                    resp.text,
                )
                for sym, chg in found:
                    rows.append(
                        {
                            "symbol": sym,
                            "company": sym,
                            "price": None,
                            "change_pct": float(chg),
                            "kind": "premarket",
                            "kind_zh": "盤前",
                            "source": source,
                        }
                    )
            elif resp is None:
                errors.append("Yahoo 盤前頁無法連線")
            else:
                errors.append(f"Yahoo 盤前頁 HTTP {resp.status_code}")

    items = []
    scanned_at = _now_utc(now)
    for row in rows[:20]:
        sym = str(row.get("symbol") or "").upper()
        item = dict(row)
        item["symbol"] = sym
        item["kind"] = "premarket"
        item["kind_zh"] = "盤前"
        item["outside_yahoo_five"] = sym not in existing
        item["scanned_at"] = scanned_at.isoformat()
        item["time_label"] = format_hkt(scanned_at)
        items.append(item)

    status = "ok" if items else "unavailable"
    return {
        "status": status,
        "kind": "premarket",
        "kind_zh": "盤前",
        "source": source,
        "session": session.get("session"),
        "items": items,
        "tickers": [x["symbol"] for x in items],
        "outside_yahoo_five": [x["symbol"] for x in items if x.get("outside_yahoo_five")],
        "errors": errors,
        "note_zh": (
            "盤前漲跌榜可找到不在 Yahoo 五大榜內的股票。"
            if items
            else "這次沒有取得盤前漲跌資料。"
        ),
    }


def scan_afterhours_movers(
    existing_symbols: Optional[Iterable[str]] = None,
    injected_rows: Optional[Sequence[Dict[str, Any]]] = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    existing = {str(s).upper() for s in (existing_symbols or [])}
    rows: List[Dict[str, Any]] = []
    errors: List[str] = []
    source = "StockAnalysis"
    if injected_rows is not None:
        rows = [dict(r) for r in injected_rows]
        source = "injected"
    else:
        rows, err = fetch_stockanalysis_movers("/markets/afterhours/", "afterhours")
        if err:
            errors.append(err)
    scanned_at = _now_utc(now)
    items = []
    for row in rows[:15]:
        item = dict(row)
        item["kind"] = "afterhours"
        item["kind_zh"] = "盤後"
        item["outside_yahoo_five"] = str(item.get("symbol") or "").upper() not in existing
        item["scanned_at"] = scanned_at.isoformat()
        item["time_label"] = format_hkt(scanned_at)
        items.append(item)
    return {
        "status": "ok" if items else "unavailable",
        "kind": "afterhours",
        "kind_zh": "盤後",
        "source": source,
        "items": items,
        "tickers": [x["symbol"] for x in items],
        "errors": errors,
        "note_zh": "盤後漲跌榜來自最近一個盤後時段。" if items else "這次沒有取得盤後漲跌資料。",
    }


def _yahoo_chart_has_overnight_bars(symbol: str = "SPY") -> Tuple[bool, str]:
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
        "?range=5d&interval=5m&includePrePost=true"
    )
    resp = _http_get(url, timeout=12)
    if resp is None or resp.status_code != 200:
        return False, "Yahoo 圖表無法讀取"
    try:
        result = ((resp.json().get("chart") or {}).get("result") or [None])[0]
        timestamps = (result or {}).get("timestamp") or []
        overnight = 0
        hours = set()
        for ts in timestamps:
            et = datetime.fromtimestamp(int(ts), tz=ET_TZ)
            hours.add(et.hour)
            if et.hour >= 20 or et.hour < 4:
                overnight += 1
        if overnight:
            return True, f"Yahoo 圖表含 {overnight} 根隔夜K線"
        hour_txt = ",".join(str(h) for h in sorted(hours)) or "無"
        return False, f"Yahoo 圖表只有 {hour_txt} 點的K線，沒有 20:00–04:00 ET 隔夜成交"
    except Exception as exc:
        return False, f"Yahoo 圖表解析失敗: {exc}"


def scan_overnight_session(
    existing_symbols: Optional[Iterable[str]] = None,
    injected_rows: Optional[Sequence[Dict[str, Any]]] = None,
    now: Optional[datetime] = None,
    probe_live: bool = True,
    futu_fetcher: Optional[Callable[[], Tuple[List[Dict[str, Any]], str]]] = None,
) -> Dict[str, Any]:
    existing = {str(s).upper() for s in (existing_symbols or [])}
    session = get_us_market_session(now)
    scanned_at = _now_utc(now)

    def _normalize_row(row: Dict[str, Any], default_source: str) -> Dict[str, Any]:
        sym = str(row.get("symbol") or "").strip().upper()
        if not sym and row.get("code"):
            raw_code = str(row.get("code")).strip().upper()
            sym = raw_code[3:] if raw_code.startswith("US.") else raw_code
        name = str(row.get("name") or row.get("company") or sym).strip() or sym
        price = row.get("overnight_price") if row.get("overnight_price") is not None else row.get("price")
        chg = row.get("overnight_change_ratio") if row.get("overnight_change_ratio") is not None else row.get("change_pct")
        chg_amt = row.get("overnight_change_amount")
        vol = row.get("overnight_volume") if row.get("overnight_volume") is not None else row.get("volume")
        turnover = row.get("overnight_turnover") if row.get("overnight_turnover") is not None else row.get("turnover")
        item = dict(row)
        item["symbol"] = sym
        item["code"] = str(row.get("code") or (f"US.{sym}" if sym else ""))
        item["name"] = name
        item["company"] = name
        item["price"] = price
        item["overnight_price"] = price
        item["change_pct"] = chg
        item["overnight_change_ratio"] = chg
        if chg_amt is not None:
            item["overnight_change_amount"] = chg_amt
        item["volume"] = vol
        item["overnight_volume"] = vol
        if turnover is not None:
            item["turnover"] = turnover
            item["overnight_turnover"] = turnover
        item["kind"] = "overnight"
        item["kind_zh"] = "隔夜"
        item["source"] = row.get("source") or default_source
        item["outside_yahoo_five"] = sym not in existing
        item["scanned_at"] = scanned_at.isoformat()
        item["time_label"] = format_hkt(scanned_at)
        return item

    if injected_rows is not None:
        items = [_normalize_row(r, "injected") for r in injected_rows if r]
        return {
            "status": "ok" if items else "unavailable",
            "kind": "overnight",
            "kind_zh": "隔夜",
            "source": items[0]["source"] if items else "injected",
            "session": session.get("session"),
            "scanned_at": scanned_at.isoformat(),
            "items": items,
            "tickers": [x["symbol"] for x in items if x.get("symbol")],
            "outside_yahoo_five": [x["symbol"] for x in items if x.get("outside_yahoo_five") and x.get("symbol")],
            "reason_zh": "" if items else "注入的隔夜資料是空的。",
            "reason_en": "" if items else "Injected overnight data is empty.",
            "note_zh": "隔夜盤漲跌。" if items else "這次沒有取得隔夜盤資料。",
        }

    items: List[Dict[str, Any]] = []
    fetch_status = "skipped"
    if probe_live:
        fetcher = futu_fetcher or fetch_futu_us_overnight_rank
        try:
            raw_rows, fetch_status = fetcher()
        except Exception:
            raw_rows, fetch_status = [], "request_error"
        items = [_normalize_row(r, "Futu OpenAPI") for r in (raw_rows or [])[:20] if r]

    if items:
        return {
            "status": "ok",
            "kind": "overnight",
            "kind_zh": "隔夜",
            "source": "Futu OpenAPI",
            "session": session.get("session"),
            "scanned_at": scanned_at.isoformat(),
            "items": items,
            "tickers": [x["symbol"] for x in items if x.get("symbol")],
            "outside_yahoo_five": [x["symbol"] for x in items if x.get("outside_yahoo_five") and x.get("symbol")],
            "reason_zh": "",
            "reason_en": "",
            "note_zh": "隔夜盤漲跌榜來自富途美股夜盤排行。",
            "note_en": "Overnight movers from Futu US overnight ranking.",
        }

    # Never expose credentials, headers, or visitor-facing errors; section remains hidden when items is empty.
    reason_map_zh = {
        "no_credentials": "未設定隔夜盤行情金鑰，隔夜盤區塊保持隱藏。",
        "empty": "富途隔夜盤目前沒有回傳排行資料，隔夜盤區塊保持隱藏。",
        "skipped": "未啟用隔夜盤外部查詢，隔夜盤區塊保持隱藏。",
    }
    reason_map_en = {
        "no_credentials": "Overnight quote credentials are not configured; section stays hidden.",
        "empty": "Futu overnight ranking returned no rows; section stays hidden.",
        "skipped": "External overnight probe skipped; section stays hidden.",
    }
    reason_zh = reason_map_zh.get(fetch_status, "這次未能取得富途隔夜盤行情，隔夜盤區塊保持隱藏。")
    reason_en = reason_map_en.get(fetch_status, "Futu overnight quotes unavailable for this run; section stays hidden.")
    return {
        "status": "unavailable",
        "kind": "overnight",
        "kind_zh": "隔夜",
        "source": "Futu OpenAPI",
        "session": session.get("session"),
        "scanned_at": scanned_at.isoformat(),
        "items": [],
        "tickers": [],
        "outside_yahoo_five": [],
        "reason_zh": reason_zh,
        "reason_en": reason_en,
        "note_zh": reason_zh,
    }


def _probe_x_public_sources() -> List[Dict[str, Any]]:
    probes = [
        ("X API recent search", "https://api.x.com/2/tweets/search/recent?query=%24GME"),
        ("X website search", "https://x.com/search?q=%24GME&f=live"),
        ("Twitter syndication", "https://syndication.twitter.com/srv/timeline-profile/screen-name/DeItaone"),
        ("Nitter", "https://nitter.net/search?f=tweets&q=%24GME"),
    ]
    out = []
    for name, url in probes:
        resp = _http_get(url, timeout=8)
        if resp is None:
            out.append({"name": name, "url": url, "ok": False, "detail": "連線失敗"})
            continue
        snippet = (resp.text or "")[:80].replace("\n", " ")
        usable = False
        detail = f"HTTP {resp.status_code}"
        detail_en = detail
        if resp.status_code == 401:
            detail = "HTTP 401 Unauthorized，需要 X API 憑證"
            detail_en = "HTTP 401 Unauthorized; an X API credential is required"
        elif resp.status_code == 403:
            detail = "HTTP 403 Forbidden"
            detail_en = "HTTP 403 Forbidden"
        elif resp.status_code == 429:
            detail = "HTTP 429 Rate limit exceeded"
            detail_en = "HTTP 429 Rate limit exceeded"
        elif resp.status_code == 200 and "nitter.net is offline" in resp.text:
            detail = "Nitter 公開鏡像已下線"
            detail_en = "The public Nitter mirror is offline"
        elif resp.status_code == 200 and "<title>X</title>" in resp.text and "tweet" not in resp.text.lower():
            detail = "X 搜尋頁只回傳需登入的網頁外殼，沒有貼文內容"
            detail_en = "X search returned a login shell with no post text"
        elif resp.status_code == 200:
            detail = f"HTTP 200 但沒有可用的公開貼文列表：{snippet}"
            detail_en = f"HTTP 200 but no usable public post list: {snippet}"
        out.append({
            "name": name,
            "url": url,
            "ok": usable,
            "detail": detail,
            "detail_en": detail_en,
            "status_code": resp.status_code,
        })
    return out


def scan_x_discussion(
    injected_posts: Optional[Sequence[Dict[str, Any]]] = None,
    now: Optional[datetime] = None,
    probe_live: bool = True,
) -> Dict[str, Any]:
    scanned_at = _now_utc(now)
    if injected_posts is not None:
        items = []
        for post in injected_posts:
            ts = parse_any_time(post.get("published_ts") or post.get("published_iso") or post.get("time"))
            item = dict(post)
            item["kind"] = "x"
            item["kind_zh"] = "X討論"
            item["published"] = format_hkt(ts) if ts else post.get("published") or ""
            items.append(item)
        return {
            "status": "ok" if items else "unavailable",
            "kind": "x",
            "kind_zh": "X討論",
            "source": "injected",
            "scanned_at": scanned_at.isoformat(),
            "items": items,
            "tickers": [t for item in items for t in (item.get("tickers") or [])],
            "reason_zh": "" if items else "沒有注入任何 X 貼文。",
            "note_zh": "X 最新討論。",
        }

    probes = _probe_x_public_sources() if probe_live else [
        {"name": "offline-test", "ok": False, "detail": "測試模式未連線 X"}
    ]
    usable = [p for p in probes if p.get("ok")]
    if usable:
        # No current public source returns posts; keep this branch for honesty if one starts working.
        pass

    blocked = "；".join(f"{p['name']}：{p['detail']}" for p in probes)
    blocked_en = "; ".join(f"{p['name']}: {p.get('detail_en') or p['detail']}" for p in probes)
    reason = (
        "無法在沒有私人金鑰的情況下讀取 X 最新貼文。"
        f" 實際阻擋：{blocked}。"
        " 因此頁面顯示「無法取得」，不會捏造貼文。"
    )
    return {
        "status": "unavailable",
        "kind": "x",
        "kind_zh": "X討論",
        "source": "X / Twitter public endpoints",
        "items": [],
        "tickers": [],
        "probes": probes,
        "scanned_at": scanned_at.isoformat(),
        "reason_zh": reason,
        "reason_en": (
            "Latest X posts cannot be read without a private key. "
            f"Blocked by: {blocked_en}. "
            "The page shows unavailable and does not invent posts."
        ),
        "note_zh": reason,
    }


def quote_to_screener_row(quote: Dict[str, Any], source: str) -> Dict[str, Any]:
    price = quote.get("regularMarketPrice") or quote.get("fulldayPrice") or quote.get("price") or 0.0
    prev = quote.get("previousClose") or price
    chg = quote.get("regularMarketChangePercent")
    if chg is None and price and prev:
        chg = ((float(price) / float(prev)) - 1.0) * 100.0
    row = {
        "symbol": str(quote.get("symbol") or "").upper(),
        "shortName": quote.get("company") or quote.get("shortName") or quote.get("symbol"),
        "regularMarketPrice": float(price or 0.0),
        "regularMarketChangePercent": float(chg or 0.0),
        "regularMarketVolume": int(quote.get("regularMarketVolume") or quote.get("volume") or 0),
        "averageDailyVolume3Month": int(quote.get("averageDailyVolume3Month") or 0),
        "marketCap": quote.get("marketCap"),
        "_sources": [source],
    }
    session_kind = quote.get("session_kind") or quote.get("kind")
    session_price = quote.get("fulldayPrice") or quote.get("price")
    session_chg = quote.get("session_change_pct")
    if session_chg is None:
        session_chg = quote.get("change_pct")
    if session_kind == "premarket" and session_price is not None:
        row["preMarketPrice"] = float(session_price)
        row["preMarketChangePercent"] = float(session_chg or 0.0)
    elif session_kind == "afterhours" and session_price is not None:
        row["postMarketPrice"] = float(session_price)
        row["postMarketChangePercent"] = float(session_chg or 0.0)
    elif session_kind == "overnight" and session_price is not None:
        row["overnightPrice"] = float(session_price)
        row["overnightChangePercent"] = float(session_chg or 0.0)
    return row


def merge_fresh_scan_quotes(
    quotes_map: Dict[str, Dict[str, Any]],
    fresh: Dict[str, Any],
    quote_fetcher: Optional[Callable[[str], Optional[Dict[str, Any]]]] = None,
    max_extra_quotes: int = 28,
) -> Dict[str, Dict[str, Any]]:
    """Add news / pre-market / overnight tickers into the quote universe before ranking."""
    merged = {k: dict(v) for k, v in (quotes_map or {}).items()}
    fetcher = quote_fetcher or fetch_yahoo_session_quote
    wanted: List[Tuple[str, str, Optional[Dict[str, Any]]]] = []
    usable = candidate_ready_fresh_scans(fresh)

    # Session movers first so a +70% pre-market name is not crowded out by news tickers.
    for block_name, source in (("premarket", "premarket_scan"), ("overnight", "overnight_scan"), ("afterhours", "afterhours_scan")):
        block = usable.get(block_name) or {}
        for item in block.get("items") or []:
            wanted.append((str(item.get("symbol") or "").upper(), source, item))

    news = usable.get("news") or {}
    for sym in news.get("tickers") or []:
        wanted.append((sym, "news_catalyst", None))

    added = 0
    seen_extra: Set[str] = set()
    for sym, source, item in wanted:
        if not sym or "." in sym or "-" in sym or len(sym) > 5:
            continue
        if sym in merged:
            sources = list(merged[sym].get("_sources") or [])
            if source not in sources:
                sources.append(source)
            merged[sym]["_sources"] = sources
            if item:
                if source == "premarket_scan":
                    if item.get("price") is not None:
                        merged[sym]["preMarketPrice"] = float(item["price"])
                    if item.get("change_pct") is not None:
                        merged[sym]["preMarketChangePercent"] = float(item["change_pct"])
                elif source == "afterhours_scan":
                    if item.get("price") is not None:
                        merged[sym]["postMarketPrice"] = float(item["price"])
                    if item.get("change_pct") is not None:
                        merged[sym]["postMarketChangePercent"] = float(item["change_pct"])
                elif source == "overnight_scan":
                    if item.get("price") is not None:
                        merged[sym]["overnightPrice"] = float(item["price"])
                    if item.get("change_pct") is not None:
                        merged[sym]["overnightChangePercent"] = float(item["change_pct"])
            continue
        if added >= max_extra_quotes or sym in seen_extra:
            continue
        seen_extra.add(sym)
        quote = None
        try:
            quote = fetcher(sym)
        except Exception:
            quote = None
        if quote:
            row = quote_to_screener_row(quote, source)
        elif item:
            row = quote_to_screener_row(
                {
                    "symbol": sym,
                    "company": item.get("company") or sym,
                    "price": item.get("price") or 0.0,
                    "change_pct": item.get("change_pct") or 0.0,
                    "volume": item.get("volume") or 0,
                    "kind": item.get("kind"),
                    "session_kind": item.get("kind"),
                    "session_change_pct": item.get("change_pct"),
                    "fulldayPrice": item.get("price"),
                },
                source,
            )
            # Session movers may not have regular-session volume yet; keep a floor so ranking can see them.
            if row["regularMarketVolume"] < 200_000 and (item.get("volume") or 0) >= 200_000:
                row["regularMarketVolume"] = int(item["volume"])
            if row["regularMarketPrice"] <= 0 and item.get("price"):
                row["regularMarketPrice"] = float(item["price"])
            if item.get("change_pct") is not None:
                row["regularMarketChangePercent"] = float(item["change_pct"])
        else:
            continue
        if item and source == "premarket_scan":
            if item.get("price") is not None:
                row["preMarketPrice"] = float(item["price"])
            if item.get("change_pct") is not None:
                row["preMarketChangePercent"] = float(item["change_pct"])
            if (item.get("volume") or 0) > (row.get("regularMarketVolume") or 0):
                row["regularMarketVolume"] = int(item["volume"])
        elif item and source == "overnight_scan":
            if item.get("price") is not None:
                row["overnightPrice"] = float(item["price"])
            if item.get("change_pct") is not None:
                row["overnightChangePercent"] = float(item["change_pct"])
            if (item.get("volume") or 0) > (row.get("regularMarketVolume") or 0):
                row["regularMarketVolume"] = int(item["volume"])
        merged[sym] = row
        added += 1
    return merged


DISPLAY_SECTION_ORDER = ("news", "premarket", "afterhours", "overnight", "x_discussion")


def scan_block_has_data(block: Optional[Dict[str, Any]]) -> bool:
    """A section is usable only when the source returned real rows."""
    if not block:
        return False
    items = block.get("items") or []
    return bool(items)


def visible_fresh_scan_sections(fresh: Optional[Dict[str, Any]]) -> List[str]:
    payload = fresh or {}
    return [name for name in DISPLAY_SECTION_ORDER if scan_block_has_data(payload.get(name))]


def candidate_ready_fresh_scans(fresh: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Keep only sections with real rows so empty overnight/X results cannot change candidates."""
    payload = dict(fresh or {})
    ready: Dict[str, Any] = {}
    for name in DISPLAY_SECTION_ORDER:
        block = payload.get(name) or {}
        if scan_block_has_data(block):
            ready[name] = block
        else:
            ready[name] = {
                "status": "omitted",
                "kind": (block.get("kind") or name),
                "items": [],
                "tickers": [],
            }
    return ready


def reserved_fresh_symbols(fresh: Dict[str, Any], already: Iterable[str], limit: int = 8) -> List[str]:
    taken = {str(s).upper() for s in already}
    ordered: List[str] = []
    usable = candidate_ready_fresh_scans(fresh)
    for block_name in ("premarket", "overnight", "afterhours", "news"):
        block = usable.get(block_name) or {}
        symbols = block.get("tickers") or []
        for sym in symbols:
            s = str(sym).upper()
            if not s or s in taken or s in ordered:
                continue
            ordered.append(s)
            if len(ordered) >= limit:
                return ordered
    return ordered


def run_fresh_catalyst_scans(
    existing_symbols: Optional[Iterable[str]] = None,
    now: Optional[datetime] = None,
    demo: bool = False,
    injected: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    existing = list(existing_symbols or [])
    if demo:
        return demo_fresh_scans(now=now)
    injected = injected or {}
    news = collect_recent_market_news(
        now=now,
        injected_items=injected.get("news_items"),
        known_tickers=injected.get("known_tickers"),
    )
    premarket = scan_premarket_movers(
        existing_symbols=existing,
        injected_rows=injected.get("premarket_rows"),
        now=now,
    )
    afterhours = scan_afterhours_movers(
        existing_symbols=existing,
        injected_rows=injected.get("afterhours_rows"),
        now=now,
    )
    overnight = scan_overnight_session(
        existing_symbols=existing,
        injected_rows=injected.get("overnight_rows"),
        now=now,
        probe_live=(
            injected.get("overnight_rows") is None
            and (injected.get("futu_fetcher") is not None or not injected.get("skip_live_probes"))
        ),
        futu_fetcher=injected.get("futu_fetcher"),
    )
    social = scan_x_discussion(
        injected_posts=injected.get("x_posts"),
        now=now,
        probe_live=injected.get("x_posts") is None and not injected.get("skip_live_probes"),
    )
    payload = {
        "generated_at": _now_utc(now).isoformat(),
        "news": news,
        "premarket": premarket,
        "afterhours": afterhours,
        "overnight": overnight,
        "x_discussion": social,
    }
    display_sections = visible_fresh_scan_sections(payload)
    discovered = []
    for name in display_sections:
        block = payload.get(name) or {}
        for sym in block.get("tickers") or []:
            if sym and sym not in discovered:
                discovered.append(sym)
    payload["display_sections"] = display_sections
    payload["discovered_tickers"] = discovered
    payload["candidate_tickers"] = discovered
    return payload


def demo_fresh_scans(now: Optional[datetime] = None) -> Dict[str, Any]:
    now_utc = _now_utc(now)
    news_items = [
        {
            "title": "Quantum BioLabs (QBIO) Receives FDA Fast Track Designation",
            "publisher": "GlobeNewswire",
            "source": "示範新聞",
            "link": "",
            "published_ts": now_utc.timestamp() - 3600,
            "tickers": ["QBIO"],
            "kind": "news",
            "kind_zh": "新聞",
        }
    ]
    news = collect_recent_market_news(now=now_utc, injected_items=news_items, known_tickers={"QBIO", "AIVX"})
    premarket = scan_premarket_movers(
        existing_symbols=["AIVX"],
        injected_rows=[
            {
                "symbol": "QBIO",
                "company": "Quantum BioLabs Inc. (Demo)",
                "price": 6.45,
                "change_pct": 38.4,
                "volume": 2_400_000,
                "source": "示範盤前榜",
            }
        ],
        now=now_utc,
    )
    afterhours = scan_afterhours_movers(injected_rows=[], now=now_utc)
    overnight = scan_overnight_session(injected_rows=[], now=now_utc, probe_live=False)
    social = scan_x_discussion(injected_posts=[], now=now_utc, probe_live=False)
    payload = {
        "generated_at": now_utc.isoformat(),
        "mode": "demo",
        "news": news,
        "premarket": premarket,
        "afterhours": afterhours,
        "overnight": overnight,
        "x_discussion": social,
        "discovered_tickers": ["QBIO"],
        "candidate_tickers": ["QBIO"],
    }
    payload["display_sections"] = visible_fresh_scan_sections(payload)
    return payload
