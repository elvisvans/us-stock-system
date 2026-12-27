export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_CAP_MS = 30000;

/** Exponential backoff: 1s, 2s, 4s, … capped at 30s. Attempt is 0-based. */
export function nextBackoffMs(
  attempt: number,
  baseMs: number = BACKOFF_BASE_MS,
  capMs: number = BACKOFF_CAP_MS
): number {
  const n = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  const base = Number.isFinite(baseMs) && baseMs > 0 ? baseMs : BACKOFF_BASE_MS;
  const cap = Number.isFinite(capMs) && capMs > 0 ? capMs : BACKOFF_CAP_MS;
  const raw = base * 2 ** Math.min(n, 16);
  return Math.min(cap, raw);
}
