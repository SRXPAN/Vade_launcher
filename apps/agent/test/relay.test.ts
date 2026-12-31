import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_RELAY_URL, type AgentStatus } from '@vade/protocol';
import { authMac, relayAgentId } from '@vade/protocol/auth';
import { VirtualSocket, wolPacket } from '@vade/protocol/node';
import { startLocalRelay, type LocalRelay } from '../../relay/test/localRelay';
import { Agent } from '../src/agent';
import { Logger } from '../src/logger';
import { effectiveRelay, RelayClient } from '../src/relay';
import { AgentServer } from '../src/server';
import { AgentStore } from '../src/store';
import { Sys } from '../src/sys';

const key = 'relay-test-key-0123456789';
const mac = '02:00:00:00:00:01';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => unknown, ms = 5000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await sleep(10);
  }
}

let dir: string;
let agent: Agent;
let server: AgentServer;
const cleanup: Array<() => unknown> = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-relay-agent-'));
  const log = new Logger(path.join(dir, 'logs'), false);
  agent = new Agent({ sys: new Sys(true, log), log, store: new AgentStore(dir), dataDir: dir, presenceMode: 'off' });
  server = new AgentServer(agent, { port: 0, bind: '127.0.0.1', clubKey: key, allowFrom: ['203.0.113.1'], relayStatusMs: { idle: 200, job: 40 } });
});
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  await agent.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

interface Frame {
  low: boolean;
  t: string;
  [k: string]: unknown;
}

/** A raw virtual socket on the server: what the admin side would receive. */
function client() {
  const frames: Frame[] = [];
  const closed: number[] = [];
  const sock = new VirtualSocket({ data: (text, low) => frames.push({ low, ...JSON.parse(text) }), close: () => undefined });
  sock.on('close', (c) => closed.push(c));
  server.attachVirtual(sock);
  const say = (m: unknown) => sock.emit('message', JSON.stringify(m));
  const auth = (k: string) => say({ t: 'auth', nonce: 'n', mac: authMac(k, String(frames[0].nonce), 'n'), client: 'test' });
  return { frames, closed, sock, say, auth };
}

describe('agent: a client of the cloud relay', () => {
  it('needs the club key, the same as in the LAN', async () => {
    const bad = client();
    expect(bad.frames[0].t).toBe('challenge');
    bad.say({ t: 'req', id: '1', cmd: 'status.get', args: {} });
    await until(() => bad.closed.length);
    expect(bad.closed).toEqual([4003]);

    const wrong = client();
    wrong.auth('some-other-key-12345678');
    await until(() => wrong.closed.length);
    expect(wrong.closed).toEqual([4001]);
    expect(wrong.frames.map((f) => f.t)).toEqual(['challenge']);

    const good = client();
    good.auth(key);
    expect(good.frames.at(-1)).toMatchObject({ t: 'hello', low: false });
    good.say({ t: 'req', id: '7', cmd: 'status.get', args: {} });
    await until(() => good.frames.some((f) => f.t === 'res'));
    expect(good.frames.at(-1)).toMatchObject({ t: 'res', id: '7', ok: true, low: false });
  });

  it('gets few statuses (always the last one) and only warnings and errors from the log', async () => {
    const c = client();
    c.auth(key);
    c.frames.length = 0;
    const st = (n: number, job: unknown = null) => ({ ...agent.status(), configRev: String(n), job }) as AgentStatus;
    for (let i = 1; i <= 20; i++) server.broadcast('status', st(i));
    expect(c.frames).toEqual([]);
    await sleep(260);
    expect(c.frames.map((f) => [f.low, (f.data as AgentStatus).configRev])).toEqual([[true, '20']]);

    c.frames.length = 0;
    server.broadcast('status', st(21, { id: 'j' }));
    await sleep(70); // the short interval while a job runs, and for the status that ends it
    server.broadcast('status', st(22));
    await sleep(70);
    expect(c.frames.map((f) => (f.data as AgentStatus).configRev)).toEqual(['21', '22']);

    c.frames.length = 0;
    agent.log.info('info');
    agent.log.log('steam', 'steam');
    agent.log.warn('warn');
    agent.log.error('error');
    server.broadcast('power.pending', { action: 'restart', at: new Date().toISOString() } as never);
    expect(c.frames.map((f) => [f.ev, f.low])).toEqual([
      ['log', true],
      ['log', true],
      ['power.pending', false],
    ]);
  });

  it('wol.send broadcasts nothing in dry-run and refuses a bad MAC', async () => {
    const got: Buffer[] = [];
    const rx = dgram.createSocket('udp4').on('message', (m) => got.push(m));
    await new Promise<void>((r) => rx.bind(0, '127.0.0.1', () => r()));
    cleanup.push(() => rx.close());
    const port = rx.address().port;
    const packet = wolPacket(mac)!;
    const log = new Logger(path.join(dir, 'logs2'), false);
    expect(await new Sys(true, log).sendUdp('WoL', packet, ['127.0.0.1'], port)).toBe(0);
    await sleep(50);
    expect(got).toEqual([]);
    expect(log.history(1)[0].msg).toContain('[dry-run]');
    // Not dry-run, but to this PC only: the packet is real.
    expect(await new Sys(false, log).sendUdp('WoL', packet, ['127.0.0.1'], port)).toBe(3);
    await until(() => got.length === 3);
    expect(got[0].equals(packet)).toBe(true);

    const c = client();
    c.auth(key);
    c.say({ t: 'req', id: 'a', cmd: 'wol.send', args: { mac } });
    c.say({ t: 'req', id: 'b', cmd: 'wol.send', args: { mac: 'x' } });
    await until(() => c.frames.filter((f) => f.t === 'res').length === 2);
    const res = Object.fromEntries(c.frames.filter((f) => f.t === 'res').map((f) => [f.id, f]));
    expect(res.a).toMatchObject({ ok: true, result: { sent: 0 } });
    expect(res.b).toMatchObject({ ok: false });
  });
});

