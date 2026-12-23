import React, { useMemo, useState } from 'react';
import { ArrowUpRight, LineChart, Star, Trash2 } from 'lucide-react';
import { BentoGrid, BentoGridItem } from './ui/BentoGrid';
import { DirectionAwareTabs, type DirectionTabItem } from './ui/DirectionAwareTabs';
import { SlidingNumber } from './ui/SlidingNumber';
import { loc, tr } from '../lib/i18n';
import {
  computeCappedPositionSize,
  getCandidateDollarVolM,
  getCandidateLukTier,
  isCandidatePullback,
} from '../lib/martinLuk';
import { fmtCompactUsd, fmtHktShort, fmtPct, fmtUsd } from '../lib/risk';
import type { ChartInterval, FreshScanItem, Lang, TerminalData, TradeRecord } from '../types/trading';

/* =========================================================================
   TAB 2: LIVE PULSE (Direction-Aware 4 Sessions + Macro Calendar)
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
          <div className="overflow-x-auto">
            {rows.length === 0 ? (
              <p className="py-4 text-xs text-[#8e8e93]">
                {tr(lang, '目前無股價 ≥ $2 標的，可點右側按鈕查看全部。', 'No movers ≥ $2 — toggle filter to view all.')}
              </p>
            ) : (
              <table className="w-full border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-white/10 text-left font-mono text-[10px] uppercase tracking-wider text-[#8e8e93]">
                    <th className="py-2.5 pr-3">{tr(lang, '代號', 'Ticker')}</th>
                    <th className="py-2.5 pr-3">{tr(lang, '行情 / 催化摘要', 'Move / Catalyst')}</th>
                    <th className="hidden py-2.5 pr-3 sm:table-cell">{tr(lang, '來源', 'Source')}</th>
                    <th className="hidden py-2.5 sm:table-cell">{tr(lang, '時間', 'Time')}</th>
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
                      <tr key={`${k}-${sym}-${idx}`} className="border-b border-white/6 transition hover:bg-white/[0.03]">
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono font-bold text-white">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{sym || '--'}</span>
                            {sym && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenChart(sym)}
                                  className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/15 bg-white/6 text-[#64d2ff] hover:border-[#64d2ff]"
                                >
                                  <LineChart className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onToggleWatchlist(sym)}
                                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${
                                    starred
                                      ? 'border-[#ffd60a]/60 bg-[#ffd60a]/20 text-[#ffd60a]'
                                      : 'border-white/15 bg-white/5 text-[#8e8e93] hover:text-[#ffd60a]'
                                  }`}
                                >
                                  <Star className={`h-3 w-3 ${starred ? 'fill-[#ffd60a]' : ''}`} />
                                </button>
                              </>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-[#e5e5ea]">
                          {chg != null && (
                            <span className="mr-2 font-mono">
                              <strong className="text-white">${Number(px || 0).toFixed(2)}</strong>{' '}
                              <span className={Number(chg) >= 0 ? 'font-bold text-[#30d158]' : 'font-bold text-[#ff453a]'}>
                                ({fmtPct(Number(chg))})
                              </span>
                            </span>
                          )}
                          {isOv && turn != null && Number(turn) > 0 && (
                            <span className="mr-2 font-mono text-[#64d2ff]">
                              {tr(lang, '成交額', 'Val')} {fmtCompactUsd(Number(turn))}
                            </span>
                          )}
                          {isOv && vol != null && (
                            <span className="mr-2 font-mono text-[#8e8e93]">
                              {tr(lang, '量', 'Vol')} {Number(vol).toLocaleString('en-US')}
                            </span>
                          )}
                          <span className="text-[#d1d1d6]">{it.title || it.name || it.company || ''}</span>
                          {it.link && (
                            <a
                              href={it.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ml-1.5 inline-flex items-center text-[#64d2ff] hover:text-white"
                            >
                              {tr(lang, '原文', 'Link')}
                              <ArrowUpRight className="ml-0.5 h-3 w-3" />
                            </a>
                          )}
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 pr-3 text-[#8e8e93] sm:table-cell">
                          {it.publisher || it.source || '--'}
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 font-mono text-[#8e8e93] sm:table-cell">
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
      <div id="pulse-fresh-scans" className="apple-glass rounded-[24px] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white">
              {tr(lang, '即時盤別與新聞催化雷達', 'Live Session Movers & News Pulse')}
            </h2>
            <p className="text-xs text-[#8e8e93]">
              {tr(lang, '只顯示抓到真實行情的盤別；無資料時自動隱藏、絕不填假數據', 'Only sessions with real quotes are shown; empty feeds stay hidden')}
            </p>
          </div>
          <span className="font-mono text-xs text-[#8e8e93]">
            {data.smallcap_scan?.generated_at ? `${fmtHktShort(data.smallcap_scan.generated_at)} HKT` : '--'}
          </span>
        </div>

        {sessionTabs.length > 0 ? (
          <DirectionAwareTabs
            tabs={sessionTabs}
            activeId={curTab}
            onChange={setActiveTab}
            layoutId="pulse-dir-pill"
            rightSlot={
              curTab === 'overnight' && ovItems.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setMin2(!min2On)}
                  className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold transition ${
                    min2On
                      ? 'border-[#ffd60a]/70 bg-[#ffd60a]/20 text-white'
                      : 'border-white/15 bg-white/5 text-[#a1a1a6] hover:text-white'
                  }`}
                >
                  {min2On ? '✓ ' : ''}
                  {tr(lang, `≥ $2 主力 (${ovGe2}/${ovItems.length})`, `≥ $2 Only (${ovGe2}/${ovItems.length})`)}
                </button>
              ) : null
            }
          />
        ) : (
          <p className="text-xs text-[#8e8e93]">{tr(lang, '目前無可顯示的盤別資料。', 'No session rows right now.')}</p>
        )}
      </div>

      {/* Upcoming Macro Events Strip */}
      <div className="apple-glass rounded-[24px] p-5">
        <h3 className="text-base font-bold text-white">
          {tr(lang, '近期美國重磅宏觀事件日曆 (香港時間 HKT)', 'Upcoming Major US Macro Events (HKT)')}
        </h3>
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {upcomingEvents.slice(0, 6).map((ev, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 px-4 py-3 text-xs"
            >
              <div>
                <span className="mr-2 rounded-full bg-[#ff453a]/20 px-2 py-0.5 font-mono text-[10px] font-bold text-[#ff453a]">
                  {ev.code}
                </span>
                <span className="font-semibold text-white">{loc(lang, ev.title)}</span>
              </div>
              <span className="shrink-0 font-mono text-[#64d2ff]">{ev.datetime_hkt}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* =========================================================================
   TAB 3: SCREENER (Direction-Aware 3 Sub-Tabs: Sectors / Breakouts / Fast)
   ========================================================================= */
const HEATMAP_SYMS = [
  'XLK', 'XLC', 'XLF', 'XLV', 'XLI', 'XLY', 'XLP', 'XLE', 'XLU', 'XLB', 'XLRE',
  'SMH', 'IGV', 'CIBR', 'XBI', 'IBB', 'ITA', 'URA', 'GLD', 'SLV', 'USO', 'TLT', 'IBIT', 'UUP',
];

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
      enrichedVcp
        .filter((c) => {
          if (liquidOnly && c._advM < 50) return false;
          if (tierFilter === 'PULLBACK') return c._isPullback;
          if (tierFilter !== 'ALL') return c._tier === tierFilter;
          return true;
        })
        .slice(0, 35),
    [enrichedVcp, liquidOnly, tierFilter]
  );
  const scList: any[] = data.smallcap_scan?.movers || [];

  const subTabs: DirectionTabItem[] = [
    {
      id: 'sectors',
      label: tr(lang, '板塊熱力圖與 ETF', 'Sectors & ETFs'),
      count: filteredEtfs.length,
      content: (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#a1a1a6]">
              {tr(lang, '點擊任一板塊直接開啟即時 K 線', 'Click any tile to inspect live chart')}
            </span>
            <div className="flex gap-1.5">
              {(['ret_20d', 'ret_1d', 'ret_40d', 'deemer_score'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setHmMetric(m)}
                  className={`rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition ${
                    hmMetric === m
                      ? 'border-white/25 bg-white/15 text-white'
                      : 'border-white/10 bg-white/4 text-[#8e8e93] hover:text-white'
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
              const isPos = hmMetric === 'deemer_score' ? val >= 55 : val >= 0;
              return (
                <button
                  key={r.symbol}
                  type="button"
                  onClick={() => onOpenChart(r.symbol)}
                  className={`flex flex-col rounded-2xl border p-3 text-left transition hover:-translate-y-0.5 hover:border-white/35 ${
                    isPos
                      ? 'border-[#30d158]/30 bg-[#30d158]/[0.11]'
                      : 'border-[#ff453a]/30 bg-[#ff453a]/[0.11]'
                  }`}
                >
                  <div className="flex w-full items-baseline justify-between font-mono">
                    <strong className="text-sm text-white">{r.symbol}</strong>
                    <span className={`text-xs font-bold ${isPos ? 'text-[#30d158]' : 'text-[#ff453a]'}`}>
                      {hmMetric === 'deemer_score' ? val.toFixed(1) : `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`}
                    </span>
                  </div>
                  <span className="mt-0.5 truncate text-[11px] text-[#d1d1d6]">{loc(lang, r.name)}</span>
                </button>
              );
            })}
          </div>

          <input
            value={etfQuery}
            onChange={(e) => setEtfQuery(e.target.value)}
            placeholder={tr(lang, '快速搜尋 ETF 代號或板塊名稱...', 'Search ETF ticker or sector...')}
            className="w-full max-w-xs rounded-full border border-white/12 bg-black/45 px-4 py-1.5 text-xs text-white outline-none focus:border-[#0a84ff]"
          />

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-white/10 text-left font-mono text-[10px] uppercase text-[#8e8e93]">
                  <th className="py-2 pr-3">{tr(lang, '代號', 'Ticker')}</th>
                  <th className="py-2 pr-3">{tr(lang, '板塊名稱', 'Sector')}</th>
                  <th className="py-2 pr-3">{tr(lang, '現價', 'Price')}</th>
                  <th className="py-2 pr-3">{tr(lang, '強度分', 'Strength')}</th>
                  <th className="py-2 pr-3">20D%</th>
                  <th className="py-2">{tr(lang, '抗跌超額', 'Down-Day RS')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredEtfs.map((r) => (
                  <tr key={r.symbol} className="border-b border-white/6 hover:bg-white/[0.03]">
                    <td className="py-2.5 pr-3 font-mono font-bold text-white">
                      {r.symbol}
                      <button
                        type="button"
                        onClick={() => onOpenChart(r.symbol)}
                        className="ml-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/15 bg-white/6 text-[#64d2ff]"
                      >
                        <LineChart className="h-3 w-3" />
                      </button>
                    </td>
                    <td className="py-2.5 pr-3 text-[#d1d1d6]">{loc(lang, r.name)}</td>
                    <td className="py-2.5 pr-3 font-mono text-white">${Number(r.price).toFixed(2)}</td>
                    <td className="py-2.5 pr-3 font-mono font-bold text-[#64d2ff]">{r.deemer_score}</td>
                    <td className={`py-2.5 pr-3 font-mono ${r.ret_20d >= 0 ? 'text-[#30d158]' : 'text-[#ff453a]'}`}>
                      {fmtPct(r.ret_20d)}
                    </td>
                    <td className={`py-2.5 font-mono ${r.down_day_rs >= 0 ? 'text-[#30d158]' : 'text-[#ff453a]'}`}>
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
        <div className="space-y-3">
          {/* Martin Luk 50/150MA 3-Tier Filter Bar + >=$50M Liquidity Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-black/35 p-1">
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
                  data-luk-tier={tid}
                  onClick={() => setTierFilter(tid)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    tierFilter === tid
                      ? 'bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                      : 'text-[#8e8e93] hover:text-white'
                  }`}
                >
                  {lbl} <span className="font-mono text-[10px] opacity-75">({cnt})</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              id="btn-liquid-50m"
              onClick={() => setLiquidOnly((v) => !v)}
              className={`rounded-full border px-3 py-1 font-mono text-[11px] font-semibold transition ${
                liquidOnly
                  ? 'border-[#30d158]/60 bg-[#30d158]/18 text-[#30d158]'
                  : 'border-white/12 bg-white/[0.04] text-[#a1a1a6] hover:text-white'
              }`}
            >
              {liquidOnly ? '✓ ' : ''}
              {tr(lang, '活躍成交額 ≥ $50M/日', 'Liquid ≥ $50M/day')}
            </button>
          </div>

          <div className="overflow-x-auto">
            {vcpList.length === 0 ? (
              <p className="py-4 text-xs text-[#8e8e93]">
                {tr(lang, '目前篩選條件下無符合個股，可放寬分層或成交額條件。', 'No stocks match this tier/liquidity filter.')}
              </p>
            ) : (
              <table className="w-full border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-white/10 text-left font-mono text-[10px] uppercase text-[#8e8e93]">
                    <th className="py-2 pr-3">{tr(lang, '代號', 'Ticker')}</th>
                    <th className="py-2 pr-3">{tr(lang, '50/150 分層', 'Tier')}</th>
                    <th className="hidden py-2 pr-3 md:table-cell">{tr(lang, '日成交額', 'ADV')}</th>
                    <th className="py-2 pr-3">{tr(lang, '現價', 'Price')}</th>
                    <th className="py-2 pr-3">{tr(lang, '參考進場', 'Entry')}</th>
                    <th className="py-2 pr-3">{tr(lang, '止損 (-1R)', 'Stop (-1R)')}</th>
                    <th className="py-2 pr-3">{tr(lang, '+1R 保本', '+1R BE')}</th>
                    <th className="py-2 pr-3">{tr(lang, '+2R 目標', '+2R Target')}</th>
                    <th className="hidden py-2 pr-3 xl:table-cell">{tr(lang, '+3R 延伸', '+3R Runner')}</th>
                    <th className="py-2">{tr(lang, '操作', 'Action')}</th>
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
                    const tierCls =
                      c._tier === 'LEADING'
                        ? 'border-[#30d158]/40 bg-[#30d158]/14 text-[#30d158]'
                        : c._tier === 'AVERAGE'
                          ? 'border-[#ffd60a]/40 bg-[#ffd60a]/12 text-[#ffd60a]'
                          : 'border-[#ff453a]/35 bg-[#ff453a]/12 text-[#ff453a]';
                    const tierTxt =
                      c._tier === 'LEADING'
                        ? tr(lang, '領先', 'Lead')
                        : c._tier === 'AVERAGE'
                          ? tr(lang, '普通', 'Avg')
                          : tr(lang, '落後', 'Lag');

                    return (
                      <tr key={c.symbol} className="border-b border-white/6 hover:bg-white/[0.03]">
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono font-bold text-white">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{c.symbol}</span>
                            <button
                              type="button"
                              onClick={() => onOpenChart(c.symbol, 'D')}
                              title={tr(lang, '日線圖', 'Daily Chart')}
                              className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/15 bg-white/6 text-[#64d2ff]"
                            >
                              <LineChart className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenChart(c.symbol, '15')}
                              title={tr(lang, '15分鐘圖', '15m Chart')}
                              className="rounded border border-white/12 bg-white/5 px-1 py-0.2 font-mono text-[9px] text-[#a1a1a6] hover:border-[#64d2ff] hover:text-white"
                            >
                              15m
                            </button>
                          </span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3">
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${tierCls}`}>
                            {tierTxt} · RS {Math.round(Number(c.rs_rank || 0))}
                          </span>
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 pr-3 font-mono text-[#a1a1a6] md:table-cell">
                          ${Math.round(c._advM)}M
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-white">
                          ${Number(c.price).toFixed(2)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono font-bold text-white">
                          ${entry.toFixed(2)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-[#ff453a]">
                          ${stop.toFixed(2)}{' '}
                          <span className="text-[11px] opacity-85">(-{stopPct.toFixed(1)}%)</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-[#e5e5ea]">
                          ${t1r.toFixed(2)}{' '}
                          <span className="text-[11px] text-[#8e8e93]">(+{t1Pct.toFixed(1)}%)</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono font-semibold text-[#30d158]">
                          ${t2r.toFixed(2)}{' '}
                          <span className="text-[11px] opacity-85">(+{t2Pct.toFixed(1)}%)</span>
                        </td>
                        <td className="hidden whitespace-nowrap py-2.5 pr-3 font-mono text-[#64d2ff] xl:table-cell">
                          ${t3r.toFixed(2)}{' '}
                          <span className="text-[11px] opacity-80">(+{t3Pct.toFixed(1)}%)</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5">
                          <button
                            type="button"
                            onClick={() => onSendToCalc(c.symbol, isPbMode ? 'PULLBACK_RECLAIM' : 'VCP_SWING', entry, stop)}
                            className="btn-apple-primary rounded-full px-3 py-1 text-[11px] font-bold"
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
      content: (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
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
            return (
              <div
                key={m.symbol}
                className="flex flex-col justify-between rounded-2xl border border-white/10 bg-black/35 p-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-lg font-bold text-white">{m.symbol}</span>
                      <span className="ml-2 text-xs text-[#8e8e93]">{m.company}</span>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        dil.risk_level === 'HIGH'
                          ? 'border-[#ff453a]/50 bg-[#ff453a]/15 text-[#ff453a]'
                          : dil.risk_level === 'MEDIUM'
                            ? 'border-[#ffd60a]/50 bg-[#ffd60a]/15 text-[#ffd60a]'
                            : 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158]'
                      }`}
                    >
                      {tr(lang, '增發風險：', 'Dilution: ')}
                      {dil.risk_level || 'UNKNOWN'}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between font-mono text-xs">
                    <span>
                      <strong className="text-base text-white">${px.toFixed(2)}</strong>{' '}
                      <span className={m.change_pct >= 0 ? 'text-[#30d158]' : 'text-[#ff453a]'}>
                        {fmtPct(m.change_pct)}
                      </span>
                    </span>
                    <span className="text-[#a1a1a6]">
                      {tr(lang, '量比', 'RVOL')} {m.projected_rvol ?? m.rvol}x
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/8 bg-white/[0.03] p-2 font-mono text-[11px] tabular-nums">
                    <div>
                      <span className="block font-sans text-[10px] text-[#ff453a]">
                        {tr(lang, `止損 (-${stopPct.toFixed(1)}%)`, `Stop (-${stopPct.toFixed(1)}%)`)}
                      </span>
                      <strong className="text-white">${estStop.toFixed(2)}</strong>
                    </div>
                    <div>
                      <span className="block font-sans text-[10px] text-[#d1d1d6]">
                        {tr(lang, '+1R 保本', '+1R BE')}
                      </span>
                      <strong className="text-white">${t1r.toFixed(2)}</strong>
                    </div>
                    <div>
                      <span className="block font-sans text-[10px] text-[#30d158]">
                        {tr(lang, '+2R 目標', '+2R Target')}
                      </span>
                      <strong className="text-[#30d158]">${t2r.toFixed(2)}</strong>
                    </div>
                  </div>
                  <p className="text-xs text-[#a1a1a6]">{loc(lang, dil.label_zh || '')}</p>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenChart(m.symbol)}
                    className="btn-apple-glass rounded-full px-3 py-1 text-xs font-semibold"
                  >
                    {tr(lang, '看 K 線', 'Chart')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendToCalc(m.symbol, 'SMALLCAP_INTRA', px, estStop)}
                    className="btn-apple-primary rounded-full px-3 py-1 text-xs font-bold"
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
    <div className="apple-glass rounded-[24px] p-5">
      <div className="mb-3">
        <h2 className="text-lg font-bold tracking-tight text-white">
          {tr(lang, '深度選股池與資金熱力圖', 'Screener & Sector Heatmap')}
        </h2>
        <p className="text-xs text-[#8e8e93]">
          {tr(lang, '把全部掃描候選分成 3 個乾淨子分頁，進階訂戶可直接自選挖股', 'Explore all screened opportunities across 3 focused sub-views')}
        </p>
      </div>
      <DirectionAwareTabs tabs={subTabs} activeId={subTab} onChange={setSubTab} layoutId="screener-dir-pill" />
    </div>
  );
}

/* =========================================================================
   TAB 4: VERIFIED TRACK RECORD & PLAIN-LANGUAGE RISK CALCULATOR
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
  const [notes, setNotes] = useState('');
  const [maxPosPct, setMaxPosPct] = useState<number>(25);
  const led = data.signal_ledger || {};
  const allStats = (led.by_engine || []).find((x: any) => x.engine === 'ALL') || {};
  const reg = data.etf_scan?.regime;

  const entryNum = parseFloat(calcDraft.entry);
  const stopNum = parseFloat(calcDraft.stop);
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

  const handleLog = () => {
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
          cls: 'border-[#ff453a]/50 bg-[#ff453a]/15 text-[#ff453a]',
          text: tr(lang, `持倉過散 (${openTrades.length} 檔) · 嚴防大市跳空重傷`, `Over-Diversified (${openTrades.length}) · Gap Risk!`),
        }
      : openTrades.length >= 7
        ? {
            cls: 'border-[#ffd60a]/50 bg-[#ffd60a]/15 text-[#ffd60a]',
            text: tr(lang, `持倉偏多 (${openTrades.length} 檔) · 控制總曝險`, `Elevated Count (${openTrades.length}) · Watch Gaps`),
          }
        : {
            cls: 'border-[#30d158]/40 bg-[#30d158]/14 text-[#30d158]',
            text: tr(lang, `集中可控 (${openTrades.length} / 6 檔)`, `Focused (${openTrades.length} / 6)`),
          };

  return (
    <div className="space-y-6">
      {/* Verified Public Track Record Bento */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-white">
            {tr(lang, '公開可驗證歷史戰績', 'Verified Public Track Record')}
          </h2>
          <p className="text-xs text-[#8e8e93]">
            {tr(lang, '系統每日收盤自動回填 T+1 / T+5 / T+10 真實表現，絕不事後竄改', 'Auto-backfilled daily at market close — zero cherry-picking')}
          </p>
        </div>

        <BentoGrid>
          <BentoGridItem className="md:col-span-4">
            <span className="text-xs text-[#a1a1a6]">{tr(lang, '已實盤追蹤訊號數', 'Total Tracked Signals')}</span>
            <div className="mt-2 font-mono text-3xl font-bold text-white">
              <SlidingNumber value={Number(led.total_signals || 0)} decimals={0} />
            </div>
            <span className="mt-1 text-xs text-[#8e8e93]">
              {led.first_date
                ? tr(lang, `自 ${led.first_date} 起連續記錄`, `Logged continuously since ${led.first_date}`)
                : tr(lang, '持續累積中', 'Accumulating live runs')}
            </span>
          </BentoGridItem>

          <BentoGridItem tone="mint" className="md:col-span-4">
            <span className="text-xs text-[#a1a1a6]">{tr(lang, 'T+5 交易日勝率', 'T+5 Session Win Rate')}</span>
            <div className="mt-2 font-mono text-3xl font-bold text-[#30d158]">
              {allStats.win_rate_t5 != null ? (
                <SlidingNumber value={Number(allStats.win_rate_t5)} decimals={1} suffix="%" />
              ) : (
                tr(lang, '累積中', 'Tracking')
              )}
            </div>
            <span className="mt-1 text-xs text-[#a1a1a6]">
              {tr(lang, '達標 2R：', 'Hit Target: ')}
              {allStats.hit_2r ?? 0} · {tr(lang, '觸止損：', 'Stopped: ')}
              {allStats.hit_stop ?? 0}
            </span>
          </BentoGridItem>

          <BentoGridItem tone="blue" className="md:col-span-4">
            <span className="text-xs text-[#a1a1a6]">{tr(lang, '大盤 9 項廣度健康度', '9-Signal Market Breadth')}</span>
            <div className="mt-2 font-mono text-3xl font-bold text-[#64d2ff]">
              <SlidingNumber value={reg ? Number(reg.score) : null} decimals={1} suffix=" / 100" />
            </div>
            <span className="mt-1 text-xs text-[#a1a1a6]">
              {tr(lang, '站上 50 日均線板塊：', 'ETFs > 50SMA: ')}
              {reg?.breadth?.etfs_above_50sma_pct ?? '--'}%
            </span>
          </BentoGridItem>
        </BentoGrid>
      </section>

      {/* Plain-Language Risk Sizing Calculator (0.3%/0.5% + 25% Single-Stock Cap) + Personal Trade Log */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div id="risk-sizer-card" className="apple-glass rounded-[24px] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-white">
                {tr(lang, '精細風險算倉器（含單股倉位封頂）', 'Precision Risk Sizer (Single-Stock Cap)')}
              </h3>
              <p className="text-xs text-[#8e8e93]">
                {tr(
                  lang,
                  `總資金基準 $${accountEquityUsd.toLocaleString('en-US')}（右上 ⚙ 可改）· 窄止損自動受單股上限保護`,
                  `Account base $${accountEquityUsd.toLocaleString('en-US')} (edit in ⚙) · tight stops auto-capped`
                )}
              </p>
            </div>
          </div>

          {/* Quick Risk % Presets (0.3% / 0.5% / 1.0%) + Single-Position Cap (22% / 25% / 30%) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/35 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#a1a1a6]">{tr(lang, '單筆風險快捷：', 'Risk %:')}</span>
              {[0.3, 0.5, 1.0].map((pct) => {
                const usd = Math.max(50, Math.round(accountEquityUsd * (pct / 100)));
                const isAct = Math.abs(riskBudgetUsd - usd) <= 25;
                return (
                  <button
                    key={pct}
                    type="button"
                    data-risk-preset={pct}
                    onClick={() => onChangeRiskBudget(usd)}
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold transition ${
                      isAct
                        ? 'border-[#0a84ff]/70 bg-[#0a84ff]/25 text-white'
                        : 'border-white/12 bg-white/[0.04] text-[#a1a1a6] hover:text-white'
                    }`}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#a1a1a6]">{tr(lang, '單股上限：', 'Max Pos:')}</span>
              {[22, 25, 30].map((cap) => (
                <button
                  key={cap}
                  type="button"
                  data-pos-cap={cap}
                  onClick={() => setMaxPosPct(cap)}
                  className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                    maxPosPct === cap
                      ? 'border-[#ffd60a]/60 bg-[#ffd60a]/20 text-[#ffd60a]'
                      : 'border-white/12 bg-white/[0.04] text-[#a1a1a6] hover:text-white'
                  }`}
                >
                  {cap}%
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[#a1a1a6]">{tr(lang, '股票代號', 'Ticker')}</span>
              <input
                value={calcDraft.symbol}
                onChange={(e) => onChangeDraft({ ...calcDraft, symbol: e.target.value.toUpperCase() })}
                placeholder="NVDA"
                className="w-full rounded-xl border border-white/12 bg-black/45 px-3 py-2 font-mono text-white outline-none focus:border-[#0a84ff]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#a1a1a6]">{tr(lang, '單筆願承擔最大虧損 ($)', 'Max Loss ($)')}</span>
              <input
                type="number"
                step="50"
                value={riskBudgetUsd}
                onChange={(e) => onChangeRiskBudget(Math.max(50, Number(e.target.value) || 300))}
                className="w-full rounded-xl border border-white/12 bg-black/45 px-3 py-2 font-mono text-[#64d2ff] outline-none focus:border-[#0a84ff]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#a1a1a6]">{tr(lang, '預計買入價 ($)', 'Entry Price ($)')}</span>
              <input
                type="number"
                step="0.01"
                value={calcDraft.entry}
                onChange={(e) => onChangeDraft({ ...calcDraft, entry: e.target.value })}
                placeholder="117.88"
                className="w-full rounded-xl border border-white/12 bg-black/45 px-3 py-2 font-mono text-white outline-none focus:border-[#0a84ff]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#a1a1a6]">{tr(lang, '停損退場價 ($)', 'Stop Price ($)')}</span>
              <input
                type="number"
                step="0.01"
                value={calcDraft.stop}
                onChange={(e) => onChangeDraft({ ...calcDraft, stop: e.target.value })}
                placeholder="114.23"
                className="w-full rounded-xl border border-white/12 bg-black/45 px-3 py-2 font-mono text-white outline-none focus:border-[#0a84ff]"
              />
            </label>
          </div>

          {validCalc && sizing && (
            <div className="space-y-3 rounded-2xl border border-[#0a84ff]/30 bg-black/45 p-4">
              {sizing.capped && (
                <div className="rounded-xl border border-[#ffd60a]/45 bg-[#ffd60a]/12 px-3 py-2 text-xs font-semibold text-[#ffd60a]">
                  {tr(
                    lang,
                    `已受 ${maxPosPct}% 單股倉位上限封頂（因止損夠窄，實際單筆風險降為 $${sizing.actualRiskUsd.toLocaleString('en-US')} / ${sizing.actualRiskPct}%）`,
                    `Capped at ${maxPosPct}% single-stock limit — actual dollar risk reduced to $${sizing.actualRiskUsd.toLocaleString('en-US')} (${sizing.actualRiskPct}%)`
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
                <div>
                  <span className="block font-sans text-[11px] text-[#8e8e93]">{tr(lang, '建議股數', 'Shares')}</span>
                  <strong className="text-lg text-[#64d2ff]">
                    <SlidingNumber value={recShares} decimals={0} />
                  </strong>
                </div>
                <div>
                  <span className="block font-sans text-[11px] text-[#8e8e93]">
                    {tr(lang, `投入 (${sizing.posPctOfEquity}%)`, `Cost (${sizing.posPctOfEquity}%)`)}
                  </span>
                  <strong className="text-sm text-white">
                    <SlidingNumber value={investedUsd} prefix="$" decimals={0} />
                  </strong>
                </div>
                <div>
                  <span className="block font-sans text-[11px] text-[#8e8e93]">{tr(lang, '止損幅度', 'Stop %')}</span>
                  <strong className="text-sm text-[#ff453a]">-{stopPct.toFixed(1)}%</strong>
                </div>
                <div>
                  <span className="block font-sans text-[11px] text-[#8e8e93]">{tr(lang, '+2R / +3R', '+2R / +3R')}</span>
                  <strong className="text-sm text-[#30d158]">
                    ${t1Px.toFixed(1)} / ${t2Px.toFixed(1)}
                  </strong>
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={tr(lang, '備註（選填）...', 'Trade note (optional)...')}
                  className="min-w-0 flex-1 rounded-full border border-white/12 bg-white/5 px-3.5 py-1.5 text-xs text-white outline-none"
                />
                <button type="button" onClick={handleLog} className="btn-apple-primary rounded-full px-4 py-1.5 text-xs font-bold">
                  {tr(lang, '記下這筆計畫', 'Save Plan')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Saved Open Plans + Position Count Guard (Prevents 15-stock gap wipeout) */}
        <div id="active-plans-card" className="apple-glass rounded-[24px] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-white">
              {tr(lang, `我的追蹤中部位 (${openTrades.length})`, `My Active Plans (${openTrades.length})`)}
            </h3>
            <span className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold ${countGuard.cls}`}>
              {countGuard.text}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/8 bg-black/32 px-3 py-2 font-mono text-[11px] text-[#a1a1a6]">
            <span>
              {tr(lang, '總持倉曝險：', 'Invested: ')}
              <strong className="text-white">{openInvestedPct}%</strong>
            </span>
            <span className="text-white/20">|</span>
            <span>
              {tr(lang, '總開放風險：', 'Open Risk: ')}
              <strong className="text-[#ff453a]">{fmtUsd(openRiskUsd)}</strong>
            </span>
          </div>
          {openTrades.length === 0 ? (
            <p className="mt-4 text-xs text-[#8e8e93]">
              {tr(lang, '尚未記錄任何部位。點任一機會卡上的「細算倉位 →」即可自動帶入。', 'No saved plans yet. Click "Full Sizer →" on any idea card to prefill.')}
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {openTrades.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/35 p-3 text-xs"
                >
                  <div>
                    <strong className="font-mono text-sm text-white">{t.symbol}</strong>{' '}
                    <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-[#64d2ff]">
                      {t.shares} {tr(lang, '股', 'sh')} · {tr(lang, '風險', 'Risk')} {fmtUsd(t.initial_risk_usd)}
                    </span>
                    <div className="mt-0.5 font-mono text-[11px] text-[#8e8e93]">
                      {tr(lang, '進', 'In')} ${t.entry_price.toFixed(2)} · {tr(lang, '損', 'Stop')} ${t.current_stop.toFixed(2)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {t.current_stop < t.entry_price && (
                      <button
                        type="button"
                        onClick={() => onMoveBe(t.id)}
                        className="rounded-full border border-[#30d158]/45 bg-[#30d158]/15 px-2.5 py-1 text-[11px] font-semibold text-[#30d158]"
                      >
                        {tr(lang, '移保本', 'Move BE')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteTrade(t.id)}
                      className="rounded-full border border-[#ff453a]/40 bg-[#ff453a]/15 p-1.5 text-[#ff453a]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
