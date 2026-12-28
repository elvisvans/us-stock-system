import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeUsMarketSession } from './marketSession';
import {
  filterPollAgainstLiveWs,
  mergeQuote,
  mergeQuoteMap,
  shouldAcceptQuote,
  type LiveQuoteEntry,
} from './quoteMerge';
import { nextBackoffMs } from './reconnectBackoff';
import {
  EMPTY_CADENCE_CURSOR,
  FINNHUB_FREE_REST_PER_MIN,
  FINNHUB_REST_BATCH,
  FINNHUB_REST_BUDGET_PER_MIN,
  LIVE_POLL_MS,
  resolvePollTarget,
  selectShortCadenceSymbols,
} from './quoteRefresh';
import {
  FINNHUB_KEY_STORAGE,
  DEFAULT_FINNHUB_KEY,
  loadQuoteSettings,
  sanitizeFinnhubKey,
  sanitizeWorkerUrl,
  saveQuoteSettings,
} from './quoteSettings';
import {
  collectDisplayedSymbols,
  planDisplayedSymbols,
  selectWsSymbols,
  splitWsAndPollSymbols,
} from './symbolPriority';
import { parseFinnhubTradeMessage } from './finnhubSocket';
import { resolveQuoteStatus } from './quoteStatus';
import { finnhubQuoteToIncoming, workerRowsToIncoming } from './workerQuotes';
import type { TerminalData } from '../types/trading';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}

describe('US Eastern market-session detection', () => {
  it('detects regular hours on a winter weekday', () => {
    // 2026-01-15 15:00 UTC = 10:00 EST
    const session = computeUsMarketSession(new Date('2026-01-15T15:00:00Z'));
    expect(session.code).toBe('REGULAR');
    expect(session.minutesEt).toBe(10 * 60);
  });

  it('detects pre-market and after-hours boundaries', () => {
    expect(computeUsMarketSession(new Date('2026-01-15T09:00:00Z')).code).toBe('PRE'); // 04:00 EST
    expect(computeUsMarketSession(new Date('2026-01-15T14:29:00Z')).code).toBe('PRE'); // 09:29 EST
    expect(computeUsMarketSession(new Date('2026-01-15T14:30:00Z')).code).toBe('REGULAR'); // 09:30 EST
    expect(computeUsMarketSession(new Date('2026-01-15T21:00:00Z')).code).toBe('POST'); // 16:00 EST
    expect(computeUsMarketSession(new Date('2026-01-16T01:00:00Z')).code).toBe('OVERNIGHT'); // 20:00 EST
  });

  it('treats weekends as closed', () => {
    expect(computeUsMarketSession(new Date('2026-01-17T15:00:00Z')).code).toBe('CLOSED');
  });

  it('handles the 2026 spring-forward DST transition', () => {
    // US DST starts 2026-03-08. 14:30 UTC is 09:30 EST before the jump date,
    // and 10:30 EDT on 2026-03-09.
    const before = computeUsMarketSession(new Date('2026-03-06T14:30:00Z'));
    expect(before.code).toBe('REGULAR');
    expect(before.minutesEt).toBe(9 * 60 + 30);

    const afterOpen = computeUsMarketSession(new Date('2026-03-09T13:30:00Z'));
    expect(afterOpen.code).toBe('REGULAR');
    expect(afterOpen.minutesEt).toBe(9 * 60 + 30);

    const stillPre = computeUsMarketSession(new Date('2026-03-09T13:29:00Z'));
    expect(stillPre.code).toBe('PRE');
  });

  it('handles the 2026 fall-back DST transition', () => {
    // DST ends 2026-11-01. On 2026-11-02, 14:30 UTC = 09:30 EST.
    const open = computeUsMarketSession(new Date('2026-11-02T14:30:00Z'));
    expect(open.code).toBe('REGULAR');
    expect(open.minutesEt).toBe(9 * 60 + 30);

    const pre = computeUsMarketSession(new Date('2026-11-02T14:29:00Z'));
    expect(pre.code).toBe('PRE');
  });
});

