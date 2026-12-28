import type { IncomingQuote } from './quoteMerge';
import {
  EMPTY_CADENCE_CURSOR,
  FINNHUB_REST_BATCH,
  resolvePollTarget,
  type CadenceCursor,
  type PollGroups,
  type PollTransport,
} from './quoteRefresh';
import { normalizeUsSymbol } from './symbolPriority';

/** Same publisher cadence as the public live-quotes branch. */
export const PUBLIC_QUOTE_SLOT_SEC = 20;
export const PUBLIC_QUOTE_MAX_AGE_MS = 90_000;
export const PUBLIC_QUOTE_LOOKBACK = 5;
export const PUBLIC_QUOTE_REPO = 'elvisvans/us-stock-system';

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface PublicQuoteRow {
  price?: number;
  change_pct?: number | null;
  session?: string;
  prev_close?: number | null;
  pre_price?: number | null;
  pre_change_pct?: number | null;
  after_price?: number | null;
  after_change_pct?: number | null;
  overnight_price?: number | null;
  overnight_change_pct?: number | null;
}

export interface PublicQuotePayload {
  quoted_at?: string;
  updated_at?: string;
  session?: string;
  interval_sec?: number;
  status?: string;
  quote_count?: number;
  quotes?: Record<string, PublicQuoteRow>;
}

export interface CachedPublicSnapshot {
  slot: number;
  payload: PublicQuotePayload;
}

export interface PublicQuoteMap {
  quotes: Record<string, IncomingQuote>;
  missing: string[];
  quotedAtMs: number;
  fresh: boolean;
}

export interface DisplayedRefreshPlan {
  snapshotQuotes: Record<string, IncomingQuote>;
  gapSymbols: string[];
  gapTransport: PollTransport;
  cursor: CadenceCursor;
  gapCursor: number;
}

function finiteNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function positive(value: unknown): number | null {
  const n = finiteNumber(value);
  return n != null && n > 0 ? n : null;
}

export function publicQuoteSlotUrl(slot: number, repo: string = PUBLIC_QUOTE_REPO): string {
  if (!REPO_RE.test(repo) || !Number.isFinite(slot) || slot <= 0) return '';
  return `https://cdn.jsdelivr.net/gh/${repo}@live-quotes/slots/${Math.floor(slot)}.json`;
}

export function currentPublicQuoteSlot(nowMs: number): number {
  return Math.floor(nowMs / 1000 / PUBLIC_QUOTE_SLOT_SEC) * PUBLIC_QUOTE_SLOT_SEC;
}

/** Slot files are immutable. Only ask for ids newer than the one already in hand. */
export function slotIdsToFetch(nowMs: number, haveSlot: number | null, lookback = PUBLIC_QUOTE_LOOKBACK): number[] {
  const latest = currentPublicQuoteSlot(nowMs);
  const ids: number[] = [];
  const span = Math.max(1, Math.floor(lookback));
  for (let i = 0; i < span; i += 1) {
    const id = latest - i * PUBLIC_QUOTE_SLOT_SEC;
    if (id <= 0) continue;
    if (haveSlot != null && id <= haveSlot) continue;
    ids.push(id);
  }
  return ids;
}

