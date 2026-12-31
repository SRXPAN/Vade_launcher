/**
 * Agents that are on the relay with the club key, but whose MAC is not in the PC list (a replaced network card or
 * mainboard, a PC that was never added). The relay only knows a hash, so the agent itself is asked who it is: the normal
 * handshake, no commands. Without this such a PC would stay invisible although its agent works.
 */
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import { normalizeMac, PROTOCOL_VERSION, type AgentInfo, type AgentToAdmin, type RelayAgentInfo } from '@vade/protocol';
import { agentProof, authMac, newNonce, safeEqual } from '@vade/protocol/auth';
import type { RelayStranger } from '../shared/api';
import type { LinkSocket } from './agentLink';

const HELLO_MS = 10_000;
/** An agent that did not introduce itself is asked again after this time. */
const RETRY_MS = 10 * 60_000;

/** Handshake with an agent, only to learn its name and network cards. */
export function readHello(sock: LinkSocket, clubKey: string, clientName: string, timeoutMs = HELLO_MS): Promise<AgentInfo | null> {
  return new Promise((resolve) => {
    let agentNonce = '';
    let adminNonce = '';
    let over = false;
    const timer = setTimeout(() => done(null), timeoutMs);
    const done = (info: AgentInfo | null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      resolve(info);
      sock.close(1000, 'hello');
    };
    const events = sock as WebSocket;
    events.on('close', () => done(null));
    events.on('message', (raw) => {
      let msg: AgentToAdmin;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.t === 'challenge') {
        if (msg.protocol !== PROTOCOL_VERSION) return done(null);
        agentNonce = msg.nonce;
        adminNonce = newNonce();
        sock.send(JSON.stringify({ t: 'auth', nonce: adminNonce, mac: authMac(clubKey, agentNonce, adminNonce), client: clientName }));
      } else if (msg.t === 'hello') {
        done(agentNonce && safeEqual(String(msg.proof), agentProof(clubKey, agentNonce, adminNonce)) ? msg.info : null);
      }
    });
  });
}

export interface StrangersOptions {
  relay: {
    online(): RelayAgentInfo[];
    openId(id: string): LinkSocket | null;
    agentId(mac: string): string | null;
  };
  /** MACs of the PCs in the list */
  macs(): string[];
  clubKey(): string;
  clientName: string;
}

export class RelayStrangers extends EventEmitter<{ change: [RelayStranger[]] }> {
  private readonly asked = new Map<string, { info: AgentInfo | null; at: number }>();
  private busy = false;
  private again = false;
  private last = '[]';

  constructor(private readonly o: StrangersOptions) {
    super();
  }

  list(): RelayStranger[] {
    const known = new Set(this.o.macs().map((m) => normalizeMac(m)));
    const out = new Map<string, RelayStranger>();
    for (const a of this.unknown()) {
      const info = this.asked.get(a.id)?.info;
      if (!info) continue;
      // Another network card of a PC that is in the list.
      if (info.nics.some((n) => known.has(normalizeMac(n.mac)))) continue;
      const nic = info.nics.find((n) => this.o.relay.agentId(n.mac) === a.id) ?? info.nics[0];
      if (nic) out.set(info.hostname + nic.mac, { hostname: info.hostname, ip: nic.ip, mac: nic.mac, version: info.version });
    }
    return [...out.values()];
  }

  /** The relay or the PC list changed. */
  async refresh(): Promise<void> {
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.again = false;
        const online = new Set(this.o.relay.online().map((a) => a.id));
        for (const id of this.asked.keys()) if (!online.has(id)) this.asked.delete(id);
        for (const a of this.unknown()) {
          const seen = this.asked.get(a.id);
          if (seen && (seen.info || Date.now() - seen.at < RETRY_MS)) continue;
          const sock = this.o.relay.openId(a.id);
          if (!sock) continue;
          const info = await readHello(sock, this.o.clubKey(), this.o.clientName);
          this.asked.set(a.id, { info, at: Date.now() });
        }
      } while (this.again);
    } finally {
      this.busy = false;
    }
    const list = this.list();
    const sig = JSON.stringify(list);
    if (sig === this.last) return;
    this.last = sig;
    this.emit('change', list);
  }

  /** One agent has an id per network card, all with the same connection time. */
  private unknown(): RelayAgentInfo[] {
    const known = new Set(this.o.macs().map((m) => this.o.relay.agentId(m)));
    const online = this.o.relay.online();
    const knownSince = new Set(online.filter((a) => known.has(a.id)).map((a) => a.since));
    return online.filter((a) => !known.has(a.id) && !knownSince.has(a.since));
  }
}
