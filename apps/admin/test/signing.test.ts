import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

type Env = Record<string, string | undefined>;
type Signing = {
  mode: 'none' | 'pfx' | 'azure' | 'error';
  missing?: string[];
  message?: string;
  pfxIgnored?: boolean;
  config: { forceCodeSigning?: boolean; win?: { signtoolOptions?: unknown; azureSignOptions?: Record<string, string> } };
};
type SigningModule = {
  PFX_ENV: string[];
  AZURE_ENV: string[];
  dropEmptySigningEnv: (env: Env) => Env;
  resolveSigning: (env: Env) => Signing;
  isSigningRequired: (env: Env) => boolean;
  distConfig: (adminRoot: string, env: Env) => { signing: Signing; config: Record<string, unknown> };
  refreshAgentMeta: (dir: string) => { changed: boolean; sha256?: string; size?: number };
};

const here = path.dirname(fileURLToPath(import.meta.url));
const adminRoot = path.resolve(here, '..');
const repoRoot = path.resolve(adminRoot, '../..');
const load = async () => (await import(pathToFileURL(path.join(adminRoot, 'scripts/signing.mjs')).href)) as SigningModule;

const PFX_FULL: Env = { WIN_CSC_LINK: 'TEST-base64-pfx', WIN_CSC_KEY_PASSWORD: 'TEST-password' };
const AZURE_FULL: Env = {
  AZURE_TENANT_ID: 'TEST-tenant',
  AZURE_CLIENT_ID: 'TEST-client',
  AZURE_CLIENT_SECRET: 'TEST-secret-token',
  AZURE_SIGNING_ENDPOINT: 'https://example.test',
  AZURE_SIGNING_ACCOUNT: 'TEST-account',
  AZURE_SIGNING_CERT_PROFILE: 'TEST-profile',
  AZURE_SIGNING_PUBLISHER_NAME: 'Example Test',
};

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-signing-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('code signing configuration (OFF unless configured)', () => {
  it('builds unsigned when nothing is set, also when CI passes missing secrets as empty strings', async () => {
    const { resolveSigning, dropEmptySigningEnv, PFX_ENV, AZURE_ENV } = await load();
    expect(resolveSigning({})).toEqual({ mode: 'none', config: {} });
    const empty: Env = Object.fromEntries([...PFX_ENV, ...AZURE_ENV].map((k) => [k, ' ']));
    empty.PATH = 'kept';
    dropEmptySigningEnv(empty);
    expect(empty).toEqual({ PATH: 'kept' });
    expect(resolveSigning(empty).mode).toBe('none');
  });

  it('REQUIRE_CODE_SIGNING=true turns "not configured" into an error (protects auto-update after the first signed release)', async () => {
    const { resolveSigning, isSigningRequired } = await load();
    for (const v of ['true', 'TRUE', '1', 'yes']) expect(isSigningRequired({ REQUIRE_CODE_SIGNING: v })).toBe(true);
    for (const v of ['', 'false', '0', undefined]) expect(isSigningRequired({ REQUIRE_CODE_SIGNING: v })).toBe(false);
    const s = resolveSigning({ REQUIRE_CODE_SIGNING: 'true' });
    expect(s.mode).toBe('error');
    expect(s.message).toMatch(/REQUIRE_CODE_SIGNING/);
    expect(resolveSigning({ REQUIRE_CODE_SIGNING: 'false' }).mode).toBe('none');
    // configured signing is fine either way
    expect(resolveSigning({ ...PFX_FULL, REQUIRE_CODE_SIGNING: 'true' }).mode).toBe('pfx');
    expect(resolveSigning({ ...AZURE_FULL, REQUIRE_CODE_SIGNING: 'true' }).mode).toBe('azure');
  });

  it('PFX: electron-builder reads WIN_CSC_LINK itself; a signing failure must fail the build', async () => {
    const { resolveSigning } = await load();
    const s = resolveSigning(PFX_FULL);
    expect(s).toEqual({ mode: 'pfx', config: { forceCodeSigning: true } });
    expect(JSON.stringify(s)).not.toContain('TEST-');
    expect(resolveSigning({ CSC_LINK: 'TEST-base64-pfx', CSC_KEY_PASSWORD: 'TEST-password' }).mode).toBe('pfx');
  });

  it('a .pfx without its password (or a password without the .pfx) is an error, not a password-less certificate', async () => {
    const { resolveSigning } = await load();
    const noPassword = resolveSigning({ WIN_CSC_LINK: 'TEST-base64-pfx' });
    expect(noPassword).toMatchObject({ mode: 'error', missing: ['WIN_CSC_KEY_PASSWORD'] });
    expect(noPassword.message).toMatch(/without its password/);
    expect(JSON.stringify(noPassword)).not.toContain('TEST-');
    expect(resolveSigning({ WIN_CSC_KEY_PASSWORD: 'TEST-password' })).toMatchObject({ mode: 'error', missing: ['WIN_CSC_LINK'] });
  });

  it('Azure Trusted Signing: all variables -> azureSignOptions, signtool options dropped', async () => {
    const { resolveSigning } = await load();
    const s = resolveSigning(AZURE_FULL);
    expect(s.mode).toBe('azure');
    expect(s.pfxIgnored).toBe(false);
    expect(s.config.forceCodeSigning).toBe(true);
    expect(s.config.win?.signtoolOptions).toBeNull();
    expect(s.config.win?.azureSignOptions).toEqual({
      publisherName: 'Example Test',
      endpoint: 'https://example.test',
      codeSigningAccountName: 'TEST-account',
      certificateProfileName: 'TEST-profile',
    });
    // Entra ID credentials stay in the environment for the TrustedSigning module, never in the config.
    expect(JSON.stringify(s)).not.toContain('TEST-secret-token');
    expect(resolveSigning({ ...AZURE_FULL, WIN_CSC_LINK: 'TEST-pfx' }).pfxIgnored).toBe(true);
  });

  it('half-configured Azure stops the build and names only the missing variables', async () => {
    const { resolveSigning } = await load();
    const partial = { ...AZURE_FULL, AZURE_SIGNING_CERT_PROFILE: '', AZURE_CLIENT_SECRET: undefined };
    const s = resolveSigning(partial);
    expect(s.mode).toBe('error');
    expect(s.missing).toEqual(['AZURE_CLIENT_SECRET', 'AZURE_SIGNING_CERT_PROFILE']);
    expect(s.message).toMatch(/partly configured/);
    expect(JSON.stringify(s)).not.toContain('TEST-');
  });

  // NOTE: this test resolves the config through electron-builder's Packager from `app-builder-lib`, an internal
  // package of electron-builder (the same one dist.mjs already patches). An electron-builder upgrade that moves it
  // breaks this test, not the build: then update the import here.
  it('the config dist.mjs builds with (distConfig) loads electron-builder.yml once and passes electron-builder validation', async () => {
    const { distConfig } = await load();
    const req = createRequire(path.join(adminRoot, 'package.json'));
    const ebRequire = createRequire(req.resolve('electron-builder'));
    const { Packager } = ebRequire('app-builder-lib');
    for (const env of [{}, PFX_FULL, AZURE_FULL]) {
      const { signing, config } = distConfig(adminRoot, env);
      expect(config.extends).toBe(path.join(adminRoot, 'electron-builder.yml'));
      expect(typeof config.afterSign).toBe('function');
      // exactly what `build({ projectDir: adminRoot, config })` in dist.mjs does before packing
      const packager = new Packager({ projectDir: adminRoot, config });
      await packager.validateConfig();
      const cfg = packager.config;
      expect(cfg.extends).toBeUndefined();
      expect(cfg.extraResources).toEqual([{ from: '../agent/dist/package', to: 'agent' }]);
      expect(cfg.win.target).toEqual([{ target: 'nsis', arch: ['x64'] }]);
      expect(cfg.afterSign).toBe(config.afterSign);
      expect(Boolean(cfg.win.azureSignOptions)).toBe(signing.mode === 'azure');
      expect(cfg.win.signtoolOptions === null).toBe(signing.mode === 'azure');
      // Signing is never forced unless it is configured: forks and local `npm run dist` stay unsigned and green.
      expect(cfg.forceCodeSigning === true).toBe(signing.mode !== 'none');
    }
  });

  it('electron-builder.yml and release.yml carry no certificate data, and the workflow knows exactly our variables', async () => {
    const { PFX_ENV, AZURE_ENV } = await load();
    const yml = fs.readFileSync(path.join(adminRoot, 'electron-builder.yml'), 'utf8');
    expect(yml).not.toMatch(/cscLink|cscKeyPassword|certificateFile|certificatePassword|certificateSha1|endpoint:/i);
    const wf = fs.readFileSync(path.join(repoRoot, '.github/workflows/release.yml'), 'utf8');
    const secrets = new Set([...wf.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]));
    expect([...secrets].sort()).toEqual([...new Set([...AZURE_ENV, 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'])].sort());
    expect(PFX_ENV).toEqual(expect.arrayContaining(['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']));
    // the switch is a repository variable, not a secret
    expect(wf).toMatch(/REQUIRE_CODE_SIGNING: \$\{\{ vars\.REQUIRE_CODE_SIGNING \}\}/);
    // never echoed
    expect(wf).not.toMatch(/(echo|Write-(Output|Host))[^\n]*\$\{\{\s*secrets\./i);
    expect(wf).not.toMatch(/\$env:(WIN_CSC|AZURE_CLIENT_SECRET)/);
  });
});

describe('agent-version.json after signing', () => {
  it('rewrites sha256 and size for the signed VadeAgent.exe and keeps the version', async () => {
    const { refreshAgentMeta } = await load();
    const signed = Buffer.from('MZ signed agent bytes + signature block');
    fs.writeFileSync(path.join(tmp, 'VadeAgent.exe'), signed);
    fs.writeFileSync(path.join(tmp, 'agent-version.json'), JSON.stringify({ version: '0.7.0', sha256: 'a'.repeat(64), size: 3 }));
    const sha = createHash('sha256').update(signed).digest('hex');

    expect(refreshAgentMeta(tmp)).toEqual({ changed: true, sha256: sha, size: signed.length });
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'agent-version.json'), 'utf8'))).toEqual({ version: '0.7.0', sha256: sha, size: signed.length });
    expect(refreshAgentMeta(tmp).changed).toBe(false);
  });

  it('the afterSign hook from distConfig refreshes resources/agent of the packed app', async () => {
    const { distConfig } = await load();
    const agentDir = path.join(tmp, 'resources', 'agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(path.join(agentDir, 'VadeAgent.exe'), Buffer.from('MZ signed'));
    fs.writeFileSync(path.join(agentDir, 'agent-version.json'), JSON.stringify({ version: '0.7.0', sha256: 'b'.repeat(64), size: 1 }));
    const afterSign = distConfig(adminRoot, {}).config.afterSign as (ctx: { electronPlatformName: string; appOutDir: string }) => Promise<void>;
    await afterSign({ electronPlatformName: 'darwin', appOutDir: tmp });
    expect(JSON.parse(fs.readFileSync(path.join(agentDir, 'agent-version.json'), 'utf8')).size).toBe(1);
    await afterSign({ electronPlatformName: 'win32', appOutDir: tmp });
    expect(JSON.parse(fs.readFileSync(path.join(agentDir, 'agent-version.json'), 'utf8')).size).toBe(9);
  });

  it('does nothing without the agent package', async () => {
    const { refreshAgentMeta } = await load();
    expect(refreshAgentMeta(path.join(tmp, 'absent'))).toEqual({ changed: false });
  });
});
