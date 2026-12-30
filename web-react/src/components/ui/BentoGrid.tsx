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
  default: 'border-[rgba(36,56,46,0.12)]',
  alert: 'border-[#c2413a]/30',
  caution: 'border-[#a16207]/28',
  mint: 'border-[#178445]/28',
  blue: 'border-[#1f7a45]/30',
};

const TONE_TOP_BAR: Record<NonNullable<BentoGridItemProps['tone']>, string> = {
  default: '',
  alert: 'bg-[#c2413a]/75',
  caution: 'bg-[#a16207]/75',
  mint: 'bg-[#178445]/75',
  blue: 'bg-[#1f7a45]/75',
};

export function BentoGridItem({
  className,
  tone = 'default',
  featuredBeam = false,
  children,
}: BentoGridItemProps) {
  const showTopLine = featuredBeam || tone !== 'default';
  const topLineColor = featuredBeam ? 'bg-[#1f7a45]' : TONE_TOP_BAR[tone];

  return (
    <div
      className={cn(
        'ev-panel relative flex min-w-0 flex-col rounded-[28px] p-5 transition-[border-color,background-color] duration-200',
        TONE_ACCENT[tone],
        featuredBeam && 'border-[#1f7a45]/40',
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
