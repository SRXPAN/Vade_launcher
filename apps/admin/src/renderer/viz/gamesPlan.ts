import type { InstalledSteamGame, PcRecord, PcRuntime } from '@vade/protocol';
import type { PcGamesResult } from '../../shared/api';
import { driveOfPath, SYSTEM_DRIVE } from '../diskSpacePlan';

/**
 * Pure planning for the "visual v2" games screen: where a game is on the hall plan (coverage), what installing it
 * on the missing PCs would do (which PCs get it, which are skipped and why, free space before -> after), and the
 * game x PC heatmap. Works only on what GamesView already has: the game rows, the PC list, runtimes and the
 * games lists the agents reported.
 */

/** Reserve on top of the game size: the same one the install dialog in GamesView uses for its low-space warning. */
export const INSTALL_MARGIN_BYTES = 5 * 1024 ** 3;

/** The part of GamesView's game row these screens need. */
export interface VizGameRow {
  appId: number;
  name: string;
  isClub: boolean;
  /** Copies on the PCs shown (pcId -> game) */
  installedOn: Map<number, InstalledSteamGame>;
}

export type GamesByPc = Record<number, PcGamesResult>;
export type RuntimesById = Record<number, PcRuntime>;

export type InstallTarget = { kind: 'auto' } | { kind: 'library'; path: string };

const AUTO: InstallTarget = { kind: 'auto' };
const cleanLib = (p: string) => p.replace(/[\\/]+$/, '');
const libKey = (p: string) => cleanLib(p).toLowerCase();

export const isOnline = (rt: PcRuntime | undefined) => rt?.link === 'online';
/** Online and its games list came back: only then "missing" means missing. */
export const hasGamesData = (pcId: number, runtimes: RuntimesById, byPc: GamesByPc) => isOnline(runtimes[pcId]) && Boolean(byPc[pcId]?.ok);

/** Steam libraries of a PC: reported ones plus those that hold games, without duplicates (as GamesView lists them). */
export function pcLibraries(r: PcGamesResult | undefined): string[] {
  if (!r?.ok) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...(r.libraries ?? []), ...r.games.map((g) => g.libraryPath)]) {
    const clean = cleanLib(raw);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out;
}

/** Free and total bytes of a drive ("D:") as the agent last reported them. */
export function diskOf(rt: PcRuntime | undefined, drive: string): { freeBytes: number; totalBytes: number } | null {
  const clean = drive.replace(/:$/, '').toUpperCase();
  if (!clean || clean === '?') return null;
  const d = rt?.status?.disks?.find((x) => x.drive.replace(/:$/, '').toUpperCase() === clean);
  return d ? { freeBytes: d.freeBytes, totalBytes: d.totalBytes } : null;
}

/** Average size of the installed copies; 0 when no copy reports a size (then it is unknown). */
export function estimateGameBytes(row: VizGameRow): number {
  const sizes = [...row.installedOn.values()].map((g) => g.sizeOnDiskBytes).filter((n) => n > 0);
  return sizes.length ? Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length) : 0;
}

/** Drive letter most copies sit on (a tie goes to a non-system drive, then alphabetically). */
export function majorityDrive(row: VizGameRow): string | null {
  const counts = new Map<string, number>();
  for (const g of row.installedOn.values()) {
    const d = driveOfPath(g.libraryPath);
    if (d !== '?') counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  const sys = (d: string) => (d === SYSTEM_DRIVE ? 1 : 0);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || sys(a[0]) - sys(b[0]) || a[0].localeCompare(b[0]))[0][0];
}

/**
 * Default target, the same one GamesView's install dialog preselects: the library holding most copies; if the game
 * is nowhere yet, a library every target PC has (non-system drive first, then most free space on the tightest PC);
 * otherwise "auto" (each PC picks its library with the most free space).
 */
