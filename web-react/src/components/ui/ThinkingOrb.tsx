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
  { core: string; haloA: string; haloB: string; glow: string }
> = {
  scanning: {
    core: 'from-cyan-300 via-sky-400 to-violet-500',
    haloA: 'rgba(0, 240, 255, 0.85)',
    haloB: 'rgba(168, 85, 247, 0.85)',
    glow: '0 0 18px rgba(0, 240, 255, 0.65)',
  },
  live: {
    core: 'from-emerald-300 via-teal-400 to-cyan-400',
    haloA: 'rgba(16, 245, 135, 0.85)',
    haloB: 'rgba(0, 240, 255, 0.7)',
    glow: '0 0 14px rgba(52, 211, 153, 0.65)',
  },
  done: {
    core: 'from-emerald-300 via-emerald-400 to-teal-500',
    haloA: 'rgba(52, 211, 153, 0.8)',
    haloB: 'rgba(16, 185, 129, 0.5)',
    glow: '0 0 14px rgba(52, 211, 153, 0.55)',
  },
  error: {
    core: 'from-rose-300 via-rose-500 to-amber-500',
    haloA: 'rgba(251, 113, 133, 0.9)',
    haloB: 'rgba(245, 158, 11, 0.7)',
    glow: '0 0 16px rgba(251, 113, 133, 0.65)',
  },
  idle: {
    core: 'from-slate-400 via-slate-500 to-slate-600',
    haloA: 'rgba(148, 163, 184, 0.5)',
    haloB: 'rgba(100, 116, 139, 0.35)',
    glow: '0 0 8px rgba(148, 163, 184, 0.35)',
  },
};

/**
 * Libraries.dev Thinking Orbs–inspired luminous multi-state scanning orb.
 * Ref: https://libraries.dev/orbs
 */
export function ThinkingOrb({
  state = 'scanning',
  size = 24,
  className,
}: ThinkingOrbProps) {
  const reduced = useReducedMotion();
  const p = PALETTES[state];
  const activeMotion = !reduced && (state === 'scanning' || state === 'live');

  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {/* Outer breathing plasma aura */}
      <motion.span
        className="absolute inset-0 rounded-full blur-[3px]"
        style={{
          background: `conic-gradient(from 0deg, ${p.haloA}, ${p.haloB}, transparent 70%, ${p.haloA})`,
        }}
        animate={
          activeMotion
            ? {
                rotate: [0, 360],
                scale: state === 'scanning' ? [1, 1.22, 0.96, 1] : [1, 1.12, 1],
                opacity: [0.75, 1, 0.75],
              }
            : { rotate: 0, scale: 1, opacity: 0.75 }
        }
        transition={{
          duration: state === 'scanning' ? 2.2 : 3.4,
          repeat: activeMotion ? Infinity : 0,
          ease: 'linear',
        }}
      />
      {/* Counter-rotating chromatic ring */}
      <motion.span
        className="absolute inset-[14%] rounded-full border border-white/25"
        style={{
          background: `radial-gradient(circle at 30% 30%, rgba(255,255,255,0.65), transparent 55%)`,
          boxShadow: p.glow,
        }}
        animate={
          activeMotion
            ? {
                rotate: [360, 0],
                scale: [0.95, 1.06, 0.95],
              }
            : { rotate: 0, scale: 1 }
        }
        transition={{
          duration: state === 'scanning' ? 1.8 : 2.8,
          repeat: activeMotion ? Infinity : 0,
          ease: 'easeInOut',
        }}
      />
      {/* Luminous inner core sphere */}
      <motion.span
        className={cn(
          'relative rounded-full bg-gradient-to-br shadow-inner',
          p.core
        )}
        style={{ width: size * 0.56, height: size * 0.56 }}
        animate={
          activeMotion
            ? { scale: [0.92, 1.08, 0.92] }
            : { scale: 1 }
        }
        transition={{
          duration: state === 'scanning' ? 1.3 : 2.4,
          repeat: activeMotion ? Infinity : 0,
          ease: 'easeInOut',
        }}
      >
        <span className="absolute left-[18%] top-[16%] h-[32%] w-[32%] rounded-full bg-white/80 blur-[0.5px]" />
      </motion.span>
    </span>
  );
}
