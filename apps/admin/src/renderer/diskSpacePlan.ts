import type { DiskInfo, InstalledSteamGame } from '@vade/protocol';

/** Windows system drive of the club PCs (the agent does not report it). Games there crowd the OS. */
export const SYSTEM_DRIVE = 'C:';
/** The agent keeps this much free on the target drive after a move (MOVE_FREE_SPACE_MARGIN in the agent). */
export const MOVE_MARGIN_BYTES = 2 * 1024 ** 3;
/** Rough copy speed between drives, only for the "about N min" hint. */
const COPY_BYTES_PER_SEC = 150 * 1024 ** 2;

export function driveOfPath(p: string): string {
  return /^[a-z]:/i.test(p) ? p.slice(0, 2).toUpperCase() : '?';
}

function diskOf(drive: string, disks: DiskInfo[]): DiskInfo | undefined {
  return disks.find((d) => d.drive.toUpperCase() === drive);
}

export interface DrivePlan {
  drive: string;
  totalBytes: number;
  freeBefore: number;
  freeAfter: number;
}

export interface MovePlan {
  sameDrive: boolean;
  /** Drive the game leaves (null if the agent did not report it) */
  source: DrivePlan | null;
  /** Drive the game lands on (null if unknown) */
  target: DrivePlan | null;
  enoughSpace: boolean;
  /** Bytes the target drive needs: game + safety margin */
  neededBytes: number;
  /** Rough copy time in seconds (0 within one drive) */
  etaSec: number;
}

/** What moving `game` to `toLibrary` does to free space. */
export function planMove(game: InstalledSteamGame, toLibrary: string, disks: DiskInfo[]): MovePlan {
  const size = Math.max(0, game.sizeOnDiskBytes || 0);
  const fromDrive = driveOfPath(game.libraryPath);
  const toDrive = driveOfPath(toLibrary);
  const sameDrive = fromDrive === toDrive;
  const src = diskOf(fromDrive, disks);
  const dst = diskOf(toDrive, disks);
  const source: DrivePlan | null = src
    ? { drive: fromDrive, totalBytes: src.totalBytes, freeBefore: src.freeBytes, freeAfter: sameDrive ? src.freeBytes : Math.min(src.totalBytes, src.freeBytes + size) }
    : null;
  const target: DrivePlan | null = dst
    ? { drive: toDrive, totalBytes: dst.totalBytes, freeBefore: dst.freeBytes, freeAfter: sameDrive ? dst.freeBytes : Math.max(0, dst.freeBytes - size) }
    : null;
  const neededBytes = sameDrive ? 0 : size + MOVE_MARGIN_BYTES;
  const enoughSpace = sameDrive || !dst || size === 0 || neededBytes <= dst.freeBytes;
  return { sameDrive, source, target, enoughSpace, neededBytes, etaSec: sameDrive ? 0 : Math.round(size / COPY_BYTES_PER_SEC) };
}

/** Free space of the game's drive before and after deleting it. */
export function planDelete(game: InstalledSteamGame, disks: DiskInfo[]): DrivePlan | null {
  const drive = driveOfPath(game.libraryPath);
  const d = diskOf(drive, disks);
  if (!d) return null;
  const size = Math.max(0, game.sizeOnDiskBytes || 0);
  return { drive, totalBytes: d.totalBytes, freeBefore: d.freeBytes, freeAfter: Math.min(d.totalBytes, d.freeBytes + size) };
}

export interface GameFlags {
  /** Not one of the club's games (only when the club list is set) */
  alien: boolean;
  /** On the system drive although a Steam library exists on another drive */
  onSystemDrive: boolean;
}

export function gameFlags(game: InstalledSteamGame, libraries: string[], clubAppIds: number[]): GameFlags {
  const drive = driveOfPath(game.libraryPath);
  return {
    alien: clubAppIds.length > 0 && !clubAppIds.includes(game.appId),
    onSystemDrive: drive === SYSTEM_DRIVE && libraries.some((l) => driveOfPath(l) !== SYSTEM_DRIVE),
  };
}

const sameLib = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

/** Libraries the game can move to (every other Steam library of the PC). */
export function moveTargets(game: InstalledSteamGame, libraries: string[]): string[] {
  return libraries.filter((l) => !sameLib(l, game.libraryPath));
}

/** Best default target: another drive (not the system one if possible) with the most free space. */
export function suggestTarget(game: InstalledSteamGame, libraries: string[], disks: DiskInfo[]): string | null {
  const targets = moveTargets(game, libraries);
  if (!targets.length) return null;
  const fromDrive = driveOfPath(game.libraryPath);
  const free = (l: string) => diskOf(driveOfPath(l), disks)?.freeBytes ?? -1;
  const score = (l: string) => {
    const d = driveOfPath(l);
    return (d !== fromDrive ? 2 : 0) + (d !== SYSTEM_DRIVE ? 1 : 0);
  };
  return [...targets].sort((a, b) => score(b) - score(a) || free(b) - free(a))[0];
}

/** Installed Steam bytes and game count per drive letter. */
export function steamUsageByDrive(games: InstalledSteamGame[]): Map<string, { bytes: number; count: number }> {
  const out = new Map<string, { bytes: number; count: number }>();
  for (const g of games) {
    const d = driveOfPath(g.libraryPath);
    const cur = out.get(d) ?? { bytes: 0, count: 0 };
    cur.bytes += Math.max(0, g.sizeOnDiskBytes || 0);
    cur.count += 1;
    out.set(d, cur);
  }
  return out;
}
