// Windows code signing for `npm run dist`. OFF unless configured through environment variables
// (GitHub secrets in .github/workflows/release.yml, see README «Підпис коду»). No certificate data lives in the repo.
//
// Two ways, one of them:
//  • PFX certificate + signtool: WIN_CSC_LINK (base64 of the .pfx, or a path) + WIN_CSC_KEY_PASSWORD.
//    electron-builder reads these variables itself; the publisher name comes from the certificate.
//  • Azure Trusted Signing: AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET (service principal),
//    AZURE_SIGNING_ENDPOINT, AZURE_SIGNING_ACCOUNT, AZURE_SIGNING_CERT_PROFILE and AZURE_SIGNING_PUBLISHER_NAME
//    (exactly the CN of the certificate: the installed app checks it before applying an update).
//
// electron-builder signs Vade Launcher.exe, every .exe of extraResources (resources/agent/VadeAgent.exe and
// VadeAgentService.exe), the uninstaller and the installer. `forceCodeSigning` turns any signing failure into a
// failed build instead of a silently unsigned file.
//
// `node signing.mjs --check` prints the mode (never values) for CI; with GITHUB_OUTPUT set it writes `mode=…`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PFX_ENV = ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'CSC_LINK', 'CSC_KEY_PASSWORD'];
export const AZURE_ENV = [
  'AZURE_TENANT_ID',
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_SIGNING_ENDPOINT',
  'AZURE_SIGNING_ACCOUNT',
  'AZURE_SIGNING_CERT_PROFILE',
  'AZURE_SIGNING_PUBLISHER_NAME',
];

const value = (env, key) => (typeof env[key] === 'string' ? env[key].trim() : '');

/**
 * GitHub Actions passes a missing secret as an empty string; electron-builder would treat `CSC_LINK=""`
 * as "configured". Drop empty signing variables so "not set" really means not set.
 */
export function dropEmptySigningEnv(env) {
  for (const key of [...PFX_ENV, ...AZURE_ENV]) {
    if (key in env && value(env, key) === '') delete env[key];
  }
  return env;
}

/**
 * Decides how to sign from the environment. Returns the mode and the electron-builder config to merge on top of
 * electron-builder.yml. `error` = something is half-configured: better to stop than to ship an unsigned build
 * by accident. Only variable NAMES are ever returned, never values.
 */
export function resolveSigning(env) {
  const azureSet = AZURE_ENV.filter((k) => value(env, k) !== '');
  if (azureSet.length > 0) {
    const missing = AZURE_ENV.filter((k) => value(env, k) === '');
    if (missing.length > 0) return { mode: 'error', missing, config: {} };
    return {
      mode: 'azure',
      // A PFX is set as well: Azure wins (electron-builder would pick it anyway), the PFX is ignored.
      pfxIgnored: Boolean(value(env, 'WIN_CSC_LINK') || value(env, 'CSC_LINK')),
      config: {
        forceCodeSigning: true,
        win: {
          signtoolOptions: null,
          azureSignOptions: {
            publisherName: value(env, 'AZURE_SIGNING_PUBLISHER_NAME'),
            endpoint: value(env, 'AZURE_SIGNING_ENDPOINT'),
            codeSigningAccountName: value(env, 'AZURE_SIGNING_ACCOUNT'),
            certificateProfileName: value(env, 'AZURE_SIGNING_CERT_PROFILE'),
          },
        },
      },
    };
  }
  const link = value(env, 'WIN_CSC_LINK') || value(env, 'CSC_LINK');
  if (link) return { mode: 'pfx', config: { forceCodeSigning: true } };
  const password = value(env, 'WIN_CSC_KEY_PASSWORD') || value(env, 'CSC_KEY_PASSWORD');
  if (password) return { mode: 'error', missing: ['WIN_CSC_LINK'], config: {} };
  return { mode: 'none', config: {} };
}

/**
 * agent-version.json is written by the agent build for the UNSIGNED VadeAgent.exe. Signing changes the bytes, and
 * the OTA update hands this sha256 to every agent, so after signing it must describe the file that really ships.
 */
export function refreshAgentMeta(agentDir) {
  const exe = path.join(agentDir, 'VadeAgent.exe');
  const metaFile = path.join(agentDir, 'agent-version.json');
  if (!fs.existsSync(exe) || !fs.existsSync(metaFile)) return { changed: false };
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const bytes = fs.readFileSync(exe);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const size = bytes.length;
  if (meta.sha256 === sha256 && meta.size === size) return { changed: false, sha256, size };
  fs.writeFileSync(metaFile, JSON.stringify({ ...meta, sha256, size }, null, 2));
  return { changed: true, sha256, size };
}

function check() {
  const env = dropEmptySigningEnv({ ...process.env });
  const s = resolveSigning(env);
  const out = process.env.GITHUB_OUTPUT;
  if (out) fs.appendFileSync(out, `mode=${s.mode}\n`);
  if (s.mode === 'error') {
    console.log(`::error::Code signing is only partly configured, missing: ${s.missing.join(', ')}. See README «Підпис коду».`);
    process.exitCode = 1;
  } else if (s.mode === 'none') {
    console.log('::warning::Code signing is not configured (no WIN_CSC_LINK / AZURE_SIGNING_* secrets): this release is UNSIGNED. See README «Підпис коду».');
  } else {
    if (s.pfxIgnored) console.log('::warning::Both Azure Trusted Signing and WIN_CSC_LINK are set: signing with Azure, the PFX is ignored.');
    console.log(`Code signing: ${s.mode === 'azure' ? 'Azure Trusted Signing' : 'PFX certificate (signtool)'}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href && process.argv.includes('--check')) check();
