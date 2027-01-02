/** Logic of the simple "Games" tab: what is said about every game and PC, which PCs a game may go to, and the line of installs and removals. */
import { diskLevel, resolvePcReservation, type AlertSettings, type DiskLevel, type InstalledSteamGame, type PcRecord, type PcRuntime, type Tournament } from '@vade/protocol';
import type { PcGamesResult } from '../../shared/api';
import { driveOfPath, planDelete } from '../diskSpacePlan';
import { occupancyOf } from '../format';
import { defaultInstallTarget, diskOf, estimateGameBytes, hasGamesData, INSTALL_MARGIN_BYTES, isOnline, pcLibraries, resolveLibrary, type GamesByPc, type RuntimesById, type VizGameRow } from '../viz/gamesPlan';

/** Steamworks Common Redistributables: Steam lists it like a game, but it is a part of the others. */
const STEAM_PARTS: readonly number[] = [228980];
/** The size of a game that is nowhere yet is unknown; the install dialog of the detailed view asks for the same. */
const UNKNOWN_GAME_BYTES = 10 * 1024 ** 3;

/** What decides whether a PC may be touched right now. */
export interface HallNow {
  pcs: PcRecord[];
  runtimes: RuntimesById;
  tournaments: Tournament[];
  clubAppIds: number[];
  nowMs: number;
}

export interface GamesHall extends HallNow {
  byPc: GamesByPc;
  jobs: GameJob[];
}

export type JobKind = 'install' | 'remove';

/* ---------- games ---------- */

export interface EasyGame extends VizGameRow {
  /** Club games: PCs that answered and do not have it */
  missing: number[];
  /** Usual size of one copy, 0 when unknown */
  bytes: number;
  /** What all copies take */
  totalBytes: number;
}

/** Steam reports "App 730" when it does not know the name. */
const realName = (name: string | undefined) => (name && !/^App \d+$/.test(name) ? name : '');

/** Club games first, those missing somewhere on top; then the rest, the biggest first. */
export function listGames({ pcs, runtimes, byPc, clubAppIds }: Pick<GamesHall, 'pcs' | 'runtimes' | 'byPc' | 'clubAppIds'>): EasyGame[] {
  const known = pcs.filter((p) => hasGamesData(p.id, runtimes, byPc)).sort((a, b) => a.id - b.id);
  const map = new Map<number, VizGameRow>(clubAppIds.filter((id) => !STEAM_PARTS.includes(id)).map((appId) => [appId, { appId, name: '', isClub: true, installedOn: new Map() }]));
  for (const p of known) {
    for (const g of byPc[p.id].games) {
      if (STEAM_PARTS.includes(g.appId)) continue;
      const row = map.get(g.appId) ?? { appId: g.appId, name: '', isClub: false, installedOn: new Map<number, InstalledSteamGame>() };
      row.name ||= realName(g.name);
      row.installedOn.set(p.id, g);
      map.set(g.appId, row);
    }
  }
  return [...map.values()]
    .map((row) => ({
      ...row,
      missing: row.isClub ? known.filter((p) => !row.installedOn.has(p.id)).map((p) => p.id) : [],
      bytes: estimateGameBytes(row),
      totalBytes: [...row.installedOn.values()].reduce((sum, g) => sum + Math.max(0, g.sizeOnDiskBytes || 0), 0),
    }))
    .sort((a, b) => Number(b.isClub) - Number(a.isClub) || b.missing.length - a.missing.length || (a.isClub ? 0 : b.totalBytes - a.totalBytes) || a.name.localeCompare(b.name));
}

export function searchGames(games: EasyGame[], query: string): EasyGame[] {
  const words = query.trim().toLowerCase().split(/\s+/);
  return games.filter((g) => words.every((w) => g.name.toLowerCase().includes(w) || String(g.appId) === w));
}

/** Without a club list every game would look needless, so nothing may be removed until the list is there. */
export const mayRemove = (appId: number, clubAppIds: number[]) => clubAppIds.length > 0 && !clubAppIds.includes(appId) && !STEAM_PARTS.includes(appId);

