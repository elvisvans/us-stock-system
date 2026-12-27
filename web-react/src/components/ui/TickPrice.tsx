import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { SlidingNumber, type SlidingNumberProps } from './SlidingNumber';
import { cn } from '../../lib/utils';

export type TickDir = 'up' | 'down' | '';

export const TickFlashContext = createContext<Record<string, TickDir>>({});

export function useTickDir(symbol: string | undefined): TickDir {
  const map = useContext(TickFlashContext);
  if (!symbol) return '';
  return map[String(symbol).toUpperCase()] || '';
}

export function TickPrice({
  symbol,
  value,
  className,
  ...rest
}: SlidingNumberProps & { symbol?: string }) {
  const ctxDir = useTickDir(symbol);
  const prevRef = useRef<number | null>(null);
  const [localDir, setLocalDir] = useState<TickDir>('');
  const [flashKey, setFlashKey] = useState(0);

  useEffect(() => {
    if (value == null || !Number.isFinite(value)) return;
    const prev = prevRef.current;
    prevRef.current = value;
    if (prev == null || prev === value) return;
    setLocalDir(value > prev ? 'up' : 'down');
    setFlashKey((k) => k + 1);
  }, [value]);

  const dir = ctxDir || localDir;

  return (
    <span
      key={flashKey}
      className={cn(
        'inline-flex items-baseline rounded-sm px-0.5',
        dir === 'up' && 'tick-flash-up',
        dir === 'down' && 'tick-flash-down',
        className
      )}
    >
      <SlidingNumber value={value} {...rest} />
    </span>
  );
}
