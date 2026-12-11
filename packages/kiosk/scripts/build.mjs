import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const kioskRoot = path.resolve(__dirname, '..');
export const kioskSrcDir = path.join(kioskRoot, 'src');
export const kioskDistDir = path.join(kioskRoot, 'dist');

const STATIC_ASSETS = ['tv.html', 'tv.css', 'logo.svg'];

function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

/**
 * Writes a file atomically (temp file + rename) so readers running in parallel — the LAN TV server tests,
 * the site sync test — never see a missing or half-written kiosk file while another test rebuilds it.
 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function writeAtomic(filePath, contents) {
  // Unchanged output is not rewritten: parallel rebuilds then never touch a file another process is reading.
  try {
    if (fs.readFileSync(filePath, 'utf8') === contents) return;
  } catch {
    // missing file: write it
  }
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, contents, 'utf8');
  // Windows refuses to replace a file that is open in another process (EPERM / EBUSY): retry briefly.
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : undefined;
      if (attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(25 * (attempt + 1));
    }
  }
}

/** Bundles `src/tv.ts` to `dist/tv.js` and copies static kiosk assets with deterministic LF line endings. */
export async function buildKiosk() {
  fs.mkdirSync(kioskDistDir, { recursive: true });

  const result = await build({
    absWorkingDir: kioskRoot,
    entryPoints: ['src/tv.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    minify: false,
    outfile: 'dist/tv.js',
    logLevel: 'warning',
    write: false,
  });
  const jsOut = result.outputFiles?.find((o) => path.basename(o.path) === 'tv.js');
  if (!jsOut) throw new Error('esbuild produced no tv.js');

  // Build id: hash of the bundle (deterministic: same sources, same id), written over the placeholder in config.ts.
  const PLACEHOLDER = '__VADE_KIOSK_BUILD__';
  const bundled = normalizeLf(jsOut.text);
  if (!bundled.includes(PLACEHOLDER)) throw new Error('kiosk build id placeholder missing from tv.js');
  const buildId = crypto.createHash('sha256').update(bundled).digest('hex').slice(0, 12);
  const outputs = new Map([['tv.js', bundled.split(PLACEHOLDER).join(buildId)]]);
  for (const name of STATIC_ASSETS) {
    outputs.set(name, normalizeLf(fs.readFileSync(path.join(kioskSrcDir, name), 'utf8')));
  }
  for (const [name, text] of outputs) writeAtomic(path.join(kioskDistDir, name), text);
  // Drop files that are no longer part of the build (the directory itself is never removed while in use)
  for (const name of fs.readdirSync(kioskDistDir)) {
    if (!outputs.has(name) && !name.endsWith('.tmp')) fs.rmSync(path.join(kioskDistDir, name), { force: true, recursive: true });
  }

  return kioskDistDir;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? path.resolve(process.argv[1]).toLowerCase() === __filename.toLowerCase()
    : path.resolve(process.argv[1]) === __filename);

if (isMainModule) {
  buildKiosk()
    .then((dir) => {
      console.log(`✔ ${dir}`);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
