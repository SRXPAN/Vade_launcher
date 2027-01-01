import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ALERTS, defaultSettings, type AgentStatus, type AppLanguage, type InstalledSteamGame, type PcRecord, type PcRuntime, type Tournament } from '@vade/protocol';
import type { PcGamesResult } from '../src/shared/api';

const { vade } = vi.hoisted(() => {
  const vade = { listGames: vi.fn(), installGame: vi.fn(), uninstallGame: vi.fn(), saveSettings: vi.fn() };
  (globalThis as { window?: unknown }).window = { vade };
  return { vade };
});

import { I18nProvider } from '../src/renderer/i18n';
import { GamesSimple } from '../src/renderer/simple/GamesSimple';
import { createLine, groupJobs, listGames, mayRemove, newJobs, pcDisks, planPut, planRemove, searchGames, stopReason, type EasyGame, type GameJob, type GamesHall, type HallNow, type JobKind, type NewJob } from '../src/renderer/simple/gamesModel';
import { ClubTile, JobBox, JobDialog, OtherRow, PcGames, PcRow } from '../src/renderer/simple/gamesParts';

const NOW = Date.parse('2026-12-07T20:00:00Z');
const GB = 1024 ** 3;
const D = 'D:\\SteamLibrary';
const C = 'C:\\Steam';
const CLUB = [730, 570, 999];

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: '00:00:00:00:00:00', zone: 'Regular', ...over });
const on = (id: number, status: Partial<AgentStatus> = {}, freeD = 300 * GB): PcRuntime => ({
  pcId: id,
  link: 'online',
  info: null,
  status: {
    state: 'idle', job: null, lastJob: null, nextRunAt: null, pendingPower: null, configRev: null, steamcmdInstalled: true, dryRun: false, occupancy: 'free',
    disks: [{ drive: 'C:', freeBytes: 60 * GB, totalBytes: 250 * GB }, { drive: 'D:', freeBytes: freeD, totalBytes: 1000 * GB }],
    ...status,
  },
  sleeping: false,
  lastSeen: null,
  lastError: null,
  wolSentAt: null,
});
const off = (id: number): PcRuntime => ({ ...on(id), link: 'offline', status: null });
const game = (appId: number, name: string, gb = 40, libraryPath = D): InstalledSteamGame => ({ appId, name, libraryPath, sizeOnDiskBytes: gb * GB });
const cs = game(730, 'Counter-Strike 2');
const dota = game(570, 'Dota 2', 60);
const junk = game(111, 'Old Racing', 90);
const list = (pcId: number, games: InstalledSteamGame[], libraries = [C, D]): PcGamesResult => ({ pcId, ok: true, games, libraries });
const booking = { from: new Date(NOW - 60_000).toISOString(), to: new Date(NOW + 3600_000).toISOString() };

const hallOf = (rows: Array<[PcRecord, PcRuntime, PcGamesResult?]>, over: Partial<GamesHall> = {}): GamesHall => ({
  pcs: rows.map(([p]) => p),
  runtimes: Object.fromEntries(rows.map(([p, r]) => [p.id, r])),
  byPc: Object.fromEntries(rows.flatMap(([p, , r]) => (r ? [[p.id, r]] : []))),
  tournaments: [],
  clubAppIds: CLUB,
  jobs: [],
  nowMs: NOW,
  ...over,
});
/** PC 1 has everything; the others lack Counter-Strike, each in its own situation. */
const mixed = hallOf([
  [pc(1), on(1), list(1, [cs, dota, junk, game(228980, 'Steamworks Common Redistributables', 1)])],
  [pc(2), on(2), list(2, [dota])],
  [pc(3), on(3, { occupancy: 'occupied' }), list(3, [dota, junk])],
  [pc(4), on(4, { occupancy: 'unknown' }), list(4, [dota])],
  [pc(5, { reservation: booking }), on(5), list(5, [dota])],
  [pc(6), on(6, { state: 'updating' }), list(6, [dota])],
  [pc(7), on(7, {}, 20 * GB), list(7, [dota, junk])],
  [pc(8), on(8), { pcId: 8, ok: false, games: [], error: 'timeout' }],
  [pc(9), off(9), list(9, [dota])],
  [pc(10), on(10), list(10, [game(570, 'Dota 2', 60, C)], [C])],
  [pc(11), on(11), list(11, [], [])],
]);
const find = (hall: GamesHall, appId: number) => listGames(hall).find((g) => g.appId === appId)!;
const whyOf = (plans: Array<{ pcId: number; why: unknown }>) => Object.fromEntries(plans.map((p) => [p.pcId, p.why]));
const job = (kind: JobKind, pcId: number, over: Partial<GameJob> = {}): GameJob => ({ id: pcId, kind, appId: 730, name: 'Counter-Strike 2', pcId, library: D, bytes: 40 * GB, need: 45 * GB, risky: false, state: 'wait', ...over });

