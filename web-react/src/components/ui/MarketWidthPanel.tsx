import React, { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Activity, LineChart } from 'lucide-react';
import { BentoGridItem } from './BentoGrid';
import { SlidingNumber } from './SlidingNumber';
import { loc, tr } from '../../lib/i18n';
import { resolveLeadersHealth } from '../../lib/martinLuk';
import type { Lang } from '../../types/trading';

type WidthTf = 'ret_1d' | 'ret_5d' | 'ret_20d' | 'ret_40d';

interface PairDef {
  id: string;
  titleZh: string;
  titleEn: string;
  leftSym: string;
  leftRoleZh: string;
  leftRoleEn: string;
  rightSym: string;
  rightRoleZh: string;
  rightRoleEn: string;
  posTagZh: string;
  posTagEn: string;
  negTagZh: string;
  negTagEn: string;
}

const WIDTH_PAIRS: PairDef[] = [
  {
    id: 'nasdaq',
    titleZh: '納指科技寬度',
    titleEn: 'Nasdaq Tech Width',
    leftSym: 'QQQE',
    leftRoleZh: '納指等權',
    leftRoleEn: 'Equal-Wt',
    rightSym: 'QQQ',
    rightRoleZh: '納指權值',
    rightRoleEn: 'Cap-Wt',
    posTagZh: '科技全面擴散',
    posTagEn: 'Broad Tech',
    negTagZh: '巨頭獨撐偏窄',
    negTagEn: 'Mega-Cap Narrow',
  },
  {
    id: 'sp500',
    titleZh: '標普等權寬度',
    titleEn: 'S&P 500 Width',
    leftSym: 'RSP',
    leftRoleZh: '標普等權',
    leftRoleEn: 'Equal-Wt',
    rightSym: 'SPY',
    rightRoleZh: '標普權值',
    rightRoleEn: 'Cap-Wt',
    posTagZh: '成分股健康普漲',
    posTagEn: 'Healthy Breadth',
    negTagZh: '權值股集中拉抬',
    negTagEn: 'Top-Heavy',
  },
  {
    id: 'smallcap',
    titleZh: '大小盤風險寬度',
    titleEn: 'Small vs Large Cap',
    leftSym: 'IWM',
    leftRoleZh: '羅素小型',
    leftRoleEn: 'Small-Cap',
    rightSym: 'SPY',
    rightRoleZh: '標普大盤',
    rightRoleEn: 'Large-Cap',
    posTagZh: '小型股資金擴散',
    posTagEn: 'Small-Cap Risk-On',
    negTagZh: '資金防禦抱大盤',
    negTagEn: 'Large-Cap Shelter',
  },
  {
    id: 'credit',
    titleZh: '信用風險偏好',
    titleEn: 'Credit Appetite',
    leftSym: 'HYG',
    leftRoleZh: '高收益債',
    leftRoleEn: 'High Yield',
    rightSym: 'IEF',
    rightRoleZh: '美國中債',
    rightRoleEn: 'Treasuries',
    posTagZh: '信用風險偏好',
    posTagEn: 'Credit Risk-On',
    negTagZh: '債市避險升溫',
    negTagEn: 'Flight to Safety',
  },
];

