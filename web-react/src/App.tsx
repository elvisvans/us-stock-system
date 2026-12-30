import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Copy,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { SlidingNumber } from './components/ui/SlidingNumber';
import { TickFlashContext, TickPrice } from './components/ui/TickPrice';
import { ThinkingOrb, type ThinkingOrbState } from './components/ui/ThinkingOrb';
import { OverviewTab } from './components/OverviewTab';
import { LivePulseTab, ScreenerTab, TrackRecordToolsTab } from './components/SecondaryTabs';
import { ChartModal, SettingsModal, XrayModal } from './components/Modals';
import { tr } from './lib/i18n';
import { MAIN_TAB_ORDER, resolveMainNavTabs } from './lib/navTabs';
import { EV_EASE, layoutSpring, motionDuration } from './lib/uiMotion';
import { applyLiveQuotesToData } from './lib/liveQuotes';
import { computeUsMarketSession, defaultAccountConfig, fmtHktTime } from './lib/risk';
import { lookupSymbolPlan } from './lib/symbolPlan';
import { emptyCalcDraft, guidePrices, loadTradeRecords, type CalcDraft } from './lib/tradeRecord';
import { useLiveQuoteEngine } from './hooks/useLiveQuoteEngine';
import { saveQuoteSettings } from './lib/quoteSettings';
import type {
  AccountConfig,
  ChartInterval,
  CryptoQuote,
  Lang,
  MainTabId,
  TerminalData,
  TradeRecord,
} from './types/trading';

const CRYPTO_DEFS = [
  { symbol: 'BTC', name: 'Bitcoin', binance: 'BTCUSDT', tv_symbol: 'BINANCE:BTCUSDT' },
  { symbol: 'ETH', name: 'Ethereum', binance: 'ETHUSDT', tv_symbol: 'BINANCE:ETHUSDT' },
  { symbol: 'SOL', name: 'Solana', binance: 'SOLUSDT', tv_symbol: 'BINANCE:SOLUSDT' },
  { symbol: 'BNB', name: 'BNB', binance: 'BNBUSDT', tv_symbol: 'BINANCE:BNBUSDT' },
  { symbol: 'XRP', name: 'XRP', binance: 'XRPUSDT', tv_symbol: 'BINANCE:XRPUSDT' },
];

const VALID_TABS: MainTabId[] = [...MAIN_TAB_ORDER];
const LIVE_DATA_BASE = 'https://raw.githubusercontent.com/elvisvans/us-stock-system/live-data';

