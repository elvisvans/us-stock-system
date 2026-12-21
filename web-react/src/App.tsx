import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { RefreshCw, Search, Settings, Star, Sparkles } from 'lucide-react';
import { SlidingNumber } from './components/ui/SlidingNumber';
import { ThinkingOrb, type ThinkingOrbState } from './components/ui/ThinkingOrb';
import { OverviewTab } from './components/OverviewTab';
import {
  DeemerEtfTab,
  JournalSizingTab,
  MacroAuditTab,
  MinerviniVcpTab,
  SessionsSmallCapTab,
} from './components/SecondaryTabs';
import { ChartModal, SettingsModal, XrayModal } from './components/Modals';
import { tr } from './lib/i18n';
import {
  computeUsMarketSession,
  defaultAccountConfig,
  evaluateRiskStatus,
  fmtHktTime,
} from './lib/risk';
import type {
  AccountConfig,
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

async function fetchOpt(url: string) {
  try {
    const r = await fetch(url, { cache: 'no-store' });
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
  const [activeTab, setActiveTab] = useState<MainTabId>('overview');
  const [data, setData] = useState<TerminalData>({
    manifest: null,
    etf_scan: null,
    vcp_scan: null,
    smallcap_scan: null,
    buy_opportunities: null,
    macro_desk: null,
    signal_ledger: null,
    scan_history: [],
    dataSourceLabel: '本機即時掃描快照',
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
  const [toast, setToast] = useState<string>('');
  const [calcDraft, setCalcDraft] = useState({
    symbol: '',
    engine: 'VCP_SWING',
    entry: '',
    stop: '',
    level: 2,
  });
  const gearRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3000);
  }, []);

  const loadSnapshot = useCallback(async (withOrbBanner = false) => {
    if (withOrbBanner) {
      setSyncBanner({
        visible: true,
        state: 'scanning',
        textZh: '正在同步最新全市場三引擎與富途盤口快照...',
        textEn: 'Syncing 3-engine market scan & Futu quote snapshot...',
      });
    }
    const bust = `?t=${Date.now()}`;
    const [man, etf, vcp, sc, bo, mac, led, hist] = await Promise.all([
      fetchOpt('./data/manifest.json' + bust),
      fetchOpt('./data/deemer_etf_latest.json' + bust),
      fetchOpt('./data/minervini_vcp_latest.json' + bust),
      fetchOpt('./data/smallcap_radar_latest.json' + bust),
      fetchOpt('./data/buy_opportunities_latest.json' + bust),
      fetchOpt('./data/macro_desk_latest.json' + bust),
      fetchOpt('./data/signal_ledger.json' + bust),
      fetchOpt('./data/scan_history.json' + bust),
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
      dataSourceLabel: man?.github_event ? 'GitHub live-data 分支' : '本機即時掃描快照',
    });
    if (mac?.crypto_snapshot?.length) {
      setCrypto((prev) => (prev.length ? prev : mac.crypto_snapshot));
    }
    if (withOrbBanner) {
      setSyncBanner({
        visible: true,
        state: 'done',
        textZh: '快照同步完成！已更新大盤燈號、機會卡片與盤別異動。',
        textEn: 'Snapshot synced! Regime, opportunities & session movers updated.',
      });
      window.setTimeout(() => setSyncBanner((s) => ({ ...s, visible: false })), 3800);
    }
  }, []);

  const fetchLiveCrypto = useCallback(async () => {
    try {
      const syms = encodeURIComponent(JSON.stringify(CRYPTO_DEFS.map((c) => c.binance)));
      const r = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${syms}`, { cache: 'no-store' });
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
        const clk = new Date().toLocaleTimeString('zh-HK', {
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
  const riskStatus = useMemo(
    () => evaluateRiskStatus(trades, config, Number(reg?.recommended_exposure_level ?? 2)),
    [trades, config, reg]
  );

  // US Core live strip values (with SlidingNumber)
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
        prev.includes(sym)
          ? tr(lang, `已移除自選 ${sym}`, `Removed ${sym} from watchlist`)
          : tr(lang, `★ 已加入自選 ${sym}`, `★ Starred ${sym}`)
      );
      return next;
    });
  };

  const handleSaveConfig = (next: AccountConfig) => {
    setConfig(next);
    try {
      localStorage.setItem('ev_react_cfg', JSON.stringify(next));
    } catch {}
    showToast(tr(lang, '已更新帳戶與風控參數！', 'Account settings updated!'));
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
    showToast(tr(lang, `已寫入開倉日誌：${draft.symbol}`, `Logged open trade: ${draft.symbol}`));
  };

  const handleMoveBe = (id: number) => {
    setTrades((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, current_stop: t.entry_price } : t));
      try {
        localStorage.setItem('ev_react_trades', JSON.stringify(next));
      } catch {}
      return next;
    });
    showToast(tr(lang, '止損已上移至成本保本！', 'Stop moved to breakeven!'));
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
      level: riskStatus.core_swing.effective_exposure_level,
    });
    setActiveTab('journal');
  };

  const handleCopyBrief = () => {
    const picks = (data.buy_opportunities?.top_picks || []).slice(0, 4);
    const lines = [
      `[EV Capital | Desk Brief]`,
      `Regime: ${reg?.light || '--'} ${reg?.score ?? '--'}/100 (Level ${reg?.recommended_exposure_level ?? '--'})`,
      ...picks.map((p: any) => `- ${p.symbol} In $${p.entry_price} / Stop $${p.stop_price} / 2R $${p.target_2r}`),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    showToast(tr(lang, '已複製今日晨會簡報！', 'Copied morning desk brief!'));
  };

  const handleCopyTvPicks = () => {
    const syms = Array.from(new Set((data.buy_opportunities?.top_picks || []).map((p: any) => p.symbol)));
    if (syms.length) navigator.clipboard?.writeText(syms.join(',')).catch(() => {});
    showToast(tr(lang, `已複製 ${syms.length} 檔 TradingView 清單！`, `Copied ${syms.length} TradingView tickers!`));
  };

  const navTabs: Array<{ id: MainTabId; label: string }> = [
    { id: 'overview', label: tr(lang, '01 · 今日總覽', '01 · Overview') },
    { id: 'smallcap', label: tr(lang, '02 · 盤別與小盤', '02 · Sessions & Small-Cap') },
    { id: 'deemer', label: tr(lang, '03 · Deemer ETF', '03 · Deemer ETF') },
    { id: 'vcp', label: tr(lang, '04 · Minervini VCP', '04 · Minervini VCP') },
    { id: 'journal', label: tr(lang, '05 · 算倉與日誌', '05 · Sizing & Journal') },
    { id: 'macro', label: tr(lang, '06 · 宏觀與驗證', '06 · Macro & Audit') },
  ];

  const latestTs =
    data.manifest?.deployed_at || data.buy_opportunities?.generated_at || data.etf_scan?.generated_at;

  return (
    <div className="mx-auto max-w-[1380px] px-3 pb-14 pt-4 sm:px-6">
      {/* SYNC PROGRESS BANNER WITH LIBRARIES.DEV THINKING ORB */}
      {syncBanner.visible && (
        <div
          id="sync-banner"
          className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-400/40 bg-[#0d1124]/92 px-4 py-2.5 shadow-[0_10px_30px_rgba(0,240,255,0.16)] backdrop-blur-xl"
        >
          <div className="flex items-center gap-3">
            <ThinkingOrb state={syncBanner.state} size={24} />
            <span className="text-xs font-semibold text-white">
              {tr(lang, syncBanner.textZh, syncBanner.textEn)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSyncBanner((s) => ({ ...s, visible: false }))}
            className="rounded-full border border-white/20 px-2.5 py-0.5 font-mono text-[10px] font-bold text-slate-300 hover:border-cyan-400 hover:text-white"
          >
            HIDE
          </button>
        </div>
      )}

      {/* COMPACT 2-LAYER MASTHEAD */}
      <header className="glass-panel relative z-30 mb-3 rounded-2xl px-5 py-3.5">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden rounded-t-2xl bg-gradient-to-r from-cyan-400 via-violet-500 to-emerald-400" />

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-cyan-400/12 px-2.5 py-0.5 font-mono font-bold text-cyan-200">
              <ThinkingOrb state="live" size={12} />
              REACT · MOTION
            </span>
            <span className="rounded-full border border-white/15 bg-white/8 px-2.5 py-0.5 font-mono font-semibold text-slate-100">
              {session.label}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono font-semibold">
            <span
              className={
                reg?.light === 'GREEN'
                  ? 'text-emerald-400'
                  : reg?.light === 'YELLOW'
                    ? 'text-amber-300'
                    : 'text-rose-400'
              }
            >
              {tr(lang, '大盤：', 'REGIME: ')}
              {reg ? <SlidingNumber value={Number(reg.score)} decimals={1} /> : '--'}
            </span>
            <span className="text-slate-600">/</span>
            <span className="text-emerald-400">ELDER 6%: {riskStatus.core_swing.elder_heat_pct}%</span>
            <span className="text-slate-600">/</span>
            <span className="text-emerald-400">
              {tr(lang, '小盤：', 'SC: ')}
              {riskStatus.smallcap.daily_r}R
            </span>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-2.5">
          <div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="wordmark-gradient text-2xl font-bold tracking-tight sm:text-3xl">EV CAPITAL</h1>
              <span className="font-mono text-xs font-semibold tracking-widest text-cyan-300/90">
                // LIVE TERMINAL
              </span>
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              {tr(lang, '數據掃描：', 'Scan: ')}
              {fmtHktTime(latestTs)}
              {data.etf_scan?.data_as_of
                ? tr(lang, ` (美股日線 ${data.etf_scan.data_as_of})`, ` (US Daily ${data.etf_scan.data_as_of})`)
                : ''}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setXrayOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:bg-cyan-400/10 hover:text-white"
            >
              <Search className="h-3.5 w-3.5 text-cyan-300" />
              <span>{tr(lang, '透視', 'X-Ray')}</span>
              <span className="rounded border border-white/15 bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                Ctrl+K
              </span>
            </button>

            <button
              type="button"
              onClick={() => setXrayOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-white"
            >
              <Star className="h-3.5 w-3.5 text-amber-300" />
              <span>{tr(lang, '自選', 'Watchlist')}</span>
              <span className="rounded-full bg-cyan-400/20 px-1.5 font-mono text-[10px] font-bold text-cyan-200">
                {watchlist.length}
              </span>
            </button>

            <div className="inline-flex items-center rounded-full border border-white/15 bg-white/5 p-0.5">
              <button
                type="button"
                id="lang-btn-zh"
                onClick={() => setLang('zh')}
                className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-bold transition ${
                  lang === 'zh'
                    ? 'bg-gradient-to-r from-cyan-500/30 to-violet-500/30 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                中文
              </button>
              <button
                type="button"
                id="lang-btn-en"
                onClick={() => setLang('en')}
                className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-bold transition ${
                  lang === 'en'
                    ? 'bg-gradient-to-r from-cyan-500/30 to-violet-500/30 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>

            <div className="relative" ref={gearRef}>
              <button
                type="button"
                id="btn-gear-menu"
                onClick={() => setGearOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-white"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>{tr(lang, '設定', 'Settings')}</span>
              </button>
              {gearOpen && (
                <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-56 rounded-2xl border border-cyan-400/30 bg-[#0b0d19]/96 p-2 shadow-2xl backdrop-blur-xl">
                  <div className="px-2.5 py-1 font-mono text-[10px] font-bold uppercase text-slate-500">
                    {tr(lang, '工作台設定', 'Workspace Settings')}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setGearOpen(false);
                      setSettingsOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-cyan-400/12 hover:text-white"
                  >
                    <Settings className="h-3.5 w-3.5 text-cyan-300" />
                    {tr(lang, '帳戶與風控參數', 'Account & Risk Limits')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGearOpen(false);
                      setSyncBanner({
                        visible: true,
                        state: 'scanning',
                        textZh: 'Thinking Orb 掃描狀態預覽中（本地預覽模式，未連線正式站）...',
                        textEn: 'Thinking Orb scanning preview active (local preview only)...',
                      });
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-cyan-400/12 hover:text-white"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                    {tr(lang, '預覽掃描光球橫幅', 'Preview Thinking Orb Banner')}
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => loadSnapshot(true)}
              className="btn-neon inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{tr(lang, '重載快照', 'Refresh')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* UNIFIED LIVE KEY STRIP WITH MOTION-PRIMITIVES SLIDING NUMBER */}
      <div
        id="live-key-strip"
        className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-cyan-400/20 bg-[#0c0e1a]/82 px-3.5 py-2 backdrop-blur-xl"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-cyan-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            US CORE
          </span>
          {usCoreItems.map((it) => (
            <button
              key={it.sym}
              type="button"
              onClick={() => setChartSym(it.tvSym)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-xs transition hover:border-cyan-400/60 hover:bg-cyan-400/10"
            >
              <span className="font-bold text-slate-300">{it.sym}</span>
              <span className="font-bold text-white">
                <SlidingNumber
                  value={it.px}
                  prefix={it.isVix ? '' : '$'}
                  decimals={it.isVix ? 1 : 2}
                />
              </span>
              {it.chg != null && (
                <span className={it.chg >= 0 ? 'font-bold text-emerald-400' : 'font-bold text-rose-400'}>
                  <SlidingNumber value={it.chg} showSign suffix="%" decimals={2} />
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] font-bold tracking-wider text-violet-300">CRYPTO 24/7</span>
          {crypto.length > 0 ? (
            crypto.map((c) => (
              <button
                key={c.symbol}
                type="button"
                onClick={() => setChartSym(c.tv_symbol)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-xs transition hover:border-cyan-400/60 hover:bg-cyan-400/10"
              >
                <span className="font-bold text-slate-300">{c.symbol}</span>
                <span className="font-bold text-white">
                  <SlidingNumber
                    value={c.price}
                    prefix="$"
                    decimals={c.price >= 1000 ? 0 : c.price >= 10 ? 2 : 4}
                  />
                </span>
                {c.change_24h != null && (
                  <span className={c.change_24h >= 0 ? 'font-bold text-emerald-400' : 'font-bold text-rose-400'}>
                    <SlidingNumber value={c.change_24h} showSign suffix="%" decimals={2} />
                  </span>
                )}
              </button>
            ))
          ) : (
            <span className="text-xs text-slate-500">{tr(lang, '載入加密報價...', 'Loading crypto...')}</span>
          )}
          <span className="font-mono text-[10px] text-slate-500">{cryptoMeta}</span>
        </div>
      </div>

      {/* 6-TAB MOTION PILL NAVIGATION */}
      <nav aria-label="Main Navigation" className="mb-5 flex flex-wrap justify-center gap-1.5">
        {navTabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              data-tab={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`relative rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                active ? 'text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="main-nav-pill"
                  transition={{ type: 'spring', bounce: 0.22, duration: 0.42 }}
                  className="absolute inset-0 rounded-full border border-cyan-400/55 bg-gradient-to-r from-cyan-500/22 via-sky-500/18 to-violet-500/25 shadow-[0_0_18px_rgba(0,240,255,0.2)]"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* ACTIVE TAB VIEW */}
      <main>
        {activeTab === 'overview' && (
          <OverviewTab
            lang={lang}
            data={data}
            config={config}
            riskStatus={riskStatus}
            watchlist={watchlist}
            onToggleWatchlist={toggleWatchlist}
            onOpenChart={setChartSym}
            onSendToCalc={handleSendToCalc}
            onSwitchTab={setActiveTab}
            onCopyBrief={handleCopyBrief}
            onCopyTvPicks={handleCopyTvPicks}
          />
        )}
        {activeTab === 'smallcap' && (
          <SessionsSmallCapTab
            lang={lang}
            data={data}
            watchlist={watchlist}
            onToggleWatchlist={toggleWatchlist}
            onOpenChart={setChartSym}
            onSendToCalc={handleSendToCalc}
          />
        )}
        {activeTab === 'deemer' && (
          <DeemerEtfTab
            lang={lang}
            data={data}
            watchlist={watchlist}
            onToggleWatchlist={toggleWatchlist}
            onOpenChart={setChartSym}
            onSendToCalc={handleSendToCalc}
          />
        )}
        {activeTab === 'vcp' && (
          <MinerviniVcpTab
            lang={lang}
            data={data}
            watchlist={watchlist}
            onToggleWatchlist={toggleWatchlist}
            onOpenChart={setChartSym}
            onSendToCalc={handleSendToCalc}
          />
        )}
        {activeTab === 'journal' && (
          <JournalSizingTab
            lang={lang}
            config={config}
            trades={trades}
            calcDraft={calcDraft}
            onChangeDraft={setCalcDraft}
            onAddTrade={handleAddTrade}
            onMoveBe={handleMoveBe}
            onDeleteTrade={handleDeleteTrade}
          />
        )}
        {activeTab === 'macro' && <MacroAuditTab lang={lang} data={data} />}
      </main>

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4 font-mono text-[11px] text-slate-500">
        <span>EV Capital · Live Terminal (React + Vite + Tailwind + Motion Branch)</span>
        <span>Bento Grid · Sliding Number · Direction Aware Tabs · Thinking Orbs</span>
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

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-full border border-cyan-400/50 bg-[#0b0e1e]/95 px-4 py-2 text-xs font-semibold text-white shadow-xl backdrop-blur-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
