import { describe, expect, it } from 'vitest';
import { formatSlidingNumber } from './slidingNumberFormat';
import { layoutSpring, motionDuration } from './uiMotion';

describe('formatSlidingNumber', () => {
  it('formats live prices with grouping and fixed decimals', () => {
    expect(formatSlidingNumber(1234.5, { prefix: '$', decimals: 2 })?.text).toBe('$1,234.50');
  });

  it('adds an explicit plus for percent changes when asked', () => {
    expect(formatSlidingNumber(1.2, { showSign: true, suffix: '%', decimals: 2 })?.text).toBe('+1.20%');
    expect(formatSlidingNumber(-0.54, { showSign: true, suffix: '%', decimals: 2 })?.text).toBe('-0.54%');
  });

  it('returns null for missing or non-finite values', () => {
    expect(formatSlidingNumber(null)).toBeNull();
    expect(formatSlidingNumber(Number.NaN)).toBeNull();
  });
});

describe('uiMotion reduced-motion helpers', () => {
  it('collapses durations and layout springs when motion is reduced', () => {
    expect(motionDuration(true, 0.2)).toBe(0);
    expect(motionDuration(false, 0.2)).toBe(0.2);
    expect(layoutSpring(true)).toEqual({ duration: 0 });
    expect(layoutSpring(false)).toMatchObject({ type: 'spring' });
  });
});
