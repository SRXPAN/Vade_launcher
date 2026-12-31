/**
 * Admin side of the cloud relay: one WebSocket to the relay Worker, opened only when a PC cannot be
 * reached over the LAN and closed again after a while without channels. Knows nothing about Electron.
 */
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import {
  parseRelayToAdmin,
  RELAY_CLOSE_LIMIT,
  relaySocketUrl,
  type AdminToRelay,
  type RelayAgentInfo,
  type RelaySettings,
  type RelayUsage,
} from '@vade/protocol';
import { relayAgentId, relayRoom } from '@vade/protocol/auth';
import { createAdminChannel, parseCloseCode, type RelayChannel, type VirtualSocket } from '@vade/protocol/node';
import type { RelayStatus } from '../shared/api';

export interface RelayHubOptions {
  getConfig(): RelaySettings & { clubKey: string };
  version: string;
  /** MACs of the PCs in the list, to count the ones on the relay */
  macs(): string[];
  /** Keep the idle connection: some PCs are only reachable this way and will show up as 'join'. Holding costs nothing. */
  hold?(): boolean;
  /** How long "this agent is not on the relay" stays valid before it may cost another connection. */
  absentTtlMs?(mac: string): number;
  idleMs?: number;
  pingMs?: number;
  connectTimeoutMs?: number;
  retryMinMs?: number;
}

const ABSENT_TTL_MS = 10 * 60_000;
const LIMIT_WAIT_MS = 30 * 60_000;
const RETRY_MAX_MS = 5 * 60_000;
const STABLE_MS = 10 * 60_000;

export class RelayHub extends EventEmitter<{ status: [RelayStatus]; join: [string] }> {
  private ws: WebSocket | null = null;
  private dialing: Promise<boolean> | null = null;
  private readonly presence = new Map<string, RelayAgentInfo>();
  private readonly channels = new Map<string, { id: string; chan: RelayChannel }>();
  private readonly absent = new Map<string, { mac: string; until: number }>();
  private usage: RelayUsage | null = null;
  private blockedUntil = 0;
  private limited = false;
  private failures = 0;
  private idleSince = 0;
  private timers: NodeJS.Timeout[] = [];
  private statusTimer: NodeJS.Timeout | null = null;
  private seq = 0;
  private stopped = false;
  private config = '';

  constructor(private readonly o: RelayHubOptions) {
    super();
    this.config = JSON.stringify(o.getConfig());
  }

  enabled(): boolean {
    const c = this.o.getConfig();
    return !this.stopped && c.enabled && !!c.url && !!c.clubKey;
  }

  /** What the relay calls the PC with this MAC. */
  agentId(mac: string): string | null {
    return relayAgentId(this.o.getConfig().clubKey, mac);
  }

  /** An encrypted channel to the agent with this MAC, or null when it is not on the relay (or the relay is not available). */
  async open(mac: string): Promise<VirtualSocket | null> {
    const id = this.agentId(mac);
    if (!id || !this.enabled()) return null;
    if (!this.connected()) {
      if (!this.dialing && ((this.absent.get(id)?.until ?? 0) > Date.now() || this.blockedUntil > Date.now())) return null;
      if (!(await this.dial())) return null;
    }
    if (!this.presence.has(id)) {
      this.absent.set(id, { mac, until: Date.now() + this.ttl(mac) });
      return null;
    }
    this.absent.delete(id);
    return this.openId(id);
  }

  /** Agents on the relay now (empty while not connected). */
  online(): RelayAgentInfo[] {
    return this.connected() ? [...this.presence.values()] : [];
  }

  /** A channel to an agent that is on the relay now. */
  openId(id: string): VirtualSocket | null {
    if (!this.connected() || !this.presence.has(id)) return null;
    const ch = `${Date.now().toString(36)}-${++this.seq}`;
    const send = (e: AdminToRelay) => {
      if (this.connected()) this.ws!.send(JSON.stringify(e));
    };
    const chan = createAdminChannel(this.o.getConfig().clubKey, {
      data: (d) => send({ t: 'data', a: id, ch, d }),
      close: (code) => {
        this.channels.delete(ch);
        send({ t: 'close', a: id, ch, ...(code ? { d: String(code) } : {}) });
      },
    });
    this.channels.set(ch, { id, chan });
    send({ t: 'open', a: id, ch, d: chan.salt });
    return chan.sock;
  }

  /** The PC is being woken: an old "not on the relay" does not count any more. */
  forget(mac: string): void {
    const id = this.agentId(mac);
    if (id) this.absent.delete(id);
  }

  status(): RelayStatus {
    const macs = this.connected() ? this.o.macs() : [];
    const agents = macs.filter((m) => {
      const id = this.agentId(m);
      return id !== null && this.presence.has(id);
    }).length;
    const today = new Date().toISOString().slice(0, 10);
    const usage = this.usage?.day === today ? this.usage : null;
    return { enabled: this.enabled(), connected: this.connected(), agents, limited: this.limited && this.blockedUntil > Date.now(), usage };
  }

  /** Settings or the club key changed. */
  reconfigure(): void {
    const next = JSON.stringify(this.o.getConfig());
    if (next === this.config) return;
    this.config = next;
    this.disconnect();
    this.absent.clear();
    this.usage = null;
    this.limited = false;
    this.blockedUntil = 0;
    this.failures = 0;
    this.changed();
  }

  stop(): void {
    this.stopped = true;
    this.disconnect();
    if (this.statusTimer) clearTimeout(this.statusTimer);
    this.statusTimer = null;
  }

