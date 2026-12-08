import { describe, expect, it } from 'vitest';
import type { AgentStatus, DiskInfo, InstalledSteamGame, PcRecord, PcRuntime } from '@vade/protocol';
import type { PcGamesResult } from '../src/shared/api';
import {
  defaultInstallTarget,
  gameCoverage,
  heatRows,
  heatSummary,
  INSTALL_MARGIN_BYTES,
  libraryOptions,
  majorityDrive,
  planInstall,
  resolveLibrary,
  sameTarget,
  tightestSteamDrive,
  zoneGroups,
  type VizGameRow,
} from '../src/renderer/viz/gamesPlan';

const GB = 1024 ** 3;

const pc = (id: number, zone = 'Regular'): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: '00:00:00:00:00:00', zone });
const runtime = (id: number, disks: DiskInfo[], over: Partial<AgentStatus> = {}, link: PcRuntime['link'] = 'online'): PcRuntime =>
  ({
    pcId: id,
    link,
    info: null,
    status: { disks, job: null, occupancy: 'free', ...over } as unknown as AgentStatus,
    sleeping: false,
    lastSeen: null,
    lastError: null,
    wolSentAt: null,
  }) as PcRuntime;
const game = (appId: number, libraryPath: string, size = 40 * GB, name = `Game ${appId}`): InstalledSteamGame => ({ appId, name, libraryPath, sizeOnDiskBytes: size });
const result = (pcId: number, games: InstalledSteamGame[], libraries: string[]): PcGamesResult => ({ pcId, ok: true, games, libraries });
const row = (appId: number, isClub: boolean, on: Array<[number, InstalledSteamGame]>, name = `Game ${appId}`): VizGameRow => ({
  appId,
  name,
  isClub,
  installedOn: new Map(on),
});

const LIBS = ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary'];
const disks = (dFree: number, cFree = 50 * GB): DiskInfo[] => [
  { drive: 'C:', freeBytes: cFree, totalBytes: 250 * GB },
  { drive: 'D:', freeBytes: dFree, totalBytes: 1000 * GB },
];

/**
 * Hall of 6 PCs for Dota 2 (570, club game, 40 GB):
 * 1, 2 have it on D:, 3 has it on C: (other drive), 4 lacks it (D: 300 GB free), 5 lacks it (D: 20 GB free),
 * 6 is offline. PC 7 is online but its games list did not come back.
 */
function hall() {
  const dota = (lib: string) => game(570, lib);
  const pcs = [1, 2, 3, 4, 5, 6, 7].map((id) => pc(id, id <= 4 ? 'Regular' : 'VIP'));
  const runtimes: Record<number, PcRuntime> = {
    1: runtime(1, disks(400 * GB)),
    2: runtime(2, disks(380 * GB)),
    3: runtime(3, disks(500 * GB)),
    4: runtime(4, disks(300 * GB)),
    5: runtime(5, disks(20 * GB)),
    6: runtime(6, disks(100 * GB), {}, 'offline'),
    7: runtime(7, disks(100 * GB)),
  };
  const byPc: Record<number, PcGamesResult> = {
    1: result(1, [dota(LIBS[1])], LIBS),
    2: result(2, [dota(LIBS[1])], LIBS),
    3: result(3, [dota(LIBS[0])], LIBS),
    4: result(4, [], LIBS),
    5: result(5, [], LIBS),
    7: { pcId: 7, ok: false, games: [], error: 'timeout' },
  };
  const r = row(570, true, [
    [1, dota(LIBS[1])],
    [2, dota(LIBS[1])],
    [3, dota(LIBS[0])],
  ]);
  return { pcs, runtimes, byPc, r };
}

