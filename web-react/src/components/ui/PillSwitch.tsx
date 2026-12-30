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
        'inline-flex items-center gap-2 rounded-full border px-2.5 py-1.5 text-[12px] font-semibold tabular-nums transition-colors duration-150',
        checked
          ? 'border-[#178445]/55 bg-[#178445]/15 text-[#178445]'
          : 'border-[rgba(36,56,46,0.12)] bg-[#f6f1e7] text-[#3d4c45] hover:text-[#1c2822]'
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors duration-150',
          checked ? 'border-[#178445]/70 bg-[#178445]' : 'border-[rgba(36,56,46,0.18)] bg-[#d9e4dc]'
        )}
      >
        <motion.span
          className="absolute top-0.5 h-3 w-3 rounded-full bg-[#ffffff] shadow-sm"
          animate={{ left: checked ? 14 : 2 }}
          transition={layoutSpring(reduced)}
        />
      </span>
      <span>{label}</span>
    </button>
  );
}
