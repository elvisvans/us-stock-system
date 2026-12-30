import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { LineChart, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { BentoGridItem } from './ui/BentoGrid';
import { MarketWeatherHero } from './ui/MarketWeatherHero';
import { MarketWidthPanel } from './ui/MarketWidthPanel';
import { SlidingNumber } from './ui/SlidingNumber';
import { TickPrice } from './ui/TickPrice';
import { VisualTradePlanBar } from './ui/VisualTradePlanBar';
import { SectorLine } from './ui/SectorLine';
import { WatchlistStar } from './ui/WatchlistStar';
import { loc, tr } from '../lib/i18n';
import { resolvePullbackBuys } from '../lib/martinLuk';
import { buildSectorLookup, resolveSectorLabel } from '../lib/sectorLabel';
import { fmtCompactUsd } from '../lib/risk';
import { EV_EASE, layoutSpring, motionDuration } from '../lib/uiMotion';
import type {
  BuyPick,
  ChartInterval,
  Lang,
  MainTabId,
  TerminalData,
} from '../types/trading';

export interface OverviewTabProps {
  lang: Lang;
  riskBudgetUsd: number;
  accountEquityUsd: number;
  onChangeRiskBudget: (val: number) => void;
  data: TerminalData;
  watchlist: string[];
  onToggleWatchlist: (sym: string) => void;
  onOpenChart: (sym: string, interval?: ChartInterval) => void;
  onSendToCalc: (sym: string, engine: string, entry: number, stop: number) => void;
  onSwitchTab: (tab: MainTabId) => void;
  onCopyBrief: () => void;
}

type StyleFilter = 'ALL' | 'PULLBACK' | 'ETF' | 'SWING' | 'FAST' | 'AVOID';

function HelpTip({ text, label }: { text: string; label: string }) {
  return (
    <span className="ev-tip ml-1">
      <button
        type="button"
        aria-label={label}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[rgba(36,56,46,0.16)] bg-[rgba(36,56,46,0.05)] text-[13px] font-semibold leading-none text-[#5c6a63] transition-[border-color,color,background-color] duration-150 hover:border-[rgba(36,56,46,0.32)] hover:bg-[rgba(36,56,46,0.08)] hover:text-[#1c2822]"
      >
        ?
      </button>
      <span
        role="tooltip"
        className="ev-tip-box rounded-xl border border-[rgba(36,56,46,0.16)] bg-[#ffffff] p-3 text-left text-[13px] font-normal leading-relaxed text-[#1c2822] shadow-2xl"
      >
        {text}
      </span>
    </span>
  );
}

function mapStyleMeta(lang: Lang, engineType: string, reclaimMa?: string) {
  if (engineType === 'PULLBACK_RECLAIM') {
    return {
      key: 'PULLBACK' as const,
      label: reclaimMa
        ? tr(lang, `回調收回 ${reclaimMa}`, `Pullback ${reclaimMa}`)
        : tr(lang, '強勢回調低吸', 'Pullback Reclaim'),
      horizon: tr(lang, '窄止損波段', 'Tight-stop swing'),
      textCls: 'text-[#1f7a45]',
    };
  }
  if (engineType === 'ETF_DEEMER') {
    return {
      key: 'ETF' as const,
      label: tr(lang, '穩健板塊 ETF', 'Steady Sector ETF'),
      horizon: tr(lang, '建議持有 1 週至 1 個月', 'Horizon: 1W to 1M'),
      textCls: 'text-[#1f7a45]',
    };
  }
  if (engineType === 'VCP_SWING') {
    return {
      key: 'SWING' as const,
      label: tr(lang, '波段突破股', 'Swing Breakout'),
      horizon: tr(lang, '建議持有 3 天至 4 週', 'Horizon: 3D to 4W'),
      textCls: 'text-[#178445]',
    };
  }
  return {
    key: 'FAST' as const,
    label:
      engineType === 'EP_GAP'
        ? tr(lang, '業績跳空催化', 'Earnings Gap')
        : tr(lang, '短線爆發股', 'Fast Momentum'),
    horizon: tr(lang, '開盤首 2 小時 · 不留過夜', 'First 2h intraday · no overnight'),
    textCls: 'text-[#a16207]',
  };
}

function pickRsRank(p: BuyPick): number | null {
  if (p.rs_rank != null && Number(p.rs_rank) > 0) return Math.round(Number(p.rs_rank));
  const fromMetrics = String(p.metrics_summary || '').match(/\bRS\s+(\d+(?:\.\d+)?)/i);
  if (fromMetrics) return Math.round(Number(fromMetrics[1]));
  return null;
}

function pickDollarVolM(p: BuyPick): number | null {
  if (p.avg_dollar_vol_m != null && Number(p.avg_dollar_vol_m) > 0) return Number(p.avg_dollar_vol_m);
  const fromMetrics = String(p.metrics_summary || '').match(/日成交額\s*\$?\s*(\d+(?:\.\d+)?)\s*M/i);
  if (fromMetrics) return Number(fromMetrics[1]);
  if (p.futu_turnover_usd != null && Number(p.futu_turnover_usd) > 0) {
    return Number(p.futu_turnover_usd) / 1_000_000;
  }
  return null;
}

export function OverviewTab({
  lang,
  riskBudgetUsd,
  accountEquityUsd,
  onChangeRiskBudget,
  data,
  watchlist,
  onToggleWatchlist,
  onOpenChart,
  onSendToCalc,
  onSwitchTab,
  onCopyBrief,
}: OverviewTabProps) {
  const [styleFilter, setStyleFilter] = useState<StyleFilter>('ALL');
  const [showAll, setShowAll] = useState(false);
  const filterTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const reducedMotion = useReducedMotion();

  const bo = data.buy_opportunities || {};
  const traps: any[] = bo.avoid_traps || [];
  const pullbackBuys = useMemo(() => resolvePullbackBuys(data), [data]);
  const sectorLookup = useMemo(() => buildSectorLookup(data), [data]);
  const allOpportunities: BuyPick[] = useMemo(() => {
    const merged: BuyPick[] = [];
    const seen = new Set<string>();
    const add = (list: BuyPick[] = []) => {
      for (const item of list) {
        if (item && !seen.has(`${item.symbol}-${item.engine_type}`)) {
          seen.add(`${item.symbol}-${item.engine_type}`);
          merged.push(item);
        }
      }
    };
    add(bo.top_picks);
    add(pullbackBuys);
    add(bo.etf_buys);
    add(bo.vcp_buys);
    add(bo.smallcap_buys);
    return merged;
  }, [bo, pullbackBuys]);

  const counts = useMemo(() => {
    const featuredLen = bo.top_picks?.length ? bo.top_picks.length : allOpportunities.length;
    return {
      ALL: featuredLen,
      PULLBACK: pullbackBuys.length,
      ETF: allOpportunities.filter((p) => p.engine_type === 'ETF_DEEMER').length,
      SWING: allOpportunities.filter((p) => p.engine_type === 'VCP_SWING').length,
      FAST: allOpportunities.filter((p) => p.engine_type === 'SMALLCAP_INTRA' || p.engine_type === 'EP_GAP').length,
      AVOID: traps.length,
    };
  }, [allOpportunities, bo.top_picks, pullbackBuys.length, traps.length]);

  const filteredIdeas = useMemo(() => {
    if (styleFilter === 'PULLBACK') return pullbackBuys;
    if (styleFilter === 'ETF') return allOpportunities.filter((p) => p.engine_type === 'ETF_DEEMER');
    if (styleFilter === 'SWING') return allOpportunities.filter((p) => p.engine_type === 'VCP_SWING');
    if (styleFilter === 'FAST') {
      return allOpportunities.filter((p) => p.engine_type === 'SMALLCAP_INTRA' || p.engine_type === 'EP_GAP');
    }
    return bo.top_picks || allOpportunities;
  }, [allOpportunities, bo.top_picks, pullbackBuys, styleFilter]);

  const visibleIdeas = showAll ? filteredIdeas : filteredIdeas.slice(0, 4);
  const visibleTraps = showAll ? traps : traps.slice(0, 4);

  const filterItems = [
    ['ALL', tr(lang, '全部精選', 'Featured'), counts.ALL],
    ['PULLBACK', tr(lang, '回調低吸', 'Pullbacks'), counts.PULLBACK],
    ['ETF', tr(lang, '穩健板塊', 'Steady ETFs'), counts.ETF],
    ['SWING', tr(lang, '波段突破', 'Breakouts'), counts.SWING],
    ['FAST', tr(lang, '短線爆發', 'Fast Movers'), counts.FAST],
    ['AVOID', tr(lang, '高風險避雷', 'Avoid List'), counts.AVOID],
  ] as const;

  const handleFilterKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % filterItems.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + filterItems.length) % filterItems.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = filterItems.length - 1;
    if (nextIdx != null) {
      e.preventDefault();
      setStyleFilter(filterItems[nextIdx][0]);
      setShowAll(false);
      filterTabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div className="space-y-8">
      {/* SECTION 1: MARKET WEATHER COMMAND DECK */}
      <MarketWeatherHero
        lang={lang}
        data={data}
        trapsCount={traps.length}
        onOpenChart={onOpenChart}
        onSwitchTab={onSwitchTab}
        onCopyBrief={onCopyBrief}
      />

      {/* SECTION 2: MARKET WIDTH + 9-SIGNAL BREADTH */}
      <MarketWidthPanel
        lang={lang}
        etfScan={data.etf_scan}
        onOpenChart={onOpenChart}
      />

      {/* SECTION 3: CURATED TRADE PLANS + LIVE RISK SIZING */}
      <section id="curated-trade-plans" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#1c2822]">
              {tr(lang, '今日精選機會與交易計畫', "Today's Curated Trade Plans")}
            </h2>
            <p className="mt-0.5 text-[13px] text-[#5c6a63]">
              {tr(
                lang,
                '按策略風格切換；調整下方單筆風險金額，全頁建議股數立即同步重算',
                'Filter by trading style and adjust max risk per trade to live-size every plan'
              )}
            </p>
          </div>
        </div>

        {/* Connected Segmented Filter Strip (Horizontally Scrollable on Mobile) */}
        <div
          role="tablist"
          aria-label={tr(lang, '交易風格篩選', 'Trading style filter')}
          className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto border-b border-[rgba(36,56,46,0.10)]"
        >
          {filterItems.map(([k, lbl, cnt], idx) => {
            const active = styleFilter === k;
            const isAvoid = k === 'AVOID';
            return (
              <button
                key={k}
                ref={(el) => {
                  filterTabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                data-style-filter={k}
                onClick={() => {
                  setStyleFilter(k);
                  setShowAll(false);
                }}
                onKeyDown={(e) => handleFilterKeyDown(e, idx)}
                className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3.5 py-2.5 text-[13px] font-medium transition-colors duration-150 ${
                  active
                    ? isAvoid
                      ? 'text-[#c2413a]'
                      : 'text-[#1c2822]'
                    : 'text-[#5c6a63] hover:text-[#1c2822]'
                }`}
              >
                <span>{lbl}</span>
                <span
                  className={`tabular-nums text-[12px] ${
                    active
                      ? isAvoid
                        ? 'font-semibold text-[#c2413a]'
                        : 'font-semibold text-[#1f7a45]'
                      : 'text-[#5c6a63]'
                  }`}
                >
                  {cnt}
                </span>
                {active && (
                  <motion.span
                    layoutId="style-filter-underline"
                    aria-hidden="true"
                    className={`absolute inset-x-0 bottom-0 h-[2px] ${
                      isAvoid ? 'bg-[#c2413a]' : 'bg-[#1f7a45]'
                    }`}
                    transition={layoutSpring(reducedMotion)}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Interactive Personal Risk Budget Bar */}
        <div className="ev-panel flex flex-col gap-3 rounded-xl px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-[#1f7a45]" aria-hidden="true" />
            <label htmlFor="risk-budget-slider" className="font-semibold text-[#1c2822]">
              {tr(lang, '單筆最大風險上限', 'Max risk per trade')}
            </label>
            <HelpTip
              label={tr(lang, '單筆風險上限說明', 'About max risk per trade')}
              text={tr(
                lang,
                '不論使用哪家券商，只要決定「看錯觸及止損最多願虧幾美元」，每張卡片都會用 (風險上限 ÷ 止損價差) 自動換算精準股數，並受單股 25% 倉位上限保護。',
                'Broker-agnostic sizing: choose the maximum dollars you are willing to risk if stopped out, and every card auto-sizes shares subject to the 25% single-stock cap.'
              )}
            />
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-3 sm:justify-end">
            <div
              role="group"
              aria-label={tr(lang, '帳戶比例快捷風險', 'Risk percentage presets')}
              className="relative inline-flex items-center rounded-lg border border-[rgba(36,56,46,0.12)] bg-[#f6f1e7] p-0.5 tabular-nums"
            >
              {[0.3, 0.5, 1.0].map((pct) => {
                const targetUsd = Math.max(50, Math.round((accountEquityUsd * (pct / 100)) / 50) * 50);
                const isAct = Math.abs(riskBudgetUsd - targetUsd) <= 25;
                return (
                  <button
                    key={pct}
                    type="button"
                    aria-pressed={isAct}
                    onClick={() => onChangeRiskBudget(targetUsd)}
                    className={`relative z-10 rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors duration-150 ${
                      isAct ? 'text-[#1f7a45]' : 'text-[#5c6a63] hover:text-[#1c2822]'
                    }`}
                  >
                    {isAct && (
                      <motion.span
                        layoutId="risk-preset-pill"
                        className="absolute inset-0 rounded-md bg-[#1f7a45]/20"
                        transition={layoutSpring(reducedMotion)}
                      />
                    )}
                    <span className="relative z-10">{pct}%</span>
                  </button>
                );
              })}
            </div>

            <div className="flex w-full items-center gap-3 sm:w-auto">
              <input
                id="risk-budget-slider"
                name="riskBudgetUsd"
                type="range"
                min={100}
                max={2000}
                step={50}
                value={riskBudgetUsd}
                onChange={(e) => onChangeRiskBudget(Number(e.target.value))}
                className="ev-range min-w-0 flex-1 cursor-pointer sm:w-44 sm:flex-none"
              />

              <div className="min-w-[80px] shrink-0 rounded-lg border border-[rgba(36,56,46,0.14)] bg-[#f6f1e7] px-3 py-1 text-right text-[14px] font-bold tabular-nums text-[#1f7a45]">
                <SlidingNumber value={riskBudgetUsd} prefix="$" decimals={0} />
              </div>
            </div>
          </div>
        </div>

        {/* Cards Grid: High-Risk Avoid List OR Curated Trade Plan Cards */}
        {styleFilter === 'AVOID' ? (
          visibleTraps.length === 0 ? (
            <div className="ev-panel rounded-2xl p-8 text-center text-[14px] text-[#5c6a63]">
              {tr(lang, '目前沒有需要特別警示的高風險地雷標的。', 'No high-risk traps flagged in the current scan.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {visibleTraps.map((t, idx) => (
                <BentoGridItem key={`${t.symbol}-${idx}`} tone="alert">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span translate="no" className="text-[20px] font-bold tracking-tight text-[#1c2822]">
                          {t.symbol}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#c2413a]">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          {loc(lang, t.trap_type)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[13px] text-[#5c6a63]">
                        {tr(lang, '自動風險黑名單 · 避開高機率虧損陷阱', 'Automated risk shield · high-risk trap')}
                      </p>
                    </div>
                    <div className="shrink-0 text-[16px] font-bold tabular-nums text-[#1c2822]">
                      <TickPrice symbol={t.symbol} value={Number(t.price || 0)} prefix="$" decimals={2} />
                    </div>
                  </div>

                  <p className="mt-3.5 border-y border-[rgba(36,56,46,0.10)] py-3.5 text-[14px] leading-relaxed text-[#2a3832]">
                    {loc(lang, t.reason)}
                  </p>

                  <div className="mt-auto flex items-center justify-between gap-3 pt-3.5 text-[13px]">
                    <span className="font-semibold text-[#c2413a]">
                      {tr(lang, '建議動作：跳過觀察、切勿追高', 'Action: Pass and avoid chasing')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenChart(t.symbol)}
                      className="ev-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px]"
                    >
                      <LineChart className="h-3.5 w-3.5 text-[#1f7a45]" aria-hidden="true" />
                      {tr(lang, '看 K 線', 'Chart')}
                    </button>
                  </div>
                </BentoGridItem>
              ))}
            </div>
          )
        ) : visibleIdeas.length === 0 ? (
          <div className="ev-panel rounded-2xl p-8 text-center text-[14px] text-[#5c6a63]">
            {tr(lang, '此分類目前沒有符合條件的標的，可切換其他風格查看。', 'No qualifying setups in this style right now. Switch filters to inspect other opportunities.')}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
            <AnimatePresence mode="popLayout" initial={false}>
            {visibleIdeas.map((p: BuyPick, idx: number) => {
              const meta = mapStyleMeta(lang, p.engine_type, p.reclaim_ma);
              const starred = watchlist.includes(p.symbol);
              const target1 = p.target_1_5r != null ? p.target_1_5r : p.target_2r;
              const rsRank = pickRsRank(p);
              const sector = resolveSectorLabel(lang, sectorLookup, {
                symbol: p.symbol,
                engineType: p.engine_type,
                name: p.name,
                sectorTag: p.sector_tag,
                sectorEtf: p.sector_etf,
                broadSector: p.broad_sector,
                sectorName: p.sector_name,
                industry: p.industry,
              });
              const dollarVolM = pickDollarVolM(p);

              return (
                <motion.div
                  key={`${p.symbol}-${p.engine_type}`}
                  layout={!reducedMotion}
                  initial={reducedMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -8 }}
                  transition={{ duration: motionDuration(reducedMotion, 0.18), ease: EV_EASE }}
                >
                <BentoGridItem
                  featuredBeam={idx === 0}
                  className="h-full justify-between p-4"
                >
                  <div className="space-y-2.5">
                    {/* Top Row: Ticker + Star + Style/Score + Price */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3
                            translate="no"
                            className="text-[22px] font-bold leading-none tracking-[-0.02em] text-[#1c2822]"
                          >
                            {p.symbol}
                          </h3>
                          <WatchlistStar
                            starred={starred}
                            onToggle={() => onToggleWatchlist(p.symbol)}
                            label={
                              starred
                                ? tr(lang, `從自選移除 ${p.symbol}`, `Remove ${p.symbol} from watchlist`)
                                : tr(lang, `加入自選 ${p.symbol}`, `Add ${p.symbol} to watchlist`)
                            }
                          />
                          <span className="inline-flex items-baseline gap-1.5 text-[13px]">
                            <span className={`font-semibold ${meta.textCls}`}>{meta.label}</span>
                            <span className="font-semibold tabular-nums text-[#3d4c45]">
                              {p.confidence} {tr(lang, '分', 'pts')}
                            </span>
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[13px] text-[#5c6a63]">
                          {loc(lang, p.name)} · {meta.horizon}
                        </p>
                        <div className="mt-1">
                          <SectorLine lang={lang} label={sector} />
                        </div>
                        {(rsRank != null || dollarVolM != null) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {rsRank != null && (
                              <span className="inline-flex items-center rounded-md border border-[#1f7a45]/35 bg-[#1f7a45]/12 px-2 py-0.5 text-[13px] font-bold tabular-nums text-[#166b3a]">
                                RS {rsRank}
                              </span>
                            )}
                            {dollarVolM != null && (
                              <span className="inline-flex items-center rounded-md border border-[#178445]/30 bg-[#178445]/10 px-2 py-0.5 text-[13px] font-bold tabular-nums text-[#146c38]">
                                {tr(lang, '日成交額', 'ADV')} ${Math.round(dollarVolM)}M
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="shrink-0 text-right tabular-nums">
                        <div className="text-[22px] font-bold leading-none tracking-[-0.02em] text-[#1c2822]">
                          <TickPrice symbol={p.symbol} value={Number(p.price)} prefix="$" decimals={2} />
                        </div>
                        <div
                          className={`mt-1 text-[13px] font-semibold ${
                            Number(p.ret_1d) >= 0 ? 'text-[#178445]' : 'text-[#c2413a]'
                          }`}
                        >
                          <SlidingNumber value={Number(p.ret_1d || 0)} showSign suffix="%" decimals={2} />
                        </div>
                      </div>
                    </div>

                    {/* Inline Futu Orderflow & Spread Telemetry (Plain High-Contrast Typography) */}
                    {(p.futu_main_flow_usd != null || p.futu_spread_pct != null) && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] tabular-nums">
                        {p.futu_main_flow_usd != null && Math.abs(p.futu_main_flow_usd) >= 10000 && (
                          <span
                            className={`inline-flex items-center font-medium ${
                              p.futu_main_flow_usd >= 0 ? 'text-[#178445]' : 'text-[#c2413a]'
                            }`}
                          >
                            {p.futu_main_flow_usd >= 0
                              ? `${tr(lang, '大單吸籌', 'Inst. inflow')} +${fmtCompactUsd(Math.abs(p.futu_main_flow_usd))}`
                              : `${tr(lang, '大單流出', 'Inst. outflow')} -${fmtCompactUsd(Math.abs(p.futu_main_flow_usd))}`}
                            <HelpTip
                              label={tr(lang, '大單流向說明', 'About institutional order flow')}
                              text={tr(
                                lang,
                                '來自富途實盤盤口的特大單與大單淨流向，用來輔助確認是否有機構資金同步進出。',
                                'Live institutional super and large order net flow from Futu OpenAPI.'
                              )}
                            />
                          </span>
                        )}
                        {p.futu_spread_pct != null && (
                          <span
                            className={`inline-flex items-center font-medium ${
                              p.futu_spread_pct >= 1.5 ? 'text-[#a16207]' : 'text-[#3d4c45]'
                            }`}
                          >
                            {p.futu_spread_pct >= 1.5
                              ? tr(
                                  lang,
                                  `價差偏寬 ${Number(p.futu_spread_pct).toFixed(2)}% · 用限價單`,
                                  `Wide spread ${Number(p.futu_spread_pct).toFixed(2)}% · use limit`
                                )
                              : tr(
                                  lang,
                                  `買賣價差 ${Number(p.futu_spread_pct).toFixed(2)}%`,
                                  `Spread ${Number(p.futu_spread_pct).toFixed(2)}%`
                                )}
                            <HelpTip
                              label={tr(lang, '買賣價差說明', 'About bid-ask spread')}
                              text={tr(
                                lang,
                                '即時買一與賣一掛單價差百分比；超過 1.5% 時切勿用市價單追買，請改掛限價單保護成本。',
                                'Live bid-ask spread percentage. Above 1.5%, always use limit orders to avoid slippage.'
                              )}
                            />
                          </span>
                        )}
                      </div>
                    )}

                    {/* VISUAL TRADE PLAN BAR */}
                    <VisualTradePlanBar
                      lang={lang}
                      price={p.price}
                      entry={p.entry_price}
                      stop={p.stop_price}
                      target1={target1}
                      target2={p.target_3r}
                      isSmallCapTrim={p.target_1_5r != null}
                    />
                  </div>

                  {/* Card Footer */}
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-[rgba(36,56,46,0.10)] pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenChart(p.symbol, 'D')}
                        className="ev-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px]"
                      >
                        <LineChart className="h-3.5 w-3.5 text-[#1f7a45]" aria-hidden="true" />
                        {tr(lang, '看 K 線', 'Chart')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSendToCalc(p.symbol, p.engine_type, p.entry_price, p.stop_price)}
                        className="ev-btn-primary rounded-lg px-3.5 py-1.5 text-[13px]"
                      >
                        {tr(lang, '細算倉位 →', 'Full Sizer →')}
                      </button>
                    </div>
                  </div>
                </BentoGridItem>
                </motion.div>
              );
            })}
            </AnimatePresence>
          </div>
        )}

        {(styleFilter === 'AVOID' ? traps.length > 4 : filteredIdeas.length > 4) && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="ev-btn-secondary rounded-lg px-5 py-2 text-[13px] font-semibold"
            >
              {showAll
                ? tr(lang, '收合列表 ↑', 'Collapse ↑')
                : tr(
                    lang,
                    `展開全部 (${styleFilter === 'AVOID' ? traps.length : filteredIdeas.length}) ↓`,
                    `Show All (${styleFilter === 'AVOID' ? traps.length : filteredIdeas.length}) ↓`
                  )}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
