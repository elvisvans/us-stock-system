import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FinnhubSocketManager, type FinnhubSocketState } from '../lib/finnhubSocket';
import {
  filterPollAgainstLiveWs,
  mergeQuoteMap,
  type IncomingQuote,
  type LiveQuoteEntry,
} from '../lib/quoteMerge';
import { loadQuoteSettings, type QuoteSettings } from '../lib/quoteSettings';
import { resolveQuoteStatus, type QuoteStatusView } from '../lib/quoteStatus';
import { fetchPublishedQuoteSnapshot, planDisplayedRefresh, type CachedPublicSnapshot } from '../lib/publicQuotes';
import {
  EMPTY_CADENCE_CURSOR,
  LIVE_POLL_MS,
  symbolsFreshFromFinnhubWs,
  WS_FRESH_MS,
  type CadenceCursor,
} from '../lib/quoteRefresh';
import {
  planDisplayedSymbols,
  selectWsSymbols,
  WS_POOL_ROTATE_MS,
} from '../lib/symbolPriority';
import { fetchFinnhubRestQuotes, fetchWorkerQuotes } from '../lib/workerQuotes';
import { computeUsMarketSession, isRegularSession } from '../lib/marketSession';
import type { MainTabId, TerminalData, TradeRecord } from '../types/trading';

const SESSION_TICK_MS = 15000;

export interface LiveQuoteEngineState {
  quotes: Record<string, LiveQuoteEntry>;
  status: QuoteStatusView;
  stamp: string;
  settings: QuoteSettings;
  setSettings: (next: QuoteSettings) => void;
  refreshNow: () => void;
}

