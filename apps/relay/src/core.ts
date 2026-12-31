/**
 * Routing and the daily budget of the cloud relay, without Cloudflare types so vitest can run it.
 *
 * The Durable Object hibernates between messages and forgets its memory, therefore everything the
 * relay needs is kept in the socket attachments: who is connected, and how many messages each socket
 * sent since the counter was last written to storage. There is no table of channels.
 */
import {
  isRelayAgentId,
  parseAdminToRelay,
  parseAgentToRelay,
  parseRelayIds,
  RELAY_CLOSE_REPLACED,
  sanitizeRelayVersion,
  type RelayAgentInfo,
  type RelayToAdmin,
  type RelayToAgent,
  type RelayUsage,
} from '@vade/protocol/relay';

/** `allowed`: the secret RELAY_ROOMS, room names separated by commas. Without the secret nobody gets in. */
export function roomAllowed(room: string, allowed: string | undefined): boolean {
  return (allowed ?? '').split(',').some((r) => r.trim() === room);
}

/** Incoming WebSocket messages are billed 20:1. */
export const TICKS_PER_UNIT = 20;
/** From this share of the daily limit on, status and log frames are dropped. */
export const SOFT_LIMIT = 0.75;

export type SocketState =
  /** k: unique key of the socket; m: messages not written to storage yet; gone: closed or replaced */
  | { r: 'agent'; k: string; ids: string[]; v: string; since: number; m: number; gone?: true }
  | { r: 'admin'; k: string; sid: string; v: string; m: number; gone?: true };

export interface RelaySocket {
  send(text: string): void;
  close(code: number, reason: string): void;
  getState(): SocketState | null;
  setState(s: SocketState): void;
}

/** ticks = units * 20, an integer */
export interface StoredUsage {
  day: string;
  ticks: number;
}

export interface RelayHost {
  sockets(): RelaySocket[];
  /** Sockets tagged with this agent id / admin session id */
  agent(id: string): RelaySocket[];
  admin(sid: string): RelaySocket[];
  now(): number;
  newId(): string;
  saveUsage(u: StoredUsage): void;
}