async function fetchJsonWithFallback(fileName: string, bust: string) {
  try {
    const r = await fetch(`${LIVE_DATA_BASE}/${fileName}${bust}`, { cache: 'no-store' });
    if (r.ok) return await r.json();
  } catch {}
  try {
    const r = await fetch(`./data/${fileName}${bust}`, { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

function getInitialTab(): MainTabId {
  try {
    const param = new URLSearchParams(window.location.search).get('tab') as MainTabId | null;
    if (param && VALID_TABS.includes(param)) return param;
  } catch {}
  return 'brief';
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      return localStorage.getItem('ev_react_lang') === 'en' ? 'en' : 'zh';
    } catch {
      return 'zh';
    }
  });
  const [riskBudgetUsd, setRiskBudgetUsd] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('ev_react_risk_usd'));
      return Number.isFinite(saved) && saved >= 50 ? saved : 300;
    } catch {
      return 300;
    }
  });
  const [activeTab, setActiveTabState] = useState<MainTabId>(getInitialTab);
  const [data, setData] = useState<TerminalData>({
    manifest: null,
    etf_scan: null,
    vcp_scan: null,
    smallcap_scan: null,
    buy_opportunities: null,
    macro_desk: null,
    signal_ledger: null,
    scan_history: [],
    dataSourceLabel: 'Local Scan Snapshot',
  });
  const [config, setConfig] = useState<AccountConfig>(() => {
    try {
      const saved = localStorage.getItem('ev_react_cfg');
      return saved ? JSON.parse(saved) : defaultAccountConfig();
    } catch {
      return defaultAccountConfig();
    }
  });
  const [trades, setTrades] = useState<TradeRecord[]>(() => {
    try {
      return loadTradeRecords(localStorage.getItem('ev_react_trades'));
    } catch {
      return [];
    }
  });
  const [watchlist, setWatchlist] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ev_react_wl') || '[]');
    } catch {
      return [];
    }
  });
  const [crypto, setCrypto] = useState<CryptoQuote[]>([]);
  const [cryptoMeta, setCryptoMeta] = useState('LIVE');
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncBanner, setSyncBanner] = useState<{
    visible: boolean;
    state: ThinkingOrbState;
    textZh: string;
    textEn: string;
  }>({ visible: false, state: 'scanning', textZh: '', textEn: '' });
  const [gearOpen, setGearOpen] = useState(false);
  const [chartState, setChartState] = useState<{ symbol: string; interval: ChartInterval } | null>(null);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<{
    zh: string;
    en: string;
    undoTrade?: TradeRecord;
  } | null>(null);
  const [calcDraft, setCalcDraft] = useState<CalcDraft>(emptyCalcDraft);
  const gearRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const setActiveTab = useCallback((next: MainTabId) => {
    setActiveTabState(next);
    try {
      const url = new URL(window.location.href);
      if (next === 'brief') url.searchParams.delete('tab');
      else url.searchParams.set('tab', next);
      window.history.replaceState({}, '', url.toString());
    } catch {}
  }, []);

  const openChart = useCallback((symbol: string, interval: ChartInterval = 'D') => {
    setChartState({ symbol, interval });
  }, []);

  const showToast = useCallback((zh: string, en: string, undoTrade?: TradeRecord) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    const next = { zh, en, undoTrade };
    setToast(next);
    toastTimerRef.current = window.setTimeout(
      () => setToast((cur) => (cur === next ? null : cur)),
      undoTrade ? 5200 : 3200
    );
  }, []);

  const loadSnapshot = useCallback(async (withOrbBanner = false) => {
    if (withOrbBanner) {
      setIsSyncing(true);
      setSyncBanner({
        visible: true,
        state: 'scanning',
        textZh: '正在同步今日市場溫度、寬度廣度與即時盤口…',
        textEn: 'Syncing market weather, width breadth & live quotes…',
      });
    }
    const bust = `?t=${Date.now()}`;
    const [man, etf, vcp, sc, bo, mac, led, hist] = await Promise.all([
      fetchJsonWithFallback('manifest.json', bust),
      fetchJsonWithFallback('deemer_etf_latest.json', bust),
      fetchJsonWithFallback('minervini_vcp_latest.json', bust),
      fetchJsonWithFallback('smallcap_radar_latest.json', bust),
      fetchJsonWithFallback('buy_opportunities_latest.json', bust),
      fetchJsonWithFallback('macro_desk_latest.json', bust),
      fetchJsonWithFallback('signal_ledger.json', bust),
      fetchJsonWithFallback('scan_history.json', bust),
    ]);
    setData({
      manifest: man,
      etf_scan: etf,
      vcp_scan: vcp,
      smallcap_scan: sc,
      buy_opportunities: bo,
      macro_desk: mac,
      signal_ledger: led,
      scan_history: Array.isArray(hist?.runs) ? hist.runs : [],
      dataSourceLabel: man?.github_event ? 'GitHub live-data' : 'Local Snapshot',
    });
    if (mac?.crypto_snapshot?.length) {
      setCrypto((prev) => (prev.length ? prev : mac.crypto_snapshot));
    }
    if (withOrbBanner) {
      setIsSyncing(false);
      setSyncBanner({
        visible: true,
        state: 'done',
        textZh: '快照已同步完成：今日簡報、市場寬度與盤中雷達已更新',
        textEn: 'Snapshot synced: Daily Brief, Market Width & Live Pulse updated',
      });
      window.setTimeout(() => setSyncBanner((s) => ({ ...s, visible: false })), 3600);
    }
  }, []);

  const fetchLiveCrypto = useCallback(async () => {
    try {
      const syms = encodeURIComponent(JSON.stringify(CRYPTO_DEFS.map((c) => c.binance)));
      const r = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${syms}`, {
        cache: 'no-store',
      });
      if (!r.ok) return;
      const arr = await r.json();
      if (!Array.isArray(arr) || !arr.length) return;
      const bySym = Object.fromEntries(arr.map((x: any) => [x.symbol, x]));
      const list: CryptoQuote[] = CRYPTO_DEFS.map((c) => {
        const d = bySym[c.binance];
        return {
          symbol: c.symbol,
          name: c.name,
          tv_symbol: c.tv_symbol,
          price: d ? parseFloat(d.lastPrice) : 0,
          change_24h: d ? parseFloat(d.priceChangePercent) : null,
        };
      }).filter((x) => x.price > 0);
      if (list.length) {
        setCrypto(list);
        const clk = new Date().toLocaleTimeString('en-GB', {
          timeZone: 'Asia/Hong_Kong',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });
        setCryptoMeta(`BINANCE · ${clk}`);
      }
    } catch {}
  }, []);

  useEffect(() => {
    loadSnapshot(false);
    fetchLiveCrypto();
    const cryptoTimer = window.setInterval(fetchLiveCrypto, 10000);
    const snapTimer = window.setInterval(() => {
      if (!document.hidden) loadSnapshot(false);
    }, 120000);
    return () => {
      window.clearInterval(cryptoTimer);
      window.clearInterval(snapTimer);
    };
  }, [loadSnapshot, fetchLiveCrypto]);

  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant';
    try {
      localStorage.setItem('ev_react_lang', lang);
    } catch {}
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem('ev_react_risk_usd', String(riskBudgetUsd));
    } catch {}
  }, [riskBudgetUsd]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGearOpen(false);
        setXrayOpen(true);
      } else if (e.key === 'Escape') {
        setGearOpen(false);
      }
    };
    const onClickOut = (e: MouseEvent) => {
      if (gearRef.current && !gearRef.current.contains(e.target as Node)) {
        setGearOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClickOut);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClickOut);
    };
  }, []);

  const quoteEngine = useLiveQuoteEngine({
    data,
    watchlist,
    trades,
    activeTab,
  });
  const liveQuotes = quoteEngine.quotes;
  const liveQuoteStamp = quoteEngine.stamp;
  const tickDirs = useMemo(() => {
    const out: Record<string, 'up' | 'down' | ''> = {};
    for (const [sym, q] of Object.entries(liveQuotes)) {
      if (q.tickDir) out[sym] = q.tickDir;
    }
    return out;
  }, [liveQuotes]);

  const effectiveData = useMemo(
    () => applyLiveQuotesToData(data, liveQuotes),
    [data, liveQuotes]
  );
  const [session, setSession] = useState(() => computeUsMarketSession());
  useEffect(() => {
    const tick = () => setSession(computeUsMarketSession());
    tick();
    const id = window.setInterval(tick, 15000);
    return () => window.clearInterval(id);
  }, []);
  const reg = effectiveData.etf_scan?.regime;

  const usCoreItems = useMemo(() => {
    const ranks: any[] = effectiveData.etf_scan?.rankings || [];
    const bySym = Object.fromEntries(ranks.map((r) => [r.symbol, r]));
    const raw = effectiveData.macro_desk?.raw || {};
    const out: Array<{ sym: string; tvSym: string; px: number; chg: number | null; isVix?: boolean }> = [];
    for (const sym of ['SPY', 'QQQ', 'IWM']) {
      if (bySym[sym]?.price != null) {
        out.push({ sym, tvSym: sym, px: Number(bySym[sym].price), chg: Number(bySym[sym].ret_1d ?? 0) });
      }
    }
    if (raw.vix != null) {
      out.push({ sym: 'VIX', tvSym: 'TVC:VIX', px: Number(raw.vix), chg: null, isVix: true });
    }
    return out;
  }, [effectiveData.etf_scan, effectiveData.macro_desk]);

  const toggleWatchlist = (sym: string) => {
    setWatchlist((prev) => {
      const exists = prev.includes(sym);
      const next = exists ? prev.filter((s) => s !== sym) : [sym, ...prev];
      try {
        localStorage.setItem('ev_react_wl', JSON.stringify(next));
      } catch {}
      showToast(
        exists ? `已移除自選 ${sym}` : `已加入自選 ${sym}`,
        exists ? `Removed ${sym} from watchlist` : `Saved ${sym} to watchlist`
      );
      return next;
    });
  };

  const handleSaveConfig = (next: AccountConfig) => {
    setConfig(next);
    try {
      localStorage.setItem('ev_react_cfg', JSON.stringify(next));
    } catch {}
    showToast('已更新帳戶參數', 'Account settings saved');
  };

  const handleAddTrade = (draft: Omit<TradeRecord, 'id'>) => {
    setTrades((prev) => {
      const id = prev.length ? Math.max(...prev.map((t) => t.id)) + 1 : 1;
      const next = [{ ...draft, id }, ...prev];
      try {
        localStorage.setItem('ev_react_trades', JSON.stringify(next));
      } catch {}
      return next;
    });
    showToast(`已記錄計畫：${draft.symbol}`, `Saved active plan: ${draft.symbol}`);
  };

  const handleMoveBe = (id: number) => {
    setTrades((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, current_stop: t.entry_price } : t));
      try {
        localStorage.setItem('ev_react_trades', JSON.stringify(next));
      } catch {}
      return next;
    });
    showToast('止損已移至保本價位', 'Stop moved to breakeven');
  };

  const handleDeleteTrade = (id: number) => {
    let removed: TradeRecord | undefined;
    setTrades((prev) => {
      removed = prev.find((t) => t.id === id);
      const next = prev.filter((t) => t.id !== id);
      try {
        localStorage.setItem('ev_react_trades', JSON.stringify(next));
      } catch {}
      return next;
    });
    if (removed) {
      showToast(
        `已移除追蹤計畫 ${removed.symbol}`,
        `Removed active plan ${removed.symbol}`,
        removed
      );
    }
  };

  const handleUndoDelete = (trade: TradeRecord) => {
    setTrades((prev) => {
      if (prev.some((t) => t.id === trade.id)) return prev;
      const next = [trade, ...prev];
      try {
        localStorage.setItem('ev_react_trades', JSON.stringify(next));
      } catch {}
      return next;
    });
    setToast(null);
  };

  const handleSendToCalc = (sym: string, engine: string, entry: number, stop: number) => {
    const live = Number(liveQuotes[String(sym).toUpperCase()]?.price);
    const plan = lookupSymbolPlan(effectiveData, sym, Number.isFinite(live) && live > 0 ? live : null);
    const price = plan.price ?? Number(entry);
    const stopPx = Number(stop);
    const guides = guidePrices(price, stopPx);
    const planMatchesPrice = plan.entry != null && Math.abs(price - plan.entry) < 0.015;
    setCalcDraft({
      symbol: sym,
      engine,
      entry: Number(price).toFixed(2),
      stop: stopPx.toFixed(2),
      shares: '',
      target1r:
        planMatchesPrice && plan.target1r != null
          ? plan.target1r.toFixed(2)
          : guides
            ? guides.target1r.toFixed(2)
            : '',
      target2r:
        planMatchesPrice && plan.target2r != null
          ? plan.target2r.toFixed(2)
          : guides
            ? guides.target2r.toFixed(2)
            : '',
    });
    setActiveTab('track');
    showToast(
      `已帶入 ${sym} 當刻股價、止蝕與 1R/2R 至記錄工具`,
      `Loaded ${sym} price, stop, and 1R/2R into the record tool`
    );
  };

  const handleCopyBrief = () => {
    const picks = (data.buy_opportunities?.top_picks || []).slice(0, 4);
    const lines = [
      `[EV Capital | Daily Market Brief]`,
      `Market Health: ${reg?.light || '--'} ${reg?.score ?? '--'}/100`,
      ...picks.map(
        (p: any) =>
          `- ${p.symbol}: Entry $${Number(p.entry_price).toFixed(2)} | Stop $${Number(p.stop_price).toFixed(2)} | Target 1 $${Number(p.target_2r).toFixed(2)}`
      ),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    showToast('已複製今日訂戶簡報', 'Copied subscriber daily brief');
  };

  const navTabs = resolveMainNavTabs(lang);
  const reducedMotion = useReducedMotion();

  const latestTs =
    data.manifest?.deployed_at || data.buy_opportunities?.generated_at || data.etf_scan?.generated_at;

  const tabHref = (id: MainTabId) => (id === 'brief' ? './' : `?tab=${id}`);

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, id: MainTabId) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setActiveTab(id);
  };

  const healthColor =
    reg?.light === 'GREEN'
      ? 'text-[#178445]'
      : reg?.light === 'YELLOW'
        ? 'text-[#a16207]'
        : 'text-[#c2413a]';

  const sessionDotColor =
    session.cls === 'live'
      ? 'bg-[#178445]'
      : session.cls === 'pre' || session.cls === 'post'
        ? 'bg-[#1f7a45]'
        : 'bg-[#5c6a63]';

  return (
    <TickFlashContext.Provider value={tickDirs}>
    <div className="min-h-dvh w-full">
      <a href="#main-content" className="skip-link">
        {tr(lang, '跳至主要內容', 'Skip to main content')}
      </a>

      {/* STICKY SINGLE-LINE INSTITUTIONAL HEADER */}
      <header className="ev-topbar sticky top-0 z-40 w-full">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          {/* Brand Wordmark + Session Telemetry */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <h1 className="m-0 flex shrink-0 items-center">
              <a
                href={tabHref('brief')}
                onClick={(e) => handleNavClick(e, 'brief')}
                className="group flex shrink-0 items-center gap-2 text-left sm:gap-2.5"
                aria-label={tr(lang, 'EV CAPITAL 返回首頁簡報', 'EV CAPITAL return to Daily Brief')}
              >
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#1f7a45]/35 bg-[#fbf8f2] sm:h-8 sm:w-8"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 sm:h-4.5 sm:w-4.5" fill="none">
                    <path
                      d="M4 16.5L9.5 10.5L13.5 13.5L20 6.5"
                      stroke="#1F7A45"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="20" cy="6.5" r="2.2" fill="#178445" />
                  </svg>
                </span>
                <span className="min-w-0">
                  <span
                    translate="no"
                    className="block whitespace-nowrap text-[16px] font-bold leading-none tracking-[-0.03em] text-[#1c2822] sm:text-[20px]"
                  >
                    EV&nbsp;CAPITAL
                  </span>
                  <span className="mt-0.5 hidden items-center gap-1.5 text-[13px] font-normal text-[#5c6a63] xl:flex">
                    <span className={`h-1.5 w-1.5 rounded-full ${sessionDotColor}`} aria-hidden="true" />
                    <span className="tabular-nums">{session.label}</span>
                  </span>
                </span>
              </a>
            </h1>
          </div>

          {/* Desktop Primary Inline Navigation */}
          <nav aria-label={tr(lang, '主要功能', 'Primary')} className="hidden items-center gap-1 lg:flex">
            {navTabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <a
                  key={t.id}
                  href={tabHref(t.id)}
                  data-tab={t.id}
                  aria-current={active ? 'page' : undefined}
                  onClick={(e) => handleNavClick(e, t.id)}
                  className={`relative rounded-lg px-3.5 py-2 text-[14px] font-medium transition-colors duration-150 ${
                    active
                      ? 'text-[#1c2822]'
                      : 'text-[#5c6a63] hover:bg-[rgba(36,56,46,0.05)] hover:text-[#1c2822]'
                  }`}
                >
                  <span>{t.label}</span>
                  {active && (
                    <motion.span
                      layoutId="main-nav-underline"
                      aria-hidden="true"
                      className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[#1f7a45]"
                      transition={layoutSpring(reducedMotion)}
                    />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Compact Utility Controls */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Compact Health Indicator (Desktop) */}
            <div className="mr-1 hidden items-center gap-1.5 text-[13px] tabular-nums xl:flex">
              <span className="text-[#5c6a63]">{tr(lang, '健康分', 'Health')}</span>
              <span className={`font-semibold ${healthColor}`}>
                {reg ? <SlidingNumber value={Number(reg.score)} decimals={1} /> : '--'}
              </span>
            </div>

            {/* Compact Single-Button Lang Toggle on Mobile (< sm) */}
            <button
              type="button"
              onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
              aria-label={lang === 'zh' ? 'Switch to English' : '切換為繁體中文'}
              className="ev-btn-secondary inline-flex h-8 items-center justify-center rounded-lg px-2 text-[13px] font-semibold sm:hidden"
            >
              {lang === 'zh' ? 'EN' : '中文'}
            </button>

            {/* ZH / EN Segmented Switch on Tablet & Desktop */}
            <div
              role="group"
              aria-label={tr(lang, '語言切換', 'Language')}
              className="relative hidden items-center rounded-full border border-[rgba(36,56,46,0.12)] bg-[#f6f1e7] p-0.5 sm:inline-flex"
            >
              <button
                type="button"
                id="lang-btn-zh"
                aria-pressed={lang === 'zh'}
                onClick={() => setLang('zh')}
                className={`relative z-10 rounded-full px-2.5 py-1 text-[13px] font-medium transition-colors duration-150 ${
                  lang === 'zh' ? 'text-[#1c2822]' : 'text-[#5c6a63] hover:text-[#1c2822]'
                }`}
              >
                {lang === 'zh' && (
                  <motion.span
                    layoutId="lang-pill"
                    className="absolute inset-0 rounded-full bg-[#ffffff] shadow-[0_1px_4px_rgba(72,62,42,0.12)]"
                    transition={layoutSpring(reducedMotion)}
                  />
                )}
                <span className="relative z-10">中文</span>
              </button>
              <button
                type="button"
                id="lang-btn-en"
                aria-pressed={lang === 'en'}
                onClick={() => setLang('en')}
                className={`relative z-10 rounded-full px-2.5 py-1 text-[13px] font-medium transition-colors duration-150 ${
                  lang === 'en' ? 'text-[#1c2822]' : 'text-[#5c6a63] hover:text-[#1c2822]'
                }`}
              >
                {lang === 'en' && (
                  <motion.span
                    layoutId="lang-pill"
                    className="absolute inset-0 rounded-full bg-[#ffffff] shadow-[0_1px_4px_rgba(72,62,42,0.12)]"
                    transition={layoutSpring(reducedMotion)}
                  />
                )}
                <span className="relative z-10">EN</span>
              </button>
            </div>

            {/* Global Ticker Search */}
            <button
              type="button"
              onClick={() => setXrayOpen(true)}
              aria-label={tr(lang, '全域查股 (Ctrl+K)', 'Search ticker (Ctrl+K)')}
              className="ev-btn-secondary inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] sm:h-9 sm:px-3"
            >
              <Search className="h-3.5 w-3.5 text-[#1f7a45]" aria-hidden="true" />
              <span className="hidden sm:inline">{tr(lang, '查股', 'Search')}</span>
              {watchlist.length > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[13px] font-semibold tabular-nums text-[#a16207]">
                  <Star className="h-3 w-3 fill-[#a16207]" aria-hidden="true" />
                  {watchlist.length}
                </span>
              )}
              <kbd className="hidden rounded border border-[rgba(36,56,46,0.14)] bg-[#f6f1e7] px-1.5 py-0.5 text-[13px] font-medium leading-none text-[#5c6a63] md:inline">
                Ctrl&nbsp;K
              </kbd>
            </button>

            {/* Gear Menu */}
            <div className="relative" ref={gearRef}>
              <button
                type="button"
                id="btn-gear-menu"
                onClick={() => setGearOpen((v) => !v)}
                aria-label={tr(lang, '更多設定', 'Settings menu')}
                aria-expanded={gearOpen}
                aria-haspopup="menu"
                className="ev-btn-secondary inline-flex h-8 w-8 items-center justify-center rounded-lg sm:h-9 sm:w-9"
              >
                <Settings className="h-4 w-4 text-[#3d4c45]" aria-hidden="true" />
              </button>
              {gearOpen && (
                <div
                  role="menu"
                  className="ev-panel absolute right-0 top-[calc(100%+8px)] z-50 w-64 rounded-xl p-1.5 shadow-2xl"
                >
                  <div className="px-3 py-1.5 text-[12px] font-medium text-[#5c6a63]">
                    {tr(lang, '工作台設定', 'Workspace')}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setGearOpen(false);
                      setSettingsOpen(true);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] text-[#1c2822] transition-colors duration-150 hover:bg-[rgba(36,56,46,0.06)]"
                  >
                    <Settings className="h-4 w-4 text-[#1f7a45]" aria-hidden="true" />
                    {tr(lang, '帳戶與即時報價設定', 'Account & Live Quote Settings')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setGearOpen(false);
                      handleCopyBrief();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] text-[#1c2822] transition-colors duration-150 hover:bg-[rgba(36,56,46,0.06)]"
                  >
                    <Copy className="h-4 w-4 text-[#178445]" aria-hidden="true" />
                    {tr(lang, '複製今日精選文字版', 'Copy Text Daily Brief')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    id="btn-preview-orb"
                    onClick={() => {
                      setGearOpen(false);
                      setSyncBanner({
                        visible: true,
                        state: 'scanning',
                        textZh: '同步狀態指示器預覽中（本機預覽）…',
                        textEn: 'Live sync status indicator preview active…',
                      });
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] text-[#1c2822] transition-colors duration-150 hover:bg-[rgba(36,56,46,0.06)]"
                  >
                    <Sparkles className="h-4 w-4 text-[#a16207]" aria-hidden="true" />
                    {tr(lang, '預覽同步掃描狀態條', 'Preview Sync Status Banner')}
                  </button>
                </div>
              )}
            </div>

            {/* Primary Sync CTA */}
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => {
                loadSnapshot(true);
                quoteEngine.refreshNow();
              }}
              className="ev-btn-primary inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] sm:h-9 sm:px-3.5 disabled:opacity-70"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isSyncing ? tr(lang, '同步中…', 'Syncing…') : tr(lang, '同步', 'Sync')}</span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Navigation Bar (4 Equal Columns, Zero Horizontal Overflow) */}
        <nav
          aria-label={tr(lang, '行動版主導航', 'Mobile Primary')}
          className="grid grid-cols-4 border-t border-[rgba(36,56,46,0.10)] lg:hidden"
        >
          {navTabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <a
                key={t.id}
                href={tabHref(t.id)}
                data-tab={t.id}
                aria-current={active ? 'page' : undefined}
                onClick={(e) => handleNavClick(e, t.id)}
                className={`relative py-2.5 text-center text-[13px] font-medium transition-colors duration-150 ${
                  active ? 'text-[#1c2822]' : 'text-[#5c6a63] hover:text-[#1c2822]'
                }`}
              >
                <span className="hidden sm:inline">{t.label}</span>
                <span className="sm:hidden">{t.shortLabel}</span>
                {active && (
                  <motion.span
                    layoutId="mobile-nav-underline"
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[#1f7a45]"
                    transition={layoutSpring(reducedMotion)}
                  />
                )}
              </a>
            );
          })}
        </nav>
      </header>

      {/* EDGE-TO-EDGE SLIM LIVE MARKET TICKER TAPE */}
      <div
        id="live-key-strip"
        aria-label={tr(lang, '即時市場報價帶', 'Live market quotes')}
        className="w-full border-b border-[rgba(36,56,46,0.10)] bg-[#f6f1e7]"
      >
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-3 px-3.5 py-2 sm:px-6">
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2.5 overflow-x-auto whitespace-nowrap text-[13px] tabular-nums">
            {/* US Core Group */}
            <div className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-[#1f7a45]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  quoteEngine.status.mode === 'finnhub_live' ? 'bg-[#178445]' : 'bg-[#1f7a45]'
                }`}
                aria-hidden="true"
              />
              <span
                className="quote-status-badge rounded-md border border-[rgba(36,56,46,0.12)] bg-[#fbf8f2] px-1.5 py-0.5 text-[12px] font-semibold text-[#2a3832]"
                title={tr(lang, quoteEngine.status.labelZh, quoteEngine.status.labelEn)}
              >
                {tr(lang, quoteEngine.status.labelZh, quoteEngine.status.labelEn)}
              </span>
              {liveQuoteStamp ? (
                <span className="text-[12px] font-medium text-[#5c6a63]">{liveQuoteStamp}</span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center divide-x divide-[rgba(36,56,46,0.10)]">
              {usCoreItems.map((it) => (
                <button
                  key={it.sym}
                  type="button"
                  onClick={() => openChart(it.tvSym, 'D')}
                  aria-label={tr(lang, `查看 ${it.sym} 即時 K 線`, `View live chart for ${it.sym}`)}
                  className="inline-flex items-baseline gap-1 px-2 py-0.5 first:pl-0 transition-colors duration-150 hover:text-[#1f7a45]"
                >
                  <span translate="no" className="font-semibold text-[#3d4c45]">
                    {it.sym}
                  </span>
                  <span className="font-semibold text-[#1c2822]">
                    <TickPrice
                      symbol={it.sym}
                      value={it.px}
                      prefix={it.isVix ? '' : '$'}
                      decimals={it.isVix ? 1 : 2}
                    />
                  </span>
                  {it.chg != null && (
                    <span className={it.chg >= 0 ? 'font-medium text-[#178445]' : 'font-medium text-[#c2413a]'}>
                      <SlidingNumber value={it.chg} showSign suffix="%" decimals={2} />
                    </span>
                  )}
                </button>
              ))}
            </div>

            <span className="h-3.5 w-px shrink-0 bg-[rgba(36,56,46,0.12)]" aria-hidden="true" />

            {/* Crypto 24/7 Group */}
            <span className="shrink-0 text-[13px] font-semibold text-[#3d4c45]">Crypto</span>
            <div className="flex shrink-0 items-center divide-x divide-[rgba(36,56,46,0.10)]">
              {crypto.length > 0 ? (
                crypto.map((c) => (
                  <button
                    key={c.symbol}
                    type="button"
                    onClick={() => openChart(c.tv_symbol, 'D')}
                    aria-label={tr(lang, `查看 ${c.symbol} 即時 K 線`, `View live chart for ${c.symbol}`)}
                    className="inline-flex items-baseline gap-1 px-2 py-0.5 first:pl-0 transition-colors duration-150 hover:text-[#1f7a45]"
                  >
                    <span translate="no" className="font-semibold text-[#3d4c45]">
                      {c.symbol}
                    </span>
                    <span className="font-semibold text-[#1c2822]">
                      <SlidingNumber
                        value={c.price}
                        prefix="$"
                        decimals={c.price >= 1000 ? 0 : c.price >= 10 ? 2 : 4}
                      />
                    </span>
                    {c.change_24h != null && (
                      <span
                        className={
                          c.change_24h >= 0 ? 'font-medium text-[#178445]' : 'font-medium text-[#c2413a]'
                        }
                      >
                        <SlidingNumber value={c.change_24h} showSign suffix="%" decimals={2} />
                      </span>
                    )}
                  </button>
                ))
              ) : (
                <span className="text-[13px] text-[#5c6a63]">
                  {tr(lang, '載入加密報價…', 'Loading crypto…')}
                </span>
              )}
            </div>
          </div>

          <span className="hidden shrink-0 text-[13px] tabular-nums text-[#5c6a63] 2xl:inline">
            {tr(lang, '更新 ', 'Updated ')}
            {fmtHktTime(latestTs)}
          </span>
        </div>
      </div>

      {/* MAIN CONTENT CONTAINER */}
      <div className="mx-auto max-w-[1320px] px-4 pb-16 pt-6 sm:px-6">
        {/* SYNC STATUS BANNER */}
        <div aria-live="polite" aria-atomic="true">
          <AnimatePresence>
            {syncBanner.visible && (
              <motion.div
                id="sync-banner"
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-[#1f7a45]/30 bg-[#fbf8f2] px-4 py-2.5 text-[13px]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <ThinkingOrb state={syncBanner.state} size={18} />
                  <span className="truncate font-medium text-[#1c2822]">
                    {tr(lang, syncBanner.textZh, syncBanner.textEn)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSyncBanner((s) => ({ ...s, visible: false }))}
                  aria-label={tr(lang, '關閉同步提示', 'Dismiss sync status')}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#5c6a63] transition-colors duration-150 hover:bg-[rgba(36,56,46,0.08)] hover:text-[#1c2822]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <main id="main-content" tabIndex={-1}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={reducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: motionDuration(reducedMotion, 0.18), ease: EV_EASE }}
            >
              {activeTab === 'brief' && (
                <OverviewTab
                  lang={lang}
                  riskBudgetUsd={riskBudgetUsd}
                  accountEquityUsd={config.account.total_equity_usd}
                  onChangeRiskBudget={setRiskBudgetUsd}
                  data={effectiveData}
                  watchlist={watchlist}
                  onToggleWatchlist={toggleWatchlist}
                  onOpenChart={openChart}
                  onSendToCalc={handleSendToCalc}
                  onSwitchTab={setActiveTab}
                  onCopyBrief={handleCopyBrief}
                />
              )}
              {activeTab === 'pulse' && (
                <LivePulseTab
                  lang={lang}
                  data={effectiveData}
                  watchlist={watchlist}
                  onToggleWatchlist={toggleWatchlist}
                  onOpenChart={openChart}
                />
              )}
              {activeTab === 'screener' && (
                <ScreenerTab
                  lang={lang}
                  data={effectiveData}
                  onOpenChart={openChart}
                  onSendToCalc={handleSendToCalc}
                />
              )}
              {activeTab === 'track' && (
                <TrackRecordToolsTab
                  lang={lang}
                  data={effectiveData}
                  accountEquityUsd={config.account.total_equity_usd}
                  riskBudgetUsd={riskBudgetUsd}
                  onChangeRiskBudget={setRiskBudgetUsd}
                  trades={trades}
                  calcDraft={calcDraft}
                  onChangeDraft={setCalcDraft}
                  liveQuotes={liveQuotes}
                  onAddTrade={handleAddTrade}
                  onMoveBe={handleMoveBe}
                  onDeleteTrade={handleDeleteTrade}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="mt-14 flex flex-wrap items-center justify-between gap-3 border-t border-[rgba(36,56,46,0.10)] pt-5 text-[13px] text-[#5c6a63]">
          <span>
            <strong translate="no" className="font-semibold text-[#3d4c45]">
              EV&nbsp;CAPITAL
            </strong>{' '}
            {tr(
              lang,
              '· 量化市場情報工具，僅供研究參考，非個人化投資顧問建議',
              '· Quantitative market intelligence for research only. Not financial advice.'
            )}
          </span>
          <span className="tabular-nums text-[12px]">
            {data.dataSourceLabel} · {fmtHktTime(latestTs)} · {cryptoMeta}
          </span>
        </footer>
      </div>

      {/* MODALS */}
      <ChartModal
        symbol={chartState?.symbol ?? null}
        initialInterval={chartState?.interval ?? 'D'}
        lang={lang}
        onClose={() => setChartState(null)}
      />
      <XrayModal
        open={xrayOpen}
        lang={lang}
        data={effectiveData}
        watchlist={watchlist}
        onToggleWatchlist={toggleWatchlist}
        onOpenChart={openChart}
        onSendToCalc={handleSendToCalc}
        onClose={() => setXrayOpen(false)}
      />
      <SettingsModal
        open={settingsOpen}
        lang={lang}
        config={config}
        quoteSettings={quoteEngine.settings}
        onSave={handleSaveConfig}
        onSaveQuoteSettings={(next) => {
          const saved = saveQuoteSettings(next);
          quoteEngine.setSettings(saved);
        }}
        onClose={() => setSettingsOpen(false)}
      />

      {/* POLITE LIVE TOAST WITH UNDO SUPPORT */}
      <div aria-live="polite" aria-atomic="true">
        <AnimatePresence>
          {toast && (
            <motion.div
              role="status"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="fixed bottom-5 right-5 z-50 flex max-w-[calc(100vw-2.5rem)] items-center gap-3 rounded-xl border border-[rgba(36,56,46,0.18)] bg-[#ffffff] px-4 py-2.5 text-[13px] font-medium text-[#1c2822] shadow-2xl"
            >
              <span>{tr(lang, toast.zh, toast.en)}</span>
              {toast.undoTrade && (
                <button
                  type="button"
                  onClick={() => handleUndoDelete(toast.undoTrade!)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#1f7a45]/15 px-2.5 py-1 text-[12px] font-semibold text-[#1f7a45] transition-colors duration-150 hover:bg-[#1f7a45]/25"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  {tr(lang, '復原', 'Undo')}
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
    </TickFlashContext.Provider>
  );
}
