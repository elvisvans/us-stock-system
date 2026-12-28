import type { TerminalData } from '../types/trading';

export const FINNHUB_WS_SYMBOL_CAP = 50;
/** How often the unpinned socket slots move through the screener pool. */
export const WS_POOL_ROTATE_MS = 15_000;

const CORE_SYMBOLS = ['SPY', 'QQQ', 'IWM', 'DIA', 'QQQE', 'RSP', 'HYG', 'IEF'];

const CRYPTO_SKIP = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'USDT', 'BTCUSDT']);

export function normalizeUsSymbol(raw: unknown): string {
  const sym = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9.\-]/g, '');
  if (!sym || CRYPTO_SKIP.has(sym)) return '';
  if (sym.length > 8) return '';
  return sym;
}

function pushUnique(out: string[], seen: Set<string>, raw: unknown) {
  const sym = normalizeUsSymbol(raw);
  if (!sym || seen.has(sym)) return;
  seen.add(sym);
  out.push(sym);
}

function collectFromItems(out: string[], seen: Set<string>, items: unknown) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    pushUnique(out, seen, rec.symbol);
    if (Array.isArray(rec.tickers) && rec.tickers[0]) pushUnique(out, seen, rec.tickers[0]);
  }
}

export interface SymbolCollectInput {
  data: TerminalData;
  watchlist?: string[];
  openTradeSymbols?: string[];
  activeTab?: string;
}

export interface DisplaySymbolPlan {
  /** Core tape, watchlist, and open trades. These stay on the WebSocket. */
  anchors: string[];
  /** Curated picks and the other buy-idea cards (今日精選). */
  picks: string[];
  /** Screener and pulse pools: ETF rankings, VCP, smallcap movers, fresh scans. */
  pool: string[];
  /** Long tail that must not crowd the 50-symbol socket ahead of the active pool. */
  tail: string[];
  all: string[];
}

function listSymbols(items: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  collectFromItems(out, seen, items);
  return out;
}

function freshScanSymbols(data: TerminalData): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const fresh = data.smallcap_scan?.fresh_scans;
  if (fresh && typeof fresh === 'object') {
    for (const kind of ['premarket', 'afterhours', 'overnight'] as const) {
      collectFromItems(out, seen, fresh[kind]?.items);
    }
  }
  return out;
}

/** One name from each pool list per pass, so the socket cap is not all ETFs. */
function interleave(lists: string[][], seen: Set<string>): string[] {
  const out: string[] = [];
  const cursors = lists.map(() => 0);
  let added = true;
  while (added) {
    added = false;
    for (let i = 0; i < lists.length; i += 1) {
      const list = lists[i];
      while (cursors[i] < list.length) {
        const sym = normalizeUsSymbol(list[cursors[i]]);
        cursors[i] += 1;
        if (!sym || seen.has(sym)) continue;
        seen.add(sym);
        out.push(sym);
        added = true;
        break;
      }
    }
  }
  return out;
}

function poolListsForTab(data: TerminalData, activeTab: string | undefined): string[][] {
  const etf = listSymbols(data.etf_scan?.rankings);
  const vcp = listSymbols(data.vcp_scan?.candidates);
  const smallcap = listSymbols(data.smallcap_scan?.movers);
  const fresh = freshScanSymbols(data);
  if (activeTab === 'pulse') return [fresh, smallcap, vcp, etf];
  return [etf, vcp, smallcap, fresh];
}

/**
 * Deterministic priority for the Finnhub 50-symbol WebSocket cap:
 * core tape, watchlist, and open trades, then curated picks, then the active
 * pool (interleaved across ETF / VCP / smallcap / pulse). Avoid-lists and
 * RS-early names stay behind the pool so they cannot fill the cap alone.
 */
export function planDisplayedSymbols(input: SymbolCollectInput): DisplaySymbolPlan {
  const seen = new Set<string>();
  const anchors: string[] = [];
  const picks: string[] = [];
  const tail: string[] = [];
  const data = input.data;

  for (const sym of CORE_SYMBOLS) pushUnique(anchors, seen, sym);
  for (const sym of input.watchlist || []) pushUnique(anchors, seen, sym);
  for (const sym of input.openTradeSymbols || []) pushUnique(anchors, seen, sym);

  const bo = data.buy_opportunities || {};
  collectFromItems(picks, seen, bo.top_picks);
  collectFromItems(picks, seen, bo.vcp_buys);
  collectFromItems(picks, seen, bo.etf_buys);
  collectFromItems(picks, seen, bo.pullback_buys);
  collectFromItems(picks, seen, bo.smallcap_buys);

  const pool = interleave(poolListsForTab(data, input.activeTab), seen);

  collectFromItems(tail, seen, bo.rs_early_leaders);
  collectFromItems(tail, seen, bo.avoid_traps);

  return {
    anchors,
    picks,
    pool,
    tail,
    all: [...anchors, ...picks, ...pool, ...tail],
  };
}

export function collectDisplayedSymbols(input: SymbolCollectInput): string[] {
  return planDisplayedSymbols(input).all;
}

/**
 * WebSocket set for the free-tier 50-symbol cap.
 * Core tape, watchlist, open trades, and curated picks stay subscribed.
 * The remaining slots are a window onto the pool (then the avoid/RS tail)
 * so the screener rotates onto the live tape instead of being stuck behind it.
 */
export function selectWsSymbols(args: {
  anchors: string[];
  picks: string[];
  pool: string[];
  tail: string[];
  cap?: number;
  cursor?: number;
}): { symbols: string[]; nextCursor: number } {
  const cap = Math.max(0, Math.floor(args.cap ?? FINNHUB_WS_SYMBOL_CAP));
  const seen = new Set<string>();
  const pinned: string[] = [];
  for (const raw of [...args.anchors, ...args.picks]) {
    const sym = normalizeUsSymbol(raw);
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    pinned.push(sym);
    if (pinned.length >= cap) return { symbols: pinned.slice(0, cap), nextCursor: 0 };
  }
  const ring: string[] = [];
  for (const raw of [...args.pool, ...args.tail]) {
    const sym = normalizeUsSymbol(raw);
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    ring.push(sym);
  }
  const slots = cap - pinned.length;
  if (!ring.length || slots <= 0) return { symbols: pinned, nextCursor: 0 };
  const start = ((args.cursor ?? 0) % ring.length + ring.length) % ring.length;
  const window: string[] = [];
  const count = Math.min(slots, ring.length);
  for (let i = 0; i < count; i += 1) window.push(ring[(start + i) % ring.length]);
  const nextCursor = ring.length <= slots ? 0 : (start + count) % ring.length;
  return { symbols: [...pinned, ...window], nextCursor };
}

export function splitWsAndPollSymbols(
  symbols: string[],
  cap: number = FINNHUB_WS_SYMBOL_CAP
): { ws: string[]; overflow: string[] } {
  const limit = Math.max(0, Math.floor(cap));
  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const raw of symbols) {
    const sym = normalizeUsSymbol(raw);
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    uniq.push(sym);
  }
  return { ws: uniq.slice(0, limit), overflow: uniq.slice(limit) };
}
