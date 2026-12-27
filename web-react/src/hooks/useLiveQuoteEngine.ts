import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FinnhubSocketManager, type FinnhubSocketState } from '../lib/finnhubSocket';
import {
  filterPollAgainstLiveWs,
  mergeQuoteMap,
  type LiveQuoteEntry,
} from '../lib/quoteMerge';
import { loadQuoteSettings, type QuoteSettings } from '../lib/quoteSettings';
import { resolveQuoteStatus, type QuoteStatusView } from '../lib/quoteStatus';
import { collectDisplayedSymbols, splitWsAndPollSymbols } from '../lib/symbolPriority';
import { fetchFinnhubRestQuotes, fetchWorkerQuotes } from '../lib/workerQuotes';
import { computeUsMarketSession, isRegularSession } from '../lib/marketSession';
import type { MainTabId, TerminalData, TradeRecord } from '../types/trading';

const POLL_MS = 10000;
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

  const displayed = useMemo(
    () =>
      collectDisplayedSymbols({
        data: opts.data,
        watchlist: opts.watchlist,
        openTradeSymbols: opts.trades.filter((t) => t.status === 'OPEN').map((t) => t.symbol),
        activeTab: opts.activeTab,
      }),
    [opts.data, opts.watchlist, opts.trades, opts.activeTab]
  );
  const displayedRef = useRef(displayed);
  displayedRef.current = displayed;

  const applyIncoming = useCallback((incoming: Record<string, any>) => {
    setQuotes((prev) => {
      const next = mergeQuoteMap(prev, incoming);
      if (next !== prev) setStamp(hktStamp());
      return next;
    });
  }, []);

  const pollOnce = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const session = computeUsMarketSession();
    const { finnhubKey, workerUrl } = settingsRef.current;
    const symbols = displayedRef.current;
    if (!symbols.length) return;

    const regular = isRegularSession(session);
    const wsLive = regular && Boolean(finnhubKey) && managerRef.current?.getState() === 'open';
    const { overflow } = splitWsAndPollSymbols(symbols);
    const pollSymbols = regular && wsLive ? overflow : symbols;

    pollAbortRef.current?.abort();
    const ac = new AbortController();
    pollAbortRef.current = ac;

    let incoming: Record<string, any> = {};
    if (workerUrl && pollSymbols.length) {
      incoming = await fetchWorkerQuotes(workerUrl, pollSymbols, ac.signal);
    } else if (finnhubKey && pollSymbols.length && !wsLive) {
      incoming = await fetchFinnhubRestQuotes(finnhubKey, pollSymbols, ac.signal);
    }
    if (ac.signal.aborted) return;
    incoming = filterPollAgainstLiveWs(incoming, wsSymbolsRef.current, wsLive);
    if (Object.keys(incoming).length) applyIncoming(incoming);
  }, [applyIncoming]);

  useEffect(() => {
    const manager = new FinnhubSocketManager({
      onTick: (tick) => {
        applyIncoming({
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
  }, [applyIncoming]);

  useEffect(() => {
    managerRef.current?.setApiKey(settings.finnhubKey);
  }, [settings.finnhubKey]);

  useEffect(() => {
    const regular = isRegularSession(sessionCode);
    const { ws } = splitWsAndPollSymbols(displayed);
    wsSymbolsRef.current = regular && settings.finnhubKey ? ws : [];
    managerRef.current?.setSymbols(wsSymbolsRef.current);
  }, [displayed, sessionCode, settings.finnhubKey]);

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
    void pollOnce();
    const pollTimer = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) void pollOnce();
    }, POLL_MS);
    const sessionTimer = window.setInterval(() => {
      setSessionCode(computeUsMarketSession().code);
    }, SESSION_TICK_MS);
    return () => {
      window.clearInterval(pollTimer);
      window.clearInterval(sessionTimer);
    };
  }, [pollOnce, settings.finnhubKey, settings.workerUrl, displayed.join('|')]);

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
