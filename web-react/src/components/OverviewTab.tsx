import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { LineChart, Lock, ShieldAlert, Sparkles, Star } from 'lucide-react';
import { BentoGrid, BentoGridItem } from './ui/BentoGrid';
import { SlidingNumber } from './ui/SlidingNumber';
import { VisualTradePlanBar } from './ui/VisualTradePlanBar';
import { loc, tr } from '../lib/i18n';
import { fmtCompactUsd, fmtPct } from '../lib/risk';
import type {
  BuyPick,
  DisplayMode,
  Lang,
  MainTabId,
  TerminalData,
  TierView,
} from '../types/trading';

export interface OverviewTabProps {
  lang: Lang;
  tier: TierView;
  displayMode: DisplayMode;
  riskBudgetUsd: number;
  onChangeRiskBudget: (val: number) => void;
  onUnlockProPreview: () => void;
  data: TerminalData;
  watchlist: string[];
  onToggleWatchlist: (sym: string) => void;
  onOpenChart: (sym: string) => void;
  onSendToCalc: (sym: string, engine: string, entry: number, stop: number) => void;
  onSwitchTab: (tab: MainTabId) => void;
  onCopyBrief: () => void;
}

type StyleFilter = 'ALL' | 'ETF' | 'SWING' | 'FAST' | 'AVOID';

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

