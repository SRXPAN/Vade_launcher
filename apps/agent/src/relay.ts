/**
 * Outgoing connection to the cloud relay. The agent only keeps it open (free protocol pings) and sends
 * nothing until the admin app opens a channel; every channel then goes through the usual club key handshake
 * of AgentServer. The relay sees hashed MACs and ciphertext only.
 */
import WebSocket from 'ws';
import {
  DEFAULT_RELAY_URL,
  parseRelayToAgent,
  RELAY_CLOSE_LIMIT,
  RELAY_CLOSE_REPLACED,
  RELAY_MAX_IDS,
  relaySocketUrl,
  sanitizeRelayUrl,
  type AgentConfigPayload,
  type AgentToRelay,
  type RelaySettings,
} from '@vade/protocol';
import { relayAgentId, relayRoom } from '@vade/protocol/auth';
import { createAgentChannel, parseCloseCode, type RelayChannel, type VirtualSocket } from '@vade/protocol/node';
import { collectActiveLanInfo } from './discovery';

/** Older admin apps send no relay section (or have no address): the one of agent.json. Empty = no relay. */
export function effectiveRelay(cfg: AgentConfigPayload | null, fileUrl?: string): RelaySettings {
  const url = sanitizeRelayUrl(cfg?.relay?.url) ?? sanitizeRelayUrl(fileUrl) ?? DEFAULT_RELAY_URL;
  return { enabled: cfg?.relay?.enabled !== false, url };
}

export interface RelayClientOptions {
  clubKey: string;
  version: string;
  settings: RelaySettings;
  attach: (sock: VirtualSocket) => void;
  log: (msg: string) => void;
  macs?: () => string[];
  pingMs?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  /** Wait after "the daily limit is spent": every refused attempt still costs a Cloudflare request */
  limitDelayMs?: number;
}

const MAX_CHANNELS = 16;
/** A connection that lived this long was a good one. */
const STABLE_MS = 10 * 60_000;
const FLAP_MAX_MS = 30 * 60_000;
const REPLACED_MAX_MS = 4 * 3600_000;

export class RelayClient {
  private settings: RelaySettings;
  private ws: WebSocket | null = null;
  private readonly channels = new Map<string, RelayChannel>();
  private stopped = true;
  /** Attempts in a row that did not connect (they cost nothing at Cloudflare) */
  private failures = 0;
  /** Connections in a row that opened and soon broke (each one costs a request) */
  private flaps = 0;
  /** How often another agent took over all our ids */
  private replaced = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private lastState = '';
  private readonly t: { ping: number; min: number; max: number; limit: number };

  constructor(private readonly o: RelayClientOptions) {
    this.settings = o.settings;
    this.t = { ping: o.pingMs ?? 30_000, min: o.minDelayMs ?? 5000, max: o.maxDelayMs ?? 300_000, limit: o.limitDelayMs ?? 30 * 60_000 };
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.drop();
  }

  /** New settings from the admin app: reconnects only when something changed. */
  configure(next: RelaySettings): void {
    if (next.enabled === this.settings.enabled && next.url === this.settings.url) return;
    this.settings = next;
    if (this.stopped) return;
    this.drop();
    this.failures = 0;
    this.flaps = 0;
    this.replaced = 0;
    this.connect();
  }

  private drop(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    this.ws = null;
    this.closeChannels();
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    ws?.terminate();
  }

  private ids(): string[] {
    const macs = (this.o.macs ?? (() => collectActiveLanInfo().macs))();
    const ids = macs.map((m) => relayAgentId(this.o.clubKey, m)).filter((x): x is string => x !== null);
    return [...new Set(ids)].slice(0, RELAY_MAX_IDS);
  }

