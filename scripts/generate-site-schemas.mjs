import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const HEADER =
  '// AUTO-GENERATED from SRXPAN/Vade_launcher (packages/protocol). DO NOT EDIT MANUALLY.\n' +
  '// Regenerate via: npm run schemas:generate -- <path-to-site-repo>\n\n';

const FORBIDDEN_PATTERNS = ['eval(', 'new Function(', 'style='];

async function bundleEntry(entryRelativePath) {
  const entryPath = path.join(REPO_ROOT, entryRelativePath);
  const result = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: ['es2022'],
    minify: false,
    treeShaking: true,
    write: false,
  });

  if (!result.outputFiles || result.outputFiles.length !== 1) {
    throw new Error(`Expected single output file for ${entryRelativePath}, got ${result.outputFiles?.length ?? 0}`);
  }

  const body = result.outputFiles[0].text.replace(/\r\n/g, '\n');
  const full = `${HEADER}${body.endsWith('\n') ? body : `${body}\n`}`.replace(/\r\n/g, '\n');

  for (const pattern of FORBIDDEN_PATTERNS) {
    if (full.includes(pattern)) {
      throw new Error(`Generated bundle for ${entryRelativePath} contains forbidden pattern: ${pattern}`);
    }
  }

  return full;
}

/** Bundles site-safe TV, Map, and Site Content schema JS modules from `@vade/protocol`. */
export async function buildSiteSchemaOutputs() {
  const [tvSchema, mapSchema, siteContentSchema] = await Promise.all([
    bundleEntry('packages/protocol/src/site-tv-schema.entry.ts'),
    bundleEntry('packages/protocol/src/site-map-schema.entry.ts'),
    bundleEntry('packages/protocol/src/site-content-schema.entry.ts'),
  ]);
  return {
    'tv-schema.js': tvSchema,
    'map-schema.js': mapSchema,
    'site-content-schema.js': siteContentSchema,
  };
}

async function runCli() {
  const targetRepo = process.argv[2]?.trim();
  if (!targetRepo) {
    console.error('Error: missing <path-to-site-repo> argument.\nUsage: npm run schemas:generate -- <path-to-site-repo>');
    process.exit(1);
  }

  const outDir = path.resolve(targetRepo, 'functions', '_lib');
  const outputs = await buildSiteSchemaOutputs();
  fs.mkdirSync(outDir, { recursive: true });

  for (const [fileName, contents] of Object.entries(outputs)) {
    const outPath = path.join(outDir, fileName);
    fs.writeFileSync(outPath, contents, 'utf8');
    console.log(`Generated ${outPath}`);
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? path.resolve(process.argv[1]).toLowerCase() === __filename.toLowerCase()
    : path.resolve(process.argv[1]) === __filename);

if (isMainModule) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
