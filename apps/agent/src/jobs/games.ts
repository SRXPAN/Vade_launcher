import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { GamesInstallResult, GamesMoveResult, GamesUninstallResult } from '@vade/protocol';
import type { Logger } from '../logger';
import { findLibraries } from '../steam/libraries';
import { classifyApp, detectLoginError, ensureSteamcmd, runSteamcmd } from '../steam/steamcmd';
import { parseVdf, vdfGet } from '../steam/vdf';
import type { Sys } from '../sys';
import { errMsg, sleep } from '../util';
import { createJunction, freeLinkSlot, removeLinkOnly } from '../win/junction';
import { EXE } from '../win/paths';

const STEAM_PROCS = ['steam.exe', 'steamwebhelper.exe', 'gameoverlayui.exe'];
const INSTALL_TIMEOUT_MS = 4 * 3600_000;
const MOVE_TIMEOUT_MS = 4 * 3600_000;
/** Keep this much free on the target drive after a move. */
export const MOVE_FREE_SPACE_MARGIN = 2 * 1024 ** 3;
const MOVE_PROGRESS_EVERY_MS = 30_000;

export interface SafeGamePaths {
  steamappsDir: string;
  commonDir: string;
  manifestPath: string;
  gameDir: string | null;
}

function normWin(p: string): string {
  return path.win32.resolve(p).replace(/[\\]+$/, '').toLowerCase();
}

/**
 * Resolves and validates paths inside `<libraryPath>\steamapps` so no malformed
 * or malicious `installdir` in an `.acf` file can escape the Steam library folder.
 */
export function resolveSafeGamePaths(libraryPath: string, appId: number, installDir: string | undefined): SafeGamePaths {
  if (!Number.isInteger(appId) || appId <= 0) throw new Error('Некоректний AppID');
  const libRoot = path.win32.resolve(libraryPath);
  const steamappsDir = path.win32.resolve(libRoot, 'steamapps');
  const commonDir = path.win32.resolve(steamappsDir, 'common');
  const manifestPath = path.win32.resolve(steamappsDir, `appmanifest_${appId}.acf`);

  let gameDir: string | null = null;
  if (installDir !== undefined) {
    const clean = installDir.trim();
    if (
      !clean ||
      clean.includes('/') ||
      clean.includes('\\') ||
      clean.includes(':') ||
      clean.includes('\0') ||
      clean === '.' ||
      clean === '..' ||
      clean.includes('..')
    ) {
      throw new Error(`Небезпечна назва теки гри (installdir): ${installDir}`);
    }
    const candidate = path.win32.resolve(commonDir, clean);
    const commonPrefix = `${commonDir.toLowerCase()}\\`;
    if (!candidate.toLowerCase().startsWith(commonPrefix) || candidate.length <= commonPrefix.length) {
      throw new Error(`Шлях гри виходить за межі Steam бібліотеки: ${candidate}`);
    }
    gameDir = candidate;
  }

  return { steamappsDir, commonDir, manifestPath, gameDir };
}

async function killSteam(sys: Sys): Promise<void> {
  for (const image of STEAM_PROCS) {
    await sys.mutate(EXE.taskkill, ['/f', '/im', image]);
  }
  await sleep(sys.dryRun ? 100 : 2000);
}

