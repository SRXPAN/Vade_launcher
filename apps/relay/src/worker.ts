/**
 * vade-relay: https://…/r/<room> -> the club's Durable Object. The room name is a hash of the club key,
 * so only the club's own admin app and agents know it. Nothing is logged: no room, ids or payloads.
 */
import { DurableObject } from 'cloudflare:workers';
import { isRelayRoom, RELAY_CLOSE_LIMIT, RELAY_DEFAULT_DAILY_LIMIT } from '@vade/protocol/relay';
import { adminTag, agentTag, RelayCore, roomAllowed, type RelaySocket, type SocketState, type StoredUsage } from './core';

interface Env {
  RELAY: DurableObjectNamespace;
  RELAY_DAILY_LIMIT?: string;
  /** Secret: the rooms that may use this relay */
  RELAY_ROOMS?: string;
}

const wrap = (ws: WorkerSocket): RelaySocket => ({
  send: (text) => ws.send(text),
  close: (code, reason) => {
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  },
  getState: () => (ws.deserializeAttachment() as SocketState | null) ?? null,
  setState: (s) => {
    try {
      ws.serializeAttachment(s);
    } catch {
      // already closed
    }
  },
});

/** The 101 response of a WebSocket upgrade (`webSocket` is a Workers extension of ResponseInit). */
const upgraded = (client: WorkerSocket) => new Response(null, { status: 101, webSocket: client } as ResponseInit);

export class RelayRoom extends DurableObject<Env> {
  private core!: RelayCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const stored = (await ctx.storage.get<StoredUsage>('usage')) ?? null;
      this.core = new RelayCore(
        {
          sockets: () => ctx.getWebSockets().map(wrap),
          agent: (id) => ctx.getWebSockets(agentTag(id)).map(wrap),
          admin: (sid) => ctx.getWebSockets(adminTag(sid)).map(wrap),
          now: () => Date.now(),
          newId: () => crypto.randomUUID(),
          saveUsage: (u) => void ctx.storage.put('usage', u),
        },
        Number(env.RELAY_DAILY_LIMIT) || RELAY_DEFAULT_DAILY_LIMIT,
        stored,
      );
    });
  }

  async fetch(req: Request): Promise<Response> {
    const state = this.core.admit(new URL(req.url).searchParams);
    if (!state) return new Response(null, { status: 400 });
    const pair = new WebSocketPair();
    const server = pair[1];
    if (state === 'limit') {
      server.accept();
      server.close(RELAY_CLOSE_LIMIT, 'daily limit');
      return upgraded(pair[0]);
    }
    this.ctx.acceptWebSocket(server, this.core.tags(state));
    server.serializeAttachment(state);
    this.core.connected(wrap(server));
    return upgraded(pair[0]);
  }

  webSocketMessage(ws: WorkerSocket, message: unknown): void {
    this.core.message(wrap(ws), message);
  }

  webSocketClose(ws: WorkerSocket): void {
    this.core.closed(wrap(ws));
  }

  webSocketError(ws: WorkerSocket): void {
    this.core.closed(wrap(ws));
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const m = /^\/r\/([^/]+)$/.exec(new URL(req.url).pathname);
    if (!m || !isRelayRoom(m[1])) return new Response(null, { status: 404 });
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 });
    // Strangers must not open rooms of their own: every room is a Durable Object with its own daily limit.
    if (!roomAllowed(m[1], env.RELAY_ROOMS)) return new Response(null, { status: 403 });
    return env.RELAY.getByName(m[1]).fetch(req);
  },
};
