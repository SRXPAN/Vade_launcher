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
import { L } from '../shared/l10n';

const DEFAULT_TIMEOUT_MS = 60_000;
/** A 404 for a /media/ key is remembered this long, so a dead URL does not hit the site on every kiosk request. */
export const MEDIA_NEGATIVE_CACHE_MS = 5 * 60_000;
/** A hash-cache hit is re-checked on the site (HEAD /media/<key>) at most this often. */
export const MEDIA_CACHE_RECHECK_MS = 10 * 60_000;
const HEAD_TIMEOUT_MS = 10_000;
/** `GET /api/media` returns up to 1000 items per page; follow `cursor` for at most this many pages. */
export const MEDIA_LIST_MAX_PAGES = 20;
const LIST_CURSOR_RE = /^[!-~]{1,1024}$/;

/** Local copy of an R2 file, verified (signature + sha256 prefix = key) before it was written. */
export interface CachedMediaFile {
  filePath: string;
  contentType: string;
  size: number;
}

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/** The key is `<sha256 prefix>.<ext>`: the bytes must hash to that prefix and carry that format. */
export function mediaBytesMatchKey(key: string, bytes: Uint8Array): boolean {
  const m = /^([a-f0-9]{16,64}).([a-z0-9]+)$/.exec(key.toLowerCase());
  if (!m) return false;
  const sig = detectMediaSignature(bytes);
  if (!sig || sig.ext !== m[2] || bytes.byteLength > sig.maxBytes) return false;
  return crypto.createHash('sha256').update(bytes).digest('hex').startsWith(m[1]);
}
const insecureUrlError = () => L`Токен передається лише через https:// (http — тільки для localhost)`;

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
  private resolveInFlight = new Map<string, Promise<CachedMediaFile | null>>();
  /** key -> time until which a 404 from the site is trusted. */
  private notFoundUntil = new Map<string, number>();
  /** hash-cache key -> last time the site confirmed the file still exists. */
  private cacheCheckedAt = new Map<string, number>();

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

  /**
   * `true` only when the site answers 404 for a cached `/media/<key>`. Network errors and other
   * statuses keep the cache entry (the file most likely still exists). Re-checked every 10 min.
   */
  private async cachedFileGone(cKey: string, siteUrl: string, key: string): Promise<boolean> {
    const last = this.cacheCheckedAt.get(cKey);
    if (last !== undefined && Date.now() - last < MEDIA_CACHE_RECHECK_MS) return false;
    const fileUrl = deriveMediaFileUrl(siteUrl, key);
    if (!fileUrl) return false;
    try {
      const res = await (this.d.fetchImpl ?? fetch)(fileUrl, {
        method: 'HEAD',
        cache: 'no-store',
        headers: { 'User-Agent': this.d.userAgent },
        signal: AbortSignal.timeout(Math.min(HEAD_TIMEOUT_MS, this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 404) return true;
      if (res.ok) this.cacheCheckedAt.set(cKey, Date.now());
      return false;
    } catch {
      return false;
    }
  }

  /** R2 key the hash cache holds for bytes with this SHA-256 on the current site, if any. */
  cachedKeyForSha256(sha256: string): string | null {
    const apiUrl = deriveMediaApiUrl(this.d.getSiteSettings().url);
    if (!apiUrl) return null;
    return this.hashCache[this.cacheKey(apiUrl, sha256.toLowerCase())]?.key ?? null;
  }

  private persistLocalBlob(key: string, bytes: Uint8Array): void {
    if (!MEDIA_KEY_RE.test(key) || !mediaBytesMatchKey(key, bytes)) return;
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
        error: L`Непідтримуваний або пошкоджений файл${filenameHint ? `: ${filenameHint}` : ''}`,
        ms: Date.now() - started,
      };
    }
    if (bytes.byteLength > sig.maxBytes) {
      const limitMb = Math.round(sig.maxBytes / (1024 * 1024));
      return {
        ok: false,
        error: L`Файл перевищує ліміт ${limitMb} МБ`,
        ms: Date.now() - started,
      };
    }

    const site = this.d.getSiteSettings();
    const apiUrl = deriveMediaApiUrl(site.url);
    if (!apiUrl) {
      return { ok: false, error: L`URL сайту не вказано або некоректний`, ms: Date.now() - started };
    }

    if (!isSecureTokenUrl(apiUrl)) {
      return { ok: false, code: 'insecure_url', error: insecureUrlError(), ms: Date.now() - started };
    }

    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const cKey = this.cacheKey(apiUrl, sha256);
    const cached = this.hashCache[cKey];
    if (cached) {
      if (await this.cachedFileGone(cKey, site.url, cached.key)) {
        // The file was deleted on the site: drop the stale entry and upload again
        // instead of publishing a dead /media/ URL.
        delete this.hashCache[cKey];
        this.cacheCheckedAt.delete(cKey);
        this.saveCache();
      } else {
        this.persistLocalBlob(cached.key, bytes);
        return { ok: true, deduplicated: true, item: { ...cached }, ms: Date.now() - started };
      }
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
      this.cacheCheckedAt.set(cKey, Date.now());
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
        error: err.name === 'TimeoutError' ? L`сайт не відповів вчасно` : (err.cause?.code ?? err.message),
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
        return { ok: false, error: L`Не є файлом`, ms: Date.now() - started };
      }
      if (stat.size > MEDIA_MAX_VIDEO_BYTES) {
        return { ok: false, error: L`Файл перевищує максимальний ліміт 30 МБ`, ms: Date.now() - started };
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
      return { ok: false, items: [], error: L`URL сайту не вказано або некоректний`, ms: Date.now() - started };
    }
    if (!isSecureTokenUrl(apiUrl)) {
      return { ok: false, items: [], code: 'insecure_url', error: insecureUrlError(), ms: Date.now() - started };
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

      const byKey = new Map<string, MediaItem>();
      const seenCursors = new Set<string>();
      let cursor: string | null = null;
      let status = 0;
      let truncated = false;
      for (let page = 0; page < MEDIA_LIST_MAX_PAGES; page++) {
        const pageUrl = new URL(apiUrl);
        if (cursor) pageUrl.searchParams.set('cursor', cursor);
        const res = await (this.d.fetchImpl ?? fetch)(pageUrl.toString(), {
          method: 'GET',
          cache: 'no-store',
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
        status = res.status;

        const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok || !parsed || parsed.ok === false || !Array.isArray(parsed.items)) {
          const errText =
            (typeof parsed?.error === 'string' && parsed.error.trim()) ||
            `HTTP ${res.status} ${res.statusText}`.trim();
          return { ok: false, items: [], status: res.status, error: errText, ms: Date.now() - started };
        }
        for (const item of parsed.items.map(parseMediaItem)) {
          if (item && !byKey.has(item.key)) byKey.set(item.key, item);
        }

        const next = parsed.truncated === true && typeof parsed.cursor === 'string' ? parsed.cursor : null;
        if (!next || !LIST_CURSOR_RE.test(next) || seenCursors.has(next)) {
          truncated = false;
          break;
        }
        seenCursors.add(next);
        cursor = next;
        truncated = true; // stays true only if the page cap is hit
      }
      return {
        ok: true,
        items: [...byKey.values()],
        status,
        ...(truncated ? { truncated: true } : {}),
        ms: Date.now() - started,
      };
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
      return { ok: false, error: L`Некоректний ключ медіафайлу`, ms: Date.now() - started };
    }

    const site = this.d.getSiteSettings();
    const apiUrl = deriveMediaApiUrl(site.url);
    if (!apiUrl) {
      return { ok: false, error: L`URL сайту не вказано або некоректний`, ms: Date.now() - started };
    }
    if (!isSecureTokenUrl(apiUrl)) {
      return { ok: false, code: 'insecure_url', error: insecureUrlError(), ms: Date.now() - started };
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

  /**
   * LAN `/media/<key>` proxy for kiosks: serves the local verified copy, or downloads the file
   * once from the website. The download is streamed with a 30 MB cap, must carry a known media
   * signature matching the key's extension, and its sha256 must start with the key BEFORE it is
   * written to disk. A 404 is remembered for 5 minutes.
   */
  async resolveCachedMedia(rawKey: string): Promise<CachedMediaFile | null> {
    const key = extractMediaKey(rawKey);
    if (!key) return null;
    const ext = key.split('.').pop() ?? '';
    const contentType = CONTENT_TYPE_BY_EXT[ext];
    if (!contentType) return null;

    const localPath = path.join(this.localBlobDir, key);
    try {
      const st = fs.statSync(localPath);
      if (st.isFile() && st.size > 0) return { filePath: localPath, contentType, size: st.size };
    } catch {
      // not cached yet
    }

    const now = Date.now();
    const until = this.notFoundUntil.get(key);
    if (until !== undefined) {
      if (until > now) return null;
      this.notFoundUntil.delete(key);
    }

    const active = this.resolveInFlight.get(key);
    if (active) return active;
    const promise = this.downloadVerified(key, localPath, contentType).finally(() => {
      this.resolveInFlight.delete(key);
    });
    this.resolveInFlight.set(key, promise);
    return promise;
  }

  private async downloadVerified(key: string, localPath: string, contentType: string): Promise<CachedMediaFile | null> {
    const fileUrl = deriveMediaFileUrl(this.d.getSiteSettings().url, key);
    if (!fileUrl) return null;

    let res: Response;
    try {
      res = await (this.d.fetchImpl ?? fetch)(fileUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch {
      return null;
    }
    if (res.status === 404) {
      this.notFoundUntil.set(key, Date.now() + MEDIA_NEGATIVE_CACHE_MS);
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const declared = Number(res.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > MEDIA_MAX_VIDEO_BYTES) {
      await res.body.cancel().catch(() => undefined);
      return null;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MEDIA_MAX_VIDEO_BYTES) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    } catch {
      return null;
    }
    const bytes = Buffer.concat(chunks);
    if (bytes.length === 0 || !mediaBytesMatchKey(key, bytes)) return null;

    try {
      fs.mkdirSync(this.localBlobDir, { recursive: true });
      const tmp = `${localPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, localPath);
    } catch {
      return null;
    }
    return { filePath: localPath, contentType, size: bytes.length };
  }
}
