import type { UsMarketSessionCode } from './marketSession';

export type QuoteMode =
  | 'finnhub_live'
  | 'extended_poll'
  | 'fallback_poll'
  | 'awaiting_key'
  | 'reconnecting'
  | 'paused'
  | 'offline';

export interface QuoteStatusInput {
  session: UsMarketSessionCode;
  hasFinnhubKey: boolean;
  hasWorkerUrl: boolean;
  wsState: 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';
  tabHidden: boolean;
  online: boolean;
}

export interface QuoteStatusView {
  mode: QuoteMode;
  labelZh: string;
  labelEn: string;
}

export function resolveQuoteStatus(input: QuoteStatusInput): QuoteStatusView {
  if (!input.online) {
    return { mode: 'offline', labelZh: '離線 · 維持上次價格', labelEn: 'Offline · last prices held' };
  }
  if (input.tabHidden) {
    return { mode: 'paused', labelZh: '分頁暫停 · 報價已暫停', labelEn: 'Tab paused · quotes paused' };
  }
  if (input.session === 'REGULAR' && input.hasFinnhubKey) {
    if (input.wsState === 'open') {
      return { mode: 'finnhub_live', labelZh: '盤中即時 · Finnhub', labelEn: 'Regular hours · Finnhub live' };
    }
    return { mode: 'reconnecting', labelZh: '重新連線中', labelEn: 'Reconnecting' };
  }
  if (
    input.session === 'PRE' ||
    input.session === 'POST' ||
    input.session === 'OVERNIGHT' ||
    input.session === 'CLOSED'
  ) {
    if (input.hasWorkerUrl || input.hasFinnhubKey) {
      return {
        mode: 'extended_poll',
        labelZh: '盤前/盤後自動補抓',
        labelEn: 'Pre/after-hours auto refresh',
      };
    }
  }
  if (!input.hasFinnhubKey) {
    return {
      mode: 'awaiting_key',
      labelZh: '等待設定 Finnhub Key',
      labelEn: 'Waiting for Finnhub key',
    };
  }
  if (input.hasWorkerUrl) {
    return { mode: 'fallback_poll', labelZh: '備援補抓 · Worker', labelEn: 'Fallback poll · Worker' };
  }
  return {
    mode: 'awaiting_key',
    labelZh: '等待設定 Finnhub Key',
    labelEn: 'Waiting for Finnhub key',
  };
}