/* ---------- may this PC be touched ---------- */

/**
 * Why a PC is left alone. The first two only ask for care: a person may still choose such a PC.
 *  maybe: the detector cannot tell whether a guest is there; club: the game became a club game meanwhile
 */
export type Why = 'maybe' | 'reserved' | 'busy' | 'off' | 'work' | 'silent' | 'queued' | 'space' | 'noSteam' | 'club';
export const isSoft = (why: Why | null): boolean => why === 'maybe' || why === 'reserved';

/** Installing and removing close Steam on the PC, so a PC with a guest is never touched. */
export function pcObstacle(pc: PcRecord | undefined, rt: PcRuntime | undefined, tournaments: Tournament[], nowMs: number): Why | null {
  if (!pc || !isOnline(rt)) return 'off';
  const occ = occupancyOf(rt);
  if (occ === 'occupied') return 'busy';
  const s = rt?.status;
  if (s && (s.job || s.pendingPower || s.state !== 'idle')) return 'work';
  if (occ !== 'free') return 'maybe';
  return resolvePcReservation(pc, { nowMs, activeTournament: tournaments.find((x) => x.status === 'active') ?? null }).active ? 'reserved' : null;
}

/** One PC in the window that asks before the action. */
export interface PcPlan {
  pcId: number;
  why: Why | null;
  library: string;
  /** Bytes the game takes there, 0 when unknown */
  bytes: number;
  /** Free space that must be there first (0 for a removal) */
  need: number;
  freeBytes: number | null;
}

const active = (j: GameJob) => j.state === 'wait' || j.state === 'run';
/** Games may line up for one PC, but nothing is removed from a PC that is installing, and nothing is asked for twice. */
const clash = (jobs: GameJob[], kind: JobKind, appId: number, pcId: number) => jobs.some((j) => active(j) && j.pcId === pcId && (j.kind !== kind || j.appId === appId));

/** Every PC the game may be put on. The disk is the one that holds the other copies; a PC without it uses its emptiest one. */
export function planPut(game: EasyGame, hall: GamesHall): PcPlan[] {
  const { pcs, runtimes, byPc, tournaments, nowMs, jobs } = hall;
  const target = defaultInstallTarget(game, game.missing, byPc, runtimes);
  const need = game.bytes > 0 ? game.bytes + INSTALL_MARGIN_BYTES : UNKNOWN_GAME_BYTES;
  return [...pcs]
    .sort((a, b) => a.id - b.id)
    .filter((p) => !game.installedOn.has(p.id))
    .map((pc) => {
      const rt = runtimes[pc.id];
      const r: PcGamesResult | undefined = byPc[pc.id];
      const library = resolveLibrary(target, r, rt) ?? resolveLibrary({ kind: 'auto' }, r, rt) ?? '';
      const drive = driveOfPath(library);
      const free = diskOf(rt, drive)?.freeBytes ?? null;
      // Room promised to the games already in line for this disk.
      const promised = jobs.filter((j) => active(j) && j.kind === 'install' && j.pcId === pc.id && driveOfPath(j.library) === drive).reduce((sum, j) => sum + j.bytes, 0);
      const freeBytes = free === null ? null : Math.max(0, free - promised);
      const state = pcObstacle(pc, rt, tournaments, nowMs);
      const why: Why | null =
        clash(jobs, 'install', game.appId, pc.id) ? 'queued'
        : state && !isSoft(state) ? state
        : !r?.ok ? 'silent'
        : !library ? 'noSteam'
        : freeBytes !== null && freeBytes < need ? 'space'
        : state;
      return { pcId: pc.id, why, library, bytes: game.bytes, need, freeBytes };
    });
}

