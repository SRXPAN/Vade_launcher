import { lanInterfaces } from '@vade/protocol';
import { describe, expect, it } from 'vitest';
import { firewallRelaxScript, relaxFirewallPin } from '../src/firewall';
import { peerAllowed } from '../src/server';

const lansIn = (address: string) =>
  lanInterfaces({ Ethernet: [{ family: 'IPv4', internal: false, address, netmask: '255.255.255.0', mac: '30:56:0f:3e:93:88' }] });

describe('who may connect to the agent', () => {
  it('lets anyone try when nothing is pinned (the club key decides)', () => {
    expect(peerAllowed('10.70.9.9', [], lansIn('10.70.2.20'))).toBe(true);
  });

  it('a pinned admin IP no longer locks out an admin of the own subnet after the LAN was renumbered', () => {
    // Installed while the admin was 10.70.4.195; the new router moved everyone to 10.70.2.0/24.
    const pins = ['10.70.4.195'];
    expect(peerAllowed('10.70.2.102', pins, lansIn('10.70.2.20'))).toBe(true);
    expect(peerAllowed('10.70.4.195', pins, lansIn('10.70.2.20'))).toBe(true);
    expect(peerAllowed('127.0.0.1', pins, [])).toBe(true);
    // A stranger from another network still needs to be listed.
    expect(peerAllowed('192.168.50.7', pins, lansIn('10.70.2.20'))).toBe(false);
  });
});

describe('firewall rule of older installs', () => {
  it('widens a pinned rule to LocalSubnet and keeps the pins, quoting only valid IPs', () => {
    const script = firewallRelaxScript(['10.70.4.195', "1.2.3.4'; Remove-Item C:\\ -Recurse; '"]);
    expect(script).toContain("Get-NetFirewallRule -DisplayName 'Vade Agent'");
    expect(script).toContain("-RemoteAddress (@('LocalSubnet') + @('10.70.4.195'))");
    expect(script).not.toContain('Remove-Item');
    expect(script).toContain("$have -contains 'LocalSubnet'");
  });

  it('runs only when agent.json pins an admin IP, and never directly (dry-run is honoured by Sys)', async () => {
    const calls: Array<{ script: string; mutating: boolean }> = [];
    const logs: string[] = [];
    const sys = {
      powershell: async (script: string, opts: { mutating: boolean }) => {
        calls.push({ script, mutating: opts.mutating });
        return { code: 0, stdout: 'updated\n', stderr: '' };
      },
    };
    const log = { info: (m: string) => logs.push(m), warn: (m: string) => logs.push(m) };
    await relaxFirewallPin(sys as never, log as never, []);
    expect(calls).toHaveLength(0);
    await relaxFirewallPin(sys as never, log as never, ['10.70.4.195']);
    expect(calls).toHaveLength(1);
    expect(calls[0].mutating).toBe(true);
    expect(logs[0]).toContain('всієї підмережі');
  });
});
