export interface ScreenerSortable {
  symbol?: string | null;
  rs_rank?: unknown;
  vcp_score?: unknown;
}

function toFiniteNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'boolean') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseRsRank(value: unknown): number | null {
  return toFiniteNumber(value);
}

export function parseVcpScore(value: unknown): number | null {
  return toFiniteNumber(value);
}

/**
 * Default 深度選股池 order:
 * RS descending, then vcp_score descending, then ticker ascending.
 * Missing / non-finite RS always sorts after any finite RS.
 */
export function compareScreenerByRsDesc(a: ScreenerSortable, b: ScreenerSortable): number {
  const rsA = parseRsRank(a.rs_rank);
  const rsB = parseRsRank(b.rs_rank);

  if (rsA == null && rsB != null) return 1;
  if (rsA != null && rsB == null) return -1;
  if (rsA != null && rsB != null && rsA !== rsB) return rsB - rsA;

  const scoreA = parseVcpScore(a.vcp_score);
  const scoreB = parseVcpScore(b.vcp_score);
  const scoreRankA = scoreA == null ? Number.NEGATIVE_INFINITY : scoreA;
  const scoreRankB = scoreB == null ? Number.NEGATIVE_INFINITY : scoreB;
  if (scoreRankA !== scoreRankB) return scoreRankB - scoreRankA;

  return String(a.symbol || '').localeCompare(String(b.symbol || ''), 'en', {
    sensitivity: 'base',
  });
}

export function sortScreenerByRsDesc<T extends ScreenerSortable>(rows: readonly T[]): T[] {
  return [...rows].sort(compareScreenerByRsDesc);
}

export function isRsDescending(rows: readonly ScreenerSortable[]): boolean {
  let seenMissing = false;
  let prevRs: number | null = null;

  for (const row of rows) {
    const rs = parseRsRank(row.rs_rank);
    if (rs == null) {
      seenMissing = true;
      continue;
    }
    if (seenMissing) return false;
    if (prevRs != null && rs > prevRs) return false;
    prevRs = rs;
  }
  return true;
}