describe('games visual v2: coverage on the hall plan', () => {
  it('colours every PC: installed, other drive, missing, not enough space, offline, unknown', () => {
    const { pcs, runtimes, byPc, r } = hall();
    const c = gameCoverage(r, pcs, runtimes, byPc);
    expect(c.majorityDrive).toBe('D:');
    expect(c.sizeBytes).toBe(40 * GB);
    expect(c.neededBytes).toBe(40 * GB + INSTALL_MARGIN_BYTES);
    expect(c.target).toEqual({ kind: 'library', path: 'D:\\SteamLibrary' });
    expect([1, 2, 3, 4, 5, 6, 7].map((id) => c.pcs[id].state)).toEqual(['installed', 'installed', 'otherDrive', 'missing', 'noSpace', 'offline', 'unknown']);
    expect(c.pcs[3].drive).toBe('C:');
    expect(c.pcs[5]).toMatchObject({ drive: 'D:', freeBytes: 20 * GB });
    expect(c.counts).toMatchObject({ installed: 2, otherDrive: 1, missing: 1, noSpace: 1, offline: 1, unknown: 1 });
    expect(c.missingPcIds).toEqual([4, 5]);
    expect(c.withData).toBe(5);
  });

  it('treats PCs without a non-club game as neutral, not missing', () => {
    const { pcs, runtimes, byPc } = hall();
    const alien = row(999, false, [[2, game(999, LIBS[0], 10 * GB)]]);
    const c = gameCoverage(alien, pcs, runtimes, byPc);
    expect(c.pcs[2].state).toBe('installed');
    expect(c.pcs[4].state).toBe('absent');
    expect(c.missingPcIds).toEqual([]);
    expect(c.majorityDrive).toBeNull();
  });

  it('does not judge space when the game size is unknown', () => {
    const { pcs, runtimes, byPc } = hall();
    const fresh = row(111, true, []);
    const c = gameCoverage(fresh, pcs, runtimes, byPc);
    expect(c.sizeBytes).toBe(0);
    expect(c.pcs[5].state).toBe('missing');
    expect(c.missingPcIds).toEqual([1, 2, 3, 4, 5]);
  });

  it('majority drive: most copies win, a tie goes to the non-system drive', () => {
    const tie = row(1, true, [
      [1, game(1, 'C:\\Steam')],
      [2, game(1, 'E:\\Games')],
    ]);
    expect(majorityDrive(tie)).toBe('E:');
    expect(majorityDrive(row(1, true, []))).toBeNull();
  });
});

describe('games visual v2: install target (same choice as the install dialog)', () => {
  it('prefers the library most copies are in', () => {
    const { runtimes, byPc, r } = hall();
    expect(defaultInstallTarget(r, [4, 5], byPc, runtimes)).toEqual({ kind: 'library', path: 'D:\\SteamLibrary' });
  });

  it('for a new game picks a library all targets share, non-system first, else auto', () => {
    const { runtimes, byPc } = hall();
    const fresh = row(111, true, []);
    expect(defaultInstallTarget(fresh, [4, 5], byPc, runtimes)).toEqual({ kind: 'library', path: 'D:\\SteamLibrary' });
    const odd = { ...byPc, 5: result(5, [], ['C:\\Program Files (x86)\\Steam']) };
    expect(defaultInstallTarget(fresh, [4, 5], odd, runtimes)).toEqual({ kind: 'library', path: 'C:\\Program Files (x86)\\Steam' });
    expect(defaultInstallTarget(fresh, [], byPc, runtimes)).toEqual({ kind: 'auto' });
  });

  it('resolves auto to the library with the most free space and a named library only if the PC has it', () => {
    const { runtimes, byPc } = hall();
    expect(resolveLibrary({ kind: 'auto' }, byPc[5], runtimes[5])).toBe('C:\\Program Files (x86)\\Steam');
    expect(resolveLibrary({ kind: 'auto' }, byPc[4], runtimes[4])).toBe('D:\\SteamLibrary');
    expect(resolveLibrary({ kind: 'library', path: 'd:\\steamlibrary\\' }, byPc[4], runtimes[4])).toBe('D:\\SteamLibrary');
    expect(resolveLibrary({ kind: 'library', path: 'E:\\Games' }, byPc[4], runtimes[4])).toBeNull();
    expect(resolveLibrary({ kind: 'auto' }, byPc[7], runtimes[7])).toBeNull();
    expect(sameTarget({ kind: 'library', path: 'D:\\SteamLibrary\\' }, { kind: 'library', path: 'd:\\steamlibrary' })).toBe(true);
    expect(sameTarget({ kind: 'auto' }, { kind: 'library', path: 'D:\\x' })).toBe(false);
  });

  it('offers libraries with copies first, then non-system ones', () => {
    const { byPc, r } = hall();
    const opts = libraryOptions(r, [1, 2, 3, 4, 5], byPc);
    expect(opts.map((o) => [o.drive, o.pcCount, o.copies])).toEqual([
      ['D:', 5, 2],
      ['C:', 5, 1],
    ]);
  });
});

