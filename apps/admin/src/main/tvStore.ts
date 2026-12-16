import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultTvConfig,
  detectMediaSignature,
  MEDIA_MAX_VIDEO_BYTES,
  isSafeMediaImageUrl,
  isSafeMediaUrl,
  merge3,
  pruneExpiredOverrides,
  sanitizeTvConfig,
  TV_SCHEMA_VERSION,
  type TvDisplayConfig,
  type TvQrCard,
  type TvSlide,
} from '@vade/protocol';

const ASSET_FILENAME_RE = /^[a-f0-9]{16}\.(webp|jpg|jpeg|png|svg|mp4|webm)$/i;
const ASSET_REF_RE = /^@asset:([a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg|mp4|webm))$/i;
const LOCAL_ASSET_URL_RE = /^\/tv-assets\/([a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg|mp4|webm))$/i;
const VIDEO_ASSET_RE = /\.(?:mp4|webm)$/i;
const DATA_IMAGE_RE = /^data:image\/(webp|jpeg|jpg|png|svg\+xml);base64,([A-Za-z0-9+/=]+)$/i;

const EXT_BY_SUBTYPE: Record<string, string> = {
  webp: 'webp',
  jpeg: 'jpg',
  jpg: 'jpg',
  png: 'png',
  'svg+xml': 'svg',
};

const MIME_BY_EXT: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/** A picked video nobody saved is kept this long, then pruned like any other unused file. */
const PENDING_IMPORT_TTL_MS = 24 * 3600_000;

function writeAtomicWithBak(file: string, content: Buffer | string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content);
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

function writeAssetAtomic(filePath: string, bytes: Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) return;
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, filePath);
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

/** Converts `@asset:<file>` references into `/tv-assets/<file>` so `sanitizeTvConfig` accepts them. */
export function preprocessTvRefsForSanitize(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const src = raw as Record<string, unknown>;
  const mapRef = (v: unknown): unknown => {
    if (typeof v !== 'string') return v;
    const m = ASSET_REF_RE.exec(v.trim());
    return m ? `/tv-assets/${m[1].toLowerCase()}` : v;
  };
  return {
    ...src,
    slides: Array.isArray(src.slides)
      ? src.slides.map((item) =>
          item && typeof item === 'object' && !Array.isArray(item)
            ? { ...(item as Record<string, unknown>), imageDataUrl: mapRef((item as Record<string, unknown>).imageDataUrl) }
            : item,
        )
      : src.slides,
    qrCards: Array.isArray(src.qrCards)
      ? src.qrCards.map((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
          const card = item as Record<string, unknown>;
          return {
            ...card,
            qrImageDataUrl: mapRef(card.qrImageDataUrl),
            bgImageDataUrl: mapRef(card.bgImageDataUrl),
          };
        })
      : src.qrCards,
  };
}

/**
 * Persists TV kiosk display configuration in `<dataDir>/tv-config.json` and extracts
 * embedded base64 images into content-addressed files under `<dataDir>/tv-assets/`.
 */
export type TvAssetImportErrorCode = 'unsupported_format' | 'too_large';

/** Video import failure with a stable code (translated in the renderer, never shown raw). */
export class TvAssetImportError extends Error {
  constructor(readonly code: TvAssetImportErrorCode) {
    super(code);
    this.name = 'TvAssetImportError';
  }
}

export class TvStore {
  readonly configFile: string;
  readonly assetsDir: string;
  private storedConfig: TvDisplayConfig;
  /** Videos picked in the editor but not saved yet (file name -> time): background saves must not delete them. */
  private readonly pendingImports = new Map<string, number>();
  /** Recent stored versions by `updatedAt`: the common ancestor when a draft made from an older one is saved. */
  private readonly versions = new Map<number, TvDisplayConfig>();

  constructor(readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.configFile = path.join(dataDir, 'tv-config.json');
    this.assetsDir = path.join(dataDir, 'tv-assets');
    this.storedConfig = defaultTvConfig();
    this.reloadFromDisk();
  }