/** Every PC the game may be removed from. */
export function planRemove(game: EasyGame, { pcs, runtimes, tournaments, nowMs, jobs, clubAppIds }: GamesHall): PcPlan[] {
  return [...game.installedOn.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([pcId, g]) => ({
      pcId,
      why: !mayRemove(game.appId, clubAppIds) ? 'club' : clash(jobs, 'remove', game.appId, pcId) ? 'queued' : pcObstacle(pcs.find((p) => p.id === pcId), runtimes[pcId], tournaments, nowMs),
      library: g.libraryPath,
      bytes: Math.max(0, g.sizeOnDiskBytes || 0),
      need: 0,
      freeBytes: diskOf(runtimes[pcId], driveOfPath(g.libraryPath))?.freeBytes ?? null,
    }));
}

/* ---------- PCs and their disks ---------- */

export interface EasyDisk {
  drive: string;
  freeBytes: number;
  totalBytes: number;
  level: DiskLevel;
  usedPct: number;
}

/** Disks of a PC, the fullest first; those with games before the others. */
export function pcDisks(r: PcGamesResult | undefined, rt: PcRuntime | undefined, alerts: Pick<AlertSettings, 'diskWarnGb' | 'diskCritGb'>): EasyDisk[] {
  if (!isOnline(rt)) return [];
  const withGames = new Set(pcLibraries(r).map(driveOfPath));
  return (rt?.status?.disks ?? [])
    .filter((d) => d.totalBytes > 0)
    .map((d) => ({ ...d, level: diskLevel(d.freeBytes, alerts), usedPct: Math.round(Math.min(1, Math.max(0, 1 - d.freeBytes / d.totalBytes)) * 100) }))
    .sort((a, b) => Number(withGames.has(b.drive.toUpperCase())) - Number(withGames.has(a.drive.toUpperCase())) || a.freeBytes - b.freeBytes);
}

/** The game's disk after the removal, or null when the PC did not say. */
export const freeAfterRemoval = (game: InstalledSteamGame, rt: PcRuntime | undefined): number | null => (game.sizeOnDiskBytes > 0 ? (planDelete(game, rt?.status?.disks ?? [])?.freeAfter ?? null) : null);

/* ---------- the line of installs and removals ---------- */

/** Why it did not work, for a sentence that says what to do. */
export type FailKind = 'login' | 'notOurs' | 'away' | 'partly' | 'other';

export interface GameJob {
  id: number;
  kind: JobKind;
  appId: number;
  name: string;
  pcId: number;
  library: string;
  bytes: number;
  need: number;
  /** A person chose this PC although it is booked or the guest detector is blind */
  risky: boolean;
  state: 'wait' | 'run' | 'done' | 'failed' | 'skipped';
  startedAt?: number;
  why?: Why;
  fail?: FailKind;
  /** The PC's own words */
  message?: string;
}

export type NewJob = Pick<GameJob, 'kind' | 'appId' | 'name' | 'pcId' | 'library' | 'bytes' | 'need' | 'risky'>;

export const newJobs = (kind: JobKind, game: EasyGame, plans: PcPlan[]): NewJob[] =>
  plans.filter((p) => !p.why || isSoft(p.why)).map((p) => ({ kind, appId: game.appId, name: game.name, pcId: p.pcId, library: p.library, bytes: p.bytes, need: p.need, risky: isSoft(p.why) }));

/** Hours may pass between the click and the turn of a PC: a guest may have sat down since. */
export function stopReason(job: NewJob, hall: HallNow): Why | null {
  if (job.kind === 'remove' && !mayRemove(job.appId, hall.clubAppIds)) return 'club';
  const rt = hall.runtimes[job.pcId];
  const why = pcObstacle(hall.pcs.find((p) => p.id === job.pcId), rt, hall.tournaments, hall.nowMs);
  if (why && !(isSoft(why) && job.risky)) return why;
  const free = job.kind === 'install' ? diskOf(rt, driveOfPath(job.library))?.freeBytes : undefined;
  return free !== undefined && free < job.need ? 'space' : null;
}

interface LineDeps {
  install: (pcId: number, appId: number, library: string) => Promise<{ ok: boolean; message: string; status?: string }>;
  remove: (pcId: number, appId: number, library: string) => Promise<{ ok: boolean; message: string }>;
  /** The hall as it is at this moment, not as it was on the screen */
  look: () => Promise<HallNow>;
  errorText: (e: unknown) => string;
}

