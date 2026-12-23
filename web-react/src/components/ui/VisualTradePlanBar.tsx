import { motion, useReducedMotion } from 'motion/react';
import { SlidingNumber } from './SlidingNumber';
import { tr } from '../../lib/i18n';
import type { DisplayMode, Lang } from '../../types/trading';

export interface VisualTradePlanBarProps {
  lang: Lang;
  mode: DisplayMode;
  price: number;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  isSmallCapTrim?: boolean;
  riskBudgetUsd: number;
}

/**
 * Apple Finance–style proportional Risk-to-Reward Visual Trade Plan Bar.
 * Replaces cluttered 1R/2R text grids with an instant spatial bar + spring price needle
 * + live SlidingNumber share sizing.
 */
export function VisualTradePlanBar({
  lang,
  mode,
  price,
  entry,
  stop,
  target1,
  target2,
  isSmallCapTrim = false,
  riskBudgetUsd,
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

  const shares = Math.max(1, Math.floor(riskBudgetUsd / riskPerShare));
  const investedUsd = Math.round(shares * safeEntry);

  // Proportional track positions from stop (0%) to target2 (100%)
  const span = Math.max(0.01, safeT2 - safeStop);
  const entryPos = Math.max(15, Math.min(38, ((safeEntry - safeStop) / span) * 100));
  const t1Pos = Math.max(entryPos + 20, Math.min(82, ((safeT1 - safeStop) / span) * 100));
  const pricePos = Math.max(3, Math.min(97, ((safePx - safeStop) / span) * 100));

  const distFromEntryPct = ((safePx - safeEntry) / safeEntry) * 100;
  let zoneLabel = tr(lang, '貼近理想買點', 'In Buy Zone');
  let zoneCls = 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158]';
  if (distFromEntryPct > 3.5) {
    zoneLabel = tr(lang, '漲幅已拉開 · 勿追高', 'Extended · Do Not Chase');
    zoneCls = 'border-[#ffd60a]/45 bg-[#ffd60a]/15 text-[#ffd60a]';
  } else if (distFromEntryPct < -1.5) {
    zoneLabel = tr(lang, '待突破進場價', 'Awaiting Entry Trigger');
    zoneCls = 'border-[#64d2ff]/40 bg-[#0a84ff]/15 text-[#64d2ff]';
  }

  const stopLabel = mode === 'r' ? tr(lang, '止損 (-1R)', 'Stop (-1R)') : tr(lang, `止損 (-${stopPct.toFixed(1)}%)`, `Stop (-${stopPct.toFixed(1)}%)`);
  const t1Label =
    mode === 'r'
      ? isSmallCapTrim
        ? tr(lang, '+1.5R 先出一半', '+1.5R Trim 50%')
        : tr(lang, '+2R 目標', '+2R Target')
      : tr(lang, `目標 1 (+${t1Pct.toFixed(1)}%)`, `Target 1 (+${t1Pct.toFixed(1)}%)`);
  const t2Label =
    mode === 'r'
      ? tr(lang, '+3R 延伸', '+3R Runner')
      : tr(lang, `目標 2 (+${t2Pct.toFixed(1)}%)`, `Target 2 (+${t2Pct.toFixed(1)}%)`);

  return (
    <div className="rounded-[18px] border border-white/10 bg-[#090a0f]/78 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
      {/* Header: Zone Status + Risk/Reward Ratio */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#f5f5f7]">
            {tr(lang, '交易計畫價位帶', 'Visual Trade Plan')}
          </span>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${zoneCls}`}>
            {zoneLabel}
          </span>
        </div>
        <span className="font-mono text-xs font-bold tabular-nums text-[#30d158]">
          {tr(lang, '盈虧比', 'R:R')} 1 : {rr.toFixed(1)}
        </span>
      </div>

      {/* Apple Liquid Glass Proportional Bar */}
      <div className="relative py-2">
        <div className="relative flex h-3 w-full overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/10">
          {/* Risk segment (Stop -> Entry) */}
          <div
            style={{ width: `${entryPos.toFixed(1)}%` }}
            className="h-full bg-gradient-to-r from-[#ff453a]/85 to-[#ff453a]/45"
          />
          {/* Target 1 segment (Entry -> Target 1) */}
          <div
            style={{ width: `${(t1Pos - entryPos).toFixed(1)}%` }}
            className="h-full bg-gradient-to-r from-[#30d158]/55 to-[#30d158]/90"
          />
          {/* Target 2 extended segment */}
          <div
            style={{ width: `${(100 - t1Pos).toFixed(1)}%` }}
            className="h-full bg-gradient-to-r from-[#30d158]/40 to-[#64d2ff]/45"
          />
          {/* Glass top reflection inside bar */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[45%] bg-gradient-to-b from-white/25 to-transparent" />
        </div>

        {/* Entry anchor tick */}
        <div
          style={{ left: `${entryPos.toFixed(1)}%` }}
          className="absolute top-1 h-5 w-[2px] -translate-x-1/2 rounded-full bg-white/85"
        />
        {/* Target 1 anchor tick */}
        <div
          style={{ left: `${t1Pos.toFixed(1)}%` }}
          className="absolute top-1.5 h-4 w-[1.5px] -translate-x-1/2 rounded-full bg-[#090a0f]/80"
        />

        {/* Spring-animated Current Price Needle */}
        <motion.div
          initial={false}
          animate={{ left: `${pricePos.toFixed(1)}%` }}
          transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 28 }}
          title={`${tr(lang, '目前價格', 'Current Price')} $${safePx.toFixed(2)}`}
          className="absolute top-1.5 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-[#050507] bg-white shadow-[0_0_12px_rgba(100,210,255,0.95)]"
        />
      </div>

      {/* Crisp 4-Point Price Tiles */}
      <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums sm:grid-cols-4">
        <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-2">
          <div className="font-sans text-[11px] font-medium text-[#ff453a]">{stopLabel}</div>
          <div className="mt-0.5 font-bold text-[#f5f5f7]">${safeStop.toFixed(2)}</div>
        </div>
        <div className="rounded-xl border border-[#0a84ff]/45 bg-[#0a84ff]/10 px-2.5 py-2">
          <div className="font-sans text-[11px] font-medium text-[#64d2ff]">
            {tr(lang, '建議進場', 'Entry')}
          </div>
          <div className="mt-0.5 font-bold text-white">${safeEntry.toFixed(2)}</div>
        </div>
        <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-2">
          <div className="font-sans text-[11px] font-medium text-[#30d158]">{t1Label}</div>
          <div className="mt-0.5 font-bold text-[#f5f5f7]">${safeT1.toFixed(2)}</div>
        </div>
        <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-2">
          <div className="font-sans text-[11px] font-medium text-[#a1a1a6]">{t2Label}</div>
          <div className="mt-0.5 font-bold text-[#f5f5f7]">${safeT2.toFixed(2)}</div>
        </div>
      </div>

      {/* Live Personal Share Sizing Strip with SlidingNumber */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.04] px-3 py-2 text-xs">
        <span className="text-[#a1a1a6]">
          {tr(lang, '按單筆風險上限', 'For max risk')}{' '}
          <strong className="font-mono text-white">${riskBudgetUsd.toLocaleString('en-US')}</strong>
        </span>
        <span className="inline-flex items-baseline gap-1 font-mono font-bold text-white">
          <span className="font-sans font-normal text-[#a1a1a6]">{tr(lang, '建議買', 'Buy')}</span>
          <span className="text-[#64d2ff]">
            <SlidingNumber value={shares} decimals={0} />
          </span>
          <span className="font-sans text-[#64d2ff]">{tr(lang, '股', 'sh')}</span>
          <span className="ml-1 font-sans text-[11px] font-normal text-[#8e8e93]">
            ({tr(lang, '約', '~')}
            <SlidingNumber value={investedUsd} prefix="$" decimals={0} className="text-[#d1d1d6]" />)
          </span>
        </span>
      </div>
    </div>
  );
}
