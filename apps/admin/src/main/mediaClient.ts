import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  deriveMediaApiUrl,
  deriveMediaFileUrl,
  detectMediaSignature,
  extractMediaKey,
  isSecureTokenUrl,
  MEDIA_KEY_RE,
  MEDIA_MAX_VIDEO_BYTES,
  type MediaItem,
  type SiteSettings,
} from '@vade/protocol';
import type { MediaDeleteResult, MediaListResult, MediaUploadResult } from '../shared/api';

const DEFAULT_TIMEOUT_MS = 60_000;
const INSECURE_URL_ERROR = 'Токен передається лише через https:// (http — тільки для localhost)';

export interface MediaClientDeps {
  dataDir: string;
  getSiteSettings: () => SiteSettings;
  userAgent: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseMediaItem(raw: unknown): MediaItem | null {
  if (!isPlainObject(raw)) return null;
  const key = typeof raw.key === 'string' ? extractMediaKey(raw.key) : null;
  if (!key) return null;
  const contentType = typeof raw.contentType === 'string' ? raw.contentType : 'application/octet-stream';
  const kind = raw.kind === 'video' || contentType.startsWith('video/') ? 'video' : 'image';
  const size = typeof raw.size === 'number' && Number.isFinite(raw.size) ? Math.max(0, Math.floor(raw.size)) : 0;
  const uploadedAt = typeof raw.uploadedAt === 'string' ? raw.uploadedAt : new Date().toISOString();
  const etag = typeof raw.etag === 'string' ? raw.etag : undefined;
  return {
    key,
    url: `/media/${key}`,
    contentType,
    kind,
    size,
    uploadedAt,
    ...(etag ? { etag } : {}),
  };
}

/**
 * Manages uploads, local SHA-256 hash deduplication cache, listing, and deletion against
 * Cloudflare Pages R2 endpoints (`/api/media`, `/api/media/:key`, `/media/:key`).
 */
export class MediaClient {
  readonly cacheFile: string;
  readonly localBlobDir: string;
  private hashCache: Record<string, MediaItem> = {};
  private uploadInFlight = new Map<string, Promise<MediaUploadResult>>();

  constructor(private readonly d: MediaClientDeps) {
    fs.mkdirSync(d.dataDir, { recursive: true });
    this.cacheFile = path.join(d.dataDir, 'media_cache.json');
    this.localBlobDir = path.join(d.dataDir, 'media-cache');
    this.loadCache();
  }

  private loadCache(): void {
    try {
      if (!fs.existsSync(this.cacheFile)) {
        this.hashCache = {};
        return;
      }
      const parsed = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8').replace(/^\uFEFF/, '')) as unknown;
      if (!isPlainObject(parsed)) {
        this.hashCache = {};
        return;
      }
      const next: Record<string, MediaItem> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const item = parseMediaItem(v);
        if (item) next[k] = item;
      }
      this.hashCache = next;
    } catch {
      this.hashCache = {};
    }
  }