export function defaultInstallTarget(row: VizGameRow, targetPcIds: number[], byPc: GamesByPc, runtimes: RuntimesById): InstallTarget {
  const existing = new Map<string, { path: string; count: number }>();
  for (const g of row.installedOn.values()) {
    const clean = cleanLib(g.libraryPath);
    if (!clean) continue;
    const cur = existing.get(libKey(clean));
    if (cur) cur.count++;
    else existing.set(libKey(clean), { path: clean, count: 1 });
  }
  if (existing.size > 0) return { kind: 'library', path: [...existing.values()].sort((a, b) => b.count - a.count)[0].path };
  if (targetPcIds.length === 0) return AUTO;
  const stats = new Map<string, { path: string; count: number; minFree: number; nonC: number }>();
  for (const pcId of targetPcIds) {
    for (const lib of pcLibraries(byPc[pcId])) {
      const drv = driveOfPath(lib);
      const free = diskOf(runtimes[pcId], drv)?.freeBytes ?? Number.MAX_SAFE_INTEGER;
      const cur = stats.get(libKey(lib));
      if (!cur) stats.set(libKey(lib), { path: lib, count: 1, minFree: free, nonC: drv !== '?' && drv !== SYSTEM_DRIVE ? 1 : 0 });
      else {
        cur.count++;
        cur.minFree = Math.min(cur.minFree, free);
      }
    }
  }
  const everywhere = [...stats.values()].filter((s) => s.count === targetPcIds.length);
  everywhere.sort((a, b) => b.nonC - a.nonC || b.minFree - a.minFree);
  return everywhere.length ? { kind: 'library', path: everywhere[0].path } : AUTO;
}

/** The library a PC would install into for this target (null: the PC has no such library / none known). */
export function resolveLibrary(target: InstallTarget, r: PcGamesResult | undefined, rt: PcRuntime | undefined): string | null {
  const libs = pcLibraries(r);
  if (libs.length === 0) return null;
  if (target.kind === 'library') return libs.find((l) => libKey(l) === libKey(target.path)) ?? null;
  // Same pick as GamesView's "auto": most free space, a non-system drive wins a tie.
  let best = libs[0];
  let bestFree = -1;
  let bestNonC = -1;
  for (const lib of libs) {
    const drv = driveOfPath(lib);
    const free = diskOf(rt, drv)?.freeBytes ?? -1;
    const nonC = drv !== '?' && drv !== SYSTEM_DRIVE ? 1 : 0;
    if (free > bestFree || (free === bestFree && nonC > bestNonC)) {
      best = lib;
      bestFree = free;
      bestNonC = nonC;
    }
  }
  return best;
}

/* ---------- A: coverage on the hall plan ---------- */

/**
 * installed / otherDrive: has it (otherDrive = not on the drive most copies are on);
 * missing / noSpace: a club game the PC lacks (noSpace = its target drive has less free than game + reserve);
 * absent: a non-club game the PC does not have (nothing to fix); offline / unknown: no data to judge.
 */
export type CoverState = 'installed' | 'otherDrive' | 'missing' | 'noSpace' | 'absent' | 'offline' | 'unknown';

export interface PcCover {
  pcId: number;
  state: CoverState;
  game?: InstalledSteamGame;
  /** Where the copy is, or the drive it would be installed to */
  drive?: string;
  freeBytes?: number | null;
}

export interface GameCover {
  majorityDrive: string | null;
  /** Estimated game size, 0 = unknown */
  sizeBytes: number;
  /** Size + reserve needed on the target drive, 0 when the size is unknown */
  neededBytes: number;
  target: InstallTarget;
  pcs: Record<number, PcCover>;
  counts: Record<CoverState, number>;
  /** PCs with data that lack a club game (missing + noSpace), sorted */
  missingPcIds: number[];
  /** PCs whose games list is known */
  withData: number;
}

