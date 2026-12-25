import { motion, useReducedMotion } from 'motion/react';
import { cn } from '../../lib/utils';

export type ThinkingOrbState = 'scanning' | 'live' | 'done' | 'error' | 'idle';

export interface ThinkingOrbProps {
  state?: ThinkingOrbState;
  size?: number;
  className?: string;
}

const PALETTES: Record<
  ThinkingOrbState,
  { core: string; halo: string; glow: string }
> = {
  scanning: {
    core: 'from-[#38bdf8] via-[#0ea5e9] to-[#34d399]',
    halo: 'conic-gradient(from 0deg, #38bdf8, #0ea5e9, #34d399, #38bdf8)',
    glow: '0 0 14px rgba(56, 189, 248, 0.45)',
  },
  live: {
    core: 'from-[#34d399] to-[#10b981]',
    halo: 'conic-gradient(from 0deg, #34d399, #38bdf8, #34d399)',
    glow: '0 0 10px rgba(52, 211, 153, 0.45)',
  },
  done: {
    core: 'from-[#34d399] to-[#38bdf8]',
    halo: 'conic-gradient(from 0deg, #34d399, #38bdf8, #34d399)',
    glow: '0 0 10px rgba(52, 211, 153, 0.35)',
  },
  error: {
    core: 'from-[#f87171] to-[#ef4444]',
    halo: 'conic-gradient(from 0deg, #f87171, #fbbf24, #f87171)',
    glow: '0 0 12px rgba(248, 113, 113, 0.45)',
  },
  idle: {
    core: 'from-[#8b95a7] to-[#64748b]',
    halo: 'conic-gradient(from 0deg, rgba(255,255,255,0.2), rgba(255,255,255,0.06), rgba(255,255,255,0.2))',
    glow: 'none',
  },
};

export function ThinkingOrb({
  state = 'scanning',
  size = 20,
  className,
}: ThinkingOrbProps) {
  const reduced = useReducedMotion();
  const p = PALETTES[state];
  const animateMotion = !reduced && state === 'scanning';

  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <motion.span
        className="absolute inset-0 rounded-full blur-[2.5px]"
        style={{ background: p.halo }}
        animate={
          animateMotion
            ? {
                rotate: [0, 360],
                opacity: [0.65, 0.95, 0.65],
              }
            : { rotate: 0, opacity: 0.55 }
        }
        transition={{
          duration: 2.2,
          repeat: animateMotion ? Infinity : 0,
          ease: 'linear',
        }}
      />
      <span
        className={cn('relative rounded-full bg-gradient-to-br', p.core)}
        style={{ width: size * 0.62, height: size * 0.62, boxShadow: p.glow }}
      />
    </span>
  );
}
