import dgram from 'node:dgram';
import { normalizeMac } from '@vade/protocol';
import { L } from '../shared/l10n';

/** 6 x 0xFF followed by the MAC address 16 times. */
export function magicPacket(mac: string): Buffer {
  const norm = normalizeMac(mac);
  if (!norm) throw new Error(L`Некоректна MAC-адреса: ${mac}`);
  const macBytes = Buffer.from(norm.replace(/:/g, ''), 'hex');
  const pkt = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) macBytes.copy(pkt, 6 + i * 6);
  return pkt;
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
