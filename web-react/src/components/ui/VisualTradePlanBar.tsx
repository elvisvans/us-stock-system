import { motion, useReducedMotion } from 'motion/react';
import { tr } from '../../lib/i18n';
import type { Lang } from '../../types/trading';

export interface VisualTradePlanBarProps {
  lang: Lang;
  price: number;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  isSmallCapTrim?: boolean;
}

export function VisualTradePlanBar({
  lang,
  price,
  entry,
  stop,
  target1,
  target2,
  isSmallCapTrim = false,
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

  const span = Math.max(0.01, safeT2 - safeStop);
  const entryPos = Math.max(15, Math.min(38, ((safeEntry - safeStop) / span) * 100));
  const t1Pos = Math.max(entryPos + 20, Math.min(82, ((safeT1 - safeStop) / span) * 100));
  const pricePos = Math.max(3, Math.min(97, ((safePx - safeStop) / span) * 100));

  const distFromEntryPct = ((safePx - safeEntry) / safeEntry) * 100;
  let zoneLabel = tr(lang, '貼近理想買點', 'In buy zone');
  let zoneDotCls = 'bg-[#178445]';
  let zoneTextCls = 'text-[#178445]';
  if (distFromEntryPct > 3.5) {
    zoneLabel = tr(lang, '漲幅已拉開 · 勿追高', 'Extended · do not chase');
    zoneDotCls = 'bg-[#a16207]';
    zoneTextCls = 'text-[#a16207]';
  } else if (distFromEntryPct < -1.5) {
    zoneLabel = tr(lang, '待突破進場價', 'Awaiting entry trigger');
    zoneDotCls = 'bg-[#1f7a45]';
    zoneTextCls = 'text-[#1f7a45]';
  }

  return (
    <div className="border-y border-[rgba(36,56,46,0.10)] py-2.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[#3d4c45]">
            {tr(lang, '交易計畫', 'Trade plan')}
          </span>
          <span className="text-[rgba(36,56,46,0.28)]" aria-hidden="true">·</span>
          <span className={`inline-flex items-center gap-1.5 font-semibold ${zoneTextCls}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${zoneDotCls}`} aria-hidden="true" />
            {zoneLabel}
          </span>
        </div>
        <span className="font-semibold tabular-nums text-[#178445]">
          {tr(lang, '盈虧比', 'R:R')} 1 : {rr.toFixed(1)}
        </span>
      </div>

      <div className="relative py-1.5">
        <div className="relative flex h-2.5 w-full overflow-hidden rounded-full bg-[#f6f1e7] ring-1 ring-[rgba(36,56,46,0.10)]">
          <div
            style={{ width: `${entryPos.toFixed(1)}%` }}
            className="h-full bg-[#c2413a]/70"
          />
          <div
            style={{ width: `${(t1Pos - entryPos).toFixed(1)}%` }}
            className="h-full bg-[#178445]/80"
          />
          <div
            style={{ width: `${(100 - t1Pos).toFixed(1)}%` }}
            className="h-full bg-[#1f7a45]/45"
          />
        </div>

        <div
          aria-hidden="true"
          style={{ left: `${entryPos.toFixed(1)}%` }}
          className="absolute top-1/2 h-4.5 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#1c2822]"
        />
        <div
          aria-hidden="true"
          style={{ left: `${t1Pos.toFixed(1)}%` }}
          className="absolute top-1/2 h-3.5 w-[1.5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f3efe6]"
        />

        <motion.div
          initial={false}
          animate={{ left: `${pricePos.toFixed(1)}%` }}
          transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 28 }}
          title={`${tr(lang, '目前價格', 'Current Price')} $${safePx.toFixed(2)}`}
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#f3efe6] bg-[#1c2822] shadow-[0_0_0_2px_rgba(31,122,69,0.45)]"
        />
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 tabular-nums sm:grid-cols-4">
        <div className="border-t border-[#c2413a]/40 pt-1.5">
          <div className="whitespace-nowrap text-[12px] font-medium text-[#c2413a]">
            {tr(lang, '止損', 'Stop')} -{stopPct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[15px] font-semibold text-[#1c2822]">
            ${safeStop.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#5c6a63]">-1R</div>
        </div>

        <div className="border-t-2 border-[#1f7a45] pt-1.5">
          <div className="whitespace-nowrap text-[12px] font-semibold text-[#1f7a45]">
            {tr(lang, '建議進場', 'Entry')}
          </div>
          <div className="mt-0.5 text-[15px] font-bold text-[#1c2822]">
            ${safeEntry.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#5c6a63]">{tr(lang, '觸發價', 'Trigger')}</div>
        </div>

        <div className="border-t border-[#178445]/40 pt-1.5">
          <div className="whitespace-nowrap text-[12px] font-medium text-[#178445]">
            {tr(lang, '目標 1', 'Target 1')} +{t1Pct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[15px] font-semibold text-[#1c2822]">
            ${safeT1.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#5c6a63]">{isSmallCapTrim ? '+1.5R' : '+2R'}</div>
        </div>

        <div className="border-t border-[rgba(36,56,46,0.16)] pt-1.5">
          <div className="whitespace-nowrap text-[12px] font-medium text-[#3d4c45]">
            {tr(lang, '目標 2', 'Target 2')} +{t2Pct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[15px] font-semibold text-[#1c2822]">
            ${safeT2.toFixed(2)}
          </div>
          <div className="text-[12px] text-[#5c6a63]">+3R</div>
        </div>
      </div>
    </div>
  );
}
