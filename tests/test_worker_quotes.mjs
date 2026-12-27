import assert from 'node:assert/strict';
import { parseYahooChartQuote, sanitizeSymbols } from '../cloudflare_worker/worker.js';

function chartPayload({ session, lastClose, regularPrice, prev = 100, lastTime = 1_700_000_100 }) {
  const regular = { start: 1_700_000_000, end: 1_700_023_400 };
  const periods = {
    pre: { start: 1_699_980_400, end: 1_700_000_000 },
    regular,
    post: { start: 1_700_023_400, end: 1_700_037_800 },
  };
  return {
    chart: {
      result: [
        {
          meta: {
            regularMarketPrice: regularPrice,
            chartPreviousClose: prev,
            regularMarketTime: 1_700_000_050,
            currentTradingPeriod: periods,
            regularMarketChangePercent: 1.25,
          },
          timestamp: [lastTime - 60, lastTime],
          indicators: { quote: [{ close: [regularPrice, lastClose] }] },
        },
      ],
    },
  };
}

{
  const syms = sanitizeSymbols(' spy, QQQ, spy, <bad>, NVDA ');
  assert.deepEqual(syms, ['SPY', 'QQQ', 'BAD', 'NVDA']);
}

{
  const parsed = parseYahooChartQuote(
    'SPY',
    chartPayload({ session: 'PRE', lastClose: 101.4, regularPrice: 100.2 }),
    1_699_990_000
  );
  assert.equal(parsed.quote.session, 'PRE');
  assert.equal(parsed.quote.price, 101.4);
  assert.equal(parsed.quote.pre_price, 101.4);
  assert.ok(parsed.quote.change_pct != null);
}

{
  const parsed = parseYahooChartQuote(
    'SPY',
    chartPayload({ session: 'POST', lastClose: 99.1, regularPrice: 100.2 }),
    1_700_030_000
  );
  assert.equal(parsed.quote.session, 'POST');
  assert.equal(parsed.quote.price, 99.1);
  assert.equal(parsed.quote.after_price, 99.1);
}

{
  const parsed = parseYahooChartQuote(
    'SPY',
    chartPayload({ session: 'REGULAR', lastClose: 100.8, regularPrice: 100.5, lastTime: 1_700_000_080 }),
    1_700_000_090
  );
  assert.equal(parsed.quote.session, 'REGULAR');
  assert.equal(parsed.quote.price, 100.8);
}

{
  const parsed = parseYahooChartQuote('SPY', { chart: { result: [] } }, 1);
  assert.equal(parsed.error, 'no_chart_meta');
}

console.log('worker quote parser tests passed');
