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
    core: 'from-[#1f7a45] via-[#146c3a] to-[#178445]',
    halo: 'conic-gradient(from 0deg, #1f7a45, #146c3a, #178445, #1f7a45)',
    glow: '0 0 14px rgba(31, 122, 69, 0.28)',
  },
  live: {
    core: 'from-[#178445] to-[#157a3e]',
    halo: 'conic-gradient(from 0deg, #178445, #1f7a45, #178445)',
    glow: '0 0 10px rgba(23, 132, 69, 0.30)',
  },
  done: {
    core: 'from-[#178445] to-[#1f7a45]',
    halo: 'conic-gradient(from 0deg, #178445, #1f7a45, #178445)',
    glow: '0 0 10px rgba(23, 132, 69, 0.28)',
  },
  error: {
    core: 'from-[#c2413a] to-[#b42318]',
    halo: 'conic-gradient(from 0deg, #c2413a, #a16207, #c2413a)',
    glow: '0 0 12px rgba(194, 65, 58, 0.28)',
  },
  idle: {
    core: 'from-[#5c6a63] to-[#6b7871]',
    halo: 'conic-gradient(from 0deg, rgba(36,56,46,0.22), rgba(36,56,46,0.08), rgba(36,56,46,0.22))',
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
