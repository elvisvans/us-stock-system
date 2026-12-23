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
  // Apple Intelligence iridescent Siri palette
  scanning: {
    core: 'from-[#64d2ff] via-[#5e5ce6] to-[#ff375f]',
    halo: 'conic-gradient(from 0deg, #64d2ff, #0a84ff, #bf5af2, #ff375f, #ffd60a, #64d2ff)',
    glow: '0 0 20px rgba(100, 210, 255, 0.65)',
  },
  live: {
    core: 'from-[#30d158] via-[#64d2ff] to-[#0a84ff]',
    halo: 'conic-gradient(from 0deg, #30d158, #64d2ff, #0a84ff, #30d158)',
    glow: '0 0 14px rgba(48, 209, 88, 0.58)',
  },
  done: {
    core: 'from-[#30d158] via-[#34c759] to-[#64d2ff]',
    halo: 'conic-gradient(from 0deg, #30d158, #64d2ff, #30d158)',
    glow: '0 0 14px rgba(48, 209, 88, 0.5)',
  },
  error: {
    core: 'from-[#ff453a] via-[#ff6961] to-[#ffd60a]',
    halo: 'conic-gradient(from 0deg, #ff453a, #ffd60a, #ff453a)',
    glow: '0 0 16px rgba(255, 69, 58, 0.6)',
  },
  idle: {
    core: 'from-[#8e8e93] to-[#636366]',
    halo: 'conic-gradient(from 0deg, rgba(255,255,255,0.25), rgba(255,255,255,0.08), rgba(255,255,255,0.25))',
    glow: '0 0 8px rgba(255, 255, 255, 0.18)',
  },
};

/**
 * Apple Intelligence–tuned Luminous Liquid Orb (Libraries.dev Thinking Orbs–inspired).
 * Ref: https://libraries.dev/orbs
 */
export function ThinkingOrb({
  state = 'scanning',
  size = 24,
  className,
}: ThinkingOrbProps) {
  const reduced = useReducedMotion();
  const p = PALETTES[state];
  const animateMotion = !reduced && (state === 'scanning' || state === 'live');

  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <motion.span
        className="absolute inset-0 rounded-full blur-[3.5px]"
        style={{ background: p.halo }}
        animate={
          animateMotion
            ? {
                rotate: [0, 360],
                scale: state === 'scanning' ? [0.98, 1.22, 0.96, 1] : [1, 1.12, 1],
                opacity: [0.78, 1, 0.78],
              }
            : { rotate: 0, scale: 1, opacity: 0.75 }
        }
        transition={{
          duration: state === 'scanning' ? 2.4 : 3.8,
          repeat: animateMotion ? Infinity : 0,
          ease: 'linear',
        }}
      />
      <motion.span
        className="absolute inset-[13%] rounded-full border border-white/30"
        style={{
          background: 'radial-gradient(circle at 28% 28%, rgba(255,255,255,0.75), transparent 58%)',
          boxShadow: p.glow,
        }}
        animate={animateMotion ? { rotate: [360, 0] } : { rotate: 0 }}
        transition={{
          duration: state === 'scanning' ? 2.0 : 3.2,
          repeat: animateMotion ? Infinity : 0,
          ease: 'linear',
        }}
      />
      <motion.span
        className={cn('relative rounded-full bg-gradient-to-br', p.core)}
        style={{ width: size * 0.58, height: size * 0.58 }}
        animate={animateMotion ? { scale: [0.92, 1.08, 0.92] } : { scale: 1 }}
        transition={{
          duration: state === 'scanning' ? 1.4 : 2.6,
          repeat: animateMotion ? Infinity : 0,
          ease: 'easeInOut',
        }}
      >
        <span className="absolute left-[18%] top-[16%] h-[34%] w-[34%] rounded-full bg-white/85 blur-[0.5px]" />
      </motion.span>
    </span>
  );
}