export const agentTag = (id: string) => `ag:${id}`;
export const adminTag = (sid: string) => `ad:${sid}`;

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export class RelayCore {
  private stored: StoredUsage;
  /** Messages counted in the socket attachments but not in storage yet */
  private pending: number;
  /** Keys of closed sockets, in case a closed socket is still listed and its state cannot be written */
  private readonly dead = new Set<string>();

  constructor(
    private readonly host: RelayHost,
    private readonly limitUnits: number,
    stored: StoredUsage | null,
  ) {
    this.stored = stored ?? { day: utcDay(host.now()), ticks: 0 };
    this.pending = host.sockets().reduce((n, s) => n + (s.getState()?.m ?? 0), 0);
  }

  usage(): RelayUsage {
    this.rollDay();
    return { day: this.stored.day, units: Math.round(((this.stored.ticks + this.pending) / TICKS_PER_UNIT) * 100) / 100, limit: this.limitUnits };
  }

  /** Checks a connection request. null = bad request, 'limit' = the daily budget is spent. */
  admit(query: URLSearchParams): SocketState | 'limit' | null {
    const v = sanitizeRelayVersion(query.get('v'));
    const role = query.get('role');
    let state: SocketState;
    if (role === 'agent') {
      const ids = parseRelayIds(query.get('ids'));
      if (ids.length === 0) return null;
      state = { r: 'agent', k: this.host.newId(), ids, v, since: this.host.now(), m: 0 };
    } else if (role === 'admin') state = { r: 'admin', k: this.host.newId(), sid: this.host.newId(), v, m: 0 };
    else return null;
    this.rollDay();
    return this.level() >= 1 ? 'limit' : state;
  }

  tags(s: SocketState): string[] {
    return s.r === 'agent' ? s.ids.map(agentTag) : [adminTag(s.sid)];
  }

  /** The socket is accepted and carries its state already. */
  connected(sock: RelaySocket): void {
    const s = sock.getState();
    if (!s) return;
    this.count(TICKS_PER_UNIT, null);
    if (s.r === 'admin') {
      this.toAdmin(sock, { t: 'agents', list: this.agentList(), usage: this.usage() });
      return;
    }
    for (const id of s.ids) {
      for (const old of this.liveAgents(id)) {
        const st = old.getState();
        if (st?.r !== 'agent' || st.k === s.k) continue;
        // The newest connection owns the id. The old one is closed only when no id of its own is left: PCs that
        // share the MAC of some virtual adapter must not throw each other off the relay.
        const ids = st.ids.filter((x) => x !== id);
        if (ids.length > 0) old.setState({ ...st, ids });
        else {
          this.release(old, st);
          old.close(RELAY_CLOSE_REPLACED, 'replaced');
        }
        this.toAdmins({ t: 'leave', id });
      }
    }
    for (const id of s.ids) this.toAdmins({ t: 'join', agent: { id, v: s.v, since: s.since } });
  }

  message(sock: RelaySocket, raw: unknown): void {
    const s = sock.getState();
    if (!s || !this.isLive(sock)) return;
    this.count(1, sock);
    const level = this.level();
    if (level >= 1) {
      if (s.r === 'admin') this.toAdmin(sock, { t: 'limit', usage: this.usage() });
      return;
    }
    if (s.r === 'admin') this.fromAdmin(sock, s.sid, raw);
    else this.fromAgent(sock, s.ids[0], raw, level);
  }

  closed(sock: RelaySocket): void {
    const s = sock.getState();
    if (!s || !this.isLive(sock)) return;
    this.release(sock, s);
    if (s.r === 'admin') {
      for (const a of this.live()) if (a.getState()?.r === 'agent') this.toAgent(a, { t: 'close', ch: `${s.sid}/*` });
      return;
    }
    for (const id of s.ids) if (this.liveAgents(id).length === 0) this.toAdmins({ t: 'leave', id });
  }

  private fromAdmin(sock: RelaySocket, sid: string, raw: unknown): void {
    const m = parseAdminToRelay(raw);
    if (!m) return;
    const agent = this.liveAgents(m.a)[0];
    if (agent) this.toAgent(agent, { t: m.t, ch: `${sid}/${m.ch}`, ...(m.d !== undefined ? { d: m.d } : {}) });
    else if (m.t !== 'close') this.toAdmin(sock, { t: 'close', a: m.a, ch: m.ch });
  }

  private fromAgent(sock: RelaySocket, id: string, raw: unknown, level: number): void {
    const m = parseAgentToRelay(raw);
    if (!m || (m.p === 1 && level >= SOFT_LIMIT)) return;
    const slash = m.ch.indexOf('/');
    const admin = this.host.admin(m.ch.slice(0, slash)).find((x) => this.isLive(x));
    if (admin) this.toAdmin(admin, { t: m.t, a: id, ch: m.ch.slice(slash + 1), ...(m.d !== undefined ? { d: m.d } : {}) });
    else if (m.t !== 'close') this.toAgent(sock, { t: 'close', ch: m.ch });
  }

  /* ---------------- budget ---------------- */

  /** Share of the daily limit that is used. */
  private level(): number {
    return (this.stored.ticks + this.pending) / (this.limitUnits * TICKS_PER_UNIT);
  }

  /** from = the socket whose attachment keeps the count until it is stored; null = store now. */
  private count(ticks: number, from: RelaySocket | null): void {
    this.rollDay();
    const before = this.level();
    this.pending += ticks;
    const st = from?.getState();
    if (from && st) from.setState({ ...st, m: st.m + ticks });
    if (!from || this.pending >= TICKS_PER_UNIT) this.flush();
    const after = this.level();
    if ([SOFT_LIMIT, 1].some((x) => before < x && after >= x)) this.toAdmins({ t: 'limit', usage: this.usage() });
  }

  private flush(): void {
    this.stored = { day: this.stored.day, ticks: this.stored.ticks + this.pending };
    this.resetPending();
    this.host.saveUsage(this.stored);
    this.toAdmins({ t: 'usage', usage: this.usage() });
  }

  private resetPending(): void {
    this.pending = 0;
    for (const s of this.host.sockets()) {
      const st = s.getState();
      if (st && st.m > 0) s.setState({ ...st, m: 0 });
    }
  }

  /** 00:00 UTC: a new day starts from zero. */
  private rollDay(): void {
    const day = utcDay(this.host.now());
    if (day === this.stored.day) return;
    this.stored = { day, ticks: 0 };
    this.resetPending();
  }

  /** The socket leaves: its unsaved count goes to storage and it is not used any more. */
  private release(sock: RelaySocket, s: SocketState): void {
    this.rollDay();
    if ((sock.getState()?.m ?? 0) > 0) this.flush();
    this.dead.add(s.k);
    sock.setState({ ...s, m: 0, gone: true });
  }

  /* ---------------- sockets ---------------- */

  private isLive(sock: RelaySocket): boolean {
    const st = sock.getState();
    return !!st && !st.gone && !this.dead.has(st.k);
  }

  private live(): RelaySocket[] {
    return this.host.sockets().filter((s) => this.isLive(s));
  }

  private liveAgents(id: string): RelaySocket[] {
    if (!isRelayAgentId(id)) return [];
    // The tag stays on a socket whose id moved to a newer one, so its state decides.
    return this.host.agent(id).filter((sock) => {
      const s = sock.getState();
      return this.isLive(sock) && s?.r === 'agent' && s.ids.includes(id);
    });
  }

  private agentList(): RelayAgentInfo[] {
    return this.live().flatMap((sock) => {
      const s = sock.getState();
      return s?.r === 'agent' ? s.ids.map((id) => ({ id, v: s.v, since: s.since })) : [];
    });
  }

  private toAdmins(m: RelayToAdmin): void {
    for (const s of this.live()) if (s.getState()?.r === 'admin') this.toAdmin(s, m);
  }

  private toAdmin(sock: RelaySocket, m: RelayToAdmin): void {
    this.sendSafe(sock, m);
  }

  private toAgent(sock: RelaySocket, m: RelayToAgent): void {
    this.sendSafe(sock, m);
  }

  private sendSafe(sock: RelaySocket, m: RelayToAdmin | RelayToAgent): void {
    try {
      sock.send(JSON.stringify(m));
    } catch {
      // the socket is closing: its close event follows
    }
  }
}
