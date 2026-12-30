import type { Lang, TerminalData } from '../types/trading';
import { loc, tr } from './i18n';

const NON_SECTOR_TAGS = new Set([
  '',
  'US',
  'MKT',
  'SPY',
  'US SECTOR',
  'INTERNATIONAL',
  'INDUSTRY THEME',
  'BROAD INDEX',
  'FACTOR',
  'COMMODITY & MACRO',
  'TACTICAL LEVERAGED',
]);

export interface SectorLookup {
  etfNames: Record<string, string>;
  bySymbol: Record<string, { sectorEtf?: string; broadSector?: string }>;
}

export interface SectorLabel {
  known: boolean;
  etf: string | null;
  name: string | null;
  text: string;
}

function cleanTicker(value: unknown): string | null {
  const raw = String(value || '')
    .replace(/★/g, '')
    .trim()
    .toUpperCase();
  if (!raw || NON_SECTOR_TAGS.has(raw) || raw.startsWith('SEC:')) return null;
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(raw)) return null;
  return raw;
}

function cleanName(value: unknown): string | null {
  const name = String(value || '').trim();
  if (!name) return null;
  if (NON_SECTOR_TAGS.has(name.toUpperCase())) return null;
  if (name.toUpperCase().startsWith('SEC:')) return null;
  return name;
}

export function buildSectorLookup(data: TerminalData | null | undefined): SectorLookup {
  const etfNames: Record<string, string> = {};
  const bySymbol: Record<string, { sectorEtf?: string; broadSector?: string }> = {};

  const rankings = Array.isArray(data?.etf_scan?.rankings) ? data!.etf_scan!.rankings : [];
  for (const row of rankings) {
    const symbol = cleanTicker(row?.symbol);
    const name = cleanName(row?.name);
    if (symbol && name) etfNames[symbol] = name;
  }

  const remember = (symbolRaw: unknown, sectorEtfRaw: unknown, broadSectorRaw?: unknown) => {
    const symbol = String(symbolRaw || '')
      .trim()
      .toUpperCase();
    if (!symbol) return;
    const sectorEtf = cleanTicker(sectorEtfRaw) || undefined;
    const broadSector = cleanTicker(broadSectorRaw) || undefined;
    if (!sectorEtf && !broadSector) return;
    const prev = bySymbol[symbol] || {};
    bySymbol[symbol] = {
      sectorEtf: prev.sectorEtf || sectorEtf,
      broadSector: prev.broadSector || broadSector,
    };
  };

  const vcp = data?.vcp_scan || {};
  for (const row of [...(vcp.candidates || []), ...(vcp.pullback_candidates || [])]) {
    remember(row?.symbol, row?.sector_etf, row?.broad_sector);
  }

  const bo = data?.buy_opportunities || {};
  for (const list of [bo.top_picks, bo.vcp_buys, bo.pullback_buys, bo.etf_buys, bo.smallcap_buys]) {
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      remember(row?.symbol, row?.sector_etf || row?.sector_tag, row?.broad_sector);
    }
  }

  return { etfNames, bySymbol };
}

export function resolveSectorLabel(
  lang: Lang,
  lookup: SectorLookup,
  input: {
    symbol?: string | null;
    engineType?: string | null;
    name?: string | null;
    sectorTag?: string | null;
    sectorEtf?: string | null;
    broadSector?: string | null;
  }
): SectorLabel {
  const empty: SectorLabel = {
    known: false,
    etf: null,
    name: null,
    text: tr(lang, '未標示板塊', 'Sector not listed'),
  };

  const symbol = String(input.symbol || '')
    .trim()
    .toUpperCase();
  const mapped = symbol ? lookup.bySymbol[symbol] : undefined;
  const engine = String(input.engineType || '');

  let etf =
    cleanTicker(input.sectorEtf) ||
    cleanTicker(mapped?.sectorEtf) ||
    cleanTicker(input.sectorTag) ||
    null;

  if (!etf && engine === 'ETF_DEEMER') {
    etf = cleanTicker(symbol);
  }

  const mappedName = etf ? cleanName(lookup.etfNames[etf]) : null;
  const pickName = engine === 'ETF_DEEMER' ? cleanName(input.name) : null;
  const name = mappedName || pickName;

  if (!etf && !name) return empty;

  const displayName = name ? loc(lang, name) : null;
  const text = displayName && etf && displayName !== etf ? `${displayName} · ${etf}` : displayName || etf || empty.text;

  return {
    known: true,
    etf,
    name: displayName,
    text,
  };
}