export function parseQuotedAt(raw: unknown): number {
  const text = String(raw ?? '').trim();
  if (!text) return 0;
  const normalized = text.replace(/\.(\d{3})\d+/, '.$1');
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function quotedAtMs(payload: PublicQuotePayload | null | undefined): number {
  if (!payload) return 0;
  return parseQuotedAt(payload.quoted_at) || parseQuotedAt(payload.updated_at);
}

export function isFreshPublicPayload(
  payload: PublicQuotePayload | null | undefined,
  nowMs: number,
  maxAgeMs = PUBLIC_QUOTE_MAX_AGE_MS
): boolean {
  const at = quotedAtMs(payload);
  if (!at) return false;
  if (payload?.status === 'kept_previous') return false;
  if (nowMs - at > maxAgeMs) return false;
  if (at - nowMs > 120_000) return false;
  return Boolean(payload?.quotes && typeof payload.quotes === 'object');
}

export function selectFreshestPublicPayload(
  payloads: Array<PublicQuotePayload | null | undefined>,
  nowMs: number,
  maxAgeMs = PUBLIC_QUOTE_MAX_AGE_MS
): PublicQuotePayload | null {
  let best: PublicQuotePayload | null = null;
  let bestAt = 0;
  for (const payload of payloads) {
    if (!isFreshPublicPayload(payload, nowMs, maxAgeMs)) continue;
    const at = quotedAtMs(payload);
    if (!best || at >= bestAt) {
      best = payload as PublicQuotePayload;
      bestAt = at;
    }
  }
  return best;
}

/**
 * Map a published Futu snapshot onto the symbols on screen.
 * Prices come only from the payload. Names it does not contain are listed as missing.
 */
export function publicPayloadToIncoming(
  payload: PublicQuotePayload | null | undefined,
  wanted: Iterable<string>,
  nowMs: number
): PublicQuoteMap {
  const symbols: string[] = [];
  const seen = new Set<string>();
  for (const raw of wanted) {
    const sym = normalizeUsSymbol(raw);
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    symbols.push(sym);
  }
  if (!isFreshPublicPayload(payload, nowMs)) {
    return { quotes: {}, missing: symbols, quotedAtMs: 0, fresh: false };
  }
  const at = quotedAtMs(payload);
  const sourceQuotes = payload?.quotes || {};
  const quotes: Record<string, IncomingQuote> = {};
  const have = new Set<string>();
  for (const [raw, row] of Object.entries(sourceQuotes)) {
    const sym = normalizeUsSymbol(raw);
    if (!sym || !seen.has(sym) || !row) continue;
    const price = positive(row.price);
    if (price == null) continue;
    quotes[sym] = {
      price,
      change_pct: finiteNumber(row.change_pct),
      prev_close: positive(row.prev_close),
      pre_price: positive(row.pre_price),
      pre_change_pct: finiteNumber(row.pre_change_pct),
      after_price: positive(row.after_price),
      after_change_pct: finiteNumber(row.after_change_pct),
      overnight_price: positive(row.overnight_price),
      overnight_change_pct: finiteNumber(row.overnight_change_pct),
      asOfMs: at,
      source: 'snapshot',
      session: row.session || payload?.session,
    };
    have.add(sym);
  }
  return {
    quotes,
    missing: symbols.filter((sym) => !have.has(sym)),
    quotedAtMs: at,
    fresh: true,
  };
}

/**
 * Names the snapshot did not cover. Curated picks are refreshed every pass.
 * The rest of the gap rotates inside the Finnhub budget.
 */
export function selectGapSymbols(
  groups: PollGroups,
  missing: Iterable<string>,
  limit: number,
  cursor = 0
): { symbols: string[]; nextCursor: number } {
  const missingSet = new Set(Array.from(missing, (sym) => normalizeUsSymbol(sym)).filter(Boolean));
  const picks: string[] = [];
  const rest: string[] = [];
  const seen = new Set<string>();
  const push = (bucket: string[], sym: string) => {
    if (!missingSet.has(sym) || seen.has(sym)) return;
    seen.add(sym);
    bucket.push(sym);
  };
  for (const sym of groups.picks) push(picks, normalizeUsSymbol(sym));
  for (const sym of [...groups.pool, ...groups.anchors, ...groups.tail]) push(rest, normalizeUsSymbol(sym));
  const ordered = [...picks, ...rest];
  if (!ordered.length || limit <= 0) return { symbols: [], nextCursor: 0 };
  if (!Number.isFinite(limit) || ordered.length <= limit) return { symbols: ordered, nextCursor: 0 };

  const roomForPicks = Math.min(picks.length, Math.floor(limit));
  if (picks.length > limit) {
    const start = ((cursor % picks.length) + picks.length) % picks.length;
    const symbols = Array.from({ length: limit }, (_, i) => picks[(start + i) % picks.length]);
    return { symbols, nextCursor: (start + limit) % picks.length };
  }
  const symbols = picks.slice(0, roomForPicks);
  const room = limit - symbols.length;
  if (!rest.length || room <= 0) return { symbols, nextCursor: 0 };
  const start = ((cursor % rest.length) + rest.length) % rest.length;
  for (let i = 0; i < room && i < rest.length; i += 1) symbols.push(rest[(start + i) % rest.length]);
  const nextCursor = rest.length <= room ? 0 : (start + room) % rest.length;
  return { symbols, nextCursor };
}

/**
 * One refresh plan for the lists on screen.
 * A fresh public snapshot updates every displayed name it actually quotes.
 * Finnhub or the Worker is used only for the names that snapshot missed.
 */
export function planDisplayedRefresh(args: {
  groups: PollGroups;
  payload: PublicQuotePayload | null | undefined;
  freshWs?: Iterable<string>;
  hasWorker: boolean;
  hasFinnhubKey: boolean;
  wsLive: boolean;
  nowMs: number;
  cursor?: CadenceCursor;
  gapCursor?: number;
}): DisplayedRefreshPlan {
  const groups = args.groups;
  const displayed = [...groups.anchors, ...groups.picks, ...groups.pool, ...groups.tail];
  const mapped = publicPayloadToIncoming(args.payload, displayed, args.nowMs);
  const cursor = args.cursor ?? EMPTY_CADENCE_CURSOR;
  if (!mapped.fresh) {
    const target = resolvePollTarget({
      groups,
      fresh: args.wsLive ? args.freshWs || [] : [],
      cursor,
      hasWorker: args.hasWorker,
      hasFinnhubKey: args.hasFinnhubKey,
      wsLive: args.wsLive,
    });
    return {
      snapshotQuotes: {},
      gapSymbols: target.symbols,
      gapTransport: target.transport,
      cursor: target.cursor,
      gapCursor: args.gapCursor ?? 0,
    };
  }

  const fresh = new Set(Array.from(args.freshWs || [], (sym) => normalizeUsSymbol(sym)).filter(Boolean));
  const missing = mapped.missing.filter((sym) => !fresh.has(sym));
  const limit = args.hasWorker ? Number.POSITIVE_INFINITY : args.hasFinnhubKey ? FINNHUB_REST_BATCH : 0;
  const gap = selectGapSymbols(groups, missing, limit, args.gapCursor ?? 0);
  let gapTransport: PollTransport = 'none';
  if (gap.symbols.length && args.hasWorker) gapTransport = 'worker';
  else if (gap.symbols.length && args.hasFinnhubKey) gapTransport = 'finnhub_rest';
  return {
    snapshotQuotes: mapped.quotes,
    gapSymbols: gapTransport === 'none' ? [] : gap.symbols,
    gapTransport,
    cursor,
    gapCursor: gap.nextCursor,
  };
}

async function readSlot(
  slot: number,
  repo: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal
): Promise<PublicQuotePayload | null> {
  const url = publicQuoteSlotUrl(slot, repo);
  if (!url) return null;
  try {
    const response = await fetchImpl(url, { cache: 'no-store', signal });
    if (!response.ok) return null;
    const payload = (await response.json()) as PublicQuotePayload;
    if (!payload || typeof payload !== 'object' || !payload.quotes) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function fetchPublishedQuoteSnapshot(opts: {
  cached?: CachedPublicSnapshot | null;
  nowMs?: number;
  repo?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
} = {}): Promise<CachedPublicSnapshot | null> {
  const nowMs = opts.nowMs ?? Date.now();
  const repo = opts.repo || PUBLIC_QUOTE_REPO;
  const fetchImpl = opts.fetchImpl || fetch;
  const cached = opts.cached && isFreshPublicPayload(opts.cached.payload, nowMs) ? opts.cached : null;
  const ids = slotIdsToFetch(nowMs, cached ? cached.slot : null);
  if (!ids.length) return cached;
  const loaded = await Promise.all(
    ids.map(async (slot) => ({ slot, payload: await readSlot(slot, repo, fetchImpl, opts.signal) }))
  );
  const candidates: PublicQuotePayload[] = [];
  if (cached) candidates.push(cached.payload);
  for (const row of loaded) {
    if (row.payload) candidates.push(row.payload);
  }
  const best = selectFreshestPublicPayload(candidates, nowMs);
  if (!best) return null;
  const match = loaded.find((row) => row.payload === best);
  const slot = match ? match.slot : cached?.slot || currentPublicQuoteSlot(quotedAtMs(best));
  return { slot, payload: best };
}