  /** Reloads `tv-config.json` (falling back to `.bak` or defaults) without modifying disk. */
  reloadFromDisk(): TvDisplayConfig {
    const raw = readJsonSafe(this.configFile) ?? readJsonSafe(`${this.configFile}.bak`);
    if (!raw) {
      this.storedConfig = defaultTvConfig();
      return this.getHydratedConfig();
    }
    const sanitized = sanitizeTvConfig(preprocessTvRefsForSanitize(raw), defaultTvConfig());
    this.storedConfig = this.mapConfigImages(sanitized, (ref) => {
      if (isSafeMediaUrl(ref)) return ref.trim();
      const localMatch = LOCAL_ASSET_URL_RE.exec(ref);
      return localMatch ? `@asset:${localMatch[1].toLowerCase()}` : ref;
    });
    this.rememberVersion();
    return this.getHydratedConfig();
  }

  /**
   * Sanitizes and saves a TV display config, extracting data-URI images into `tv-assets/`,
   * preserving `/media/...` URLs, pruning unreferenced local asset files, and updating `updatedAt`.
   */
  save(rawCfg: unknown): TvDisplayConfig {
    const sanitized = sanitizeTvConfig(preprocessTvRefsForSanitize(this.restoreUnreadableRefs(rawCfg)), defaultTvConfig());
    // Strictly increasing: the editor and the website compare it to tell versions apart.
    sanitized.updatedAt = Math.max(Date.now(), (this.storedConfig.updatedAt ?? 0) + 1);
    pruneExpiredOverrides(sanitized.screens);

    const referenced = new Set<string>();
    const stored = this.mapConfigImages(sanitized, (ref, kind) => {
      if (kind === 'slide' ? isSafeMediaUrl(ref) : isSafeMediaImageUrl(ref)) {
        return ref.trim().toLowerCase();
      }

      const dataMatch = DATA_IMAGE_RE.exec(ref);
      if (dataMatch) {
        const subtype = dataMatch[1].toLowerCase();
        const ext = EXT_BY_SUBTYPE[subtype];
        const bytes = Buffer.from(dataMatch[2], 'base64');
        if (!ext || bytes.length === 0) return '';
        const hash16 = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
        const filename = `${hash16}.${ext}`;
        writeAssetAtomic(path.join(this.assetsDir, filename), bytes);
        referenced.add(filename);
        return `@asset:${filename}`;
      }

      const localMatch = LOCAL_ASSET_URL_RE.exec(ref);
      if (localMatch) {
        // Kept even when the file cannot be read right now (locked, antivirus): the reference must not be lost.
        const filename = localMatch[1].toLowerCase();
        referenced.add(filename);
        return `@asset:${filename}`;
      }

      return '';
    });

    this.storedConfig = stored;
    this.rememberVersion();
    for (const name of referenced) this.pendingImports.delete(name);
    writeAtomicWithBak(this.configFile, JSON.stringify(stored, null, 2));
    this.pruneOrphanedAssets(referenced);
    return this.getHydratedConfig();
  }

  /**
   * Applies a change made by the program itself (announcement, tournament, automation, "show now") to the stored
   * config. Images stay references, so an unreadable image file can never be saved as "no image".
   */
  update(mutate: (cfg: TvDisplayConfig) => void): TvDisplayConfig {
    const next = this.getRefConfig();
    mutate(next);
    return this.save(next);
  }

  /** A copy of the stored config with image references (`/tv-assets/<file>`) instead of image data. */
  getRefConfig(): TvDisplayConfig {
    return preprocessTvRefsForSanitize(structuredClone(this.storedConfig)) as TvDisplayConfig;
  }

  /**
   * Saves an editor's draft (its `updatedAt` is the version it was made from). When the stored config changed meanwhile
   * (an announcement, a tournament, an automation rule), the draft's changes are applied on top instead of undoing that.
   */
  saveDraft(draft: TvDisplayConfig): TvDisplayConfig {
    const base = draft.updatedAt === this.getUpdatedAt() ? undefined : this.versions.get(draft.updatedAt);
    if (!base) return this.save(draft);
    return this.save(merge3(this.hydrate(base), draft, this.getHydratedConfig()));
  }

  /** `updatedAt` of the stored config; cheap (no image hydration). */
  getUpdatedAt(): number {
    return this.storedConfig.updatedAt ?? 0;
  }

