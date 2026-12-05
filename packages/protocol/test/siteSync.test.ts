import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const kioskDistDir = path.join(repoRoot, 'packages', 'kiosk', 'dist');
const siteRepoDir = path.resolve(repoRoot, '..', 'VADE_Cyber_Club');

const FORBIDDEN_CHECKS: Array<{ name: string; re: RegExp }> = [
  { name: 'eval(', re: /\beval\s*\(/ },
  { name: 'new Function(', re: /\bnew\s+Function\s*\(/ },
  { name: 'document.write(', re: /\bdocument\.write\s*\(/ },
  { name: 'inline style=', re: /(?<![a-zA-Z0-9_.-])style\s*=\s*["'`]/i },
  { name: "setAttribute('style', ...)", re: /\.setAttribute\s*\(\s*["']style["']/i },
  { name: 'cdnjs', re: /cdnjs/i },
];

const normalizeLf = (text: string): string => text.replace(/\r\n/g, '\n');

describe('site schema and kiosk bundle sync', () => {
  it('generates CSP-safe site schemas and kiosk assets free of forbidden patterns', async () => {
    const genScriptUrl = pathToFileURL(path.join(repoRoot, 'scripts', 'generate-site-schemas.mjs')).href;
    const { buildSiteSchemaOutputs } = (await import(genScriptUrl)) as {
      buildSiteSchemaOutputs: () => Promise<{
        'tv-schema.js': string;
        'map-schema.js': string;
        'site-content-schema.js': string;
      }>;
    };
    const schemaOutputs = await buildSiteSchemaOutputs();
    expect(Object.keys(schemaOutputs).sort()).toEqual(['map-schema.js', 'site-content-schema.js', 'tv-schema.js']);

    for (const [name, content] of Object.entries(schemaOutputs)) {
      expect(content.includes('\r\n'), name).toBe(false);
      for (const chk of FORBIDDEN_CHECKS) {
        expect(chk.re.test(content), `${name} must not contain ${chk.name}`).toBe(false);
      }
    }

    for (const fileName of ['tv.html', 'tv.js', 'tv.css']) {
      const fullPath = path.join(kioskDistDir, fileName);
      expect(fs.existsSync(fullPath), `${fullPath} must exist (run build:kiosk)`).toBe(true);
      const content = fs.readFileSync(fullPath, 'utf8');
      expect(content.includes('\r\n'), fileName).toBe(false);
      for (const chk of FORBIDDEN_CHECKS) {
        expect(chk.re.test(content), `kiosk/dist/${fileName} must not contain ${chk.name}`).toBe(false);
      }
    }

    const tvHtml = fs.readFileSync(path.join(kioskDistDir, 'tv.html'), 'utf8');
    expect(tvHtml).toContain('id="tvRoot"');
    expect(tvHtml).not.toMatch(/<script\b(?![^>]*\bsrc=)[^>]*>/i);
  });

  it('matches sibling VADE_Cyber_Club generated schemas and exported kiosk files byte-for-byte', async () => {
    if (!fs.existsSync(siteRepoDir)) return;

    const genScriptUrl = pathToFileURL(path.join(repoRoot, 'scripts', 'generate-site-schemas.mjs')).href;
    const { buildSiteSchemaOutputs } = (await import(genScriptUrl)) as {
      buildSiteSchemaOutputs: () => Promise<{
        'tv-schema.js': string;
        'map-schema.js': string;
        'site-content-schema.js': string;
      }>;
    };
    const schemaOutputs = await buildSiteSchemaOutputs();
    expect(Object.keys(schemaOutputs).sort()).toEqual(['map-schema.js', 'site-content-schema.js', 'tv-schema.js']);

    for (const [name, expected] of Object.entries(schemaOutputs)) {
      const sitePath = path.join(siteRepoDir, 'functions', '_lib', name);
      expect(fs.existsSync(sitePath), `Missing ${sitePath}`).toBe(true);
      const actual = normalizeLf(fs.readFileSync(sitePath, 'utf8'));
      expect(actual, `functions/_lib/${name} is out of sync — run npm run schemas:generate`).toBe(normalizeLf(expected));
    }

    for (const fileName of ['tv.html', 'tv.js', 'tv.css']) {
      const distPath = path.join(kioskDistDir, fileName);
      const sitePath = path.join(siteRepoDir, 'vade', fileName);
      expect(fs.existsSync(sitePath), `Missing ${sitePath}`).toBe(true);
      const expected = normalizeLf(fs.readFileSync(distPath, 'utf8'));
      const actual = normalizeLf(fs.readFileSync(sitePath, 'utf8'));
      expect(actual, `vade/${fileName} is out of sync — run npm run kiosk:export`).toBe(expected);
    }
  });
});
