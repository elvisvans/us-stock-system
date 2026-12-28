/**
 * Finnhub's free plan allows 60 REST calls per minute.
 * The public Futu snapshot covers the displayed lists about every 20 seconds.
 * These 8 calls per 10 seconds are only for names that snapshot missed, plus the
 * fallback when the snapshot itself is unavailable.
 */
export const FINNHUB_FREE_REST_PER_MIN = 60;
export const FINNHUB_REST_BUDGET_PER_MIN = 48;
export const LIVE_POLL_MS = 10_000;
export const FINNHUB_REST_BATCH = Math.floor((FINNHUB_REST_BUDGET_PER_MIN * LIVE_POLL_MS) / 60_000);
/** Skip a REST call when this symbol already printed a Finnhub trade inside the window. */
export const WS_FRESH_MS = 30_000;

/** Worker refreshes are not Finnhub REST calls, so a live socket can sweep more names. */
export const WORKER_LIVE_BATCH = 24;

export interface PollGroups {
  anchors: string[];
  picks: string[];
  pool: string[];
  tail: string[];
}

export interface CadenceCursor {
  anchors: number;
  picks: number;
  pool: number;
  tail: number;
}

export const EMPTY_CADENCE_CURSOR: CadenceCursor = {
  anchors: 0,
  picks: 0,
  pool: 0,
  tail: 0,
};

export type PollTransport = 'worker' | 'finnhub_rest' | 'none';

export interface PollTarget {
  transport: PollTransport;
  symbols: string[];
  cursor: CadenceCursor;
}

export function symbolsFreshFromFinnhubWs(
  quotes: Record<string, { source?: string; asOfMs?: number } | undefined>,
  nowMs: number,
  freshForMs: number
): string[] {
  const cutoff = nowMs - Math.max(0, freshForMs);
  const out: string[] = [];
  for (const [sym, quote] of Object.entries(quotes || {})) {
    if (!quote || quote.source !== 'finnhub_ws') continue;
    if (!Number.isFinite(quote.asOfMs) || (quote.asOfMs as number) < cutoff) continue;
    out.push(sym.toUpperCase());
  }
  return out;
}

function takeRotated(
  list: string[],
  cursor: number,
  count: number,
  skip: Set<string>
): { taken: string[]; nextCursor: number } {
  if (!list.length || count <= 0) {
    const next = list.length ? ((cursor % list.length) + list.length) % list.length : 0;
    return { taken: [], nextCursor: next };
  }
  const n = list.length;
  let idx = ((cursor % n) + n) % n;
  const taken: string[] = [];
  let scanned = 0;
  while (taken.length < count && scanned < n) {
    const sym = list[idx];
    idx = (idx + 1) % n;
    scanned += 1;
    if (!sym || skip.has(sym)) continue;
    skip.add(sym);
    taken.push(sym);
  }
  return { taken, nextCursor: idx };
}

/**
 * Short-cadence symbol pick.
 * Quiet curated picks are refreshed every pass, and at least half the batch
 * stays on the screener/pool ring so a long pick list cannot freeze it.
 * Symbols that just printed a Finnhub trade are skipped.
 */
export function selectShortCadenceSymbols(args: {
  groups: PollGroups;
  fresh: Iterable<string>;
  batchSize: number;
  cursor: CadenceCursor;
}): { symbols: string[]; cursor: CadenceCursor } {
  const fresh = new Set(Array.from(args.fresh, (sym) => String(sym).toUpperCase()));
  const skip = new Set(fresh);
  const { groups } = args;
  const batch = args.batchSize;

  if (!Number.isFinite(batch)) {
    const symbols = [...groups.picks, ...groups.anchors, ...groups.pool, ...groups.tail].filter(
      (sym) => !fresh.has(sym)
    );
    return { symbols, cursor: args.cursor };
  }

  const limit = Math.max(0, Math.floor(batch));
  if (limit === 0) return { symbols: [], cursor: args.cursor };

  const poolHasDue = groups.pool.some((sym) => !fresh.has(sym));
  const poolReserve = poolHasDue ? Math.floor(limit / 2) : 0;
  let hotBudget = limit - poolReserve;

  const anchors = takeRotated(groups.anchors, args.cursor.anchors, Math.min(2, hotBudget), skip);
  hotBudget -= anchors.taken.length;
  const picks = takeRotated(groups.picks, args.cursor.picks, hotBudget, skip);
  hotBudget -= picks.taken.length;

  const pool = takeRotated(groups.pool, args.cursor.pool, poolReserve + hotBudget, skip);
  let left = poolReserve + hotBudget - pool.taken.length;
  const tail = takeRotated(groups.tail, args.cursor.tail, left, skip);
  left -= tail.taken.length;
  const morePicks = takeRotated(groups.picks, picks.nextCursor, left, skip);
  left -= morePicks.taken.length;
  const moreAnchors = takeRotated(groups.anchors, anchors.nextCursor, left, skip);

  return {
    symbols: [
      ...anchors.taken,
      ...picks.taken,
      ...morePicks.taken,
      ...pool.taken,
      ...tail.taken,
      ...moreAnchors.taken,
    ],
    cursor: {
      anchors: moreAnchors.taken.length ? moreAnchors.nextCursor : anchors.nextCursor,
      picks: morePicks.taken.length ? morePicks.nextCursor : picks.nextCursor,
      pool: pool.nextCursor,
      tail: tail.nextCursor,
    },
  };
}

export function resolvePollTarget(args: {
  groups: PollGroups;
  fresh: Iterable<string>;
  cursor: CadenceCursor;
  hasWorker: boolean;
  hasFinnhubKey: boolean;
  wsLive: boolean;
}): PollTarget {
  if (!args.hasWorker && !args.hasFinnhubKey) {
    return { transport: 'none', symbols: [], cursor: args.cursor };
  }
  const batchSize = args.hasWorker
    ? args.wsLive
      ? WORKER_LIVE_BATCH
      : Number.POSITIVE_INFINITY
    : FINNHUB_REST_BATCH;
  const selected = selectShortCadenceSymbols({
    groups: args.groups,
    fresh: args.wsLive ? args.fresh : [],
    batchSize,
    cursor: args.cursor,
  });
  const transport: PollTransport = args.hasWorker ? 'worker' : 'finnhub_rest';
  return {
    transport: selected.symbols.length ? transport : 'none',
    symbols: selected.symbols,
    cursor: selected.cursor,
  };
}

