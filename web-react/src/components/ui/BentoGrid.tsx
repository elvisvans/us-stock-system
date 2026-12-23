import React from 'react';
import { motion, useMotionTemplate, useMotionValue, useReducedMotion } from 'motion/react';
import { cn } from '../../lib/utils';

export interface BentoGridProps {
  className?: string;
  children: React.ReactNode;
}

/**
 * Apple Liquid Glass Asymmetric Bento Grid (Aceternity UI–inspired).
 * Ref: https://ui.aceternity.com/components/bento-grid
 */
export function BentoGrid({ className, children }: BentoGridProps) {
  return (
    <div className={cn('grid grid-cols-1 gap-4 md:grid-cols-12 auto-rows-fr', className)}>
      {children}
    </div>
  );
}

export interface BentoGridItemProps {
  className?: string;
  tone?: 'default' | 'alert' | 'caution' | 'mint' | 'blue';
  interactive?: boolean;
  featuredBeam?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}

const TONE_TINTS: Record<NonNullable<BentoGridItemProps['tone']>, string> = {
  default: 'hover:border-white/22',
  alert:
    'border-[#ff453a]/30 bg-gradient-to-br from-[#ff453a]/[0.11] via-[#14151c]/82 to-[#0b0c10]/90 hover:border-[#ff453a]/50',
  caution:
    'border-[#ffd60a]/28 bg-gradient-to-br from-[#ffd60a]/[0.09] via-[#14151c]/82 to-[#0b0c10]/90 hover:border-[#ffd60a]/48',
  mint:
    'border-[#30d158]/28 bg-gradient-to-br from-[#30d158]/[0.10] via-[#14151c]/82 to-[#0b0c10]/90 hover:border-[#30d158]/50',
  blue:
    'border-[#0a84ff]/30 bg-gradient-to-br from-[#0a84ff]/[0.11] via-[#14151c]/82 to-[#0b0c10]/90 hover:border-[#64d2ff]/50',
};

const SPOTLIGHT_COLOR: Record<NonNullable<BentoGridItemProps['tone']>, string> = {
  default: 'rgba(255, 255, 255, 0.09)',
  alert: 'rgba(255, 69, 58, 0.14)',
  caution: 'rgba(255, 214, 10, 0.13)',
  mint: 'rgba(48, 209, 88, 0.14)',
  blue: 'rgba(100, 210, 255, 0.15)',
};

export function BentoGridItem({
  className,
  tone = 'default',
  interactive = false,
  featuredBeam = false,
  onClick,
  children,
}: BentoGridItemProps) {
  const reduced = useReducedMotion();
  const mouseX = useMotionValue(-300);
  const mouseY = useMotionValue(-300);

  const spotlightBg = useMotionTemplate`radial-gradient(280px circle at ${mouseX}px ${mouseY}px, ${SPOTLIGHT_COLOR[tone]}, transparent 75%)`;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (reduced) return;
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set(e.clientX - rect.left);
    mouseY.set(e.clientY - rect.top);
  };

  const handleMouseLeave = () => {
    mouseX.set(-300);
    mouseY.set(-300);
  };

  return (
    <motion.div
      whileHover={interactive && !reduced ? { y: -2.5 } : undefined}
      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={onClick}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onKeyDown={
        interactive && onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={cn(
        'apple-glass group/bento relative overflow-hidden rounded-[24px] p-5 transition-[border-color,box-shadow] duration-200',
        interactive && 'cursor-pointer hover:shadow-[0_24px_56px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.22)]',
        TONE_TINTS[tone],
        className
      )}
    >
      {/* Apple visionOS cursor-following specular glass sheen */}
      {!reduced && (
        <motion.div
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/bento:opacity-100"
          style={{ background: spotlightBg }}
        />
      )}
      {featuredBeam && !reduced && <div className="featured-beam-ring" aria-hidden="true" />}
      <div className="relative z-10 flex h-full flex-col">{children}</div>
    </motion.div>
  );
}
