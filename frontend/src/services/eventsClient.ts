/**
 * Client for /ws/factory-events (docs/API_CONTRACTS.md §5). Authenticates with a single-use ticket from
 * POST /api/auth/ws-ticket when `getTicket` is supplied (keeps the JWT out of URLs and access logs), and falls
 * back to the legacy `?token=<JWT>` (accepted in development only) if no ticket can be obtained.
 * - Exponential backoff reconnect with jitter (1 s → 30 s).
 * - Sends {"type":"ping"} every 20 s; a socket silent for > 45 s is treated as stale and recycled.
 * - Tracks the last applied eventId; after a reconnect it catches up with GET /api/events?sinceEventId=
 *   before resuming live delivery. Duplicate eventIds are dropped.
 */
import type { DomainEvent } from '@/types/contracts';

export type EventsConnectionState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'stale' | 'closed';

export interface EventsClientStatus {
  state: EventsConnectionState;
  /** ms epoch of the last message received (any type). */
  lastMessageAt: number | null;
  /** ms epoch since when the connection has not been live (null while live). */
  downSince: number | null;
  attempt: number;
  lastEventId: string | null;
}

export interface EventsClientOptions {
  url: (token: string) => string;
  /** Optional: fetch a single-use WebSocket ticket; null/throw = fall back to `url(token)`. */
  getTicket?: () => Promise<string | null>;
  /** URL for a ticket (required with getTicket). */
  ticketUrl?: (ticket: string) => string;
  getToken: () => string | null;
  /** Catch-up fetch (GET /api/events?sinceEventId=). */
  fetchSince: (sinceEventId: string) => Promise<DomainEvent[]>;
  onEvent: (e: DomainEvent) => void;
  /** Called when a gap could not be closed (catch-up failed or was truncated): refetch everything. */
  onResync: () => void;
  onStatus?: (s: EventsClientStatus) => void;
  WebSocketImpl?: typeof WebSocket;
  pingIntervalMs?: number;
  staleAfterMs?: number;
  /** Reconnecting for longer than this marks the data stale. */
  staleDownMs?: number;
  maxBackoffMs?: number;
  now?: () => number;
}

const CATCH_UP_LIMIT = 200;

export function defaultEventsUrl(token: string): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const configured = (env?.VITE_WS_BASE_URL ?? '').replace(/\/+$/, '');
  let base = configured;
  if (!base) {
    const apiBase = (env?.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
    if (apiBase) base = apiBase.replace(/^http/, 'ws');
    else base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  }
  return `${base}/ws/factory-events?token=${encodeURIComponent(token)}`;
}

export function defaultEventsTicketUrl(ticket: string): string {
  return defaultEventsUrl('').replace(/\?token=$/, `?ticket=${encodeURIComponent(ticket)}`);
}

export class FactoryEventsClient {
  private ws: WebSocket | null = null;
  private opts: Required<Omit<EventsClientOptions, 'onStatus' | 'getTicket' | 'ticketUrl'>> &
    Pick<EventsClientOptions, 'onStatus' | 'getTicket' | 'ticketUrl'>;
  private status: EventsClientStatus = { state: 'idle', lastMessageAt: null, downSince: null, attempt: 0, lastEventId: null };
  private seen = new Set<string>();
  private seenOrder: string[] = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = true;
  private catchingUp = false;
  private buffered: DomainEvent[] = [];
  private hadConnection = false;

  constructor(options: EventsClientOptions) {
    this.opts = {
      WebSocketImpl: globalThis.WebSocket,
      pingIntervalMs: 20_000,
      staleAfterMs: 45_000,
      staleDownMs: 15_000,
      maxBackoffMs: 30_000,
      now: () => Date.now(),
      ...options,
    } as typeof this.opts;
  }