export function gameCoverage(row: VizGameRow, pcs: PcRecord[], runtimes: RuntimesById, byPc: GamesByPc): GameCover {
  const majority = row.isClub ? majorityDrive(row) : null;
  const sizeBytes = estimateGameBytes(row);
  const neededBytes = sizeBytes > 0 ? sizeBytes + INSTALL_MARGIN_BYTES : 0;
  const lacking = pcs.filter((p) => hasGamesData(p.id, runtimes, byPc) && !row.installedOn.has(p.id)).map((p) => p.id);
  const target = defaultInstallTarget(row, lacking, byPc, runtimes);
  const counts: Record<CoverState, number> = { installed: 0, otherDrive: 0, missing: 0, noSpace: 0, absent: 0, offline: 0, unknown: 0 };
  const out: Record<number, PcCover> = {};
  let withData = 0;
  for (const p of pcs) {
    const rt = runtimes[p.id];
    const game = row.installedOn.get(p.id);
    let cover: PcCover;
    if (!isOnline(rt)) cover = { pcId: p.id, state: 'offline', game };
    else if (!byPc[p.id]?.ok) cover = { pcId: p.id, state: 'unknown' };
    else if (game) {
      const drive = driveOfPath(game.libraryPath);
      const state: CoverState = row.isClub && majority && drive !== majority ? 'otherDrive' : 'installed';
      cover = { pcId: p.id, state, game, drive, freeBytes: diskOf(rt, drive)?.freeBytes ?? null };
    } else if (!row.isClub) cover = { pcId: p.id, state: 'absent' };
    else {
      const lib = resolveLibrary(target, byPc[p.id], rt);
      const drive = lib ? driveOfPath(lib) : undefined;
      const free = drive ? (diskOf(rt, drive)?.freeBytes ?? null) : null;
      cover = { pcId: p.id, state: neededBytes > 0 && free !== null && free < neededBytes ? 'noSpace' : 'missing', drive, freeBytes: free };
    }
    if (cover.state !== 'offline' && cover.state !== 'unknown') withData++;
    counts[cover.state]++;
    out[p.id] = cover;
  }
  const missingPcIds = pcs
    .filter((p) => out[p.id].state === 'missing' || out[p.id].state === 'noSpace')
    .map((p) => p.id)
    .sort((a, b) => a - b);
  return { majorityDrive: majority, sizeBytes, neededBytes, target, pcs: out, counts, missingPcIds, withData };
}

/* ---------- A: install preview (before -> after) ---------- */

export type InstallBlock = 'offline' | 'unknown' | 'busy' | 'occupied' | 'noLibrary' | 'noSpace';

export interface InstallPcPlan {
  pcId: number;
  library: string | null;
  drive: string | null;
  freeBefore: number | null;
  freeAfter: number | null;
  totalBytes: number | null;
  block: InstallBlock | null;
}

export interface DriveChangePlan {
  drive: string;
  /** PCs that install onto this drive letter */
  pcCount: number;
  /** The PC left with the least free space on it (null when no PC reported this drive) */
  tightest: { pcId: number; freeBefore: number; freeAfter: number; totalBytes: number } | null;
}

export interface InstallPlan {
  sizeBytes: number;
  neededBytes: number;
  gets: InstallPcPlan[];
  skipped: InstallPcPlan[];
  /** PCs shown that have the game now / will have it after */
  haveBefore: number;
  haveAfter: number;
  total: number;
  /** Estimated download, 0 when the size is unknown */
  downloadBytes: number;
  drives: DriveChangePlan[];
}

