import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildKiosk, kioskDistDir } from '../packages/kiosk/scripts/build.mjs';

const __filename = fileURLToPath(import.meta.url);

export const KIOSK_EXPORT_FILES = ['tv.html', 'tv.js', 'tv.css'];

/**
 * Builds `@vade/kiosk` and copies deterministic LF-normalized `tv.html`, `tv.js`, and `tv.css`
 * into `<targetDir>`.
 */
export async function exportKiosk(targetDir) {
  if (!targetDir || !String(targetDir).trim()) {
    throw new Error('Missing <path-to-site-vade-dir> argument.');
  }
  await buildKiosk();
  const resolvedTarget = path.resolve(targetDir);
  fs.mkdirSync(resolvedTarget, { recursive: true });

  const written = [];
  for (const fileName of KIOSK_EXPORT_FILES) {
    const srcPath = path.join(kioskDistDir, fileName);
    const dstPath = path.join(resolvedTarget, fileName);
    const contents = fs.readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(dstPath, contents, 'utf8');
    written.push(dstPath);
  }
  return written;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? path.resolve(process.argv[1]).toLowerCase() === __filename.toLowerCase()
    : path.resolve(process.argv[1]) === __filename);

if (isMainModule) {
  const targetDir = process.argv.slice(2).filter((arg) => arg !== '--')[0]?.trim();
  if (!targetDir) {
    console.error('Error: missing <path-to-site-vade-dir> argument.\nUsage: npm run kiosk:export -- <path-to-site-repo>/vade');
    process.exit(1);
  }

  exportKiosk(targetDir)
    .then((files) => {
      for (const file of files) {
        console.log(`Exported ${file}`);
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
