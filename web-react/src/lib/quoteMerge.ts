export type QuoteSource = 'finnhub_ws' | 'worker' | 'finnhub_rest' | 'snapshot';

export const SOURCE_RANK: Record<QuoteSource, number> = {
  finnhub_ws: 40,
  worker: 30,
  finnhub_rest: 20,
  snapshot: 10,
};

export interface LiveQuoteEntry {
  price: number;
  change_pct: number | null;
  prev_close?: number | null;
  pre_price?: number | null;
  pre_change_pct?: number | null;
  after_price?: number | null;
  after_change_pct?: number | null;
  overnight_price?: number | null;
  overnight_change_pct?: number | null;
  asOfMs: number;
  source: QuoteSource;
  tickDir?: 'up' | 'down' | '';
  session?: string;
}

export interface IncomingQuote {
  price: number;
  change_pct?: number | null;
  prev_close?: number | null;
  pre_price?: number | null;
  pre_change_pct?: number | null;
  after_price?: number | null;
  after_change_pct?: number | null;
  overnight_price?: number | null;
  overnight_change_pct?: number | null;
  asOfMs: number;
  source: QuoteSource;
  session?: string;
}

export function sourceRank(source: QuoteSource | string | undefined): number {
  if (source && source in SOURCE_RANK) return SOURCE_RANK[source as QuoteSource];
  return 0;
}

/**
 * Freshness & precedence invariant:
 * - A strictly newer timestamp always wins.
 * - An older timestamp never overwrites a newer quote (Finnhub tick cannot be clobbered by a late poll).
 * - Equal timestamps: higher source rank wins; Finnhub WS beats worker/snapshot.
 */
export function shouldAcceptQuote(
  existing: LiveQuoteEntry | undefined,
  incoming: IncomingQuote
): boolean {
  if (!incoming || !(Number(incoming.price) > 0) || !Number.isFinite(incoming.asOfMs)) {
    return false;
  }
  if (!existing || !(Number(existing.price) > 0)) return true;
  if (incoming.asOfMs > existing.asOfMs) return true;
  if (incoming.asOfMs < existing.asOfMs) return false;
  return sourceRank(incoming.source) >= sourceRank(existing.source);
}

export function mergeQuote(
  existing: LiveQuoteEntry | undefined,
  incoming: IncomingQuote
): LiveQuoteEntry | undefined {
  if (!shouldAcceptQuote(existing, incoming)) return existing;
  const price = Number(incoming.price);
  const prevPrice = existing && Number(existing.price) > 0 ? Number(existing.price) : null;
  let tickDir: LiveQuoteEntry['tickDir'] = '';
  if (prevPrice != null) {
    if (price > prevPrice) tickDir = 'up';
    else if (price < prevPrice) tickDir = 'down';
  }
  const prevClose =
    incoming.prev_close != null && Number(incoming.prev_close) > 0
      ? Number(incoming.prev_close)
      : existing?.prev_close ?? null;
  let changePct =
    incoming.change_pct != null && Number.isFinite(Number(incoming.change_pct))
      ? Number(incoming.change_pct)
      : existing?.change_pct ?? null;
  if ((changePct == null || !Number.isFinite(changePct)) && prevClose && prevClose > 0) {
    changePct = ((price / prevClose) - 1) * 100;
  }
  return {
    price,
    change_pct: changePct,
    prev_close: prevClose,
    pre_price: incoming.pre_price ?? existing?.pre_price ?? null,
    pre_change_pct: incoming.pre_change_pct ?? existing?.pre_change_pct ?? null,
    after_price: incoming.after_price ?? existing?.after_price ?? null,
    after_change_pct: incoming.after_change_pct ?? existing?.after_change_pct ?? null,
    overnight_price: incoming.overnight_price ?? existing?.overnight_price ?? null,
    overnight_change_pct: incoming.overnight_change_pct ?? existing?.overnight_change_pct ?? null,
    asOfMs: incoming.asOfMs,
    source: incoming.source,
    tickDir,
    session: incoming.session ?? existing?.session,
  };
}

export function mergeQuoteMap(
  current: Record<string, LiveQuoteEntry>,
  incoming: Record<string, IncomingQuote>
): Record<string, LiveQuoteEntry> {
  let changed = false;
  const next = { ...current };
  for (const [rawSym, quote] of Object.entries(incoming || {})) {
    const sym = String(rawSym || '').toUpperCase();
    if (!sym) continue;
    const merged = mergeQuote(next[sym], quote);
    if (merged && merged !== next[sym]) {
      next[sym] = merged;
      changed = true;
    }
  }
  return changed ? next : current;
}

export interface QuoteStamp {
  asOfMs: number;
  source?: QuoteSource | string;
}

/**
 * A live Finnhub trade tick wins over a poll for that symbol when the poll
 * timestamp is older or equal. A newer poll still passes through, so a name
 * that is subscribed but has not printed a trade can leave the scan price.
 */
export function filterPollAgainstLiveWs(
  incoming: Record<string, IncomingQuote>,
  wsSymbols: Iterable<string>,
  wsLive: boolean,
  existing?: Record<string, QuoteStamp | undefined>
): Record<string, IncomingQuote> {
  if (!wsLive) return incoming;
  const blocked = new Set(Array.from(wsSymbols, (s) => String(s).toUpperCase()));
  if (blocked.size === 0) return incoming;
  const out: Record<string, IncomingQuote> = {};
  for (const [sym, quote] of Object.entries(incoming)) {
    const key = sym.toUpperCase();
    if (!blocked.has(key)) {
      out[sym] = quote;
      continue;
    }
    const prev = existing?.[key];
    if (!prev || prev.source !== 'finnhub_ws' || quote.asOfMs > prev.asOfMs) {
      out[sym] = quote;
    }
  }
  return out;
}