describe('50-symbol prioritization cap', () => {
  it('keeps core, watchlist, and buy ideas ahead of the long tail and never exceeds 50', () => {
    const rankings = Array.from({ length: 80 }, (_, i) => ({ symbol: `T${String(i).padStart(2, '0')}` }));
    const data = {
      etf_scan: { rankings },
      vcp_scan: { candidates: [{ symbol: 'NVDA' }] },
      buy_opportunities: { top_picks: [{ symbol: 'PLTR' }] },
      smallcap_scan: null,
      manifest: null,
      macro_desk: null,
      signal_ledger: null,
      scan_history: [],
      dataSourceLabel: 'test',
    } as TerminalData;
    const displayed = collectDisplayedSymbols({
      data,
      watchlist: ['DUOL'],
      openTradeSymbols: ['AMD'],
    });
    const { ws, overflow } = splitWsAndPollSymbols(displayed);
    expect(ws).toHaveLength(50);
    expect(overflow.length).toBeGreaterThan(0);
    expect(ws.slice(0, 4)).toEqual(['SPY', 'QQQ', 'IWM', 'DIA']);
    expect(ws).toContain('DUOL');
    expect(ws).toContain('AMD');
    expect(ws).toContain('PLTR');
    expect(new Set(ws).size).toBe(50);
    expect(ws.filter((s) => overflow.includes(s))).toHaveLength(0);
  });

  it('is deterministic for the same input', () => {
    const symbols = ['ZZZ', 'SPY', 'AAA', 'SPY', 'QQQ'];
    expect(splitWsAndPollSymbols(symbols, 3)).toEqual(splitWsAndPollSymbols(symbols, 3));
  });

  it('keeps curated picks and the active pool inside the websocket cap ahead of the avoid tail', () => {
    const avoid = Array.from({ length: 40 }, (_, i) => ({ symbol: `AV${i}` }));
    const rankings = Array.from({ length: 80 }, (_, i) => ({ symbol: `E${i}` }));
    const data = {
      etf_scan: { rankings },
      vcp_scan: { candidates: [{ symbol: 'NVDA' }] },
      buy_opportunities: { top_picks: [{ symbol: 'PLTR' }], avoid_traps: avoid },
      smallcap_scan: { movers: [{ symbol: 'BBAI' }] },
      manifest: null,
      macro_desk: null,
      signal_ledger: null,
      scan_history: [],
      dataSourceLabel: 'test',
    } as TerminalData;
    const plan = planDisplayedSymbols({ data, activeTab: 'screener' });
    const { ws } = splitWsAndPollSymbols(plan.all);
    expect(plan.pool.slice(0, 3)).toEqual(['E0', 'NVDA', 'BBAI']);
    expect(ws).toContain('PLTR');
    expect(ws).toContain('NVDA');
    expect(ws).toContain('BBAI');
    expect(ws).toContain('E0');
    expect(ws.filter((sym) => sym.startsWith('AV'))).toHaveLength(0);
    expect(plan.all.indexOf('NVDA')).toBeLessThan(plan.all.indexOf('AV0'));
  });

  it('keeps the core tape and curated picks pinned while the pool window rotates', () => {
    const pool = Array.from({ length: 80 }, (_, i) => `E${i}`);
    const first = selectWsSymbols({
      anchors: ['SPY', 'QQQ', 'IWM', 'DIA'],
      picks: ['PLTR', 'PNNT'],
      pool,
      tail: Array.from({ length: 30 }, (_, i) => `AV${i}`),
      cap: 10,
      cursor: 0,
    });
    const second = selectWsSymbols({
      anchors: ['SPY', 'QQQ', 'IWM', 'DIA'],
      picks: ['PLTR', 'PNNT'],
      pool,
      tail: Array.from({ length: 30 }, (_, i) => `AV${i}`),
      cap: 10,
      cursor: first.nextCursor,
    });
    expect(first.symbols).toHaveLength(10);
    expect(first.symbols.slice(0, 6)).toEqual(['SPY', 'QQQ', 'IWM', 'DIA', 'PLTR', 'PNNT']);
    expect(first.symbols.slice(6)).toEqual(['E0', 'E1', 'E2', 'E3']);
    expect(second.symbols.slice(6)).toEqual(['E4', 'E5', 'E6', 'E7']);
    expect(second.symbols).not.toContain('AV0');
    const seen = new Set<string>();
    let cursor = 0;
    for (let i = 0; i < 20; i += 1) {
      const page = selectWsSymbols({
        anchors: ['SPY', 'QQQ'],
        picks: ['PLTR'],
        pool,
        tail: [],
        cap: 10,
        cursor,
      });
      expect(page.symbols).toHaveLength(10);
      expect(page.symbols.slice(0, 3)).toEqual(['SPY', 'QQQ', 'PLTR']);
      page.symbols.slice(3).forEach((sym) => seen.add(sym));
      cursor = page.nextCursor;
    }
    pool.forEach((sym) => expect(seen.has(sym)).toBe(true));
  });
});

