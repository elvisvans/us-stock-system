import type { TerminalData } from '../types/trading';
import type { LiveQuoteEntry } from './quoteMerge';

export type { LiveQuoteEntry };

function patchPriceItem<T extends Record<string, any>>(
  item: T,
  quotes: Record<string, LiveQuoteEntry>,
  chgField: 'ret_1d' | 'change_pct' = 'ret_1d'
): T {
  const sym = String(item?.symbol || '').toUpperCase();
  const q = sym ? quotes[sym] : undefined;
  if (!q || !(Number(q.price) > 0)) return item;
  const next: Record<string, any> = { ...item, price: Number(q.price) };
  if (q.change_pct != null && Number.isFinite(Number(q.change_pct))) {
    next[chgField] = Number(q.change_pct);
  }
  return next as T;
}

/**
 * Overlay live quotes onto the latest scan snapshot so every displayed stock
 * price, trade-plan needle, and market-width card uses the freshest tick.
 */
export function applyLiveQuotesToData(
  data: TerminalData,
  quotes: Record<string, LiveQuoteEntry>
): TerminalData {
  if (!quotes || Object.keys(quotes).length === 0) return data;

  const etf_scan = data.etf_scan
    ? {
        ...data.etf_scan,
        rankings: Array.isArray(data.etf_scan.rankings)
          ? data.etf_scan.rankings.map((r: any) => patchPriceItem(r, quotes, 'ret_1d'))
          : data.etf_scan.rankings,
      }
    : data.etf_scan;

  const vcp_scan = data.vcp_scan
    ? {
        ...data.vcp_scan,
        candidates: Array.isArray(data.vcp_scan.candidates)
          ? data.vcp_scan.candidates.map((c: any) => patchPriceItem(c, quotes, 'ret_1d'))
          : data.vcp_scan.candidates,
      }
    : data.vcp_scan;

  const bo = data.buy_opportunities;
  const buy_opportunities = bo
    ? {
        ...bo,
        top_picks: Array.isArray(bo.top_picks)
          ? bo.top_picks.map((p: any) => patchPriceItem(p, quotes, 'ret_1d'))
          : bo.top_picks,
        etf_buys: Array.isArray(bo.etf_buys)
          ? bo.etf_buys.map((p: any) => patchPriceItem(p, quotes, 'ret_1d'))
          : bo.etf_buys,
        vcp_buys: Array.isArray(bo.vcp_buys)
          ? bo.vcp_buys.map((p: any) => patchPriceItem(p, quotes, 'ret_1d'))
          : bo.vcp_buys,
        pullback_buys: Array.isArray(bo.pullback_buys)
          ? bo.pullback_buys.map((p: any) => patchPriceItem(p, quotes, 'ret_1d'))
          : bo.pullback_buys,
        smallcap_buys: Array.isArray(bo.smallcap_buys)
          ? bo.smallcap_buys.map((p: any) => patchPriceItem(p, quotes, 'ret_1d'))
          : bo.smallcap_buys,
        avoid_traps: Array.isArray(bo.avoid_traps)
          ? bo.avoid_traps.map((t: any) => patchPriceItem(t, quotes, 'ret_1d'))
          : bo.avoid_traps,
      }
    : bo;

  const sc = data.smallcap_scan;
  let smallcap_scan = sc;
  if (sc) {
    const fresh = sc.fresh_scans ? { ...sc.fresh_scans } : undefined;
    if (fresh) {
      for (const kind of ['overnight', 'premarket', 'afterhours'] as const) {
        if (Array.isArray(fresh[kind]?.items)) {
          fresh[kind] = {
            ...fresh[kind],
            items: fresh[kind].items.map((it: any) => {
              const sym = String(it.symbol || (it.tickers && it.tickers[0]) || '').toUpperCase();
              const q = sym ? quotes[sym] : undefined;
              if (!q) return it;
              if (kind === 'overnight' && Number(q.overnight_price) > 0) {
                return {
                  ...it,
                  overnight_price: Number(q.overnight_price),
                  overnight_change_ratio:
                    q.overnight_change_pct != null ? Number(q.overnight_change_pct) : it.overnight_change_ratio,
                };
              }
              if (kind === 'premarket' && Number(q.pre_price) > 0) {
                return {
                  ...it,
                  price: Number(q.pre_price),
                  change_pct: q.pre_change_pct != null ? Number(q.pre_change_pct) : it.change_pct,
                };
              }
              if (kind === 'afterhours' && Number(q.after_price) > 0) {
                return {
                  ...it,
                  price: Number(q.after_price),
                  change_pct: q.after_change_pct != null ? Number(q.after_change_pct) : it.change_pct,
                };
              }
              return patchPriceItem(it, quotes, 'change_pct');
            }),
          };
        }
      }
    }
    smallcap_scan = {
      ...sc,
      movers: Array.isArray(sc.movers)
        ? sc.movers.map((m: any) => patchPriceItem(m, quotes, 'change_pct'))
        : sc.movers,
      fresh_scans: fresh ?? sc.fresh_scans,
    };
  }

  return {
    ...data,
    etf_scan,
    vcp_scan,
    buy_opportunities,
    smallcap_scan,
  };
}
