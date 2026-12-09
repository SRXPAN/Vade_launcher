// Builds the NSIS installer: release/VadeLauncher-Setup-<version>.exe (run scripts/build.mjs first).
//
// Why not just `electron-builder`: to produce the uninstaller, electron-builder RUNS an intermediate,
// freshly built, unsigned installer once. Windows 11 Smart App Control blocks running such files, and the
// build fails with "spawn UNKNOWN". Here that single step builds the uninstaller from the intermediate
// installer without running it (scripts/nsisUninstaller.mjs: the full NSIS WriteUninstaller, CRC-verified).
// electron-builder's own UninstallerReader is NOT used: it skips the uninstaller icon patch, and the uninstallers it
// made (0.9.0 and older) fail with "Installer integrity check has failed".
// Everything else is the normal electron-builder build with electron-builder.yml.
//
// Code signing is OFF unless configured through environment variables: see scripts/signing.mjs and README «Підпис коду».
import { createRequire } from 'node:module';
import path from 'node:path';
import { adminRoot } from './esbuild.mjs';
import { writeUninstaller } from './nsisUninstaller.mjs';
import { distConfig, dropEmptySigningEnv } from './signing.mjs';

const require = createRequire(import.meta.url);
const builderRequire = createRequire(require.resolve('electron-builder'));
const { build } = require('electron-builder');

try {
  const { WineVmManager } = builderRequire('app-builder-lib/out/vm/WineVm');
  const original = WineVmManager.prototype.exec;
  WineVmManager.prototype.exec = async function (file, args = [], options = {}, ...rest) {
    const uninstallerStep =
      process.platform === 'win32' && args.length === 0 && options?.env?.__COMPAT_LAYER === 'RunAsInvoker' && /\.exe$/i.test(file);
    if (!uninstallerStep) return original.call(this, file, args, options, ...rest);
    // Same name electron-builder expects (NsisTarget.computeScriptAndSignUninstaller).
    const uninstaller = path.join(path.dirname(file), `${path.basename(file, 'exe')}__uninstaller.exe`);
    const method = await writeUninstaller(file, uninstaller);
    console.log(`  • uninstaller built without running the intermediate installer (${method}, NSIS integrity check passed)`);
    return '';
  };
} catch (e) {
  console.warn(`  • uninstaller workaround not applied (${e.message}); building the usual way`);
}

dropEmptySigningEnv(process.env);
const { signing, config } = distConfig(adminRoot, process.env);
if (process.env.DIST_OUTPUT_DIR) {
  config.directories = { ...(config.directories ?? {}), output: process.env.DIST_OUTPUT_DIR };
}
if (signing.mode === 'error') throw new Error(`code signing: ${signing.message}`);
console.log(signing.mode === 'none' ? '  • code signing not configured: building UNSIGNED' : `  • code signing: ${signing.mode}`);

const artifacts = await build({ projectDir: adminRoot, config, publish: 'never' });
for (const a of artifacts) console.log(`✔ ${a}`);
