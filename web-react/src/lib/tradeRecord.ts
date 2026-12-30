import type { TradeRecord } from '../types/trading';

export interface CalcDraft {
  symbol: string;
  engine: string;
  entry: string;
  stop: string;
  shares: string;
  target1r: string;
  target2r: string;
}

export function emptyCalcDraft(): CalcDraft {
  return {
    symbol: '',
    engine: 'VCP_SWING',
    entry: '',
    stop: '',
    shares: '',
    target1r: '',
    target2r: '',
  };
}

export function parsePositiveNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

export function guidePrices(entry: number, stop: number): { target1r: number; target2r: number } | null {
  if (!(entry > stop) || !(stop > 0)) return null;
  const risk = entry - stop;
  return {
    target1r: roundPrice(entry + risk),
    target2r: roundPrice(entry + 2 * risk),
  };
}

export function normalizeTradeRecord(raw: unknown, fallbackId = 1): TradeRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol || '')
    .trim()
    .toUpperCase();
  const entry = parsePositiveNumber(row.entry_price);
  const stop = parsePositiveNumber(row.initial_stop ?? row.current_stop);
  const shares = parsePositiveNumber(row.shares);
  if (!symbol || entry == null || stop == null || shares == null) return null;

  const currentStop = parsePositiveNumber(row.current_stop) ?? stop;
  const guides = guidePrices(entry, stop);
  const target1r = parsePositiveNumber(row.target_1r) ?? guides?.target1r;
  const target2r = parsePositiveNumber(row.target_2r) ?? guides?.target2r;
  const idNum = Number(row.id);

  return {
    id: Number.isFinite(idNum) && idNum > 0 ? idNum : fallbackId,
    symbol,
    engine_type: String(row.engine_type || 'VCP_SWING'),
    bucket: String(row.bucket || 'core_swing'),
    broker: String(row.broker || 'MY ACCOUNT'),
    status: row.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
    setup_grade: String(row.setup_grade || 'A'),
    entry_date: String(row.entry_date || ''),
    exit_date: row.exit_date == null ? null : String(row.exit_date),
    entry_price: entry,
    initial_stop: stop,
    current_stop: currentStop,
    exit_price: parsePositiveNumber(row.exit_price),
    shares: Math.round(shares),
    initial_risk_usd: Number(row.initial_risk_usd) || Math.round(Math.max(0, entry - stop) * shares),
    realized_pnl: Number(row.realized_pnl) || 0,
    return_pct: Number(row.return_pct) || 0,
    r_multiple: Number(row.r_multiple) || 0,
    discipline_ok: row.discipline_ok !== false,
    rule_violation: row.rule_violation ? String(row.rule_violation) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    target_1r: target1r,
    target_2r: target2r,
  };
}

export function loadTradeRecords(raw: string | null): TradeRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row, idx) => normalizeTradeRecord(row, idx + 1))
      .filter((row): row is TradeRecord => row != null);
  } catch {
    return [];
  }
}
