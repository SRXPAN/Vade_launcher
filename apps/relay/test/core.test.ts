import { RELAY_CLOSE_REPLACED, type RelayToAdmin } from '@vade/protocol/relay';
import { describe, expect, it } from 'vitest';
import { adminTag, agentTag, RelayCore, roomAllowed, type RelaySocket, type SocketState, type StoredUsage } from '../src/core';

it('lets in only the rooms of the secret, and nobody without it', () => {
  const [mine, second, other] = ['1', '2', '3'].map((c) => c.repeat(64));
  expect(roomAllowed(mine, mine)).toBe(true);
  expect(roomAllowed(second, `${mine}, ${second}\n`)).toBe(true);
  expect(roomAllowed(other, `${mine},${second}`)).toBe(false);
  for (const unset of [undefined, '', ',']) expect(roomAllowed(mine, unset)).toBe(false);
});

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

class FakeSocket implements RelaySocket {
  sent: Array<Record<string, unknown>> = [];
  closed: number | null = null;
  constructor(private st: SocketState) {}
  send(t: string) {
    this.sent.push(JSON.parse(t));
  }
  close(code: number) {
    this.closed = code;
  }
  getState() {
    return structuredClone(this.st);
  }
  setState(s: SocketState) {
    this.st = structuredClone(s);
  }
  take(...types: string[]) {
    const out = this.sent.filter((m) => types.includes(String(m.t)));
    this.sent = [];
    return out;
  }
}

function setup(limit = 9000, start = Date.UTC(2026, 11, 31, 12)) {
  const t = { now: start };
  const saved: StoredUsage[] = [];
  const socks: FakeSocket[] = [];
  let n = 0;
  const tagged = (tag: string) => socks.filter((s) => core.tags(s.getState()).includes(tag));
  const host = {
    sockets: () => socks,
    agent: (id: string) => tagged(agentTag(id)),
    admin: (sid: string) => tagged(adminTag(sid)),
    now: () => t.now,
    newId: () => `id-${++n}`,
    saveUsage: (u: StoredUsage) => void saved.push(u),
  };
  let core = new RelayCore(host, limit, null);
  const join = (query: string) => {
    const st = core.admit(new URLSearchParams(query));
    if (!st || st === 'limit') return st;
    const s = new FakeSocket(st);
    socks.push(s);
    core.connected(s);
    return s;
  };
  return {
    t,
    saved,
    socks,
    get core() {
      return core;
    },
    agent: (ids = A) => join(`role=agent&ids=${ids}&v=0.11.0`) as FakeSocket,
    admin: () => join('role=admin&v=0.11.0') as FakeSocket,
    join,
    leave: (s: FakeSocket) => {
      core.closed(s);
      socks.splice(socks.indexOf(s), 1);
    },
    /** The Durable Object woke up: memory is gone, storage and attachments stay. */
    hibernate: () => (core = new RelayCore(host, limit, saved.at(-1) ?? null)),
  };
}

