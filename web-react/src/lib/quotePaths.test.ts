import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function readSrc(rel: string) {
  return readFileSync(resolve(root, rel), 'utf8');
}

describe('live quote code paths stay wired', () => {
  it('keeps Finnhub websocket, REST fallback, and published 20-second slots', () => {
    const hook = readSrc('hooks/useLiveQuoteEngine.ts');
    const pub = readSrc('lib/publicQuotes.ts');
    const live = readSrc('lib/liveQuotes.ts');
    const app = readSrc('App.tsx');

    expect(hook).toContain('FinnhubSocketManager');
    expect(hook).toContain('fetchFinnhubRestQuotes');
    expect(hook).toContain('fetchWorkerQuotes');
    expect(hook).toContain('fetchPublishedQuoteSnapshot');
    expect(pub).toContain('PUBLIC_QUOTE_SLOT_SEC = 20');
    expect(pub).toContain('live-quotes/slots/');
    expect(live).toContain('applyLiveQuotesToData');
    expect(app).toContain('useLiveQuoteEngine');
    expect(app).toContain('applyLiveQuotesToData');
  });

  it('keeps RS and daily turnover prominent on curated cards', () => {
    const overview = readSrc('components/OverviewTab.tsx');
    expect(overview).toContain('RS {rsRank}');
    expect(overview).toContain("tr(lang, '日成交額', 'ADV')");
    expect(overview).toContain('TickPrice');
  });
});
