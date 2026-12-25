import React from 'react';
import { cn } from '../../lib/utils';

export interface BentoGridProps {
  className?: string;
  children: React.ReactNode;
}

export function BentoGrid({ className, children }: BentoGridProps) {
  return (
    <div className={cn('grid grid-cols-1 gap-4 md:grid-cols-12', className)}>
      {children}
    </div>
  );
}

export interface BentoGridItemProps {
  className?: string;
  tone?: 'default' | 'alert' | 'caution' | 'mint' | 'blue';
  featuredBeam?: boolean;
  children: React.ReactNode;
}

const TONE_ACCENT: Record<NonNullable<BentoGridItemProps['tone']>, string> = {
  default: 'border-white/[0.09]',
  alert: 'border-[#f87171]/30',
  caution: 'border-[#fbbf24]/28',
  mint: 'border-[#34d399]/28',
  blue: 'border-[#38bdf8]/30',
};

const TONE_TOP_BAR: Record<NonNullable<BentoGridItemProps['tone']>, string> = {
  default: '',
  alert: 'bg-[#f87171]/75',
  caution: 'bg-[#fbbf24]/75',
  mint: 'bg-[#34d399]/75',
  blue: 'bg-[#38bdf8]/75',
};

export function BentoGridItem({
  className,
  tone = 'default',
  featuredBeam = false,
  children,
}: BentoGridItemProps) {
  const showTopLine = featuredBeam || tone !== 'default';
  const topLineColor = featuredBeam ? 'bg-[#38bdf8]' : TONE_TOP_BAR[tone];

  return (
    <div
      className={cn(
        'ev-panel relative flex min-w-0 flex-col rounded-2xl p-5 transition-[border-color,background-color] duration-200',
        TONE_ACCENT[tone],
        featuredBeam && 'border-[#38bdf8]/40',
        className
      )}
    >
      {showTopLine && (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-x-4 top-0 h-[2px] rounded-full',
            topLineColor
          )}
        />
      )}
      {children}
    </div>
  );
}
