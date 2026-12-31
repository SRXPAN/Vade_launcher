import dgram from 'node:dgram';
import { wolPacket } from '@vade/protocol/node';
import { L } from '../shared/l10n';

/** 6 x 0xFF followed by the MAC address 16 times. */
export function magicPacket(mac: string): Buffer {
  const pkt = wolPacket(mac);
  if (!pkt) throw new Error(L`Некоректна MAC-адреса: ${mac}`);
  return pkt;
}

/** An online agent that could send the magic packet for the admin PC. */
export interface WolHelper {
  id: number;
  display: boolean;
  ips: string[];
}

const net24 = (ip: string) => ip.split('.').slice(0, 3).join('.');

/**
 * Whom to ask to wake a PC in a network this admin PC is not in: a display PC first (always on), then
 * PCs of the target's own /24. Only the latter surely share its broadcast domain, so at most one
 * display of another network is asked before them.
 */
export function wolHelpers(targetIp: string, online: WolHelper[]): WolHelper[] {
  const near = (h: WolHelper) => h.ips.some((ip) => net24(ip) === net24(targetIp));
  const rank = (h: WolHelper) => (h.display ? (near(h) ? 0 : 1) : near(h) ? 2 : 3);
  const sorted = online.filter((h) => rank(h) < 3).sort((a, b) => rank(a) - rank(b) || a.id - b.id);
  const far = sorted.find((h) => rank(h) === 1);
  return sorted.filter((h) => rank(h) !== 1 || h === far);
}

/**
 * Sends the magic packet 3 times to every target: the club subnet broadcast from the settings,
 * the broadcast of each network this PC is in now, and 255.255.255.255. After a new router the
 * saved broadcast (10.70.4.255) is gone, the current one (10.70.2.255) still wakes the PCs.
 * One failing target does not stop the others; it throws only when every send failed.
 */
export async function sendWol(mac: string, targets: string[], port: number): Promise<void> {
  const pkt = magicPacket(mac);
  if (targets.length === 0) throw new Error(L`Немає адреси для Wake-on-LAN`);
  const sock = dgram.createSocket('udp4');
  await new Promise<void>((resolve, reject) => {
    sock.once('error', reject);
    sock.bind(() => {
      sock.setBroadcast(true);
      resolve();
    });
  });
  const send = (host: string) =>
    new Promise<void>((resolve, reject) => sock.send(pkt, port, host, (err) => (err ? reject(err) : resolve())));
  let sent = 0;
  let lastError: unknown = null;
  try {
    for (let i = 0; i < 3; i++) {
      for (const host of targets) {
        try {
          await send(host);
          sent++;
        } catch (e) {
          lastError = e;
        }
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  } finally {
    sock.close();
  }
  if (sent === 0) throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
