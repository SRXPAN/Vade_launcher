import { describe, expect, it } from 'vitest';
import {
  buildAgentConfig,
  defaultSettings,
  parseAdminToRelay,
  parseAgentToRelay,
  parseRelayIds,
  parseRelayToAdmin,
  parseRelayToAgent,
  relaySocketUrl,
  sanitizeRelayUrl,
} from '../src';
import { newClubKey, relayAgentId, relayRoom } from '../src/auth';
import { createAdminChannel, createAgentChannel, RelayCipher, wolPacket } from '../src/node';

const key = 'test-club-key-0123456789';
const mac = '02:00:00:00:00:01';
const id = relayAgentId(key, mac)!;

describe('relay names', () => {
  it('are stable, differ per club key and never contain the MAC', () => {
    expect(relayRoom(key)).toMatch(/^[a-f0-9]{64}$/);
    expect(relayRoom(key)).toBe(relayRoom(key));
    expect(relayRoom(key)).not.toBe(relayRoom(newClubKey()));
    expect(id).toMatch(/^[a-f0-9]{24}$/);
    expect(relayAgentId(key, '02-00-00-00-00-01')).toBe(id);
    expect(relayAgentId(newClubKey(), mac)).not.toBe(id);
    expect(relayAgentId(key, '02:00:00:00:00:02')).not.toBe(id);
    expect(relayAgentId(key, 'x')).toBeNull();
  });

  it('build the socket address', () => {
    const room = relayRoom(key);
    expect(relaySocketUrl('https://relay.example.com', room, { role: 'agent', ids: [id], v: '0.11.0' })).toBe(`wss://relay.example.com/r/${room}?role=agent&ids=${id}&v=0.11.0`);
    expect(relaySocketUrl('https://relay.example.com/base/', room, { role: 'admin', v: '1' })).toBe(`wss://relay.example.com/base/r/${room}?role=admin&v=1`);
  });

  it('accept only https addresses in the settings', () => {
    expect(sanitizeRelayUrl(' https://relay.example.com/ ')).toBe('https://relay.example.com');
    for (const bad of ['http://relay.example.com', 'wss://x', 'relay', '', null, 5, 'https://u:p@x.com', `https://x.com/${'a'.repeat(300)}`]) expect(sanitizeRelayUrl(bad)).toBeNull();
  });

  it('go to the agent with its config', () => {
    const s = defaultSettings(key);
    s.relay = { enabled: false, url: 'https://relay.example.com' };
    const pc = { id: 1, ip: '127.0.0.2', mac, zone: 'Regular' };
    expect(buildAgentConfig(s, pc).relay).toEqual({ enabled: false, url: 'https://relay.example.com' });
  });
});

describe('relay envelopes', () => {
  it('keep known fields only', () => {
    expect(parseAdminToRelay(JSON.stringify({ t: 'data', a: id, ch: 'c-1', d: 'x', extra: 1 }))).toEqual({ t: 'data', a: id, ch: 'c-1', d: 'x' });
    expect(parseAgentToRelay(JSON.stringify({ t: 'data', ch: 's/c', d: 'x', p: 1, a: id }))).toEqual({ t: 'data', ch: 's/c', d: 'x', p: 1 });
    expect(parseAgentToRelay(JSON.stringify({ t: 'data', ch: 's/c', d: 5, p: 2 }))).toEqual({ t: 'data', ch: 's/c' });
    expect(parseRelayToAgent(JSON.stringify({ t: 'close', ch: 's/*' }))).toEqual({ t: 'close', ch: 's/*' });
    const usage = { day: '2026-12-31', units: 1.5, limit: 9000 };
    expect(parseRelayToAdmin(JSON.stringify({ t: 'agents', list: [{ id, v: '1<b>', since: 5 }, { id: 'bad' }], usage }))).toEqual({ t: 'agents', list: [{ id, v: '1b', since: 5 }], usage });
    expect(parseRelayToAdmin(JSON.stringify({ t: 'limit', usage }))).toEqual({ t: 'limit', usage });
  });

  it('refuse malformed ones', () => {
    for (const raw of ['', 'x', 'null', '[]', '{"t":"nope"}', JSON.stringify({ t: 'open', a: mac, ch: 'c' }), JSON.stringify({ t: 'open', a: id, ch: 'a/b' })]) expect(parseAdminToRelay(raw)).toBeNull();
    for (const ch of ['c', 's/*', '*/c', 's/c/d', '']) expect(parseAgentToRelay(JSON.stringify({ t: 'data', ch }))).toBeNull();
    expect(parseRelayToAgent(JSON.stringify({ t: 'open', ch: 's/*' }))).toBeNull();
    expect(parseRelayToAdmin(JSON.stringify({ t: 'agents', list: [], usage: { day: 'x' } }))).toBeNull();
    expect(parseRelayIds(`${id},${id},zz,,${mac}`)).toEqual([id]);
  });
});

describe('relay channel encryption', () => {
  const wire = (adminKey: string, agentKey: string) => {
    const seen: string[] = [];
    const admin = createAdminChannel(adminKey, { data: (d) => (seen.push(d), agent!.onData(d)), close: () => undefined });
    const agent = createAgentChannel(agentKey, admin.salt, { data: (d) => (seen.push(d), admin.onData(d)), close: () => undefined });
    return { admin, agent: agent!, seen };
  };

  it('carries text both ways, large ones in parts below 1 MiB, and shows none of it on the wire', () => {
    const { admin, agent, seen } = wire(key, key);
    const got: string[] = [];
    admin.sock.on('message', (t) => got.push(t));
    agent.sock.on('message', (t) => got.push(t));
    const big = `${mac} ${'є'.repeat(900_000)}`;
    agent.sock.send('challenge');
    admin.sock.send('секрет');
    agent.sock.send(big);
    expect(got).toEqual(['challenge', 'секрет', big]);
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.every((f) => f.length < 1_000_000 && !f.includes(mac))).toBe(true);
  });

  it('closes on another club key, a forged or a replayed frame', async () => {
    const wrong = wire(key, 'another-club-key-123456');
    const closed: number[] = [];
    wrong.admin.sock.on('close', (c) => closed.push(c));
    wrong.agent.sock.send('challenge');
    await Promise.resolve();
    expect(closed).toEqual([4003]);

    const ok = wire(key, key);
    ok.agent.sock.send('one');
    ok.admin.sock.send('two');
    expect(ok.agent.sock.readyState).toBe(1);
    ok.agent.onData(ok.seen[1]);
    expect(ok.agent.sock.readyState).toBe(3);
  });

  it('survives a frame the relay dropped', () => {
    const k = Buffer.alloc(32, 7);
    const from = new RelayCipher(k, 'agent');
    const to = new RelayCipher(k, 'admin');
    from.seal('dropped status');
    const parts = from.seal('x'.repeat(1_200_000));
    expect(parts).toHaveLength(3);
    expect([to.open(parts[0]), to.open(parts[2])]).toEqual([null, null]); // a lost part loses its text only
    expect(to.open(from.seal('next')[0])).toBe('next');
  });
});

it('builds the magic packet', () => {
  const p = wolPacket('02-00-00-00-00-01')!;
  expect(p).toHaveLength(102);
  expect(p.subarray(96).toString('hex')).toBe('020000000001');
  expect(wolPacket('zz')).toBeNull();
});