  private connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN && !this.dialing;
  }

  private ttl(mac: string): number {
    return this.o.absentTtlMs?.(mac) ?? ABSENT_TTL_MS;
  }

  /** Resolves true once the relay sent the list of agents. Parallel callers share one connection. */
  private dial(): Promise<boolean> {
    if (this.dialing) return this.dialing;
    const p = this.connect().finally(() => {
      if (this.dialing === p) this.dialing = null;
      this.changed();
    });
    this.dialing = p;
    return p;
  }

  private connect(): Promise<boolean> {
    const { url, clubKey } = this.o.getConfig();
    return new Promise<boolean>((resolve) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(relaySocketUrl(url, relayRoom(clubKey), { role: 'admin', v: this.o.version }), {
          handshakeTimeout: this.o.connectTimeoutMs ?? 8000,
          perMessageDeflate: false,
        });
      } catch {
        this.blockedUntil = Date.now() + RETRY_MAX_MS;
        return resolve(false);
      }
      this.ws = ws;
      let ready = false;
      let readyAt = 0;
      let missed = 0;
      const listTimer = setTimeout(() => ws.terminate(), (this.o.connectTimeoutMs ?? 8000) + 2000);
      ws.on('error', () => undefined);
      ws.on('unexpected-response', (_req, res) => {
        if (res.statusCode === 429) this.block(LIMIT_WAIT_MS, true);
        ws.terminate();
      });
      ws.on('pong', () => (missed = 0));
      ws.on('message', (raw) => {
        if (this.ws !== ws) return;
        const isList = this.onMessage(raw.toString());
        if (ready || !isList) return;
        ready = true;
        readyAt = Date.now();
        clearTimeout(listTimer);
        this.limited = false;
        this.idleSince = Date.now();
        const idleMs = this.o.idleMs ?? 120_000;
        this.timers = [
          setInterval(() => {
            if (++missed > 2) ws.terminate();
            else ws.ping();
          }, this.o.pingMs ?? 30_000),
          setInterval(() => this.checkIdle(idleMs), Math.max(20, idleMs / 8)),
        ];
        for (const t of this.timers) t.unref?.();
        resolve(true);
      });
      ws.on('close', (code) => {
        clearTimeout(listTimer);
        resolve(false);
        if (this.ws !== ws) return;
        this.ws = null;
        if (code === RELAY_CLOSE_LIMIT) this.block(LIMIT_WAIT_MS, true);
        else if (this.blockedUntil <= Date.now()) {
          // Only a connection that lived for a while resets the back-off: a flapping one must not burn requests.
          if (ready && Date.now() - readyAt > STABLE_MS) this.failures = 0;
          else this.block(Math.min((this.o.retryMinMs ?? 15_000) * 2 ** Math.min(this.failures++, 6), RETRY_MAX_MS), false);
        }
        // The answers about missing agents are outdated together with the connection that gave them.
        if (ready) this.absent.clear();
        this.cleanup();
      });
    });
  }

  private block(ms: number, limited: boolean): void {
    this.blockedUntil = Date.now() + ms;
    this.limited = limited;
  }

  private checkIdle(idleMs: number): void {
    if (this.channels.size > 0 || this.o.hold?.()) this.idleSince = Date.now();
    else if (Date.now() - this.idleSince >= idleMs) this.disconnect();
  }

  /** Our own decision to disconnect: what we learned about missing agents stays valid for its time. */
  private disconnect(): void {
    const ws = this.ws;
    this.ws = null;
    this.cleanup();
    ws?.terminate();
  }

  private cleanup(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.presence.clear();
    this.closeChannels(() => true);
    this.changed();
  }

  private closeChannels(match: (id: string) => boolean): void {
    for (const [ch, c] of [...this.channels]) {
      if (!match(c.id)) continue;
      this.channels.delete(ch);
      c.chan.sock.remoteClose();
    }
  }

  /** Returns true for the list of agents, the first message of every connection. */
  private onMessage(raw: string): boolean {
    const m = parseRelayToAdmin(raw);
    if (!m) return false;
    switch (m.t) {
      case 'agents':
        this.presence.clear();
        for (const a of m.list) this.presence.set(a.id, a);
        this.usage = m.usage;
        for (const [id, x] of [...this.absent]) {
          if (this.presence.has(id)) this.joined(id);
          else x.until = Date.now() + this.ttl(x.mac);
        }
        this.changed();
        return true;
      case 'join':
        this.presence.set(m.agent.id, m.agent);
        this.joined(m.agent.id);
        break;
      case 'leave':
        this.presence.delete(m.id);
        this.closeChannels((id) => id === m.id);
        break;
      case 'limit':
        this.usage = m.usage;
        if (m.usage.units >= m.usage.limit) {
          this.block(LIMIT_WAIT_MS, true);
          this.disconnect();
        }
        break;
      case 'usage':
        this.usage = m.usage;
        break;
      case 'data':
        if (this.channels.has(m.ch)) this.channels.get(m.ch)!.chan.onData(m.d);
        // The agent does not know that this channel is over: tell it once instead of paying for its statuses.
        else if (this.connected()) this.ws!.send(JSON.stringify({ t: 'close', a: m.a, ch: m.ch } satisfies AdminToRelay));
        return false;
      case 'close': {
        const c = this.channels.get(m.ch);
        this.channels.delete(m.ch);
        c?.chan.sock.remoteClose(parseCloseCode(m.d));
        return false;
      }
    }
    this.changed();
    return false;
  }

  /** After the current message: listeners open channels right away, and the connection must look ready by then. */
  private joined(id: string): void {
    this.absent.delete(id);
    setTimeout(() => this.emit('join', id), 0);
  }

  private changed(): void {
    if (this.statusTimer || this.stopped) return;
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.emit('status', this.status());
    }, 250);
    this.statusTimer.unref?.();
  }
}