  private saveCache(): void {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      const tmp = `${this.cacheFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.hashCache, null, 2), 'utf8');
      fs.renameSync(tmp, this.cacheFile);
    } catch {
      // advisory cache
    }
  }

  private cacheKey(apiUrl: string, sha256: string): string {
    return `${apiUrl}::${sha256}`;
  }

  /** R2 key the hash cache holds for bytes with this SHA-256 on the current site, if any. */
  cachedKeyForSha256(sha256: string): string | null {
    const apiUrl = deriveMediaApiUrl(this.d.getSiteSettings().url);
    if (!apiUrl) return null;
    return this.hashCache[this.cacheKey(apiUrl, sha256.toLowerCase())]?.key ?? null;
  }

  private persistLocalBlob(key: string, bytes: Buffer): void {
    if (!MEDIA_KEY_RE.test(key)) return;
    try {
      fs.mkdirSync(this.localBlobDir, { recursive: true });
      const target = path.join(this.localBlobDir, key);
      if (fs.existsSync(target)) return;
      const tmp = `${target}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, target);
    } catch {
      // ignore local cache write errors
    }
  }

  /** Validates file signature & size, checks SHA-256 hash cache, and uploads to `/api/media` once. */
  async uploadBuffer(bytes: Buffer, filenameHint?: string): Promise<MediaUploadResult> {
    const started = Date.now();
    const sig = detectMediaSignature(bytes);
    if (!sig) {
      return {
        ok: false,
        error: `Непідтримуваний або пошкоджений файл${filenameHint ? `: ${filenameHint}` : ''}`,
        ms: Date.now() - started,
      };
    }
    if (bytes.byteLength > sig.maxBytes) {
      const limitMb = Math.round(sig.maxBytes / (1024 * 1024));
      return {
        ok: false,
        error: `Файл перевищує ліміт ${limitMb} МБ`,
        ms: Date.now() - started,
      };
    }

    const site = this.d.getSiteSettings();
    const apiUrl = deriveMediaApiUrl(site.url);
    if (!apiUrl) {
      return { ok: false, error: 'URL сайту не вказано або некоректний', ms: Date.now() - started };
    }

    if (!isSecureTokenUrl(apiUrl)) {
      return { ok: false, code: 'insecure_url', error: INSECURE_URL_ERROR, ms: Date.now() - started };
    }

    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const cKey = this.cacheKey(apiUrl, sha256);
    const cached = this.hashCache[cKey];
    if (cached) {
      this.persistLocalBlob(cached.key, bytes);
      return { ok: true, deduplicated: true, item: { ...cached }, ms: Date.now() - started };
    }

    const active = this.uploadInFlight.get(cKey);
    if (active) return active;

    const promise = this.performUpload(apiUrl, cKey, site.token, bytes, sig.contentType, started).finally(() => {
      this.uploadInFlight.delete(cKey);
    });
    this.uploadInFlight.set(cKey, promise);
    return promise;
  }

  private async performUpload(
    apiUrl: string,
    cKey: string,
    rawToken: string,
    bytes: Buffer,
    contentType: string,
    started: number,
  ): Promise<MediaUploadResult> {
    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'User-Agent': this.d.userAgent,
      };
      const token = rawToken.trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await (this.d.fetchImpl ?? fetch)(apiUrl, {
        method: 'POST',
        headers,
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const item = parsed ? parseMediaItem(parsed.item) : null;
      if (!res.ok || !parsed || parsed.ok !== true || !item) {
        const errText =
          (typeof parsed?.error === 'string' && parsed.error.trim()) ||
          `HTTP ${res.status} ${res.statusText}`.trim();
        return {
          ok: false,
          status: res.status,
          error: errText,
          ms: Date.now() - started,
        };
      }

      this.hashCache[cKey] = item;
      this.saveCache();
      this.persistLocalBlob(item.key, bytes);

      return {
        ok: true,
        deduplicated: parsed.deduplicated === true,
        item: { ...item },
        status: res.status,
        ms: Date.now() - started,
      };
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      return {
        ok: false,
        error: err.name === 'TimeoutError' ? 'сайт не відповів вчасно' : (err.cause?.code ?? err.message),
        ms: Date.now() - started,
      };
    }
  }

  /** Reads a local media file (enforcing 30 MB hard limit) and uploads it via `uploadBuffer`. */
  async uploadFile(filePath: string): Promise<MediaUploadResult> {
    const started = Date.now();
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) {
        return { ok: false, error: 'Не є файлом', ms: Date.now() - started };
      }
      if (stat.size > MEDIA_MAX_VIDEO_BYTES) {
        return { ok: false, error: 'Файл перевищує максимальний ліміт 30 МБ', ms: Date.now() - started };
      }
      const bytes = fs.readFileSync(filePath);
      return await this.uploadBuffer(bytes, path.basename(filePath));
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - started };
    }
  }

  /** Lists stored media items from `/api/media`. */
  async list(): Promise<MediaListResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const apiUrl = deriveMediaApiUrl(site.url);
    if (!apiUrl) {
      return { ok: false, items: [], error: 'URL сайту не вказано або некоректний', ms: Date.now() - started };
    }
    if (!isSecureTokenUrl(apiUrl)) {
      return { ok: false, items: [], code: 'insecure_url', error: INSECURE_URL_ERROR, ms: Date.now() - started };
    }

    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        'User-Agent': this.d.userAgent,
      };
      const token = site.token.trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await (this.d.fetchImpl ?? fetch)(apiUrl, {
        method: 'GET',
        cache: 'no-store',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !parsed || parsed.ok === false || !Array.isArray(parsed.items)) {
        const errText =
          (typeof parsed?.error === 'string' && parsed.error.trim()) ||
          `HTTP ${res.status} ${res.statusText}`.trim();
        return { ok: false, items: [], status: res.status, error: errText, ms: Date.now() - started };
      }

      const items = parsed.items.map(parseMediaItem).filter((x): x is MediaItem => x !== null);
      return { ok: true, items, status: res.status, ms: Date.now() - started };
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      return { ok: false, items: [], error: err.cause?.code ?? err.message, ms: Date.now() - started };
    }
  }

  /** Deletes a file from R2 via `DELETE /api/media/<key>` and clears matching local hash cache entries. */
  async delete(keyOrUrl: string): Promise<MediaDeleteResult> {
    const started = Date.now();
    const key = extractMediaKey(keyOrUrl);
    if (!key) {
      return { ok: false, error: 'Некоректний ключ медіафайлу', ms: Date.now() - started };
    }

    const site = this.d.getSiteSettings();
    const apiUrl = deriveMediaApiUrl(site.url);
    if (!apiUrl) {
      return { ok: false, error: 'URL сайту не вказано або некоректний', ms: Date.now() - started };
    }
    if (!isSecureTokenUrl(apiUrl)) {
      return { ok: false, code: 'insecure_url', error: INSECURE_URL_ERROR, ms: Date.now() - started };
    }

    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      const headers: Record<string, string> = {
        'User-Agent': this.d.userAgent,
      };
      const token = site.token.trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await (this.d.fetchImpl ?? fetch)(`${apiUrl}/${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || (parsed && parsed.ok === false)) {
        const errText =
          (typeof parsed?.error === 'string' && parsed.error.trim()) ||
          `HTTP ${res.status} ${res.statusText}`.trim();
        return { ok: false, status: res.status, error: errText, ms: Date.now() - started };
      }

      let cacheChanged = false;
      for (const [k, item] of Object.entries(this.hashCache)) {
        if (item.key === key && k.startsWith(`${apiUrl}::`)) {
          delete this.hashCache[k];
          cacheChanged = true;
        }
      }
      if (cacheChanged) this.saveCache();

      try {
        const blobPath = path.join(this.localBlobDir, key);
        if (fs.existsSync(blobPath)) fs.unlinkSync(blobPath);
      } catch {
        // ignore
      }

      return { ok: true, deleted: key, status: res.status, ms: Date.now() - started };
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      return { ok: false, error: err.cause?.code ?? err.message, ms: Date.now() - started };
    }
  }

  /** Resolves `/media/<key>` bytes from local cache or fetches them once from the website R2 endpoint for LAN kiosks. */
  async resolveCachedMedia(rawKey: string): Promise<{ bytes: Buffer; contentType: string } | null> {
    const key = extractMediaKey(rawKey);
    if (!key) return null;

    const ext = key.split('.').pop()?.toLowerCase() ?? '';
    const contentType =
      ext === 'webp'
        ? 'image/webp'
        : ext === 'jpg'
          ? 'image/jpeg'
          : ext === 'png'
            ? 'image/png'
            : ext === 'mp4'
              ? 'video/mp4'
              : ext === 'webm'
                ? 'video/webm'
                : 'application/octet-stream';

    const localPath = path.join(this.localBlobDir, key);
    if (fs.existsSync(localPath)) {
      try {
        return { bytes: fs.readFileSync(localPath), contentType };
      } catch {
        // fall through to fetch
      }
    }

    const fileUrl = deriveMediaFileUrl(this.d.getSiteSettings().url, key);
    if (!fileUrl) return null;

    try {
      const res = await (this.d.fetchImpl ?? fetch)(fileUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length === 0) return null;
      this.persistLocalBlob(key, bytes);
      return { bytes, contentType };
    } catch {
      return null;
    }
  }
}