describe('games visual v2: install preview (before -> after)', () => {
  it('lists who gets the game, who is skipped and why, and free space before -> after', () => {
    const { pcs, runtimes, byPc, r } = hall();
    const plan = planInstall(r, pcs, runtimes, byPc, { kind: 'library', path: 'D:\\SteamLibrary' });
    expect(plan.gets.map((g) => g.pcId)).toEqual([4]);
    expect(plan.gets[0]).toMatchObject({ drive: 'D:', freeBefore: 300 * GB, freeAfter: 260 * GB, totalBytes: 1000 * GB });
    expect(plan.skipped.map((s) => [s.pcId, s.block])).toEqual([
      [5, 'noSpace'],
      [6, 'offline'],
      [7, 'unknown'],
    ]);
    expect(plan.skipped[0].freeAfter).toBe(20 * GB);
    expect(plan).toMatchObject({ haveBefore: 3, haveAfter: 4, total: 7, downloadBytes: 40 * GB });
    expect(plan.drives).toEqual([{ drive: 'D:', pcCount: 1, tightest: { pcId: 4, freeBefore: 300 * GB, freeAfter: 260 * GB, totalBytes: 1000 * GB } }]);
  });

  it('skips occupied PCs, PCs running a job and PCs without the chosen library', () => {
    const { pcs, runtimes, byPc, r } = hall();
    const rt = {
      ...runtimes,
      4: runtime(4, disks(300 * GB), { occupancy: 'occupied' }),
      5: runtime(5, disks(900 * GB), { job: { id: 'x' } as unknown as AgentStatus['job'] }),
    };
    const plan = planInstall(r, pcs, rt, byPc, { kind: 'library', path: 'D:\\SteamLibrary' });
    expect(plan.gets).toEqual([]);
    expect(plan.skipped.find((s) => s.pcId === 4)?.block).toBe('occupied');
    expect(plan.skipped.find((s) => s.pcId === 5)?.block).toBe('busy');
    const noLib = planInstall(r, pcs, runtimes, byPc, { kind: 'library', path: 'E:\\Games' });
    expect(noLib.skipped.find((s) => s.pcId === 4)?.block).toBe('noLibrary');
    expect(noLib.downloadBytes).toBe(0);
  });

  it('with auto every PC uses its own emptiest library; groups drives and keeps the tightest PC', () => {
    const { pcs, runtimes, byPc, r } = hall();
    const rt = { ...runtimes, 5: runtime(5, disks(20 * GB, 120 * GB)) };
    const plan = planInstall(r, pcs, rt, byPc, { kind: 'auto' });
    expect(plan.gets.map((g) => [g.pcId, g.drive])).toEqual([
      [4, 'D:'],
      [5, 'C:'],
    ]);
    expect(plan.drives.map((d) => [d.drive, d.pcCount, d.tightest?.freeAfter])).toEqual([
      ['C:', 1, 80 * GB],
      ['D:', 1, 260 * GB],
    ]);
  });

  it('does not block on space when the size is unknown', () => {
    const { pcs, runtimes, byPc } = hall();
    const plan = planInstall(row(111, true, []), pcs, runtimes, byPc, { kind: 'library', path: 'D:\\SteamLibrary' });
    expect(plan.gets.map((g) => g.pcId)).toEqual([1, 2, 3, 4, 5]);
    expect(plan.gets[4].freeAfter).toBe(20 * GB);
    expect(plan.downloadBytes).toBe(0);
  });
});

describe('games visual v2: heatmap game x PC', () => {
  it('orders club games by the club list, then the rest by number of PCs, and colours cells', () => {
    const { pcs, runtimes, byPc, r } = hall();
    const cs2 = row(730, true, [[4, game(730, LIBS[1], 30 * GB)]], 'Counter-Strike 2');
    const small = row(5, false, [[1, game(5, LIBS[0], 1 * GB)]], 'Alpha');
    const big = row(6, false, [
      [1, game(6, LIBS[1], 5 * GB)],
      [2, game(6, LIBS[1], 5 * GB)],
    ], 'Beta');
    const heat = heatRows([small, r, big, cs2], pcs, runtimes, byPc, [730, 570]);
    expect(heat.map((h) => h.row.appId)).toEqual([730, 570, 6, 5]);
    const dota = heat[1];
    expect([1, 2, 3, 4, 5, 6, 7].map((id) => dota.cells[id])).toEqual(['installed', 'installed', 'otherDrive', 'missing', 'missing', 'unknown', 'unknown']);
    expect(dota).toMatchObject({ have: 3, withData: 5, majorityDrive: 'D:', totalBytes: 120 * GB });
    expect(heat[2].cells[1]).toBe('alien');
    expect(heat[2].cells[4]).toBe('absent');
    expect(heatSummary(heat)).toEqual({ clubMissing: 2 + 4, otherDrive: 1, alienGames: 2, alienBytes: 11 * GB });
  });

  it('groups PCs by zone in the order of their lowest number', () => {
    const groups = zoneGroups([pc(9, 'VIP'), pc(2, 'Regular'), pc(1, 'Regular'), pc(5, 'VIP'), pc(20, 'Stream')]);
    expect(groups).toEqual([
      { zone: 'Regular', pcIds: [1, 2] },
      { zone: 'VIP', pcIds: [5, 9] },
      { zone: 'Stream', pcIds: [20] },
    ]);
  });

  it('finds the Steam drive with the least free space', () => {
    const { runtimes, byPc } = hall();
    expect(tightestSteamDrive(byPc[5], runtimes[5])).toEqual({ drive: 'D:', freeBytes: 20 * GB, totalBytes: 1000 * GB });
    expect(tightestSteamDrive(byPc[1], runtimes[1])).toEqual({ drive: 'C:', freeBytes: 50 * GB, totalBytes: 250 * GB });
    expect(tightestSteamDrive(byPc[7], runtimes[7])).toBeNull();
  });
});
