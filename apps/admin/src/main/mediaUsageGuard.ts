import crypto from 'node:crypto';
import { deriveSiteContentUrl, deriveTvConfigUrl, extractMediaKey } from '@vade/protocol';
import type { MediaDeleteResult } from '../shared/api';

/** `/media/<key>` anywhere in a string or raw JSON text (also the `\/media\/` escaped form). */
const MEDIA_REF_IN_TEXT_RE = /\\?\/media\\?\/([a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm))(?![a-z0-9])/gi;
const DATA_IMAGE_URI_RE = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/i;

/** Max bytes read from a published config (`/api/tv-config` may carry base64 images). */
export const PUBLISHED_CONFIG_MAX_BYTES = 24 * 1024 * 1024;
const PUBLISHED_FETCH_TIMEOUT_MS = 20_000;
const PUBLISHED_TTL_MS = 10_000;

export type MediaUsageCode = 'in_use' | 'usage_unknown';

/** Adds every `/media/<key>` reference found in `text` to `into`. */
export function mediaKeysInText(text: string, into: Set<string> = new Set()): Set<string> {
  for (const m of text.matchAll(MEDIA_REF_IN_TEXT_RE)) {
    const key = extractMediaKey(m[1]);
    if (key) into.add(key);
  }
  return into;
}

/** SHA-256 (hex) of every `data:image/...;base64,` string anywhere in `value`. */
export function dataUriSha256s(value: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, depth: number): void => {
    if (depth > 12) return;
    if (typeof v === 'string') {
      const m = DATA_IMAGE_URI_RE.exec(v.trim());
      if (m) out.add(crypto.createHash('sha256').update(Buffer.from(m[1], 'base64')).digest('hex'));
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (v && typeof v === 'object') {
      for (const x of Object.values(v as Record<string, unknown>)) walk(x, depth + 1);
    }
  };
  walk(value, 0);
  return [...out];
}

async function readTextCapped(res: Response, maxBytes: number): Promise<string | null> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Downloads the PUBLISHED `/api/tv-config` and `/api/site-content` (public GETs, no token).
 * Returns their raw texts, or `null` when either could not be read (usage unknown).
 * A 404 counts as "nothing published".
 */
export async function fetchPublishedConfigTexts(
  siteUrl: string,
  opts: { fetchImpl?: typeof fetch; userAgent: string; timeoutMs?: number },
): Promise<string[] | null> {
  const urls = [deriveTvConfigUrl(siteUrl), deriveSiteContentUrl(siteUrl)];
  if (urls.some((u) => !u)) return null;
  try {
    return await Promise.all(
      urls.map(async (url) => {
        const res = await (opts.fetchImpl ?? fetch)(url as string, {
          method: 'GET',
          cache: 'no-store',
          headers: { Accept: 'application/json', 'Cache-Control': 'no-cache', 'User-Agent': opts.userAgent },
          signal: AbortSignal.timeout(opts.timeoutMs ?? PUBLISHED_FETCH_TIMEOUT_MS),
        });
        if (res.status === 404) {
          await res.body?.cancel().catch(() => undefined);
          return '';
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await readTextCapped(res, PUBLISHED_CONFIG_MAX_BYTES);
        if (text === null) throw new Error('too_large');
        return text;
      }),
    );
  } catch {
    return null;
  }
}

export interface MediaUsageGuardDeps {
  /** Local TV config as stored/hydrated (may hold data URIs and `/media/` URLs). */
  getLocalTvConfig: () => unknown;
  /** Local site content. */
  getLocalSiteContent: () => unknown;
  /** Raw texts of the published configs, or `null` when they could not be fetched. */
  fetchPublishedTexts: () => Promise<string[] | null>;
  /** R2 key that the local hash cache holds for these exact bytes, if any. */
  cachedKeyForSha256: (sha256: string) => string | null;
  now?: () => number;
  ttlMs?: number;
}

export type MediaUsageResult = { ok: true; keys: Set<string> } | { ok: false; code: 'usage_unknown' };

/**
 * Decides in the MAIN process whether an R2 file may be deleted. A file is "in use" when it is
 * referenced by the local TV config or site content, by the PUBLISHED tv-config / site-content,
 * or when the local hash cache maps one of the current TV images (data URIs / tv-assets) to it.
 */
export class MediaUsageGuard {
  private published: { at: number; texts: string[] } | null = null;

  constructor(private readonly d: MediaUsageGuardDeps) {}

  private now(): number {
    return this.d.now ? this.d.now() : Date.now();
  }

  /** Forget the memoized published configs (after a publish). */
  invalidate(): void {
    this.published = null;
  }

  private async publishedTexts(): Promise<string[] | null> {
    const ttl = this.d.ttlMs ?? PUBLISHED_TTL_MS;
    if (this.published && this.now() - this.published.at < ttl) return this.published.texts;
    const texts = await this.d.fetchPublishedTexts();
    this.published = texts ? { at: this.now(), texts } : null;
    return texts;
  }

  async usedKeys(): Promise<MediaUsageResult> {
    const keys = new Set<string>();
    const tv = this.d.getLocalTvConfig();
    const content = this.d.getLocalSiteContent();
    mediaKeysInText(JSON.stringify(tv ?? null), keys);
    mediaKeysInText(JSON.stringify(content ?? null), keys);
    for (const sha of [...dataUriSha256s(tv), ...dataUriSha256s(content)]) {
      const key = this.d.cachedKeyForSha256(sha);
      if (key) keys.add(key);
    }
    const texts = await this.publishedTexts();
    if (!texts) return { ok: false, code: 'usage_unknown' };
    for (const t of texts) mediaKeysInText(t, keys);
    return { ok: true, keys };
  }

  /**
   * The `IPC.mediaDelete` body: deletes only after the usage check passed; refuses with
   * `in_use` / `usage_unknown` otherwise (the renderer's own filtering is not trusted).
   */
  async guardedDelete(
    rawKey: string,
    del: (key: string) => Promise<MediaDeleteResult>,
  ): Promise<MediaDeleteResult> {
    const started = this.now();
    const verdict = await this.checkDeletable(rawKey);
    if (!verdict.ok) return { ok: false, code: verdict.code, ms: Math.max(0, this.now() - started) };
    const res = await del(rawKey);
    if (res.ok) this.invalidate();
    return res;
  }

  /** `ok` only when the key is known to be unused everywhere. */
  async checkDeletable(rawKey: string): Promise<{ ok: true } | { ok: false; code: MediaUsageCode }> {
    const key = extractMediaKey(rawKey);
    if (!key) return { ok: false, code: 'usage_unknown' };
    const usage = await this.usedKeys();
    if (!usage.ok) return usage;
    return usage.keys.has(key) ? { ok: false, code: 'in_use' } : { ok: true };
  }
}
