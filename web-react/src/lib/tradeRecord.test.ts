import { describe, expect, it } from 'vitest';
import { guidePrices, loadTradeRecords, normalizeTradeRecord } from './tradeRecord';

describe('trade records', () => {
  it('computes 1R and 2R guides from entry and stop', () => {
    expect(guidePrices(10, 9)).toEqual({ target1r: 11, target2r: 12 });
  });

  it('opens an older saved record that has no 1R/2R fields', () => {
    const record = normalizeTradeRecord({
      id: 7,
      symbol: 'nvda',
      engine_type: 'VCP_SWING',
      bucket: 'core_swing',
      broker: 'MY ACCOUNT',
      status: 'OPEN',
      setup_grade: 'A',
      entry_date: '2026-12-01',
      entry_price: 100,
      initial_stop: 95,
      current_stop: 95,
      shares: 12,
      initial_risk_usd: 60,
      realized_pnl: 0,
      return_pct: 0,
      r_multiple: 0,
      discipline_ok: true,
    });
    expect(record).not.toBeNull();
    expect(record?.symbol).toBe('NVDA');
    expect(record?.shares).toBe(12);
    expect(record?.entry_price).toBe(100);
    expect(record?.initial_stop).toBe(95);
    expect(record?.target_1r).toBe(105);
    expect(record?.target_2r).toBe(110);
  });

  it('keeps user-edited 1R and 2R values from storage', () => {
    const [record] = loadTradeRecords(
      JSON.stringify([
        {
          id: 1,
          symbol: 'SPOT',
          entry_price: 620,
          initial_stop: 610,
          current_stop: 610,
          shares: 8,
          target_1r: 631.5,
          target_2r: 640,
        },
      ])
    );
    expect(record.target_1r).toBe(631.5);
    expect(record.target_2r).toBe(640);
  });
});
