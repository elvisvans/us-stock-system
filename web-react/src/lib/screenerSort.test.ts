import { describe, expect, it } from 'vitest';
import {
  compareScreenerByRsDesc,
  isRsDescending,
  parseRsRank,
  sortScreenerByRsDesc,
} from './screenerSort';

describe('screener default RS-descending sort', () => {
  it('sorts finite RS monotonically non-increasing', () => {
    const sorted = sortScreenerByRsDesc([
      { symbol: 'AAA', rs_rank: 81.2, vcp_score: 90 },
      { symbol: 'BBB', rs_rank: 98.6, vcp_score: 40 },
      { symbol: 'CCC', rs_rank: 90.1, vcp_score: 70 },
      { symbol: 'DDD', rs_rank: 90.1, vcp_score: 55 },
    ]);

    expect(sorted.map((row) => row.symbol)).toEqual(['BBB', 'CCC', 'DDD', 'AAA']);
    expect(isRsDescending(sorted)).toBe(true);
    for (let i = 0; i < sorted.length - 1; i += 1) {
      expect(Number(sorted[i].rs_rank)).toBeGreaterThanOrEqual(Number(sorted[i + 1].rs_rank));
    }
  });

  it('places null, undefined, empty, and NaN RS at the bottom', () => {
    const sorted = sortScreenerByRsDesc([
      { symbol: 'MISS', rs_rank: null, vcp_score: 99 },
      { symbol: 'HIGH', rs_rank: 97, vcp_score: 10 },
      { symbol: 'UNDEF', vcp_score: 88 },
      { symbol: 'NAN', rs_rank: Number.NaN, vcp_score: 77 },
      { symbol: 'EMPTY', rs_rank: '', vcp_score: 66 },
      { symbol: 'LOW', rs_rank: 71, vcp_score: 20 },
    ]);

    expect(sorted.map((row) => row.symbol)).toEqual([
      'HIGH',
      'LOW',
      'MISS',
      'UNDEF',
      'NAN',
      'EMPTY',
    ]);
    expect(sorted.slice(0, 2).every((row) => parseRsRank(row.rs_rank) != null)).toBe(true);
    expect(sorted.slice(2).every((row) => parseRsRank(row.rs_rank) == null)).toBe(true);
    expect(isRsDescending(sorted)).toBe(true);
  });

  it('breaks RS ties by vcp_score descending, then ticker ascending', () => {
    const tied = [
      { symbol: 'ZZZ', rs_rank: 90, vcp_score: 50 },
      { symbol: 'AAA', rs_rank: 90, vcp_score: 50 },
      { symbol: 'MMM', rs_rank: 90, vcp_score: 61 },
      { symbol: 'BBB', rs_rank: 90, vcp_score: null },
    ];

    expect(sortScreenerByRsDesc(tied).map((row) => row.symbol)).toEqual([
      'MMM',
      'AAA',
      'ZZZ',
      'BBB',
    ]);
    expect(compareScreenerByRsDesc(tied[1], tied[0])).toBeLessThan(0);
  });

  it('does not mutate the input array', () => {
    const input = [
      { symbol: 'B', rs_rank: 80, vcp_score: 1 },
      { symbol: 'A', rs_rank: 90, vcp_score: 1 },
    ];
    const copy = [...input];
    sortScreenerByRsDesc(input);
    expect(input).toEqual(copy);
  });
});
