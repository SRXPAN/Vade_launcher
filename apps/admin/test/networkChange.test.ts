import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lanInterfaces, type LanInterface } from '@vade/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { ScanHost } from '../src/shared/api';
import { NetworkWatch, networkStatus, relocateCidrs, scanForPcs } from '../src/main/network';
import { AdminStore } from '../src/main/store';
import { sendWol } from '../src/main/wol';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-net-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const lanAt = (address: string): LanInterface[] =>
  lanInterfaces({ Ethernet: [{ family: 'IPv4', internal: false, address, netmask: '255.255.255.0', mac: 'd4:25:cc:00:00:01' }] });

describe('the club network was renumbered (new router / provider)', () => {
  it('sees that this PC left the saved subnet and how many PCs are outside its network', () => {
    const store = new AdminStore(tmp());
    expect(store.settings.network.subnet).toBe('10.70.4.0/24');
    const moved = networkStatus(store, lanAt('10.70.2.102'));
    expect(moved.changed).toBe(true);
    expect(moved.suggestion?.cidr).toBe('10.70.2.0/24');
    expect(moved.pcsOutside).toBe(store.pcs.length);
    expect(networkStatus(store, lanAt('10.70.4.195'))).toMatchObject({ changed: false, pcsOutside: 0 });
  });

  it('searches the network this PC is in now, not the stale one', () => {
    expect(relocateCidrs('10.70.4.0/24', lanAt('10.70.2.102'))).toEqual(['10.70.2.0/24']);
    expect(relocateCidrs('10.70.4.0/24', lanAt('10.70.4.195'))).toEqual(['10.70.4.0/24']);
    expect(relocateCidrs('10.70.4.0/24', [])).toEqual(['10.70.4.0/24']);
  });

  it('finds the PCs by MAC in a scan and moves every IP in one write', async () => {
    const dir = tmp();
    const store = new AdminStore(dir);
    const [a, b] = store.pcs;
    const scanned: string[] = [];
    const fakeScan = async (cidr: string, _port: number, onProgress: (p: { done: number; total: number }) => void): Promise<ScanHost[]> => {
      scanned.push(cidr);
      onProgress({ done: 254, total: 254 });
      return [
        { ip: '10.70.2.20', mac: a.mac.toUpperCase().replace(/:/g, '-'), alive: false, agent: true, self: false },
        { ip: '10.70.2.21', mac: b.mac, alive: true, agent: true, self: false },
        { ip: '10.70.2.102', mac: 'd4:25:cc:00:00:01', alive: true, agent: false, self: true },
        { ip: '10.70.2.254', mac: 'd0:ea:11:0d:a5:44', alive: true, agent: false, self: false },
      ];
    };
    const progress: number[] = [];
    const found = await scanForPcs(store, { lans: lanAt('10.70.2.102'), scan: fakeScan, onProgress: (p) => progress.push(p.done) });
    expect(scanned).toEqual(['10.70.2.0/24']);
    expect(progress).toEqual([254]);
    expect(found.plan.moves.map((m) => [m.id, m.to])).toEqual([
      [a.id, '10.70.2.20'],
      [b.id, '10.70.2.21'],
    ]);

    expect(store.setIps(found.plan.moves)).toBe(true);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'pcs.json'), 'utf8')) as Array<{ id: number; ip: string }>;
    expect(saved.find((p) => p.id === a.id)?.ip).toBe('10.70.2.20');
    expect(saved.find((p) => p.id === b.id)?.ip).toBe('10.70.2.21');
  });

  it('applies a swap together and refuses a result with one IP for two PCs', () => {
    const store = new AdminStore(tmp());
    const [a, b, c] = store.pcs;
    const ipA = a.ip;
    const ipB = b.ip;
    expect(store.setIps([{ id: a.id, to: ipB }, { id: b.id, to: ipA }])).toBe(true);
    expect([store.pcs[0].ip, store.pcs[1].ip]).toEqual([ipB, ipA]);
    expect(store.setIps([{ id: a.id, to: c.ip }])).toBe(false);
    expect(store.pcs[0].ip).toBe(ipB);
  });

  it('reports a network change once, not on every poll', () => {
    const store = new AdminStore(tmp());
    let lans = lanAt('10.70.4.195');
    const watch = new NetworkWatch(store, () => lans, 60_000);
    const seen: boolean[] = [];
    watch.on('status', (s: { changed: boolean }) => seen.push(s.changed));
    watch.check();
    watch.check();
    lans = lanAt('10.70.2.102');
    watch.check();
    watch.check();
    expect(seen).toEqual([false, true]);
  });
});

describe('Wake-on-LAN after a network change', () => {
  it('sends the magic packet to every target, three times', async () => {
    const rx = dgram.createSocket('udp4');
    const got: Buffer[] = [];
    rx.on('message', (m) => got.push(m));
    await new Promise<void>((r) => rx.bind(0, '127.0.0.1', () => r()));
    const port = (rx.address() as { port: number }).port;
    try {
      await sendWol('30:56:0f:3e:93:88', ['127.0.0.1', '127.0.0.1'], port);
      await new Promise((r) => setTimeout(r, 100));
      expect(got).toHaveLength(6);
      expect(got[0].subarray(6, 12).toString('hex')).toBe('30560f3e9388');
    } finally {
      rx.close();
    }
  });

  it('refuses an empty target list', async () => {
    await expect(sendWol('30:56:0f:3e:93:88', [], 9)).rejects.toThrow();
  });
});