  private connect(): void {
    this.retryTimer = null;
    const { enabled, url } = this.settings;
    if (this.stopped || !enabled || !url || !this.o.clubKey) return;
    const ids = this.ids();
    if (ids.length === 0) return this.retry(this.t.min * 6); // no network yet
    let ws: WebSocket;
    try {
      ws = new WebSocket(relaySocketUrl(url, relayRoom(this.o.clubKey), { role: 'agent', ids, v: this.o.version }), {
        handshakeTimeout: 10_000,
        perMessageDeflate: false,
      });
    } catch {
      return this.retry(this.t.max);
    }
    this.ws = ws;
    let openedAt = 0;
    let missed = 0;
    let limited = false;

    ws.on('open', () => {
      openedAt = Date.now();
      this.note('Хмарний міст: підключено (резервний зв\'язок)');
      this.pingTimer = setInterval(() => {
        if (++missed > 2) return ws.terminate();
        // Another adapter came up (Wi-Fi -> cable): register under the new MACs too.
        const now = this.ids();
        if (now.some((id) => !ids.includes(id)) && Date.now() - openedAt > 60_000) return ws.terminate();
        ws.ping();
      }, this.t.ping);
    });
    ws.on('pong', () => (missed = 0));
    ws.on('unexpected-response', (_req, res) => {
      limited = res.statusCode === 429;
      ws.terminate();
    });
    ws.on('error', () => undefined);
    ws.on('message', (raw) => {
      if (this.ws === ws) this.onMessage(ws, raw.toString());
    });
    ws.on('close', (code) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.closeChannels();
      if (this.stopped) return;
      const lived = openedAt ? Date.now() - openedAt : 0;
      if (!openedAt) this.failures++;
      else {
        this.failures = 0;
        this.flaps = lived > STABLE_MS ? 0 : this.flaps + 1;
      }
      if (code === RELAY_CLOSE_LIMIT || limited) {
        this.note('Хмарний міст: добовий ліміт вичерпано, спроба пізніше');
        return this.retry(this.t.limit);
      }
      this.note('Хмарний міст: немає зв\'язку');
      if (code === RELAY_CLOSE_REPLACED) return this.retry(Math.min(this.t.max * 2 ** Math.min(this.replaced++, 10), REPLACED_MAX_MS));
      const step = (n: number, max: number) => Math.min(this.t.min * 2 ** Math.min(Math.max(n - 1, 0), 12), max);
      this.retry(Math.max(step(this.failures, this.t.max), step(this.flaps, FLAP_MAX_MS)));
    });
  }

  /** ±20 % jitter, so the whole club does not reconnect in the same second. */
  private retry(ms: number): void {
    this.retryTimer = setTimeout(() => this.connect(), ms * (0.8 + Math.random() * 0.4));
    this.retryTimer.unref?.();
  }

  private note(msg: string): void {
    if (msg === this.lastState) return;
    this.lastState = msg;
    this.o.log(msg);
  }

  private closeChannels(prefix = ''): void {
    for (const [ch, c] of [...this.channels]) {
      if (!ch.startsWith(prefix)) continue;
      this.channels.delete(ch);
      c.sock.remoteClose();
    }
  }

  private onMessage(ws: WebSocket, raw: string): void {
    const m = parseRelayToAgent(raw);
    if (!m) return;
    const { ch } = m;
    if (m.t === 'data') {
      this.channels.get(ch)?.onData(m.d);
      return;
    }
    if (m.t === 'close') {
      if (ch.endsWith('/*')) return this.closeChannels(ch.slice(0, -1));
      const c = this.channels.get(ch);
      this.channels.delete(ch);
      c?.sock.remoteClose(parseCloseCode(m.d));
      return;
    }
    if (this.channels.has(ch)) return;
    const send = (e: AgentToRelay) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(e));
    };
    const channel =
      this.channels.size < MAX_CHANNELS
        ? createAgentChannel(this.o.clubKey, m.d, {
            data: (d, low) => send({ t: 'data', ch, d, ...(low ? { p: 1 as const } : {}) }),
            close: (code) => {
              this.channels.delete(ch);
              send({ t: 'close', ch, ...(code ? { d: String(code) } : {}) });
            },
          })
        : null;
    if (!channel) return send({ t: 'close', ch });
    this.channels.set(ch, channel);
    this.o.attach(channel.sock);
  }
}
