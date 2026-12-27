import type { IncomingQuote } from './quoteMerge';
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

function asOfMsFromRow(row: WorkerQuoteRow, payloadTs?: string): number {
  if (row.market_time != null && Number(row.market_time) > 0) {
    const t = Number(row.market_time);
    return t < 1e12 ? t * 1000 : t;
  }
  if (row.quoted_at) {
    const ms = Date.parse(row.quoted_at);
    if (Number.isFinite(ms)) return ms;
  }
  if (payloadTs) {
    const ms = Date.parse(payloadTs);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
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
      asOfMs: asOfMsFromRow(row, payload?.ts),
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

export async function fetchFinnhubRestQuotes(
  apiKey: string,
  symbols: string[],
  signal?: AbortSignal
): Promise<Record<string, IncomingQuote>> {
  const key = String(apiKey || '').trim();
  if (!key || symbols.length === 0) return {};
  const batch = symbols.slice(0, 20);
  const out: Record<string, IncomingQuote> = {};
  await Promise.all(
    batch.map(async (raw) => {
      const sym = normalizeUsSymbol(raw);
      if (!sym) return;
      try {
        const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(sym)}&token=${encodeURIComponent(key)}`;
        const r = await fetch(url, { cache: 'no-store', signal });
        if (!r.ok) return;
        const q = await r.json();
        const price = Number(q?.c);
        if (!(price > 0)) return;
        const asOfMs = Number(q?.t) > 0 ? Number(q.t) * 1000 : Date.now();
        out[sym] = {
          price,
          change_pct: q?.dp != null ? Number(q.dp) : null,
          prev_close: q?.pc != null ? Number(q.pc) : null,
          asOfMs,
          source: 'finnhub_rest',
        };
      } catch {
        /* ignore per-symbol REST errors */
      }
    })
  );
  return out;
}
