// Compiles native/VadeShot.cs (the diagnostics screenshot helper) with the C# compiler that ships with
// .NET Framework 4 on every Windows 10/11 PC, so no SDK is needed. The result is embedded into VadeAgent.exe
// as a single executable application asset (see sea.mjs) and extracted by the agent on first use.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { agentRoot } from './bundle.mjs';

export const SHOT_HELPER_ASSET = 'VadeShot.exe';
const source = path.join(agentRoot, 'native', 'VadeShot.cs');

function findCsc() {
  const winDir = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
  for (const fw of ['Framework64', 'Framework']) {
    const csc = path.join(winDir, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(csc)) return csc;
  }
  return null;
}

/** Builds `outFile` (VadeShot.exe). Throws when csc.exe is missing: the agent cannot take screenshots without it. */
export function compileShotHelper(outFile, exec = execFileSync) {
  const csc = findCsc();
  if (!csc) throw new Error('csc.exe (.NET Framework 4) not found: VadeShot.exe cannot be built');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  exec(
    csc,
    [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      '/platform:anycpu',
      `/out:${outFile}`,
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      source,
    ],
    { stdio: 'inherit' },
  );
  if (!fs.existsSync(outFile)) throw new Error(`csc did not produce ${outFile}`);
  return outFile;
}
