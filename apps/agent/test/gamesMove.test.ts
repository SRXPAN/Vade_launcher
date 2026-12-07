import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { moveSteamGame, robocopyOk } from '../src/jobs/games';
import { Logger } from '../src/logger';
import { Sys } from '../src/sys';
import { ensureShotHelper, shotErrorMessage } from '../src/win/shotHelper';

let tmp: string;
let log: Logger;
const noKill = async () => undefined;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-agent-move-'));
  log = new Logger(path.join(tmp, 'logs'), false);
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Steam in tmp/SteamC with a second library tmp/GamesD and one game (AppID 730) with workshop content. */
function setupTwoLibraries() {
  const steam = path.join(tmp, 'SteamC');
  const lib2 = path.join(tmp, 'GamesD');
  fs.mkdirSync(path.join(steam, 'steamapps', 'common', 'CS2', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(lib2, 'steamapps'), { recursive: true });
  fs.writeFileSync(
    path.join(steam, 'steamapps', 'libraryfolders.vdf'),
    `"libraryfolders" { "0" { "path" "${steam.replace(/\\/g, '\\\\')}" } "1" { "path" "${lib2.replace(/\\/g, '\\\\')}" } }`,
  );
  fs.writeFileSync(path.join(steam, 'steamapps', 'appmanifest_730.acf'), '"AppState" { "appid" "730" "name" "Counter-Strike 2" "installdir" "CS2" "SizeOnDisk" "1000" }');
  fs.writeFileSync(path.join(steam, 'steamapps', 'common', 'CS2', 'game.exe'), 'game');
  fs.writeFileSync(path.join(steam, 'steamapps', 'common', 'CS2', 'bin', 'engine.dll'), 'engine');
  fs.mkdirSync(path.join(steam, 'steamapps', 'workshop', 'content', '730', '111'), { recursive: true });
  fs.writeFileSync(path.join(steam, 'steamapps', 'workshop', 'content', '730', '111', 'map.vpk'), 'map');
  fs.writeFileSync(path.join(steam, 'steamapps', 'workshop', 'appworkshop_730.acf'), '"AppWorkshop" { "appid" "730" }');
  return { steam, lib2 };
}

function expectMovedTo(lib: string, from: string) {
  expect(fs.readFileSync(path.join(lib, 'steamapps', 'common', 'CS2', 'game.exe'), 'utf8')).toBe('game');
  expect(fs.readFileSync(path.join(lib, 'steamapps', 'common', 'CS2', 'bin', 'engine.dll'), 'utf8')).toBe('engine');
  expect(fs.existsSync(path.join(lib, 'steamapps', 'appmanifest_730.acf'))).toBe(true);
  expect(fs.existsSync(path.join(lib, 'steamapps', 'workshop', 'content', '730', '111', 'map.vpk'))).toBe(true);
  expect(fs.existsSync(path.join(lib, 'steamapps', 'workshop', 'appworkshop_730.acf'))).toBe(true);
  expect(fs.existsSync(path.join(from, 'steamapps', 'appmanifest_730.acf'))).toBe(false);
  expect(fs.existsSync(path.join(from, 'steamapps', 'common', 'CS2'))).toBe(false);
  expect(fs.existsSync(path.join(from, 'steamapps', 'workshop', 'content', '730'))).toBe(false);
  expect(fs.existsSync(path.join(from, 'steamapps', 'workshop', 'appworkshop_730.acf'))).toBe(false);
}

describe('games.move: move a Steam game to another library', () => {
  it('robocopy exit codes below 8 are success', () => {
    for (const c of [0, 1, 2, 3, 7]) expect(robocopyOk(c)).toBe(true);
    for (const c of [8, 16, -1]) expect(robocopyOk(c)).toBe(false);
  });

  it('moves the game folder, manifest and workshop content within one drive (rename)', async () => {
    const { steam, lib2 } = setupTwoLibraries();
    const r = await moveSteamGame({ sys: new Sys(false, log), log, steamPath: steam, killSteam: noKill }, { appId: 730, fromLibrary: steam, toLibrary: lib2 });
    expect(r.ok).toBe(true);
    expect(r.bytes).toBe(1000);
    expect(r.toLibrary).toBe(lib2);
    expectMovedTo(lib2, steam);
  });

  it('copies with robocopy when the target already holds a leftover folder, then removes the source', async () => {
    const { steam, lib2 } = setupTwoLibraries();
    const leftover = path.join(lib2, 'steamapps', 'common', 'CS2');
    fs.mkdirSync(leftover, { recursive: true });
    fs.writeFileSync(path.join(leftover, 'stale.tmp'), 'old');
    const r = await moveSteamGame(
      { sys: new Sys(false, log), log, steamPath: steam, killSteam: noKill, freeBytes: async () => 100 * 1024 ** 3 },
      { appId: 730, fromLibrary: steam, toLibrary: lib2 },
    );
    expect(r.ok).toBe(true);
    expectMovedTo(lib2, steam);
    expect(fs.existsSync(path.join(leftover, 'stale.tmp'))).toBe(false); // /MIR brings it in line with the source
  });

  it('refuses unknown libraries, the same library and a target that already has the game', async () => {
    const { steam, lib2 } = setupTwoLibraries();
    const deps = { sys: new Sys(false, log), log, steamPath: steam, killSteam: noKill };
    await expect(moveSteamGame(deps, { appId: 730, fromLibrary: steam, toLibrary: path.join(tmp, 'Nope') })).rejects.toThrow(/Цільову бібліотеку/);
    await expect(moveSteamGame(deps, { appId: 730, fromLibrary: steam, toLibrary: steam })).rejects.toThrow(/вже в цій бібліотеці/);
    await expect(moveSteamGame(deps, { appId: 570, fromLibrary: steam, toLibrary: lib2 })).rejects.toThrow(/не знайдено/);
    fs.writeFileSync(path.join(lib2, 'steamapps', 'appmanifest_730.acf'), '"AppState" { "appid" "730" }');
    await expect(moveSteamGame(deps, { appId: 730, fromLibrary: steam, toLibrary: lib2 })).rejects.toThrow(/дублікат/);
    expect(fs.existsSync(path.join(steam, 'steamapps', 'common', 'CS2', 'game.exe'))).toBe(true);
  });

  it('refuses a copy that does not fit on the target drive and leaves the game in place', async () => {
    const { steam, lib2 } = setupTwoLibraries();
    fs.mkdirSync(path.join(lib2, 'steamapps', 'common', 'CS2'), { recursive: true }); // forces the copy path
    await expect(
      moveSteamGame(
        { sys: new Sys(false, log), log, steamPath: steam, killSteam: noKill, freeBytes: async () => 1024 },
        { appId: 730, fromLibrary: steam, toLibrary: lib2 },
      ),
    ).rejects.toThrow(/Недостатньо місця/);
    expect(fs.existsSync(path.join(steam, 'steamapps', 'appmanifest_730.acf'))).toBe(true);
  });

  it('dry-run changes nothing', async () => {
    const { steam, lib2 } = setupTwoLibraries();
    const r = await moveSteamGame({ sys: new Sys(true, log), log, steamPath: steam, killSteam: noKill }, { appId: 730, fromLibrary: steam, toLibrary: lib2 });
    expect(r.ok).toBe(true);
    expect(r.message).toContain('[dry-run]');
    expect(fs.existsSync(path.join(steam, 'steamapps', 'common', 'CS2', 'game.exe'))).toBe(true);
    expect(fs.existsSync(path.join(lib2, 'steamapps', 'appmanifest_730.acf'))).toBe(false);
  });
});

describe('screenshot helper (VadeShot.exe)', () => {
  const fakeExe = (tag: string) => Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100, tag)]);

  it('writes the helper once per version into <data>\\bin and drops older copies', async () => {
    const sys = new Sys(true, log); // icacls is skipped in dry-run
    const a = await ensureShotHelper(sys, tmp, fakeExe('a'));
    expect(path.dirname(a)).toBe(path.join(tmp, 'bin'));
    expect(path.basename(a)).toMatch(/^VadeShot-[0-9a-f]{12}\.exe$/);
    expect(fs.readFileSync(a).equals(fakeExe('a'))).toBe(true);
    expect(await ensureShotHelper(sys, tmp, fakeExe('a'))).toBe(a);
    const b = await ensureShotHelper(sys, tmp, fakeExe('b'));
    expect(b).not.toBe(a);
    expect(fs.readdirSync(path.join(tmp, 'bin'))).toEqual([path.basename(b)]);
  });

  it('refuses a build without the helper', async () => {
    await expect(ensureShotHelper(new Sys(true, log), tmp, null)).rejects.toThrow(/VadeShot\.exe/);
    await expect(ensureShotHelper(new Sys(true, log), tmp, Buffer.from('not an exe'))).rejects.toThrow(/VadeShot\.exe/);
  });

  it('maps helper error codes to admin messages', () => {
    expect(shotErrorMessage('locked', '')).toMatch(/заблоковано/);
    expect(shotErrorMessage('secure-desktop', 'Winlogon')).toContain('Winlogon');
    expect(shotErrorMessage('exception', 'GDI+ error')).toBe('GDI+ error');
    expect(shotErrorMessage(undefined, undefined)).toMatch(/Не вдалося/);
  });
});
