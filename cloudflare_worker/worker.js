/**
 * Optional Free Cloudflare Worker — Yahoo Finance quote proxy with CORS.
 * Returns regular, pre-market, and post-market prices for the EV CAPITAL dashboard.
 *
 * Deploy:
 *   1. https://dash.cloudflare.com -> Workers & Pages -> Create Worker
 *   2. Paste this file and Deploy
 *   3. Copy the Worker URL into the dashboard settings (Cloudflare Worker URL)
 *
 * GET /quotes?symbols=SPY,QQQ,NVDA
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const MAX_SYMBOLS = 80;
const YAHOO_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; EVCapitalQuoteProxy/1.0)",
  Accept: "application/json",
};

export function sanitizeSymbols(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim().toUpperCase().replace(/[^A-Z0-9.\-^]/g, ""))
    .filter(Boolean)
    .filter((s, i, arr) => arr.indexOf(s) === i)
    .slice(0, MAX_SYMBOLS);
}

function lastValidBar(result) {
  const closes = result?.indicators?.quote?.[0]?.close;
  const stamps = result?.timestamp;
  if (!Array.isArray(closes) || !closes.length) return null;
  for (let i = closes.length - 1; i >= 0; i -= 1) {
    const px = Number(closes[i]);
    if (px > 0) {
      const t = Array.isArray(stamps) ? Number(stamps[i]) : NaN;
      return { price: px, time: Number.isFinite(t) && t > 0 ? t : null };
    }
  }
  return null;
}

function sessionFromMeta(meta, nowSec) {
  const periods = meta?.currentTradingPeriod || {};
  const pre = periods.pre || {};
  const regular = periods.regular || {};
  const post = periods.post || {};
  const now = Number(nowSec) || Math.floor(Date.now() / 1000);
  if (pre.start && pre.end && now >= pre.start && now < pre.end) return "PRE";
  if (regular.start && regular.end && now >= regular.start && now < regular.end) return "REGULAR";
  if (post.start && post.end && now >= post.start && now < post.end) return "POST";
  if (regular.end && now >= regular.end) return "POST";
  if (regular.start && now < regular.start) return "PRE";
  return "CLOSED";
}

function pctChange(price, prev) {
  if (!(price > 0) || !(prev > 0)) return null;
  return Math.round(((price / prev) - 1) * 10000) / 100;
}

export function parseYahooChartQuote(symbol, payload, nowSec) {
  const result = payload?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta) {
    return { error: "no_chart_meta" };
  }
  const prev = Number(meta.chartPreviousClose || meta.previousClose || 0) || null;
  const regularPrice = Number(meta.regularMarketPrice);
  const lastBar = lastValidBar(result);
  const session = sessionFromMeta(meta, nowSec);
  const preMeta = Number(meta.preMarketPrice);
  const postMeta = Number(meta.postMarketPrice);

  let price = regularPrice > 0 ? regularPrice : lastBar?.price || 0;
  let marketTime = Number(meta.regularMarketTime) || lastBar?.time || null;
  let prePrice = preMeta > 0 ? preMeta : null;
  let afterPrice = postMeta > 0 ? postMeta : null;

  if (session === "PRE") {
    if (lastBar?.price > 0) {
      prePrice = lastBar.price;
      price = lastBar.price;
      marketTime = lastBar.time || marketTime;
    } else if (prePrice > 0) {
      price = prePrice;
    }
  } else if (session === "POST" || session === "CLOSED") {
    if (lastBar?.price > 0) {
      afterPrice = lastBar.price;
      price = lastBar.price;
      marketTime = lastBar.time || marketTime;
    } else if (afterPrice > 0) {
      price = afterPrice;
    }
  } else if (lastBar?.price > 0 && lastBar.time && marketTime && lastBar.time >= marketTime) {
    price = lastBar.price;
    marketTime = lastBar.time;
  }

  if (!(price > 0)) {
    return { error: "no_price" };
  }

  const changePct =
    meta.regularMarketChangePercent != null && session === "REGULAR"
      ? Math.round(Number(meta.regularMarketChangePercent) * 100) / 100
      : pctChange(price, prev);

  return {
    quote: {
      symbol,
      price,
      change_pct: changePct,
      prev_close: prev,
      regular_price: regularPrice > 0 ? regularPrice : null,
      pre_price: prePrice,
      pre_change_pct: pctChange(prePrice, prev),
      after_price: afterPrice,
      after_change_pct: pctChange(afterPrice, prev),
      volume: meta.regularMarketVolume || 0,
      high: meta.regularMarketDayHigh || price,
      low: meta.regularMarketDayLow || price,
      market_time: marketTime,
      session,
    },
  };
}

async function fetchSymbolQuote(sym, nowSec) {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}` +
    `?range=1d&interval=1m&includePrePost=true`;
  const r = await fetch(url, { headers: YAHOO_HEADERS });
  if (!r.ok) {
    return { error: `yahoo_http_${r.status}` };
  }
  const payload = await r.json();
  return parseYahooChartQuote(sym, payload, nowSec);
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/quotes") {
      const nowSec = Math.floor(Date.now() / 1000);
      const syms = sanitizeSymbols(url.searchParams.get("symbols") || "");
      const quotes = {};
      const errors = {};
      await Promise.all(
        syms.map(async (sym) => {
          try {
            const parsed = await fetchSymbolQuote(sym, nowSec);
            if (parsed?.quote) quotes[sym] = parsed.quote;
            else errors[sym] = parsed?.error || "unavailable";
          } catch (err) {
            errors[sym] = "fetch_failed";
          }
        })
      );
      const sessions = Object.values(quotes)
        .map((q) => q.session)
        .filter(Boolean);
      const session = sessions.includes("REGULAR")
        ? "REGULAR"
        : sessions.includes("PRE")
          ? "PRE"
          : sessions.includes("POST")
            ? "POST"
            : sessions[0] || "UNKNOWN";
      return new Response(
        JSON.stringify({
          status: "ok",
          ts: new Date().toISOString(),
          session,
          quote_count: Object.keys(quotes).length,
          quotes,
          errors,
        }),
        {
          headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
        }
      );
    }

    return new Response(
      JSON.stringify({
        status: "ok",
        endpoints: ["/quotes?symbols=SPY,QQQ,NVDA"],
      }),
      { headers: { ...CORS, "Content-Type": "application/json" } }
    );
  },
};
