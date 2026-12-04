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

/** Bundles `src/tv.ts` to `dist/tv.js` and copies static kiosk assets with deterministic LF line endings. */
export async function buildKiosk() {
  fs.rmSync(kioskDistDir, { recursive: true, force: true });
  fs.mkdirSync(kioskDistDir, { recursive: true });

  const outJs = path.join(kioskDistDir, 'tv.js');
  await build({
    absWorkingDir: kioskRoot,
    entryPoints: ['src/tv.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    minify: false,
    outfile: 'dist/tv.js',
    logLevel: 'warning',
  });

  const jsText = normalizeLf(fs.readFileSync(outJs, 'utf8'));
  fs.writeFileSync(outJs, jsText, 'utf8');

  for (const name of STATIC_ASSETS) {
    const raw = fs.readFileSync(path.join(kioskSrcDir, name), 'utf8');
    fs.writeFileSync(path.join(kioskDistDir, name), normalizeLf(raw), 'utf8');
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
