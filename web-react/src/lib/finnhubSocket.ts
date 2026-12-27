import { nextBackoffMs } from './reconnectBackoff';
import { sanitizeFinnhubKey } from './quoteSettings';
import { FINNHUB_WS_SYMBOL_CAP, normalizeUsSymbol } from './symbolPriority';

export type FinnhubSocketState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface FinnhubTradeTick {
  symbol: string;
  price: number;
  asOfMs: number;
  volume: number;
}

export interface FinnhubSocketHandlers {
  onTick: (tick: FinnhubTradeTick) => void;
  onState: (state: FinnhubSocketState) => void;
}

type SocketLike = {
  readyState: number;
  send: (data: string) => void;
  close: () => void;
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
};

export type SocketFactory = (url: string) => SocketLike;

const OPEN = 1;

function defaultFactory(url: string): SocketLike {
  return new WebSocket(url) as unknown as SocketLike;
}

export function parseFinnhubTradeMessage(raw: unknown): FinnhubTradeTick[] {
  let payload: any = raw;
  if (typeof raw === 'string') {
    try {
      payload = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!payload || payload.type !== 'trade' || !Array.isArray(payload.data)) return [];
  const ticks: FinnhubTradeTick[] = [];
  for (const row of payload.data) {
    const symbol = normalizeUsSymbol(row?.s);
    const price = Number(row?.p);
    const asOfMs = Number(row?.t);
    if (!symbol || !(price > 0) || !Number.isFinite(asOfMs) || asOfMs <= 0) continue;
    ticks.push({
      symbol,
      price,
      asOfMs,
      volume: Number(row?.v) || 0,
    });
  }
  return ticks;
}

/**
 * Single Finnhub trade socket. Enforces the 50-symbol free-tier cap, resubscribes
 * on symbol-set changes, and reconnects with exponential backoff. Pause closes
 * the socket so hidden/offline tabs never leak duplicate connections.
 */
export class FinnhubSocketManager {
  private factory: SocketFactory;
  private handlers: FinnhubSocketHandlers;
  private key = '';
  private wanted = new Set<string>();
  private subscribed = new Set<string>();
  private socket: SocketLike | null = null;
  private state: FinnhubSocketState = 'idle';
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private paused = false;
  private destroyed = false;

  constructor(handlers: FinnhubSocketHandlers, factory: SocketFactory = defaultFactory) {
    this.handlers = handlers;
    this.factory = factory;
  }

  getState(): FinnhubSocketState {
    return this.state;
  }

  getSubscribed(): string[] {
    return Array.from(this.subscribed);
  }

  setApiKey(raw: string) {
    const next = sanitizeFinnhubKey(raw);
    if (next === this.key) return;
    this.key = next;
    this.hardReset();
    if (this.key && !this.paused && !this.destroyed) this.connect();
  }

  setSymbols(symbols: string[]) {
    const next = new Set<string>();
    for (const raw of symbols) {
      const sym = normalizeUsSymbol(raw);
      if (!sym) continue;
      next.add(sym);
      if (next.size >= FINNHUB_WS_SYMBOL_CAP) break;
    }
    this.wanted = next;
    if (this.state === 'open') this.syncSubscriptions();
  }

  pause() {
    this.paused = true;
    this.clearReconnect();
    this.closeSocket();
    this.setState('closed');
  }

  resume() {
    if (this.destroyed) return;
    this.paused = false;
    if (this.key) this.connect();
  }

  destroy() {
    this.destroyed = true;
    this.paused = true;
    this.clearReconnect();
    this.closeSocket();
    this.setState('closed');
  }

  private setState(state: FinnhubSocketState) {
    if (this.state === state) return;
    this.state = state;
    this.handlers.onState(state);
  }

  private hardReset() {
    this.clearReconnect();
    this.closeSocket();
    this.subscribed.clear();
    this.attempt = 0;
    this.setState(this.key ? 'closed' : 'idle');
  }

  private connect() {
    if (this.destroyed || this.paused || !this.key) return;
    if (this.socket && (this.socket.readyState === OPEN || this.socket.readyState === 0)) {
      return;
    }
    this.closeSocket();
    const gen = ++this.generation;
    this.setState(this.attempt > 0 ? 'reconnecting' : 'connecting');
    let socket: SocketLike;
    try {
      socket = this.factory(`wss://ws.finnhub.io?token=${encodeURIComponent(this.key)}`);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (gen !== this.generation || this.socket !== socket) return;
      this.attempt = 0;
      this.subscribed.clear();
      this.setState('open');
      this.syncSubscriptions();
    };
    socket.onmessage = (ev) => {
      if (gen !== this.generation || this.socket !== socket) return;
      const ticks = parseFinnhubTradeMessage(ev?.data);
      for (const tick of ticks) this.handlers.onTick(tick);
    };
    socket.onerror = () => {
      if (gen !== this.generation || this.socket !== socket) return;
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    };
    socket.onclose = () => {
      if (gen !== this.generation) return;
      if (this.socket === socket) this.socket = null;
      this.subscribed.clear();
      if (this.destroyed || this.paused || !this.key) {
        this.setState('closed');
        return;
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.destroyed || this.paused || !this.key) return;
    this.setState('reconnecting');
    this.clearReconnect();
    const wait = nextBackoffMs(this.attempt);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, wait);
  }

  private syncSubscriptions() {
    const socket = this.socket;
    if (!socket || socket.readyState !== OPEN) return;
    for (const sym of Array.from(this.subscribed)) {
      if (!this.wanted.has(sym)) {
        this.send({ type: 'unsubscribe', symbol: sym });
        this.subscribed.delete(sym);
      }
    }
    for (const sym of this.wanted) {
      if (!this.subscribed.has(sym) && this.subscribed.size < FINNHUB_WS_SYMBOL_CAP) {
        this.send({ type: 'subscribe', symbol: sym });
        this.subscribed.add(sym);
      }
    }
  }

  private send(msg: { type: string; symbol: string }) {
    try {
      this.socket?.send(JSON.stringify(msg));
    } catch {
      /* socket may already be closing */
    }
  }

  private closeSocket() {
    const socket = this.socket;
    this.socket = null;
    this.generation += 1;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      /* ignore */
    }
  }

  private clearReconnect() {
    if (this.reconnectTimer != null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
