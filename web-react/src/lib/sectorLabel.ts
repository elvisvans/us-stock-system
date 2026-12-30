import type { Lang, TerminalData } from '../types/trading';
import { loc, tr } from './i18n';
import sectorFallbacks from '../data/sectorFallbacks.json';

const NON_SECTOR_TAGS = new Set([
  '',
  'US',
  'MKT',
  'SPY',
  'CUSTOM',
  'FINVIZ',
  'UNKNOWN',
  'US SECTOR',
  'INTERNATIONAL',
  'INDUSTRY THEME',
  'BROAD INDEX',
  'FACTOR',
  'COMMODITY & MACRO',
  'TACTICAL LEVERAGED',
]);

const PUBLIC_SECTOR_ZH: Record<string, string> = {
  Technology: '科技',
  Healthcare: '醫療健康',
  Financial: '金融',
  Financials: '金融',
  Industrials: '工業',
  'Consumer Cyclical': '非必需消費',
  'Consumer Defensive': '必需消費',
  Energy: '能源',
  'Basic Materials': '原物料',
  Utilities: '公用事業',
  'Real Estate': '房地產',
  'Communication Services': '通訊服務',
};

export interface SectorLookup {
  etfNames: Record<string, string>;
  bySymbol: Record<
    string,
    { sectorEtf?: string; broadSector?: string; sectorName?: string; industry?: string }
  >;
}

export interface SectorLabel {
  known: boolean;
  etf: string | null;
  name: string | null;
  text: string;
}

type FallbackRow = {
  sector_etf?: string;
  broad_sector?: string;
  sector?: string;
  industry?: string;
  source?: string;
};

const FALLBACKS = (sectorFallbacks as { symbols?: Record<string, FallbackRow> }).symbols || {};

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

function remember(
  bySymbol: SectorLookup['bySymbol'],
  symbolRaw: unknown,
  sectorEtfRaw: unknown,
  broadSectorRaw?: unknown,
  sectorNameRaw?: unknown,
  industryRaw?: unknown
) {
  const symbol = String(symbolRaw || '')
    .trim()
    .toUpperCase();
  if (!symbol) return;
  const sectorEtf = cleanTicker(sectorEtfRaw) || undefined;
  const broadTicker = cleanTicker(broadSectorRaw) || undefined;
  const sectorName = cleanName(sectorNameRaw) || cleanName(broadSectorRaw) || undefined;
  const industry = cleanName(industryRaw) || undefined;
  if (!sectorEtf && !broadTicker && !sectorName && !industry) return;
  const prev = bySymbol[symbol] || {};
  bySymbol[symbol] = {
    sectorEtf: prev.sectorEtf || sectorEtf,
    broadSector: prev.broadSector || broadTicker,
    sectorName: prev.sectorName || sectorName,
    industry: prev.industry || industry,
  };
}

export function buildSectorLookup(data: TerminalData | null | undefined): SectorLookup {
  const etfNames: Record<string, string> = {};
  const bySymbol: SectorLookup['bySymbol'] = {};

  const rankings = Array.isArray(data?.etf_scan?.rankings) ? data!.etf_scan!.rankings : [];
  for (const row of rankings) {
    const symbol = cleanTicker(row?.symbol);
    const name = cleanName(row?.name);
    if (symbol && name) etfNames[symbol] = name;
  }

  for (const [symbol, row] of Object.entries(FALLBACKS)) {
    remember(bySymbol, symbol, row.sector_etf, row.broad_sector, row.sector, row.industry);
  }

  const vcp = data?.vcp_scan || {};
  for (const row of [...(vcp.candidates || []), ...(vcp.pullback_candidates || [])]) {
    remember(bySymbol, row?.symbol, row?.sector_etf, row?.broad_sector, row?.sector_name, row?.industry);
  }

  const bo = data?.buy_opportunities || {};
  for (const list of [bo.top_picks, bo.vcp_buys, bo.pullback_buys, bo.etf_buys, bo.smallcap_buys]) {
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      remember(
        bySymbol,
        row?.symbol,
        row?.sector_etf || row?.sector_tag,
        row?.broad_sector,
        row?.sector_name,
        row?.industry
      );
    }
  }

  const movers = Array.isArray(data?.smallcap_scan?.movers) ? data!.smallcap_scan!.movers : [];
  for (const row of movers) {
    remember(bySymbol, row?.symbol, row?.sector_etf, row?.broad_sector, row?.sector_name, row?.industry);
  }

  return { etfNames, bySymbol };
}

function localizePublicSector(lang: Lang, sector: string): string {
  if (lang === 'zh' && PUBLIC_SECTOR_ZH[sector]) return PUBLIC_SECTOR_ZH[sector];
  return sector;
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
    sectorName?: string | null;
    industry?: string | null;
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
    cleanTicker(input.broadSector) ||
    cleanTicker(mapped?.broadSector) ||
    null;

  if (!etf && engine === 'ETF_DEEMER') {
    etf = cleanTicker(symbol);
  }

  const mappedName = etf ? cleanName(lookup.etfNames[etf]) : null;
  const pickName = engine === 'ETF_DEEMER' ? cleanName(input.name) : null;
  const etfName = mappedName || pickName;

  if (etf || etfName) {
    const displayName = etfName ? loc(lang, etfName) : null;
    const text =
      displayName && etf && displayName !== etf ? `${displayName} · ${etf}` : displayName || etf || empty.text;
    return {
      known: true,
      etf,
      name: displayName,
      text,
    };
  }

  const sectorName =
    cleanName(input.sectorName) || cleanName(mapped?.sectorName) || cleanName(input.broadSector) || null;
  const industry = cleanName(input.industry) || cleanName(mapped?.industry) || null;
  if (!sectorName && !industry) return empty;

  const displaySector = sectorName ? localizePublicSector(lang, sectorName) : null;
  const text =
    displaySector && industry && displaySector !== industry && sectorName !== industry
      ? `${displaySector} · ${industry}`
      : displaySector || industry || empty.text;

  return {
    known: true,
    etf: null,
    name: displaySector,
    text,
  };
}