describe('games', () => {
  it('says where a club game is missing, only by PCs that answered', () => {
    const games = listGames(mixed);
    expect(games.map((g) => g.appId)).toEqual([999, 730, 570, 111]);
    expect(find(mixed, 730).missing).toEqual([2, 3, 4, 5, 6, 7, 10, 11]);
    expect(find(mixed, 999)).toMatchObject({ name: '', bytes: 0, missing: [1, 2, 3, 4, 5, 6, 7, 10, 11] });
    expect(find(mixed, 111)).toMatchObject({ isClub: false, missing: [], totalBytes: 270 * GB });
    expect(listGames(hallOf([]))).toHaveLength(3);
  });

  it('finds a game by a part of its name', () => {
    const names = (q: string) => searchGames(listGames(mixed), q).map((g) => g.appId);
    expect(names(' strike COUNTER ')).toEqual([730]);
    expect(names('')).toHaveLength(4);
    expect(names('zzz')).toEqual([]);
  });

  it('never offers club games or parts of Steam for removal, nor anything without a club list', () => {
    expect([mayRemove(111, CLUB), mayRemove(730, CLUB), mayRemove(228980, CLUB), mayRemove(111, [])]).toEqual([true, false, false, false]);
    expect(planRemove(find(mixed, 730), mixed).every((p) => p.why === 'club')).toBe(true);
  });
});

describe('which PCs may be touched', () => {
  it('installs only where nobody is bothered and there is room', () => {
    const plans = planPut(find(mixed, 730), mixed);
    expect(whyOf(plans)).toEqual({ 2: null, 3: 'busy', 4: 'maybe', 5: 'reserved', 6: 'work', 7: 'space', 8: 'silent', 9: 'off', 10: null, 11: 'noSteam' });
    // The disk of the other copies; a PC without it uses its own.
    expect([plans[0].library, plans.find((p) => p.pcId === 10)?.library]).toEqual([D, C]);
    expect(plans[0].need).toBe(45 * GB);
  });

  it('asks for some room even when the size is unknown', () => {
    const hall = hallOf([[pc(1), on(1, {}, 5 * GB), list(1, [], [D])]]);
    expect(planPut(find(hall, 999), hall)[0]).toMatchObject({ why: 'space', bytes: 0 });
  });

  it('counts the room promised to games already in line, and does not ask twice', () => {
    const waiting = { ...mixed, jobs: [job('install', 2, { appId: 570, bytes: 270 * GB })] };
    expect(whyOf(planPut(find(waiting, 730), waiting))[2]).toBe('space');
    expect(whyOf(planPut(find(mixed, 730), { ...mixed, jobs: [job('install', 2, { state: 'run' })] }))[2]).toBe('queued');
    expect(whyOf(planPut(find(mixed, 730), { ...mixed, jobs: [job('install', 2, { state: 'done' })] }))[2]).toBe(null);
  });

  it('removes only where nobody plays and nothing is being installed', () => {
    const hall = { ...mixed, jobs: [job('install', 7, { state: 'run' })] };
    expect(whyOf(planRemove(find(hall, 111), hall))).toEqual({ 1: null, 3: 'busy', 7: 'queued' });
  });

  it('remembers that a person chose a doubtful PC, and takes no blocked one', () => {
    const jobs = newJobs('install', find(mixed, 730), planPut(find(mixed, 730), mixed));
    expect(jobs.map((j) => [j.pcId, j.risky])).toEqual([[2, false], [4, true], [5, true], [10, false]]);
  });

  it('knows how full a PC is', () => {
    expect(pcDisks(mixed.byPc[7], mixed.runtimes[7], { diskWarnGb: 30, diskCritGb: 15 })[0]).toMatchObject({ drive: 'D:', level: 'warn', usedPct: 98 });
    expect(pcDisks(undefined, off(1), DEFAULT_ALERTS)).toEqual([]);
    expect(pcDisks(undefined, on(1, { disks: undefined }), DEFAULT_ALERTS)).toEqual([]);
  });
});

