import { intToIp, ipToInt, isValidIPv4, normalizeMac, parseCidr } from './validate';

/**
 * Adapter names that are not the club LAN: VMs, VPNs, Bluetooth. Shared by the agent (beacons)
 * and the admin (which network is "this PC's network" now).
 */
export const VIRTUAL_NIC_RE = /vethernet|wsl|hyper-v|vmware|virtualbox|vbox|docker|tailscale|zerotier|hamachi|radmin|wireguard|tun|tap|loopback|bluetooth/i;

/** One IPv4 address of a real network adapter, with the subnet it sits in. */
export interface LanInterface {
  name: string;
  ip: string;
  mac: string;
  /** e.g. 10.70.2.0/24 */
  cidr: string;
  /** e.g. 10.70.2.255 */
  broadcast: string;
}

/** The shape of os.networkInterfaces(), loose enough for tests. */
export type NicTable = Record<
  string,
  Array<{ family: string | number; internal: boolean; address: string; netmask: string; mac: string }> | undefined
>;

/** 255.255.255.0 -> 24; null for a non-contiguous or malformed mask. */
export function prefixFromNetmask(mask: string): number | null {
  if (!isValidIPv4(mask)) return null;
  const n = ipToInt(mask);
  let prefix = 0;
  while (prefix < 32 && (n & (0x80000000 >>> prefix)) !== 0) prefix++;
  const rebuilt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return rebuilt === n ? prefix : null;
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const c = parseCidr(cidr);
  if (!c || !isValidIPv4(ip)) return false;
  const n = ipToInt(ip);
  return n >= c.network && n <= c.broadcast;
}

function isPrivateIPv4(ip: string): boolean {
  return ipInCidr(ip, '10.0.0.0/8') || ipInCidr(ip, '172.16.0.0/12') || ipInCidr(ip, '192.168.0.0/16');
}

/**
 * Real LAN addresses of this PC: IPv4, not loopback, not 169.254.x.x (no DHCP answer),
 * not a VM / VPN adapter. Private addresses come first.
 */
export function lanInterfaces(table: NicTable): LanInterface[] {
  const out: LanInterface[] = [];
  for (const [name, addrs] of Object.entries(table)) {
    if (VIRTUAL_NIC_RE.test(name)) continue;
    for (const a of addrs ?? []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal) continue;
      if (!isValidIPv4(a.address) || ipInCidr(a.address, '169.254.0.0/16')) continue;
      const prefix = prefixFromNetmask(a.netmask);
      if (prefix === null || prefix < 8 || prefix > 30) continue;
      const mask = (0xffffffff << (32 - prefix)) >>> 0;
      const network = (ipToInt(a.address) & mask) >>> 0;
      out.push({
        name,
        ip: a.address,
        mac: normalizeMac(a.mac ?? '') ?? '',
        cidr: `${intToIp(network)}/${prefix}`,
        broadcast: intToIp((network | (~mask >>> 0)) >>> 0),
      });
    }
  }
  return out.sort((x, y) => Number(isPrivateIPv4(y.ip)) - Number(isPrivateIPv4(x.ip)));
}

export interface ClubNetworkCheck {
  /** This PC has a LAN address, and none of them is inside the saved club subnet. */
  changed: boolean;
  lans: LanInterface[];
  /** The network to switch the settings to when `changed`. */
  suggestion: LanInterface | null;
}

/**
 * Is this (admin) PC still inside the club subnet from the settings? After a new router or
 * provider the LAN is renumbered (10.70.4.0/24 -> 10.70.2.0/24) and every saved IP is stale.
 */
export function checkClubNetwork(savedSubnet: string, lans: LanInterface[]): ClubNetworkCheck {
  const inSaved = lans.some((l) => ipInCidr(l.ip, savedSubnet));
  const changed = lans.length > 0 && !inSaved;
  return { changed, lans, suggestion: changed ? lans[0] : null };
}

/** WoL / beacon targets: the given addresses, every local subnet broadcast and 255.255.255.255, once each. */
export function broadcastTargets(extra: string[], lans: LanInterface[]): string[] {
  const out: string[] = [];
  for (const ip of [...extra, ...lans.map((l) => l.broadcast), '255.255.255.255']) {
    const clean = String(ip ?? '').trim();
    if (isValidIPv4(clean) && clean !== '0.0.0.0' && !out.includes(clean)) out.push(clean);
  }
  return out;
}

/** A device seen on the network (scan / ARP / beacon). */
export interface LanSighting {
  ip: string;
  mac: string | null;
}

export interface IpMove {
  id: number;
  from: string;
  to: string;
  mac: string;
}

export interface IpMovePlan {
  /** PCs whose MAC was seen at a new IP. Applied together, so two PCs may swap addresses. */
  moves: IpMove[];
  /** PCs whose MAC was seen at all (moved or not). */
  found: number[];
  /** The new IP is still held by a PC that was not seen: left alone, reported. */
  blocked: Array<IpMove & { heldBy: number }>;
}

const IGNORED_MACS = new Set(['00:00:00:00:00:00', 'ff:ff:ff:ff:ff:ff']);

/**
 * Finds PCs by their MAC among the devices seen on the network and plans the IP updates.
 * A MAC seen at two IPs, or an IP answered by two MACs, is ambiguous and skipped.
 */
export function planIpMovesByMac(pcs: Array<{ id: number; ip: string; mac: string }>, sightings: LanSighting[]): IpMovePlan {
  const ipsByMac = new Map<string, Set<string>>();
  const macsByIp = new Map<string, Set<string>>();
  for (const s of sightings) {
    const mac = s.mac ? normalizeMac(s.mac) : null;
    if (!mac || IGNORED_MACS.has(mac) || mac.startsWith('01:00:5e') || !isValidIPv4(s.ip)) continue;
    if (!ipsByMac.has(mac)) ipsByMac.set(mac, new Set());
    ipsByMac.get(mac)!.add(s.ip);
    if (!macsByIp.has(s.ip)) macsByIp.set(s.ip, new Set());
    macsByIp.get(s.ip)!.add(mac);
  }

  const found: number[] = [];
  const wanted: IpMove[] = [];
  for (const pc of pcs) {
    const mac = normalizeMac(pc.mac ?? '');
    const ips = mac ? ipsByMac.get(mac) : undefined;
    if (!mac || !ips || ips.size !== 1) continue;
    const ip = [...ips][0];
    if ((macsByIp.get(ip)?.size ?? 0) !== 1) continue;
    found.push(pc.id);
    if (ip !== pc.ip) wanted.push({ id: pc.id, from: pc.ip, to: ip, mac });
  }

  // Two records with one MAC (a hand-edited pcs.json) would both claim one IP: skip them.
  const targets = new Map<string, number>();
  for (const m of wanted) targets.set(m.to, (targets.get(m.to) ?? 0) + 1);

  // A target IP is free when no PC holds it, or its holder moves away in the same plan.
  // Dropping a blocked move can block another one, so repeat until nothing changes.
  let moves = wanted.filter((m) => targets.get(m.to) === 1);
  const blocked: IpMovePlan['blocked'] = [];
  for (;;) {
    const leaving = new Set(moves.map((m) => m.id));
    const next: IpMove[] = [];
    for (const m of moves) {
      const holder = pcs.find((p) => p.id !== m.id && p.ip === m.to && !leaving.has(p.id));
      if (holder) blocked.push({ ...m, heldBy: holder.id });
      else next.push(m);
    }
    if (next.length === moves.length) break;
    moves = next;
  }
  return { moves, found, blocked };
}