describe('short-cadence refresh while Finnhub is live', () => {
  const picks = ['PLTR', 'PNNT', 'XLC', 'IBB'];
  const pool = Array.from({ length: 20 }, (_, i) => `P${String(i).padStart(2, '0')}`);
  const groups = {
    anchors: ['SPY', 'QQQ', 'IWM'],
    picks,
    pool,
    tail: ['AV0', 'AV1'],
  };

  it('stays under the Finnhub free-tier REST budget', () => {
    expect(FINNHUB_REST_BUDGET_PER_MIN).toBeLessThan(FINNHUB_FREE_REST_PER_MIN);
    expect(FINNHUB_REST_BATCH).toBe(8);
    expect((FINNHUB_REST_BATCH * 60_000) / LIVE_POLL_MS).toBeLessThanOrEqual(FINNHUB_REST_BUDGET_PER_MIN);
  });

  it('refreshes quiet picks and pool rows while a live socket is open', () => {
    const target = resolvePollTarget({
      groups,
      fresh: ['SPY', 'QQQ', 'IWM'],
      cursor: EMPTY_CADENCE_CURSOR,
      hasWorker: false,
      hasFinnhubKey: true,
      wsLive: true,
    });
    expect(target.transport).toBe('finnhub_rest');
    expect(target.symbols.length).toBeLessThanOrEqual(FINNHUB_REST_BATCH);
    expect(target.symbols).toEqual(expect.arrayContaining(['PLTR', 'P00']));
    expect(target.symbols).not.toEqual(expect.arrayContaining(['SPY', 'QQQ', 'IWM']));
  });

  it('walks the whole pool and still revisits quiet picks', () => {
    let cursor = EMPTY_CADENCE_CURSOR;
    const seenPool = new Set<string>();
    let pollsWithPick = 0;
    for (let i = 0; i < 12; i += 1) {
      const next = selectShortCadenceSymbols({
        groups,
        fresh: ['SPY', 'QQQ', 'IWM'],
        batchSize: FINNHUB_REST_BATCH,
        cursor,
      });
      expect(next.symbols.length).toBeLessThanOrEqual(FINNHUB_REST_BATCH);
      expect(next.symbols.some((sym) => picks.includes(sym))).toBe(true);
      if (next.symbols.includes('PLTR')) pollsWithPick += 1;
      for (const sym of next.symbols) {
        if (sym.startsWith('P')) seenPool.add(sym);
      }
      expect(next.symbols).not.toContain('SPY');
      cursor = next.cursor;
    }
    expect(pollsWithPick).toBeGreaterThan(1);
    pool.forEach((sym) => expect(seenPool.has(sym)).toBe(true));
  });

  it('keeps polling Finnhub when the socket is down, including names that had been fresh', () => {
    const target = resolvePollTarget({
      groups,
      fresh: ['SPY', 'QQQ', 'IWM'],
      cursor: EMPTY_CADENCE_CURSOR,
      hasWorker: false,
      hasFinnhubKey: true,
      wsLive: false,
    });
    expect(target.transport).toBe('finnhub_rest');
    expect(target.symbols).toContain('SPY');
    expect(target.symbols).toContain('PLTR');
    expect(target.symbols.length).toBeLessThanOrEqual(FINNHUB_REST_BATCH);
  });

  it('uses the worker for a wider live sweep without spending Finnhub REST calls', () => {
    const target = resolvePollTarget({
      groups,
      fresh: ['SPY', 'QQQ', 'IWM'],
      cursor: EMPTY_CADENCE_CURSOR,
      hasWorker: true,
      hasFinnhubKey: true,
      wsLive: true,
    });
    expect(target.transport).toBe('worker');
    expect(target.symbols.length).toBeGreaterThan(FINNHUB_REST_BATCH);
    expect(target.symbols).toContain('PLTR');
    expect(target.symbols).not.toContain('SPY');
  });

  it('gives the whole batch to the pool when every pick just ticked', () => {
    const next = selectShortCadenceSymbols({
      groups,
      fresh: ['SPY', 'QQQ', 'IWM', ...picks],
      batchSize: FINNHUB_REST_BATCH,
      cursor: EMPTY_CADENCE_CURSOR,
    });
    expect(next.symbols).toHaveLength(FINNHUB_REST_BATCH);
    expect(next.symbols.every((sym) => sym.startsWith('P'))).toBe(true);
  });
});

