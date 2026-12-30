import { describe, expect, it } from 'vitest';
import {
  broadcastTargets,
  checkClubNetwork,
  ipInCidr,
  lanInterfaces,
  planIpMovesByMac,
  prefixFromNetmask,
  type NicTable,
} from '../src/lan';

const nic = (address: string, netmask = '255.255.255.0', mac = '30:56:0f:3e:00:01') => ({ family: 'IPv4', internal: false, address, netmask, mac });

describe('this PC\u2019s LAN', () => {
  it('reads prefixes and subnets', () => {
    expect(prefixFromNetmask('255.255.255.0')).toBe(24);
    expect(prefixFromNetmask('255.255.252.0')).toBe(22);
    expect(prefixFromNetmask('255.0.255.0')).toBeNull();
    expect(ipInCidr('10.70.2.102', '10.70.2.0/24')).toBe(true);
    expect(ipInCidr('10.70.4.112', '10.70.2.0/24')).toBe(false);
  });

  it('keeps real adapters only, private addresses first', () => {
    const table: NicTable = {
      'vEthernet (WSL)': [nic('172.20.0.1', '255.255.240.0')],
      Loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1', netmask: '255.0.0.0', mac: '00:00:00:00:00:00' }],
      'Wi-Fi': [nic('169.254.10.3', '255.255.0.0')],
      Public: [nic('85.10.1.5')],
      Ethernet: [nic('10.70.2.102'), { family: 'IPv6', internal: false, address: 'fe80::1', netmask: 'ffff::', mac: '' }],
    };
    const lans = lanInterfaces(table);
    expect(lans.map((l) => [l.name, l.ip, l.cidr, l.broadcast])).toEqual([
      ['Ethernet', '10.70.2.102', '10.70.2.0/24', '10.70.2.255'],
      ['Public', '85.10.1.5', '85.10.1.0/24', '85.10.1.255'],
    ]);
  });

  it('notices that a new router renumbered the club network', () => {
    const lans = lanInterfaces({ Ethernet: [nic('10.70.2.102')] });
    const moved = checkClubNetwork('10.70.4.0/24', lans);
    expect(moved.changed).toBe(true);
    expect(moved.suggestion?.cidr).toBe('10.70.2.0/24');
    expect(checkClubNetwork('10.70.2.0/24', lans).changed).toBe(false);
    // No network at all (cable out) is not a "new network".
    expect(checkClubNetwork('10.70.4.0/24', []).changed).toBe(false);
  });

  it('sends broadcasts to the saved, the current and the global address once each', () => {
    const lans = lanInterfaces({ Ethernet: [nic('10.70.2.102')] });
    expect(broadcastTargets(['10.70.4.255', 'junk', '10.70.2.255'], lans)).toEqual(['10.70.4.255', '10.70.2.255', '255.255.255.255']);
  });
});

describe('finding PCs by MAC', () => {
  const pcs = [
    { id: 1, ip: '10.70.4.112', mac: '30:56:0f:3e:93:88' },
    { id: 2, ip: '10.70.4.115', mac: '30:56:0f:3e:91:0a' },
    { id: 3, ip: '10.70.4.118', mac: '30:56:0f:3e:91:83' },
  ];

  it('moves a renumbered network and reports who was not seen', () => {
    const plan = planIpMovesByMac(pcs, [
      { ip: '10.70.2.20', mac: '30-56-0F-3E-93-88' },
      { ip: '10.70.2.21', mac: '30:56:0f:3e:91:0a' },
      { ip: '10.70.2.254', mac: 'd0:ea:11:0d:a5:44' },
      { ip: '10.70.2.30', mac: null },
    ]);
    expect(plan.moves).toEqual([
      { id: 1, from: '10.70.4.112', to: '10.70.2.20', mac: '30:56:0f:3e:93:88' },
      { id: 2, from: '10.70.4.115', to: '10.70.2.21', mac: '30:56:0f:3e:91:0a' },
    ]);
    expect(plan.found).toEqual([1, 2]);
    expect(plan.blocked).toEqual([]);
  });

  it('lets two PCs swap addresses, but not take the IP of a PC that was not seen', () => {
    const swap = planIpMovesByMac(pcs, [
      { ip: '10.70.4.115', mac: '30:56:0f:3e:93:88' },
      { ip: '10.70.4.112', mac: '30:56:0f:3e:91:0a' },
    ]);
    expect(swap.moves.map((m) => [m.id, m.to])).toEqual([
      [1, '10.70.4.115'],
      [2, '10.70.4.112'],
    ]);
    const taken = planIpMovesByMac(pcs, [{ ip: '10.70.4.118', mac: '30:56:0f:3e:93:88' }]);
    expect(taken.moves).toEqual([]);
    expect(taken.blocked).toEqual([{ id: 1, from: '10.70.4.112', to: '10.70.4.118', mac: '30:56:0f:3e:93:88', heldBy: 3 }]);
  });

  it('skips a MAC seen at two IPs and an IP answered by two MACs', () => {
    const plan = planIpMovesByMac(pcs, [
      { ip: '10.70.2.20', mac: '30:56:0f:3e:93:88' },
      { ip: '10.70.2.40', mac: '30:56:0f:3e:93:88' },
      { ip: '10.70.2.21', mac: '30:56:0f:3e:91:0a' },
      { ip: '10.70.2.21', mac: '02:00:00:00:00:99' },
    ]);
    expect(plan.moves).toEqual([]);
    expect(plan.found).toEqual([]);
  });

  it('a blocked move unblocks nothing it relied on', () => {
    // 1 -> .115 (held by 2), 2 -> .118 (held by 3, not seen): 2 is blocked, so 1 is blocked too.
    const plan = planIpMovesByMac(pcs, [
      { ip: '10.70.4.115', mac: '30:56:0f:3e:93:88' },
      { ip: '10.70.4.118', mac: '30:56:0f:3e:91:0a' },
    ]);
    expect(plan.moves).toEqual([]);
    expect(plan.blocked.map((b) => [b.id, b.heldBy])).toEqual([
      [2, 3],
      [1, 2],
    ]);
  });
});