function hktStamp(ms: number = Date.now()): string {
  return new Date(ms).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Hong_Kong',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function useLiveQuoteEngine(opts: {
  data: TerminalData;
  watchlist: string[];
  trades: TradeRecord[];
  activeTab: MainTabId;
}): LiveQuoteEngineState {
  const [settings, setSettingsState] = useState<QuoteSettings>(() => loadQuoteSettings());
  const [quotes, setQuotes] = useState<Record<string, LiveQuoteEntry>>({});
  const [wsState, setWsState] = useState<FinnhubSocketState>('idle');
  const [sessionCode, setSessionCode] = useState(() => computeUsMarketSession().code);
  const [tabHidden, setTabHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [stamp, setStamp] = useState('');

  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const wsSymbolsRef = useRef<string[]>([]);
  const managerRef = useRef<FinnhubSocketManager | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollBusyRef = useRef(false);
  const pollRunRef = useRef(0);
  const cursorRef = useRef<CadenceCursor>({ ...EMPTY_CADENCE_CURSOR });
  const gapCursorRef = useRef(0);
  const snapshotCacheRef = useRef<CachedPublicSnapshot | null>(null);
  const wsCursorRef = useRef(0);
  const displayedKeyRef = useRef('');
  const sessionRef = useRef(sessionCode);
  sessionRef.current = sessionCode;

  const plan = useMemo(
    () =>
      planDisplayedSymbols({
        data: opts.data,
        watchlist: opts.watchlist,
        openTradeSymbols: opts.trades.filter((t) => t.status === 'OPEN').map((t) => t.symbol),
        activeTab: opts.activeTab,
      }),
    [opts.data, opts.watchlist, opts.trades, opts.activeTab]
  );
  const displayed = plan.all;
  const planRef = useRef(plan);
  planRef.current = plan;
  const displayedKey = displayed.join('|');

  const commitQuotes = useCallback((incoming: Record<string, IncomingQuote>, wsLive = false) => {
    setQuotes((prev) => {
      const filtered = wsLive
        ? filterPollAgainstLiveWs(incoming, wsSymbolsRef.current, true, prev)
        : incoming;
      const next = mergeQuoteMap(prev, filtered);
      quotesRef.current = next;
      if (next !== prev) setStamp(hktStamp());
      return next;
    });
  }, []);

  const pollOnce = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (pollBusyRef.current) return;
    const groups = planRef.current;
    if (!groups.all.length) return;
    const { finnhubKey, workerUrl } = settingsRef.current;
    const regular = isRegularSession(computeUsMarketSession());
    const wsLive = regular && Boolean(finnhubKey) && managerRef.current?.getState() === 'open';
    const fresh = wsLive ? symbolsFreshFromFinnhubWs(quotesRef.current, Date.now(), WS_FRESH_MS) : [];

    const run = ++pollRunRef.current;
    const ac = new AbortController();
    pollAbortRef.current = ac;
    pollBusyRef.current = true;
    try {
      const snapshot = await fetchPublishedQuoteSnapshot({
        cached: snapshotCacheRef.current,
        signal: ac.signal,
      });
      if (ac.signal.aborted || run !== pollRunRef.current) return;
      if (snapshot) snapshotCacheRef.current = snapshot;
      const refresh = planDisplayedRefresh({
        groups,
        payload: snapshotCacheRef.current?.payload ?? null,
        freshWs: fresh,
        hasWorker: Boolean(workerUrl),
        hasFinnhubKey: Boolean(finnhubKey),
        wsLive,
        nowMs: Date.now(),
        cursor: cursorRef.current,
        gapCursor: gapCursorRef.current,
      });
      let incoming = refresh.snapshotQuotes;
      if (refresh.gapSymbols.length && refresh.gapTransport === 'worker') {
        incoming = { ...incoming, ...(await fetchWorkerQuotes(workerUrl, refresh.gapSymbols, ac.signal)) };
      } else if (refresh.gapSymbols.length && refresh.gapTransport === 'finnhub_rest') {
        incoming = {
          ...incoming,
          ...(await fetchFinnhubRestQuotes(finnhubKey, refresh.gapSymbols, ac.signal)),
        };
      }
      if (ac.signal.aborted || run !== pollRunRef.current) return;
      cursorRef.current = refresh.cursor;
      gapCursorRef.current = refresh.gapCursor;
      if (Object.keys(incoming).length) commitQuotes(incoming, wsLive);
    } finally {
      if (run === pollRunRef.current) pollBusyRef.current = false;
    }
  }, [commitQuotes]);

  useEffect(() => {
    const manager = new FinnhubSocketManager({
      onTick: (tick) => {
        commitQuotes({
          [tick.symbol]: {
            price: tick.price,
            asOfMs: tick.asOfMs,
            source: 'finnhub_ws',
          },
        });
      },
      onState: (state) => setWsState(state),
    });
    managerRef.current = manager;
    manager.setApiKey(settingsRef.current.finnhubKey);
    return () => {
      manager.destroy();
      managerRef.current = null;
      pollAbortRef.current?.abort();
    };
  }, [commitQuotes]);

  useEffect(() => {
    managerRef.current?.setApiKey(settings.finnhubKey);
  }, [settings.finnhubKey]);

  useEffect(() => {
    if (displayedKeyRef.current !== displayedKey) {
      displayedKeyRef.current = displayedKey;
      wsCursorRef.current = 0;
    }
    const publish = (advance: boolean) => {
      const current = planRef.current;
      const selected = selectWsSymbols({
        anchors: current.anchors,
        picks: current.picks,
        pool: current.pool,
        tail: current.tail,
        cursor: wsCursorRef.current,
      });
      if (advance) wsCursorRef.current = selected.nextCursor;
      const ws =
        isRegularSession(sessionRef.current) && settingsRef.current.finnhubKey ? selected.symbols : [];
      wsSymbolsRef.current = ws;
      managerRef.current?.setSymbols(ws);
    };
    publish(false);
    const id = window.setInterval(() => publish(true), WS_POOL_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [displayedKey, sessionCode, settings.finnhubKey]);

  useEffect(() => {
    const syncVisibility = () => {
      const hidden = document.hidden;
      const isOnline = navigator.onLine;
      setTabHidden(hidden);
      setOnline(isOnline);
      const manager = managerRef.current;
      if (!manager) return;
      if (hidden || !isOnline) manager.pause();
      else manager.resume();
    };
    const onVis = () => {
      syncVisibility();
      if (!document.hidden && navigator.onLine) void pollOnce();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onVis);
    window.addEventListener('offline', syncVisibility);
    syncVisibility();
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onVis);
      window.removeEventListener('offline', syncVisibility);
    };
  }, [pollOnce]);

  useEffect(() => {
    cursorRef.current = { ...EMPTY_CADENCE_CURSOR };
    gapCursorRef.current = 0;
    void pollOnce();
    const pollTimer = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) void pollOnce();
    }, LIVE_POLL_MS);
    const sessionTimer = window.setInterval(() => {
      setSessionCode(computeUsMarketSession().code);
    }, SESSION_TICK_MS);
    return () => {
      window.clearInterval(pollTimer);
      window.clearInterval(sessionTimer);
      pollRunRef.current += 1;
      pollBusyRef.current = false;
      pollAbortRef.current?.abort();
    };
  }, [pollOnce, settings.finnhubKey, settings.workerUrl, displayedKey]);

  const setSettings = useCallback((next: QuoteSettings) => {
    setSettingsState(next);
  }, []);

  const status = resolveQuoteStatus({
    session: sessionCode,
    hasFinnhubKey: Boolean(settings.finnhubKey),
    hasWorkerUrl: Boolean(settings.workerUrl),
    wsState,
    tabHidden,
    online,
  });

  return {
    quotes,
    status,
    stamp,
    settings,
    setSettings,
    refreshNow: () => {
      void pollOnce();
    },
  };
}