  /** Whether auto-publish to the website is enabled; cheap (no image hydration). */
  isAutoPublish(): boolean {
    return this.storedConfig.autoPublish !== false;
  }

  /**
   * Imports a local MP4/WebM video banner into `<dataDir>/tv-assets/` after a magic-byte and size check.
   * Throws `TvAssetImportError` with a code the renderer translates (`unsupported_format`, `too_large`).
   */
  importLocalVideoFile(filePath: string): { ref: string; contentType: string; size: number } {
    const size = fs.statSync(filePath).size;
    if (size > MEDIA_MAX_VIDEO_BYTES) throw new TvAssetImportError('too_large');
    const bytes = fs.readFileSync(filePath);
    const sig = detectMediaSignature(bytes);
    if (!sig || sig.kind !== 'video') throw new TvAssetImportError('unsupported_format');
    if (bytes.length > sig.maxBytes) throw new TvAssetImportError('too_large');
    const hash16 = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    const filename = `${hash16}.${sig.ext}`;
    writeAssetAtomic(path.join(this.assetsDir, filename), bytes);
    this.pendingImports.set(filename, Date.now());
    return { ref: `/tv-assets/${filename}`, contentType: sig.contentType, size: bytes.length };
  }

  /** Returns the config with image `@asset:<file>` hydrated as data URIs and video assets kept as `/tv-assets/<file>`. */
  getHydratedConfig(): TvDisplayConfig {
    return this.hydrate(this.storedConfig);
  }

  private hydrate(cfg: TvDisplayConfig): TvDisplayConfig {
    return this.mapConfigImages(cfg, (ref) => {
      if (isSafeMediaUrl(ref)) return ref;
      const m = ASSET_REF_RE.exec(ref);
      if (!m) return ref;
      const filename = m[1].toLowerCase();
      const resolved = this.resolveAsset(filename);
      if (!resolved) return '';
      if (VIDEO_ASSET_RE.test(filename)) {
        return `/tv-assets/${filename}`;
      }
      try {
        const b64 = fs.readFileSync(resolved.filePath).toString('base64');
        return `data:${resolved.contentType};base64,${b64}`;
      } catch {
        return '';
      }
    });
  }

  /** Returns the config with `@asset:<file>` references mapped to `/tv-assets/<file>` for the local HTTP server. */
  getLocalServedConfig(): TvDisplayConfig {
    return this.mapConfigImages(this.storedConfig, (ref) => {
      if (isSafeMediaUrl(ref)) return ref;
      const m = ASSET_REF_RE.exec(ref);
      if (!m) return ref;
      const filename = m[1].toLowerCase();
      return this.resolveAsset(filename) ? `/tv-assets/${filename}` : '';
    });
  }