describe('the line of installs and removals', () => {
  let now: HallNow;
  const install = vi.fn();
  const remove = vi.fn();
  const make = () => createLine({ install, remove, look: async () => now, errorText: (e) => (e as Error).message });
  const add = (kind: JobKind, pcId: number, over: Partial<NewJob> = {}): NewJob => ({ kind, appId: kind === 'install' ? 730 : 111, name: 'x', pcId, library: D, bytes: 40 * GB, need: kind === 'install' ? 45 * GB : 0, risky: false, ...over });
  const states = (line: ReturnType<typeof make>) => line.jobs().map((j) => [j.pcId, j.state, j.why ?? j.fail]);
  const settle = async (line: ReturnType<typeof make>) => vi.waitFor(() => expect(line.jobs().some((j) => j.state === 'wait' || j.state === 'run')).toBe(false));

  beforeEach(() => {
    now = mixed;
    install.mockReset().mockResolvedValue({ ok: true, message: '' });
    remove.mockReset().mockResolvedValue({ ok: true, message: '' });
  });

  it('goes on after a failure and tells every PC apart', async () => {
    install
      .mockResolvedValueOnce({ ok: false, status: 'login_error', message: 'login' })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ ok: false, status: 'skipped_no_subscription', message: '' });
    const line = make();
    line.add([add('install', 1), add('install', 2), add('install', 10), add('install', 2, { appId: 570 })]);
    await settle(line);
    expect(states(line)).toEqual([[1, 'failed', 'login'], [2, 'failed', 'other'], [10, 'failed', 'notOurs'], [2, 'done', undefined]]);
    expect(install.mock.calls[0]).toEqual([1, 730, D]);
  });

  it('looks at the hall again right before each PC', async () => {
    let free: (v: unknown) => void = () => undefined;
    install.mockReturnValueOnce(new Promise((r) => (free = r)));
    const line = make();
    line.add([add('install', 1), add('install', 2)]);
    await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    // Hours later a guest sits at PC 2.
    now = { ...mixed, runtimes: { ...mixed.runtimes, 2: on(2, { occupancy: 'occupied' }) } };
    free({ ok: true, message: '' });
    await settle(line);
    expect(states(line)).toEqual([[1, 'done', undefined], [2, 'skipped', 'busy']]);
    expect(install).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the hall cannot be seen', async () => {
    const line = createLine({ install, remove, look: () => Promise.reject(new Error('x')), errorText: String });
    line.add([add('install', 1), add('remove', 3)]);
    await settle(line);
    expect(line.jobs().map((j) => j.state)).toEqual(['failed', 'failed']);
    expect(install.mock.calls.length + remove.mock.calls.length).toBe(0);
  });

  it('checks every reason to stop', () => {
    expect(stopReason(add('install', 5), mixed)).toBe('reserved');
    expect(stopReason(add('install', 5, { risky: true }), mixed)).toBe(null);
    expect(stopReason(add('install', 3, { risky: true }), mixed)).toBe('busy');
    expect(stopReason(add('install', 7), mixed)).toBe('space');
    expect(stopReason(add('install', 77), mixed)).toBe('off');
    expect(stopReason(add('remove', 7), mixed)).toBe(null);
    expect(stopReason(add('remove', 1), { ...mixed, clubAppIds: [...CLUB, 111] })).toBe('club');
    const cup = { ...mixed, tournaments: [{ id: 't', status: 'active', pcIds: [2], startAt: booking.from } as Tournament] };
    expect(stopReason(add('install', 2), cup)).toBe('reserved');
  });

  it('takes back what has not started, and drops a double click', async () => {
    install.mockReturnValue(new Promise(() => undefined));
    const line = make();
    line.add([add('install', 1), add('install', 2)]);
    line.add([add('install', 1), add('remove', 2)]);
    expect(line.jobs()).toHaveLength(2);
    line.cancelWaiting('install', 730);
    expect(states(line)).toEqual([[1, 'run', undefined]]);
    line.forget('install', 730);
    expect(line.jobs()).toHaveLength(1);
  });

  it('a new try replaces the old result; a removal does not wait for an install elsewhere', async () => {
    install.mockReturnValue(new Promise(() => undefined));
    remove.mockResolvedValueOnce({ ok: false, message: 'locked' });
    const line = make();
    line.add([add('install', 2), add('remove', 1)]);
    await vi.waitFor(() => expect(states(line)[1]).toEqual([1, 'failed', 'partly']));
    line.add([add('remove', 1)]);
    await vi.waitFor(() => expect(states(line)[1]).toEqual([1, 'done', undefined]));
    line.forget('remove', 111);
    expect(line.jobs().map((j) => j.kind)).toEqual(['install']);
  });
});

