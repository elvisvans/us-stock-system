import { motion, useReducedMotion } from 'motion/react';
import { cn } from '../../lib/utils';
import { layoutSpring } from '../../lib/uiMotion';

export function PillSwitch({
  checked,
  onCheckedChange,
  label,
  id,
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label: string;
  id?: string;
}) {
  const reduced = useReducedMotion();

  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-pressed={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold tabular-nums transition-colors duration-150',
        checked
          ? 'border-[#34d399]/55 bg-[#34d399]/15 text-[#34d399]'
          : 'border-white/[0.1] bg-[#0c0f14] text-[#b8c1cf] hover:text-[#f3f5f8]'
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors duration-150',
          checked ? 'border-[#34d399]/70 bg-[#34d399]/80' : 'border-white/[0.16] bg-[#161c24]'
        )}
      >
        <motion.span
          className="absolute top-0.5 h-3 w-3 rounded-full bg-[#f3f5f8] shadow-sm"
          animate={{ left: checked ? 14 : 2 }}
          transition={layoutSpring(reduced)}
        />
      </span>
      <span>{label}</span>
    </button>
  );
}
