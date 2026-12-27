export const FINNHUB_KEY_STORAGE = 'ev_react_finnhub_key';
export const WORKER_URL_STORAGE = 'ev_react_worker_url';
export const LEGACY_FINNHUB_KEY_STORAGE = 'us_stock_sys_finnhub_key_v1';
export const LEGACY_WORKER_URL_STORAGE = 'us_stock_sys_worker_url_v1';

/** Site-wide free-tier fallback so a fresh browser can stream quotes without setup. */
export const DEFAULT_FINNHUB_KEY = 'dcojp2hr01qi5fv6d2kgdcojp2hr01qi5fv6d2l0';

const FINNHUB_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

export interface QuoteSettings {
  finnhubKey: string;
  customFinnhubKey: string;
  usingDefaultFinnhubKey: boolean;
  workerUrl: string;
}

function readStorage(key: string): string {
  try {
    return String(localStorage.getItem(key) || '');
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* private mode / quota */
  }
}

/** Accept only a compact Finnhub token. Never persist URLs, JSON, or whitespace-padded junk. */
export function sanitizeFinnhubKey(raw: unknown): string {
  const key = String(raw ?? '').trim();
  if (!key) return '';
  if (!FINNHUB_KEY_RE.test(key)) return '';
  return key;
}

/** Accept http(s) worker origins only. Strip trailing slashes. Reject javascript: and credentials-in-URL. */
export function sanitizeWorkerUrl(raw: unknown): string {
  const text = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!text) return '';
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    if (url.username || url.password) return '';
    if (!url.hostname) return '';
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function loadStoredFinnhubKey(): string {
  return (
    sanitizeFinnhubKey(readStorage(FINNHUB_KEY_STORAGE)) ||
    sanitizeFinnhubKey(readStorage(LEGACY_FINNHUB_KEY_STORAGE))
  );
}

export function resolveFinnhubKey(customKey?: unknown): string {
  return sanitizeFinnhubKey(customKey) || DEFAULT_FINNHUB_KEY;
}

function toQuoteSettings(customFinnhubKey: string, workerUrl: string): QuoteSettings {
  const custom = sanitizeFinnhubKey(customFinnhubKey);
  return {
    finnhubKey: resolveFinnhubKey(custom),
    customFinnhubKey: custom,
    usingDefaultFinnhubKey: !custom,
    workerUrl,
  };
}

export function loadQuoteSettings(): QuoteSettings {
  const workerUrl =
    sanitizeWorkerUrl(readStorage(WORKER_URL_STORAGE)) ||
    sanitizeWorkerUrl(readStorage(LEGACY_WORKER_URL_STORAGE));
  return toQuoteSettings(loadStoredFinnhubKey(), workerUrl);
}

export function saveQuoteSettings(next: {
  finnhubKey?: unknown;
  customFinnhubKey?: unknown;
  workerUrl?: unknown;
}): QuoteSettings {
  const customFinnhubKey = sanitizeFinnhubKey(next.customFinnhubKey ?? next.finnhubKey);
  const workerUrl = sanitizeWorkerUrl(next.workerUrl);
  writeStorage(FINNHUB_KEY_STORAGE, customFinnhubKey);
  writeStorage(WORKER_URL_STORAGE, workerUrl);
  return toQuoteSettings(customFinnhubKey, workerUrl);
}

export function clearQuoteSettings(): void {
  writeStorage(FINNHUB_KEY_STORAGE, '');
  writeStorage(WORKER_URL_STORAGE, '');
}