describe('source-precedence and monotonic freshness', () => {
  const tick = (price: number, asOfMs: number, source: LiveQuoteEntry['source']): LiveQuoteEntry => ({
    price,
    change_pct: 1,
    asOfMs,
    source,
  });

  it('never lets an older poll overwrite a newer Finnhub tick', () => {
    const live = tick(101.5, 2_000, 'finnhub_ws');
    const stalePoll = {
      price: 99,
      asOfMs: 1_500,
      source: 'worker' as const,
    };
    expect(shouldAcceptQuote(live, stalePoll)).toBe(false);
    expect(mergeQuote(live, stalePoll)?.price).toBe(101.5);
  });

  it('accepts a strictly newer poll after the last tick', () => {
    const live = tick(101.5, 2_000, 'finnhub_ws');
    const newer = { price: 102, asOfMs: 2_500, source: 'worker' as const };
    expect(mergeQuote(live, newer)?.price).toBe(102);
  });

  it('prefers Finnhub WS when timestamps are equal', () => {
    const poll = tick(100, 5_000, 'worker');
    const ws = { price: 100.2, asOfMs: 5_000, source: 'finnhub_ws' as const };
    expect(mergeQuote(poll, ws)?.source).toBe('finnhub_ws');
    expect(mergeQuote(tick(100.2, 5_000, 'finnhub_ws'), { price: 99, asOfMs: 5_000, source: 'snapshot' })?.price).toBe(
      100.2
    );
  });

  it('drops an older poll for a live Finnhub symbol and keeps a newer one', () => {
    const live = { AAPL: tick(101.5, 5_000, 'finnhub_ws') };
    const older = filterPollAgainstLiveWs(
      { AAPL: { price: 99, asOfMs: 4_000, source: 'finnhub_rest' }, NVDA: { price: 120, asOfMs: 4_000, source: 'finnhub_rest' } },
      ['AAPL'],
      true,
      live
    );
    expect(older.AAPL).toBeUndefined();
    expect(older.NVDA?.price).toBe(120);
    expect(mergeQuoteMap(live, older).AAPL.price).toBe(101.5);

    const newer = filterPollAgainstLiveWs(
      { AAPL: { price: 103, asOfMs: 6_000, source: 'finnhub_rest' } },
      ['AAPL'],
      true,
      live
    );
    expect(mergeQuoteMap(live, newer).AAPL.price).toBe(103);
  });

  it('does not let a missing poll timestamp overwrite a Finnhub tick', () => {
    const live = tick(190.5, 1_700_000_000_500, 'finnhub_ws');
    const polled = finnhubQuoteToIncoming('AAPL', { c: 180, dp: -1, pc: 182, t: 0 });
    expect(polled?.asOfMs).toBe(0);
    expect(mergeQuote(live, polled!)?.price).toBe(190.5);
    const worker = workerRowsToIncoming({
      ts: new Date().toISOString(),
      quotes: { AAPL: { price: 50, change_pct: 1 } },
    });
    expect(worker.AAPL.asOfMs).toBe(0);
    expect(mergeQuote(live, worker.AAPL)?.price).toBe(190.5);
  });

  it('holds the monotonic invariant across random older updates', () => {
    let current: Record<string, LiveQuoteEntry> = {
      SPY: tick(500, 10_000, 'finnhub_ws'),
    };
    for (let i = 0; i < 40; i += 1) {
      const older = {
        SPY: { price: 400 + i, asOfMs: 10_000 - (i + 1) * 10, source: 'worker' as const },
      };
      current = mergeQuoteMap(current, older);
      expect(current.SPY.price).toBe(500);
      expect(current.SPY.asOfMs).toBe(10_000);
    }
  });
});

describe('reconnect backoff', () => {
  it('doubles until the 30s cap', () => {
    expect(nextBackoffMs(0)).toBe(1000);
    expect(nextBackoffMs(1)).toBe(2000);
    expect(nextBackoffMs(2)).toBe(4000);
    expect(nextBackoffMs(3)).toBe(8000);
    expect(nextBackoffMs(4)).toBe(16000);
    expect(nextBackoffMs(5)).toBe(30000);
    expect(nextBackoffMs(12)).toBe(30000);
  });
});