describe('agent: relay connection', () => {
  it('does not connect anywhere until it has an address', async () => {
    const relay = await startLocalRelay();
    cleanup.push(() => relay.close());
    const c = start(relay, { settings: effectiveRelay(null) });
    await sleep(100);
    expect(relay.seen).toEqual([]);
    c.configure({ enabled: true, url: relay.url });
    await until(() => c.connected);
  });

  const start = (relay: LocalRelay, extra: Partial<ConstructorParameters<typeof RelayClient>[0]> = {}) => {
    const c = new RelayClient({ clubKey: key, version: '0.0.1', settings: { enabled: true, url: relay.url }, attach: (s) => server.attachVirtual(s), log: () => undefined, macs: () => [mac], minDelayMs: 30, pingMs: 30, ...extra });
    c.start();
    cleanup.push(() => c.stop());
    return c;
  };

  it('stays silent, shows only hashed MACs and comes back after a drop', async () => {
    const relay = await startLocalRelay();
    cleanup.push(() => relay.close());
    const c = start(relay);
    await until(() => c.connected);
    await sleep(200); // several pings
    expect(c.connected).toBe(true);
    expect(relay.seen).toHaveLength(1);
    expect(relay.seen[0]).toContain(relayAgentId(key, mac));
    expect(relay.seen[0]).not.toContain(mac);
    relay.dropAll();
    await until(() => relay.connections.agent === 2);
  });

  it('follows the settings of the admin app and can be turned off', async () => {
    const one = await startLocalRelay();
    const two = await startLocalRelay();
    cleanup.push(() => one.close(), () => two.close());
    const c = start(one);
    await until(() => c.connected);
    c.configure({ enabled: true, url: one.url });
    await sleep(50);
    expect(one.connections.agent).toBe(1); // nothing changed, nothing spent
    c.configure({ enabled: true, url: two.url });
    await until(() => two.connections.agent === 1);
    c.configure({ enabled: false, url: two.url });
    await sleep(150);
    expect(c.connected).toBe(false);
    expect(two.connections.agent).toBe(1);
  });

  it('waits long after the daily limit', async () => {
    const relay = await startLocalRelay(0.5);
    cleanup.push(() => relay.close());
    relay.core.connected({ send: () => undefined, close: () => undefined, getState: () => ({ r: 'admin', k: 'k', sid: 's', v: '', m: 0 }), setState: () => undefined });
    start(relay);
    await sleep(400);
    expect(relay.seen).toHaveLength(1);
  });

  it('takes the address from the config, then from agent.json, and stays off without one', () => {
    const cfg = (relay: unknown) => ({ relay }) as never;
    expect(effectiveRelay(null)).toEqual({ enabled: true, url: DEFAULT_RELAY_URL });
    expect(effectiveRelay(null, 'https://file.example.com')).toEqual({ enabled: true, url: 'https://file.example.com' });
    expect(effectiveRelay(cfg({ enabled: false, url: 'https://cfg.example.com' }), 'https://file.example.com')).toEqual({ enabled: false, url: 'https://cfg.example.com' });
    expect(effectiveRelay(cfg({ enabled: true, url: 'http://evil.example.com' }))).toEqual({ enabled: true, url: DEFAULT_RELAY_URL });
  });
});