  /** Resolves a validated content-addressed asset filename to its disk path and MIME type. */
  resolveAsset(filename: string): { filePath: string; contentType: string } | null {
    if (typeof filename !== 'string' || !ASSET_FILENAME_RE.test(filename)) return null;
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    const contentType = MIME_BY_EXT[ext];
    if (!contentType) return null;

    const assetsRoot = path.resolve(this.assetsDir);
    const filePath = path.resolve(assetsRoot, filename);
    if (path.dirname(filePath) !== assetsRoot) return null;

    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return null;
      return { filePath, contentType };
    } catch {
      return null;
    }
  }

  /** Resolves a local asset ref (`@asset:`, `/tv-assets/`, or `data:image/...;base64,...`) into raw bytes. */
  resolveLocalRefBytes(ref: string): { bytes: Buffer; contentType: string; filename: string } | null {
    const trimmed = typeof ref === 'string' ? ref.trim() : '';
    if (!trimmed) return null;

    const dataMatch = DATA_IMAGE_RE.exec(trimmed);
    if (dataMatch) {
      const subtype = dataMatch[1].toLowerCase();
      const ext = EXT_BY_SUBTYPE[subtype];
      const bytes = Buffer.from(dataMatch[2], 'base64');
      if (!ext || bytes.length === 0) return null;
      return {
        bytes,
        contentType: MIME_BY_EXT[ext] ?? `image/${subtype}`,
        filename: `upload.${ext}`,
      };
    }

    const assetMatch = ASSET_REF_RE.exec(trimmed) ?? LOCAL_ASSET_URL_RE.exec(trimmed);
    if (assetMatch) {
      const filename = assetMatch[1].toLowerCase();
      const resolved = this.resolveAsset(filename);
      if (!resolved) return null;
      try {
        return {
          bytes: fs.readFileSync(resolved.filePath),
          contentType: resolved.contentType,
          filename,
        };
      } catch {
        return null;
      }
    }

    return null;
  }

  private rememberVersion(): void {
    this.versions.set(this.getUpdatedAt(), this.storedConfig);
    while (this.versions.size > 60) this.versions.delete(this.versions.keys().next().value as number);
  }

  private mapConfigImages(cfg: TvDisplayConfig, transform: (val: string, kind: 'slide' | 'card') => string): TvDisplayConfig {
    const slides: TvSlide[] = cfg.slides.map((s) => ({
      ...s,
      imageDataUrl: s.imageDataUrl ? transform(s.imageDataUrl.trim(), 'slide') : '',
    }));

    const qrCards: TvQrCard[] = cfg.qrCards.map((c) => {
      const { qrImageDataUrl, bgImageDataUrl, ...next } = c;
      const qrImage = qrImageDataUrl ? transform(qrImageDataUrl.trim(), 'card') : '';
      const bgImage = bgImageDataUrl ? transform(bgImageDataUrl.trim(), 'card') : '';
      return { ...next, ...(qrImage ? { qrImageDataUrl: qrImage } : {}), ...(bgImage ? { bgImageDataUrl: bgImage } : {}) };
    });

    // Everything else is copied as a whole: listing the fields here silently dropped each new one on save.
    const { slides: _slides, qrCards: _qrCards, announcement, activeTournament, ...rest } = cfg;
    return {
      ...structuredClone(rest),
      schemaVersion: TV_SCHEMA_VERSION,
      autoPublish: cfg.autoPublish ?? true,
      ...(announcement ? { announcement: structuredClone(announcement) } : {}),
      ...(activeTournament ? { activeTournament: structuredClone(activeTournament) } : {}),
      slides,
      qrCards,
    };
  }

  /**
   * The editor sees an image whose file could not be read as "no image". Saving the same item with an empty image then
   * means "unchanged", so its stored reference is put back while the file is unreadable.
   */
  private restoreUnreadableRefs(rawCfg: unknown): unknown {
    if (!rawCfg || typeof rawCfg !== 'object' || Array.isArray(rawCfg)) return rawCfg;
    const src = rawCfg as Record<string, unknown>;
    const lostRef = (ref: string | undefined): string => {
      const m = ref ? ASSET_REF_RE.exec(ref) : null;
      return m && !this.resolveAsset(m[1].toLowerCase()) ? ref! : '';
    };
    const fix = <T extends { id: string }>(items: unknown, stored: T[], keys: Array<keyof T & string>): unknown => {
      if (!Array.isArray(items)) return items;
      return items.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const rec = item as Record<string, unknown>;
        const prev = stored.find((s) => s.id === rec.id);
        if (!prev) return item;
        const next = { ...rec };
        for (const key of keys) {
          if (!next[key]) {
            const ref = lostRef(prev[key] as string | undefined);
            if (ref) next[key] = ref;
          }
        }
        return next;
      });
    };
    return {
      ...src,
      slides: fix(src.slides, this.storedConfig.slides, ['imageDataUrl']),
      qrCards: fix(src.qrCards, this.storedConfig.qrCards, ['qrImageDataUrl', 'bgImageDataUrl']),
    };
  }

  private pruneOrphanedAssets(referenced: Set<string>): void {
    if (!fs.existsSync(this.assetsDir)) return;
    for (const [name, at] of this.pendingImports) if (Date.now() - at > PENDING_IMPORT_TTL_MS) this.pendingImports.delete(name);
    try {
      for (const entry of fs.readdirSync(this.assetsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (referenced.has(entry.name.toLowerCase()) || this.pendingImports.has(entry.name.toLowerCase())) continue;
        try {
          fs.unlinkSync(path.join(this.assetsDir, entry.name));
        } catch {
          // Skip locked files; future saves can prune them.
        }
      }
    } catch {
      // Directory unreadable; ignore cleanup failure.
    }
  }
}