/* ---------- what a person reads ---------- */

const noop = () => undefined;
const textOf = (el: ReactElement, lang: AppLanguage = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { lang, children: el }))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const dialog = (kind: JobKind, g: EasyGame, preselect?: number[], lang?: AppLanguage) => textOf(createElement(JobDialog, { kind, game: g, preselect, hall: mixed, onRun: noop, onOpenPc: noop, onClose: noop }), lang);
const pcWindow = (id: number, hall = mixed, lang?: AppLanguage) =>
  textOf(createElement(PcGames, { pc: hall.pcs.find((p) => p.id === id)!, hall, games: listGames(hall), alerts: { diskWarnGb: 30, diskCritGb: 15 }, onInstall: noop, onRemove: noop, onClose: noop }), lang);
const box = (jobs: GameJob[], lang?: AppLanguage) => textOf(createElement(JobBox, { group: groupJobs(jobs)[0], nowMs: NOW, canRetry: true, onRetry: noop, onCancel: noop, onClose: noop }), lang);

describe('screen', () => {
  it('opens in every state without touching a PC', () => {
    const screen = (hall: GamesHall) => textOf(createElement(GamesSimple, { pcs: hall.pcs, runtimes: hall.runtimes, settings: defaultSettings('0123456789abcdef'), onSettingsSaved: noop }));
    expect(screen(hallOf([]))).toContain('There are no PCs here yet');
    expect(screen(hallOf([[pc(1), off(1)]]))).toContain('All PCs are off');
    expect(screen(mixed)).toContain('By computer');
    expect(vade.installGame.mock.calls.length + vade.uninstallGame.mock.calls.length + vade.saveSettings.mock.calls.length).toBe(0);
  });

  it('says in words where a game is', () => {
    const tile = (g: EasyGame, coming: number[] = []) => textOf(createElement(ClubTile, { game: g, coming, onInstall: noop }));
    expect(tile(find(mixed, 730))).toMatch(/Counter-Strike 2 Missing on: #2, .*Install where missing/);
    expect(tile(find(mixed, 999))).toMatch(/Steam game #999 Not on any PC/);
    expect(tile({ ...find(mixed, 730), missing: [] })).toMatch(/On all checked PCs Takes 40 GB$/);
    expect(tile({ ...find(mixed, 730), missing: [7] })).toContain('Install on #7');
    expect(tile({ ...find(mixed, 730), missing: [7] }, [7])).toMatch(/Already in line: #7$/);
    const row = (removable: boolean) => textOf(createElement(OtherRow, { game: find(mixed, 111), removable, saving: false, onOurs: noop, onRemove: noop }));
    expect(row(true)).toMatch(/Old Racing On: #1, #3, #7\. Takes 270 GB in total This is our game Delete/);
    expect(row(false)).not.toContain('Delete');
  });

  it('chooses the free PCs for an install, and none for a removal from several', () => {
    const put = dialog('install', find(mixed, 730));
    expect(put).toContain('installed on: #2, #10.');
    expect(put).toContain('needs about 40 GB');
    expect(put).toContain('Install on PCs: 2');
    expect(put).toMatch(/left alone:.*Playing: #3.*Not enough room: #7 Free up room on #7/);
    const del = dialog('remove', find(mixed, 111));
    expect(del).toContain('Remove from PCs: 0');
    const one = dialog('remove', find(mixed, 111), [7]);
    expect(one).toMatch(/gone from: #7\. This frees about 90 GB\. The disk will have 110 GB free/);
    // A pointed PC with a guest is still left alone.
    expect(dialog('remove', find(mixed, 111), [3])).toContain('Remove from PCs: 0');
    expect(dialog('install', find(mixed, 730), [4, 5])).toMatch(/#4: The program cannot see.*#5: booked/);
  });

  it('shows one PC: what it lacks, what may go, what is protected', () => {
    const seven = pcWindow(7);
    expect(seven).toContain('Little room left. Disk D: 20 GB free');
    expect(seven).toMatch(/not here.*Counter-Strike 2 Takes 40 GB\. There is not enough room/);
    expect(seven).toMatch(/Can be removed Old Racing Takes 90 GB Delete Club games Dota 2 \(60 GB\)/);
    const busy = pcWindow(3);
    expect(busy).toContain('A guest is playing there now');
    expect(busy).not.toMatch(/Delete|Install /);
    expect(pcWindow(8)).toContain('did not say which games');
    expect(pcWindow(7, { ...mixed, clubAppIds: [] })).not.toContain('Delete');
    expect(textOf(createElement(PcRow, { pc: pc(9), hall: mixed, games: listGames(mixed), alerts: DEFAULT_ALERTS, onOpen: noop }))).toBe('PC #9 Off');
  });

  it('tells what came of it on every PC', () => {
    const said = box([
      job('install', 1, { state: 'done' }),
      job('install', 2, { state: 'run', startedAt: NOW - 12 * 60_000 }),
      job('install', 3, { state: 'wait' }),
      job('install', 4, { state: 'failed', fail: 'login', message: 'x' }),
      job('install', 5, { state: 'skipped', why: 'busy' }),
    ]);
    expect(said).toMatch(/Installing now: #2 \(12 min\).*Waiting in line: #3.*Installed: #1.*Did not work: #4\. Steam asks to sign in\. Tell the owner\. \(x\).*Left alone: #5\. A guest is playing/);
    expect(said).toContain('Skip the rest');
    expect(said).not.toContain('Try again');
    expect(box([job('install', 4, { state: 'failed' })])).toMatch(/Try again/);
  });

  it('has no holes in any language', () => {
    for (const lang of ['uk', 'pl', 'en'] as const) {
      const all = [dialog('install', find(mixed, 730), undefined, lang), dialog('remove', find(mixed, 111), [1, 7], lang), pcWindow(7, mixed, lang), box([job('remove', 1, { state: 'failed', fail: 'partly' })], lang)].join(' ');
      expect(all).not.toMatch(/ez\.|\{\w+\}|undefined|NaN/);
    }
  });
});
