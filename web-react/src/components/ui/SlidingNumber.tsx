import { useEffect } from 'react';
import { motion, useReducedMotion, useSpring, useTransform, type MotionValue } from 'motion/react';
import { cn } from '../../lib/utils';
import { formatSlidingNumber, type SlidingNumberFormatOptions } from '../../lib/slidingNumberFormat';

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
    <span className="relative inline-block h-[1.15em] w-[0.62em] overflow-hidden align-baseline">
      <span className="invisible select-none">0</span>
      {Array.from({ length: 10 }, (_, n) => (
        <DigitPlace key={n} mv={spring} number={n} />
      ))}
    </span>
  );
}

export interface SlidingNumberProps extends SlidingNumberFormatOptions {
  value: number | null | undefined;
  className?: string;
}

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
  const formatted = formatSlidingNumber(value, {
    decimals,
    prefix,
    suffix,
    showSign,
    useGrouping,
  });

  if (!formatted) {
    return <span className={cn('tabular-nums', className)}>--</span>;
  }

  if (reduced) {
    return (
      <span className={cn('inline-flex items-baseline tabular-nums', className)}>
        {formatted.text}
      </span>
    );
  }

  const chars = formatted.formatted.split('');

  return (
    <span className={cn('inline-flex items-baseline tabular-nums leading-none', className)}>
      <span className="sr-only">{formatted.text}</span>
      <span aria-hidden="true" className="inline-flex items-baseline">
        {formatted.sign && <span>{formatted.sign}</span>}
        {formatted.prefix && <span>{formatted.prefix}</span>}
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
        {formatted.suffix && <span>{formatted.suffix}</span>}
      </span>
    </span>
  );
}
