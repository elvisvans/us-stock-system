import React, { useMemo, useRef, useState } from 'react';
import { LineChart, ShieldAlert, SlidersHorizontal, Star } from 'lucide-react';
import { BentoGridItem } from './ui/BentoGrid';
import { MarketWeatherHero } from './ui/MarketWeatherHero';
import { MarketWidthPanel } from './ui/MarketWidthPanel';
import { SlidingNumber } from './ui/SlidingNumber';
import { VisualTradePlanBar } from './ui/VisualTradePlanBar';
import { loc, tr } from '../lib/i18n';
import { resolvePullbackBuys } from '../lib/martinLuk';
import { fmtCompactUsd, fmtPct } from '../lib/risk';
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
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] text-[13px] font-semibold leading-none text-[#8b95a7] transition-[border-color,color,background-color] duration-150 hover:border-white/35 hover:bg-white/[0.08] hover:text-[#f3f5f8]"
      >
        ?
      </button>
      <span
        role="tooltip"
        className="ev-tip-box rounded-xl border border-white/15 bg-[#161c24] p-3 text-left text-[13px] font-normal leading-relaxed text-[#f3f5f8] shadow-2xl"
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
      horizon: tr(lang, '窄止損波段 · 建議切 15m 圖確認', 'Tight-stop swing · verify on 15m'),
      textCls: 'text-[#38bdf8]',
    };
  }
  if (engineType === 'ETF_DEEMER') {
    return {
      key: 'ETF' as const,
      label: tr(lang, '穩健板塊 ETF', 'Steady Sector ETF'),
      horizon: tr(lang, '建議持有 1 週至 1 個月', 'Horizon: 1W to 1M'),
      textCls: 'text-[#38bdf8]',
    };
  }
  if (engineType === 'VCP_SWING') {
    return {
      key: 'SWING' as const,
      label: tr(lang, '波段突破股', 'Swing Breakout'),
      horizon: tr(lang, '建議持有 3 天至 4 週', 'Horizon: 3D to 4W'),
      textCls: 'text-[#34d399]',
    };
  }
  return {
    key: 'FAST' as const,
    label:
      engineType === 'EP_GAP'
        ? tr(lang, '業績跳空催化', 'Earnings Gap')
        : tr(lang, '短線爆發股', 'Fast Momentum'),
    horizon: tr(lang, '開盤首 2 小時 · 不留過夜', 'First 2h intraday · no overnight'),
    textCls: 'text-[#fbbf24]',
  };
}