describe('relay: presence and routing', () => {
  it('tells the admin who is there, who joins and who leaves', () => {
    const r = setup();
    const a = r.agent();
    const admin = r.admin();
    const [hello] = admin.take('agents') as unknown as Array<Extract<RelayToAdmin, { t: 'agents' }>>;
    expect(hello.list).toEqual([{ id: A, v: '0.11.0', since: r.t.now }]);
    expect(hello.usage).toEqual({ day: '2026-12-31', units: 2, limit: 9000 });
    const b = r.agent(B);
    expect(admin.take('join')).toMatchObject([{ agent: { id: B } }]);
    r.leave(a);
    expect(admin.take('leave')).toEqual([{ t: 'leave', id: A }]);
    expect(b.sent).toEqual([]); // agents hear nothing about each other
  });

  it('refuses connections without a role or valid ids', () => {
    const r = setup();
    expect(r.join('role=agent&ids=02:00:00:00:00:01&v=1')).toBeNull();
    expect(r.join('v=1')).toBeNull();
    expect(r.socks).toHaveLength(0);
  });

  it('a second agent with the same id replaces the first one', () => {
    const r = setup();
    const admin = r.admin();
    const old = r.agent(A);
    admin.sent = [];
    const fresh = r.agent();
    expect(old.closed).toBe(RELAY_CLOSE_REPLACED);
    expect(admin.take('leave', 'join').map((m) => [m.t, m.id ?? (m.agent as { id: string }).id])).toEqual([
      ['leave', A],
      ['join', A],
    ]);
    r.leave(old); // its late close event must not report the new agent as gone
    expect(admin.take('leave')).toEqual([]);
    r.core.message(admin, JSON.stringify({ t: 'open', a: A, ch: 'c1', d: 'salt' }));
    expect(fresh.sent).toEqual([{ t: 'open', ch: expect.stringMatching(/\/c1$/), d: 'salt' }]);
    expect(old.sent).toEqual([]);
  });

  it('PCs that share the MAC of one adapter stay connected under their own ids', () => {
    const r = setup();
    const admin = r.admin();
    const C = 'c'.repeat(24);
    const one = r.agent(`${A},${C}`);
    const two = r.agent(`${B},${C}`);
    expect([one.closed, two.closed]).toEqual([null, null]);
    for (const [a, sock] of [[A, one], [B, two], [C, two]] as const) {
      one.sent = [];
      two.sent = [];
      r.core.message(admin, JSON.stringify({ t: 'data', a, ch: 'c1', d: a }));
      expect(sock.sent).toMatchObject([{ d: a }]);
      expect(one.sent.length + two.sent.length).toBe(1);
    }
    admin.sent = [];
    r.leave(one); // C belongs to the other PC now
    expect(admin.take('leave')).toEqual([{ t: 'leave', id: A }]);
  });

  it('routes open / data / close with the admin prefix, each admin its own answers', () => {
    const r = setup();
    const agent = r.agent();
    const one = r.admin();
    const two = r.admin();
    one.sent = [];
    two.sent = [];
    r.core.message(one, JSON.stringify({ t: 'open', a: A, ch: 'c1', d: 's' }));
    r.core.message(two, JSON.stringify({ t: 'data', a: A, ch: 'c1', d: 'x' }));
    const [m1, m2] = agent.take('open', 'data') as Array<{ t: string; ch: string; d: string }>;
    expect(m1.ch).not.toBe(m2.ch);
    r.core.message(agent, JSON.stringify({ t: 'data', ch: m1.ch, d: 'answer', p: 1 }));
    r.core.message(agent, JSON.stringify({ t: 'close', ch: m2.ch, d: '4001' }));
    expect(one.take('data', 'close')).toEqual([{ t: 'data', a: A, ch: 'c1', d: 'answer' }]);
    expect(two.take('data', 'close')).toEqual([{ t: 'close', a: A, ch: 'c1', d: '4001' }]);
    // An admin that leaves ends all its channels on the agent.
    r.leave(one);
    expect(agent.take('close')).toEqual([{ t: 'close', ch: m1.ch.replace('/c1', '/*') }]);
    // Data for nobody is answered with close on both sides.
    r.core.message(agent, JSON.stringify({ t: 'data', ch: m1.ch, d: 'x' }));
    expect(agent.take('close')).toEqual([{ t: 'close', ch: m1.ch }]);
    r.core.message(two, JSON.stringify({ t: 'open', a: B, ch: 'c9', d: 's' }));
    expect(two.take('close')).toEqual([{ t: 'close', a: B, ch: 'c9' }]);
  });

  it('ignores garbage', () => {
    const r = setup();
    const agent = r.agent();
    const admin = r.admin();
    for (const raw of ['nope', '[]', '{"t":"open"}', JSON.stringify({ t: 'data', a: 'x', ch: 'c' }), new ArrayBuffer(3)]) r.core.message(admin, raw);
    r.core.message(agent, JSON.stringify({ t: 'data', ch: `*/*`, d: 'x' }));
    expect(agent.sent).toEqual([]);
  });
});

describe('relay: daily budget', () => {
  const ping = JSON.stringify({ t: 'data', a: A, ch: 'c1', d: 'x' });

  it('counts a connection as 1 and a message as 0.05, and stores about once per unit', () => {
    const r = setup();
    r.agent();
    const admin = r.admin();
    const writes = r.saved.length;
    for (let i = 0; i < 40; i++) r.core.message(admin, ping);
    expect(r.core.usage().units).toBe(4);
    expect(r.saved.length - writes).toBe(2);
  });

  it('loses nothing when the object hibernates after every message', () => {
    const r = setup();
    r.agent();
    const admin = r.admin();
    for (let i = 0; i < 50; i++) {
      r.core.message(admin, ping);
      r.hibernate();
    }
    expect(r.core.usage().units).toBe(4.5);
    r.leave(admin);
    r.hibernate();
    expect(r.core.usage().units).toBe(4.5);
  });

  it('from 75 % on drops only low priority frames, at 100 % everything, and tells the admin', () => {
    const r = setup(20);
    const agent = r.agent();
    const admin = r.admin();
    r.core.message(admin, JSON.stringify({ t: 'open', a: A, ch: 'c1', d: 's' }));
    const ch = String(agent.take('open')[0].ch);
    const status = JSON.stringify({ t: 'data', ch, d: 'status', p: 1 });
    const answer = JSON.stringify({ t: 'data', ch, d: 'answer' });
    r.core.message(agent, status);
    expect(admin.take('data')).toHaveLength(1);

    while (r.core.usage().units < 15) r.core.message(admin, ping);
    expect(admin.take('limit')).toMatchObject([{ usage: { units: 15, limit: 20 } }]);
    r.core.message(agent, status);
    r.core.message(agent, answer);
    expect(admin.take('data')).toMatchObject([{ d: 'answer' }]);

    while (r.core.usage().units < 20) r.core.message(admin, ping);
    expect(admin.take('limit').length).toBeGreaterThan(0);
    agent.sent = [];
    r.core.message(admin, ping);
    r.core.message(agent, answer);
    expect(agent.sent).toEqual([]);
    expect(admin.take('data')).toEqual([]);
    expect(r.join('role=admin&v=1')).toBe('limit');
    expect(r.join(`role=agent&ids=${B}&v=1`)).toBe('limit');
  });

  it('starts from zero at 00:00 UTC, also after hibernation', () => {
    const r = setup(3, Date.UTC(2026, 11, 31, 23, 59));
    r.agent();
    const admin = r.admin();
    for (let i = 0; i < 25; i++) r.core.message(admin, ping);
    expect(r.join('role=admin&v=1')).toBe('limit');
    r.t.now += 2 * 60_000;
    r.hibernate();
    expect(r.core.usage()).toEqual({ day: '2027-01-01', units: 0, limit: 3 });
    expect(r.join('role=admin&v=1')).toBeInstanceOf(FakeSocket);
  });
});