/** What installing `row` onto every shown PC that lacks it would do, for a given target library. */
export function planInstall(row: VizGameRow, pcs: PcRecord[], runtimes: RuntimesById, byPc: GamesByPc, target: InstallTarget): InstallPlan {
  const sizeBytes = estimateGameBytes(row);
  const neededBytes = sizeBytes > 0 ? sizeBytes + INSTALL_MARGIN_BYTES : 0;
  const gets: InstallPcPlan[] = [];
  const skipped: InstallPcPlan[] = [];
  let haveBefore = 0;
  for (const p of [...pcs].sort((a, b) => a.id - b.id)) {
    if (row.installedOn.has(p.id)) {
      haveBefore++;
      continue;
    }
    const rt = runtimes[p.id];
    const r = byPc[p.id];
    const lib = r?.ok ? resolveLibrary(target, r, rt) : null;
    const drive = lib ? driveOfPath(lib) : null;
    const disk = drive ? diskOf(rt, drive) : null;
    const freeBefore = disk ? disk.freeBytes : null;
    const block: InstallBlock | null = !isOnline(rt)
      ? 'offline'
      : !r?.ok
        ? 'unknown'
        : rt?.status?.job
          ? 'busy'
          : rt?.status?.occupancy === 'occupied'
            ? 'occupied'
            : !lib
              ? 'noLibrary'
              : neededBytes > 0 && freeBefore !== null && freeBefore < neededBytes
                ? 'noSpace'
                : null;
    const plan: InstallPcPlan = {
      pcId: p.id,
      library: lib,
      drive,
      freeBefore,
      freeAfter: freeBefore === null ? null : block ? freeBefore : Math.max(0, freeBefore - sizeBytes),
      totalBytes: disk ? disk.totalBytes : null,
      block,
    };
    (block ? skipped : gets).push(plan);
  }
  const byDrive = new Map<string, DriveChangePlan>();
  for (const g of gets) {
    const key = g.drive ?? '?';
    const cur = byDrive.get(key) ?? { drive: key, pcCount: 0, tightest: null };
    cur.pcCount++;
    if (g.freeBefore !== null && g.freeAfter !== null && g.totalBytes !== null && (!cur.tightest || g.freeAfter < cur.tightest.freeAfter)) {
      cur.tightest = { pcId: g.pcId, freeBefore: g.freeBefore, freeAfter: g.freeAfter, totalBytes: g.totalBytes };
    }
    byDrive.set(key, cur);
  }
  return {
    sizeBytes,
    neededBytes,
    gets,
    skipped,
    haveBefore,
    haveAfter: haveBefore + gets.length,
    total: pcs.length,
    downloadBytes: sizeBytes * gets.length,
    drives: [...byDrive.values()].sort((a, b) => a.drive.localeCompare(b.drive)),
  };
}

export interface LibraryOption {
  path: string;
  drive: string;
  /** PCs (of those given) that have this library */
  pcCount: number;
  /** Copies of the game already in it */
  copies: number;
}

/** Libraries to offer as the install target, best first (as the install dialog orders them). */
export function libraryOptions(row: VizGameRow, pcIds: number[], byPc: GamesByPc): LibraryOption[] {
  const map = new Map<string, LibraryOption>();
  for (const pcId of pcIds) {
    for (const lib of pcLibraries(byPc[pcId])) {
      const cur = map.get(libKey(lib));
      if (cur) cur.pcCount++;
      else map.set(libKey(lib), { path: lib, drive: driveOfPath(lib), pcCount: 1, copies: 0 });
    }
  }
  for (const g of row.installedOn.values()) {
    const opt = map.get(libKey(g.libraryPath));
    if (opt) opt.copies++;
  }
  const nonC = (o: LibraryOption) => (o.drive !== SYSTEM_DRIVE ? 1 : 0);
  return [...map.values()].sort((a, b) => b.copies - a.copies || nonC(b) - nonC(a) || b.pcCount - a.pcCount || a.path.localeCompare(b.path));
}

export const sameTarget = (a: InstallTarget, b: InstallTarget) =>
  a.kind === b.kind && (a.kind === 'auto' || (b.kind === 'library' && libKey(a.path) === libKey(b.path)));

/* ---------- B: heatmap game x PC ---------- */

/** installed / otherDrive / missing: club game; alien: a non-club game is on the PC; absent: it is not; unknown: no data. */
export type HeatCell = 'installed' | 'otherDrive' | 'missing' | 'alien' | 'absent' | 'unknown';

export interface HeatRow<R extends VizGameRow> {
  row: R;
  cells: Record<number, HeatCell>;
  /** PCs that have the game */
  have: number;
  /** PCs with a known games list */
  withData: number;
  majorityDrive: string | null;
  /** Bytes all copies take */
  totalBytes: number;
}