describe('safe localStorage key handling', () => {
  const memory = new MemoryStorage();

  beforeEach(() => {
    memory.clear();
    Object.defineProperty(globalThis, 'localStorage', { value: memory, configurable: true });
  });

  afterEach(() => {
    memory.clear();
  });

  it('rejects unsafe keys and URLs', () => {
    expect(sanitizeFinnhubKey('')).toBe('');
    expect(sanitizeFinnhubKey('bad key')).toBe('');
    expect(sanitizeFinnhubKey('https://evil.example')).toBe('');
    expect(sanitizeFinnhubKey('abcd1234')).toBe('abcd1234');
    expect(sanitizeWorkerUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeWorkerUrl('https://user:pass@worker.example')).toBe('');
    expect(sanitizeWorkerUrl('https://quotes.example.workers.dev/')).toBe(
      'https://quotes.example.workers.dev'
    );
  });

  it('persists only sanitized values and never stores rejected input', () => {
    const saved = saveQuoteSettings({
      finnhubKey: '  abcd1234  ',
      workerUrl: 'https://quotes.example.workers.dev/',
    });
    expect(saved.finnhubKey).toBe('abcd1234');
    expect(memory.getItem(FINNHUB_KEY_STORAGE)).toBe('abcd1234');
    saveQuoteSettings({ finnhubKey: 'not a key', workerUrl: 'javascript:alert(1)' });
    expect(loadQuoteSettings()).toEqual({
      finnhubKey: DEFAULT_FINNHUB_KEY,
      customFinnhubKey: '',
      usingDefaultFinnhubKey: true,
      workerUrl: '',
    });
    expect(memory.getItem(FINNHUB_KEY_STORAGE)).toBeNull();
  });

  it('uses the built-in default key when localStorage is empty', () => {
    expect(loadQuoteSettings()).toEqual({
      finnhubKey: DEFAULT_FINNHUB_KEY,
      customFinnhubKey: '',
      usingDefaultFinnhubKey: true,
      workerUrl: '',
    });
  });

  it('lets a custom localStorage key override the default', () => {
    saveQuoteSettings({ finnhubKey: 'customkey99', workerUrl: '' });
    expect(loadQuoteSettings()).toEqual({
      finnhubKey: 'customkey99',
      customFinnhubKey: 'customkey99',
      usingDefaultFinnhubKey: false,
      workerUrl: '',
    });
  });

  it('reverts to the built-in default after the custom key is cleared', () => {
    saveQuoteSettings({ finnhubKey: 'customkey99', workerUrl: '' });
    saveQuoteSettings({ finnhubKey: '', workerUrl: '' });
    expect(memory.getItem(FINNHUB_KEY_STORAGE)).toBeNull();
    expect(loadQuoteSettings().finnhubKey).toBe(DEFAULT_FINNHUB_KEY);
    expect(loadQuoteSettings().usingDefaultFinnhubKey).toBe(true);
  });
});

describe('Finnhub trade parsing and status labels', () => {
  it('parses batched trade ticks and drops invalid rows', () => {
    const ticks = parseFinnhubTradeMessage({
      type: 'trade',
      data: [
        { s: 'AAPL', p: 190.5, t: 1_700_000_000_000, v: 10 },
        { s: 'BAD SYMBOL', p: 1, t: 1 },
        { s: 'MSFT', p: 0, t: 1_700_000_000_001 },
      ],
    });
    expect(ticks).toEqual([{ symbol: 'AAPL', price: 190.5, asOfMs: 1_700_000_000_000, volume: 10 }]);
  });

  it('shows Traditional Chinese mode labels', () => {
    expect(
      resolveQuoteStatus({
        session: 'REGULAR',
        hasFinnhubKey: true,
        hasWorkerUrl: true,
        wsState: 'open',
        tabHidden: false,
        online: true,
      }).labelZh
    ).toBe('盤中即時 · Finnhub');
    expect(
      resolveQuoteStatus({
        session: 'PRE',
        hasFinnhubKey: true,
        hasWorkerUrl: true,
        wsState: 'idle',
        tabHidden: false,
        online: true,
      }).labelZh
    ).toBe('盤前/盤後自動補抓');
    expect(
      resolveQuoteStatus({
        session: 'REGULAR',
        hasFinnhubKey: false,
        hasWorkerUrl: false,
        wsState: 'idle',
        tabHidden: false,
        online: true,
      }).labelZh
    ).toBe('等待設定 Finnhub Key');
    expect(
      resolveQuoteStatus({
        session: 'REGULAR',
        hasFinnhubKey: true,
        hasWorkerUrl: true,
        wsState: 'reconnecting',
        tabHidden: false,
        online: true,
      }).labelZh
    ).toBe('重新連線中');
  });
});
