import type { TerminalData } from '../types/trading';
import { parsePositiveNumber } from './tradeRecord';

export interface SymbolPlanQuote {
  price: number | null;
  entry: number | null;
  stop: number | null;
  target1r: number | null;
  target2r: number | null;
}

function firstPositive(...values: unknown[]): number | null {
  for (const value of values) {
    const n = parsePositiveNumber(value);
    if (n != null) return n;
  }
  return null;
}

export function lookupSymbolPlan(
  data: TerminalData | null | undefined,
  symbolRaw: string,
  livePrice?: number | null
): SymbolPlanQuote {
  const symbol = String(symbolRaw || '')
    .trim()
    .toUpperCase();
  const empty: SymbolPlanQuote = {
    price: parsePositiveNumber(livePrice),
    entry: null,
    stop: null,
    target1r: null,
    target2r: null,
  };
  if (!symbol) return empty;

  const lists: any[][] = [];
  const bo = data?.buy_opportunities || {};
  lists.push(bo.top_picks || [], bo.pullback_buys || [], bo.vcp_buys || [], bo.etf_buys || [], bo.smallcap_buys || []);
  lists.push(data?.vcp_scan?.candidates || [], data?.vcp_scan?.pullback_candidates || []);
  lists.push(data?.smallcap_scan?.movers || []);
  lists.push(data?.etf_scan?.rankings || []);

  let found: any = null;
  for (const list of lists) {
    found = list.find((row) => String(row?.symbol || '').toUpperCase() === symbol);
    if (found) break;
  }

  const price = firstPositive(livePrice, found?.price);
  const entry = firstPositive(found?.entry_price, found?.pivot_buy, found?.pullback_setup?.entry_price, price);
  const stop = firstPositive(found?.stop_price, found?.suggested_stop, found?.pullback_setup?.stop_price);
  const target1r = firstPositive(found?.target_1r);
  const target2r = firstPositive(found?.target_2r);

  return { price, entry, stop, target1r, target2r };
}
