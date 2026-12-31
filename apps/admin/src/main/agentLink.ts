import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import {
  CLOSE_AUTH_FAILED,
  CLOSE_NOT_ALLOWED,
  CLOSE_NOT_CONFIGURED,
  PROTOCOL_VERSION,
  type AgentInfo,
  type AgentStatus,
  type AgentToAdmin,
  type CommandArgs,
  type CommandName,
  type CommandResult,
  type LinkState,
  type LogLine,
  type PendingPower,
  type SealedSecret,
} from '@vade/protocol';
import { agentProof, authMac, newNonce, safeEqual, seal, sessionKey } from '@vade/protocol/auth';
import { L } from '../shared/l10n';
import { probeTcp } from './scanner';

/** What the link needs from a connection: a `ws` WebSocket or a channel of the cloud relay. */
export interface LinkSocket {
  readonly readyState: number;
  readonly OPEN: number;
  send(text: string): void;
  ping(): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
}

export type LinkVia = 'lan' | 'relay';

export interface RelayAccess {
  /** May this PC be looked for on the relay now? */
  enabled(): boolean;
  /** Null when the agent is not on the relay. */
  open(mac: string): Promise<LinkSocket | null>;
}

export interface LinkOptions {
  host: string;
  port: number;
  clubKey: string;
  clientName: string;
  mac?: string;
  relay?: RelayAccess;
  /** Failed direct attempts in a row before the relay is tried */
  relayAfter?: number;
  /** While on the relay: how often the direct way is checked */
  directCheckMs?: number;
  /** While on the relay: a silent agent is asked for its status after this time */
  silenceMs?: number;
  /** First delay of the back-off between attempts */
  retryMs?: number;
}

export interface AgentLinkEvents {
  link: [LinkState];
  /** The working connection changed between the LAN and the relay */
  via: [LinkVia];
  hello: [AgentInfo, AgentStatus];
  status: [AgentStatus];
  log: [LogLine];
  'power.pending': [PendingPower];
}

/** One connection (or attempt). There can be two for a moment: the relay one and a direct one replacing it. */
interface Session {
  sock: LinkSocket;
  via: LinkVia;
  key: Buffer | null;
  localAddress: string | null;
  alive: boolean;
  lastRx: number;
  /** Set by us before closing, when the reason is known */
  kind: LinkState | null;
  helloTimer: NodeJS.Timeout;
  pingTimer: NodeJS.Timeout | null;
}

interface Pending {
  session: Session;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

const PING_MS = 5000;
const HANDSHAKE_MS = 3000;
const HELLO_MS = 10_000;
const PROBE_MS = 1500;
const DIRECT_CHECK_MS = 5 * 60_000;
const SILENCE_MS = 2 * 60_000;
const RELAY_RETRY_MS = 15_000;
const RELAY_RETRY_MAX_MS = 5 * 60_000;

/**
 * One persistent, self-healing connection from the admin app to one agent.
 * The LAN always goes first; the cloud relay is used only after it failed, and is left again
 * as soon as the PC answers directly.
 * Knows nothing about Electron, so it is covered by integration tests.
 */
export class AgentLink extends EventEmitter<AgentLinkEvents> {
  state: LinkState = 'offline';
  lastError: string | null = null;
  /** The last working connection */
  via: LinkVia = 'lan';
  /** IP of the admin PC on the route to this agent (used in OTA update URLs); null on the relay */
  localAddress: string | null = null;
  private cur: Session | null = null;
  /** A direct connection being set up while the relay one still works */
  private next: Session | null = null;
  private stopped = true;
  /** Failed direct attempts in a row */
  private failures = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private checkTimer: NodeJS.Timeout | null = null;
  private silenceTimer: NodeJS.Timeout | null = null;
  private relayOpening = false;
  private relayFailures = 0;
  private relayNotBefore = 0;
  private seq = 0;
  private readonly pending = new Map<string, Pending>();

  constructor(readonly opts: LinkOptions) {
    super();
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopCheck();
    const open = new Set([this.cur, this.next, ...[...this.pending.values()].map((p) => p.session)]);
    this.cur = null;
    this.next = null;
    for (const s of open) s?.sock.terminate();
    this.setState('offline');
  }

  /** Skip the back-off and try now (e.g. right after Wake-on-LAN). */
  retrySoon(delayMs = 1000): void {
    if (this.stopped || this.state === 'online' || this.cur || this.relayOpening) return;
    this.failures = 0;
    this.schedule(delayMs);
  }

  /** The agent has just connected to the relay: no reason to wait for the back-off. */
  relayJoined(): void {
    this.relayFailures = 0;
    this.relayNotBefore = 0;
    if (this.stopped || this.cur || this.relayOpening || this.failures < this.relayAfter()) return;
    this.schedule(0);
  }