export async function uninstallSteamGame(
  deps: { sys: Sys; log: Logger; steamPath: string; killSteam?: () => Promise<void> },
  args: { appId: number; libraryPath: string },
): Promise<GamesUninstallResult> {
  const { sys, log, steamPath } = deps;
  const appId = Number(args.appId);
  if (!Number.isInteger(appId) || appId <= 0) throw new Error('Некоректний AppID');

  const libraries = findLibraries(steamPath);
  const matchedLib = libraries.find((l) => normWin(l) === normWin(args.libraryPath));
  if (!matchedLib) {
    throw new Error(`Бібліотеку Steam не знайдено або не дозволено: ${args.libraryPath}`);
  }

  const manifestFile = path.join(matchedLib, 'steamapps', `appmanifest_${appId}.acf`);
  if (!fs.existsSync(manifestFile)) {
    throw new Error(`Гру AppID ${appId} не знайдено у ${matchedLib}`);
  }

  let gameName = `App ${appId}`;
  let installDir: string | undefined;
  try {
    const state = vdfGet(parseVdf(fs.readFileSync(manifestFile, 'utf8')), 'AppState');
    if (state && typeof state === 'object') {
      const n = vdfGet(state, 'name');
      if (typeof n === 'string' && n.trim()) gameName = n.trim();
      const d = vdfGet(state, 'installdir');
      if (typeof d === 'string' && d.trim()) installDir = d.trim();
    }
  } catch (e) {
    throw new Error(`Не вдалося прочитати маніфест гри: ${errMsg(e)}`);
  }

  // Strictly validate with native path handling as well as win32 rules
  const paths = resolveSafeGamePaths(matchedLib, appId, installDir);
  const localManifest = path.join(matchedLib, 'steamapps', `appmanifest_${appId}.acf`);
  const localGameDir = installDir ? path.join(matchedLib, 'steamapps', 'common', installDir) : null;
  if (localGameDir) {
    const commonBase = path.resolve(matchedLib, 'steamapps', 'common');
    const resolvedGame = path.resolve(localGameDir);
    if (!resolvedGame.startsWith(commonBase + path.sep) && resolvedGame !== localGameDir) {
      throw new Error(`Небезпечний шлях гри: ${resolvedGame}`);
    }
  }

  log.warn(`Видалення гри ${appId} (${gameName}) з ${matchedLib} (${paths.gameDir ?? 'лише маніфест'})…`);
  await (deps.killSteam ? deps.killSteam() : killSteam(sys));

  let removedFiles = 0;
  let failedFiles = 0;
  if (localGameDir && fs.existsSync(localGameDir)) {
    const s1 = await sys.removeTree(localGameDir);
    removedFiles += s1.removed;
    failedFiles += s1.failed;
  }
  const s2 = await sys.removeTree(localManifest);
  removedFiles += s2.removed;
  failedFiles += s2.failed;

  const ok = failedFiles === 0;
  const message = ok
    ? `Видалено ${gameName} (${removedFiles} об'єктів)`
    : `Частково видалено ${gameName} (${removedFiles} видалено, ${failedFiles} зайнято/помилка)`;
  log.log(ok ? 'info' : 'warn', message);
  return { ok, appId, removedFiles, failedFiles, message };
}

/** robocopy exit codes 0..7 are success flags (copied / extra / mismatched); 8 and above mean failures. */
export function robocopyOk(code: number): boolean {
  return code >= 0 && code < 8;
}

function driveOf(p: string): string {
  return path.win32.parse(path.win32.resolve(p)).root.replace(/[\\/]+$/, '').toUpperCase();
}

