// Builds VadeAgent.exe as a Node single executable application and leaves it ready for code signing.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { stripStaleSignature } from './peSignature.mjs';

/**
 * `node --build-sea` = node.exe + the bundled agent. node.exe's own signature is invalid after the injection and its
 * PE entry points into the new section, so it is removed right away (see peSignature.mjs); otherwise signtool
 * refuses to sign the file. `exec` is injectable for tests.
 */
export function buildSeaExecutable({ main, output, configFile, exec = execFileSync }) {
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      main,
      output,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    }),
  );
  exec(process.execPath, ['--build-sea', configFile], { stdio: 'inherit' });
  return stripStaleSignature(output);
}
