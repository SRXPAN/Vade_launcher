import fs from 'node:fs';
import path from 'node:path';
import {
  defaultSiteContent,
  MAX_SITE_CONTENT_BYTES,
  sanitizeSiteContent,
  type SiteContent,
} from '@vade/protocol';
import { L } from '../shared/l10n';

function writeAtomicWithBak(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

function readJsonSafe(file: string): unknown | null {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/**
 * Persists the club website content model (`SiteContent` v1) in `<dataDir>/site_content.json`
 * with atomic `.bak` writes and schema sanitization on load/save.
 */
export class SiteContentStore {
  readonly contentFile: string;
  /** Sync metadata (not part of backups): when the content was first pulled from the site. */
  readonly metaFile: string;
  private content: SiteContent;

  constructor(readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.contentFile = path.join(dataDir, 'site_content.json');
    this.metaFile = path.join(dataDir, 'site_content.meta.json');
    this.content = defaultSiteContent();
    this.reloadFromDisk();
  }

  /** True when `site_content.json` exists (the owner has pulled or saved content at least once). */
  hasLocalFile(): boolean {
    return fs.existsSync(this.contentFile);
  }

  /** ISO time of the first successful pull from the site, or null when the content was never pulled. */
  getBaselinePulledAt(): string | null {
    const meta = readJsonSafe(this.metaFile);
    const v = meta && typeof meta === 'object' ? (meta as Record<string, unknown>).baselinePulledAt : null;
    return typeof v === 'string' && v && !Number.isNaN(Date.parse(v)) ? v : null;
  }

  /** Persists the time of a successful pull (the first one stays; later pulls keep it). */
  setBaselinePulledAt(iso: string): void {
    if (this.getBaselinePulledAt()) return;
    writeAtomicWithBak(this.metaFile, JSON.stringify({ baselinePulledAt: iso }, null, 2));
  }

  /** Reloads `site_content.json` (falling back to `.bak` or defaults) without modifying disk. */
  reloadFromDisk(): SiteContent {
    const primary = sanitizeSiteContent(readJsonSafe(this.contentFile));
    const recovered = primary ?? sanitizeSiteContent(readJsonSafe(`${this.contentFile}.bak`));
    this.content = recovered ?? defaultSiteContent();
    return structuredClone(this.content);
  }

  /** Returns a deep clone of the current in-memory site content. */
  get(): SiteContent {
    return structuredClone(this.content);
  }

  /** Validates, sanitizes, size-checks (<= 64 KB), and atomically writes `site_content.json`. */
  save(raw: unknown): SiteContent {
    const clean = sanitizeSiteContent(raw);
    if (!clean) {
      throw new Error(L`Некоректний формат контенту сайту`);
    }
    const compactBytes = Buffer.byteLength(JSON.stringify(clean), 'utf8');
    if (compactBytes > MAX_SITE_CONTENT_BYTES) {
      throw new Error(
        L`Розмір контенту сайту (${Math.ceil(compactBytes / 1024)} КБ) перевищує ліміт ${Math.round(MAX_SITE_CONTENT_BYTES / 1024)} КБ`,
      );
    }
    this.content = clean;
    writeAtomicWithBak(this.contentFile, JSON.stringify(clean, null, 2));
    return structuredClone(this.content);
  }
}
