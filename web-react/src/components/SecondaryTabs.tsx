import React, { useId, useMemo, useState } from 'react';
import { ArrowUpRight, LineChart, Search, Star, Trash2 } from 'lucide-react';
import { BentoGrid, BentoGridItem } from './ui/BentoGrid';
import { DirectionAwareTabs, type DirectionTabItem } from './ui/DirectionAwareTabs';
import { SlidingNumber } from './ui/SlidingNumber';
import { TickPrice } from './ui/TickPrice';
import { loc, tr } from '../lib/i18n';
import {
  computeCappedPositionSize,
  getCandidateDollarVolM,
  getCandidateLukTier,
  isCandidatePullback,
} from '../lib/martinLuk';
import { fmtCompactUsd, fmtHktShort, fmtPct, fmtUsd } from '../lib/risk';
import { parseRsRank, sortScreenerByRsDesc } from '../lib/screenerSort';
import type { ChartInterval, FreshScanItem, Lang, TerminalData, TradeRecord } from '../types/trading';

/* =========================================================================
   TAB 3: LIVE PULSE (Direction-Aware Sessions + Macro Calendar)
   ========================================================================= */
export function LivePulseTab({
  lang,
  data,
  watchlist,
  onToggleWatchlist,
  onOpenChart,
}: {
  lang: Lang;
  data: TerminalData;
  watchlist: string[];
  onToggleWatchlist: (sym: string) => void;
  onOpenChart: (sym: string) => void;
}) {
  const [activeTab, setActiveTab] = useState('');
  const [min2, setMin2] = useState<boolean | null>(null);

  const fresh = data.smallcap_scan?.fresh_scans || {};
  const keys = ['overnight', 'premarket', 'afterhours', 'news'].filter(
    (k) => Array.isArray(fresh[k]?.items) && fresh[k].items.length > 0
  );
  const curTab = keys.includes(activeTab) ? activeTab : keys[0] || '';
  const ovItems: FreshScanItem[] = fresh.overnight?.items || [];
  const ovGe2 = ovItems.filter((it) => Number(it.overnight_price ?? it.price ?? 0) >= 2).length;
  const min2On = min2 !== null ? min2 : ovGe2 >= 3;

  const sessionTabs: DirectionTabItem[] = useMemo(() => {
    const labelMap: Record<string, string> = {
      overnight: tr(lang, '美股隔夜盤', 'Overnight'),
      premarket: tr(lang, '盤前異動', 'Pre-Market'),
      afterhours: tr(lang, '盤後異動', 'After-Hours'),
      news: tr(lang, '24h 催化新聞', '24h News'),
    };
    return keys.map((k) => {
      const items: FreshScanItem[] = fresh[k]?.items || [];
      const rows =
        k === 'overnight' && min2On
          ? items.filter((it) => Number(it.overnight_price ?? it.price ?? 0) >= 2)
          : items;
      return {
        id: k,
        label: labelMap[k] || k,
        count: items.length,
        content: (
          <div
            tabIndex={0}
            role="region"
            aria-label={labelMap[k] || k}
            className="ev-table-scroll"
          >
            {rows.length === 0 ? (
              <p className="py-6 text-[14px] text-[#8b95a7]">
                {tr(
                  lang,
                  '目前無股價 ≥ $2 標的，可點右側按鈕查看全部。',
                  'No movers ≥ $2 right now. Toggle the filter to view all.'
                )}
              </p>
            ) : (
              <table className="w-full border-collapse text-[13px] tabular-nums">
                <caption className="sr-only">{labelMap[k] || k}</caption>
                <thead>
                  <tr className="border-b border-white/[0.1] text-left text-[12px] font-semibold text-[#8b95a7]">
                    <th scope="col" className="sticky left-0 z-10 bg-[#10141a] py-2.5 pr-4">
                      {tr(lang, '代號', 'Ticker')}
                    </th>
                    <th scope="col" className="py-2.5 pr-4">
                      {tr(lang, '行情與催化摘要', 'Move & Catalyst')}
                    </th>
                    <th scope="col" className="hidden py-2.5 pr-4 sm:table-cell">
                      {tr(lang, '來源', 'Source')}
                    </th>
                    <th scope="col" className="hidden py-2.5 text-right sm:table-cell">
                      {tr(lang, '時間', 'Time')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 20).map((it, idx) => {
                    const sym = it.symbol || (it.tickers && it.tickers[0]) || '';
                    const isOv = k === 'overnight';
                    const px = isOv ? (it.overnight_price ?? it.price) : it.price;
                    const chg = isOv ? (it.overnight_change_ratio ?? it.change_pct) : it.change_pct;
                    const turn = isOv ? (it.overnight_turnover ?? it.turnover) : it.turnover;
                    const vol = isOv ? (it.overnight_volume ?? it.volume) : it.volume;
                    const starred = sym ? watchlist.includes(sym) : false;

                    return (
                      <tr
                        key={`${k}-${sym}-${idx}`}
                        className="border-b border-white/[0.06] transition-colors duration-150 hover:bg-white/[0.03]"
                      >
                        <th
                          scope="row"
                          className="sticky left-0 z-10 whitespace-nowrap bg-[#10141a] py-3 pr-4 text-left font-bold text-[#f3f5f8]"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <span translate="no">{sym || '--'}</span>
                            {sym && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenChart(sym)}
                                  aria-label={tr(lang, `開啟 ${sym} K 線`, `Open chart for ${sym}`)}
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.1] bg-[#0c0f14] text-[#38bdf8] transition-colors duration-150 hover:border-[#38bdf8]/60"
                                >
                                  <LineChart className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onToggleWatchlist(sym)}
                                  aria-label={
                                    starred
                                      ? tr(lang, `移除自選 ${sym}`, `Remove ${sym} from watchlist`)
                                      : tr(lang, `加入自選 ${sym}`, `Add ${sym} to watchlist`)
                                  }
                                  aria-pressed={starred}
                                  className={`inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors duration-150 ${
                                    starred
                                      ? 'border-[#fbbf24]/50 bg-[#fbbf24]/15 text-[#fbbf24]'
                                      : 'border-white/[0.1] bg-[#0c0f14] text-[#8b95a7] hover:text-[#fbbf24]'
                                  }`}
                                >
                                  <Star
                                    className={`h-3.5 w-3.5 ${starred ? 'fill-[#fbbf24]' : ''}`}
                                    aria-hidden="true"
                                  />
                                </button>
                              </>
                            )}
                          </span>
                        </th>
                        <td className="py-3 pr-4 leading-relaxed text-[#d5dce6]">
                          {chg != null && (
                            <span className="mr-2.5 inline-flex items-baseline gap-1">
                              <strong className="font-semibold text-[#f3f5f8]">
                                <TickPrice symbol={sym} value={Number(px || 0)} prefix="$" decimals={2} />
                              </strong>
                              <span
                                className={
                                  Number(chg) >= 0
                                    ? 'font-semibold text-[#34d399]'
                                    : 'font-semibold text-[#f87171]'
                                }
                              >
                                ({fmtPct(Number(chg))})
                              </span>
                            </span>
                          )}
                          {isOv && turn != null && Number(turn) > 0 && (
                            <span className="mr-2.5 text-[#38bdf8]">
                              {tr(lang, '成交額', 'Val')} {fmtCompactUsd(Number(turn))}
                            </span>
                          )}
                          {isOv && vol != null && (
                            <span className="mr-2.5 text-[#8b95a7]">
                              {tr(lang, '量', 'Vol')} {Number(vol).toLocaleString('en-US')}
                            </span>
                          )}
                          <span className="text-[#d5dce6]">{it.title || it.name || it.company || ''}</span>
                          {it.link && (
                            <a
                              href={it.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ml-2 inline-flex items-center font-medium text-[#38bdf8] transition-colors duration-150 hover:text-[#7dd3fc]"
                            >
                              {tr(lang, '原文', 'Source')}
                              <ArrowUpRight className="ml-0.5 h-3.5 w-3.5" aria-hidden="true" />
                            </a>
                          )}
                        </td>
                        <td className="hidden whitespace-nowrap py-3 pr-4 text-[#8b95a7] sm:table-cell">
                          {it.publisher || it.source || '--'}
                        </td>
                        <td className="hidden whitespace-nowrap py-3 text-right text-[#8b95a7] sm:table-cell">
                          {it.time_label || it.published || '--'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ),
      };
    });
  }, [fresh, keys, lang, min2On, onOpenChart, onToggleWatchlist, watchlist]);

  const upcomingEvents: any[] = data.macro_desk?.calendar?.upcoming || [];

  return (
    <div className="space-y-6">
      <section id="pulse-fresh-scans" className="ev-panel rounded-2xl p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#f3f5f8]">
              {tr(lang, '即時盤別與新聞催化雷達', 'Live Session Movers & News Pulse')}
            </h2>
            <p className="mt-0.5 text-[13px] text-[#8b95a7]">
              {tr(
                lang,
                '僅顯示實際取得即時報價的盤別，無資料時自動隱藏',
                'Displays only sessions with verified live quotes; empty feeds stay hidden'
              )}
            </p>
          </div>
          <span className="text-[13px] tabular-nums text-[#8b95a7]">
            {data.smallcap_scan?.generated_at ? `${fmtHktShort(data.smallcap_scan.generated_at)} HKT` : '--'}
          </span>
        </div>

        {sessionTabs.length > 0 ? (
          <DirectionAwareTabs
            tabs={sessionTabs}
            activeId={curTab}
            onChange={setActiveTab}
            layoutId="pulse-dir-tab"
            ariaLabel={tr(lang, '盤別分類', 'Market session feeds')}
            rightSlot={
              curTab === 'overnight' && ovItems.length > 0 ? (
                <button
                  type="button"
                  aria-pressed={min2On}
                  onClick={() => setMin2(!min2On)}
                  className={`rounded-lg border px-3 py-1.5 text-[12px] font-semibold tabular-nums transition-colors duration-150 ${
                    min2On
                      ? 'border-[#fbbf24]/55 bg-[#fbbf24]/15 text-[#fbbf24]'
                      : 'border-white/[0.1] bg-[#0c0f14] text-[#b8c1cf] hover:text-[#f3f5f8]'
                  }`}
                >
                  {min2On ? '✓ ' : ''}
                  {tr(lang, `≥ $2 主力 (${ovGe2}/${ovItems.length})`, `≥ $2 only (${ovGe2}/${ovItems.length})`)}
                </button>
              ) : null
            }
          />
        ) : (
          <p className="py-4 text-[14px] text-[#8b95a7]">
            {tr(lang, '目前無可顯示的盤別資料。', 'No session feeds available right now.')}
          </p>
        )}
      </section>

      {/* Upcoming Macro Events */}
      <section className="ev-panel rounded-2xl p-5 sm:p-6">
        <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#f3f5f8]">
          {tr(lang, '近期美國重磅宏觀事件日曆 (HKT)', 'Upcoming Major US Macro Events (HKT)')}
        </h2>
        {upcomingEvents.length === 0 ? (
          <p className="mt-3 text-[14px] text-[#8b95a7]">
            {tr(lang, '近期無高影響宏觀排程。', 'No high-impact macro releases scheduled.')}
          </p>
        ) : (
          <ul className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="list">
            {upcomingEvents.slice(0, 6).map((ev, i) => (
              <li
                key={i}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0c0f14] px-4 py-3 text-[13px]"
              >
                <div className="flex min-w-0 items-baseline gap-2.5">
                  <span className="shrink-0 font-bold text-[#f87171]">{ev.code}</span>
                  <span className="truncate font-medium text-[#f3f5f8]">{loc(lang, ev.title)}</span>
                </div>
                <span className="shrink-0 font-medium tabular-nums text-[#38bdf8]">{ev.datetime_hkt}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* =========================================================================
   TAB 2: SCREENER (Sectors & ETFs / Breakouts / Fast Movers)
   ========================================================================= */
const HEATMAP_SYMS = [
  'XLK', 'XLC', 'XLF', 'XLV', 'XLI', 'XLY', 'XLP', 'XLE', 'XLU', 'XLB', 'XLRE',
  'SMH', 'IGV', 'CIBR', 'XBI', 'IBB', 'ITA', 'URA', 'GLD', 'SLV', 'USO', 'TLT', 'IBIT', 'UUP',
];

function getHeatmapTone(val: number, isScore: boolean) {
  if (isScore) {
    if (val >= 72) return 'border-[#34d399]/40 bg-[#34d399]/[0.16] hover:border-[#34d399]/75';
    if (val >= 55) return 'border-[#34d399]/25 bg-[#34d399]/[0.09] hover:border-[#34d399]/55';
    if (val <= 35) return 'border-[#f87171]/40 bg-[#f87171]/[0.16] hover:border-[#f87171]/75';
    return 'border-[#f87171]/22 bg-[#f87171]/[0.08] hover:border-[#f87171]/50';
  }
  if (val >= 5) return 'border-[#34d399]/45 bg-[#34d399]/[0.18] hover:border-[#34d399]/80';
  if (val >= 0) return 'border-[#34d399]/24 bg-[#34d399]/[0.09] hover:border-[#34d399]/55';
  if (val <= -5) return 'border-[#f87171]/45 bg-[#f87171]/[0.18] hover:border-[#f87171]/80';
  return 'border-[#f87171]/24 bg-[#f87171]/[0.09] hover:border-[#f87171]/55';
}

export function ScreenerTab({
  lang,
  data,
  onOpenChart,
  onSendToCalc,
}: {
  lang: Lang;
  data: TerminalData;
  onOpenChart: (sym: string, interval?: ChartInterval) => void;
  onSendToCalc: (sym: string, engine: string, entry: number, stop: number) => void;
}) {
  const etfSearchId = useId();
  const [subTab, setSubTab] = useState('sectors');
  const [hmMetric, setHmMetric] = useState<'ret_20d' | 'ret_1d' | 'ret_40d' | 'deemer_score'>('ret_20d');
  const [etfQuery, setEtfQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | 'LEADING' | 'AVERAGE' | 'LAGGING' | 'PULLBACK'>('ALL');
  const [liquidOnly, setLiquidOnly] = useState(false);

  const ranks: any[] = data.etf_scan?.rankings || [];
  const bySym = useMemo(() => Object.fromEntries(ranks.map((r) => [r.symbol, r])), [ranks]);
  const heatmapItems = useMemo(
    () =>
      HEATMAP_SYMS.map((s) => bySym[s])
        .filter(Boolean)
        .sort((a, b) => Number(b[hmMetric] || 0) - Number(a[hmMetric] || 0)),
    [bySym, hmMetric]
  );

  const filteredEtfs = useMemo(
    () =>
      ranks
        .filter((r) => !r.tactical)
        .filter(
          (r) =>
            !etfQuery ||
            r.symbol.toLowerCase().includes(etfQuery.toLowerCase()) ||
            String(r.name || '').toLowerCase().includes(etfQuery.toLowerCase())
        )
        .slice(0, 30),
    [etfQuery, ranks]
  );

  const rawVcpList: any[] = data.vcp_scan?.candidates || [];
  const enrichedVcp = useMemo(
    () =>
      rawVcpList.map((c) => ({
        ...c,
        _tier: getCandidateLukTier(c),
        _advM: getCandidateDollarVolM(c),
        _isPullback: isCandidatePullback(c),
      })),
    [rawVcpList]
  );

  const tierCounts = useMemo(
    () => ({
      ALL: enrichedVcp.length,
      LEADING: enrichedVcp.filter((c) => c._tier === 'LEADING').length,
      AVERAGE: enrichedVcp.filter((c) => c._tier === 'AVERAGE').length,
      LAGGING: enrichedVcp.filter((c) => c._tier === 'LAGGING').length,
      PULLBACK: enrichedVcp.filter((c) => c._isPullback).length,
    }),
    [enrichedVcp]
  );

  const vcpList: any[] = useMemo(
    () =>
      sortScreenerByRsDesc(
        enrichedVcp.filter((c) => {
          if (liquidOnly && c._advM < 50) return false;
          if (tierFilter === 'PULLBACK') return c._isPullback;
          if (tierFilter !== 'ALL') return c._tier === tierFilter;
          return true;
        })
      ).slice(0, 35),
    [enrichedVcp, liquidOnly, tierFilter]
  );
  const scList: any[] = data.smallcap_scan?.movers || [];

  const subTabs: DirectionTabItem[] = [
    {
      id: 'sectors',
      label: tr(lang, '板塊熱力圖與 ETF', 'Sectors & ETFs'),
      count: filteredEtfs.length,
      content: (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] text-[#8b95a7]">
              {tr(lang, '點擊任一板塊方格開啟即時 K 線圖', 'Select any sector tile to open its live chart')}
            </span>
            <div
              role="group"
              aria-label={tr(lang, '熱力圖排序指標', 'Heatmap metric')}
              className="inline-flex items-center rounded-lg border border-white/[0.1] bg-[#0c0f14] p-0.5 tabular-nums"
            >
              {(['ret_20d', 'ret_1d', 'ret_40d', 'deemer_score'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={hmMetric === m}
                  onClick={() => setHmMetric(m)}
                  className={`rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors duration-150 ${
                    hmMetric === m
                      ? 'bg-[#161c24] text-[#f3f5f8]'
                      : 'text-[#8b95a7] hover:text-[#f3f5f8]'
                  }`}
                >
                  {m === 'deemer_score' ? tr(lang, '強度分', 'Score') : m.replace('ret_', '').toUpperCase() + '%'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
            {heatmapItems.map((r) => {
              const val = Number(r[hmMetric] || 0);
              const isScore = hmMetric === 'deemer_score';
              const isPos = isScore ? val >= 55 : val >= 0;
              return (
                <button
                  key={r.symbol}
                  type="button"
                  onClick={() => onOpenChart(r.symbol)}
                  aria-label={`${r.symbol} ${loc(lang, r.name)} ${isScore ? val.toFixed(1) : `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`}`}
                  className={`flex min-w-0 flex-col rounded-xl border p-3 text-left transition-[transform,border-color,background-color] duration-150 hover:-translate-y-0.5 ${getHeatmapTone(val, isScore)}`}
                >
                  <div className="flex w-full items-baseline justify-between gap-1 tabular-nums">
                    <strong translate="no" className="text-[14px] font-bold text-[#f3f5f8]">
                      {r.symbol}
                    </strong>
                    <span className={`text-[13px] font-bold ${isPos ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {isScore ? val.toFixed(1) : `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`}
                    </span>
                  </div>
                  <span className="mt-1 truncate text-[12px] text-[#d5dce6]">{loc(lang, r.name)}</span>
                </button>
              );
            })}
          </div>

          <div className="relative max-w-xs">
            <label htmlFor={etfSearchId} className="sr-only">
              {tr(lang, '搜尋 ETF 代號或板塊名稱', 'Search ETF ticker or sector name')}
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b95a7]"
              aria-hidden="true"
            />
            <input
              id={etfSearchId}
              name="etfSearch"
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={etfQuery}
              onChange={(e) => setEtfQuery(e.target.value)}
              placeholder={tr(lang, '搜尋 ETF 代號或板塊名稱…', 'Search ETF ticker or sector…')}
              className="ev-input w-full rounded-lg py-2 pl-9 pr-3 text-[13px]"
            />
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-label={tr(lang, '板塊 ETF 強弱排行表', 'Sector ETF rankings table')}
            className="ev-table-scroll"
          >
            <table className="w-full border-collapse text-[13px] tabular-nums">
              <caption className="sr-only">{tr(lang, '板塊 ETF 強弱排行', 'Sector ETF rankings')}</caption>
              <thead>
                <tr className="border-b border-white/[0.1] text-left text-[12px] font-semibold text-[#8b95a7]">
                  <th scope="col" className="sticky left-0 z-10 bg-[#10141a] py-2.5 pr-4">
                    {tr(lang, '代號', 'Ticker')}
                  </th>
                  <th scope="col" className="py-2.5 pr-4">{tr(lang, '板塊名稱', 'Sector')}</th>
                  <th scope="col" className="py-2.5 pr-4 text-right">{tr(lang, '現價', 'Price')}</th>
                  <th scope="col" className="py-2.5 pr-4 text-right">{tr(lang, '強度分', 'Strength')}</th>
                  <th scope="col" className="py-2.5 pr-4 text-right">20D%</th>
                  <th scope="col" className="py-2.5 text-right">{tr(lang, '抗跌超額', 'Down-Day RS')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredEtfs.map((r) => (
                  <tr
                    key={r.symbol}
                    className="border-b border-white/[0.06] transition-colors duration-150 hover:bg-white/[0.03]"
                  >
                    <th
                      scope="row"
                      className="sticky left-0 z-10 whitespace-nowrap bg-[#10141a] py-2.5 pr-4 text-left font-bold text-[#f3f5f8]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <span translate="no">{r.symbol}</span>
                        <button
                          type="button"
                          onClick={() => onOpenChart(r.symbol)}
                          aria-label={tr(lang, `開啟 ${r.symbol} K 線`, `Open chart for ${r.symbol}`)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.1] bg-[#0c0f14] text-[#38bdf8] transition-colors duration-150 hover:border-[#38bdf8]/60"
                        >
                          <LineChart className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </span>
                    </th>
                    <td className="whitespace-nowrap py-2.5 pr-4 text-[#d5dce6]">{loc(lang, r.name)}</td>
                    <td className="whitespace-nowrap py-2.5 pr-4 text-right font-medium text-[#f3f5f8]">
                      <TickPrice symbol={r.symbol} value={Number(r.price)} prefix="$" decimals={2} />
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 text-right font-semibold text-[#38bdf8]">
                      {r.deemer_score}
                    </td>
                    <td
                      className={`whitespace-nowrap py-2.5 pr-4 text-right font-semibold ${
                        r.ret_20d >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                      }`}
                    >
                      {fmtPct(r.ret_20d)}
                    </td>
                    <td
                      className={`whitespace-nowrap py-2.5 text-right font-semibold ${
                        r.down_day_rs >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                      }`}
                    >
                      {fmtPct(r.down_day_rs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ),
    },
    {
      id: 'breakouts',
      label: tr(lang, '波段突破與領頭股池', 'Breakouts & 3-Tier Leaders'),
      count: enrichedVcp.length,
      content: (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label={tr(lang, '50/150MA 強弱分層篩選', '50/150MA tier filter')}
              className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-white/[0.1] bg-[#0c0f14] p-0.5"
            >
              {(
                [
                  ['ALL', tr(lang, '全部', 'All'), tierCounts.ALL],
                  ['LEADING', tr(lang, '領先 Leading', 'Leading'), tierCounts.LEADING],
                  ['AVERAGE', tr(lang, '普通 Average', 'Average'), tierCounts.AVERAGE],
                  ['LAGGING', tr(lang, '落後 Lagging', 'Lagging'), tierCounts.LAGGING],
                  ['PULLBACK', tr(lang, '回調低吸', 'Pullbacks'), tierCounts.PULLBACK],
                ] as const
              ).map(([tid, lbl, cnt]) => (
                <button
                  key={tid}
                  type="button"
                  aria-pressed={tierFilter === tid}
                  data-luk-tier={tid}
                  onClick={() => setTierFilter(tid)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-[12px] font-semibold transition-colors duration-150 ${
                    tierFilter === tid
                      ? 'bg-[#161c24] text-[#f3f5f8]'
                      : 'text-[#8b95a7] hover:text-[#f3f5f8]'
                  }`}
                >
                  {lbl} <span className="tabular-nums opacity-80">({cnt})</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-lg border border-[#38bdf8]/35 bg-[#38bdf8]/10 px-2.5 py-1.5 text-[12px] font-semibold text-[#7dd3fc]"
                data-screener-sort="rs-desc"
              >
                {tr(lang, '預設排序：RS 由高至低', 'Default sort: RS high to low')}
              </span>
              <button
                type="button"
                id="btn-liquid-50m"
                aria-pressed={liquidOnly}
                onClick={() => setLiquidOnly((v) => !v)}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-semibold tabular-nums transition-colors duration-150 ${
                  liquidOnly
                    ? 'border-[#34d399]/55 bg-[#34d399]/15 text-[#34d399]'
                    : 'border-white/[0.1] bg-[#0c0f14] text-[#b8c1cf] hover:text-[#f3f5f8]'
                }`}
              >
                {liquidOnly ? '✓ ' : ''}
                {tr(lang, '活躍成交額 ≥ $50M/日', 'Liquid ≥ $50M/day')}
              </button>
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-label={tr(lang, '波段突破個股清單', 'Breakout candidates table')}
            className="ev-table-scroll"
          >
            {vcpList.length === 0 ? (
              <p className="py-6 text-[14px] text-[#8b95a7]">
                {tr(lang, '目前篩選條件下無符合個股，可放寬分層或成交額條件。', 'No stocks match this tier or liquidity filter.')}
              </p>
            ) : (
              <table className="w-full border-collapse text-[13px] tabular-nums" data-screener-sort="rs-desc">
                <caption className="sr-only">
                  {tr(lang, '波段突破與領頭股價位表，預設按 RS 由高至低', 'Breakouts and 3-tier leader levels, default RS descending')}
                </caption>
                <thead>
                  <tr className="border-b border-white/[0.1] text-left text-[12px] font-semibold text-[#8b95a7]">
                    <th scope="col" className="sticky left-0 z-10 bg-[#10141a] py-2.5 pr-4">
                      {tr(lang, '代號', 'Ticker')}
                    </th>
                    <th scope="col" className="py-2.5 pr-4">{tr(lang, '50/150 分層', 'Tier')}</th>
                    <th
                      scope="col"
                      aria-sort="descending"
                      className="py-2.5 pr-4 text-right text-[#7dd3fc]"
                    >
                      {tr(lang, 'RS ↓', 'RS ↓')}
                    </th>
                    <th scope="col" className="hidden py-2.5 pr-4 text-right md:table-cell">
                      {tr(lang, '日成交額', 'ADV')}
                    </th>
                    <th scope="col" className="py-2.5 pr-4 text-right">{tr(lang, '現價', 'Price')}</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">{tr(lang, '參考進場', 'Entry')}</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">{tr(lang, '止損 (-1R)', 'Stop (-1R)')}</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">{tr(lang, '+1R 保本', '+1R BE')}</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">{tr(lang, '+2R 目標', '+2R Target')}</th>
                    <th scope="col" className="hidden py-2.5 pr-4 text-right xl:table-cell">
                      {tr(lang, '+3R 延伸', '+3R Runner')}
                    </th>
                    <th scope="col" className="py-2.5 text-right">{tr(lang, '操作', 'Action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {vcpList.map((c) => {
                    const isPbMode = tierFilter === 'PULLBACK' && c.pullback_setup?.qualified;
                    const entry = Number(isPbMode ? c.pullback_setup.entry_price : c.pivot_buy || c.price || 0);
                    const stop = Number(isPbMode ? c.pullback_setup.stop_price : c.suggested_stop || entry * 0.94);
                    const risk = Math.max(0.01, entry - stop);
                    const stopPct = entry > 0 ? (risk / entry) * 100 : Number(c.stop_dist_pct || 0);
                    const t1r = entry + risk;
                    const t2r = !isPbMode && c.target_2r != null ? Number(c.target_2r) : entry + 2 * risk;
                    const t3r = !isPbMode && c.target_3r != null ? Number(c.target_3r) : entry + 3 * risk;
                    const t1Pct = entry > 0 ? ((t1r - entry) / entry) * 100 : stopPct;
                    const t2Pct = entry > 0 ? ((t2r - entry) / entry) * 100 : stopPct * 2;
                    const t3Pct = entry > 0 ? ((t3r - entry) / entry) * 100 : stopPct * 3;
                    const tierTextCls =
                      c._tier === 'LEADING'
                        ? 'text-[#34d399]'
                        : c._tier === 'AVERAGE'
                          ? 'text-[#fbbf24]'
                          : 'text-[#f87171]';
                    const tierTxt =
                      c._tier === 'LEADING'
                        ? tr(lang, '領先', 'Lead')
                        : c._tier === 'AVERAGE'
                          ? tr(lang, '普通', 'Avg')
                          : tr(lang, '落後', 'Lag');

                    return (
                      <tr
                        key={c.symbol}
                        className="border-b border-white/[0.06] transition-colors duration-150 hover:bg-white/[0.03]"
                      >
                        <th
                          scope="row"
                          className="sticky left-0 z-10 whitespace-nowrap bg-[#10141a] py-2.5 pr-4 text-left font-bold text-[#f3f5f8]"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <span translate="no">{c.symbol}</span>
                            <button
                              type="button"
                              onClick={() => onOpenChart(c.symbol, 'D')}
                              aria-label={tr(lang, `開啟 ${c.symbol} 日線圖`, `Open daily chart for ${c.symbol}`)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.1] bg-[#0c0f14] text-[#38bdf8] transition-colors duration-150 hover:border-[#38bdf8]/60"
                            >
                              <LineChart className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenChart(c.symbol, '15')}
                              aria-label={tr(lang, `開啟 ${c.symbol} 15 分鐘圖`, `Open 15m chart for ${c.symbol}`)}
                              className="rounded-md border border-white/[0.1] bg-[#0c0f14] px-1.5 py-0.5 text-[12px] font-semibold text-[#b8c1cf] transition-colors duration-150 hover:border-[#38bdf8]/60 hover:text-[#f3f5f8]"
                            >
                              15m
                            </button>
                          </span>
                        </th>
                        <td className="whitespace-nowrap py-2.5 pr-4">
                          <span className={`font-semibold ${tierTextCls}`}>{tierTxt}</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-right font-semibold tabular-nums text-[#7dd3fc]">
                          {parseRsRank(c.rs_rank) == null ? '--' : Number(c.rs_rank).toFixed(1)}
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 pr-4 text-right text-[#8b95a7] md:table-cell">
                          ${Math.round(c._advM)}M
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-right text-[#f3f5f8]">
                          <TickPrice symbol={c.symbol} value={Number(c.price)} prefix="$" decimals={2} />
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-right font-bold text-[#ffffff]">
                          ${entry.toFixed(2)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-right text-[#f87171]">
                          ${stop.toFixed(2)}{' '}
                          <span className="text-[12px] opacity-85">(-{stopPct.toFixed(1)}%)</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-right text-[#d5dce6]">
                          ${t1r.toFixed(2)}{' '}
                          <span className="text-[12px] text-[#8b95a7]">(+{t1Pct.toFixed(1)}%)</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-right font-semibold text-[#34d399]">
                          ${t2r.toFixed(2)}{' '}
                          <span className="text-[12px] opacity-85">(+{t2Pct.toFixed(1)}%)</span>
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 pr-4 text-right text-[#38bdf8] xl:table-cell">
                          ${t3r.toFixed(2)}{' '}
                          <span className="text-[12px] opacity-85">(+{t3Pct.toFixed(1)}%)</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onSendToCalc(c.symbol, isPbMode ? 'PULLBACK_RECLAIM' : 'VCP_SWING', entry, stop)}
                            className="ev-btn-primary rounded-lg px-3 py-1 text-[12px]"
                          >
                            {tr(lang, '算股數', 'Size')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ),
    },
    {
      id: 'fast',
      label: tr(lang, '短線異動與增發掃雷', 'Fast Movers & SEC Shield'),
      count: scList.length,
      content:
        scList.length === 0 ? (
          <p className="py-6 text-[14px] text-[#8b95a7]">
            {tr(lang, '目前無短線異動候選股。', 'No fast-mover candidates in the latest scan.')}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {scList.map((m) => {
              const dil = m.dilution || {};
              const px = Number(m.price || 0);
              const estStop =
                m.day_low && m.day_low < px && (px - m.day_low) / px <= 0.1
                  ? Number(m.day_low)
                  : Number((px * 0.92).toFixed(2));
              const risk = Math.max(0.01, px - estStop);
              const stopPct = px > 0 ? (risk / px) * 100 : 8;
              const t1r = px + risk;
              const t2r = px + 2 * risk;
              const dilTextCls =
                dil.risk_level === 'HIGH'
                  ? 'text-[#f87171]'
                  : dil.risk_level === 'MEDIUM'
                    ? 'text-[#fbbf24]'
                    : 'text-[#34d399]';

              return (
                <div
                  key={m.symbol}
                  className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#0c0f14] p-4 sm:p-5"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <strong translate="no" className="text-[18px] font-bold text-[#f3f5f8]">
                          {m.symbol}
                        </strong>
                        <span className="ml-2 text-[13px] text-[#8b95a7]">{m.company}</span>
                      </div>
                      <span className={`shrink-0 text-[12px] font-semibold ${dilTextCls}`}>
                        {tr(lang, '增發風險 ', 'Dilution: ')}
                        {dil.risk_level || 'UNKNOWN'}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between tabular-nums">
                      <span className="inline-flex items-baseline gap-2">
                        <strong className="text-[18px] font-bold text-[#f3f5f8]">
                          <TickPrice symbol={m.symbol} value={px} prefix="$" decimals={2} />
                        </strong>
                        <span className={`text-[13px] font-semibold ${m.change_pct >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                          {fmtPct(m.change_pct)}
                        </span>
                      </span>
                      <span className="text-[13px] text-[#b8c1cf]">
                        {tr(lang, '量比', 'RVOL')} {m.projected_rvol ?? m.rvol}x
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-3 border-y border-white/[0.08] py-3 tabular-nums">
                      <div>
                        <span className="block text-[12px] font-medium text-[#f87171]">
                          {tr(lang, `止損 -${stopPct.toFixed(1)}%`, `Stop -${stopPct.toFixed(1)}%`)}
                        </span>
                        <strong className="mt-0.5 block text-[14px] font-semibold text-[#f3f5f8]">
                          ${estStop.toFixed(2)}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[12px] font-medium text-[#b8c1cf]">
                          {tr(lang, '+1R 保本', '+1R BE')}
                        </span>
                        <strong className="mt-0.5 block text-[14px] font-semibold text-[#f3f5f8]">
                          ${t1r.toFixed(2)}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[12px] font-medium text-[#34d399]">
                          {tr(lang, '+2R 目標', '+2R Target')}
                        </span>
                        <strong className="mt-0.5 block text-[14px] font-semibold text-[#34d399]">
                          ${t2r.toFixed(2)}
                        </strong>
                      </div>
                    </div>

                    <p className="text-[13px] leading-relaxed text-[#b8c1cf]">{loc(lang, dil.label_zh || '')}</p>
                  </div>

                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenChart(m.symbol)}
                      className="ev-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px]"
                    >
                      <LineChart className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
                      {tr(lang, '看 K 線', 'Chart')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSendToCalc(m.symbol, 'SMALLCAP_INTRA', px, estStop)}
                      className="ev-btn-primary rounded-lg px-3.5 py-1.5 text-[13px]"
                    >
                      {tr(lang, '算股數', 'Size')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ),
    },
  ];

  return (
    <section className="ev-panel rounded-2xl p-5 sm:p-6">
      <div className="mb-4">
        <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#f3f5f8]">
          {tr(lang, '深度選股池與資金熱力圖', 'Screener & Sector Heatmap')}
        </h2>
        <p className="mt-0.5 text-[13px] text-[#8b95a7]">
          {tr(lang, '將全部掃描候選分成 3 個視圖，方便按板塊、領頭強弱或短線催化深入篩選', 'Explore all screened opportunities across 3 focused views')}
        </p>
      </div>
      <DirectionAwareTabs
        tabs={subTabs}
        activeId={subTab}
        onChange={setSubTab}
        layoutId="screener-dir-tab"
        ariaLabel={tr(lang, '選股池分類', 'Screener categories')}
      />
    </section>
  );
}

/* =========================================================================
   TAB 4: VERIFIED TRACK RECORD & PRECISION RISK SIZER
   ========================================================================= */
export function TrackRecordToolsTab({
  lang,
  data,
  accountEquityUsd,
  riskBudgetUsd,
  onChangeRiskBudget,
  trades,
  calcDraft,
  onChangeDraft,
  onAddTrade,
  onMoveBe,
  onDeleteTrade,
}: {
  lang: Lang;
  data: TerminalData;
  accountEquityUsd: number;
  riskBudgetUsd: number;
  onChangeRiskBudget: (val: number) => void;
  trades: TradeRecord[];
  calcDraft: { symbol: string; engine: string; entry: string; stop: string };
  onChangeDraft: (next: { symbol: string; engine: string; entry: string; stop: string }) => void;
  onAddTrade: (t: Omit<TradeRecord, 'id'>) => void;
  onMoveBe: (id: number) => void;
  onDeleteTrade: (id: number) => void;
}) {
  const formId = useId();
  const [notes, setNotes] = useState('');
  const [maxPosPct, setMaxPosPct] = useState<number>(25);
  const led = data.signal_ledger || {};
  const allStats = (led.by_engine || []).find((x: any) => x.engine === 'ALL') || {};
  const reg = data.etf_scan?.regime;

  const entryNum = parseFloat(calcDraft.entry);
  const stopNum = parseFloat(calcDraft.stop);
  const hasInputs = calcDraft.entry.trim() !== '' && calcDraft.stop.trim() !== '';
  const validCalc = Number.isFinite(entryNum) && Number.isFinite(stopNum) && entryNum > stopNum && stopNum > 0;
  const riskPerShare = validCalc ? entryNum - stopNum : 0;
  const stopPct = validCalc ? ((entryNum - stopNum) / entryNum) * 100 : 0;
  const sizing = validCalc
    ? computeCappedPositionSize({
        riskBudgetUsd,
        accountEquityUsd,
        maxPosPct,
        entry: entryNum,
        stop: stopNum,
      })
    : null;
  const recShares = sizing?.shares ?? 0;
  const investedUsd = sizing?.investedUsd ?? 0;
  const t1Px = validCalc ? entryNum + 2 * riskPerShare : 0;
  const t2Px = validCalc ? entryNum + 3 * riskPerShare : 0;

  const handleLog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validCalc || !calcDraft.symbol.trim()) return;
    onAddTrade({
      symbol: calcDraft.symbol.trim().toUpperCase(),
      engine_type: calcDraft.engine,
      bucket: 'core_swing',
      broker: 'MY ACCOUNT',
      status: 'OPEN',
      setup_grade: 'A',
      entry_date: new Date().toISOString().slice(0, 10),
      entry_price: Number(entryNum.toFixed(2)),
      initial_stop: Number(stopNum.toFixed(2)),
      current_stop: Number(stopNum.toFixed(2)),
      shares: recShares,
      initial_risk_usd: sizing ? sizing.actualRiskUsd : Math.round(recShares * riskPerShare),
      realized_pnl: 0,
      return_pct: 0,
      r_multiple: 0,
      discipline_ok: true,
      notes,
    });
    setNotes('');
  };

  const openTrades = trades.filter((t) => t.status === 'OPEN');
  const openInvestedUsd = openTrades.reduce((acc, t) => acc + t.entry_price * t.shares, 0);
  const openInvestedPct = accountEquityUsd > 0 ? Math.round((openInvestedUsd / accountEquityUsd) * 1000) / 10 : 0;
  const openRiskUsd = openTrades.reduce(
    (acc, t) => acc + Math.max(0, (t.entry_price - t.current_stop) * t.shares),
    0
  );
  const countGuard =
    openTrades.length > 10
      ? {
          cls: 'text-[#f87171]',
          text: tr(lang, `持倉過散 (${openTrades.length} 檔) · 嚴防大市跳空重傷`, `Over-diversified (${openTrades.length}) · gap risk`),
        }
      : openTrades.length >= 7
        ? {
            cls: 'text-[#fbbf24]',
            text: tr(lang, `持倉偏多 (${openTrades.length} 檔) · 控制總曝險`, `Elevated count (${openTrades.length}) · watch gaps`),
          }
        : {
            cls: 'text-[#34d399]',
            text: tr(lang, `集中可控 (${openTrades.length} / 6 檔)`, `Focused (${openTrades.length} / 6)`),
          };

  return (
    <div className="space-y-7">
      {/* Verified Public Track Record KPI Row */}
      <section className="space-y-4">
        <div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#f3f5f8]">
            {tr(lang, '公開可驗證歷史戰績', 'Verified Public Track Record')}
          </h2>
          <p className="mt-0.5 text-[13px] text-[#8b95a7]">
            {tr(lang, '系統每日收盤自動回填 T+1 / T+5 / T+10 真實表現，絕不事後修改', 'Auto-backfilled daily at market close with zero cherry-picking')}
          </p>
        </div>

        <BentoGrid>
          <BentoGridItem className="md:col-span-4">
            <span className="text-[13px] font-medium text-[#8b95a7]">
              {tr(lang, '已實盤追蹤訊號數', 'Total Tracked Signals')}
            </span>
            <div className="mt-2 text-[32px] font-bold leading-none tracking-tight tabular-nums text-[#f3f5f8]">
              <SlidingNumber value={Number(led.total_signals || 0)} decimals={0} />
            </div>
            <span className="mt-2 text-[13px] text-[#8b95a7]">
              {led.first_date
                ? tr(lang, `自 ${led.first_date} 起連續記錄`, `Logged continuously since ${led.first_date}`)
                : tr(lang, '持續累積中', 'Accumulating live runs')}
            </span>
          </BentoGridItem>

          <BentoGridItem tone="mint" className="md:col-span-4">
            <span className="text-[13px] font-medium text-[#8b95a7]">
              {tr(lang, 'T+5 交易日勝率', 'T+5 Session Win Rate')}
            </span>
            <div className="mt-2 text-[32px] font-bold leading-none tracking-tight tabular-nums text-[#34d399]">
              {allStats.win_rate_t5 != null ? (
                <SlidingNumber value={Number(allStats.win_rate_t5)} decimals={1} suffix="%" />
              ) : (
                tr(lang, '累積中', 'Tracking')
              )}
            </div>
            <span className="mt-2 text-[13px] tabular-nums text-[#b8c1cf]">
              {tr(lang, '達標 2R：', 'Hit Target: ')}
              {allStats.hit_2r ?? 0} · {tr(lang, '觸止損：', 'Stopped: ')}
              {allStats.hit_stop ?? 0}
            </span>
          </BentoGridItem>

          <BentoGridItem tone="blue" className="md:col-span-4">
            <span className="text-[13px] font-medium text-[#8b95a7]">
              {tr(lang, '大盤 9 項廣度健康度', '9-Signal Market Breadth')}
            </span>
            <div className="mt-2 flex items-baseline gap-1.5 leading-none tracking-tight tabular-nums">
              <span className="text-[32px] font-bold text-[#38bdf8]">
                <SlidingNumber value={reg ? Number(reg.score) : null} decimals={1} />
              </span>
              <span className="text-[16px] font-medium text-[#8b95a7]">/ 100</span>
            </div>
            <span className="mt-2 text-[13px] tabular-nums text-[#b8c1cf]">
              {tr(lang, '站上 50 日均線板塊：', 'ETFs > 50SMA: ')}
              {reg?.breadth?.etfs_above_50sma_pct ?? '--'}%
            </span>
          </BentoGridItem>
        </BentoGrid>
      </section>

      {/* Precision Risk Sizer + Active Plans */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section id="risk-sizer-card" className="ev-panel space-y-4 rounded-2xl p-5 sm:p-6">
          <div>
            <h3 className="text-[17px] font-semibold tracking-tight text-[#f3f5f8]">
              {tr(lang, '精細風險算倉器（含單股上限）', 'Precision Risk Sizer (Single-Stock Cap)')}
            </h3>
            <p className="mt-0.5 text-[13px] tabular-nums text-[#8b95a7]">
              {tr(
                lang,
                `總資金基準 $${accountEquityUsd.toLocaleString('en-US')}（右上設定可改）· 窄止損自動受單股上限保護`,
                `Account base $${accountEquityUsd.toLocaleString('en-US')} (edit in Settings) · tight stops auto-capped`
              )}
            </p>
          </div>

          {/* Quick Risk % & Max Position Cap Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0c0f14] px-3.5 py-2.5 text-[13px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[#8b95a7]">{tr(lang, '單筆風險', 'Risk %')}</span>
              {[0.3, 0.5, 1.0].map((pct) => {
                const usd = Math.max(50, Math.round(accountEquityUsd * (pct / 100)));
                const isAct = Math.abs(riskBudgetUsd - usd) <= 25;
                return (
                  <button
                    key={pct}
                    type="button"
                    aria-pressed={isAct}
                    data-risk-preset={pct}
                    onClick={() => onChangeRiskBudget(usd)}
                    className={`rounded-md px-2.5 py-1 text-[12px] font-semibold tabular-nums transition-colors duration-150 ${
                      isAct
                        ? 'bg-[#38bdf8]/20 text-[#38bdf8]'
                        : 'text-[#8b95a7] hover:bg-white/[0.05] hover:text-[#f3f5f8]'
                    }`}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[#8b95a7]">{tr(lang, '單股上限', 'Max pos')}</span>
              {[22, 25, 30].map((cap) => (
                <button
                  key={cap}
                  type="button"
                  aria-pressed={maxPosPct === cap}
                  data-pos-cap={cap}
                  onClick={() => setMaxPosPct(cap)}
                  className={`rounded-md px-2.5 py-1 text-[12px] font-semibold tabular-nums transition-colors duration-150 ${
                    maxPosPct === cap
                      ? 'bg-[#fbbf24]/18 text-[#fbbf24]'
                      : 'text-[#8b95a7] hover:bg-white/[0.05] hover:text-[#f3f5f8]'
                  }`}
                >
                  {cap}%
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleLog} className="space-y-4">
            <div className="grid grid-cols-1 gap-3.5 text-[13px] sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor={`${formId}-sym`} className="block font-medium text-[#b8c1cf]">
                  {tr(lang, '股票代號', 'Ticker')}
                </label>
                <input
                  id={`${formId}-sym`}
                  name="symbol"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={calcDraft.symbol}
                  onChange={(e) => onChangeDraft({ ...calcDraft, symbol: e.target.value.toUpperCase() })}
                  placeholder="NVDA…"
                  className="ev-input w-full rounded-lg px-3 py-2 text-[14px] font-semibold uppercase"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor={`${formId}-risk`} className="block font-medium text-[#b8c1cf]">
                  {tr(lang, '單筆願承擔最大虧損 ($)', 'Max Loss ($)')}
                </label>
                <input
                  id={`${formId}-risk`}
                  name="maxRiskUsd"
                  type="number"
                  inputMode="decimal"
                  autoComplete="off"
                  step="50"
                  value={riskBudgetUsd}
                  onChange={(e) => onChangeRiskBudget(Math.max(50, Number(e.target.value) || 300))}
                  className="ev-input w-full rounded-lg px-3 py-2 text-[14px] font-semibold tabular-nums text-[#38bdf8]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor={`${formId}-entry`} className="block font-medium text-[#b8c1cf]">
                  {tr(lang, '預計買入價 ($)', 'Entry Price ($)')}
                </label>
                <input
                  id={`${formId}-entry`}
                  name="entryPrice"
                  type="number"
                  inputMode="decimal"
                  autoComplete="off"
                  step="0.01"
                  value={calcDraft.entry}
                  onChange={(e) => onChangeDraft({ ...calcDraft, entry: e.target.value })}
                  placeholder="117.88…"
                  className="ev-input w-full rounded-lg px-3 py-2 text-[14px] tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor={`${formId}-stop`} className="block font-medium text-[#b8c1cf]">
                  {tr(lang, '停損退場價 ($)', 'Stop Price ($)')}
                </label>
                <input
                  id={`${formId}-stop`}
                  name="stopPrice"
                  type="number"
                  inputMode="decimal"
                  autoComplete="off"
                  step="0.01"
                  value={calcDraft.stop}
                  onChange={(e) => onChangeDraft({ ...calcDraft, stop: e.target.value })}
                  placeholder="114.23…"
                  className="ev-input w-full rounded-lg px-3 py-2 text-[14px] tabular-nums"
                />
              </div>
            </div>

            {hasInputs && !validCalc && (
              <p role="alert" className="text-[13px] font-medium text-[#f87171]">
                {tr(
                  lang,
                  '請確認買入價大於停損價，且兩者皆大於 0。',
                  'Entry price must be greater than stop price, with both values above 0.'
                )}
              </p>
            )}

            {validCalc && sizing && (
              <div className="space-y-3.5 rounded-xl border border-[#38bdf8]/30 bg-[#0c0f14] p-4">
                {sizing.capped && (
                  <p className="text-[13px] font-medium text-[#fbbf24]">
                    {tr(
                      lang,
                      `已受 ${maxPosPct}% 單股倉位上限封頂，實際單筆風險降為 $${sizing.actualRiskUsd.toLocaleString('en-US')} (${sizing.actualRiskPct}%)`,
                      `Capped at ${maxPosPct}% single-stock limit. Actual dollar risk reduced to $${sizing.actualRiskUsd.toLocaleString('en-US')} (${sizing.actualRiskPct}%).`
                    )}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
                  <div>
                    <span className="block text-[12px] text-[#8b95a7]">{tr(lang, '建議股數', 'Shares')}</span>
                    <strong className="mt-0.5 block text-[18px] font-bold text-[#38bdf8]">
                      <SlidingNumber value={recShares} decimals={0} />
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[12px] text-[#8b95a7]">
                      {tr(lang, `投入 (${sizing.posPctOfEquity}%)`, `Cost (${sizing.posPctOfEquity}%)`)}
                    </span>
                    <strong className="mt-0.5 block text-[15px] font-semibold text-[#f3f5f8]">
                      <SlidingNumber value={investedUsd} prefix="$" decimals={0} />
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[12px] text-[#8b95a7]">{tr(lang, '止損幅度', 'Stop %')}</span>
                    <strong className="mt-0.5 block text-[15px] font-semibold text-[#f87171]">
                      -{stopPct.toFixed(1)}%
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[12px] text-[#8b95a7]">+2R / +3R</span>
                    <strong className="mt-0.5 block text-[15px] font-semibold text-[#34d399]">
                      ${t1Px.toFixed(1)} / ${t2Px.toFixed(1)}
                    </strong>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <label htmlFor={`${formId}-notes`} className="sr-only">
                    {tr(lang, '交易備註', 'Trade note')}
                  </label>
                  <input
                    id={`${formId}-notes`}
                    name="tradeNotes"
                    type="text"
                    autoComplete="off"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={tr(lang, '備註（選填）…', 'Trade note (optional)…')}
                    className="ev-input min-w-0 flex-1 rounded-lg px-3 py-2 text-[13px]"
                  />
                  <button
                    type="submit"
                    disabled={!calcDraft.symbol.trim()}
                    className="ev-btn-primary rounded-lg px-4 py-2 text-[13px] disabled:opacity-50"
                  >
                    {tr(lang, '記下這筆計畫', 'Save Plan')}
                  </button>
                </div>
              </div>
            )}
          </form>
        </section>

        {/* Active Plans Card */}
        <section id="active-plans-card" className="ev-panel space-y-4 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[17px] font-semibold tracking-tight text-[#f3f5f8]">
              {tr(lang, `我的追蹤中部位 (${openTrades.length})`, `My Active Plans (${openTrades.length})`)}
            </h3>
            <span className={`text-[13px] font-semibold tabular-nums ${countGuard.cls}`}>
              {countGuard.text}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-white/[0.08] bg-[#0c0f14] px-3.5 py-2.5 text-[13px] tabular-nums text-[#8b95a7]">
            <span>
              {tr(lang, '總持倉曝險 ', 'Invested ')}
              <strong className="font-semibold text-[#f3f5f8]">{openInvestedPct}%</strong>
            </span>
            <span className="text-white/20" aria-hidden="true">|</span>
            <span>
              {tr(lang, '總開放風險 ', 'Open risk ')}
              <strong className="font-semibold text-[#f87171]">{fmtUsd(openRiskUsd)}</strong>
            </span>
          </div>

          {openTrades.length === 0 ? (
            <p className="py-4 text-[14px] leading-relaxed text-[#8b95a7]">
              {tr(
                lang,
                '尚未記錄任何部位。點選任一機會卡上的「細算倉位 →」即可自動帶入並儲存。',
                'No saved plans yet. Select “Full Sizer →” on any idea card to prefill and log a trade.'
              )}
            </p>
          ) : (
            <ul className="space-y-2.5" role="list">
              {openTrades.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0c0f14] p-3.5 text-[13px]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2 tabular-nums">
                      <strong translate="no" className="text-[15px] font-bold text-[#f3f5f8]">
                        {t.symbol}
                      </strong>
                      <span className="font-semibold text-[#38bdf8]">
                        {t.shares} {tr(lang, '股', 'sh')}
                      </span>
                      <span className="text-[#8b95a7]">
                        · {tr(lang, '風險', 'Risk')} {fmtUsd(t.initial_risk_usd)}
                      </span>
                    </div>
                    <div className="mt-1 tabular-nums text-[#8b95a7]">
                      {tr(lang, '進場', 'Entry')} ${t.entry_price.toFixed(2)} ·{' '}
                      {tr(lang, '止損', 'Stop')} ${t.current_stop.toFixed(2)}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {t.current_stop < t.entry_price && (
                      <button
                        type="button"
                        onClick={() => onMoveBe(t.id)}
                        className="rounded-lg border border-[#34d399]/40 bg-[#34d399]/12 px-2.5 py-1.5 text-[12px] font-semibold text-[#34d399] transition-colors duration-150 hover:bg-[#34d399]/20"
                      >
                        {tr(lang, '移保本', 'Move BE')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteTrade(t.id)}
                      aria-label={tr(lang, `刪除 ${t.symbol} 追蹤計畫`, `Delete ${t.symbol} active plan`)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#f87171]/35 bg-[#f87171]/10 text-[#f87171] transition-colors duration-150 hover:bg-[#f87171]/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
