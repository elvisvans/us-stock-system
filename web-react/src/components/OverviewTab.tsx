import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { LineChart, ShieldAlert, Sparkles, Star } from 'lucide-react';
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

function HelpTip({ text }: { text: string }) {
  return (
    <span className="apple-tip ml-1">
      <button
        type="button"
        aria-label="Info"
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-white/18 bg-white/5 text-[10px] font-semibold text-[#a1a1a6] transition hover:border-white/40 hover:text-white"
      >
        ?
      </button>
      <span className="apple-tip-box rounded-xl border border-white/15 bg-[#12131a]/96 p-2.5 text-left text-xs font-normal leading-relaxed text-[#f5f5f7] shadow-2xl backdrop-blur-xl">
        {text}
      </span>
    </span>
  );
}

function mapStyleMeta(lang: Lang, engineType: string, reclaimMa?: string) {
  if (engineType === 'PULLBACK_RECLAIM') {
    return {
      key: 'PULLBACK' as const,
      badge: reclaimMa
        ? tr(lang, `回調收回 ${reclaimMa}`, `Pullback ${reclaimMa}`)
        : tr(lang, '強勢回調低吸', 'Pullback Reclaim'),
      horizon: tr(lang, '窄止損波段 · 建議切 15m 圖確認', 'Tight-Stop Swing · Verify on 15m'),
      badgeCls: 'border-[#64d2ff]/45 bg-[#5e5ce6]/20 text-[#64d2ff]',
    };
  }
  if (engineType === 'ETF_DEEMER') {
    return {
      key: 'ETF' as const,
      badge: tr(lang, '穩健板塊 ETF', 'Steady Sector ETF'),
      horizon: tr(lang, '建議持有 1 週 – 1 個月', 'Horizon: 1W – 1M'),
      badgeCls: 'border-[#0a84ff]/40 bg-[#0a84ff]/15 text-[#64d2ff]',
    };
  }
  if (engineType === 'VCP_SWING') {
    return {
      key: 'SWING' as const,
      badge: tr(lang, '波段突破股', 'Swing Breakout'),
      horizon: tr(lang, '建議持有 3 天 – 4 週', 'Horizon: 3D – 4W'),
      badgeCls: 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158]',
    };
  }
  return {
    key: 'FAST' as const,
    badge:
      engineType === 'EP_GAP'
        ? tr(lang, '業績跳空催化', 'Earnings Gap')
        : tr(lang, '短線爆發股', 'Fast Momentum'),
    horizon: tr(lang, '僅開盤首 2 小時 · 不留過夜', 'First 2h Intraday · No Overnight'),
    badgeCls: 'border-[#ffd60a]/45 bg-[#ffd60a]/15 text-[#ffd60a]',
  };
}

