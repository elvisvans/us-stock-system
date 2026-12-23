import React, { useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Flame, ShieldAlert, TrendingUp, Clock } from 'lucide-react';
import { BentoGrid, BentoGridItem } from './BentoGrid';
import { SlidingNumber } from './SlidingNumber';
import { loc, tr } from '../../lib/i18n';
import { fmtPct } from '../../lib/risk';
import type { Lang, MainTabId, TerminalData } from '../../types/trading';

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

/**
 * Apple Watch–style radial Liquid Glass health ring gauge (0–100).
 */
function HealthRingGauge({
  score,
  tone,
  lang,
}: {
  score: number | null;
  tone: 'mint' | 'caution' | 'alert';
  lang: Lang;
}) {
  const reduced = useReducedMotion();
  const safeScore = score != null && Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
  const size = 142;
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - safeScore / 100);

  const gradId = `health-ring-${tone}`;
  const stops =
    tone === 'mint'
      ? ['#30d158', '#64d2ff']
      : tone === 'caution'
        ? ['#ffd60a', '#ff9f0a']
        : ['#ff453a', '#ff9f0a'];

  const glowColor =
    tone === 'mint'
      ? 'rgba(48,209,88,0.42)'
      : tone === 'caution'
        ? 'rgba(255,214,10,0.38)'
        : 'rgba(255,69,58,0.42)';

  const textColor =
    tone === 'mint'
      ? 'text-[#30d158]'
      : tone === 'caution'
        ? 'text-[#ffd60a]'
        : 'text-[#ff453a]';

  // 24 subtle chronometer ticks around the inner bezel
  const ticks = useMemo(() => Array.from({ length: 24 }, (_, i) => i * 15), []);

  return (
    <div className="relative flex h-[142px] w-[142px] shrink-0 items-center justify-center rounded-full bg-black/35 shadow-[inset_0_1px_1px_rgba(255,255,255,0.14),0_12px_32px_rgba(0,0,0,0.5)] backdrop-blur-xl">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={stops[0]} />
            <stop offset="100%" stopColor={stops[1]} />
          </linearGradient>
        </defs>

        {/* Subtle inner chronometer ticks */}
        {ticks.map((deg) => (
          <line
            key={deg}
            x1={size / 2}
            y1={18}
            x2={size / 2}
            y2={deg % 90 === 0 ? 23 : 21}
            stroke="rgba(255,255,255,0.16)"
            strokeWidth={deg % 90 === 0 ? 1.5 : 1}
            transform={`rotate(${deg} ${size / 2} ${size / 2})`}
          />
        ))}

        {/* Track */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={stroke}
        />

        {/* Animated Liquid Arc */}
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={reduced ? { strokeDashoffset: dashOffset } : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: dashOffset }}
          transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 75, damping: 18 }}
          style={{ filter: `drop-shadow(0 0 8px ${glowColor})` }}
        />
      </svg>

      {/* Center Readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[10px] font-medium tracking-wide text-[#a1a1a6]">
          {tr(lang, '市場健康分', 'HEALTH')}
        </span>
        <span className={`mt-0.5 font-mono text-[28px] font-bold leading-none tabular-nums ${textColor}`}>
          <SlidingNumber value={score} decimals={1} />
        </span>
        <span className="mt-1 font-mono text-[10px] text-[#6e6e73]">/ 100</span>
      </div>
    </div>
  );
}

export function MarketWeatherHero({
  lang,
  data,
  trapsCount,
  onOpenChart,
  onSwitchTab,
  onCopyBrief,
}: {
  lang: Lang;
  data: TerminalData;
  trapsCount: number;
  onOpenChart: (sym: string) => void;
  onSwitchTab: (tab: MainTabId) => void;
  onCopyBrief: () => void;
}) {
  const reg = data.etf_scan?.regime;
  const ranks: any[] = data.etf_scan?.rankings || [];
  const bySym = useMemo(() => Object.fromEntries(ranks.map((r) => [r.symbol, r])), [ranks]);
  const mac = data.macro_desk || {};
  const dfSpy = mac.distribution_ftd?.SPY || {};
  const cal = mac.calendar || {};
  const nextEv = cal.next_high_event;
  const vixVal = mac.raw?.vix != null ? Number(mac.raw.vix) : null;

  const topSecSyms: string[] = useMemo(() => {
    const raw: string[] = (data.etf_scan?.top_sectors || [])
      .slice(0, 3)
      .map((s: any) => (typeof s === 'string' ? s : s?.symbol))
      .filter(Boolean);
    if (raw.length) return raw;
    return ranks
      .filter((r) => !r.tactical && r.symbol !== 'SPY' && r.symbol !== 'QQQ')
      .slice(0, 3)
      .map((r) => r.symbol);
  }, [data.etf_scan, ranks]);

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
      ? tr(lang, '多頭趨勢與資金廣度健康，把握領頭板塊與緊緻突破', 'Trend & breadth healthy — press leading sectors and tight breakouts')
      : reg.light === 'YELLOW'
        ? tr(lang, '大盤輪動分化，只挑選止損緊緻的領頭標的並分批鎖利', 'Mixed rotation — stick to tight-stop leaders and scale out at Target 1')
        : tr(lang, '大盤短線賣壓偏重，暫緩追買個股突破，以抗跌板塊或現金為主', 'Heavy selling pressure — pause breakout chasing; favor defensive leaders or cash');

  const ddCount = dfSpy.distribution_count != null ? Number(dfSpy.distribution_count) : null;
  const br50 = reg?.breadth?.etfs_above_50sma_pct != null ? Number(reg.breadth.etfs_above_50sma_pct) : null;
  const br200 = reg?.breadth?.etfs_above_200sma_pct != null ? Number(reg.breadth.etfs_above_200sma_pct) : null;
  const expLevel = reg?.recommended_exposure_level != null ? Number(reg.recommended_exposure_level) : 0;

  const exposureSteps = [
    { lv: 0, label: tr(lang, 'L0 防守', 'L0 Defense'), cap: '≤ 15%' },
    { lv: 1, label: tr(lang, 'L1 試探', 'L1 Pilot'), cap: '≤ 35%' },
    { lv: 2, label: tr(lang, 'L2 標準', 'L2 Standard'), cap: '≤ 75%' },
    { lv: 3, label: tr(lang, 'L3 進攻', 'L3 Offense'), cap: '100%' },
  ];

  const isImminent = nextEv && Number(nextEv.hours_away) <= 24;

  return (
    <section id="market-weather-hero">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-white">
            {tr(lang, '今日市場天氣', "Today's Market Weather")}
          </h2>
          <p className="text-xs text-[#8e8e93]">
            {tr(lang, '3 秒判斷今天大盤適合進攻還是保守，並對齊建議倉位水位', 'Gauge market health, exposure cap, and macro event risk in 3 seconds')}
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
        {/* LEFT 7 COLS: APPLE WATCH RING GAUGE + EXPOSURE THROTTLE + KEY TELEMETRY */}
        <BentoGridItem tone={weatherTone} className="lg:col-span-7 justify-between p-5 sm:p-6">
          {/* Ambient radial tint behind gauge */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -top-12 h-56 w-56 rounded-full blur-3xl opacity-25"
            style={{
              background:
                weatherTone === 'mint'
                  ? 'radial-gradient(circle, #30d158, transparent 70%)'
                  : weatherTone === 'caution'
                    ? 'radial-gradient(circle, #ffd60a, transparent 70%)'
                    : 'radial-gradient(circle, #ff453a, transparent 70%)',
            }}
          />

          {/* Top Split: Verdict Copy (Left) + Radial Health Gauge (Right) */}
          <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold shadow-sm ${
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
                <span className="rounded-full border border-white/12 bg-black/35 px-2.5 py-1 font-mono text-[10px] font-semibold text-[#d1d1d6]">
                  {tr(lang, `倉位檔位 L${expLevel}`, `EXPOSURE L${expLevel}`)}
                </span>
              </div>

              <h3 className="text-xl font-bold leading-snug tracking-tight text-white sm:text-[22px]">
                {weatherHeadline}
              </h3>

              <p className="text-xs leading-relaxed text-[#a1a1a6]">
                {reg
                  ? tr(
                      lang,
                      `近 25 個交易日標普 500 出現 ${ddCount ?? '--'} 次機構放量賣壓，全市場僅 ${br50 ?? '--'}% 板塊站上季線。遵循風險優先原則，逆風期保護本金比硬做單更重要。`,
                      `SPY logged ${ddCount ?? '--'} institutional distribution days over 25 sessions, with ${br50 ?? '--'}% of sector ETFs above their 50-day moving average.`
                    )
                  : ''}
              </p>
            </div>

            <div className="self-center sm:self-auto">
              <HealthRingGauge
                score={reg ? Number(reg.score) : null}
                tone={weatherTone}
                lang={lang}
              />
            </div>
          </div>

          {/* Middle Instrument Bar: 4-Level Progressive Exposure Throttle */}
          <div className="relative mt-5 rounded-2xl border border-white/10 bg-black/32 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#e5e5ea]">
                {tr(lang, '建議總倉位檔位（Progressive Exposure）', 'Recommended Exposure Throttle')}
              </span>
              <span className="font-mono text-[#a1a1a6]">
                {tr(lang, `當前上限 ${exposureSteps[expLevel]?.cap ?? '≤ 15%'}`, `Cap ${exposureSteps[expLevel]?.cap ?? '≤ 15%'}`)}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {exposureSteps.map((s) => {
                const isCur = s.lv === expLevel;
                const activeCls =
                  s.lv === 0
                    ? 'border-[#ff453a]/70 bg-[#ff453a]/22 text-white shadow-[0_0_16px_rgba(255,69,58,0.22)]'
                    : s.lv === 1
                      ? 'border-[#ffd60a]/70 bg-[#ffd60a]/20 text-white'
                      : 'border-[#30d158]/70 bg-[#30d158]/22 text-white shadow-[0_0_16px_rgba(48,209,88,0.22)]';
                return (
                  <div
                    key={s.lv}
                    className={`rounded-xl border px-2 py-1.5 text-center transition ${
                      isCur
                        ? activeCls
                        : 'border-white/8 bg-white/[0.025] text-[#6e6e73]'
                    }`}
                  >
                    <div className="text-[11px] font-bold">{s.label}</div>
                    <div className="font-mono text-[10px] opacity-85">{s.cap}</div>
                  </div>
                );
              })}
            </div>

            {/* 3 Micro Breadth & Volatility Readout Chips */}
            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/8 pt-2.5 font-mono text-[11px] tabular-nums">
              <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                <span className="font-sans text-[#8e8e93]">{tr(lang, '>50日線', '>50SMA')}</span>
                <strong className={Number(br50 || 0) >= 50 ? 'text-[#30d158]' : 'text-[#ff453a]'}>
                  {br50 != null ? `${br50}%` : '--'}
                </strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                <span className="font-sans text-[#8e8e93]">{tr(lang, '>200日線', '>200SMA')}</span>
                <strong className={Number(br200 || 0) >= 50 ? 'text-[#30d158]' : 'text-[#ffd60a]'}>
                  {br200 != null ? `${br200}%` : '--'}
                </strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                <span className="font-sans text-[#8e8e93]">VIX</span>
                <strong
                  className={
                    vixVal == null
                      ? 'text-[#a1a1a6]'
                      : vixVal >= 22
                        ? 'text-[#ff453a]'
                        : vixVal >= 17
                          ? 'text-[#ffd60a]'
                          : 'text-[#30d158]'
                  }
                >
                  {vixVal != null ? vixVal.toFixed(1) : '--'}
                </strong>
              </div>
            </div>
          </div>

          {/* Compact Action Footer */}
          <div className="relative mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#8e8e93]">
              {tr(lang, '公開歷史勝率自動回填 · 通用風險算倉器', 'Auto-backfilled public track record & risk sizer')}
            </span>
            <button
              type="button"
              onClick={() => onSwitchTab('track')}
              className="inline-flex items-center gap-1 font-semibold text-[#64d2ff] transition hover:text-white"
            >
              <span>{tr(lang, '查看戰績與算倉', 'Track Record & Sizer')}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </BentoGridItem>

        {/* RIGHT 5 COLS: 3 RICH VISUAL APPLE GLASS INSTRUMENT CARDS */}
        <div className="flex flex-col gap-3.5 lg:col-span-5">
          {/* Card 1: Institutional Distribution LED Meter */}
          <BentoGridItem
            tone={Number(ddCount || 0) >= 5 ? 'alert' : 'mint'}
            className="flex-1 justify-between p-4"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center font-semibold text-[#e5e5ea]">
                <ShieldAlert className="mr-1.5 h-3.5 w-3.5 text-[#ff453a]" />
                {tr(lang, '機構出貨警訊', 'Institutional Selling')}
                <HelpTip
                  text={tr(
                    lang,
                    '計算近 25 個交易日標普 500 放量下跌的次數（派發日）。4 天內屬健康，5 天以上代表機構資金明顯撤退。',
                    'Counts heavy-volume down sessions in SPY over 25 days (Distribution Days). 4 or fewer is healthy; 5+ signals institutional selling.'
                  )}
                />
              </span>
              <span className="rounded-full border border-[#64d2ff]/35 bg-[#0a84ff]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#64d2ff]">
                {dfSpy.ftd_state === 'FTD_CONFIRMED'
                  ? tr(lang, '✓ 已有反彈確認', '✓ FTD Confirmed')
                  : tr(lang, '觀察築底中', 'Base Building')}
              </span>
            </div>

            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <strong
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    Number(ddCount || 0) >= 5 ? 'text-[#ff453a]' : 'text-[#30d158]'
                  }`}
                >
                  {ddCount != null ? ddCount : '--'}
                </strong>
                <span className="text-xs font-medium text-[#a1a1a6]">
                  {ddCount != null
                    ? tr(
                        lang,
                        `/ 25 日（${ddCount >= 5 ? '賣壓偏高' : '安全區間'}）`,
                        `/ 25d (${ddCount >= 5 ? 'Elevated' : 'Healthy'})`
                      )
                    : ''}
                </span>
              </div>
              <span className="font-mono text-[10px] text-[#8e8e93]">
                {tr(lang, '安全 ≤ 4 天', 'Safe ≤ 4d')}
              </span>
            </div>

            {/* 8-Slot LED Pressure Gauge */}
            <div className="mt-2.5 grid grid-cols-8 gap-1.5">
              {Array.from({ length: 8 }, (_, idx) => {
                const filled = ddCount != null && idx < ddCount;
                const isDangerSlot = idx >= 4;
                return (
                  <div
                    key={idx}
                    className={`h-2 rounded-full transition-all ${
                      filled
                        ? isDangerSlot
                          ? 'bg-[#ff453a] shadow-[0_0_8px_rgba(255,69,58,0.65)]'
                          : 'bg-[#ffd60a]'
                        : 'bg-white/[0.08]'
                    }`}
                  />
                );
              })}
            </div>
          </BentoGridItem>

          {/* Card 2: Leading Sector Money Flow Interactive Chips */}
          <BentoGridItem tone="mint" className="flex-1 justify-between p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center font-semibold text-[#e5e5ea]">
                <TrendingUp className="mr-1.5 h-3.5 w-3.5 text-[#30d158]" />
                {tr(lang, '資金逆勢流入板塊', 'Leading Money Flow')}
                <HelpTip
                  text={tr(
                    lang,
                    '大盤下跌日依然抗跌甚至上漲的領頭產業，點擊任一板塊標籤可直接開啟即時 K 線圖。',
                    'Top sectors outperforming on down days — click any chip to inspect its live chart.'
                  )}
                />
              </span>
              <button
                type="button"
                onClick={() => onSwitchTab('screener')}
                className="font-semibold text-[#30d158] transition hover:text-white"
              >
                {tr(lang, '24 板塊熱力圖 →', 'Heatmap →')}
              </button>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-2">
              {topSecSyms.map((sym) => {
                const info = bySym[sym];
                const r1 = info?.ret_1d != null ? Number(info.ret_1d) : null;
                const r20 = info?.ret_20d != null ? Number(info.ret_20d) : null;
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => onOpenChart(sym)}
                    className="group flex flex-col rounded-xl border border-[#30d158]/25 bg-black/35 px-2.5 py-2 text-left transition hover:border-[#30d158]/70 hover:bg-[#30d158]/10"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <strong className="text-sm text-white group-hover:text-[#64d2ff]">{sym}</strong>
                      {r1 != null && (
                        <span
                          className={`text-[10px] font-bold ${
                            r1 >= 0 ? 'text-[#30d158]' : 'text-[#ff453a]'
                          }`}
                        >
                          {fmtPct(r1)}
                        </span>
                      )}
                    </div>
                    <span className="mt-0.5 truncate text-[10px] text-[#8e8e93]">
                      {r20 != null
                        ? `20D ${r20 >= 0 ? '+' : ''}${r20.toFixed(1)}%`
                        : loc(lang, info?.name || '')}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-2 flex items-center justify-between text-[11px] text-[#8e8e93]">
              <span>{tr(lang, '點擊板塊直接看 K 線', 'Click any sector to open chart')}</span>
              <span className="font-mono text-[#d1d1d6]">
                {tr(lang, `已攔截 ${trapsCount} 檔地雷`, `${trapsCount} traps blocked`)}
              </span>
            </div>
          </BentoGridItem>

          {/* Card 3: Next Major Macro Catalyst Countdown Pod */}
          <BentoGridItem
            tone={isImminent ? 'alert' : 'caution'}
            interactive
            onClick={() => onSwitchTab('pulse')}
            className="flex-1 justify-between p-4"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center font-semibold text-[#e5e5ea]">
                <Flame className={`mr-1.5 h-3.5 w-3.5 ${isImminent ? 'text-[#ff453a]' : 'text-[#ffd60a]'}`} />
                {tr(lang, '下一個重磅宏觀事件', 'Next Major Catalyst')}
                <HelpTip
                  text={tr(
                    lang,
                    '美國通膨 CPI/PCE、非農就業或 FOMC 利率決議公布前後易出現劇烈跳空，建議提早控制隔夜曝險。',
                    'Major US macro prints (CPI, PCE, NFP, FOMC) often trigger sharp overnight volatility.'
                  )}
                />
              </span>
              <span className="font-mono text-[10px] text-[#a1a1a6]">
                {nextEv ? nextEv.datetime_hkt : tr(lang, '近 72h 安全', 'Clear 72h')}
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {nextEv && (
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        isImminent
                          ? 'bg-[#ff453a]/25 text-[#ff453a]'
                          : 'bg-[#ffd60a]/20 text-[#ffd60a]'
                      }`}
                    >
                      {nextEv.code}
                    </span>
                  )}
                  <strong className="truncate text-sm font-bold text-white">
                    {nextEv ? loc(lang, nextEv.title) : tr(lang, '近期無重大事件', 'No Imminent Events')}
                  </strong>
                </div>
                <p className="mt-1 truncate text-[11px] text-[#8e8e93]">
                  {nextEv
                    ? tr(lang, '公布前後易劇烈跳空，請提早鎖緊止損或降倉', 'Expect sharp gap risk around release — tighten stops')
                    : tr(lang, '未來 3 日無高影響美國數據排程', 'No high-impact US macro prints scheduled in 72h')}
                </p>
              </div>

              {nextEv && (
                <div
                  className={`flex shrink-0 items-center gap-1.5 rounded-2xl border px-3 py-2 font-mono text-xs font-bold tabular-nums ${
                    isImminent
                      ? 'border-[#ff453a]/55 bg-[#ff453a]/18 text-[#ff453a]'
                      : 'border-[#ffd60a]/45 bg-[#ffd60a]/14 text-[#ffd60a]'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>
                    {nextEv.hours_away < 48
                      ? tr(lang, `${Math.round(nextEv.hours_away)}h 後`, `in ${Math.round(nextEv.hours_away)}h`)
                      : tr(lang, `${Number(nextEv.days_away).toFixed(1)}d 後`, `in ${Number(nextEv.days_away).toFixed(1)}d`)}
                  </span>
                </div>
              )}
            </div>
          </BentoGridItem>
        </div>
      </BentoGrid>
    </section>
  );
}
