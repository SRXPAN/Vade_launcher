/** AgentLink + RelayHub <-> the real relay core <-> RelayClient + AgentServer (dry-run), all on 127.0.0.1. */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_RELAY_URL, lanInterfaces, type PcRuntime } from '@vade/protocol';
import { Agent } from '../../agent/src/agent';
import { Logger } from '../../agent/src/logger';
import { RelayClient } from '../../agent/src/relay';
import { AgentServer } from '../../agent/src/server';
import { AgentStore } from '../../agent/src/store';
import { Sys } from '../../agent/src/sys';
import { startLocalRelay, type LocalRelay } from '../../relay/test/localRelay';
import { AgentLink, type LinkOptions } from '../src/main/agentLink';
import { relayPreset } from '../src/main/agentPackage';
import { AgentUpdater } from '../src/main/agentUpdater';
import { DeployManager } from '../src/main/deploy';
import { AgentHub } from '../src/main/hub';
import { RelayHub, type RelayHubOptions } from '../src/main/relayHub';
import { RelayStrangers } from '../src/main/relayStrangers';
import { AdminStore } from '../src/main/store';
import { wolHelpers } from '../src/main/wol';

const key = 'relay-test-key-0123456789';
const mac = '02:00:00:00:00:01';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | false | null | undefined, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout');
    await sleep(10);
  }
}
async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const { port } = s.address() as net.AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

let dir: string;
let agent: Agent;
let port: number;
let relay: LocalRelay;
const cleanup: Array<() => unknown> = [];

const newServer = () => new AgentServer(agent, { port, bind: '127.0.0.1', clubKey: key, allowFrom: [] });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-relay-'));
  const log = new Logger(path.join(dir, 'logs'), false);
  agent = new Agent({ sys: new Sys(true, log), log, store: new AgentStore(dir), dataDir: dir, presenceMode: 'off' });
  port = await freePort();
  relay = await startLocalRelay();
});
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
  await relay.close();
  await agent.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The agent on the relay; its LAN port is closed unless the test opens it. */
function agentOnRelay(server = newServer()) {
  const c = new RelayClient({ clubKey: key, version: '0.0.1', settings: { enabled: true, url: relay.url }, attach: (s) => server.attachVirtual(s), log: () => undefined, macs: () => [mac], minDelayMs: 30 });
  c.start();
  cleanup.push(() => c.stop());
  return c;
}
function adminRelay(extra: Partial<RelayHubOptions> = {}) {
  const h = new RelayHub({ getConfig: () => ({ enabled: true, url: relay.url, clubKey: key }), version: '0.0.1', macs: () => [mac], retryMinMs: 30, ...extra });
  cleanup.push(() => h.stop());
  return h;
}
function link(hub: RelayHub | null, extra: Partial<LinkOptions> = {}) {
  const l = new AgentLink({ host: '127.0.0.1', port, clubKey: key, clientName: 'test', mac, retryMs: 40, directCheckMs: 100, ...(hub ? { relay: hub } : {}), ...extra });
  const log: string[] = [];
  l.on('link', (s) => log.push(s));
  l.on('via', (v) => log.push(`via ${v}`));
  cleanup.push(() => l.stop());
  l.start();
  return { l, log };
}

