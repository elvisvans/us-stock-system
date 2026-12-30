import React, { useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Clock, ShieldAlert, TrendingUp, CalendarClock } from 'lucide-react';
import { BentoGrid, BentoGridItem } from './BentoGrid';
import { CopyConfirmButton } from './CopyConfirmButton';
import { SlidingNumber } from './SlidingNumber';
import { loc, tr } from '../../lib/i18n';
import type { Lang, MainTabId, TerminalData } from '../../types/trading';

function HelpTip({ text, label }: { text: string; label: string }) {
  return (
    <span className="ev-tip ml-1.5">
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
  const size = 156;
  const stroke = 11;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - safeScore / 100);

  const gradId = `ev-health-ring-${tone}`;
  const stops =
    tone === 'mint'
      ? ['#178445', '#1f7a45']
      : tone === 'caution'
        ? ['#a16207', '#b45309']
        : ['#c2413a', '#b42318'];

  const textColor =
    tone === 'mint'
      ? 'text-[#178445]'
      : tone === 'caution'
        ? 'text-[#a16207]'
        : 'text-[#c2413a]';

  const ticks = useMemo(() => Array.from({ length: 60 }, (_, i) => i * 6), []);
  const ariaLabel =
    score != null
      ? tr(lang, `市場健康分 ${score.toFixed(1)} 滿分 100`, `Market health score ${score.toFixed(1)} out of 100`)
      : tr(lang, '市場健康分載入中', 'Loading market health score');

  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className="ev-glass-lens relative flex h-[168px] w-[168px] shrink-0 items-center justify-center rounded-full"
    >
      <span className="ev-glass-lens-shine" aria-hidden="true" />
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={stops[0]} />
            <stop offset="100%" stopColor={stops[1]} />
          </linearGradient>
        </defs>

        {ticks.map((deg) => (
          <line
            key={deg}
            x1={size / 2}
            y1={17}
            x2={size / 2}
            y2={deg % 30 === 0 ? 23 : 20}
            stroke="rgba(31,122,69,0.28)"
            strokeWidth={deg % 30 === 0 ? 1.6 : 1}
            transform={`rotate(${deg} ${size / 2} ${size / 2})`}
          />
        ))}

        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(36,56,46,0.10)"
          strokeWidth={stroke}
        />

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
        />
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[13px] font-medium text-[#3d4c45]">
          {tr(lang, '市場健康', 'Health')}
        </span>
        <span className={`mt-0.5 text-[30px] font-bold leading-none tracking-tight tabular-nums ${textColor}`}>
          <SlidingNumber value={score} decimals={1} />
        </span>
        <span className="mt-1 text-[13px] tabular-nums text-[#5c6a63]">/ 100</span>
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

  const weatherStatusText = !reg
    ? tr(lang, '載入市場狀態…', 'Loading market regime…')
    : reg.light === 'GREEN'
      ? tr(lang, '順風多頭 · 積極佈局', 'Risk-On Tailwind')
      : reg.light === 'YELLOW'
        ? tr(lang, '震盪輪動 · 精選半倉', 'Selective Rotation')
        : tr(lang, '逆風防守 · 現金優先', 'Defensive · Cash First');

  const weatherDotCls =
    weatherTone === 'mint'
      ? 'bg-[#178445]'
      : weatherTone === 'caution'
        ? 'bg-[#a16207]'
        : 'bg-[#c2413a]';

  const weatherTextCls =
    weatherTone === 'mint'
      ? 'text-[#178445]'
      : weatherTone === 'caution'
        ? 'text-[#a16207]'
        : 'text-[#c2413a]';

  const weatherHeadline = !reg
    ? tr(lang, '正在讀取最新大盤廣度與機構資金訊號…', 'Loading market breadth and institutional signals…')
    : reg.light === 'GREEN'
      ? tr(lang, '多頭趨勢與資金廣度健康，把握領頭板塊與緊緻突破', 'Trend & breadth healthy: press leading sectors and tight breakouts')
      : reg.light === 'YELLOW'
        ? tr(lang, '大盤輪動分化，只挑選止損緊緻的領頭標的並分批鎖利', 'Mixed rotation: stick to tight-stop leaders and scale out at Target 1')
        : tr(lang, '大盤短線賣壓偏重，暫緩追買個股突破，以抗跌板塊或現金為主', 'Heavy selling pressure: pause breakouts and favor defensive leaders or cash');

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
    <section id="market-weather-hero" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#1c2822]">
            {tr(lang, '今日市場天氣', "Today's Market Weather")}
          </h2>
          <p className="mt-0.5 text-[13px] text-[#5c6a63]">
            {tr(
              lang,
              '快速判斷大盤攻守節奏，並對齊建議倉位水位與宏觀風險',
              'Assess market regime, exposure cap, and macro event risk at a glance'
            )}
          </p>
        </div>
        <CopyConfirmButton
          onCopy={onCopyBrief}
          idleLabel={tr(lang, '複製每日晨報摘要', 'Copy Morning Brief')}
          copiedLabel={tr(lang, '已複製', 'Copied')}
        />
      </div>

      <BentoGrid>
        {/* LEFT 7 COLS: MARKET REGIME COMMAND DECK */}
        <BentoGridItem tone={weatherTone} className="justify-between p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                <span className={`inline-flex items-center gap-2 font-semibold ${weatherTextCls}`}>
                  <span className={`h-2 w-2 rounded-full ${weatherDotCls}`} aria-hidden="true" />
                  {weatherStatusText}
                </span>
                <span className="text-[rgba(36,56,46,0.28)]" aria-hidden="true">|</span>
                <span className="tabular-nums font-medium text-[#3d4c45]">
                  {tr(lang, `倉位檔位 L${expLevel}`, `Exposure L${expLevel}`)}
                </span>
              </div>

              <h3 className="text-[20px] font-semibold leading-snug tracking-[-0.02em] text-[#1c2822]">
                {weatherHeadline}
              </h3>

              {reg && (
                <p className="max-w-[60ch] text-[14px] leading-relaxed text-[#3d4c45]">
                  {tr(
                    lang,
                    `近 25 個交易日標普 500 出現 ${ddCount ?? '--'} 次機構放量賣壓，全市場 ${br50 ?? '--'}% 板塊站上 50 日均線。遵循風險優先原則，逆風期保護本金比硬做單更重要。`,
                    `SPY logged ${ddCount ?? '--'} institutional distribution days over 25 sessions, with ${br50 ?? '--'}% of sector ETFs above their 50-day moving average.`
                  )}
                </p>
              )}
            </div>

            <div className="self-center sm:self-auto">
              <HealthRingGauge
                score={reg ? Number(reg.score) : null}
                tone={weatherTone}
                lang={lang}
              />
            </div>
          </div>

          {/* 4-Level Progressive Exposure Throttle */}
          <div className="mt-6 border-t border-[rgba(36,56,46,0.10)] pt-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="font-medium text-[#1c2822]">
                {tr(lang, '建議總倉位檔位', 'Recommended Exposure Throttle')}
              </span>
              <span className="tabular-nums font-semibold text-[#3d4c45]">
                {tr(
                  lang,
                  `當前上限 ${exposureSteps[expLevel]?.cap ?? '≤ 15%'}`,
                  `Current cap ${exposureSteps[expLevel]?.cap ?? '≤ 15%'}`
                )}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {exposureSteps.map((s) => {
                const isCur = s.lv === expLevel;
                const activeCls =
                  s.lv === 0
                    ? 'border-[#c2413a]/60 bg-[#c2413a]/[0.12] text-[#1c2822]'
                    : s.lv === 1
                      ? 'border-[#a16207]/60 bg-[#a16207]/[0.12] text-[#1c2822]'
                      : 'border-[#178445]/60 bg-[#178445]/[0.12] text-[#1c2822]';
                const activeCapCls =
                  s.lv === 0
                    ? 'text-[#c2413a]'
                    : s.lv === 1
                      ? 'text-[#a16207]'
                      : 'text-[#178445]';
                return (
                  <div
                    key={s.lv}
                    aria-current={isCur ? 'step' : undefined}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors duration-150 ${
                      isCur
                        ? activeCls
                        : 'border-[rgba(36,56,46,0.10)] bg-[#f6f1e7] text-[#5c6a63]'
                    }`}
                  >
                    <div className="text-[13px] font-semibold">{s.label}</div>
                    <div className={`mt-0.5 text-[13px] tabular-nums font-medium ${isCur ? activeCapCls : 'text-[#5c6a63]'}`}>
                      {s.cap}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Key Breadth & Volatility Readout Row */}
            <div className="mt-4 grid grid-cols-3 divide-x divide-[rgba(36,56,46,0.10)] border-t border-[rgba(36,56,46,0.10)] pt-3.5 tabular-nums">
              <div className="pr-3">
                <div className="whitespace-nowrap text-[13px] text-[#5c6a63]">
                  {tr(lang, '>50 日線', '>50 SMA')}
                </div>
                <div
                  className={`mt-0.5 text-[15px] font-semibold ${
                    Number(br50 || 0) >= 50 ? 'text-[#178445]' : 'text-[#c2413a]'
                  }`}
                >
                  {br50 != null ? <SlidingNumber value={br50} suffix="%" decimals={1} /> : '--'}
                </div>
              </div>
              <div className="px-3">
                <div className="whitespace-nowrap text-[13px] text-[#5c6a63]">
                  {tr(lang, '>200 日線', '>200 SMA')}
                </div>
                <div
                  className={`mt-0.5 text-[15px] font-semibold ${
                    Number(br200 || 0) >= 50 ? 'text-[#178445]' : 'text-[#a16207]'
                  }`}
                >
                  {br200 != null ? <SlidingNumber value={br200} suffix="%" decimals={1} /> : '--'}
                </div>
              </div>
              <div className="pl-3">
                <div className="whitespace-nowrap text-[13px] text-[#5c6a63]">VIX</div>
                <div
                  className={`mt-0.5 text-[15px] font-semibold ${
                    vixVal == null
                      ? 'text-[#3d4c45]'
                      : vixVal >= 22
                        ? 'text-[#c2413a]'
                        : vixVal >= 17
                          ? 'text-[#a16207]'
                          : 'text-[#178445]'
                  }`}
                >
                  {vixVal != null ? <SlidingNumber value={vixVal} decimals={1} /> : '--'}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[rgba(36,56,46,0.10)] pt-3.5 text-[13px]">
            <span className="text-[#5c6a63]">
              {tr(lang, '公開歷史勝率自動回填 · 通用風險算倉器', 'Auto-backfilled track record & position risk sizer')}
            </span>
            <button
              type="button"
              onClick={() => onSwitchTab('track')}
              className="inline-flex items-center gap-1 font-semibold text-[#1f7a45] transition-colors duration-150 hover:text-[#166b3a]"
            >
              <span>{tr(lang, '查看戰績與算倉', 'Track Record & Sizer')}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </BentoGridItem>

        {/* RIGHT 5 COLS: 3 TELEMETRY INSTRUMENT PANELS */}
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-5">
          {/* Card 1: Institutional Distribution Meter */}
          <BentoGridItem
            tone={Number(ddCount || 0) >= 5 ? 'alert' : 'mint'}
            className="grow justify-between p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="inline-flex items-center font-semibold text-[#1c2822]">
                <ShieldAlert className="mr-1.5 h-4 w-4 text-[#c2413a]" aria-hidden="true" />
                {tr(lang, '機構出貨警訊', 'Institutional Selling')}
                <HelpTip
                  label={tr(lang, '機構出貨警訊說明', 'About Institutional Selling')}
                  text={tr(
                    lang,
                    '計算近 25 個交易日標普 500 放量下跌的次數（派發日）。4 天內屬健康，5 天以上代表機構資金明顯撤退。',
                    'Counts heavy-volume down sessions in SPY over 25 days (Distribution Days). 4 or fewer is healthy; 5+ signals institutional selling.'
                  )}
                />
              </span>
              <span className="font-medium text-[#1f7a45]">
                {dfSpy.ftd_state === 'FTD_CONFIRMED'
                  ? tr(lang, '✓ 已有反彈確認', '✓ FTD Confirmed')
                  : tr(lang, '觀察築底中', 'Base Building')}
              </span>
            </div>

            <div className="mt-3 flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <strong
                  className={`text-[26px] font-bold leading-none tabular-nums ${
                    Number(ddCount || 0) >= 5 ? 'text-[#c2413a]' : 'text-[#178445]'
                  }`}
                >
                  <SlidingNumber value={ddCount} decimals={0} />
                </strong>
                <span className="text-[13px] text-[#3d4c45]">
                  {ddCount != null
                    ? tr(
                        lang,
                        `/ 25 日 (${ddCount >= 5 ? '賣壓偏高' : '安全區間'})`,
                        `/ 25d (${ddCount >= 5 ? 'Elevated' : 'Healthy'})`
                      )
                    : ''}
                </span>
              </div>
              <span className="text-[13px] tabular-nums text-[#5c6a63]">
                {tr(lang, '安全 ≤ 4 天', 'Safe ≤ 4d')}
              </span>
            </div>

            <div
              className="mt-3 grid grid-cols-8 gap-1.5"
              role="img"
              aria-label={tr(
                lang,
                `派發日計數 ${ddCount ?? 0} 天，滿格 8 天`,
                `Distribution day meter: ${ddCount ?? 0} of 8 slots`
              )}
            >
              {Array.from({ length: 8 }, (_, idx) => {
                const filled = ddCount != null && idx < ddCount;
                const isDangerSlot = idx >= 4;
                return (
                  <div
                    key={idx}
                    className={`h-2 rounded-sm ${
                      filled
                        ? isDangerSlot
                          ? 'bg-[#c2413a]'
                          : 'bg-[#a16207]'
                        : 'bg-[rgba(36,56,46,0.08)]'
                    }`}
                  />
                );
              })}
            </div>
          </BentoGridItem>

          {/* Card 2: Leading Sector Money Flow */}
          <BentoGridItem tone="mint" className="grow justify-between p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="inline-flex items-center font-semibold text-[#1c2822]">
                <TrendingUp className="mr-1.5 h-4 w-4 text-[#178445]" aria-hidden="true" />
                {tr(lang, '資金逆勢流入板塊', 'Leading Money Flow')}
                <HelpTip
                  label={tr(lang, '資金逆勢流入板塊說明', 'About Leading Money Flow')}
                  text={tr(
                    lang,
                    '大盤下跌日依然抗跌甚至上漲的領頭產業，點擊任一板塊可直接開啟即時 K 線圖。',
                    'Top sectors outperforming on down days. Select any sector tile to inspect its live chart.'
                  )}
                />
              </span>
              <button
                type="button"
                onClick={() => onSwitchTab('screener')}
                className="font-semibold text-[#178445] transition-colors duration-150 hover:text-[#1c2822]"
              >
                {tr(lang, '24 板塊熱力圖 →', 'Heatmap →')}
              </button>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {topSecSyms.map((sym) => {
                const info = bySym[sym];
                const r1 = info?.ret_1d != null ? Number(info.ret_1d) : null;
                const r20 = info?.ret_20d != null ? Number(info.ret_20d) : null;
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => onOpenChart(sym)}
                    aria-label={tr(lang, `開啟 ${sym} 即時 K 線`, `Open live chart for ${sym}`)}
                    className="group flex min-w-0 flex-col rounded-lg border border-[rgba(36,56,46,0.10)] bg-[#f6f1e7] px-2.5 py-2 text-left transition-[border-color,background-color] duration-150 hover:border-[#178445]/55 hover:bg-[#ffffff]"
                  >
                    <div className="flex items-baseline justify-between gap-1 tabular-nums">
                      <strong className="text-[14px] font-bold text-[#1c2822] group-hover:text-[#1f7a45]">
                        {sym}
                      </strong>
                      {r1 != null && (
                        <span
                          className={`text-[13px] font-semibold ${
                            r1 >= 0 ? 'text-[#178445]' : 'text-[#c2413a]'
                          }`}
                        >
                          <SlidingNumber value={r1} showSign suffix="%" decimals={2} />
                        </span>
                      )}
                    </div>
                    <span className="mt-0.5 truncate text-[13px] tabular-nums text-[#5c6a63]">
                      {r20 != null
                        ? `20D ${r20 >= 0 ? '+' : ''}${r20.toFixed(1)}%`
                        : loc(lang, info?.name || '')}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#5c6a63]">
              <span>{tr(lang, '點擊板塊檢視 K 線', 'Select sector for chart')}</span>
              <span className="tabular-nums font-medium text-[#3d4c45]">
                {tr(lang, `已攔截 ${trapsCount} 檔高風險股`, `${trapsCount} traps blocked`)}
              </span>
            </div>
          </BentoGridItem>

          {/* Card 3: Next Major Macro Catalyst (No nested interactive button inside role=button) */}
          <BentoGridItem
            tone={isImminent ? 'alert' : 'caution'}
            className="grow justify-between p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="inline-flex items-center font-semibold text-[#1c2822]">
                <CalendarClock
                  className={`mr-1.5 h-4 w-4 ${isImminent ? 'text-[#c2413a]' : 'text-[#a16207]'}`}
                  aria-hidden="true"
                />
                {tr(lang, '下一個重磅宏觀事件', 'Next Major Catalyst')}
                <HelpTip
                  label={tr(lang, '重磅宏觀事件說明', 'About Macro Catalysts')}
                  text={tr(
                    lang,
                    '美國通膨 CPI/PCE、非農就業或 FOMC 利率決議公布前後易出現劇烈跳空，建議提早控制隔夜曝險。',
                    'Major US macro prints (CPI, PCE, NFP, FOMC) often trigger sharp overnight volatility.'
                  )}
                />
              </span>
              <span className="tabular-nums text-[#5c6a63]">
                {nextEv ? nextEv.datetime_hkt : tr(lang, '近 72h 安全', 'Clear 72h')}
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {nextEv && (
                    <span
                      className={`shrink-0 text-[13px] font-bold tabular-nums ${
                        isImminent ? 'text-[#c2413a]' : 'text-[#a16207]'
                      }`}
                    >
                      {nextEv.code}
                    </span>
                  )}
                  <strong className="truncate text-[14px] font-semibold text-[#1c2822]">
                    {nextEv ? loc(lang, nextEv.title) : tr(lang, '近期無重大事件', 'No Imminent Events')}
                  </strong>
                </div>
                <p className="mt-1 truncate text-[13px] text-[#5c6a63]">
                  {nextEv
                    ? tr(lang, '公布前後易劇烈跳空，請提早控管倉位', 'Expect sharp gap risk around release')
                    : tr(lang, '未來 3 日無高影響美國數據排程', 'No high-impact US prints in next 72h')}
                </p>
              </div>

              {nextEv && (
                <button
                  type="button"
                  onClick={() => onSwitchTab('pulse')}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-semibold tabular-nums transition-colors duration-150 ${
                    isImminent
                      ? 'border-[#c2413a]/45 bg-[#c2413a]/12 text-[#c2413a] hover:bg-[#c2413a]/20'
                      : 'border-[#a16207]/40 bg-[#a16207]/10 text-[#a16207] hover:bg-[#a16207]/18'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {nextEv.hours_away < 48
                      ? tr(lang, `${Math.round(nextEv.hours_away)}h 後`, `in ${Math.round(nextEv.hours_away)}h`)
                      : tr(lang, `${Number(nextEv.days_away).toFixed(1)}d 後`, `in ${Number(nextEv.days_away).toFixed(1)}d`)}
                  </span>
                </button>
              )}
            </div>
          </BentoGridItem>
        </div>
      </BentoGrid>
    </section>
  );
}