function mapStyleMeta(lang: Lang, engineType: string) {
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
  tier,
  displayMode,
  riskBudgetUsd,
  onChangeRiskBudget,
  onUnlockProPreview,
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

  const reg = data.etf_scan?.regime;
  const mac = data.macro_desk || {};
  const dfSpy = mac.distribution_ftd?.SPY || {};
  const cal = mac.calendar || {};
  const bo = data.buy_opportunities || {};

  const topSecs: string[] = (data.etf_scan?.top_sectors || []).slice(0, 3).map((s: any) => s.symbol);
  const traps: any[] = bo.avoid_traps || [];
  const allOpportunities: BuyPick[] = useMemo(() => {
    const merged: BuyPick[] = [];
    const seen = new Set<string>();
    const add = (list: BuyPick[] = []) => {
      for (const item of list) {
        if (item && !seen.has(item.symbol)) {
          seen.add(item.symbol);
          merged.push(item);
        }
      }
    };
    add(bo.top_picks);
    add(bo.etf_buys);
    add(bo.vcp_buys);
    add(bo.smallcap_buys);
    return merged;
  }, [bo]);

  const counts = useMemo(() => {
    const featuredLen = bo.top_picks?.length ? bo.top_picks.length : allOpportunities.length;
    return {
      ALL: featuredLen,
      ETF: allOpportunities.filter((p) => p.engine_type === 'ETF_DEEMER').length,
      SWING: allOpportunities.filter((p) => p.engine_type === 'VCP_SWING').length,
      FAST: allOpportunities.filter((p) => p.engine_type === 'SMALLCAP_INTRA' || p.engine_type === 'EP_GAP').length,
      AVOID: traps.length,
    };
  }, [allOpportunities, bo.top_picks, traps.length]);

  const filteredIdeas = useMemo(() => {
    if (styleFilter === 'ETF') return allOpportunities.filter((p) => p.engine_type === 'ETF_DEEMER');
    if (styleFilter === 'SWING') return allOpportunities.filter((p) => p.engine_type === 'VCP_SWING');
    if (styleFilter === 'FAST') {
      return allOpportunities.filter((p) => p.engine_type === 'SMALLCAP_INTRA' || p.engine_type === 'EP_GAP');
    }
    return bo.top_picks || allOpportunities;
  }, [allOpportunities, bo.top_picks, styleFilter]);

  const visibleIdeas = showAll ? filteredIdeas : filteredIdeas.slice(0, 4);
  const visibleTraps = showAll ? traps : traps.slice(0, 4);

  const weatherTone: 'mint' | 'caution' | 'alert' =
    reg?.light === 'GREEN' ? 'mint' : reg?.light === 'YELLOW' ? 'caution' : 'alert';

  const weatherBadge = !reg
    ? tr(lang, '載入市場天氣', 'Loading Weather')
    : reg.light === 'GREEN'
      ? tr(lang, '市場順風期 · 可積極佈局', 'Tailwind Market · Risk-On')
      : reg.light === 'YELLOW'
        ? tr(lang, '市場震盪期 · 精選半倉', 'Choppy Rotation · Selective')
        : tr(lang, '市場防守期 · 建議現金 ≥ 85%', 'Defensive Market · Cash ≥ 85%');

  const weatherHeadline = !reg
    ? tr(lang, '正在讀取最新大盤廣度與機構資金訊號...', 'Loading market breadth and institutional signals...')
    : reg.light === 'GREEN'
      ? tr(lang, '多頭趨勢與資金廣度健康，優先把握領頭板塊與波段突破機會', 'Trend & breadth healthy — focus on leading sectors and tight breakouts')
      : reg.light === 'YELLOW'
        ? tr(lang, '大盤內部輪動分化，只挑選止損緊緻的領頭標的並分批鎖利', 'Mixed breadth — stick to tight-stop leaders and scale out at Target 1')
        : tr(lang, '大盤短線賣壓偏重，暫緩追買個股突破，僅觀察抗跌板塊或保留現金', 'Heavy selling pressure — pause breakout chasing; favor defensive leaders or cash');

  const ddCount = dfSpy.distribution_count;
  const br50 = reg?.breadth?.etfs_above_50sma_pct;
  const nextEv = cal.next_high_event;

  return (
    <div className="space-y-7">
      {/* SECTION 1: APPLE LIQUID GLASS MARKET WEATHER BENTO */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white">
              {tr(lang, '今日市場天氣', "Today's Market Weather")}
            </h2>
            <p className="text-xs text-[#8e8e93]">
              {tr(lang, '3 秒判斷今天大盤適合進攻還是保守，不用懂複雜技術指標', 'Know in 3 seconds whether to press risk or stay defensive — zero jargon')}
            </p>
          </div>
          <button
            type="button"
            onClick={onCopyBrief}
            className="btn-apple-glass rounded-full px-3.5 py-1.5 text-xs font-semibold"
          >
            {tr(lang, '複製每日晨報摘要', 'Copy Morning Brief')}
          </button>
        </div>

        <BentoGrid>
          {/* Left 7 cols: Hero Weather Verdict */}
          <BentoGridItem tone={weatherTone} className="md:col-span-7 justify-between">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2.5 max-w-xl">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                    weatherTone === 'mint'
                      ? 'bg-[#30d158] text-[#050507]'
                      : weatherTone === 'caution'
                        ? 'bg-[#ffd60a] text-[#050507]'
                        : 'bg-[#ff453a] text-white'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-current opacity-85" />
                  {weatherBadge}
                </span>
                <h3 className="text-xl font-bold leading-snug tracking-tight text-white sm:text-2xl">
                  {weatherHeadline}
                </h3>
                <p className="text-xs leading-relaxed text-[#a1a1a6]">
                  {reg
                    ? tr(
                        lang,
                        `近 25 個交易日標普 500 出現 ${ddCount ?? '--'} 次機構放量賣壓，全市場僅 ${br50 ?? '--'}% 板塊站上季線。遵循風險優先原則，在逆風時保護本金比硬做單更重要。`,
                        `SPY logged ${ddCount ?? '--'} institutional distribution days over 25 sessions, with ${br50 ?? '--'}% of ETFs above their 50-day average. Capital preservation comes first.`
                      )
                    : ''}
                </p>
              </div>

              {/* Health Score Glass Pod with SlidingNumber */}
              <div className="shrink-0 rounded-2xl border border-white/12 bg-black/35 px-4 py-3 text-center backdrop-blur-xl">
                <div className="text-[11px] font-medium text-[#a1a1a6]">
                  {tr(lang, '市場健康分', 'Market Health')}
                </div>
                <div
                  className={`mt-0.5 font-mono text-3xl font-bold ${
                    weatherTone === 'mint'
                      ? 'text-[#30d158]'
                      : weatherTone === 'caution'
                        ? 'text-[#ffd60a]'
                        : 'text-[#ff453a]'
                  }`}
                >
                  <SlidingNumber value={reg ? Number(reg.score) : null} decimals={1} />
                </div>
                <div className="font-mono text-[10px] text-[#8e8e93]">/ 100</div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-xs">
              <span className="text-[#a1a1a6]">
                {tr(lang, '想看完整 9 項大盤廣度與每日勝率驗證？', 'Want full 9-signal breadth & verified track record?')}
              </span>
              <button
                type="button"
                onClick={() => onSwitchTab('track')}
                className="font-semibold text-[#64d2ff] transition hover:text-white"
              >
                {tr(lang, '查看公開戰績與廣度 →', 'View Track Record →')}
              </button>
            </div>
          </BentoGridItem>

          {/* Right 5 cols: 3 Stacked Apple Glass Health Micro-Cards */}
          <div className="flex flex-col gap-3.5 md:col-span-5">
            <BentoGridItem interactive onClick={() => onSwitchTab('track')} className="p-4">
              <div className="flex items-center justify-between text-xs text-[#a1a1a6]">
                <span className="inline-flex items-center">
                  {tr(lang, '機構出貨警訊', 'Institutional Selling')}
                  <HelpTip
                    text={tr(
                      lang,
                      '計算近 25 個交易日大盤放量下跌的次數（原稱派發日）。超過 5 次代表機構資金正在撤退，應提高戒備。',
                      'Counts heavy-volume down sessions over the past 25 trading days (Distribution Days). Five or more warns of institutional selling.'
                    )}
                  />
                </span>
                <span className="font-mono text-[11px] text-[#8e8e93]">{tr(lang, '安全 ≤ 4 天', 'Safe ≤ 4d')}</span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between">
                <strong
                  className={`font-mono text-lg font-bold ${
                    Number(ddCount || 0) >= 5 ? 'text-[#ff453a]' : 'text-[#30d158]'
                  }`}
                >
                  {ddCount != null
                    ? tr(lang, `${ddCount} 天（${ddCount >= 5 ? '賣壓偏高' : '健康'}）`, `${ddCount}d (${ddCount >= 5 ? 'Elevated' : 'Healthy'})`)
                    : '--'}
                </strong>
                <span className="text-xs text-[#64d2ff]">
                  {dfSpy.ftd_state === 'FTD_CONFIRMED' ? tr(lang, '已有反彈確認', 'FTD Confirmed') : tr(lang, '觀察築底', 'Monitoring')}
                </span>
              </div>
            </BentoGridItem>

            <BentoGridItem tone="mint" interactive onClick={() => onSwitchTab('screener')} className="p-4">
              <div className="flex items-center justify-between text-xs text-[#a1a1a6]">
                <span className="inline-flex items-center">
                  {tr(lang, '資金逆勢流入板塊', 'Leading Money Flow')}
                  <HelpTip
                    text={tr(
                      lang,
                      '大盤下跌日依然抗跌甚至上漲的領頭產業，代表大資金正集中停泊在此。點擊可打開 24 大板塊熱力圖。',
                      'Top sectors holding up or rising when the broad market falls — click to inspect the 24-tile heatmap.'
                    )}
                  />
                </span>
                <span className="text-[11px] text-[#30d158]">{tr(lang, '熱力圖 →', 'Heatmap →')}</span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <strong className="font-mono text-lg font-bold text-white">
                  {topSecs.length ? topSecs.join(' · ') : '--'}
                </strong>
                <span className="text-xs text-[#a1a1a6]">
                  {tr(lang, `已過濾 ${traps.length} 檔地雷`, `${traps.length} traps filtered`)}
                </span>
              </div>
            </BentoGridItem>

            <BentoGridItem
              tone={cal.risk_flag === 'IMMINENT' ? 'alert' : 'caution'}
              interactive
              onClick={() => onSwitchTab('pulse')}
              className="p-4"
            >
              <div className="flex items-center justify-between text-xs text-[#a1a1a6]">
                <span className="inline-flex items-center">
                  {tr(lang, '下一個重磅宏觀事件', 'Next Major Catalyst')}
                  <HelpTip
                    text={tr(
                      lang,
                      '聯準會利率、通膨 CPI/PCE 或非農數據公布前後美股易劇烈跳空，提早預警幫你避開雙向掃損。',
                      'High-impact US macro releases (FOMC, CPI, PCE, NFP) often cause sharp overnight gaps.'
                    )}
                  />
                </span>
                <span className="font-mono text-[11px] text-[#ffd60a]">
                  {nextEv ? nextEv.datetime_hkt : tr(lang, '近 72h 安全', 'Clear 72h')}
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <strong className="text-base font-bold text-white">
                  {nextEv ? `${nextEv.code} · ${loc(lang, nextEv.title)}` : tr(lang, '近期無重大事件', 'No Imminent Events')}
                </strong>
                {nextEv && (
                  <span className="shrink-0 font-mono text-xs font-bold text-[#ffd60a]">
                    {nextEv.hours_away < 48
                      ? tr(lang, `${Math.round(nextEv.hours_away)}h 後`, `in ${Math.round(nextEv.hours_away)}h`)
                      : tr(lang, `${Number(nextEv.days_away).toFixed(1)}d 後`, `in ${Number(nextEv.days_away).toFixed(1)}d`)}
                  </span>
                )}
              </div>
            </BentoGridItem>
          </div>
        </BentoGrid>
      </section>

      {/* SECTION 2: PERSONAL RISK BUDGET SLIDER + STYLE FILTERS + VISUAL TRADE PLAN CARDS */}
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
          <div className="flex flex-1 items-center justify-end gap-3 min-w-[230px]">
            <input
              id="risk-budget-slider"
              type="range"
              min={100}
              max={2000}
              step={50}
              value={riskBudgetUsd}
              onChange={(e) => onChangeRiskBudget(Number(e.target.value))}
              className="w-40 cursor-pointer accent-[#0a84ff] sm:w-56"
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
              const meta = mapStyleMeta(lang, p.engine_type);
              const isFreeSample = idx === 0;
              const isLocked = tier === 'free' && !isFreeSample;
              const starred = watchlist.includes(p.symbol);
              const target1 = p.target_1_5r != null ? p.target_1_5r : p.target_2r;

              return (
                <BentoGridItem
                  key={`${p.symbol}-${idx}`}
                  featuredBeam={idx === 0 && !isLocked}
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
                          {isFreeSample ? (
                            <span className="rounded-full bg-[#30d158]/20 px-2 py-0.5 text-[10px] font-bold text-[#30d158]">
                              {tr(lang, '免費公開', 'FREE PICK')}
                            </span>
                          ) : (
                            <span className="rounded-full border border-[#ffd60a]/40 bg-[#ffd60a]/10 px-2 py-0.5 font-mono text-[10px] font-bold text-[#ffd60a]">
                              PRO
                            </span>
                          )}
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

                    {/* CORE VISUAL TRADE PLAN BAR (With iOS Frosted Paywall Overlay in Free Mode) */}
                    <div className="relative">
                      <div className={isLocked ? 'ios-paywall-blur' : ''}>
                        <VisualTradePlanBar
                          lang={lang}
                          mode={displayMode}
                          price={p.price}
                          entry={p.entry_price}
                          stop={p.stop_price}
                          target1={target1}
                          target2={p.target_3r}
                          isSmallCapTrim={p.target_1_5r != null}
                          riskBudgetUsd={riskBudgetUsd}
                        />
                      </div>

                      {isLocked && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center rounded-[18px] border border-white/15 bg-[#090a0f]/60 p-4 text-center backdrop-blur-md">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ffd60a]/45 bg-black/60 px-3 py-1 text-xs font-bold text-[#ffd60a]">
                            <Lock className="h-3 w-3" />
                            {tr(lang, 'PRO 訂戶解鎖完整點位', 'PRO SUBSCRIBERS ONLY')}
                          </span>
                          <p className="mt-2 max-w-xs text-xs text-[#e5e5ea]">
                            {tr(
                              lang,
                              `升級解鎖 ${p.symbol} 建議進場價、止損線、分批目標與即時風險算股`,
                              `Unlock ${p.symbol} entry trigger, hard stop, profit targets & instant sizing`
                            )}
                          </p>
                          <button
                            type="button"
                            onClick={onUnlockProPreview}
                            className="btn-apple-primary mt-3 rounded-full px-4 py-1.5 text-xs font-bold"
                          >
                            {tr(lang, '切換 Pro 預覽解鎖 →', 'Preview Pro Unlock →')}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* 1-Sentence Plain Conclusion + Collapsible Quant Drawer */}
                    <p className="text-xs leading-relaxed text-[#e5e5ea]">{buildPlainThesis(lang, p)}</p>
                    {!isLocked && (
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
                    )}
                  </div>

                  {/* Action Footer */}
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                    <span className="font-mono text-[11px] text-[#8e8e93]">
                      {loc(lang, p.sector_tag || '')}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenChart(p.symbol)}
                        className="btn-apple-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
                      >
                        <LineChart className="h-3.5 w-3.5 text-[#64d2ff]" />
                        {tr(lang, '看 K 線', 'Chart')}
                      </button>
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() => onSendToCalc(p.symbol, p.engine_type, p.entry_price, p.stop_price)}
                          className="btn-apple-primary rounded-full px-3.5 py-1.5 text-xs font-bold"
                        >
                          {tr(lang, '細算倉位 →', 'Full Sizer →')}
                        </button>
                      )}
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
