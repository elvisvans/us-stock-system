import React, { useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, LineChart, X } from 'lucide-react';
import { BentoGridItem } from './BentoGrid';
import { SlidingNumber } from './SlidingNumber';
import { loc, tr } from '../../lib/i18n';
import { layoutSpring } from '../../lib/uiMotion';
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
    leftRoleZh: '等權',
    leftRoleEn: 'Equal-Wt',
    rightSym: 'QQQ',
    rightRoleZh: '權值',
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
    leftRoleZh: '等權',
    leftRoleEn: 'Equal-Wt',
    rightSym: 'SPY',
    rightRoleZh: '權值',
    rightRoleEn: 'Cap-Wt',
    posTagZh: '成分股普漲',
    posTagEn: 'Healthy Breadth',
    negTagZh: '權值集中拉抬',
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
    posTagZh: '小型股擴散',
    posTagEn: 'Small-Cap Risk-On',
    negTagZh: '資金防禦大盤',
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
  onOpenChart,
}: {
  lang: Lang;
  etfScan: Record<string, any> | null;
  onOpenChart: (sym: string) => void;
}) {
  const reduced = useReducedMotion();
  const [tf, setTf] = useState<WidthTf>('ret_1d');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const reg = etfScan?.regime;
  const rankings: any[] = etfScan?.rankings || [];
  const bySym = useMemo(() => Object.fromEntries(rankings.map((r) => [r.symbol, r])), [rankings]);

  const tfOptions: Array<{ id: WidthTf; label: string }> = [
    { id: 'ret_1d', label: tr(lang, '當日 1D', '1D') },
    { id: 'ret_5d', label: '5D' },
    { id: 'ret_20d', label: '20D' },
    { id: 'ret_40d', label: '40D' },
  ];

  const handleTfKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tfOptions.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tfOptions.length) % tfOptions.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tfOptions.length - 1;
    if (nextIdx != null) {
      e.preventDefault();
      setTf(tfOptions[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#1c2822]">
            {tr(lang, '市場寬度對比與大盤廣度', 'Market Width & Breadth Diagnostics')}
          </h2>
          <p className="mt-0.5 text-[13px] text-[#5c6a63]">
            {tr(
              lang,
              '對比等權指數（QQQE / RSP）與權值指數（QQQ / SPY）升跌幅，一眼辨識真普漲或巨頭獨撐',
              'Compare Equal-Weight (QQQE / RSP) vs Cap-Weight (QQQ / SPY) returns alongside 9 core breadth checks'
            )}
          </p>
        </div>

        <div
          role="tablist"
          aria-label={tr(lang, '市場寬度週期', 'Market width timeframe')}
          className="relative inline-flex items-center rounded-lg border border-[rgba(36,56,46,0.12)] bg-[#f6f1e7] p-0.5"
        >
          {tfOptions.map((opt, idx) => {
            const active = tf === opt.id;
            return (
              <button
                key={opt.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                data-width-tf={opt.id}
                onClick={() => setTf(opt.id)}
                onKeyDown={(e) => handleTfKeyDown(e, idx)}
                className={`relative z-10 rounded-md px-3 py-1.5 text-[13px] font-medium tabular-nums transition-colors duration-150 ${
                  active ? 'text-[#1c2822]' : 'text-[#5c6a63] hover:text-[#1c2822]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="width-tf-pill"
                    className="absolute inset-0 rounded-md bg-[#ffffff] shadow-[inset_0_1px_0_rgba(36,56,46,0.10)]"
                    transition={layoutSpring(reduced)}
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4-Card Market Width Comparison Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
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

          const verdictTextCls =
            spread == null
              ? 'text-[#5c6a63]'
              : spread > 0.05
                ? 'text-[#178445]'
                : spread < -0.05
                  ? 'text-[#c2413a]'
                  : 'text-[#3d4c45]';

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
            <BentoGridItem key={pair.id} tone={tone} className="p-4 sm:p-5">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-[#1c2822]">
                  {tr(lang, pair.titleZh, pair.titleEn)}
                </h3>
                <span className={`shrink-0 text-[12px] font-semibold ${verdictTextCls}`}>
                  {verdictLabel}
                </span>
              </div>

              <div className="mt-2.5 flex items-baseline justify-between border-b border-[rgba(36,56,46,0.10)] pb-3 tabular-nums">
                <span className="text-[13px] text-[#5c6a63]">
                  {pair.leftSym} − {pair.rightSym}
                </span>
                <span
                  className={`text-[22px] font-bold tracking-tight ${
                    spread == null
                      ? 'text-[#5c6a63]'
                      : spread > 0.05
                        ? 'text-[#178445]'
                        : spread < -0.05
                          ? 'text-[#c2413a]'
                          : 'text-[#1c2822]'
                  }`}
                >
                  <SlidingNumber value={spread} showSign suffix="%" decimals={2} />
                </span>
              </div>

              <div className="mt-3.5 space-y-3">
                {rows.map((row) => {
                  const ret = row.ret;
                  const pctWidth =
                    ret != null ? Math.max(6, Math.min(100, (Math.abs(ret) / maxAbsRet) * 100)) : 0;
                  const isPos = (ret ?? 0) >= 0;

                  return (
                    <div key={row.sym} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[13px]">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenChart(row.sym)}
                            aria-label={tr(lang, `開啟 ${row.sym} 即時 K 線`, `Open ${row.sym} live chart`)}
                            className="inline-flex items-center gap-1 font-semibold text-[#1c2822] transition-colors duration-150 hover:text-[#1f7a45]"
                          >
                            <span translate="no">{row.sym}</span>
                            <LineChart className="h-3.5 w-3.5 text-[#1f7a45]/80" aria-hidden="true" />
                          </button>
                          <span className="truncate text-[#5c6a63]">{row.role}</span>
                          {row.above50 != null && (
                            <span
                              className={`text-[12px] font-semibold tabular-nums ${
                                row.above50 ? 'text-[#178445]' : 'text-[#c2413a]'
                              }`}
                            >
                              {row.above50 ? '>50' : '<50'}
                            </span>
                          )}
                        </div>
                        <span
                          className={`shrink-0 font-semibold tabular-nums ${
                            ret == null
                              ? 'text-[#5c6a63]'
                              : isPos
                                ? 'text-[#178445]'
                                : 'text-[#c2413a]'
                          }`}
                        >
                          <SlidingNumber value={ret} showSign suffix="%" decimals={2} />
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[rgba(36,56,46,0.07)]">
                        <motion.div
                          initial={false}
                          animate={{ width: `${pctWidth.toFixed(1)}%` }}
                          transition={
                            reduced
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 280, damping: 28 }
                          }
                          className={`h-full rounded-full ${
                            isPos
                              ? row.isEqual
                                ? 'bg-[#178445]'
                                : 'bg-[#1f7a45]'
                              : 'bg-[#c2413a]'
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

      {/* 9-Signal Market Breadth Matrix */}
      {reg && (
        <div id="breadth-9-signals" className="ev-panel rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(36,56,46,0.10)] pb-3.5">
            <div className="flex flex-wrap items-baseline gap-3">
              <h3 className="text-[15px] font-semibold text-[#1c2822]">
                {tr(lang, '完整 9 項大盤廣度明細', '9-Signal Market Breadth Checklist')}
              </h3>
              <span
                className={`text-[13px] font-semibold tabular-nums ${
                  passedCount >= 6
                    ? 'text-[#178445]'
                    : passedCount >= 4
                      ? 'text-[#a16207]'
                      : 'text-[#c2413a]'
                }`}
              >
                {tr(
                  lang,
                  `通過 ${passedCount} / ${signals.length} 項`,
                  `${passedCount} / ${signals.length} bullish`
                )}
              </span>
            </div>

            {br50 != null && br200 != null && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] tabular-nums text-[#5c6a63]">
                <span>
                  {tr(lang, '50SMA 以上 ', '>50SMA ')}
                  <strong className={Number(br50) >= 50 ? 'text-[#178445]' : 'text-[#c2413a]'}>
                    {br50}%
                  </strong>
                </span>
                <span className="text-[rgba(36,56,46,0.28)]" aria-hidden="true">|</span>
                <span>
                  {tr(lang, '200SMA 以上 ', '>200SMA ')}
                  <strong className={Number(br200) >= 50 ? 'text-[#178445]' : 'text-[#a16207]'}>
                    {br200}%
                  </strong>
                </span>
                {totalEtfs != null && (
                  <>
                    <span className="hidden text-[rgba(36,56,46,0.28)] sm:inline" aria-hidden="true">|</span>
                    <span className="hidden sm:inline">
                      {tr(lang, `${totalEtfs} 檔板塊 ETF`, `${totalEtfs} sector ETFs`)}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" role="list">
            {signals.map(([k, v]) => (
              <li
                key={k}
                className={`flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13px] font-medium ${
                  v
                    ? 'border-[#178445]/22 bg-[#178445]/[0.06] text-[#1c2822]'
                    : 'border-[rgba(36,56,46,0.10)] bg-[#f6f1e7] text-[#3d4c45]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                    v
                      ? 'bg-[#178445]/18 text-[#178445]'
                      : 'bg-[#c2413a]/16 text-[#c2413a]'
                  }`}
                >
                  {v ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0 truncate">{loc(lang, k)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
