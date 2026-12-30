import { describe, expect, it } from 'vitest';
import { buildSectorLookup, resolveSectorLabel } from './sectorLabel';
import type { TerminalData } from '../types/trading';

const data = {
  manifest: null,
  etf_scan: {
    rankings: [
      { symbol: 'XLC', name: '通訊服務 (SPDR)' },
      { symbol: 'SMH', name: '半導體 (VanEck)' },
      { symbol: 'CIBR', name: '網路安全' },
      { symbol: 'IHI', name: '美國醫療設備' },
    ],
  },
  vcp_scan: {
    candidates: [
      { symbol: 'SPOT', sector_etf: 'XLC', broad_sector: 'XLC' },
      { symbol: 'SYNA', sector_etf: 'SMH', broad_sector: 'XLK' },
      { symbol: 'ZZZZ', sector_etf: 'MKT', broad_sector: 'SPY' },
    ],
  },
  smallcap_scan: null,
  buy_opportunities: {
    top_picks: [
      { symbol: 'APWC', engine_type: 'SMALLCAP_INTRA', sector_tag: 'SEC:LOW', name: 'Asia Pacific Wire' },
      { symbol: 'IHI', engine_type: 'ETF_DEEMER', sector_tag: 'Industry Theme', name: '美國醫療設備' },
      { symbol: 'SPOT', engine_type: 'PULLBACK_RECLAIM', sector_tag: 'XLC ★', name: 'Spotify' },
    ],
  },
  macro_desk: null,
  signal_ledger: null,
  scan_history: [],
  dataSourceLabel: 'test',
} as TerminalData;

describe('resolveSectorLabel', () => {
  const lookup = buildSectorLookup(data);

  it('uses the mapped sector ETF name for a stock', () => {
    const label = resolveSectorLabel('zh', lookup, {
      symbol: 'SPOT',
      engineType: 'PULLBACK_RECLAIM',
      sectorTag: 'XLC ★',
    });
    expect(label.known).toBe(true);
    expect(label.text).toContain('通訊服務');
    expect(label.text).toContain('XLC');
  });

  it('uses the ETF pick name as the sector', () => {
    const label = resolveSectorLabel('zh', lookup, {
      symbol: 'IHI',
      engineType: 'ETF_DEEMER',
      sectorTag: 'Industry Theme',
      name: '美國醫療設備',
    });
    expect(label.known).toBe(true);
    expect(label.text).toContain('美國醫療設備');
  });

  it('does not treat SEC dilution tags as a sector', () => {
    const label = resolveSectorLabel('zh', lookup, {
      symbol: 'NOSUCH',
      engineType: 'SMALLCAP_INTRA',
      sectorTag: 'SEC:LOW',
      name: 'Unknown Co',
    });
    expect(label.known).toBe(false);
    expect(label.text).toBe('未標示板塊');
  });

  it('uses a stored public sector when the scan only has a market placeholder', () => {
    const label = resolveSectorLabel('zh', lookup, {
      symbol: 'OKTA',
      sectorEtf: 'MKT',
      broadSector: 'SPY',
      sectorName: 'Technology',
      industry: 'Software - Infrastructure',
    });
    expect(label.known).toBe(true);
    expect(label.text).toContain('科技');
    expect(label.text).toContain('Software - Infrastructure');
  });

  it('shows an empty state when the scan only has a market placeholder', () => {
    const label = resolveSectorLabel('en', lookup, {
      symbol: 'ZZZZ',
      sectorEtf: 'MKT',
      broadSector: 'SPY',
    });
    expect(label.known).toBe(false);
    expect(label.text).toBe('Sector not listed');
  });
});