  getStatus(): EventsClientStatus {
    return this.status;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.clearTimers();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
      try {
        ws.close(1000, 'client stop');
      } catch {
        /* ignore */
      }
    }
    this.setStatus({ state: 'closed' });
  }

  private setStatus(patch: Partial<EventsClientStatus>) {
    const prevLive = this.status.state === 'live';
    this.status = { ...this.status, ...patch };
    if (patch.state && patch.state !== 'live' && prevLive) this.status.downSince = this.opts.now();
    if (patch.state === 'live') this.status.downSince = null;
    this.opts.onStatus?.(this.status);
  }

  private clearTimers() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.reconnectTimer = null;
    this.pingTimer = null;
  }

  private connect() {
    if (this.stopped) return;
    const token = this.opts.getToken();
    if (!token) {
      this.setStatus({ state: 'closed' });
      return;
    }
    this.setStatus({ state: this.hadConnection ? 'reconnecting' : 'connecting', downSince: this.status.downSince ?? this.opts.now() });
    const { getTicket, ticketUrl } = this.opts;
    if (getTicket && ticketUrl) {
      // a fresh ticket per (re)connect; tickets are single-use and short-lived
      getTicket()
        .catch(() => null)
        .then((ticket) => {
          if (this.stopped || this.ws) return;
          this.open(ticket ? ticketUrl(ticket) : this.opts.url(token));
        });
      return;
    }
    this.open(this.opts.url(token));
  }

  private open(url: string) {
    let ws: WebSocket;
    try {
      ws = new this.opts.WebSocketImpl(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.status.attempt = 0;
      this.status.lastMessageAt = this.opts.now();
      this.startPing();
    };
    ws.onmessage = (msg) => this.handleMessage(msg.data);
    ws.onerror = () => {
      /* onclose follows */
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    const attempt = this.status.attempt + 1;
    const base = Math.min(this.opts.maxBackoffMs, 1000 * 2 ** (attempt - 1));
    const delay = Math.round(base * (0.75 + Math.random() * 0.5));
    const now = this.opts.now();
    const downSince = this.status.downSince ?? now;
    const state: EventsConnectionState = now - downSince > this.opts.staleDownMs ? 'stale' : 'reconnecting';
    this.setStatus({ state, attempt, downSince });
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private startPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== 1) return;
      const silentFor = this.opts.now() - (this.status.lastMessageAt ?? 0);
      if (silentFor > this.opts.staleAfterMs) {
        // Half-open socket: mark stale and recycle.
        this.setStatus({ state: 'stale' });
        try {
          ws.close(4000, 'heartbeat timeout');
        } catch {
          /* ignore */
        }
        return;
      }
      try {
        ws.send(JSON.stringify({ type: 'ping' }));
      } catch {
        /* ignore */
      }
    }, this.opts.pingIntervalMs);
  }

  /** Visible for tests. */
  handleMessage(raw: unknown) {
    this.status.lastMessageAt = this.opts.now();
    let msg: unknown;
    try {
      msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const type = (msg as { type?: string }).type;
    if (type === 'pong') {
      if (this.status.state === 'stale' && !this.catchingUp) this.setStatus({ state: 'live' });
      return;
    }
    if (type === 'hello') {
      const serverLast = (msg as { lastEventId?: string | null }).lastEventId ?? null;
      void this.onHello(serverLast);
      return;
    }
    if (typeof (msg as DomainEvent).eventId === 'string') {
      const e = msg as DomainEvent;
      if (this.catchingUp) this.buffered.push(e);
      else this.deliver(e);
    }
  }

  private async onHello(serverLast: string | null) {
    const ourLast = this.status.lastEventId;
    const reconnect = this.hadConnection;
    this.hadConnection = true;
    if (!reconnect || !ourLast) {
      // First connection: the initial REST queries are the baseline.
      if (!ourLast && serverLast) this.status.lastEventId = serverLast;
      this.setStatus({ state: 'live' });
      return;
    }
    if (serverLast === ourLast) {
      this.setStatus({ state: 'live' });
      return;
    }
    this.catchingUp = true;
    try {
      const missed = await this.opts.fetchSince(ourLast);
      for (const e of missed) this.deliver(e);
      if (missed.length >= CATCH_UP_LIMIT) this.opts.onResync();
    } catch {
      this.opts.onResync();
    } finally {
      this.catchingUp = false;
      const buffered = this.buffered;
      this.buffered = [];
      for (const e of buffered) this.deliver(e);
      if (!this.stopped) this.setStatus({ state: 'live' });
    }
  }

  private deliver(e: DomainEvent) {
    if (this.seen.has(e.eventId)) return;
    this.seen.add(e.eventId);
    this.seenOrder.push(e.eventId);
    if (this.seenOrder.length > 2000) this.seen.delete(this.seenOrder.shift()!);
    this.status.lastEventId = e.eventId;
    try {
      this.opts.onEvent(e);
    } catch (err) {
      console.error('[factory-events] handler failed', err);
    }
  }
}