describe('admin link: LAN first, the relay only after it failed', () => {
  it('goes to the relay after 2 failures and back to the LAN without losing a running command', async () => {
    const client = agentOnRelay();
    await until(() => client.connected);
    const hub = adminRelay();
    let opens = 0;
    const { l, log } = link(null, { relay: { enabled: () => true, open: (m) => (opens++, expect(log.filter((s) => s === 'offline')).toHaveLength(2), hub.open(m)) } });
    await until(() => l.state === 'online');
    expect(opens).toBe(1);
    expect(l.via).toBe('relay');
    expect(l.localAddress).toBeNull();
    expect((await l.request('status.get', {})).dryRun).toBe(true);
    const p = await l.request('power', { action: 'restart', delaySec: 60 });
    expect(p.action).toBe('restart');
    expect((await l.request('power.cancel', {})).cancelled).toBe(true);

    // A command that is still running while the direct way opens again.
    const slow = new Promise((r) => setTimeout(r, 700));
    agent.listLibraries = (() => slow.then(() => ['D:\\Games'])) as never;
    const running = l.request('games.libraries', {});
    const direct = newServer();
    await direct.start();
    cleanup.push(() => direct.close());
    await until(() => l.via === 'lan');
    expect(l.state).toBe('online');
    expect(l.localAddress).toBe('127.0.0.1');
    expect((await l.request('status.get', {})).dryRun).toBe(true);
    expect(await running).toEqual(['D:\\Games']);
    expect(log.slice(log.indexOf('online'))).toEqual(['online', 'via relay', 'via lan']); // never offline in between
  });

  it('never connects to the relay while the LAN works', async () => {
    const direct = newServer();
    await direct.start();
    cleanup.push(() => direct.close());
    agentOnRelay(direct);
    const { l } = link(adminRelay());
    await until(() => l.state === 'online');
    await sleep(400);
    expect(l.via).toBe('lan');
    expect(relay.connections.admin).toBe(0);
  });

  it('an agent restart on a working LAN does not open the relay after one failed attempt', async () => {
    const first = newServer();
    await first.start();
    let opens = 0;
    const { l, log } = link(null, { relay: { enabled: () => true, open: async () => (opens++, null) }, retryMs: 150 });
    await until(() => l.state === 'online');
    await first.close();
    await until(() => log.filter((s) => s === 'offline').length === 2); // lost, then one failed attempt
    expect(opens).toBe(0);
    await until(() => opens === 1);
    expect(log.filter((s) => s === 'offline')).toHaveLength(3);
  });

  it('notices an agent that went silent on the relay', async () => {
    agentOnRelay();
    const { l } = link(adminRelay(), { silenceMs: 60, directCheckMs: 60_000 });
    await until(() => l.state === 'online');
    const asked: number[] = [];
    agent.status = (() => (asked.push(1), {})) as never;
    await until(() => asked.length >= 2); // answers keep the link
    expect(l.state).toBe('online');
  });

  it('does not use the relay for a PC that answers but refuses the club key', async () => {
    const direct = new AgentServer(agent, { port, bind: '127.0.0.1', clubKey: 'another-key-0123456789', allowFrom: [] });
    await direct.start();
    cleanup.push(() => direct.close());
    const { l } = link(adminRelay());
    await until(() => l.state === 'auth-failed');
    await sleep(200);
    expect(relay.connections.admin).toBe(0);
  });

  it('shows the relay nothing readable: no MAC, IP, PC name or command', async () => {
    agentOnRelay();
    const { l } = link(adminRelay());
    await until(() => l.state === 'online');
    await l.request('status.get', {});
    const wire = relay.seen.join('\n').toLowerCase();
    for (const secret of [mac, os.hostname().toLowerCase(), 'status.get', 'hostname', 'challenge', key]) expect(wire).not.toContain(secret);
    for (const n of agent.info().nics) expect(wire).not.toContain(n.mac);
  });

  it('a relay that drops and an agent that joins later are both picked up', async () => {
    const hub = adminRelay();
    const { l } = link(hub);
    hub.on('join', () => l.relayJoined());
    await until(() => relay.connections.admin === 1);
    await sleep(150);
    expect(l.state).not.toBe('online');
    agentOnRelay();
    await until(() => l.state === 'online');
    relay.dropAll();
    await until(() => l.state !== 'online');
    await until(() => l.state === 'online', 20_000);
    expect(l.via).toBe('relay');
  });
});

describe('admin relay connection', () => {
  it('asks once about a missing agent, then keeps the answer and disconnects when idle', async () => {
    const hub = adminRelay({ idleMs: 80 });
    expect(await hub.open(mac)).toBeNull();
    expect(await hub.open(mac)).toBeNull();
    await until(() => !hub.status().connected);
    for (let i = 0; i < 5; i++) expect(await hub.open(mac)).toBeNull();
    expect(relay.connections.admin).toBe(1);
    // Another PC is a new question.
    await hub.open('02:00:00:00:00:02');
    expect(relay.connections.admin).toBe(2);
  });

  it('holds the idle connection while a PC can only appear on the relay', async () => {
    const hub = adminRelay({ idleMs: 60, hold: () => true });
    const joined: string[] = [];
    hub.on('join', (id) => joined.push(id));
    await hub.open(mac);
    await sleep(300);
    expect(hub.status().connected).toBe(true);
    agentOnRelay();
    await until(() => joined.length);
    expect(joined).toEqual([hub.agentId(mac)]);
    expect(hub.status()).toMatchObject({ connected: true, agents: 1, usage: { limit: 9000 } });
    expect(relay.connections.admin).toBe(1);
  });

  it('does nothing when it is turned off, and stops at the daily limit', async () => {
    const off = adminRelay({ getConfig: () => ({ enabled: false, url: relay.url, clubKey: key }) });
    expect(await off.open(mac)).toBeNull();
    expect(relay.connections.admin).toBe(0);

    const small = await startLocalRelay(2);
    cleanup.push(() => small.close());
    const hub = adminRelay({ getConfig: () => ({ enabled: true, url: small.url, clubKey: key }) });
    await hub.open(mac);
    const other = adminRelay({ getConfig: () => ({ enabled: true, url: small.url, clubKey: key }) });
    await other.open(mac); // the second unit reaches the limit
    await until(() => hub.status().limited);
    expect(hub.status().connected).toBe(false);
    const seen = small.seen.length;
    expect(await hub.open('02:00:00:00:00:02')).toBeNull();
    expect(small.seen).toHaveLength(seen);
  });
});