function buildPlainThesis(lang: Lang, p: BuyPick): string {
  if (p.engine_type === 'PULLBACK_RECLAIM') {
    return tr(
      lang,
      `強勢領頭股回踩並重新收回 ${p.reclaim_ma || '短期均線'}，止損距離僅 ${Number(p.stop_dist_pct).toFixed(1)}%，較追突破具備更窄風控優勢；進場前可切至 15m 圖確認收回低點。`,
      `Leading stock pulled back and reclaimed ${p.reclaim_ma || 'short MA'} with only ${Number(p.stop_dist_pct).toFixed(1)}% stop distance. Check the 15m chart to fine-tune the swing low stop.`
    );
  }
  if (p.engine_type === 'ETF_DEEMER') {
    return tr(
      lang,
      '該產業板塊資金動能居全市場前列，大盤下跌日表現抗跌，適合穩健型訂戶回踩均線分批佈局。',
      'Sector ranks among top market leaders with strong down-day resilience, suited for steady pullback entries.'
    );
  }
  if (p.engine_type === 'VCP_SWING') {
    return tr(
      lang,
      `股價已完成多段量縮整理、止損空間僅 ${Number(p.stop_dist_pct).toFixed(1)}%，一旦放量站上 $${Number(p.entry_price).toFixed(2)} 即具備小風險換大波段優勢。`,
      `Tightening low-volume consolidation with only ${Number(p.stop_dist_pct).toFixed(1)}% stop risk, offering favorable asymmetric upside above $${Number(p.entry_price).toFixed(2)}.`
    );
  }
  return tr(
    lang,
    `受當日消息與放量推動（${fmtPct(p.ret_1d)}），屬高波動短線題材；建議等開盤回踩均價線進場、達目標 1 先落袋一半。`,
    `Catalyst-driven momentum (${fmtPct(p.ret_1d)}) with elevated intraday volatility. Wait for a VWAP pullback and trim 50% at Target 1.`
  );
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

  const bo = data.buy_opportunities || {};
  const traps: any[] = bo.avoid_traps || [];
  const pullbackBuys = useMemo(() => resolvePullbackBuys(data), [data]);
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
            <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#f3f5f8]">
              {tr(lang, '今日精選機會與交易計畫', "Today's Curated Trade Plans")}
            </h2>
            <p className="mt-0.5 text-[13px] text-[#8b95a7]">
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
          className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto border-b border-white/[0.08]"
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
                      ? 'text-[#f87171]'
                      : 'text-[#f3f5f8]'
                    : 'text-[#8b95a7] hover:text-[#f3f5f8]'
                }`}
              >
                <span>{lbl}</span>
                <span
                  className={`tabular-nums text-[12px] ${
                    active
                      ? isAvoid
                        ? 'font-semibold text-[#f87171]'
                        : 'font-semibold text-[#38bdf8]'
                      : 'text-[#8b95a7]'
                  }`}
                >
                  {cnt}
                </span>
                {active && (
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 bottom-0 h-[2px] ${
                      isAvoid ? 'bg-[#f87171]' : 'bg-[#38bdf8]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Interactive Personal Risk Budget Bar */}
        <div className="ev-panel flex flex-col gap-3 rounded-xl px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-[#38bdf8]" aria-hidden="true" />
            <label htmlFor="risk-budget-slider" className="font-semibold text-[#f3f5f8]">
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
              className="inline-flex items-center rounded-lg border border-white/[0.1] bg-[#0c0f14] p-0.5 tabular-nums"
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
                    className={`rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors duration-150 ${
                      isAct
                        ? 'bg-[#38bdf8]/20 text-[#38bdf8]'
                        : 'text-[#8b95a7] hover:text-[#f3f5f8]'
                    }`}
                  >
                    {pct}%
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

              <div className="min-w-[80px] shrink-0 rounded-lg border border-white/[0.12] bg-[#0c0f14] px-3 py-1 text-right text-[14px] font-bold tabular-nums text-[#38bdf8]">
                <SlidingNumber value={riskBudgetUsd} prefix="$" decimals={0} />
              </div>
            </div>
          </div>
        </div>

        {/* Cards Grid: High-Risk Avoid List OR Curated Trade Plan Cards */}
        {styleFilter === 'AVOID' ? (
          visibleTraps.length === 0 ? (
            <div className="ev-panel rounded-2xl p-8 text-center text-[14px] text-[#8b95a7]">
              {tr(lang, '目前沒有需要特別警示的高風險地雷標的。', 'No high-risk traps flagged in the current scan.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {visibleTraps.map((t, idx) => (
                <BentoGridItem key={`${t.symbol}-${idx}`} tone="alert">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span translate="no" className="text-[20px] font-bold tracking-tight text-[#f3f5f8]">
                          {t.symbol}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#f87171]">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          {loc(lang, t.trap_type)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[13px] text-[#8b95a7]">
                        {tr(lang, '自動風險黑名單 · 避開高機率虧損陷阱', 'Automated risk shield · high-risk trap')}
                      </p>
                    </div>
                    <div className="shrink-0 text-[16px] font-bold tabular-nums text-[#f3f5f8]">
                      ${Number(t.price || 0).toFixed(2)}
                    </div>
                  </div>

                  <p className="mt-3.5 border-y border-white/[0.08] py-3.5 text-[14px] leading-relaxed text-[#d5dce6]">
                    {loc(lang, t.reason)}
                  </p>

                  <div className="mt-auto flex items-center justify-between gap-3 pt-3.5 text-[13px]">
                    <span className="font-semibold text-[#f87171]">
                      {tr(lang, '建議動作：跳過觀察、切勿追高', 'Action: Pass and avoid chasing')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenChart(t.symbol)}
                      className="ev-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px]"
                    >
                      <LineChart className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
                      {tr(lang, '看 K 線', 'Chart')}
                    </button>
                  </div>
                </BentoGridItem>
              ))}
            </div>
          )
        ) : visibleIdeas.length === 0 ? (
          <div className="ev-panel rounded-2xl p-8 text-center text-[14px] text-[#8b95a7]">
            {tr(lang, '此分類目前沒有符合條件的標的，可切換其他風格查看。', 'No qualifying setups in this style right now. Switch filters to inspect other opportunities.')}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {visibleIdeas.map((p: BuyPick, idx: number) => {
              const meta = mapStyleMeta(lang, p.engine_type, p.reclaim_ma);
              const starred = watchlist.includes(p.symbol);
              const target1 = p.target_1_5r != null ? p.target_1_5r : p.target_2r;

              return (
                <BentoGridItem
                  key={`${p.symbol}-${idx}`}
                  featuredBeam={idx === 0}
                  className="justify-between p-5 sm:p-6"
                >
                  <div className="space-y-4">
                    {/* Top Row: Ticker + Star + Style/Score + Price */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3
                            translate="no"
                            className="text-[22px] font-bold leading-none tracking-[-0.02em] text-[#f3f5f8]"
                          >
                            {p.symbol}
                          </h3>
                          <button
                            type="button"
                            onClick={() => onToggleWatchlist(p.symbol)}
                            aria-label={
                              starred
                                ? tr(lang, `從自選移除 ${p.symbol}`, `Remove ${p.symbol} from watchlist`)
                                : tr(lang, `加入自選 ${p.symbol}`, `Add ${p.symbol} to watchlist`)
                            }
                            aria-pressed={starred}
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-[border-color,background-color,color] duration-150 ${
                              starred
                                ? 'border-[#fbbf24]/50 bg-[#fbbf24]/15 text-[#fbbf24]'
                                : 'border-white/[0.1] bg-[#0c0f14] text-[#8b95a7] hover:border-white/25 hover:text-[#fbbf24]'
                            }`}
                          >
                            <Star className={`h-3.5 w-3.5 ${starred ? 'fill-[#fbbf24]' : ''}`} aria-hidden="true" />
                          </button>
                          <span className="inline-flex items-baseline gap-1.5 text-[13px]">
                            <span className={`font-semibold ${meta.textCls}`}>{meta.label}</span>
                            <span className="font-semibold tabular-nums text-[#b8c1cf]">
                              {p.confidence} {tr(lang, '分', 'pts')}
                            </span>
                          </span>
                        </div>
                        <p className="mt-1.5 truncate text-[13px] text-[#8b95a7]">
                          {loc(lang, p.name)} · {meta.horizon}
                        </p>
                      </div>

                      <div className="shrink-0 text-right tabular-nums">
                        <div className="text-[22px] font-bold leading-none tracking-[-0.02em] text-[#f3f5f8]">
                          <SlidingNumber value={Number(p.price)} prefix="$" decimals={2} />
                        </div>
                        <div
                          className={`mt-1 text-[13px] font-semibold ${
                            Number(p.ret_1d) >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                          }`}
                        >
                          {fmtPct(p.ret_1d)}
                        </div>
                      </div>
                    </div>

                    {/* Inline Futu Orderflow & Spread Telemetry (Plain High-Contrast Typography) */}
                    {(p.futu_main_flow_usd != null || p.futu_spread_pct != null) && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] tabular-nums">
                        {p.futu_main_flow_usd != null && Math.abs(p.futu_main_flow_usd) >= 10000 && (
                          <span
                            className={`inline-flex items-center font-medium ${
                              p.futu_main_flow_usd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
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
                              p.futu_spread_pct >= 1.5 ? 'text-[#fbbf24]' : 'text-[#b8c1cf]'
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
                      riskBudgetUsd={riskBudgetUsd}
                      accountEquityUsd={accountEquityUsd}
                      maxPosPct={25}
                    />

                    {/* Thesis + Collapsible Quant Rationale */}
                    <p className="text-[14px] leading-relaxed text-[#d5dce6]">
                      {buildPlainThesis(lang, p)}
                    </p>
                    <details className="text-[13px]">
                      <summary className="cursor-pointer font-medium text-[#8b95a7] transition-colors duration-150 hover:text-[#f3f5f8]">
                        {tr(lang, '查看量化依據與掛單提示', 'Inspect quantitative rationale & order guide')}
                      </summary>
                      <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-[14px] leading-relaxed text-[#b8c1cf]">
                        {(p.reasons || []).map((r: string, ri: number) => (
                          <li key={ri}>{loc(lang, r)}</li>
                        ))}
                      </ul>
                    </details>
                  </div>

                  {/* Card Footer */}
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
                    <span className="text-[13px] tabular-nums text-[#8b95a7]">
                      {loc(lang, p.sector_tag || '')}
                      {p.avg_dollar_vol_m != null && p.avg_dollar_vol_m > 0
                        ? ` · $${Math.round(p.avg_dollar_vol_m)}M/d`
                        : ''}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      {p.engine_type === 'PULLBACK_RECLAIM' && (
                        <button
                          type="button"
                          onClick={() => onOpenChart(p.symbol, '15')}
                          aria-label={tr(lang, `開啟 ${p.symbol} 15 分鐘 K 線`, `Open 15m chart for ${p.symbol}`)}
                          className="ev-btn-ghost rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-[13px] font-semibold tabular-nums text-[#38bdf8]"
                        >
                          15m
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenChart(p.symbol, 'D')}
                        className="ev-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px]"
                      >
                        <LineChart className="h-3.5 w-3.5 text-[#38bdf8]" aria-hidden="true" />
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
              );
            })}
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
