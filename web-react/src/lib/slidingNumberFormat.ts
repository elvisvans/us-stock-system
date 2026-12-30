export interface SlidingNumberFormatOptions {
  decimals?: number;
  prefix?: string;
  suffix?: string;
  showSign?: boolean;
  useGrouping?: boolean;
}

export interface SlidingNumberFormatResult {
  sign: string;
  prefix: string;
  suffix: string;
  formatted: string;
  text: string;
}

export function formatSlidingNumber(
  value: number | null | undefined,
  opts: SlidingNumberFormatOptions = {}
): SlidingNumberFormatResult | null {
  if (value == null || !Number.isFinite(value)) return null;

  const decimals = opts.decimals ?? 2;
  const prefix = opts.prefix ?? '';
  const suffix = opts.suffix ?? '';
  const showSign = Boolean(opts.showSign);
  const useGrouping = opts.useGrouping !== false;

  const sign = value < 0 ? '-' : showSign && value > 0 ? '+' : '';
  const abs = Math.abs(value);
  const formatted = useGrouping
    ? abs.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : abs.toFixed(decimals);

  return {
    sign,
    prefix,
    suffix,
    formatted,
    text: `${sign}${prefix}${formatted}${suffix}`,
  };
}
