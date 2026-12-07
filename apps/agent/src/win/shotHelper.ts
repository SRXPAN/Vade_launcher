import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as sea from 'node:sea';
import type { Sys } from '../sys';
import { EXE } from './paths';

/** SEA asset name of the screenshot helper (apps/agent/native/VadeShot.cs, embedded by scripts/build.mjs). */
export const SHOT_HELPER_ASSET = 'VadeShot.exe';
const USERS_SID = 'S-1-5-32-545';

/**
 * The helper's bytes: the asset embedded in VadeAgent.exe, or (dev agent, not a single executable)
 * VadeShot.exe next to the bundle. null when this build has neither.
 */
export function loadShotHelperBytes(): Buffer | null {
  try {
    if (sea.isSea()) return Buffer.from(sea.getAsset(SHOT_HELPER_ASSET));
  } catch {
    // an older build without the asset: fall through
  }
  const dirs = [path.dirname(process.execPath), process.argv[1] ? path.dirname(process.argv[1]) : ''];
  for (const dir of dirs) {
    if (!dir) continue;
    const p = path.join(dir, SHOT_HELPER_ASSET);
    try {
      if (fs.statSync(p).isFile()) return fs.readFileSync(p);
    } catch {
      // not there
    }
  }
  return null;
}

/**
 * Writes the helper to `<dataDir>\bin\VadeShot-<hash>.exe` (once per helper version) and returns its path.
 * The folder gets read & execute for Users: the helper runs in the player's session, not as SYSTEM.
 * The file name carries the content hash, so an update never overwrites a copy that may be running.
 */
export async function ensureShotHelper(sys: Sys, dataDir: string, bytes: Buffer | null = loadShotHelperBytes()): Promise<string> {
  if (!bytes || bytes.length < 64 || bytes.subarray(0, 2).toString('latin1') !== 'MZ') {
    throw new Error('У цій збірці агента немає помічника скріншотів (VadeShot.exe) — оновіть агент');
  }
  const dir = path.join(dataDir, 'bin');
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  const exe = path.join(dir, `VadeShot-${hash}.exe`);
  let fresh = false;
  try {
    fresh = fs.statSync(exe).size !== bytes.length;
  } catch {
    fresh = true;
  }
  if (fresh) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${exe}.tmp`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, exe);
    for (const name of fs.readdirSync(dir)) {
      if (/^VadeShot-[0-9a-f]+\.exe$/i.test(name) && name.toLowerCase() !== path.basename(exe).toLowerCase()) {
        try {
          fs.rmSync(path.join(dir, name), { force: true });
        } catch {
          // an old copy still running: removed next time
        }
      }
    }
    await sys.mutate(EXE.icacls, [dir, '/grant', `*${USERS_SID}:(OI)(CI)RX`]);
  }
  return exe;
}

/** Maps the helper's error codes (see VadeShot.cs) to the messages the admin sees. */
export function shotErrorMessage(code: string | undefined, detail: string | undefined): string {
  switch (code) {
    case 'locked':
      return 'Екран заблоковано або немає активного робочого столу';
    case 'secure-desktop':
      return `Активний захищений робочий стіл${detail ? ` (${detail})` : ''}`;
    case 'no-screen':
      return 'Екран недоступний';
    case 'no-jpeg':
      return 'У Windows немає кодека JPEG';
    default:
      return detail || 'Не вдалося зберегти скріншот';
  }
}
