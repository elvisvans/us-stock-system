/**
 * Optional Free Cloudflare Worker — Zero-API-Key Real-Time US Stock Quote & SEC EDGAR CORS Proxy
 * Free tier: 100,000 requests / day (plenty for 10-second live streaming refreshes!)
 *
 * Deploy in 60 seconds:
 *   1. Go to https://dash.cloudflare.com -> Workers & Pages -> Create -> Create Worker
 *   2. Paste this file and click Deploy
 *   3. Copy your Worker URL (e.g. https://us-stock-proxy.yourname.workers.dev)
 *   4. Paste it into the dashboard top-right button: "🔑 即時報價 & 雲端設定"
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const url = new URL(request.url);
    const path = url.pathname;

    // GET /quotes?symbols=SPY,QQQ,NVDA,PLTR
    if (path === "/quotes") {
      const raw = (url.searchParams.get("symbols") || "").trim();
      const syms = raw
        .split(",")
        .map((s) => s.trim().toUpperCase().replace(/[^A-Z0-9.\-^]/g, ""))
        .filter(Boolean)
        .slice(0, 35);
      const out = {};
      await Promise.all(
        syms.map(async (sym) => {
          try {
            const r = await fetch(
              `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m&includePrePost=true`,
              { headers: { "User-Agent": "Mozilla/5.0" } }
            );
            if (!r.ok) return;
            const j = await r.json();
            const meta = j?.chart?.result?.[0]?.meta;
            if (!meta) return;
            const prev = meta.chartPreviousClose || meta.previousClose || meta.regularMarketPrice;
            const px = meta.regularMarketPrice;
            const chgPct =
              meta.regularMarketChangePercent ??
              (prev > 0 ? ((px / prev) - 1) * 100 : 0);
            out[sym] = {
              price: px,
              change_pct: Math.round(chgPct * 100) / 100,
              volume: meta.regularMarketVolume || 0,
              high: meta.regularMarketDayHigh || px,
              low: meta.regularMarketDayLow || px,
              market_time: meta.regularMarketTime || null,
            };
          } catch (_) {}
        })
      );
      return new Response(JSON.stringify({ status: "ok", ts: new Date().toISOString(), quotes: out }), {
        headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }

    return new Response(JSON.stringify({ status: "ok", endpoints: ["/quotes?symbols=SPY,QQQ,NVDA"] }), {
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  },
};
