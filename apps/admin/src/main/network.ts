import { EventEmitter } from 'node:events';
import { checkClubNetwork, hostsInCidr, ipInCidr, planIpMovesByMac, type IpMovePlan, type LanInterface, type PcRecord } from '@vade/protocol';
import type { NetworkStatus, ScanHost, ScanProgress } from '../shared/api';
import { lanNow, scanNetwork } from './scanner';

interface NetworkSource {
  settings: { network: { subnet: string; broadcast: string; agentPort: number } };
  pcs: PcRecord[];
}

export function networkStatus(store: NetworkSource, lans: LanInterface[]): NetworkStatus {
  const { subnet, broadcast } = store.settings.network;
  const check = checkClubNetwork(subnet, lans);
  const pcsOutside = lans.length === 0 ? 0 : store.pcs.filter((p) => !inOwnLan(p.ip, lans)).length;
  return { savedSubnet: subnet, savedBroadcast: broadcast, lans, changed: check.changed, suggestion: check.suggestion, pcsOutside };
}

/**
 * Watches this PC's network (cheap: os.networkInterfaces every 20 s) and emits 'status' when it
 * changes, e.g. a new router renumbered the LAN and the saved club subnet no longer fits.
 */
export class NetworkWatch extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private last = '';

  constructor(
    private readonly store: NetworkSource,
    private readonly read: () => LanInterface[] = lanNow,
    private readonly intervalMs = 20_000,
  ) {
    super();
  }

  start(): void {
    this.check();
    this.timer = setInterval(() => this.check(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status(): NetworkStatus {
    return networkStatus(this.store, this.read());
  }

  /** Re-reads the network; emits 'status' only when something changed. */
  check(): NetworkStatus {
    const s = this.status();
    const key = JSON.stringify(s);
    if (key !== this.last) {
      this.last = key;
      this.emit('status', s);
    }
    return s;
  }
}

/** Is this IP in one of this PC's networks, i.e. can it be reached (and woken) directly at all? */
export function inOwnLan(ip: string, lans: LanInterface[]): boolean {
  return lans.some((l) => ipInCidr(ip, l.cidr));
}

/** Where to look for the PCs: the saved club subnet while this PC is in it, otherwise every network of this PC. */
export function relocateCidrs(savedSubnet: string, lans: LanInterface[]): string[] {
  const inSaved = lans.length === 0 || lans.some((l) => ipInCidr(l.ip, savedSubnet));
  return [...new Set(inSaved ? [savedSubnet] : lans.map((l) => l.cidr))];
}

export interface RelocateScan {
  scanned: string[];
  hosts: ScanHost[];
  plan: IpMovePlan;
}

/**
 * Scans (ping + agent port + ARP) the networks from relocateCidrs, or takes a finished scan,
 * and plans the IP updates by MAC. Changes nothing: the caller applies the plan.
 */
export async function scanForPcs(
  store: NetworkSource,
  opts: { hosts?: ScanHost[]; lans?: LanInterface[]; onProgress?: (p: ScanProgress) => void; scan?: typeof scanNetwork } = {},
): Promise<RelocateScan> {
  const lans = opts.lans ?? lanNow();
  const scanned = opts.hosts ? [] : relocateCidrs(store.settings.network.subnet, lans);
  let hosts = opts.hosts ?? [];
  if (!opts.hosts) {
    const scan = opts.scan ?? scanNetwork;
    const total = scanned.reduce((n, c) => n + hostsInCidr(c, 1024).length, 0);
    let offset = 0;
    for (const cidr of scanned) {
      const size = hostsInCidr(cidr, 1024).length;
      const base = offset;
      hosts = hosts.concat(await scan(cidr, store.settings.network.agentPort, (p) => opts.onProgress?.({ done: base + p.done, total })));
      offset += size;
    }
  }
  const sightings = hosts.filter((h) => !h.self).map((h) => ({ ip: h.ip, mac: h.mac }));
  return { scanned, hosts, plan: planIpMovesByMac(store.pcs, sightings) };
}