describe('what does not work through the relay says so', () => {
  const host = (calls: string[]) => ({
    runtime: (id: number) => ({ pcId: id, link: 'online', via: 'relay', info: { version: '0.0.1' }, status: null }) as unknown as PcRuntime,
    localAddressOf: () => null,
    selfUpdate: async () => (calls.push('update'), { message: '' }),
    waitFor: async () => true,
    deployExec: async () => ({}) as never,
    deployFile: async () => (calls.push('file'), {}) as never,
    log: () => undefined,
  });

  it('agent update and file transfer', async () => {
    const calls: string[] = [];
    const file = path.join(dir, 'x.exe');
    fs.writeFileSync(file, 'MZ');
    const u = new AgentUpdater(host(calls), {}, 4, 0, '127.0.0.1');
    await u.start([1], { path: file, version: '0.0.2', sha256: 'x', size: 2, bundled: true }, false);
    const item = await until(() => (u.status()?.finishedAt ? u.status()!.items[0] : null));
    expect(item.message).toBe('Через хмарний міст оновлення недоступне — потрібен прямий зв\'язок');
    expect(calls).toEqual([]);
  });

  it('file transfer', async () => {
    const calls: string[] = [];
    const file = path.join(dir, 'y.txt');
    fs.writeFileSync(file, 'y');
    const d = new DeployManager(host(calls));
    d.server.start = async () => undefined; // no LAN server in a test
    await d.startFile([1], file, 'C:\\x\\y.txt');
    const item = await until(() => (d.status()?.finishedAt ? d.status()!.items[0] : null));
    expect(item.message).toMatch(/^Через хмарний міст передача файлів недоступна/);
    expect(calls).toEqual([]);
  });
});

describe('hub', () => {
  const lans = lanInterfaces({ Ethernet: [{ family: 'IPv4', internal: false, address: '192.0.2.10', netmask: '255.255.255.0', mac: '02:00:00:00:00:99' }] });

  it('marks the PC, writes the log and wakes a neighbour through the online agent', async () => {
    const store = new AdminStore(path.join(dir, 'admin'));
    store.settings.security.clubKey = key;
    store.settings.network.agentPort = port;
    store.pcs = [
      { id: 1, ip: '127.0.0.9', mac, zone: 'Regular' },
      { id: 2, ip: '127.0.0.8', mac: '02:00:00:00:00:02', zone: 'Regular' },
    ];
    const info = agent.info();
    agent.info = () => ({ ...info, nics: [{ name: 'Ethernet', mac, ip: '127.0.0.9' }] });
    agentOnRelay();
    const rh = adminRelay();
    const packets: string[] = [];
    const hub = new AgentHub(store, undefined, { relay: rh, lans: () => lans, sendWol: async (m) => void packets.push(m) });
    cleanup.push(() => hub.stopAll());
    const asked: string[] = [];
    agent.sendWol = async (m) => (asked.push(m), { sent: 3 });
    // 127.0.0.9 answers nothing on this port: both PCs are "in another network".
    hub.sync();
    await until(() => hub.runtime(1).link === 'online', 25_000);
    expect(hub.runtime(1).via).toBe('relay');
    expect(hub.runtime(2).via).toBeUndefined();
    expect(hub.relayHold()).toBe(true);
    expect(hub.getLogs(1).map((l) => l.msg)).toContain('Зв\'язок через хмарний міст');

    await hub.wake(2, 'тест');
    expect(packets).toEqual(['02:00:00:00:00:02']);
    expect(asked).toEqual(['02:00:00:00:00:02']);
    expect(hub.getLogs(2).map((l) => l.msg)).toContain('Wake-on-LAN надіслав також агент ПК №1');

    // The helper runs in dry-run (or does not know the command): say that the packet may not arrive.
    agent.sendWol = async () => ({ sent: 0 });
    await hub.wake(2, 'тест');
    expect(hub.getLogs(2).at(-1)?.msg).toMatch(/може не дійти/);
  });

  it('a PC that worked through the relay is awaited there, even in the own LAN of the admin', async () => {
    const store = new AdminStore(path.join(dir, 'admin2'));
    store.settings.security.clubKey = key;
    store.settings.network.agentPort = port;
    store.pcs = [{ id: 1, ip: '127.0.0.9', mac, zone: 'Regular' }];
    const own = lanInterfaces({ Ethernet: [{ family: 'IPv4', internal: false, address: '127.0.0.1', netmask: '255.255.255.0', mac: '02:00:00:00:00:99' }] });
    const client = agentOnRelay();
    let hub!: AgentHub;
    const rh = adminRelay({ idleMs: 60, hold: () => hub.relayHold(), absentTtlMs: (m) => hub.relayAbsentTtlMs(m) });
    hub = new AgentHub(store, undefined, { relay: rh, lans: () => own, sendWol: async () => undefined });
    rh.on('join', (id) => hub.relayJoined(id));
    cleanup.push(() => hub.stopAll());
    expect(hub.relayHold()).toBe(false);
    hub.sync();
    await until(() => hub.runtime(1).via === 'relay', 25_000);
    client.stop(); // reboot, longer than the idle time of the relay
    await until(() => hub.runtime(1).link !== 'online');
    expect(hub.relayHold()).toBe(true);
    await sleep(300);
    expect(rh.status().connected).toBe(true);
    agentOnRelay();
    await until(() => hub.runtime(1).via === 'relay', 25_000);
    expect(relay.connections.admin).toBe(1);
  });

  it('asks a display PC first, then the PCs of the same /24', () => {
    const h = (id: number, ip: string, display = false) => ({ id, display, ips: [ip] });
    const order = wolHelpers('192.0.2.50', [h(6, '198.51.100.6', true), h(7, '198.51.100.7', true), h(1, '198.51.100.1'), h(2, '192.0.2.2'), h(3, '198.51.100.3', true), h(4, '192.0.2.4', true), h(5, '192.0.2.5')]);
    expect(order.map((x) => x.id)).toEqual([4, 3, 2, 5]);
  });
});

