import { describe, expect, it } from 'vitest';
import { mergeQuote, type LiveQuoteEntry } from './quoteMerge';
import { FINNHUB_REST_BATCH } from './quoteRefresh';
import {
  fetchPublishedQuoteSnapshot,
  planDisplayedRefresh,
  publicPayloadToIncoming,
  publicQuoteSlotUrl,
  selectFreshestPublicPayload,
  selectGapSymbols,
  slotIdsToFetch,
  type PublicQuotePayload,
} from './publicQuotes';

const NOW = Date.parse('2026-12-28T15:51:42.606Z');

function payload(quotedAt: string, quotes: PublicQuotePayload['quotes'], status = 'ok'): PublicQuotePayload {
  return {
    quoted_at: quotedAt,
    session: 'REGULAR',
    interval_sec: 20,
    status,
    quote_count: Object.keys(quotes || {}).length,
    quotes,
  };
}

const groups = {
  anchors: ['SPY', 'QQQ', 'IWM'],
  picks: ['PNNT', 'XLC', 'PLAY'],
  pool: ['NVDA', 'REAL', 'HRMY', 'DAN', 'QDEL', 'AMPX', 'BBAI'],
  tail: ['AV0'],
};

describe('published 20-second quote slots', () => {
  it('builds immutable slot urls and only fetches slots newer than the cached one', () => {
    expect(publicQuoteSlotUrl(1_798_473_100)).toBe(
      'https://cdn.jsdelivr.net/gh/elvisvans/us-stock-system@live-quotes/slots/1798473100.json'
    );
    expect(publicQuoteSlotUrl(10, 'https://evil.example')).toBe('');
    const latest = 1_798_473_100;
    expect(slotIdsToFetch(latest * 1000 + 5_000, null)).toEqual([
      latest,
      latest - 20,
      latest - 40,
      latest - 60,
      latest - 80,
    ]);
    expect(slotIdsToFetch(latest * 1000 + 5_000, latest - 20)).toEqual([latest]);
    expect(slotIdsToFetch(latest * 1000 + 5_000, latest)).toEqual([]);
  });

  it('keeps the newest fresh slot and drops a stale or kept-previous payload', () => {
    const older = payload('2026-12-28T15:51:02.000Z', { SPY: { price: 100 } });
    const newer = payload('2026-12-28T15:51:42.606263+00:00', { SPY: { price: 101 } });
    const stale = payload('2026-12-28T15:40:00.000Z', { SPY: { price: 90 } });
    const kept = payload('2026-12-28T15:51:42.000Z', { SPY: { price: 99 } }, 'kept_previous');
    expect(selectFreshestPublicPayload([older, stale, kept, newer], NOW)?.quotes?.SPY.price).toBe(101);
    expect(selectFreshestPublicPayload([stale, kept], NOW)).toBeNull();
  });

  it('maps every requested snapshot price and lists only the names that are absent', () => {
    const body = payload('2026-12-28T15:51:42.606263+00:00', {
      SPY: { price: 690.1, change_pct: 0.4, prev_close: 687 },
      XLC: { price: 115.2, change_pct: 1.1 },
      NVDA: { price: 180.5, change_pct: -0.2 },
      BBAI: { price: 4.2, change_pct: 3 },
      SKIP: { price: 1 },
      ZERO: { price: 0 },
    });
    const mapped = publicPayloadToIncoming(body, ['SPY', 'XLC', 'NVDA', 'BBAI', 'PNNT', 'PLAY'], NOW);
    expect(mapped.fresh).toBe(true);
    expect(Object.keys(mapped.quotes).sort()).toEqual(['BBAI', 'NVDA', 'SPY', 'XLC']);
    expect(mapped.quotes.SPY).toMatchObject({ price: 690.1, change_pct: 0.4, source: 'snapshot' });
    expect(mapped.missing).toEqual(['PNNT', 'PLAY']);
    expect(mapped.quotes.SPY.asOfMs).toBe(Date.parse('2026-12-28T15:51:42.606Z'));
  });

  it('refreshes the whole pool from one snapshot and sends only the gaps to Finnhub', () => {
    const quotes: PublicQuotePayload['quotes'] = {
      SPY: { price: 690 },
      QQQ: { price: 600 },
      IWM: { price: 250 },
      XLC: { price: 115 },
      NVDA: { price: 180 },
      BBAI: { price: 4.2 },
    };
    const plan = planDisplayedRefresh({
      groups,
      payload: payload('2026-12-28T15:51:42.606263+00:00', quotes),
      freshWs: ['SPY', 'QQQ'],
      hasWorker: false,
      hasFinnhubKey: true,
      wsLive: true,
      nowMs: NOW,
    });
    expect(Object.keys(plan.snapshotQuotes).sort()).toEqual(['BBAI', 'IWM', 'NVDA', 'QQQ', 'SPY', 'XLC']);
    expect(plan.gapTransport).toBe('finnhub_rest');
    expect(plan.gapSymbols).toEqual(['PNNT', 'PLAY', 'REAL', 'HRMY', 'DAN', 'QDEL', 'AMPX', 'AV0']);
    expect(plan.gapSymbols.length).toBeLessThanOrEqual(FINNHUB_REST_BATCH);
    expect(plan.gapSymbols).not.toContain('SPY');
  });

  it('rotates a large gap without dropping curated picks or exceeding the REST budget', () => {
    const missing = ['PNNT', 'PLAY', ...Array.from({ length: 20 }, (_, i) => `M${i}`)];
    const wide = {
      ...groups,
      picks: ['PNNT', 'PLAY'],
      pool: Array.from({ length: 20 }, (_, i) => `M${i}`),
    };
    const first = selectGapSymbols(wide, missing, FINNHUB_REST_BATCH, 0);
    const second = selectGapSymbols(wide, missing, FINNHUB_REST_BATCH, first.nextCursor);
    expect(first.symbols).toHaveLength(FINNHUB_REST_BATCH);
    expect(first.symbols.slice(0, 2)).toEqual(['PNNT', 'PLAY']);
    expect(second.symbols.slice(0, 2)).toEqual(['PNNT', 'PLAY']);
    expect(first.symbols.slice(2)).not.toEqual(second.symbols.slice(2));
  });

  it('falls back to the short Finnhub pass when the snapshot is too old', () => {
    const plan = planDisplayedRefresh({
      groups,
      payload: payload('2026-12-28T15:00:00.000Z', { SPY: { price: 1 } }),
      hasWorker: false,
      hasFinnhubKey: true,
      wsLive: true,
      freshWs: ['SPY'],
      nowMs: NOW,
    });
    expect(plan.snapshotQuotes).toEqual({});
    expect(plan.gapTransport).toBe('finnhub_rest');
    expect(plan.gapSymbols.length).toBeLessThanOrEqual(FINNHUB_REST_BATCH);
    expect(plan.gapSymbols).not.toContain('SPY');
    expect(plan.gapSymbols).toContain('PNNT');
  });

  it('does not let an older snapshot replace a newer Finnhub tick', () => {
    const live: LiveQuoteEntry = { price: 101.5, change_pct: 0.2, asOfMs: NOW, source: 'finnhub_ws' };
    const mapped = publicPayloadToIncoming(
      payload('2026-12-28T15:51:20.000Z', { SPY: { price: 99 } }),
      ['SPY'],
      NOW
    );
    expect(mergeQuote(live, mapped.quotes.SPY)?.price).toBe(101.5);
    const newer = publicPayloadToIncoming(
      payload('2026-12-28T15:51:50.000Z', { SPY: { price: 102 } }),
      ['SPY'],
      Date.parse('2026-12-28T15:51:55.000Z')
    );
    expect(mergeQuote(live, newer.quotes.SPY)?.price).toBe(102);
  });

  it('chooses the newest slot from the network and ignores a failed slot', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      if (url.endsWith('/1798473100.json')) {
        return new Response(JSON.stringify(payload('2026-12-28T15:51:42.606263+00:00', { QQQ: { price: 600 } })), {
          status: 200,
        });
      }
      return new Response('missing', { status: 404 });
    }) as typeof fetch;
    const snapshot = await fetchPublishedQuoteSnapshot({
      nowMs: NOW,
      fetchImpl,
    });
    expect(snapshot?.slot).toBe(1_798_473_100);
    expect(snapshot?.payload.quotes?.QQQ.price).toBe(600);
    expect(calls.length).toBe(5);
    const again = await fetchPublishedQuoteSnapshot({
      nowMs: NOW,
      cached: snapshot,
      fetchImpl,
    });
    expect(again?.slot).toBe(snapshot?.slot);
    expect(calls.length).toBe(5);
  });
});
