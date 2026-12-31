/** The relay core behind a local `ws` server: what apps/relay/src/worker.ts does, without Cloudflare. */
import { randomUUID } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import { isRelayRoom, RELAY_CLOSE_LIMIT } from '@vade/protocol/relay';
import { adminTag, agentTag, RelayCore, type RelaySocket, type SocketState } from '../src/core';

export interface LocalRelay {
  url: string;
  core: RelayCore;
  /** Everything the relay saw, as raw text */
  seen: string[];
  connections: { admin: number; agent: number };
  dropAll(): void;
  close(): Promise<void>;
}

export async function startLocalRelay(limit = 9000): Promise<LocalRelay> {
  const list: Array<{ sock: RelaySocket; ws: WebSocket; tags: string[] }> = [];
  const byTag = (tag: string) => list.filter((x) => x.tags.includes(tag)).map((x) => x.sock);
  const core = new RelayCore(
    {
      sockets: () => list.map((x) => x.sock),
      agent: (id) => byTag(agentTag(id)),
      admin: (sid) => byTag(adminTag(sid)),
      now: () => Date.now(),
      newId: () => randomUUID(),
      saveUsage: () => undefined,
    },
    limit,
    null,
  );
  const seen: string[] = [];
  const connections = { admin: 0, agent: 0 };
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  wss.on('connection', (ws, req) => {
    seen.push(String(req.url));
    const u = new URL(req.url ?? '/', 'http://x');
    if (!isRelayRoom(u.pathname.replace('/r/', ''))) return ws.close(4000);
    const state = core.admit(u.searchParams);
    if (!state) return ws.close(4000);
    if (state === 'limit') return ws.close(RELAY_CLOSE_LIMIT, 'daily limit');
    connections[state.r]++;
    let st: SocketState = state;
    const sock: RelaySocket = {
      send: (t) => ws.send(t),
      close: (c, r) => ws.close(c, r),
      getState: () => st,
      setState: (s) => (st = s),
    };
    const entry = { sock, ws, tags: core.tags(state) };
    list.push(entry);
    core.connected(sock);
    ws.on('message', (raw) => {
      seen.push(raw.toString());
      core.message(sock, raw.toString());
    });
    ws.on('close', () => {
      list.splice(list.indexOf(entry), 1);
      core.closed(sock);
    });
  });
  return {
    url: `http://127.0.0.1:${(wss.address() as { port: number }).port}`,
    core,
    seen,
    connections,
    dropAll: () => list.forEach((x) => x.ws.terminate()),
    close: () => {
      list.forEach((x) => x.ws.terminate());
      return new Promise((r) => wss.close(() => r()));
    },
  };
}