describe('agents on the relay that are not in the PC list', () => {
  const start = async (list: { macs: string[] }, extra: { clubKey?: string } = {}) => {
    const hub = adminRelay({ macs: () => list.macs, hold: () => true });
    const s = new RelayStrangers({ relay: hub, macs: () => list.macs, clubKey: () => extra.clubKey ?? key, clientName: 'test' });
    hub.on('status', () => void s.refresh());
    await hub.open('02:00:00:00:00:77'); // some listed PC is looked for: that is what connects the admin to the relay
    return { hub, s };
  };

  it('introduces itself, and is gone from the notice once its MAC is in the list', async () => {
    const list = { macs: ['02:00:00:00:00:77'] };
    const c = agentOnRelay();
    await until(() => c.connected);
    const { s } = await start(list);
    const [found] = await until(() => s.list().length > 0 && s.list());
    expect(found.hostname).toBe(os.hostname());
    expect(s.list()).toHaveLength(1);
    list.macs = [...list.macs, mac];
    await s.refresh();
    expect(s.list()).toEqual([]);
  });

  it('is asked only once and forgotten when it leaves', async () => {
    const c = agentOnRelay();
    await until(() => c.connected);
    const { hub, s } = await start({ macs: ['02:00:00:00:00:77'] });
    await until(() => s.list().length > 0);
    let opened = 0;
    const real = hub.openId.bind(hub);
    hub.openId = (id) => (opened++, real(id));
    await s.refresh();
    expect(opened).toBe(0);
    c.stop();
    await until(() => s.list().length === 0);
  });

  it('a listed PC is not reported, nor an agent that does not prove the club key', async () => {
    const c = agentOnRelay();
    await until(() => c.connected);
    const known = await start({ macs: [mac] });
    await known.s.refresh();
    expect(known.s.list()).toEqual([]);
    const wrong = await start({ macs: ['02:00:00:00:00:77'] }, { clubKey: 'another-key' });
    await wrong.s.refresh();
    expect(wrong.s.list()).toEqual([]);
  });
});

it('settings: only https addresses; the exported installer carries the address', () => {
  const store = new AdminStore(path.join(dir, 'settings'));
  expect(store.settings.relay).toEqual({ enabled: true, url: DEFAULT_RELAY_URL });
  const s = structuredClone(store.settings);
  s.relay = { enabled: false, url: ' https://relay.example.com/ ' };
  expect(store.saveSettings(s).relay).toEqual({ enabled: false, url: 'https://relay.example.com' });
  expect(relayPreset(store)).toEqual({});
  s.relay.enabled = true;
  store.saveSettings(s);
  expect(relayPreset(store)).toEqual({ relayUrl: 'https://relay.example.com' });
  s.relay.url = 'http://relay.example.com';
  expect(() => store.saveSettings(s)).toThrow(/https/);
  s.relay.url = '';
  expect(store.saveSettings(s).relay.url).toBe(DEFAULT_RELAY_URL);
});
