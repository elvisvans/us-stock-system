import { motion, useReducedMotion } from 'motion/react';
import { SlidingNumber } from './SlidingNumber';
import { tr } from '../../lib/i18n';
import { computeCappedPositionSize } from '../../lib/martinLuk';
import type { Lang } from '../../types/trading';

export interface VisualTradePlanBarProps {
  lang: Lang;
  price: number;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  isSmallCapTrim?: boolean;
  riskBudgetUsd: number;
  accountEquityUsd?: number;
  maxPosPct?: number;
}

export function VisualTradePlanBar({
  lang,
  price,
  entry,
  stop,
  target1,
  target2,
  isSmallCapTrim = false,
  riskBudgetUsd,
  accountEquityUsd = 100000,
  maxPosPct = 25,
}: VisualTradePlanBarProps) {
  const reduced = useReducedMotion();
  const safeEntry = Math.max(0.01, Number(entry) || Number(price) || 1);
  const safeStop = Math.min(safeEntry * 0.99, Number(stop) || safeEntry * 0.94);
  const safeT1 = Math.max(safeEntry * 1.01, Number(target1) || safeEntry * 1.1);
  const safeT2 = Math.max(safeT1 * 1.01, Number(target2) || safeEntry * 1.18);
  const safePx = Math.max(0.01, Number(price) || safeEntry);

  const riskPerShare = Math.max(0.01, safeEntry - safeStop);
  const stopPct = ((safeEntry - safeStop) / safeEntry) * 100;
  const t1Pct = ((safeT1 - safeEntry) / safeEntry) * 100;
  const t2Pct = ((safeT2 - safeEntry) / safeEntry) * 100;
  const rr = (safeT1 - safeEntry) / riskPerShare;

  const sizing = computeCappedPositionSize({
    riskBudgetUsd,
    accountEquityUsd,
    maxPosPct,
    entry: safeEntry,
    stop: safeStop,
  });
  const shares = sizing.shares;
  const investedUsd = sizing.investedUsd;

  const span = Math.max(0.01, safeT2 - safeStop);
  const entryPos = Math.max(15, Math.min(38, ((safeEntry - safeStop) / span) * 100));
  const t1Pos = Math.max(entryPos + 20, Math.min(82, ((safeT1 - safeStop) / span) * 100));
  const pricePos = Math.max(3, Math.min(97, ((safePx - safeStop) / span) * 100));

  const distFromEntryPct = ((safePx - safeEntry) / safeEntry) * 100;
  let zoneLabel = tr(lang, '貼近理想買點', 'In buy zone');
  let zoneDotCls = 'bg-[#34d399]';
  let zoneTextCls = 'text-[#34d399]';
  if (distFromEntryPct > 3.5) {
    zoneLabel = tr(lang, '漲幅已拉開 · 勿追高', 'Extended · do not chase');
    zoneDotCls = 'bg-[#fbbf24]';
    zoneTextCls = 'text-[#fbbf24]';
  } else if (distFromEntryPct < -1.5) {
    zoneLabel = tr(lang, '待突破進場價', 'Awaiting entry trigger');
    zoneDotCls = 'bg-[#38bdf8]';
    zoneTextCls = 'text-[#38bdf8]';
  }

  return (
    <div className="border-y border-white/[0.08] py-4">
      {/* Header: Zone Status + Risk/Reward Ratio */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[#b8c1cf]">
            {tr(lang, '交易計畫', 'Trade plan')}
          </span>
          <span className="text-white/20" aria-hidden="true">·</span>
          <span className={`inline-flex items-center gap-1.5 font-semibold ${zoneTextCls}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${zoneDotCls}`} aria-hidden="true" />
            {zoneLabel}
          </span>
        </div>
        <span className="font-semibold tabular-nums text-[#34d399]">
          {tr(lang, '盈虧比', 'R:R')} 1 : {rr.toFixed(1)}
        </span>
      </div>

      {/* Proportional Risk-to-Reward Bar */}
      <div className="relative py-2">
        <div className="relative flex h-2.5 w-full overflow-hidden rounded-full bg-[#0c0f14] ring-1 ring-white/[0.08]">
          <div
            style={{ width: `${entryPos.toFixed(1)}%` }}
            className="h-full bg-[#f87171]/70"
          />
          <div
            style={{ width: `${(t1Pos - entryPos).toFixed(1)}%` }}
            className="h-full bg-[#34d399]/80"
          />
          <div
            style={{ width: `${(100 - t1Pos).toFixed(1)}%` }}
            className="h-full bg-[#38bdf8]/45"
          />
        </div>

        <div
          aria-hidden="true"
          style={{ left: `${entryPos.toFixed(1)}%` }}
          className="absolute top-1/2 h-4.5 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f3f5f8]"
        />
        <div
          aria-hidden="true"
          style={{ left: `${t1Pos.toFixed(1)}%` }}
          className="absolute top-1/2 h-3.5 w-[1.5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#090b0e]"
        />

        <motion.div
          initial={false}
          animate={{ left: `${pricePos.toFixed(1)}%` }}
          transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 28 }}
          title={`${tr(lang, '目前價格', 'Current Price')} $${safePx.toFixed(2)}`}
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#090b0e] bg-[#f3f5f8] shadow-[0_0_0_2px_rgba(56,189,248,0.55)]"
        />
      </div>

      {/* Clean 4-Column Hairline Price Grid (No Nested Boxes, Single-Line Labels) */}
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3 tabular-nums sm:grid-cols-4">
        <div className="border-t border-[#f87171]/40 pt-2">
          <div className="whitespace-nowrap text-[12px] font-medium text-[#f87171]">
            {tr(lang, '止損', 'Stop')} -{stopPct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[15px] font-semibold text-[#f3f5f8]">
            ${safeStop.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#8b95a7]">-1R</div>
        </div>

        <div className="border-t-2 border-[#38bdf8] pt-2">
          <div className="whitespace-nowrap text-[12px] font-semibold text-[#38bdf8]">
            {tr(lang, '建議進場', 'Entry')}
          </div>
          <div className="mt-0.5 text-[15px] font-bold text-[#ffffff]">
            ${safeEntry.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#8b95a7]">{tr(lang, '觸發價', 'Trigger')}</div>
        </div>

        <div className="border-t border-[#34d399]/40 pt-2">
          <div className="whitespace-nowrap text-[12px] font-medium text-[#34d399]">
            {tr(lang, '目標 1', 'Target 1')} +{t1Pct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[15px] font-semibold text-[#f3f5f8]">
            ${safeT1.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#8b95a7]">{isSmallCapTrim ? '+1.5R' : '+2R'}</div>
        </div>

        <div className="border-t border-white/[0.14] pt-2">
          <div className="whitespace-nowrap text-[12px] font-medium text-[#b8c1cf]">
            {tr(lang, '目標 2', 'Target 2')} +{t2Pct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[15px] font-semibold text-[#f3f5f8]">
            ${safeT2.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#8b95a7]">+3R</div>
        </div>
      </div>

      {/* Live Position Sizing Summary Strip */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#0c0f14] px-3 py-2 text-[13px] tabular-nums">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[#8b95a7]">
            {tr(lang, '單筆風險', 'Risk')}{' '}
            <strong className="font-semibold text-[#f3f5f8]">
              ${(sizing.capped ? sizing.actualRiskUsd : riskBudgetUsd).toLocaleString('en-US')}
            </strong>
          </span>
          {sizing.capped && (
            <span className="text-[12px] font-semibold text-[#fbbf24]">
              · {tr(lang, `限倉 ${maxPosPct}% 封頂`, `${maxPosPct}% cap`)}
            </span>
          )}
        </div>
        <div className="inline-flex flex-wrap items-baseline gap-1 font-semibold text-[#f3f5f8]">
          <span className="font-normal text-[#8b95a7]">{tr(lang, '建議買', 'Buy')}</span>
          <span className="text-[#38bdf8]">
            <SlidingNumber value={shares} decimals={0} />
          </span>
          <span className="text-[#38bdf8]">{tr(lang, '股', 'sh')}</span>
          <span className="ml-1 font-normal text-[#8b95a7]">
            ({tr(lang, '約 ', '~')}
            <SlidingNumber value={investedUsd} prefix="$" decimals={0} className="text-[#b8c1cf]" /> ·{' '}
            {sizing.posPctOfEquity}%)
          </span>
        </div>
      </div>
    </div>
  );
}
