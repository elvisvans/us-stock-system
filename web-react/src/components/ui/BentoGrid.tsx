import React from 'react';
import { motion } from 'motion/react';
import { cn } from '../../lib/utils';

export interface BentoGridProps {
  className?: string;
  children: React.ReactNode;
}

/**
 * Aceternity UI Bento Grid–inspired asymmetric grid container.
 * Ref: https://ui.aceternity.com/components/bento-grid
 */
export function BentoGrid({ className, children }: BentoGridProps) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-3.5 md:grid-cols-12 auto-rows-fr',
        className
      )}
    >
      {children}
    </div>
  );
}

export interface BentoGridItemProps {
  className?: string;
  tone?: 'default' | 'alert' | 'caution' | 'mint' | 'violet';
  interactive?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}

const TONE_STYLES: Record<NonNullable<BentoGridItemProps['tone']>, string> = {
  default:
    'border-white/10 hover:border-cyan-400/45 before:from-cyan-400/65 before:via-violet-500/55 before:to-transparent',
  alert:
    'border-rose-400/35 bg-gradient-to-br from-rose-950/55 via-[#121222]/85 to-[#0b0d19]/90 hover:border-rose-400/65 before:from-rose-400/80 before:via-rose-500/40 before:to-transparent',
  caution:
    'border-amber-400/35 bg-gradient-to-br from-amber-950/40 via-[#121424]/85 to-[#0b0d19]/90 hover:border-amber-400/65 before:from-amber-400/80 before:via-amber-500/35 before:to-transparent',
  mint:
    'border-emerald-400/30 bg-gradient-to-br from-emerald-950/40 via-[#111525]/85 to-[#0b0d19]/90 hover:border-emerald-400/60 before:from-emerald-400/80 before:via-cyan-400/45 before:to-transparent',
  violet:
    'border-violet-400/30 bg-gradient-to-br from-violet-950/45 via-[#121426]/85 to-[#0b0d19]/90 hover:border-violet-400/60 before:from-violet-400/80 before:via-cyan-400/45 before:to-transparent',
};

export function BentoGridItem({
  className,
  tone = 'default',
  interactive = false,
  onClick,
  children,
}: BentoGridItemProps) {
  return (
    <motion.div
      whileHover={interactive ? { y: -2.5 } : undefined}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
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
        'group/bento relative overflow-hidden rounded-2xl border bg-[#101221]/78 p-4 backdrop-blur-xl',
        'shadow-[0_12px_34px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.07)]',
        'transition-[border-color,box-shadow,background-color] duration-200',
        'before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-gradient-to-r before:opacity-75',
        interactive &&
          'cursor-pointer hover:bg-[#171b32]/84 hover:shadow-[0_16px_40px_rgba(0,0,0,0.52),0_0_24px_rgba(0,240,255,0.12)]',
        TONE_STYLES[tone],
        className
      )}
    >
      <div className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-cyan-400/0 blur-2xl transition-all duration-300 group-hover/bento:bg-cyan-400/12" />
      <div className="relative z-10 flex h-full flex-col">{children}</div>
    </motion.div>
  );
}
