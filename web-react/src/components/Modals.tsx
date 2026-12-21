import React, { useEffect, useRef, useState } from 'react';
import { X, Star } from 'lucide-react';
import { loc, tr } from '../lib/i18n';
import { fmtCompactUsd, fmtPct } from '../lib/risk';
import type { AccountConfig, Lang, TerminalData } from '../types/trading';

export function ChartModal({
  symbol,
  lang,
  onClose,
}: {
  symbol: string | null;
  lang: Lang;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!symbol || !containerRef.current) return;
    const host = containerRef.current;
    host.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'tradingview-widget-container';
    wrap.style.height = '100%';
    wrap.style.width = '100%';
    const inner = document.createElement('div');
    inner.className = 'tradingview-widget-container__widget';
    inner.style.height = '100%';
    inner.style.width = '100%';
    wrap.appendChild(inner);

    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.async = true;
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.textContent = JSON.stringify({
      autosize: true,
      symbol,
      interval: 'D',
      timezone: 'Asia/Hong_Kong',
      theme: 'dark',
      style: '1',
      locale: lang === 'en' ? 'en' : 'zh_TW',
      allow_symbol_change: true,
      calendar: false,
      studies: ['MASimple@tv-basicstudies'],
      support_host: 'https://www.tradingview.com',
    });
    wrap.appendChild(script);
    host.appendChild(wrap);
    return () => {
      host.innerHTML = '';
    };
  }, [symbol, lang]);

  if (!symbol) return null;
  const isCrypto = symbol.includes(':');
  const cleanSym = isCrypto ? symbol.split(':')[1] : symbol;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="glass-panel flex h-[80vh] w-full max-w-5xl flex-col rounded-2xl p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-lg font-bold text-white">
              {cleanSym} — {tr(lang, '即時互動 K 線圖', 'Live Interactive Chart')}
            </h3>
            {!isCrypto && (
              <>
                <a
                  href={`https://finviz.com/quote.ashx?t=${encodeURIComponent(symbol)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border border-white/20 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-200 hover:border-cyan-400"
                >
                  FINVIZ ↗
                </a>
                <a
                  href={`https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(symbol)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border border-white/20 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-200 hover:border-cyan-400"
                >
                  SEC ↗
                </a>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-full border border-white/20 px-3 py-1 text-xs font-semibold text-slate-200 hover:border-cyan-400"
          >
            <X className="h-3.5 w-3.5" />
            CLOSE
          </button>
        </div>
        <div ref={containerRef} className="tv-chart-shell min-h-0 flex-1 overflow-hidden rounded-xl border border-white/10" />
      </div>
    </div>
  );
}

export function XrayModal({
  open,
  lang,
  data,
  watchlist,
  onToggleWatchlist,
  onOpenChart,
  onSendToCalc,
  onClose,
}: {
  open: boolean;
  lang: Lang;
  data: TerminalData;
  watchlist: string[];
  onToggleWatchlist: (sym: string) => void;
  onOpenChart: (sym: string) => void;
  onSendToCalc: (sym: string, engine: string, entry: number, stop: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');

  if (!open) return null;

  const bo = data.buy_opportunities || {};
  const allPicks: any[] = [
    ...(bo.top_picks || []),
    ...(bo.vcp_buys || []),
    ...(bo.etf_buys || []),
    ...(bo.smallcap_buys || []),
    ...(bo.rs_early_leaders || []),
  ];
  const sym = (query.trim().toUpperCase() || allPicks[0]?.symbol || 'SPY').toUpperCase();
  const pick = allPicks.find((p) => p.symbol === sym);
  const etf = (data.etf_scan?.rankings || []).find((r: any) => r.symbol === sym);
  const vcp = (data.vcp_scan?.candidates || []).find((c: any) => c.symbol === sym);
  const price = pick?.price ?? vcp?.price ?? etf?.price ?? null;
  const chg = pick?.ret_1d ?? vcp?.ret_1d ?? etf?.ret_1d ?? null;
  const starred = watchlist.includes(sym);

  const suggestions = Array.from(
    new Set([
      ...watchlist,
      ...(bo.top_picks || []).slice(0, 6).map((p: any) => p.symbol),
      'SPY',
      'QQQ',
      'IWM',
    ])
  ).slice(0, 10);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="glass-panel w-full max-w-2xl rounded-2xl p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <span className="rounded-full border border-cyan-400/35 bg-cyan-400/12 px-2.5 py-0.5 font-mono text-[10px] font-bold text-cyan-200">
              COMMAND BAR · CTRL+K
            </span>
            <h3 className="mt-1 text-lg font-bold text-white">
              {tr(lang, '全域代號快搜與 X-Ray 透視', 'Global Ticker X-Ray & Command Bar')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/20 px-3 py-1 text-xs font-semibold text-slate-300 hover:border-cyan-400"
          >
            ESC ✕
          </button>
        </div>

        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr(lang, '輸入美股代號 (例: XLC, SYNA, IBB, SPY)...', 'Enter ticker (e.g. XLC, SYNA, IBB, SPY)...')}
          className="mb-3 w-full rounded-xl border border-cyan-400/40 bg-[#05070f] px-3.5 py-2.5 font-mono text-sm font-semibold text-white outline-none focus:border-cyan-300"
        />

        <div className="mb-4 flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setQuery(s)}
              className={`rounded-full border px-2.5 py-1 font-mono text-xs font-semibold ${
                sym === s
                  ? 'border-cyan-400 bg-cyan-400/20 text-white'
                  : 'border-white/12 bg-white/5 text-slate-300 hover:border-cyan-400/50'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-cyan-400/25 bg-[#060812]/80 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <div className="flex items-center gap-2 font-mono text-2xl font-bold text-white">
                <span>{sym}</span>
                <button type="button" onClick={() => onToggleWatchlist(sym)} className="text-amber-300">
                  <Star className={`h-4 w-4 ${starred ? 'fill-amber-300' : ''}`} />
                </button>
                {pick && (
                  <span className="rounded-full border border-cyan-400/35 bg-cyan-400/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                    {pick.engine_type}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-400">{loc(lang, pick?.name || etf?.name || tr(lang, '美股標的', 'US Equity'))}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {pick?.futu_main_flow_usd != null && (
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                      pick.futu_main_flow_usd >= 0
                        ? 'border-emerald-400/45 bg-emerald-400/15 text-emerald-300'
                        : 'border-rose-400/45 bg-rose-400/15 text-rose-300'
                    }`}
                  >
                    {pick.futu_main_flow_usd >= 0
                      ? `${tr(lang, '主力', 'Inst.')} +${fmtCompactUsd(Math.abs(pick.futu_main_flow_usd))}`
                      : `${tr(lang, '派發', 'Dist.')} -${fmtCompactUsd(Math.abs(pick.futu_main_flow_usd))}`}
                  </span>
                )}
                {pick?.futu_spread_pct != null && (
                  <span className="rounded-full border border-amber-400/45 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                    {tr(lang, '價差', 'Spread')} {Number(pick.futu_spread_pct).toFixed(2)}%
                  </span>
                )}
                {pick?.futu_turnover_usd != null && pick.futu_turnover_usd > 0 && (
                  <span className="rounded-full border border-cyan-400/35 bg-cyan-400/12 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-200">
                    {tr(lang, '成交額', 'Turnover')} {fmtCompactUsd(pick.futu_turnover_usd)}
                  </span>
                )}
              </div>
            </div>
            <div className="text-right font-mono">
              <div className="text-xl font-bold text-white">{price != null ? `$${Number(price).toFixed(2)}` : '--'}</div>
              {chg != null && (
                <div className={`text-xs font-bold ${Number(chg) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {fmtPct(Number(chg))}
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenChart(sym);
              }}
              className="btn-neon rounded-full px-4 py-1.5 text-xs font-bold"
            >
              {tr(lang, '開啟即時 K 線', 'Open Live Chart')}
            </button>
            {pick && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSendToCalc(sym, pick.engine_type, pick.entry_price, pick.stop_price);
                }}
                className="rounded-full border border-white/20 px-4 py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-400"
              >
                {tr(lang, '送入算倉', 'Send to Calc')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsModal({
  open,
  lang,
  config,
  onSave,
  onClose,
}: {
  open: boolean;
  lang: Lang;
  config: AccountConfig;
  onSave: (next: AccountConfig) => void;
  onClose: () => void;
}) {
  const [totalEq, setTotalEq] = useState(String(config.account.total_equity_usd));
  const [corePct, setCorePct] = useState(String(config.account.core_swing_allocation_pct));
  const [coreBroker, setCoreBroker] = useState(config.account.core_swing_broker);
  const [scBroker, setScBroker] = useState(config.account.smallcap_broker);

  useEffect(() => {
    if (open) {
      setTotalEq(String(config.account.total_equity_usd));
      setCorePct(String(config.account.core_swing_allocation_pct));
      setCoreBroker(config.account.core_swing_broker);
      setScBroker(config.account.smallcap_broker);
    }
  }, [open, config]);

  if (!open) return null;

  const submit = () => {
    const eq = Math.max(1000, Number(totalEq) || 100000);
    const cp = Math.min(95, Math.max(50, Number(corePct) || 85));
    const sp = Math.round((100 - cp) * 100) / 100;
    onSave({
      ...config,
      account: {
        ...config.account,
        total_equity_usd: eq,
        core_swing_allocation_pct: cp,
        smallcap_allocation_pct: sp,
        core_swing_equity_usd: Math.round(eq * cp) / 100,
        smallcap_equity_usd: Math.round(eq * sp) / 100,
        core_swing_broker: coreBroker.trim() || 'IBKR',
        smallcap_broker: scBroker.trim() || 'FUTU',
      },
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="glass-panel w-full max-w-lg rounded-2xl p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-white">{tr(lang, '帳戶規模與風控參數', 'Account Equity & Risk Limits')}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400">{tr(lang, '總操作資金 (USD)', 'Total Equity (USD)')}</span>
            <input
              type="number"
              value={totalEq}
              onChange={(e) => setTotalEq(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 font-mono text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">{tr(lang, '主帳戶配比 (%)', 'Core Allocation (%)')}</span>
            <input
              type="number"
              value={corePct}
              onChange={(e) => setCorePct(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 font-mono text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">{tr(lang, '主帳戶券商', 'Core Broker')}</span>
            <input
              value={coreBroker}
              onChange={(e) => setCoreBroker(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">{tr(lang, '小盤專桶券商', 'Small-Cap Broker')}</span>
            <input
              value={scBroker}
              onChange={(e) => setScBroker(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-[#060812] px-3 py-2 text-white"
            />
          </label>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/18 px-4 py-1.5 text-xs font-semibold text-slate-300"
          >
            {tr(lang, '取消', 'Cancel')}
          </button>
          <button type="button" onClick={submit} className="btn-neon rounded-full px-4 py-1.5 text-xs font-bold">
            {tr(lang, '儲存並重算', 'Save & Recalculate')}
          </button>
        </div>
      </div>
    </div>
  );
}