export function MarketWidthPanel({
  lang,
  etfScan,
  vcpScan,
  onOpenChart,
}: {
  lang: Lang;
  etfScan: Record<string, any> | null;
  vcpScan?: Record<string, any> | null;
  onOpenChart: (sym: string) => void;
}) {
  const reduced = useReducedMotion();
  const [tf, setTf] = useState<WidthTf>('ret_1d');

  const reg = etfScan?.regime;
  const rankings: any[] = etfScan?.rankings || [];
  const bySym = useMemo(() => Object.fromEntries(rankings.map((r) => [r.symbol, r])), [rankings]);
  const leadersHealth = useMemo(() => resolveLeadersHealth(vcpScan ?? null), [vcpScan]);

  const tfOptions: Array<{ id: WidthTf; label: string }> = [
    { id: 'ret_1d', label: tr(lang, '當日 1D', '1D') },
    { id: 'ret_5d', label: '5D' },
    { id: 'ret_20d', label: '20D' },
    { id: 'ret_40d', label: '40D' },
  ];

  // Normalize visual bar scale across the 4 pairs for the chosen timeframe
  const maxAbsRet = useMemo(() => {
    let maxVal = 1.5;
    for (const pair of WIDTH_PAIRS) {
      const l = Number(bySym[pair.leftSym]?.[tf]);
      const r = Number(bySym[pair.rightSym]?.[tf]);
      if (Number.isFinite(l)) maxVal = Math.max(maxVal, Math.abs(l));
      if (Number.isFinite(r)) maxVal = Math.max(maxVal, Math.abs(r));
    }
    return maxVal;
  }, [bySym, tf]);

  const signals = Object.entries(reg?.signals || {}) as Array<[string, boolean]>;
  const passedCount = signals.filter(([, ok]) => Boolean(ok)).length;
  const br50 = reg?.breadth?.etfs_above_50sma_pct;
  const br200 = reg?.breadth?.etfs_above_200sma_pct;
  const totalEtfs = reg?.breadth?.total_non_tactical_scanned;

  return (
    <section id="market-width-section" className="space-y-4">
      {/* Section Header + Timeframe Pill Switch */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-white">
            {tr(lang, '市場寬度對比與大盤廣度', 'Market Width & Breadth Diagnostics')}
          </h2>
          <p className="text-xs text-[#8e8e93]">
            {tr(
              lang,
              '即時對比等權指數（QQQE / RSP）與市值加權（QQQ / SPY）升跌幅，一眼辨識真普漲或巨頭獨撐',
              'Compare Equal-Weight (QQQE / RSP) vs Cap-Weight (QQQ / SPY) returns alongside 9 core breadth signals'
            )}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Market Width Timeframe"
          className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.045] p-1 backdrop-blur-xl"
        >
          {tfOptions.map((opt) => {
            const active = tf === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-width-tf={opt.id}
                onClick={() => setTf(opt.id)}
                className={`relative rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition-colors ${
                  active ? 'text-white' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="width-tf-pill"
                    transition={{ type: 'spring', bounce: 0.2, duration: 0.36 }}
                    className="absolute inset-0 rounded-full border border-white/22 bg-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]"
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4-Card Market Width Comparison Bento Grid */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-4">
        {WIDTH_PAIRS.map((pair) => {
          const left = bySym[pair.leftSym];
          const right = bySym[pair.rightSym];
          const leftRet = left?.[tf] != null ? Number(left[tf]) : null;
          const rightRet = right?.[tf] != null ? Number(right[tf]) : null;
          const spread = leftRet != null && rightRet != null ? leftRet - rightRet : null;

          const tone =
            spread == null
              ? 'default'
              : spread > 0.05
                ? 'mint'
                : spread < -0.05
                  ? 'alert'
                  : 'default';

          const verdictLabel =
            spread == null
              ? '--'
              : spread > 0.05
                ? tr(lang, pair.posTagZh, pair.posTagEn)
                : spread < -0.05
                  ? tr(lang, pair.negTagZh, pair.negTagEn)
                  : tr(lang, '同步持平', 'Balanced');

          const verdictCls =
            spread == null
              ? 'border-white/12 bg-white/6 text-[#a1a1a6]'
              : spread > 0.05
                ? 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158]'
                : spread < -0.05
                  ? 'border-[#ff453a]/40 bg-[#ff453a]/15 text-[#ff453a]'
                  : 'border-white/15 bg-white/8 text-[#d1d1d6]';

          const rows = [
            {
              sym: pair.leftSym,
              role: tr(lang, pair.leftRoleZh, pair.leftRoleEn),
              ret: leftRet,
              above50: left?.above_50sma,
              isEqual: true,
            },
            {
              sym: pair.rightSym,
              role: tr(lang, pair.rightRoleZh, pair.rightRoleEn),
              ret: rightRet,
              above50: right?.above_50sma,
              isEqual: false,
            },
          ];

          return (
            <BentoGridItem key={pair.id} tone={tone} className="p-4">
              {/* Top Row: Pair Label + Verdict Pill */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#e5e5ea]">
                  {tr(lang, pair.titleZh, pair.titleEn)}
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${verdictCls}`}>
                  {verdictLabel}
                </span>
              </div>

              {/* Headline Width Spread */}
              <div className="mt-2 flex items-baseline justify-between border-b border-white/8 pb-2.5">
                <span className="font-mono text-[11px] text-[#8e8e93]">
                  {pair.leftSym} − {pair.rightSym}
                </span>
                <span
                  className={`font-mono text-xl font-bold tabular-nums ${
                    spread == null
                      ? 'text-[#8e8e93]'
                      : spread > 0.05
                        ? 'text-[#30d158]'
                        : spread < -0.05
                          ? 'text-[#ff453a]'
                          : 'text-white'
                  }`}
                >
                  <SlidingNumber value={spread} showSign suffix="%" decimals={2} />
                </span>
              </div>

              {/* Side-by-Side Equal-Weight vs Cap-Weight Directional Bars */}
              <div className="mt-3 space-y-2.5">
                {rows.map((row) => {
                  const ret = row.ret;
                  const pctWidth =
                    ret != null ? Math.max(6, Math.min(100, (Math.abs(ret) / maxAbsRet) * 100)) : 0;
                  const isPos = (ret ?? 0) >= 0;

                  return (
                    <div key={row.sym} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenChart(row.sym)}
                            title={tr(lang, `開啟 ${row.sym} 即時 K 線`, `Open ${row.sym} chart`)}
                            className="inline-flex items-center gap-1 font-mono font-bold text-white transition hover:text-[#64d2ff]"
                          >
                            <span>{row.sym}</span>
                            <LineChart className="h-3 w-3 text-[#64d2ff]/80" />
                          </button>
                          <span className="text-[11px] text-[#8e8e93]">{row.role}</span>
                          {row.above50 != null && (
                            <span
                              className={`rounded px-1 py-0.2 font-mono text-[9px] font-bold ${
                                row.above50
                                  ? 'bg-[#30d158]/15 text-[#30d158]'
                                  : 'bg-[#ff453a]/15 text-[#ff453a]'
                              }`}
                            >
                              {row.above50 ? '>50' : '<50'}
                            </span>
                          )}
                        </div>
                        <span
                          className={`font-mono text-xs font-bold tabular-nums ${
                            ret == null
                              ? 'text-[#8e8e93]'
                              : isPos
                                ? 'text-[#30d158]'
                                : 'text-[#ff453a]'
                          }`}
                        >
                          <SlidingNumber value={ret} showSign suffix="%" decimals={2} />
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <motion.div
                          initial={false}
                          animate={{ width: `${pctWidth.toFixed(1)}%` }}
                          transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 280, damping: 28 }}
                          className={`h-full rounded-full ${
                            isPos
                              ? row.isEqual
                                ? 'bg-gradient-to-r from-[#30d158]/70 to-[#30d158]'
                                : 'bg-gradient-to-r from-[#64d2ff]/60 to-[#0a84ff]'
                              : 'bg-gradient-to-r from-[#ff453a]/65 to-[#ff453a]'
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </BentoGridItem>
          );
        })}
      </div>

      {/* Martin Luk Early-Warning Leaders Health Meter (RS >= 80 Leaders MA Integrity) */}
      {leadersHealth && (
        <div id="leaders-health-panel" className="apple-glass rounded-[24px] p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <Activity
                className={`h-4 w-4 ${
                  leadersHealth.status === 'HEALTHY'
                    ? 'text-[#30d158]'
                    : leadersHealth.status === 'WARNING'
                      ? 'text-[#ffd60a]'
                      : 'text-[#ff453a]'
                }`}
              />
              <h3 className="text-sm font-bold text-white">
                {tr(lang, '領頭羊健康度體檢（RS ≥ 80 強勢股均線站上率）', 'Leading Stocks Health (RS ≥ 80 MA Integrity)')}
              </h3>
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                  leadersHealth.status === 'HEALTHY'
                    ? 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158]'
                    : leadersHealth.status === 'WARNING'
                      ? 'border-[#ffd60a]/45 bg-[#ffd60a]/15 text-[#ffd60a]'
                      : 'border-[#ff453a]/45 bg-[#ff453a]/15 text-[#ff453a]'
                }`}
              >
                {leadersHealth.status === 'HEALTHY'
                  ? tr(lang, '領頭股結構健康', 'Leaders Healthy')
                  : leadersHealth.status === 'WARNING'
                    ? tr(lang, '領頭股轉弱警戒', 'Leaders Cracking')
                    : tr(lang, '領頭股破線警報', 'Leaders Breakdown')}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[#8e8e93]">
              {tr(
                lang,
                `追蹤 ${leadersHealth.leaders_count} 檔領頭股 · 跌破 21EMA：${leadersHealth.broken_21ema_count} 檔`,
                `Tracking ${leadersHealth.leaders_count} leaders · Below 21EMA: ${leadersHealth.broken_21ema_count}`
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                { label: tr(lang, '站上 10 EMA（短線動能）', 'Above 10 EMA (Short-Term)'), pct: leadersHealth.above_10ema_pct },
                { label: tr(lang, '站上 21 EMA（波段防線）', 'Above 21 EMA (Swing Line)'), pct: leadersHealth.above_21ema_pct },
                { label: tr(lang, '站上 50 SMA（機構生命線）', 'Above 50 SMA (Institutional)'), pct: leadersHealth.above_50sma_pct },
              ] as const
            ).map((m) => {
              const barCls =
                m.pct >= 65
                  ? 'from-[#30d158]/70 to-[#30d158]'
                  : m.pct >= 45
                    ? 'from-[#ffd60a]/70 to-[#ff9f0a]'
                    : 'from-[#ff453a]/75 to-[#ff453a]';
              const txtCls =
                m.pct >= 65 ? 'text-[#30d158]' : m.pct >= 45 ? 'text-[#ffd60a]' : 'text-[#ff453a]';
              return (
                <div key={m.label} className="rounded-2xl border border-white/8 bg-black/32 px-3.5 py-2.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-[#a1a1a6]">{m.label}</span>
                    <strong className={`font-mono text-sm font-bold tabular-nums ${txtCls}`}>
                      <SlidingNumber value={m.pct} suffix="%" decimals={1} />
                    </strong>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                    <motion.div
                      initial={false}
                      animate={{ width: `${Math.max(3, Math.min(100, m.pct)).toFixed(1)}%` }}
                      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 28 }}
                      className={`h-full rounded-full bg-gradient-to-r ${barCls}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {leadersHealth.top_broken_leaders.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-white/8 pt-2.5 text-xs">
              <span className="text-[11px] font-semibold text-[#ff453a]">
                {tr(lang, '失守 21EMA 領頭股（提前警訊）：', 'Leaders Below 21EMA (Early Warning):')}
              </span>
              {leadersHealth.top_broken_leaders.map((b) => (
                <button
                  key={b.symbol}
                  type="button"
                  onClick={() => onOpenChart(b.symbol)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#ff453a]/35 bg-[#ff453a]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white transition hover:border-[#ff453a]"
                >
                  <span>{b.symbol}</span>
                  <span className="text-[#ff453a]">{Number(b.dist_21ema_pct).toFixed(1)}%</span>
                  <LineChart className="h-3 w-3 text-[#64d2ff]" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Promoted 9-Signal Market Breadth Detail + 70-ETF MA Participation Bars */}
      {reg && (
        <div id="breadth-9-signals" className="apple-glass rounded-[24px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-sm font-bold text-white">
                {tr(lang, '完整 9 項大盤廣度明細', '9-Signal Market Breadth Checklist')}
              </h3>
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                  passedCount >= 6
                    ? 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158]'
                    : passedCount >= 4
                      ? 'border-[#ffd60a]/40 bg-[#ffd60a]/15 text-[#ffd60a]'
                      : 'border-[#ff453a]/40 bg-[#ff453a]/15 text-[#ff453a]'
                }`}
              >
                {tr(lang, `通過 ${passedCount} / ${signals.length} 項`, `${passedCount} / ${signals.length} Bullish`)}
              </span>
            </div>

            {br50 != null && br200 != null && (
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#a1a1a6]">
                <span>
                  {tr(lang, '站上 50SMA：', '> 50SMA: ')}
                  <strong className={Number(br50) >= 50 ? 'text-[#30d158]' : 'text-[#ff453a]'}>
                    {br50}%
                  </strong>
                </span>
                <span className="text-white/20">|</span>
                <span>
                  {tr(lang, '站上 200SMA：', '> 200SMA: ')}
                  <strong className={Number(br200) >= 50 ? 'text-[#30d158]' : 'text-[#ffd60a]'}>
                    {br200}%
                  </strong>
                </span>
                {totalEtfs != null && (
                  <>
                    <span className="hidden text-white/20 sm:inline">|</span>
                    <span className="hidden sm:inline">
                      {tr(lang, `${totalEtfs} 檔板塊 ETF`, `${totalEtfs} Sector ETFs`)}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 3x3 Apple Liquid Glass Breadth Signal Pills */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {signals.map(([k, v]) => (
              <div
                key={k}
                className={`rounded-xl border px-3.5 py-2.5 text-center text-xs font-semibold transition ${
                  v
                    ? 'border-[#30d158]/35 bg-[#30d158]/10 text-[#30d158]'
                    : 'border-[#ff453a]/28 bg-[#ff453a]/10 text-[#ff453a]'
                }`}
              >
                {v ? '✓ ' : '✕ '}
                {loc(lang, k)}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
