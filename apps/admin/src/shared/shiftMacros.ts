/**
 * Pure partitioning & pre-shift health check helpers shared by ShiftMacroModal and the Rules Engine.
 */
import {
  evaluateHealth,
  isDisplayPc,
  resolveHealthThresholds,
  worstDiskLevel,
  type AlertSettings,
  type Occupancy,
  type PcRecord,
  type PcRuntime,
} from '@vade/protocol';

export interface OpenHallPartitions {
  gamingPcs: PcRecord[];
  displayPcs: PcRecord[];
  scopedPcs: PcRecord[];
  skippedRepair: PcRecord[];
  activePcs: PcRecord[];
  alreadyOnline: PcRecord[];
  toWake: PcRecord[];
  onlineDisplays: PcRecord[];
  offlineDisplays: PcRecord[];
}

export interface LowHzRow {
  pc: PcRecord;
  actualHz: number;
  targetHz: number;
}

export type OpenHallIssueKind = 'linkError' | 'lastJobError' | 'diskCritAlert' | 'repairBadge' | 'health' | 'note';

export interface OpenHallIssueItem {
  kind: OpenHallIssueKind;
  text?: string;
  level: 'warn' | 'crit' | 'note';
}

export interface OpenHallIssueRow {
  pc: PcRecord;
  items: OpenHallIssueItem[];
}

export interface CloseHallPartitions {
  gamingPcs: PcRecord[];
  displayPcs: PcRecord[];
  freeOnline: PcRecord[];
  occupied: PcRecord[];
  offline: PcRecord[];
  onlineDisplays: PcRecord[];
}

function runtimeOccupancy(rt: PcRuntime | undefined): Occupancy {
  if (!rt || rt.link !== 'online' || !rt.status) return 'unknown';
  return rt.status.occupancy ?? 'unknown';
}

/**
 * Splits club PCs into gaming vs display agents and computes open-hall wake/repair targets.
 */
export function partitionOpenHallPcs(
  pcs: PcRecord[],
  runtimes: (id: number) => PcRuntime | undefined,
  zone = 'all',
): OpenHallPartitions {
  const gamingPcs = pcs.filter((p) => !isDisplayPc(p, runtimes(p.id))).sort((a, b) => a.id - b.id);
  const displayPcs = pcs.filter((p) => isDisplayPc(p, runtimes(p.id))).sort((a, b) => a.id - b.id);
  const scopedPcs = zone === 'all' ? gamingPcs : gamingPcs.filter((p) => p.zone.toLowerCase() === zone.toLowerCase());

  const skippedRepair: PcRecord[] = [];
  const activePcs: PcRecord[] = [];
  const alreadyOnline: PcRecord[] = [];
  const toWake: PcRecord[] = [];

  for (const pc of scopedPcs) {
    if (pc.serviceNote?.outOfService) {
      skippedRepair.push(pc);
      continue;
    }
    activePcs.push(pc);
    if (runtimes(pc.id)?.link === 'online') alreadyOnline.push(pc);
    else toWake.push(pc);
  }

  const onlineDisplays = displayPcs.filter((p) => runtimes(p.id)?.link === 'online');
  const offlineDisplays = displayPcs.filter((p) => runtimes(p.id)?.link !== 'online' && !p.serviceNote?.outOfService);

  return {
    gamingPcs,
    displayPcs,
    scopedPcs,
    skippedRepair,
    activePcs,
    alreadyOnline,
    toWake,
    onlineDisplays,
    offlineDisplays,
  };
}

/**
 * Collects refresh-rate warnings and hardware/link/disk/repair issues across scoped gaming PCs.
 */
export function collectOpenHallIssues(
  scopedPcs: PcRecord[],
  alreadyOnline: PcRecord[],
  runtimes: (id: number) => PcRuntime | undefined,
  alerts: AlertSettings,
): { lowHzRows: LowHzRow[]; issueRows: OpenHallIssueRow[] } {
  const lowHzRows: LowHzRow[] = [];
  for (const pc of alreadyOnline) {
    const rt = runtimes(pc.id);
    const health = rt?.status?.health;
    const issues = evaluateHealth(health, alerts, pc.zone);
    if (!issues.some((i) => i.kind === 'refreshRate')) continue;
    const targetHz = resolveHealthThresholds(alerts, pc.zone).minRefreshRateHz || 240;
    lowHzRows.push({ pc, actualHz: health?.refreshRateHz ?? 0, targetHz });
  }

  const issueRows: OpenHallIssueRow[] = [];
  for (const pc of scopedPcs) {
    const rt = runtimes(pc.id);
    const online = rt?.link === 'online';
    const items: OpenHallIssueItem[] = [];

    if (rt?.link === 'auth-failed' || rt?.link === 'incompatible') {
      items.push({ kind: 'linkError', text: rt.lastError || undefined, level: 'crit' });
    }
    if (online && rt?.status?.lastJob?.result === 'errors') {
      items.push({ kind: 'lastJobError', level: 'crit' });
    }
    if (online && worstDiskLevel(rt?.status?.disks, alerts) === 'crit') {
      items.push({ kind: 'diskCritAlert', level: 'crit' });
    }
    if (online) {
      for (const hi of evaluateHealth(rt?.status?.health, alerts, pc.zone)) {
        if (hi.kind === 'refreshRate') continue;
        items.push({ kind: 'health', text: hi.message, level: hi.level });
      }
    }
    if (pc.serviceNote?.outOfService) {
      items.push({ kind: 'repairBadge', level: 'warn' });
    }
    if (pc.serviceNote?.text?.trim()) {
      items.push({ kind: 'note', text: pc.serviceNote.text.trim(), level: 'note' });
    }
    if (items.length > 0) issueRows.push({ pc, items });
  }

  return { lowHzRows, issueRows };
}

/**
 * Splits club PCs for closing shift: free online PCs (safe to clean), occupied, offline, and online displays.
 */
export function partitionCloseHallPcs(
  pcs: PcRecord[],
  runtimes: (id: number) => PcRuntime | undefined,
): CloseHallPartitions {
  const gamingPcs = pcs.filter((p) => !isDisplayPc(p, runtimes(p.id))).sort((a, b) => a.id - b.id);
  const displayPcs = pcs.filter((p) => isDisplayPc(p, runtimes(p.id))).sort((a, b) => a.id - b.id);

  const freeOnline: PcRecord[] = [];
  const occupied: PcRecord[] = [];
  const offline: PcRecord[] = [];

  for (const pc of gamingPcs) {
    const rt = runtimes(pc.id);
    if (rt?.link !== 'online') {
      offline.push(pc);
    } else if (runtimeOccupancy(rt) === 'free') {
      freeOnline.push(pc);
    } else {
      occupied.push(pc);
    }
  }

  const onlineDisplays = displayPcs.filter((p) => runtimes(p.id)?.link === 'online');

  return {
    gamingPcs,
    displayPcs,
    freeOnline,
    occupied,
    offline,
    onlineDisplays,
  };
}
