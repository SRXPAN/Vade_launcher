import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultTvConfig,
  detectMediaSignature,
  MEDIA_MAX_VIDEO_BYTES,
  isSafeMediaImageUrl,
  isSafeMediaUrl,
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
    return this.getHydratedConfig();
  }

  /**
   * Sanitizes and saves a TV display config, extracting data-URI images into `tv-assets/`,
   * preserving `/media/...` URLs, pruning unreferenced local asset files, and updating `updatedAt`.
   */
  save(rawCfg: unknown): TvDisplayConfig {
    const sanitized = sanitizeTvConfig(preprocessTvRefsForSanitize(rawCfg), defaultTvConfig());
    sanitized.updatedAt = Date.now();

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
        const filename = localMatch[1].toLowerCase();
        if (this.resolveAsset(filename)) {
          referenced.add(filename);
          return `@asset:${filename}`;
        }
        return '';
      }

      return '';
    });

    this.storedConfig = stored;
    writeAtomicWithBak(this.configFile, JSON.stringify(stored, null, 2));
    this.pruneOrphanedAssets(referenced);
    return this.getHydratedConfig();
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
    return { ref: `/tv-assets/${filename}`, contentType: sig.contentType, size: bytes.length };
  }

  /** Returns the config with image `@asset:<file>` hydrated as data URIs and video assets kept as `/tv-assets/<file>`. */
  getHydratedConfig(): TvDisplayConfig {
    return this.mapConfigImages(this.storedConfig, (ref) => {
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

  private mapConfigImages(cfg: TvDisplayConfig, transform: (val: string, kind: 'slide' | 'card') => string): TvDisplayConfig {
    const slides: TvSlide[] = cfg.slides.map((s) => ({
      ...s,
      imageDataUrl: s.imageDataUrl ? transform(s.imageDataUrl.trim(), 'slide') : '',
    }));

    const qrCards: TvQrCard[] = cfg.qrCards.map((c) => {
      const next: TvQrCard = {
        id: c.id,
        enabled: c.enabled,
        label: c.label,
        ...(c.sublabel ? { sublabel: c.sublabel } : {}),
        qrSource: c.qrSource,
        ...(c.qrText ? { qrText: c.qrText } : {}),
        bgType: c.bgType,
        bgColor: c.bgColor,
        ...(c.scope ? { scope: c.scope } : {}),
      };
      if (c.qrImageDataUrl) {
        const mapped = transform(c.qrImageDataUrl.trim(), 'card');
        if (mapped) next.qrImageDataUrl = mapped;
      }
      if (c.bgImageDataUrl) {
        const mapped = transform(c.bgImageDataUrl.trim(), 'card');
        if (mapped) next.bgImageDataUrl = mapped;
      }
      return next;
    });

    return {
      schemaVersion: TV_SCHEMA_VERSION,
      updatedAt: cfg.updatedAt,
      lang: cfg.lang,
      defaultSlideDurationSec: cfg.defaultSlideDurationSec,
      localServerEnabled: cfg.localServerEnabled,
      localServerPort: cfg.localServerPort,
      autoPublish: cfg.autoPublish ?? true,
      ...(cfg.seasonalTheme ? { seasonalTheme: cfg.seasonalTheme } : {}),
      // Clock / free / busy switches: dropping them here made every TV fall back to the old per-scene counters.
      ...(cfg.hud ? { hud: { ...cfg.hud } } : {}),
      ...(cfg.ticker ? { ticker: structuredClone(cfg.ticker) } : {}),
      ...(cfg.announcement ? { announcement: structuredClone(cfg.announcement) } : {}),
      ...(cfg.announcementTemplates ? { announcementTemplates: [...cfg.announcementTemplates] } : {}),
      ...(cfg.activeTournament ? { activeTournament: structuredClone(cfg.activeTournament) } : {}),
      slides,
      qrCards,
      scenes: Array.isArray(cfg.scenes)
        ? cfg.scenes.map((sc) => ({ ...sc, ...(sc.options ? { options: { ...sc.options } } : {}) }))
        : [],
      screens: Array.isArray(cfg.screens) ? structuredClone(cfg.screens) : [],
    };
  }

  private pruneOrphanedAssets(referenced: Set<string>): void {
    if (!fs.existsSync(this.assetsDir)) return;
    try {
      for (const entry of fs.readdirSync(this.assetsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (referenced.has(entry.name.toLowerCase())) continue;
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