export function heatCell(row: VizGameRow, pcId: number, majority: string | null, runtimes: RuntimesById, byPc: GamesByPc): HeatCell {
  if (!hasGamesData(pcId, runtimes, byPc)) return 'unknown';
  const g = row.installedOn.get(pcId);
  if (!g) return row.isClub ? 'missing' : 'absent';
  if (!row.isClub) return 'alien';
  return majority && driveOfPath(g.libraryPath) !== majority ? 'otherDrive' : 'installed';
}

/** Rows for the heatmap: club games first (in the club list's order), then the rest by how many PCs have them. */
export function heatRows<R extends VizGameRow>(rows: R[], pcs: PcRecord[], runtimes: RuntimesById, byPc: GamesByPc, clubAppIds: number[]): HeatRow<R>[] {
  const order = new Map(clubAppIds.map((id, i) => [id, i]));
  const withData = pcs.filter((p) => hasGamesData(p.id, runtimes, byPc)).length;
  const out = rows.map((row) => {
    const majority = row.isClub ? majorityDrive(row) : null;
    const cells: Record<number, HeatCell> = {};
    let have = 0;
    for (const p of pcs) {
      cells[p.id] = heatCell(row, p.id, majority, runtimes, byPc);
      if (row.installedOn.has(p.id)) have++;
    }
    const totalBytes = [...row.installedOn.values()].reduce((s, g) => s + Math.max(0, g.sizeOnDiskBytes || 0), 0);
    return { row, cells, have, withData, majorityDrive: majority, totalBytes };
  });
  return out.sort((a, b) => {
    if (a.row.isClub !== b.row.isClub) return a.row.isClub ? -1 : 1;
    if (a.row.isClub) return (order.get(a.row.appId) ?? 1e9) - (order.get(b.row.appId) ?? 1e9) || a.row.name.localeCompare(b.row.name);
    return b.have - a.have || b.totalBytes - a.totalBytes || a.row.name.localeCompare(b.row.name);
  });
}

export interface HeatSummary {
  /** Club game copies missing on PCs with data */
  clubMissing: number;
  otherDrive: number;
  /** Non-club games present on at least one PC, and the bytes they take */
  alienGames: number;
  alienBytes: number;
}

export function heatSummary(rows: HeatRow<VizGameRow>[]): HeatSummary {
  const s: HeatSummary = { clubMissing: 0, otherDrive: 0, alienGames: 0, alienBytes: 0 };
  for (const r of rows) {
    for (const c of Object.values(r.cells)) {
      if (c === 'missing') s.clubMissing++;
      else if (c === 'otherDrive') s.otherDrive++;
    }
    if (!r.row.isClub && r.have > 0) {
      s.alienGames++;
      s.alienBytes += r.totalBytes;
    }
  }
  return s;
}

/** PCs grouped by zone for the heatmap columns: zones in the order of their lowest PC number, PCs by number. */
export function zoneGroups(pcs: PcRecord[]): Array<{ zone: string; pcIds: number[] }> {
  const map = new Map<string, number[]>();
  for (const p of [...pcs].sort((a, b) => a.id - b.id)) {
    const list = map.get(p.zone) ?? [];
    list.push(p.id);
    map.set(p.zone, list);
  }
  return [...map.entries()].map(([zone, pcIds]) => ({ zone, pcIds }));
}

/** The Steam drive with the least free space on a PC (null if its libraries or disks are unknown). */
export function tightestSteamDrive(r: PcGamesResult | undefined, rt: PcRuntime | undefined): { drive: string; freeBytes: number; totalBytes: number } | null {
  let best: { drive: string; freeBytes: number; totalBytes: number } | null = null;
  for (const drive of new Set(pcLibraries(r).map((l) => driveOfPath(l)))) {
    const d = diskOf(rt, drive);
    if (d && (!best || d.freeBytes < best.freeBytes)) best = { drive, ...d };
  }
  return best;
}