function gbText(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} ГБ`;
}

async function freeBytesAt(p: string): Promise<number | null> {
  try {
    const s = await fsp.statfs(p);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

function readManifestInfo(file: string, appId: number): { name: string; installDir?: string; sizeOnDisk: number } {
  let name = `App ${appId}`;
  let installDir: string | undefined;
  let sizeOnDisk = 0;
  try {
    const state = vdfGet(parseVdf(fs.readFileSync(file, 'utf8')), 'AppState');
    if (state && typeof state === 'object') {
      const n = vdfGet(state, 'name');
      if (typeof n === 'string' && n.trim()) name = n.trim();
      const d = vdfGet(state, 'installdir');
      if (typeof d === 'string' && d.trim()) installDir = d.trim();
      const s = Number(vdfGet(state, 'SizeOnDisk'));
      if (Number.isFinite(s) && s > 0) sizeOnDisk = s;
    }
  } catch (e) {
    throw new Error(`Не вдалося прочитати маніфест гри: ${errMsg(e)}`);
  }
  return { name, installDir, sizeOnDisk };
}

/**
 * Moves an installed Steam game to another Steam library of this PC: the game folder, its manifest and its
 * workshop content. Steam is closed first. Within one drive the folders are renamed (instant); across drives
 * robocopy copies them, and the source is deleted only after the copy and the manifest are in place, so a failed
 * copy leaves the game where it was. Steam picks the game up from the new library on its next start.
 */
export async function moveSteamGame(
  deps: {
    sys: Sys;
    log: Logger;
    steamPath: string;
    killSteam?: () => Promise<void>;
    freeBytes?: (p: string) => Promise<number | null>;
  },
  args: { appId: number; fromLibrary: string; toLibrary: string },
): Promise<GamesMoveResult> {
  const { sys, log, steamPath } = deps;
  const freeBytes = deps.freeBytes ?? freeBytesAt;
  const started = Date.now();
  const appId = Number(args.appId);
  if (!Number.isInteger(appId) || appId <= 0) throw new Error('Некоректний AppID');

  const libraries = findLibraries(steamPath);
  const from = libraries.find((l) => normWin(l) === normWin(args.fromLibrary));
  const to = libraries.find((l) => normWin(l) === normWin(args.toLibrary));
  if (!from) throw new Error(`Бібліотеку Steam не знайдено: ${args.fromLibrary}`);
  if (!to) throw new Error(`Цільову бібліотеку Steam не знайдено: ${args.toLibrary}`);
  if (normWin(from) === normWin(to)) throw new Error('Гра вже в цій бібліотеці');

  const srcManifest = path.join(from, 'steamapps', `appmanifest_${appId}.acf`);
  const dstManifest = path.join(to, 'steamapps', `appmanifest_${appId}.acf`);
  if (!fs.existsSync(srcManifest)) throw new Error(`Гру AppID ${appId} не знайдено у ${from}`);
  if (fs.existsSync(dstManifest)) throw new Error(`Гра AppID ${appId} уже є в ${to} — спершу видаліть дублікат`);

  const info = readManifestInfo(srcManifest, appId);
  if (!info.installDir) throw new Error('У маніфесті гри немає installdir — перенести неможливо');
  const src = resolveSafeGamePaths(from, appId, info.installDir);
  const dst = resolveSafeGamePaths(to, appId, info.installDir);
  const srcDir = src.gameDir as string;
  const dstDir = dst.gameDir as string;
  if (!fs.existsSync(srcDir)) throw new Error(`Теку гри не знайдено: ${srcDir}`);

  const srcWs = path.join(src.steamappsDir, 'workshop', 'content', String(appId));
  const dstWs = path.join(dst.steamappsDir, 'workshop', 'content', String(appId));
  const srcWsAcf = path.join(src.steamappsDir, 'workshop', `appworkshop_${appId}.acf`);
  const dstWsAcf = path.join(dst.steamappsDir, 'workshop', `appworkshop_${appId}.acf`);

  // A rename is only possible on the same drive and into a free name; otherwise copy (robocopy /MIR also
  // brings a leftover folder from an earlier interrupted move in line with the source).
  const rename = driveOf(from) === driveOf(to) && !fs.existsSync(dstDir) && !fs.existsSync(dstWs);
  const bytes = info.sizeOnDisk;
  const freeBefore = rename ? null : await freeBytes(to);
  if (!rename && freeBefore !== null && bytes > 0 && bytes + MOVE_FREE_SPACE_MARGIN > freeBefore) {
    throw new Error(
      `Недостатньо місця на ${driveOf(to)}: потрібно ${gbText(bytes + MOVE_FREE_SPACE_MARGIN)} (гра + запас), вільно ${gbText(freeBefore)}`,
    );
  }

  const label = `${info.name} (${appId})`;
  const result = (ok: boolean, message: string): GamesMoveResult => ({
    ok,
    appId,
    fromLibrary: from,
    toLibrary: to,
    bytes,
    ms: Date.now() - started,
    message,
  });
  log.warn(`Перенесення гри ${label}${bytes ? `, ${gbText(bytes)}` : ''}: ${from} → ${to}…`);
  if (sys.dryRun) {
    log.info(`[dry-run] ${rename ? 'rename' : 'robocopy'} ${srcDir} → ${dstDir}`);
    return result(true, `[dry-run] ${label}: перенесення ${from} → ${to} пропущено`);
  }
  await (deps.killSteam ? deps.killSteam() : killSteam(sys));

  const renamed: Array<[string, string]> = [];
  const copied: string[] = [];
  let progress: NodeJS.Timeout | null = null;
  try {
    if (rename) {
      await fsp.mkdir(dst.commonDir, { recursive: true });
      await fsp.rename(srcDir, dstDir);
      renamed.push([srcDir, dstDir]);
      if (fs.existsSync(srcWs)) {
        await fsp.mkdir(path.dirname(dstWs), { recursive: true });
        await fsp.rename(srcWs, dstWs);
        renamed.push([srcWs, dstWs]);
      }
    } else {
      if (freeBefore !== null && bytes > 0) {
        progress = setInterval(() => {
          void freeBytes(to).then((now) => {
            if (now === null) return;
            const done = Math.max(0, Math.min(bytes, freeBefore - now));
            log.info(`  Копіювання: ${gbText(done)} з ${gbText(bytes)} (${Math.round((done / bytes) * 100)}%)`);
          });
        }, MOVE_PROGRESS_EVERY_MS);
      }
      const copy = async (a: string, b: string) => {
        copied.push(b);
        const r = await sys.mutate(
          EXE.robocopy,
          [a, b, '/MIR', '/XJ', '/R:2', '/W:2', '/MT:16', '/NP', '/NFL', '/NDL', '/NJH', '/NJS'],
          MOVE_TIMEOUT_MS,
        );
        if (!robocopyOk(r.code)) {
          const tail = (r.stdout || r.stderr).trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ');
          throw new Error(`robocopy завершився з кодом ${r.code}${tail ? `: ${tail}` : ''}`);
        }
      };
      log.info(`  Копіювання ${srcDir} → ${dstDir}…`);
      await copy(srcDir, dstDir);
      if (fs.existsSync(srcWs)) await copy(srcWs, dstWs);
    }
    if (fs.existsSync(srcWsAcf)) {
      await fsp.mkdir(path.dirname(dstWsAcf), { recursive: true });
      await fsp.copyFile(srcWsAcf, dstWsAcf);
    }
    await fsp.copyFile(srcManifest, dstManifest); // from here on Steam sees the game in `to`
  } catch (e) {
    if (progress) clearInterval(progress);
    // Put everything back: the source stays the only copy.
    for (const [a, b] of renamed.reverse()) await fsp.rename(b, a).catch(() => undefined);
    for (const b of copied) await sys.removeTree(b);
    await sys.removeTree(dstWsAcf);
    await sys.removeTree(dstManifest); // did not exist before (checked above): only a partial copy can be there
    const message = `Не вдалося перенести ${label}: ${errMsg(e)}. Гра залишилась у ${from}`;
    log.error(message);
    return result(false, message);
  }
  if (progress) clearInterval(progress);

  let failed = (await sys.removeTree(srcManifest)).failed;
  if (fs.existsSync(srcWsAcf)) failed += (await sys.removeTree(srcWsAcf)).failed;
  if (!rename) {
    failed += (await sys.removeTree(srcDir)).failed;
    if (fs.existsSync(srcWs)) failed += (await sys.removeTree(srcWs)).failed;
  }
  const secs = Math.round((Date.now() - started) / 1000);
  const message = failed
    ? `${label} перенесено в ${to} за ${secs} с, але ${failed} старих файлів у ${from} зайняті — видаліть їх пізніше`
    : `${label} перенесено: ${from} → ${to} (${secs} с)`;
  log.log(failed ? 'warn' : 'info', message);
  return result(true, message);
}

export async function installSteamGame(
  deps: { sys: Sys; log: Logger; dataDir: string; steamPath: string; steamcmdDir: string; steamUser: string },
  args: { appId: number; libraryPath?: string },
): Promise<GamesInstallResult> {
  const { sys, log, dataDir, steamPath, steamcmdDir, steamUser } = deps;
  const appId = Number(args.appId);
  if (!Number.isInteger(appId) || appId <= 0) throw new Error('Некоректний AppID');

  const libraries = findLibraries(steamPath);
  let targetLib = steamPath;
  if (args.libraryPath) {
    const matched = libraries.find((l) => normWin(l) === normWin(args.libraryPath!));
    if (!matched) throw new Error(`Бібліотеку Steam не знайдено: ${args.libraryPath}`);
    targetLib = matched;
  } else if (libraries.length > 0) {
    targetLib = libraries[0];
  }

  // Duplicate guard: refuse installing into targetLib if the game already lives in another library on this PC.
  const otherLib = libraries.find(
    (l) => normWin(l) !== normWin(targetLib) && fs.existsSync(path.join(l, 'steamapps', `appmanifest_${appId}.acf`)),
  );
  if (otherLib) {
    const message = `Гра AppID ${appId} вже встановлена в іншій бібліотеці (${otherLib}). Виберіть її або спершу видаліть гру, щоб не створювати дублікат.`;
    log.warn(message);
    return { ok: false, appId, status: 'error', message };
  }

  log.info(`Встановлення/перевірка гри AppID ${appId} у ${targetLib}…`);
  if (sys.dryRun) {
    return { ok: true, appId, status: 'ok', message: `[dry-run] Встановлення через SteamCMD у ${targetLib} пропущено` };
  }

  await killSteam(sys);
  const exe = await ensureSteamcmd(sys, steamcmdDir, undefined, (m) => log.info(`  ${m}`));
  if (!exe) {
    return { ok: false, appId, status: 'error', message: 'SteamCMD не знайдено і не вдалося завантажити' };
  }

  const slot = path.join(steamcmdDir, 'steamapps');
  const rawFile = path.join(dataDir, 'steamcmd-last.txt');
  await fsp.writeFile(rawFile, '').catch(() => undefined);

  if (!(await freeLinkSlot(sys, slot))) {
    return { ok: false, appId, status: 'error', message: `${slot} зайнятий і не може бути звільнений` };
  }

  let output = '';
  try {
    await createJunction(sys, slot, path.join(targetLib, 'steamapps'));
    const user = steamUser.trim() || 'anonymous';
    const cmdArgs = ['+@NoPromptForPassword', '1', '+login', user, '+app_update', String(appId), 'validate', '+quit'];
    const res = await runSteamcmd(exe, cmdArgs, {
      timeoutMs: INSTALL_TIMEOUT_MS,
      rawFile,
      onLine: (line) => log.log('steam', line.trim()),
    });
    output = res.output;
    if (res.timedOut) {
      return { ok: false, appId, status: 'error', message: 'SteamCMD перевищив ліміт часу (4 год)' };
    }
  } finally {
    if (!(await removeLinkOnly(sys, slot))) {
      log.error(`Не вдалося видалити тимчасовий junction ${slot}`);
    }
  }

  const loginErr = detectLoginError(output);
  if (loginErr) {
    return { ok: false, appId, status: 'login_error', message: loginErr };
  }
  const c = classifyApp(output, appId, false);
  return {
    ok: c.status === 'ok',
    appId,
    status: c.status,
    message: c.message ?? (c.status === 'ok' ? 'Встановлено' : 'Помилка встановлення'),
  };
}