function buildPlainThesis(lang: Lang, p: BuyPick): string {
  if (p.engine_type === 'PULLBACK_RECLAIM') {
    return tr(
      lang,
      `強勢領頭股回踩並重新收回 ${p.reclaim_ma || '短期均線'}，止損距離僅 ${Number(p.stop_dist_pct).toFixed(1)}%，較追突破具備更窄風控優勢；進場前可切至 15m 圖確認收回低點。`,
      `Leading stock pulled back and reclaimed ${p.reclaim_ma || 'short MA'} with only ${Number(p.stop_dist_pct).toFixed(1)}% stop distance — check the 15m chart to fine-tune the swing low stop.`
    );
  }
  if (p.engine_type === 'ETF_DEEMER') {
    return tr(
      lang,
      '該產業板塊資金動能居全市場前列，大盤下跌日表現抗跌，適合穩健型訂戶回踩均線分批佈局。',
      'Sector ranks among top market leaders with strong down-day resilience — suited for steady pullback entries.'
    );
  }
  if (p.engine_type === 'VCP_SWING') {
    return tr(
      lang,
      `股價已完成多段量縮整理、止損空間僅 ${Number(p.stop_dist_pct).toFixed(1)}%，一旦放量站上 $${Number(p.entry_price).toFixed(2)} 即具備小風險換大波段優勢。`,
      `Tightening low-volume consolidation with only ${Number(p.stop_dist_pct).toFixed(1)}% stop risk — favorable asymmetric swing above $${Number(p.entry_price).toFixed(2)}.`
    );
  }
  return tr(
    lang,
    `受當日消息與放量推動（${fmtPct(p.ret_1d)}），屬高波動短線題材；建議等開盤回踩均價線進場、達目標 1 先落袋一半。`,
    `Catalyst-driven momentum (${fmtPct(p.ret_1d)}) — high volatility intraday setup; wait for pullback to VWAP and trim 50% at Target 1.`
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

  return (
    <div className="space-y-7">
      {/* SECTION 1: APPLE LIQUID GLASS MARKET WEATHER INSTRUMENT CLUSTER */}
      <MarketWeatherHero
        lang={lang}
        data={data}
        trapsCount={traps.length}
        onOpenChart={onOpenChart}
        onSwitchTab={onSwitchTab}
        onCopyBrief={onCopyBrief}
      />

      {/* SECTION 2: MARKET WIDTH + LEADERS HEALTH + 9-SIGNAL BREADTH */}
      <MarketWidthPanel
        lang={lang}
        etfScan={data.etf_scan}
        vcpScan={data.vcp_scan}
        onOpenChart={onOpenChart}
      />

      {/* SECTION 3: PERSONAL RISK BUDGET SLIDER + STYLE FILTERS + VISUAL TRADE PLAN CARDS */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white">
              {tr(lang, '今日精選機會與交易計畫', "Today's Curated Trade Plans")}
            </h2>
            <p className="text-xs text-[#8e8e93]">
              {tr(
                lang,
                '按投資風格一鍵篩選；拖動下方風險滑桿，全頁股數即時同步滾動換算',
                'Filter by trading style; slide your max risk per trade to live-size every card'
              )}
            </p>
          </div>

          {/* 4 Subscriber-Friendly Style Filter Pills (Apple Liquid Glass Segmented) */}
          <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1 backdrop-blur-xl">
            {(
              [
                ['ALL', tr(lang, '全部精選', 'Featured'), counts.ALL],
                ['PULLBACK', tr(lang, '回調低吸', 'Pullbacks'), counts.PULLBACK],
                ['ETF', tr(lang, '穩健板塊', 'Steady ETFs'), counts.ETF],
                ['SWING', tr(lang, '波段突破', 'Breakouts'), counts.SWING],
                ['FAST', tr(lang, '短線爆發', 'Fast Movers'), counts.FAST],
                ['AVOID', tr(lang, '高風險避雷', 'Avoid List'), counts.AVOID],
              ] as const
            ).map(([k, lbl, cnt]) => {
              const active = styleFilter === k;
              return (
                <button
                  key={k}
                  type="button"
                  data-style-filter={k}
                  onClick={() => {
                    setStyleFilter(k);
                    setShowAll(false);
                  }}
                  className={`relative rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active ? 'text-white' : 'text-[#a1a1a6] hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="style-filter-pill"
                      transition={{ type: 'spring', bounce: 0.18, duration: 0.38 }}
                      className={`absolute inset-0 rounded-full border shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] ${
                        k === 'AVOID'
                          ? 'border-[#ff453a]/60 bg-[#ff453a]/25'
                          : 'border-white/22 bg-white/[0.15]'
                      }`}
                    />
                  )}
                  <span className="relative z-10">
                    {lbl} <span className="font-mono text-[10px] opacity-75">({cnt})</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive Personal Risk Budget Glass Bar (Replaces Hardcoded IBKR/FUTU) */}
        <div className="apple-glass-soft flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[#64d2ff]" />
            <span className="font-semibold text-white">
              {tr(lang, '我的單筆風險上限（觸及止損最多願虧）', 'My Max Risk Per Trade')}
            </span>
            <HelpTip
              text={tr(
                lang,
                '不論你用哪一家券商，只要決定「這筆單看錯最多願虧幾美元」，每張卡都會用 (風險上限 ÷ 止損價差) 自動幫你算好精準股數。',
                'Broker-agnostic sizing: set the maximum dollars you are willing to risk if stopped out, and every card auto-sizes shares instantly.'
              )}
            />
          </div>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2.5 min-w-[230px]">
            <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/35 p-0.5 font-mono text-[10px]">
              {[0.3, 0.5, 1.0].map((pct) => {
                const targetUsd = Math.max(50, Math.round((accountEquityUsd * (pct / 100)) / 50) * 50);
                const isAct = Math.abs(riskBudgetUsd - targetUsd) <= 25;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => onChangeRiskBudget(targetUsd)}
                    className={`rounded-full px-2 py-0.5 font-semibold transition ${
                      isAct ? 'bg-[#0a84ff]/30 text-white' : 'text-[#8e8e93] hover:text-white'
                    }`}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>
            <input
              id="risk-budget-slider"
              type="range"
              min={100}
              max={2000}
              step={50}
              value={riskBudgetUsd}
              onChange={(e) => onChangeRiskBudget(Number(e.target.value))}
              className="w-36 cursor-pointer accent-[#0a84ff] sm:w-48"
            />
            <div className="min-w-[92px] rounded-xl border border-white/15 bg-black/45 px-3 py-1 text-center font-mono font-bold text-[#64d2ff]">
              <SlidingNumber value={riskBudgetUsd} prefix="$" decimals={0} />
            </div>
          </div>
        </div>

        {/* Cards Grid: High-Risk Avoid List OR Visual Trade Plan Cards */}
        {styleFilter === 'AVOID' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visibleTraps.map((t, idx) => (
              <BentoGridItem key={`${t.symbol}-${idx}`} tone="alert">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xl font-bold text-white">{t.symbol}</span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#ff453a] px-2.5 py-0.5 text-[11px] font-bold text-white">
                        <ShieldAlert className="h-3 w-3" />
                        {loc(lang, t.trap_type)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#a1a1a6]">
                      {tr(lang, '自動風險黑名單 · 幫訂戶避開高機率虧損陷阱', 'Automated risk shield — helping subscribers avoid high-risk traps')}
                    </p>
                  </div>
                  <div className="font-mono text-sm font-bold text-[#f5f5f7]">
                    ${Number(t.price || 0).toFixed(2)}
                  </div>
                </div>
                <div className="mt-3 rounded-xl border border-[#ff453a]/25 bg-black/35 p-3 text-xs leading-relaxed text-[#f5f5f7]/90">
                  {loc(lang, t.reason)}
                </div>
                <div className="mt-auto flex items-center justify-between pt-3.5 text-xs">
                  <span className="font-semibold text-[#ff453a]">
                    {tr(lang, '建議動作：直接跳過、切勿追高', 'Action: Pass — do not chase')}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenChart(t.symbol)}
                    className="btn-apple-glass rounded-full px-3 py-1 text-xs font-semibold"
                  >
                    {tr(lang, '看走勢', 'Chart')}
                  </button>
                </div>
              </BentoGridItem>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {visibleIdeas.map((p: BuyPick, idx: number) => {
              const meta = mapStyleMeta(lang, p.engine_type, p.reclaim_ma);
              const starred = watchlist.includes(p.symbol);
              const target1 = p.target_1_5r != null ? p.target_1_5r : p.target_2r;

              return (
                <BentoGridItem
                  key={`${p.symbol}-${idx}`}
                  featuredBeam={idx === 0}
                  className="justify-between"
                >
                  <div className="space-y-3.5">
                    {/* Top Row: Symbol + Style Badge + Score + Price */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-2xl font-bold tracking-tight text-white">
                            {p.symbol}
                          </span>
                          <button
                            type="button"
                            onClick={() => onToggleWatchlist(p.symbol)}
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-full border transition ${
                              starred
                                ? 'border-[#ffd60a]/60 bg-[#ffd60a]/20 text-[#ffd60a]'
                                : 'border-white/15 bg-white/5 text-[#8e8e93] hover:text-[#ffd60a]'
                            }`}
                          >
                            <Star className={`h-3 w-3 ${starred ? 'fill-[#ffd60a]' : ''}`} />
                          </button>
                          <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeCls}`}>
                            {meta.badge}
                          </span>
                          <span className="rounded-full border border-white/12 bg-white/6 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#d1d1d6]">
                            {p.confidence} {tr(lang, '分', 'pts')}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#8e8e93]">
                          {loc(lang, p.name)} · {meta.horizon}
                        </p>
                      </div>

                      <div className="text-right font-mono tabular-nums">
                        <div className="text-xl font-bold text-white">
                          <SlidingNumber value={Number(p.price)} prefix="$" decimals={2} />
                        </div>
                        <div
                          className={`text-xs font-bold ${
                            Number(p.ret_1d) >= 0 ? 'text-[#30d158]' : 'text-[#ff453a]'
                          }`}
                        >
                          {fmtPct(p.ret_1d)}
                        </div>
                      </div>
                    </div>

                    {/* Plain-Language Futu Live Signals (Only when real data exists) */}
                    {(p.futu_main_flow_usd != null || p.futu_spread_pct != null) && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {p.futu_main_flow_usd != null && Math.abs(p.futu_main_flow_usd) >= 10000 && (
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                              p.futu_main_flow_usd >= 0
                                ? 'border-[#30d158]/40 bg-[#30d158]/12 text-[#30d158]'
                                : 'border-[#ff453a]/40 bg-[#ff453a]/12 text-[#ff453a]'
                            }`}
                          >
                            {p.futu_main_flow_usd >= 0
                              ? `${tr(lang, '大單吸籌', 'Inst. Inflow')} +${fmtCompactUsd(Math.abs(p.futu_main_flow_usd))}`
                              : `${tr(lang, '大單流出', 'Inst. Outflow')} -${fmtCompactUsd(Math.abs(p.futu_main_flow_usd))}`}
                            <HelpTip
                              text={tr(
                                lang,
                                '來自富途實盤盤口的特大單與大單淨流向，用來輔助確認是否有機構資金同步進出。',
                                'Live institutional super + large order net flow from Futu OpenAPI.'
                              )}
                            />
                          </span>
                        )}
                        {p.futu_spread_pct != null && (
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                              p.futu_spread_pct >= 1.5
                                ? 'border-[#ffd60a]/45 bg-[#ffd60a]/15 text-[#ffd60a]'
                                : 'border-white/12 bg-white/5 text-[#a1a1a6]'
                            }`}
                          >
                            {p.futu_spread_pct >= 1.5
                              ? tr(lang, `價差偏寬 ${Number(p.futu_spread_pct).toFixed(2)}% · 用限價單`, `Wide Spread ${Number(p.futu_spread_pct).toFixed(2)}% · Use Limit`)
                              : tr(lang, `盤口流動性佳 (${Number(p.futu_spread_pct).toFixed(2)}%)`, `Tight Spread (${Number(p.futu_spread_pct).toFixed(2)}%)`)}
                            <HelpTip
                              text={tr(
                                lang,
                                '即時買一與賣一掛單價差百分比；超過 1.5% 時切勿用市價單追買，請改掛限價單保護成本。',
                                'Live bid-ask spread %. Above 1.5%, always use Limit orders to avoid slippage.'
                              )}
                            />
                          </span>
                        )}
                      </div>
                    )}

                    {/* CORE VISUAL TRADE PLAN BAR (with 25% single-position cap) */}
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

                    {/* 1-Sentence Plain Conclusion + Collapsible Quant Drawer */}
                    <p className="text-xs leading-relaxed text-[#e5e5ea]">{buildPlainThesis(lang, p)}</p>
                    <details className="border-t border-white/10 pt-2.5 text-xs">
                      <summary className="cursor-pointer font-semibold text-[#a1a1a6] transition hover:text-white">
                        {tr(lang, '查看背後量化依據與詳細掛單提示', 'Inspect quantitative rationale & order guide')}
                      </summary>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-[#a1a1a6]">
                        {(p.reasons || []).map((r: string, ri: number) => (
                          <li key={ri}>{loc(lang, r)}</li>
                        ))}
                      </ul>
                    </details>
                  </div>

                  {/* Action Footer */}
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                    <span className="font-mono text-[11px] text-[#8e8e93]">
                      {loc(lang, p.sector_tag || '')}
                      {p.avg_dollar_vol_m != null && p.avg_dollar_vol_m > 0
                        ? ` · $${Math.round(p.avg_dollar_vol_m)}M/d`
                        : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      {p.engine_type === 'PULLBACK_RECLAIM' && (
                        <button
                          type="button"
                          onClick={() => onOpenChart(p.symbol, '15')}
                          className="btn-apple-glass rounded-full px-3 py-1.5 font-mono text-[11px] font-semibold text-[#64d2ff]"
                        >
                          15m
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenChart(p.symbol, 'D')}
                        className="btn-apple-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
                      >
                        <LineChart className="h-3.5 w-3.5 text-[#64d2ff]" />
                        {tr(lang, '看 K 線', 'Chart')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSendToCalc(p.symbol, p.engine_type, p.entry_price, p.stop_price)}
                        className="btn-apple-primary rounded-full px-3.5 py-1.5 text-xs font-bold"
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
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="btn-apple-glass rounded-full px-5 py-2 text-xs font-semibold"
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