  request<C extends CommandName>(cmd: C, args: CommandArgs<C>, timeoutMs = 15_000): Promise<CommandResult<C>> {
    const session = this.cur;
    if (!session || this.state !== 'online') return Promise.reject(new Error(L`Агент не на зв'язку`));
    const id = String(++this.seq);
    return new Promise<CommandResult<C>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(L`Агент не відповів вчасно`));
        this.closeIfDrained(session);
      }, timeoutMs);
      this.pending.set(id, { session, resolve: resolve as (v: unknown) => void, reject, timer });
      session.sock.send(JSON.stringify({ t: 'req', id, cmd, args }));
    });
  }

  /** Encrypts a secret (Steam password) with this connection's session key. */
  sealSecret(plaintext: string): SealedSecret {
    if (!this.cur?.key) throw new Error(L`Агент не на зв'язку`);
    return seal(this.cur.key, plaintext);
  }

  private relayAfter(): number {
    return this.opts.relayAfter ?? 2;
  }

  private setState(s: LinkState): void {
    if (this.state === s) return;
    this.state = s;
    this.emit('link', s);
  }

  private schedule(delayMs: number): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), delayMs);
  }

  private connect(): void {
    this.retryTimer = null;
    if (this.stopped || this.cur || this.relayOpening) return;
    if (this.state !== 'auth-failed' && this.state !== 'incompatible') this.setState('connecting');
    this.cur = this.dialDirect();
  }

  private dialDirect(): Session {
    const { host, port } = this.opts;
    const ws = new WebSocket(`ws://${host}:${port}/`, { handshakeTimeout: HANDSHAKE_MS, perMessageDeflate: false });
    const s = this.attach(ws, 'lan');
    ws.on('upgrade', (res) => {
      s.localAddress = (res.socket.localAddress ?? '').replace(/^::ffff:/, '') || null;
    });
    return s;
  }

  /** The same handshake and messages for a direct WebSocket and for a relay channel. */
  private attach(sock: LinkSocket, via: LinkVia): Session {
    const { clubKey, clientName } = this.opts;
    let agentNonce = '';
    let adminNonce = '';
    const s: Session = {
      sock,
      via,
      key: null,
      localAddress: null,
      alive: true,
      lastRx: Date.now(),
      kind: null,
      helloTimer: setTimeout(() => sock.terminate(), HELLO_MS),
      pingTimer: null,
    };
    const fail = (kind: LinkState, error: string) => {
      if (s === this.cur) this.lastError = error;
      s.kind = kind;
      sock.terminate();
    };
    // ws and VirtualSocket have the same events
    const events = sock as WebSocket;
    events.on('message', (raw) => {
      s.lastRx = Date.now();
      let msg: AgentToAdmin;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      switch (msg.t) {
        case 'challenge':
          if (msg.protocol !== PROTOCOL_VERSION) {
            fail('incompatible', L`Несумісна версія протоколу агента (${msg.protocol}, потрібна ${PROTOCOL_VERSION})`);
            return;
          }
          agentNonce = msg.nonce;
          adminNonce = newNonce();
          sock.send(JSON.stringify({ t: 'auth', nonce: adminNonce, mac: authMac(clubKey, agentNonce, adminNonce), client: clientName }));
          return;
        case 'hello':
          if (s.key) return;
          if (!agentNonce || !safeEqual(String(msg.proof), agentProof(clubKey, agentNonce, adminNonce))) {
            fail('auth-failed', L`Агент не підтвердив ключ клубу (можлива підміна)`);
            return;
          }
          s.key = sessionKey(clubKey, agentNonce, adminNonce);
          clearTimeout(s.helloTimer);
          this.onHello(s, msg.info, msg.status);
          return;
        case 'res': {
          const p = this.pending.get(msg.id);
          if (!p || p.session !== s) return;
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.ok) p.resolve(msg.result);
          else p.reject(Object.assign(new Error(msg.error ?? L`Помилка агента`), msg.code ? { code: msg.code } : {}));
          this.closeIfDrained(s);
          return;
        }
        case 'evt':
          if (s !== this.cur || !s.key) return;
          if (msg.ev === 'status') this.emit('status', msg.data as AgentStatus);
          else if (msg.ev === 'log') this.emit('log', msg.data as LogLine);
          else if (msg.ev === 'power.pending') this.emit('power.pending', msg.data as PendingPower);
          return;
      }
    });
    events.on('pong', () => (s.alive = true));
    events.on('error', (e: Error & { code?: string }) => {
      if (s === this.cur && this.state !== 'online') this.lastError = describeError(e);
    });
    events.on('close', (code) => {
      const report = (error: string) => {
        s.kind = 'auth-failed';
        if (s === this.cur) this.lastError = error;
      };
      if (code === CLOSE_AUTH_FAILED) report(L`Невірний ключ клубу: агент відхилив підключення`);
      else if (code === CLOSE_NOT_CONFIGURED) report(L`На агенті не налаштовано ключ клубу`);
      else if (code === CLOSE_NOT_ALLOWED) report(L`Агент не приймає з'єднання з IP цього ПК (allowFrom)`);
      this.onClosed(s);
    });
    return s;
  }

  private onHello(s: Session, info: AgentInfo, status: AgentStatus): void {
    if (s !== this.cur && s !== this.next) return s.sock.terminate();
    if (s === this.next) {
      // The direct way works again. Commands still running on the relay finish there.
      const old = this.cur;
      this.cur = s;
      this.next = null;
      if (old) this.closeIfDrained(old);
    }
    if (s.via === 'lan') this.failures = 0;
    this.relayFailures = 0;
    this.lastError = null;
    this.localAddress = s.localAddress;
    this.startPing(s);
    this.stopCheck();
    if (s.via === 'relay') {
      this.checkTimer = setInterval(() => void this.checkDirect(s), this.opts.directCheckMs ?? DIRECT_CHECK_MS);
      this.silenceTimer = setInterval(() => void this.checkSilence(s), this.opts.silenceMs ?? SILENCE_MS);
    }
    const moved = this.via !== s.via;
    this.via = s.via;
    this.setState('online');
    if (moved) this.emit('via', s.via);
    this.emit('hello', info, status);
  }

  /** On the relay: is the PC back on the LAN? A cheap TCP probe first, then a full handshake next to the relay. */
  private async checkDirect(s: Session): Promise<void> {
    if (this.next || s !== this.cur) return;
    const reachable = await probeTcp(this.opts.host, this.opts.port, PROBE_MS);
    if (this.stopped || this.next || s !== this.cur) return;
    if (reachable) this.next = this.dialDirect();
  }

  /** Pings of a relay channel are answered locally, so an agent that says nothing for a while is asked. */
  private async checkSilence(s: Session): Promise<void> {
    if (s !== this.cur || Date.now() - s.lastRx < (this.opts.silenceMs ?? SILENCE_MS)) return;
    const asked = Date.now();
    await this.request('status.get', {}).catch(() => {
      if (s === this.cur && s.lastRx < asked) {
        this.lastError = L`Агент перестав відповідати`;
        s.sock.terminate();
      }
    });
  }

  private stopCheck(): void {
    if (this.checkTimer) clearInterval(this.checkTimer);
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    this.checkTimer = null;
    this.silenceTimer = null;
  }

  /** A replaced connection closes after its last answer. */
  private closeIfDrained(s: Session): void {
    if (s === this.cur || s === this.next) return;
    if (![...this.pending.values()].some((p) => p.session === s)) s.sock.close(1000, 'replaced');
  }

  private startPing(s: Session): void {
    s.pingTimer = setInterval(() => {
      if (!s.alive) {
        if (s === this.cur) this.lastError = L`Агент перестав відповідати`;
        s.sock.terminate();
        return;
      }
      s.alive = false;
      try {
        s.sock.ping();
      } catch {
        // close handler follows
      }
    }, PING_MS);
  }

  private onClosed(s: Session): void {
    clearTimeout(s.helloTimer);
    if (s.pingTimer) clearInterval(s.pingTimer);
    for (const [id, p] of this.pending) {
      if (p.session !== s) continue;
      clearTimeout(p.timer);
      p.reject(new Error(L`З'єднання з агентом втрачено`));
      this.pending.delete(id);
    }
    if (s === this.next) this.next = null;
    if (s !== this.cur) return;
    this.cur = null;
    this.localAddress = null;
    this.stopCheck();
    if (this.stopped) return;
    if (this.next) {
      // The relay dropped while a direct connection is being set up: go on with that one.
      this.cur = this.next;
      this.next = null;
      this.setState('connecting');
      return;
    }
    this.setState(s.kind ?? 'offline');
    if (s.via === 'relay') {
      if (!s.key) this.relayFailures++;
      this.relayNotBefore = this.relayFailures ? Date.now() + Math.min(RELAY_RETRY_MS * 2 ** (this.relayFailures - 1), RELAY_RETRY_MAX_MS) : 0;
      this.schedule(s.kind ? 30_000 : this.backoff());
      return;
    }
    // Losing a working connection is not a failed attempt yet (an agent restart, for example).
    if (!s.key) this.failures++;
    // A PC that answers but refuses us is reachable: the relay would not help.
    if (s.kind) this.schedule(30_000);
    else void this.tryRelay();
  }

  private backoff(): number {
    return Math.min((this.opts.retryMs ?? 2000) * 2 ** Math.min(Math.max(this.failures - 1, 0), 3), 15_000);
  }

  /** After a failed direct attempt: the relay if it is time for it, otherwise the next direct attempt. */
  private async tryRelay(): Promise<void> {
    const { relay, mac } = this.opts;
    if (relay && mac && this.failures >= this.relayAfter() && this.relayNotBefore <= Date.now() && relay.enabled()) {
      this.relayOpening = true;
      const sock = await relay.open(mac).catch(() => null);
      this.relayOpening = false;
      if (this.stopped || this.cur) return sock?.terminate();
      if (sock) {
        this.cur = this.attach(sock, 'relay');
        return;
      }
    }
    if (!this.stopped && !this.retryTimer) this.schedule(this.backoff());
  }
}

function describeError(e: Error & { code?: string }): string {
  switch (e.code) {
    case 'ECONNREFUSED':
      return L`Агент не запущений (порт закритий)`;
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return L`ПК недоступний у мережі`;
    case 'ETIMEDOUT':
      return L`ПК не відповідає`;
    default:
      return /handshake has timed out/i.test(e.message) ? L`ПК не відповідає` : e.message;
  }
}
