import type { IncomingQuote } from './quoteMerge';
import { FINNHUB_REST_BATCH } from './quoteRefresh';
import { sanitizeWorkerUrl } from './quoteSettings';
import { normalizeUsSymbol } from './symbolPriority';

export interface WorkerQuoteRow {
  price?: number;
  change_pct?: number | null;
  prev_close?: number | null;
  regular_price?: number | null;
  pre_price?: number | null;
  pre_change_pct?: number | null;
  after_price?: number | null;
  after_change_pct?: number | null;
  session?: string;
  market_time?: number | null;
  quoted_at?: string | null;
}

export interface WorkerQuotesPayload {
  status?: string;
  ts?: string;
  session?: string;
  quotes?: Record<string, WorkerQuoteRow>;
  errors?: Record<string, string>;
}

/**
 * Market time only. A missing timestamp stays 0 so a poll cannot look "newer"
 * than a Finnhub trade tick just because the HTTP response arrived later.
 */
export function quoteMarketAsOfMs(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
}

function asOfMsFromRow(row: WorkerQuoteRow): number {
  const fromMarket = quoteMarketAsOfMs(row.market_time);
  if (fromMarket > 0) return fromMarket;
  if (row.quoted_at) {
    const ms = Date.parse(row.quoted_at);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return 0;
}

export function workerRowsToIncoming(
  payload: WorkerQuotesPayload | null | undefined
): Record<string, IncomingQuote> {
  const out: Record<string, IncomingQuote> = {};
  const quotes = payload?.quotes;
  if (!quotes || typeof quotes !== 'object') return out;
  for (const [raw, row] of Object.entries(quotes)) {
    const sym = normalizeUsSymbol(raw);
    const price = Number(row?.price);
    if (!sym || !(price > 0)) continue;
    out[sym] = {
      price,
      change_pct: row.change_pct != null ? Number(row.change_pct) : null,
      prev_close: row.prev_close != null ? Number(row.prev_close) : null,
      pre_price: row.pre_price != null ? Number(row.pre_price) : null,
      pre_change_pct: row.pre_change_pct != null ? Number(row.pre_change_pct) : null,
      after_price: row.after_price != null ? Number(row.after_price) : null,
      after_change_pct: row.after_change_pct != null ? Number(row.after_change_pct) : null,
      asOfMs: asOfMsFromRow(row),
      source: 'worker',
      session: row.session || payload?.session,
    };
  }
  return out;
}

export async function fetchWorkerQuotes(
  workerUrl: string,
  symbols: string[],
  signal?: AbortSignal
): Promise<Record<string, IncomingQuote>> {
  const base = sanitizeWorkerUrl(workerUrl);
  if (!base || symbols.length === 0) return {};
  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const raw of symbols) {
    const sym = normalizeUsSymbol(raw);
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    uniq.push(sym);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 40) chunks.push(uniq.slice(i, i + 40));
  const merged: Record<string, IncomingQuote> = {};
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = `${base}/quotes?symbols=${encodeURIComponent(chunk.join(','))}`;
        const r = await fetch(url, { cache: 'no-store', signal });
        if (!r.ok) return;
        const payload = (await r.json()) as WorkerQuotesPayload;
        Object.assign(merged, workerRowsToIncoming(payload));
      } catch {
        /* keep last known prices */
      }
    })
  );
  return merged;
}

export function finnhubQuoteToIncoming(symbol: string, payload: unknown): IncomingQuote | null {
  const sym = normalizeUsSymbol(symbol);
  const row = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  const price = Number(row?.c);
  if (!sym || !(price > 0)) return null;
  const change = row?.dp;
  const prev = row?.pc;
  return {
    price,
    change_pct: change != null && change !== '' ? Number(change) : null,
    prev_close: prev != null && prev !== '' ? Number(prev) : null,
    asOfMs: quoteMarketAsOfMs(row?.t),
    source: 'finnhub_rest',
  };
}

export async function fetchFinnhubRestQuotes(
  apiKey: string,
  symbols: string[],
  signal?: AbortSignal
): Promise<Record<string, IncomingQuote>> {
  const key = String(apiKey || '').trim();
  if (!key || symbols.length === 0) return {};
  // Hard cap even if a caller asks for more. Free tier is 60 REST calls/minute.
  const batch = symbols.slice(0, FINNHUB_REST_BATCH);
  const out: Record<string, IncomingQuote> = {};
  await Promise.all(
    batch.map(async (raw) => {
      const sym = normalizeUsSymbol(raw);
      if (!sym) return;
      try {
        const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(sym)}&token=${encodeURIComponent(key)}`;
        const r = await fetch(url, { cache: 'no-store', signal });
        if (!r.ok) return;
        const quote = finnhubQuoteToIncoming(sym, await r.json());
        if (quote) out[sym] = quote;
      } catch {
        /* ignore per-symbol REST errors */
      }
    })
  );
  return out;
}