export interface GamesLine {
  jobs: () => GameJob[];
  subscribe: (cb: () => void) => () => void;
  add: (list: NewJob[]) => void;
  /** Takes back what has not started; a running install cannot be stopped. */
  cancelWaiting: (kind: JobKind, appId: number) => void;
  forget: (kind: JobKind, appId: number) => void;
}

/**
 * Installs go one PC after another, as in the detailed view, and so do removals; a removal does not wait for an
 * install on another PC. The line lives outside the screen: installs take hours, and staff open other tabs meanwhile.
 */
export function createLine(deps: LineDeps): GamesLine {
  let jobs: GameJob[] = [];
  let lastId = 0;
  const listeners = new Set<() => void>();
  const working = new Set<JobKind>();
  const set = (next: GameJob[]) => {
    jobs = next;
    for (const cb of listeners) cb();
  };
  const patch = (id: number, over: Partial<GameJob>) => set(jobs.map((j) => (j.id === id ? { ...j, ...over } : j)));

  const runOne = async (job: GameJob) => {
    patch(job.id, { state: 'run', startedAt: Date.now() });
    try {
      const why = stopReason(job, await deps.look());
      if (why) return patch(job.id, { state: 'skipped', why });
      const res: { ok: boolean; message: string; status?: string } = await (job.kind === 'install' ? deps.install : deps.remove)(job.pcId, job.appId, job.library);
      if (res.ok) return patch(job.id, { state: 'done' });
      const fail: FailKind = job.kind === 'remove' ? 'partly' : res.status === 'login_error' ? 'login' : res.status === 'skipped_no_subscription' ? 'notOurs' : 'other';
      patch(job.id, { state: 'failed', fail, message: res.message });
    } catch (e) {
      const away = await deps.look().then((h) => !isOnline(h.runtimes[job.pcId]), () => false);
      patch(job.id, { state: 'failed', fail: away ? 'away' : 'other', message: deps.errorText(e) });
    }
  };

  const work = async (kind: JobKind) => {
    if (working.has(kind)) return;
    working.add(kind);
    for (let job; (job = jobs.find((j) => j.kind === kind && j.state === 'wait')); ) await runOne(job);
    working.delete(kind);
  };

  return {
    jobs: () => jobs,
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    add: (list) => {
      const fresh = list.filter((n) => !clash(jobs, n.kind, n.appId, n.pcId));
      if (!fresh.length) return;
      // A new try replaces the old result of the same PC.
      const old = jobs.filter((j) => active(j) || !fresh.some((n) => n.kind === j.kind && n.appId === j.appId && n.pcId === j.pcId));
      set([...old, ...fresh.map((n): GameJob => ({ ...n, id: ++lastId, state: 'wait' }))]);
      void work('install');
      void work('remove');
    },
    cancelWaiting: (kind, appId) => set(jobs.filter((j) => !(j.kind === kind && j.appId === appId && j.state === 'wait'))),
    forget: (kind, appId) => set(jobs.filter((j) => active(j) || j.kind !== kind || j.appId !== appId)),
  };
}

export interface JobGroup {
  key: string;
  kind: JobKind;
  appId: number;
  name: string;
  run: GameJob[];
  wait: GameJob[];
  done: GameJob[];
  failed: GameJob[];
  skipped: GameJob[];
}

/** One box on the screen per game; the newest on top. */
export function groupJobs(jobs: GameJob[]): JobGroup[] {
  const map = new Map<string, JobGroup>();
  for (const j of jobs) {
    const key = `${j.kind}:${j.appId}`;
    const group = map.get(key) ?? { key, kind: j.kind, appId: j.appId, name: j.name, run: [], wait: [], done: [], failed: [], skipped: [] };
    group[j.state].push(j);
    map.set(key, group);
  }
  return [...map.values()].reverse();
}
