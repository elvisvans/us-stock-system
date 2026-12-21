import { useEffect } from 'react';
import { motion, useReducedMotion, useSpring, useTransform, type MotionValue } from 'motion/react';
import { cn } from '../../lib/utils';

const SPRING_CONFIG = {
  stiffness: 260,
  damping: 26,
  mass: 0.45,
};

function DigitPlace({ mv, number }: { mv: MotionValue<number>; number: number }) {
  const y = useTransform(mv, (latest) => {
    const placeValue = latest % 10;
    let offset = (10 + number - placeValue) % 10;
    if (offset > 5) offset -= 10;
    return `${offset * 100}%`;
  });

  return (
    <motion.span
      style={{ y }}
      className="absolute inset-0 flex items-center justify-center leading-none"
      aria-hidden="true"
    >
      {number}
    </motion.span>
  );
}

function RollingDigit({ digit }: { digit: number }) {
  const spring = useSpring(digit, SPRING_CONFIG);

  useEffect(() => {
    spring.set(digit);
  }, [digit, spring]);

  return (
    <span className="relative inline-block h-[1.15em] w-[0.64em] overflow-hidden align-baseline">
      <span className="invisible select-none">0</span>
      {Array.from({ length: 10 }, (_, n) => (
        <DigitPlace key={n} mv={spring} number={n} />
      ))}
    </span>
  );
}

export interface SlidingNumberProps {
  value: number | null | undefined;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  showSign?: boolean;
  className?: string;
  useGrouping?: boolean;
}

/**
 * Motion-Primitives Sliding Number–inspired spring odometer roller.
 * Ref: https://motion-primitives.com/docs/sliding-number
 */
export function SlidingNumber({
  value,
  decimals = 2,
  prefix = '',
  suffix = '',
  showSign = false,
  className,
  useGrouping = true,
}: SlidingNumberProps) {
  const reduced = useReducedMotion();

  if (value == null || !Number.isFinite(value)) {
    return <span className={cn('font-mono tabular-nums', className)}>--</span>;
  }

  const sign = value < 0 ? '-' : showSign && value > 0 ? '+' : '';
  const abs = Math.abs(value);
  const formatted = useGrouping
    ? abs.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : abs.toFixed(decimals);

  if (reduced) {
    return (
      <span className={cn('inline-flex items-baseline font-mono tabular-nums', className)}>
        {sign}
        {prefix}
        {formatted}
        {suffix}
      </span>
    );
  }

  const chars = formatted.split('');

  return (
    <span
      className={cn('inline-flex items-baseline font-mono tabular-nums leading-none', className)}
      aria-label={`${sign}${prefix}${formatted}${suffix}`}
    >
      {sign && <span>{sign}</span>}
      {prefix && <span>{prefix}</span>}
      {chars.map((ch, idx) => {
        if (ch >= '0' && ch <= '9') {
          return <RollingDigit key={`d-${chars.length - idx}`} digit={Number(ch)} />;
        }
        return (
          <span key={`s-${idx}`} className="inline-block">
            {ch}
          </span>
        );
      })}
      {suffix && <span>{suffix}</span>}
    </span>
  );
}
