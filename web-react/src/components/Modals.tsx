import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Search, Star, X } from 'lucide-react';
import { loc, tr } from '../lib/i18n';
import { fmtCompactUsd } from '../lib/risk';
import type { QuoteSettings } from '../lib/quoteSettings';
import { SlidingNumber } from './ui/SlidingNumber';
import { TickPrice } from './ui/TickPrice';
import type { AccountConfig, ChartInterval, Lang, TerminalData } from '../types/trading';

function useNativeModalDialog(open: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => onClose();
    dialog.addEventListener('close', handleClose);

    // Pointer-based light dismiss fallback for browsers without closedby="any"
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  return dialogRef;
}

export function ChartModal({
  symbol,
  initialInterval = 'D',
  lang,
  onClose,
}: {
  symbol: string | null;
  initialInterval?: ChartInterval;
  lang: Lang;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const [interval, setInterval] = useState<ChartInterval>(initialInterval);
  const dialogRef = useNativeModalDialog(Boolean(symbol), onClose);

  useEffect(() => {
    setInterval(initialInterval);
  }, [symbol, initialInterval]);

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
      interval,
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
  }, [symbol, interval, lang]);

  const isCrypto = Boolean(symbol?.includes(':'));
  const cleanSym = symbol ? (isCrypto ? symbol.split(':')[1] : symbol) : '';

  const intervals: Array<{ id: ChartInterval; label: string }> = [
    { id: 'D', label: tr(lang, '日線 D', 'Daily') },
    { id: '15', label: '15m' },
    { id: '60', label: '60m' },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as any)}
      className="ev-dialog h-[84dvh] w-[min(1080px,calc(100dvw-1.5rem))] rounded-2xl"
    >
      {symbol && (
        <div className="flex h-full flex-col p-4 sm:p-5">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-[rgba(36,56,46,0.10)] pb-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 id={titleId} className="text-[18px] font-bold tracking-tight text-[#1c2822]">
                <span translate="no">{cleanSym}</span> · {tr(lang, '即時互動 K 線圖', 'Live Interactive Chart')}
              </h2>

              <div
                id="chart-interval-switch"
                role="group"
                aria-label={tr(lang, 'K 線週期', 'Chart timeframe')}
                className="inline-flex items-center rounded-lg border border-[rgba(36,56,46,0.12)] bg-[#f6f1e7] p-0.5 tabular-nums"
              >
                {intervals.map((iv) => (
                  <button
                    key={iv.id}
                    type="button"
                    aria-pressed={interval === iv.id}
                    data-chart-interval={iv.id}
                    onClick={() => setInterval(iv.id)}
                    className={`rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors duration-150 ${
                      interval === iv.id
                        ? 'bg-[#ffffff] text-[#1c2822]'
                        : 'text-[#5c6a63] hover:text-[#1c2822]'
                    }`}
                  >
                    {iv.label}
                  </button>
                ))}
              </div>

              {!isCrypto && (
                <div className="flex items-center gap-1.5">
                  <a
                    href={`https://finviz.com/quote.ashx?t=${encodeURIComponent(symbol)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ev-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] text-[#1f7a45]"
                  >
                    <span>FINVIZ</span>
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                  <a
                    href={`https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(symbol)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ev-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] text-[#1f7a45]"
                  >
                    <span>SEC</span>
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="ev-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              {tr(lang, '關閉', 'Close')}
            </button>
          </div>

          <div
            ref={containerRef}
            className="tv-chart-shell min-h-0 flex-1 overflow-hidden rounded-xl border border-[rgba(36,56,46,0.10)]"
          />
        </div>
      )}
    </dialog>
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
  const titleId = useId();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useNativeModalDialog(open, onClose);

  useEffect(() => {
    if (open && window.matchMedia('(pointer: fine)').matches) {
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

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
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as any)}
      className="ev-dialog w-[min(640px,calc(100dvw-1.5rem))] rounded-2xl"
    >
      {open && (
        <div className="p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 id={titleId} className="text-[18px] font-bold tracking-tight text-[#1c2822]">
                {tr(lang, '全域代號快搜與透視', 'Spotlight Ticker Search')}
              </h2>
              <p className="mt-0.5 text-[13px] text-[#5c6a63]">
                {tr(lang, '快速檢視即時報價、主力流向與交易計畫', 'Inspect live quotes, order flow & trade plan')}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={tr(lang, '關閉快搜視窗', 'Close search dialog')}
              className="ev-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Esc</span>
            </button>
          </div>

          <div className="relative mb-3.5">
            <label htmlFor={inputId} className="sr-only">
              {tr(lang, '搜尋美股代號', 'Search US ticker symbol')}
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5c6a63]"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              id={inputId}
              name="tickerSearch"
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr(
                lang,
                '輸入美股代號（例如 XLC, DUOL, SPY）…',
                'Enter US ticker (e.g. XLC, DUOL, SPY)…'
              )}
              className="ev-input w-full rounded-xl py-2.5 pl-10 pr-4 text-[14px] font-semibold uppercase"
            />
          </div>

          <div className="mb-4 flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setQuery(s)}
                className={`rounded-lg border px-2.5 py-1 text-[13px] font-semibold transition-colors duration-150 ${
                  sym === s
                    ? 'border-[#1f7a45]/55 bg-[#1f7a45]/15 text-[#1c2822]'
                    : 'border-[rgba(36,56,46,0.10)] bg-[#f6f1e7] text-[#3d4c45] hover:border-[rgba(36,56,46,0.20)] hover:text-[#1c2822]'
                }`}
              >
                <span translate="no">{s}</span>
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-[rgba(36,56,46,0.10)] bg-[#f6f1e7] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[rgba(36,56,46,0.10)] pb-3.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span translate="no" className="text-[22px] font-bold tracking-tight text-[#1c2822]">
                    {sym}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleWatchlist(sym)}
                    aria-label={
                      starred
                        ? tr(lang, `從自選移除 ${sym}`, `Remove ${sym} from watchlist`)
                        : tr(lang, `加入自選 ${sym}`, `Add ${sym} to watchlist`)
                    }
                    aria-pressed={starred}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[rgba(36,56,46,0.12)] bg-[#fbf8f2] text-[#a16207] transition-colors duration-150 hover:border-[#a16207]/50"
                  >
                    <Star className={`h-4 w-4 ${starred ? 'fill-[#a16207]' : ''}`} aria-hidden="true" />
                  </button>
                </div>
                <p className="mt-1 text-[13px] text-[#5c6a63]">
                  {loc(lang, pick?.name || etf?.name || tr(lang, '美股標的', 'US Equity'))}
                </p>
                {(pick?.futu_main_flow_usd != null ||
                  pick?.futu_spread_pct != null ||
                  (pick?.futu_turnover_usd != null && pick.futu_turnover_usd > 0)) && (
                  <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] tabular-nums">
                    {pick?.futu_main_flow_usd != null && (
                      <span
                        className={
                          pick.futu_main_flow_usd >= 0
                            ? 'font-medium text-[#178445]'
                            : 'font-medium text-[#c2413a]'
                        }
                      >
                        {pick.futu_main_flow_usd >= 0
                          ? `${tr(lang, '大單吸籌', 'Inst. buying')} +${fmtCompactUsd(Math.abs(pick.futu_main_flow_usd))}`
                          : `${tr(lang, '大單流出', 'Inst. outflow')} -${fmtCompactUsd(Math.abs(pick.futu_main_flow_usd))}`}
                      </span>
                    )}
                    {pick?.futu_spread_pct != null && (
                      <span className="font-medium text-[#a16207]">
                        {tr(lang, '買賣價差', 'Spread')} {Number(pick.futu_spread_pct).toFixed(2)}%
                      </span>
                    )}
                    {pick?.futu_turnover_usd != null && pick.futu_turnover_usd > 0 && (
                      <span className="font-medium text-[#1f7a45]">
                        {tr(lang, '成交額', 'Turnover')} {fmtCompactUsd(pick.futu_turnover_usd)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="shrink-0 text-right tabular-nums">
                <div className="text-[22px] font-bold text-[#1c2822]">
                  {price != null ? <TickPrice symbol={sym} value={Number(price)} prefix="$" decimals={2} /> : '--'}
                </div>
                {chg != null && (
                  <div
                    className={`mt-0.5 text-[13px] font-semibold ${
                      Number(chg) >= 0 ? 'text-[#178445]' : 'text-[#c2413a]'
                    }`}
                  >
                    <SlidingNumber value={Number(chg)} showSign suffix="%" decimals={2} />
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenChart(sym);
                }}
                className="ev-btn-primary rounded-lg px-4 py-2 text-[13px]"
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
                  className="ev-btn-secondary rounded-lg px-4 py-2 text-[13px]"
                >
                  {tr(lang, '送入風險算倉器', 'Open in Risk Sizer')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}

export function SettingsModal({
  open,
  lang,
  config,
  quoteSettings,
  onSave,
  onSaveQuoteSettings,
  onClose,
}: {
  open: boolean;
  lang: Lang;
  config: AccountConfig;
  quoteSettings: QuoteSettings;
  onSave: (next: AccountConfig) => void;
  onSaveQuoteSettings: (next: QuoteSettings) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const baseId = useId();
  const dialogRef = useNativeModalDialog(open, onClose);
  const [totalEq, setTotalEq] = useState(String(config.account.total_equity_usd));
  const [corePct, setCorePct] = useState(String(config.account.core_swing_allocation_pct));
  const [coreBroker, setCoreBroker] = useState(config.account.core_swing_broker);
  const [scBroker, setScBroker] = useState(config.account.smallcap_broker);
  const [finnhubKey, setFinnhubKey] = useState(quoteSettings.customFinnhubKey);
  const [workerUrl, setWorkerUrl] = useState(quoteSettings.workerUrl);

  useEffect(() => {
    if (open) {
      setTotalEq(String(config.account.total_equity_usd));
      setCorePct(String(config.account.core_swing_allocation_pct));
      setCoreBroker(config.account.core_swing_broker);
      setScBroker(config.account.smallcap_broker);
      setFinnhubKey(quoteSettings.customFinnhubKey);
      setWorkerUrl(quoteSettings.workerUrl);
    }
  }, [open, config, quoteSettings]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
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
    onSaveQuoteSettings({
      ...quoteSettings,
      finnhubKey,
      customFinnhubKey: finnhubKey,
      workerUrl,
    });
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as any)}
      className="ev-dialog w-[min(520px,calc(100dvw-1.5rem))] rounded-2xl"
    >
      {open && (
        <form onSubmit={submit} className="p-5 sm:p-6">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 id={titleId} className="text-[18px] font-bold tracking-tight text-[#1c2822]">
              {tr(lang, '帳戶與即時報價設定', 'Account & Live Quote Settings')}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={tr(lang, '關閉設定視窗', 'Close settings')}
              className="ev-btn-ghost inline-flex h-8 w-8 items-center justify-center rounded-lg"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 text-[13px] sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-eq`} className="block font-medium text-[#3d4c45]">
                {tr(lang, '總操作資金 (USD)', 'Total Equity (USD)')}
              </label>
              <input
                id={`${baseId}-eq`}
                name="totalEquityUsd"
                type="number"
                inputMode="decimal"
                autoComplete="off"
                value={totalEq}
                onChange={(e) => setTotalEq(e.target.value)}
                className="ev-input w-full rounded-lg px-3 py-2 text-[14px] tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-core`} className="block font-medium text-[#3d4c45]">
                {tr(lang, '主帳戶配比 (%)', 'Core Allocation (%)')}
              </label>
              <input
                id={`${baseId}-core`}
                name="coreAllocationPct"
                type="number"
                inputMode="decimal"
                autoComplete="off"
                value={corePct}
                onChange={(e) => setCorePct(e.target.value)}
                className="ev-input w-full rounded-lg px-3 py-2 text-[14px] tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-b1`} className="block font-medium text-[#3d4c45]">
                {tr(lang, '常用券商 A', 'Primary Broker')}
              </label>
              <input
                id={`${baseId}-b1`}
                name="primaryBroker"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={coreBroker}
                onChange={(e) => setCoreBroker(e.target.value)}
                className="ev-input w-full rounded-lg px-3 py-2 text-[14px]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-b2`} className="block font-medium text-[#3d4c45]">
                {tr(lang, '常用券商 B', 'Secondary Broker')}
              </label>
              <input
                id={`${baseId}-b2`}
                name="secondaryBroker"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={scBroker}
                onChange={(e) => setScBroker(e.target.value)}
                className="ev-input w-full rounded-lg px-3 py-2 text-[14px]"
              />
            </div>
          </div>

          <div className="mt-5 space-y-3 rounded-xl border border-[rgba(36,56,46,0.10)] bg-[#f6f1e7] p-3.5">
            <div>
              <div className="text-[13px] font-semibold text-[#1c2822]">
                {tr(lang, '即時報價來源', 'Live quote sources')}
              </div>
              <p className="mt-1 text-[12px] leading-relaxed text-[#5c6a63]">
                {tr(
                  lang,
                  '盤中以 Finnhub WebSocket 跳動；盤前／盤後與斷線時改由 Worker 每 10 秒補抓。自訂 Key 與 Worker URL 只存在此瀏覽器。',
                  'Regular hours use the Finnhub WebSocket; pre/after-hours and disconnects poll the Worker every 10 seconds. A custom key and Worker URL stay in this browser only.'
                )}
              </p>
              {(quoteSettings.usingDefaultFinnhubKey || !finnhubKey.trim()) && (
                <p className="mt-1.5 text-[12px] leading-relaxed text-[#166b3a]">
                  {tr(
                    lang,
                    '目前使用內建免費 Finnhub Key。若要改用自己的額度，可在下方輸入並儲存。',
                    'The built-in free Finnhub key is active. Enter your own key below to override it.'
                  )}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-finnhub`} className="block font-medium text-[#3d4c45]">
                {tr(lang, 'Finnhub API Key', 'Finnhub API Key')}
              </label>
              <input
                id={`${baseId}-finnhub`}
                name="finnhubApiKey"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={finnhubKey}
                onChange={(e) => setFinnhubKey(e.target.value)}
                placeholder={tr(lang, '留空則使用內建免費 Key', 'Leave blank to use the built-in free key')}
                className="ev-input w-full rounded-lg px-3 py-2 text-[14px]"
              />
              <a
                href="https://finnhub.io/register"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-[12px] text-[#1f7a45] hover:underline"
              >
                {tr(lang, '免費申請 Finnhub Key', 'Get a free Finnhub key')}
              </a>
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-worker`} className="block font-medium text-[#3d4c45]">
                {tr(lang, 'Cloudflare Worker URL（選填）', 'Cloudflare Worker URL (optional)')}
              </label>
              <input
                id={`${baseId}-worker`}
                name="cloudflareWorkerUrl"
                type="url"
                autoComplete="off"
                spellCheck={false}
                value={workerUrl}
                onChange={(e) => setWorkerUrl(e.target.value)}
                placeholder="https://your-worker.workers.dev"
                className="ev-input w-full rounded-lg px-3 py-2 text-[14px]"
              />
            </div>
          </div>

          <div className="mt-6 flex justify-end gap-2.5 border-t border-[rgba(36,56,46,0.10)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="ev-btn-secondary rounded-lg px-4 py-2 text-[13px]"
            >
              {tr(lang, '取消', 'Cancel')}
            </button>
            <button
              type="submit"
              className="ev-btn-primary rounded-lg px-4 py-2 text-[13px]"
            >
              {tr(lang, '儲存設定', 'Save Changes')}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
