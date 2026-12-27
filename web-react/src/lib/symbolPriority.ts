import type { TerminalData } from '../types/trading';

export const FINNHUB_WS_SYMBOL_CAP = 50;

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

/**
 * Deterministic priority for the Finnhub 50-symbol WebSocket cap:
 * core tape → watchlist → open trades → buy ideas → active-tab lists → remaining displayed names.
 */
export function collectDisplayedSymbols(input: SymbolCollectInput): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const data = input.data;

  for (const sym of CORE_SYMBOLS) pushUnique(out, seen, sym);
  for (const sym of input.watchlist || []) pushUnique(out, seen, sym);
  for (const sym of input.openTradeSymbols || []) pushUnique(out, seen, sym);

  const bo = data.buy_opportunities || {};
  collectFromItems(out, seen, bo.top_picks);
  collectFromItems(out, seen, bo.vcp_buys);
  collectFromItems(out, seen, bo.etf_buys);
  collectFromItems(out, seen, bo.pullback_buys);
  collectFromItems(out, seen, bo.smallcap_buys);
  collectFromItems(out, seen, bo.avoid_traps);
  collectFromItems(out, seen, bo.rs_early_leaders);

  const tab = input.activeTab || 'brief';
  if (tab === 'screener' || tab === 'pulse') {
    collectFromItems(out, seen, data.vcp_scan?.candidates);
    collectFromItems(out, seen, data.etf_scan?.rankings);
    collectFromItems(out, seen, data.smallcap_scan?.movers);
  } else {
    collectFromItems(out, seen, data.etf_scan?.rankings);
    collectFromItems(out, seen, data.vcp_scan?.candidates);
    collectFromItems(out, seen, data.smallcap_scan?.movers);
  }

  const fresh = data.smallcap_scan?.fresh_scans;
  if (fresh && typeof fresh === 'object') {
    for (const kind of ['premarket', 'afterhours', 'overnight']) {
      collectFromItems(out, seen, fresh[kind]?.items);
    }
  }

  return out;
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
