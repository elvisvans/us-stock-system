import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Crown,
  Lock,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Star,
  Copy,
  X,
} from 'lucide-react';
import { SlidingNumber } from './components/ui/SlidingNumber';
import { ThinkingOrb, type ThinkingOrbState } from './components/ui/ThinkingOrb';
import { OverviewTab } from './components/OverviewTab';
import { LivePulseTab, ScreenerTab, TrackRecordToolsTab } from './components/SecondaryTabs';
import { ChartModal, SettingsModal, XrayModal } from './components/Modals';
import { tr } from './lib/i18n';
import { computeUsMarketSession, defaultAccountConfig, fmtHktTime } from './lib/risk';
import type {
  AccountConfig,
  CryptoQuote,
  DisplayMode,
  Lang,
  MainTabId,
  TerminalData,
  TierView,
  TradeRecord,
} from './types/trading';

const CRYPTO_DEFS = [
  { symbol: 'BTC', name: 'Bitcoin', binance: 'BTCUSDT', tv_symbol: 'BINANCE:BTCUSDT' },
  { symbol: 'ETH', name: 'Ethereum', binance: 'ETHUSDT', tv_symbol: 'BINANCE:ETHUSDT' },
  { symbol: 'SOL', name: 'Solana', binance: 'SOLUSDT', tv_symbol: 'BINANCE:SOLUSDT' },
  { symbol: 'BNB', name: 'BNB', binance: 'BNBUSDT', tv_symbol: 'BINANCE:BNBUSDT' },
  { symbol: 'XRP', name: 'XRP', binance: 'XRPUSDT', tv_symbol: 'BINANCE:XRPUSDT' },
];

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

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      return localStorage.getItem('ev_react_lang') === 'en' ? 'en' : 'zh';
    } catch {
      return 'zh';
    }
  });
  const [tier, setTier] = useState<TierView>(() => {
    try {
      return localStorage.getItem('ev_react_tier') === 'free' ? 'free' : 'pro';
    } catch {
      return 'pro';
    }
  });
  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => {
    try {
      return localStorage.getItem('ev_react_mode') === 'r' ? 'r' : 'plain';
    } catch {
      return 'plain';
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
  const [activeTab, setActiveTab] = useState<MainTabId>('brief');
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
      return JSON.parse(localStorage.getItem('ev_react_trades') || '[]');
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
  const [syncBanner, setSyncBanner] = useState<{
    visible: boolean;
    state: ThinkingOrbState;
    textZh: string;
    textEn: string;
  }>({ visible: false, state: 'scanning', textZh: '', textEn: '' });
  const [gearOpen, setGearOpen] = useState(false);
  const [chartSym, setChartSym] = useState<string | null>(null);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<{ zh: string; en: string } | null>(null);
  const [calcDraft, setCalcDraft] = useState({
    symbol: '',
    engine: 'VCP_SWING',
    entry: '',
    stop: '',
  });
  const gearRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((zh: string, en: string) => {
    const next = { zh, en };
    setToast(next);
    window.setTimeout(() => setToast((cur) => (cur === next ? null : cur)), 3200);
  }, []);

  const loadSnapshot = useCallback(async (withOrbBanner = false) => {
    if (withOrbBanner) {
      setSyncBanner({
        visible: true,
        state: 'scanning',
        textZh: '正在同步今日市場溫度、精選交易計畫與即時盤口...',
        textEn: 'Syncing market weather, curated trade plans & live quotes...',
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
      setSyncBanner({
        visible: true,
        state: 'done',
        textZh: '快照已同步完成 — 今日簡報、盤中雷達與選股池已更新',
        textEn: 'Snapshot synced — Daily Brief, Live Pulse & Screener updated',
      });
      window.setTimeout(() => setSyncBanner((s) => ({ ...s, visible: false })), 3800);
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
    const id = window.setInterval(fetchLiveCrypto, 10000);
    return () => window.clearInterval(id);
  }, [loadSnapshot, fetchLiveCrypto]);

  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant';
    try {
      localStorage.setItem('ev_react_lang', lang);
    } catch {}
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem('ev_react_tier', tier);
    } catch {}
  }, [tier]);

  useEffect(() => {
    try {
      localStorage.setItem('ev_react_mode', displayMode);
    } catch {}
  }, [displayMode]);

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
        setXrayOpen(false);
        setChartSym(null);
        setSettingsOpen(false);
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

  const session = useMemo(() => computeUsMarketSession(), []);
  const reg = data.etf_scan?.regime;

  // US Core live strip values (all animated via SlidingNumber)
  const usCoreItems = useMemo(() => {
    const ranks: any[] = data.etf_scan?.rankings || [];
    const bySym = Object.fromEntries(ranks.map((r) => [r.symbol, r]));
    const raw = data.macro_desk?.raw || {};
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
  }, [data.etf_scan, data.macro_desk]);

  const toggleWatchlist = (sym: string) => {
    setWatchlist((prev) => {
      const next = prev.includes(sym) ? prev.filter((s) => s !== sym) : [sym, ...prev];
      try {
        localStorage.setItem('ev_react_wl', JSON.stringify(next));
      } catch {}
      showToast(
        prev.includes(sym) ? `已移除自選 ${sym}` : `★ 已加入自選 ${sym}`,
        prev.includes(sym) ? `Removed ${sym} from watchlist` : `★ Saved ${sym} to watchlist`
      );
      return next;
    });
  };

  const handleSaveConfig = (next: AccountConfig) => {
    setConfig(next);
    try {
      localStorage.setItem('ev_react_cfg', JSON.stringify(next));
    } catch {}
    showToast('已更新帳戶參數！', 'Account settings saved!');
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
    showToast('止損已移至保本價位！', 'Stop moved to breakeven!');
  };

  const handleDeleteTrade = (id: number) => {
    setTrades((prev) => {
      const next = prev.filter((t) => t.id !== id);
      try {
        localStorage.setItem('ev_react_trades', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleSendToCalc = (sym: string, engine: string, entry: number, stop: number) => {
    setCalcDraft({
      symbol: sym,
      engine,
      entry: Number(entry).toFixed(2),
      stop: Number(stop).toFixed(2),
    });
    setActiveTab('track');
    showToast(
      `已帶入 ${sym} 進場與止損價至風險算倉器`,
      `Loaded ${sym} entry & stop into Risk Sizer`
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
    showToast('已複製今日訂戶簡報！', 'Copied subscriber daily brief!');
  };

  const navTabs: Array<{ id: MainTabId; label: string }> = [
    { id: 'brief', label: tr(lang, '今日簡報', 'Daily Brief') },
    { id: 'pulse', label: tr(lang, '盤中雷達', 'Live Pulse') },
    { id: 'screener', label: tr(lang, '深度選股池', 'Screener') },
    { id: 'track', label: tr(lang, '戰績與工具', 'Track Record & Tools') },
  ];

  const latestTs =
    data.manifest?.deployed_at || data.buy_opportunities?.generated_at || data.etf_scan?.generated_at;

  const healthColor =
    reg?.light === 'GREEN'
      ? 'text-[#30d158]'
      : reg?.light === 'YELLOW'
        ? 'text-[#ffd60a]'
        : 'text-[#ff453a]';

  return (
    <div className="mx-auto max-w-[1320px] px-3 pb-16 pt-4 sm:px-6">
      {/* APPLE DYNAMIC ISLAND–STYLE FLOATING THINKING ORB BANNER */}
      <AnimatePresence>
        {syncBanner.visible && (
          <motion.div
            id="sync-banner"
            initial={{ opacity: 0, y: -16, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.95 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.45 }}
            className="mx-auto mb-3.5 flex w-fit max-w-full flex-wrap items-center justify-center gap-3 rounded-full border border-white/18 bg-[#12141c]/90 px-4 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.2)] backdrop-blur-2xl"
          >
            <ThinkingOrb state={syncBanner.state} size={22} />
            <span className="text-xs font-medium text-[#f5f5f7]">
              {tr(lang, syncBanner.textZh, syncBanner.textEn)}
            </span>
            <button
              type="button"
              onClick={() => setSyncBanner((s) => ({ ...s, visible: false }))}
              aria-label="Close"
              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-white/10 text-[#a1a1a6] transition hover:bg-white/20 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* APPLE LIQUID GLASS MASTHEAD */}
      <header className="apple-glass relative z-30 mb-3 rounded-[26px] px-4 py-3.5 sm:px-6">
        {/* Top telemetry bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 font-mono font-semibold text-[#f5f5f7]">
              <ThinkingOrb state="live" size={11} />
              EV CAPITAL PRO
            </span>
            <span className="rounded-full border border-white/10 bg-black/35 px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#d1d1d6]">
              {session.label}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px]">
            <span className={`font-semibold ${healthColor}`}>
              {tr(lang, '市場溫度 ', 'HEALTH ')}
              {reg ? <SlidingNumber value={Number(reg.score)} decimals={1} /> : '--'}
              <span className="text-[#8e8e93]"> / 100</span>
            </span>
            <span className="hidden text-white/20 sm:inline">|</span>
            <span className="hidden text-[#8e8e93] sm:inline">
              {tr(lang, '更新：', 'Updated: ')}
              {fmtHktTime(latestTs)}
            </span>
          </div>
        </div>

        {/* Main title + clean subscriber controls */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="apple-wordmark text-2xl font-bold tracking-tight sm:text-[28px]">
                EV CAPITAL
              </h1>
              <span className="font-mono text-[11px] font-medium tracking-[0.16em] text-[#8e8e93]">
                {tr(lang, '美股每日交易簡報', 'US MARKET INTELLIGENCE')}
              </span>
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#8e8e93] sm:hidden">
              {fmtHktTime(latestTs)}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Pro / Free Tier Preview Segmented Switch */}
            <div
              className="inline-flex items-center rounded-full border border-white/12 bg-black/40 p-0.5"
              title={tr(lang, '即時切換 Pro 訂戶視角 vs 免費訪客視角', 'Preview Pro Subscriber vs Free Visitor tier')}
            >
              <button
                type="button"
                id="tier-btn-pro"
                onClick={() => setTier('pro')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  tier === 'pro'
                    ? 'bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                    : 'text-[#8e8e93] hover:text-white'
                }`}
              >
                <Crown className="h-3 w-3 text-[#ffd60a]" />
                <span>{tr(lang, 'Pro 訂戶', 'Pro')}</span>
              </button>
              <button
                type="button"
                id="tier-btn-free"
                onClick={() => setTier('free')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  tier === 'free'
                    ? 'bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                    : 'text-[#8e8e93] hover:text-white'
                }`}
              >
                <Lock className="h-3 w-3 text-[#64d2ff]" />
                <span>{tr(lang, 'Free 預覽', 'Free')}</span>
              </button>
            </div>

            {/* Plain-Language vs Pro R-Multiple Display Switch */}
            <div
              className="inline-flex items-center rounded-full border border-white/12 bg-black/40 p-0.5"
              title={tr(lang, '切換白話漲幅與專業 R 倍數標示', 'Toggle Plain % vs Pro R-multiple labels')}
            >
              <button
                type="button"
                id="mode-btn-plain"
                onClick={() => setDisplayMode('plain')}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  displayMode === 'plain'
                    ? 'bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                    : 'text-[#8e8e93] hover:text-white'
                }`}
              >
                {tr(lang, '白話', 'Plain')}
              </button>
              <button
                type="button"
                id="mode-btn-r"
                onClick={() => setDisplayMode('r')}
                className={`rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                  displayMode === 'r'
                    ? 'bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                    : 'text-[#8e8e93] hover:text-white'
                }`}
              >
                {tr(lang, '專業 R', 'Pro R')}
              </button>
            </div>

            {/* ZH / EN Bilingual Switch */}
            <div className="inline-flex items-center rounded-full border border-white/12 bg-black/40 p-0.5">
              <button
                type="button"
                id="lang-btn-zh"
                onClick={() => setLang('zh')}
                className={`rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                  lang === 'zh'
                    ? 'bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                    : 'text-[#8e8e93] hover:text-white'
                }`}
              >
                中文
              </button>
              <button
                type="button"
                id="lang-btn-en"
                onClick={() => setLang('en')}
                className={`rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                  lang === 'en'
                    ? 'bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                    : 'text-[#8e8e93] hover:text-white'
                }`}
              >
                EN
              </button>
            </div>

            {/* Global Ticker X-Ray */}
            <button
              type="button"
              onClick={() => setXrayOpen(true)}
              className="btn-apple-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium"
            >
              <Search className="h-3.5 w-3.5 text-[#64d2ff]" />
              <span className="hidden sm:inline">{tr(lang, '查股', 'Search')}</span>
              {watchlist.length > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#ffd60a]/20 px-1.5 py-0.2 font-mono text-[10px] font-bold text-[#ffd60a]">
                  <Star className="h-2.5 w-2.5 fill-[#ffd60a]" />
                  {watchlist.length}
                </span>
              )}
              <span className="hidden rounded border border-white/15 bg-black/45 px-1.5 py-0.5 font-mono text-[9px] text-[#8e8e93] md:inline">
                Ctrl+K
              </span>
            </button>

            {/* Gear Menu */}
            <div className="relative" ref={gearRef}>
              <button
                type="button"
                id="btn-gear-menu"
                onClick={() => setGearOpen((v) => !v)}
                aria-label={tr(lang, '更多設定', 'Settings')}
                className="btn-apple-glass inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium"
              >
                <Settings className="h-3.5 w-3.5 text-[#d1d1d6]" />
              </button>
              {gearOpen && (
                <div className="apple-glass absolute right-0 top-[calc(100%+10px)] z-50 w-60 rounded-2xl p-2 shadow-2xl">
                  <div className="px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8e8e93]">
                    {tr(lang, '工作台與預覽', 'Workspace & Preview')}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setGearOpen(false);
                      setSettingsOpen(true);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs text-[#f5f5f7] transition hover:bg-white/10"
                  >
                    <Settings className="h-3.5 w-3.5 text-[#64d2ff]" />
                    {tr(lang, '帳戶規模設定', 'Account Equity Settings')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGearOpen(false);
                      handleCopyBrief();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs text-[#f5f5f7] transition hover:bg-white/10"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#30d158]" />
                    {tr(lang, '複製今日精選文字版', 'Copy Text Daily Brief')}
                  </button>
                  <button
                    type="button"
                    id="btn-preview-orb"
                    onClick={() => {
                      setGearOpen(false);
                      setSyncBanner({
                        visible: true,
                        state: 'scanning',
                        textZh: 'Apple Intelligence 動態光球掃描預覽中（本機預覽模式）...',
                        textEn: 'Apple Intelligence Thinking Orb preview active (local preview)...',
                      });
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs text-[#f5f5f7] transition hover:bg-white/10"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#bf5af2]" />
                    {tr(lang, '預覽動態島掃描光球', 'Preview Dynamic Island Orb')}
                  </button>
                </div>
              )}
            </div>

            {/* Refresh Primary CTA */}
            <button
              type="button"
              onClick={() => loadSnapshot(true)}
              className="btn-apple-primary inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{tr(lang, '同步', 'Sync')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* UNIFIED APPLE GLASS LIVE QUOTE STRIP WITH SLIDING NUMBER */}
      <div
        id="live-key-strip"
        className="apple-glass-soft mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-[20px] px-3.5 py-2.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-[#64d2ff]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#30d158] shadow-[0_0_8px_#30d158]" />
            US CORE
          </span>
          {usCoreItems.map((it) => (
            <button
              key={it.sym}
              type="button"
              onClick={() => setChartSym(it.tvSym)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/35 px-2.5 py-1 font-mono text-xs transition hover:border-white/25 hover:bg-white/10"
            >
              <span className="font-semibold text-[#a1a1a6]">{it.sym}</span>
              <span className="font-bold text-white">
                <SlidingNumber
                  value={it.px}
                  prefix={it.isVix ? '' : '$'}
                  decimals={it.isVix ? 1 : 2}
                />
              </span>
              {it.chg != null && (
                <span className={it.chg >= 0 ? 'font-semibold text-[#30d158]' : 'font-semibold text-[#ff453a]'}>
                  <SlidingNumber value={it.chg} showSign suffix="%" decimals={2} />
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono text-[10px] font-bold tracking-wider text-[#bf5af2]">
            CRYPTO 24/7
          </span>
          {crypto.length > 0 ? (
            crypto.map((c) => (
              <button
                key={c.symbol}
                type="button"
                onClick={() => setChartSym(c.tv_symbol)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/35 px-2.5 py-1 font-mono text-xs transition hover:border-white/25 hover:bg-white/10"
              >
                <span className="font-semibold text-[#a1a1a6]">{c.symbol}</span>
                <span className="font-bold text-white">
                  <SlidingNumber
                    value={c.price}
                    prefix="$"
                    decimals={c.price >= 1000 ? 0 : c.price >= 10 ? 2 : 4}
                  />
                </span>
                {c.change_24h != null && (
                  <span
                    className={
                      c.change_24h >= 0 ? 'font-semibold text-[#30d158]' : 'font-semibold text-[#ff453a]'
                    }
                  >
                    <SlidingNumber value={c.change_24h} showSign suffix="%" decimals={2} />
                  </span>
                )}
              </button>
            ))
          ) : (
            <span className="text-xs text-[#8e8e93]">
              {tr(lang, '載入加密報價...', 'Loading crypto...')}
            </span>
          )}
          <span className="hidden font-mono text-[10px] text-[#6e6e73] xl:inline">{cryptoMeta}</span>
        </div>
      </div>

      {/* 4-TAB APPLE LIQUID GLASS SEGMENTED NAVIGATION */}
      <nav aria-label="Main Navigation" className="mb-6 flex justify-center">
        <div className="apple-glass-soft inline-flex max-w-full flex-wrap justify-center gap-1 rounded-full p-1">
          {navTabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-tab={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`relative rounded-full px-4 py-1.5 text-xs font-semibold transition-colors sm:px-5 sm:text-[13px] ${
                  active ? 'text-white' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="main-nav-pill"
                    transition={{ type: 'spring', bounce: 0.2, duration: 0.42 }}
                    className="absolute inset-0 rounded-full border border-white/22 bg-gradient-to-b from-white/[0.18] to-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.32),0_4px_14px_rgba(0,0,0,0.35)]"
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* ACTIVE SUBSCRIBER VIEW */}
      <main>
        {activeTab === 'brief' && (
          <OverviewTab
            lang={lang}
            tier={tier}
            displayMode={displayMode}
            riskBudgetUsd={riskBudgetUsd}
            onChangeRiskBudget={setRiskBudgetUsd}
            onUnlockProPreview={() => {
              setTier('pro');
              showToast('已切換至 Pro 訂戶完整視角！', 'Switched to Pro Subscriber view!');
            }}
            data={data}
            watchlist={watchlist}
            onToggleWatchlist={toggleWatchlist}
            onOpenChart={setChartSym}
            onSendToCalc={handleSendToCalc}
            onSwitchTab={setActiveTab}
            onCopyBrief={handleCopyBrief}
          />
        )}
        {activeTab === 'pulse' && (
          <LivePulseTab
            lang={lang}
            data={data}
            watchlist={watchlist}
            onToggleWatchlist={toggleWatchlist}
            onOpenChart={setChartSym}
          />
        )}
        {activeTab === 'screener' && (
          <ScreenerTab
            lang={lang}
            data={data}
            onOpenChart={setChartSym}
            onSendToCalc={handleSendToCalc}
          />
        )}
        {activeTab === 'track' && (
          <TrackRecordToolsTab
            lang={lang}
            data={data}
            riskBudgetUsd={riskBudgetUsd}
            onChangeRiskBudget={setRiskBudgetUsd}
            trades={trades}
            calcDraft={calcDraft}
            onChangeDraft={setCalcDraft}
            onAddTrade={handleAddTrade}
            onMoveBe={handleMoveBe}
            onDeleteTrade={handleDeleteTrade}
          />
        )}
      </main>

      <footer className="mt-12 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4 text-[11px] text-[#6e6e73]">
        <span>
          {tr(
            lang,
            'EV Capital Research · 量化市場情報工具，僅供研究參考，非個人化投資顧問建議',
            'EV Capital Research · Quantitative market intelligence for research only — Not Financial Advice'
          )}
        </span>
        <span className="font-mono text-[10px]">
          Apple Liquid Glass · Bento Grid · Sliding Number · Direction Tabs · Thinking Orb
        </span>
      </footer>

      {/* MODALS */}
      <ChartModal symbol={chartSym} lang={lang} onClose={() => setChartSym(null)} />
      <XrayModal
        open={xrayOpen}
        lang={lang}
        data={data}
        watchlist={watchlist}
        onToggleWatchlist={toggleWatchlist}
        onOpenChart={setChartSym}
        onSendToCalc={handleSendToCalc}
        onClose={() => setXrayOpen(false)}
      />
      <SettingsModal
        open={settingsOpen}
        lang={lang}
        config={config}
        onSave={handleSaveConfig}
        onClose={() => setSettingsOpen(false)}
      />

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            className="fixed bottom-5 right-5 z-50 rounded-full border border-white/20 bg-[#161822]/94 px-4 py-2 text-xs font-semibold text-white shadow-2xl backdrop-blur-2xl"
          >
            {tr(lang, toast.zh, toast.en)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
