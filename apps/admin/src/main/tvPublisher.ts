import { EventEmitter } from 'node:events';
import {
  deriveTvConfigUrl,
  isSecureTokenUrl,
  toPublicTournament,
  toPublicTvConfig,
  type PublicTournament,
  type SiteSettings,
  type TvDisplayConfig,
} from '@vade/protocol';
import type {
  MediaUploadResult,
  TvPublishErrorCode,
  TvPublishErrorParams,
  TvPublishResult,
  TvPublishStatus,
  TvRemoteStatus,
  TvRemoteSyncState,
} from '../shared/api';

export const DEFAULT_DEBOUNCE_MS = 3_000;
/**
 * Auto-publish retry delays. After the last entry is used, retries keep going with the
 * last delay (every 10 min) for as long as auto-publish stays possible.
 */
export const DEFAULT_RETRY_DELAYS_MS = [30_000, 120_000, 600_000] as const;
export const DEFAULT_REMOTE_POLL_MS = 5 * 60_000;
const DEFAULT_TIMEOUT_MS = 20_000;
const PUBLIC_RASTER_DATA_URI_RE = /^data:image\/(webp|jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/i;
const LOCAL_VIDEO_ASSET_REF_RE = /^(?:\/tv-assets\/|@asset:)[a-f0-9]{16}\.(mp4|webm)$/i;

/** HTTP statuses that are worth retrying (auth/rate-limit/timeouts); every other 4xx waits for the next save. */
const RETRYABLE_4XX = new Set([401, 403, 408, 429]);

/** Whether a failed publish should be retried automatically (network/timeout, 5xx, 401/403/408/429). */
export function isRetryablePublishFailure(result: Pick<TvPublishResult, 'ok' | 'status' | 'errorCode'>): boolean {
  if (result.ok) return false;
  // A wrong config (plain-http URL) never fixes itself: wait for the next save.
  if (result.errorCode === 'insecure_url' || result.errorCode === 'invalid_url') return false;
  if (result.status === undefined) return true;
  return result.status >= 500 || RETRYABLE_4XX.has(result.status);
}

type TimerKind = 'debounce' | 'retry';

const OS_CODE_RE = /^[A-Z][A-Z0-9_]{1,31}$/;

/**
 * Maps a fetch exception to an error code + params. Only a short OS code (e.g. ECONNREFUSED)
 * is kept: error messages are dropped so neither the token nor a full URL can leak into status/audit.
 */
export function fetchErrorInfo(
  e: unknown,
  timeoutMs: number,
): { errorCode: TvPublishErrorCode; errorParams: TvPublishErrorParams } {
  const err = (e ?? {}) as { name?: unknown; code?: unknown; cause?: { code?: unknown } };
  if (err.name === 'TimeoutError') {
    return { errorCode: 'timeout', errorParams: { sec: Math.max(1, Math.round(timeoutMs / 1000)) } };
  }
  const raw = err.cause?.code ?? err.code;
  return { errorCode: 'network', errorParams: typeof raw === 'string' && OS_CODE_RE.test(raw) ? { code: raw } : {} };
}

/** `<site>/api/tv-config?meta=1`: the site answers with just `{ "updatedAt": <number|null> }`. */
export function tvConfigMetaUrl(tvConfigUrl: string): string {
  const u = new URL(tvConfigUrl);
  u.searchParams.set('meta', '1');
  return u.toString();
}

async function discardBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // already consumed or closed
  }
}

/** Reads at most `maxBytes` of the body; the rest is dropped and `truncated` is set. */
async function readBodyCapped(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: '', truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - total));
        total = maxBytes;
        truncated = true;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    if (truncated) await reader.cancel().catch(() => undefined);
    else reader.releaseLock();
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

/** Old sites (before `?meta=1`) answer with the full config, which starts with `{"updatedAt":<n>,`. */
const LEADING_UPDATED_AT_RE = /^\s*\{\s*"updatedAt"\s*:\s*(\d{1,16})\s*[,}]/;

/**
 * Extracts the remote `updatedAt` from a `/api/tv-config` answer: a number, `null` when the site has
 * no config yet, or `'bad'` for anything else. Only the numeric `updatedAt` is used, so both the
 * new meta answer and an old site's full config work. An answer over the size cap is a bad response,
 * except an old site's full config whose leading `updatedAt` can be read from the first bytes.
 */
export function parseRemoteUpdatedAt(text: string, truncated: boolean): number | null | 'bad' {
  if (truncated) {
    const m = LEADING_UPDATED_AT_RE.exec(text);
    return m ? Number(m[1]) : 'bad';
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return 'bad';
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('updatedAt' in data)) return 'bad';
  const raw = (data as { updatedAt: unknown }).updatedAt;
  if (raw === null) return null;
  if ((typeof raw !== 'number' && typeof raw !== 'string') || raw === '') return 'bad';
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 'bad';
}

/** Max bytes read from `GET /api/tv-config?meta=1`; a bigger answer is a bad response. */
export const REMOTE_META_MAX_BYTES = 64 * 1024;
/** Right after a successful publish the site is treated as up to date without a request (avoids stale caches). */
export const FRESH_AFTER_PUBLISH_MS = 30_000;

/** Cheap local state used for status/scheduling decisions (no image hydration). */
export interface TvLocalMeta {
  updatedAt: number;
  autoPublish: boolean;
}

export interface TvPublisherDeps {
  getSiteSettings: () => SiteSettings;
  /** Full config with images; read only when actually publishing. */
  getHydratedConfig: () => TvDisplayConfig;
  /** Cheap `updatedAt`/`autoPublish` lookup; falls back to `getHydratedConfig()` when omitted. */
  getLocalMeta?: () => TvLocalMeta;
  getActiveTournament?: () => PublicTournament | null;
  uploadMedia?: (bytes: Buffer, filenameHint?: string) => Promise<MediaUploadResult>;
  resolveLocalRefBytes?: (ref: string) => { bytes: Buffer; contentType: string; filename: string } | null;
  userAgent: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  debounceMs?: number;
  retryDelaysMs?: number[];
  remotePollMs?: number;
  onPublish?: (result: TvPublishResult, source: 'manual' | 'auto') => void;
}

/**
 * Publishes the hydrated TV kiosk configuration (slides, QR cards, language, timings)
 * to the club website's `/api/tv-config` endpoint using the configured Site Bearer token,
 * supports debounced auto-publish with exponential backoff retries, and checks remote sync state.
 */
export class TvPublisher extends EventEmitter<{ status: [TvPublishStatus] }> {
  private lastPublishAt: string | null = null;
  private lastResult: TvPublishResult | null = null;
  private pending = false;
  private nextRetryAt: string | null = null;
  private retryAttempt = 0;
  private remote: TvRemoteStatus;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerKind: TimerKind | null = null;
  /** Local `updatedAt` whose publish failed with a non-retryable error: no automatic republish until the next save. */
  private blockedUpdatedAt: number | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<TvPublishResult> | null = null;
  private rerunRequested: { source: 'manual' | 'auto' } | null = null;
  private remoteInFlight: Promise<TvRemoteStatus> | null = null;
  private publishEpoch = 0;
  private stopped = false;
  private lastOkAtMs: number | null = null;
  private lastOkUpdatedAt: number | null = null;

  constructor(private readonly d: TvPublisherDeps) {
    super();
    this.remote = {
      state: 'unknown',
      checkedAt: null,
      localUpdatedAt: this.safeLocalUpdatedAt(),
      remoteUpdatedAt: null,
    };
  }

  /** Returns a snapshot of the current publish, retry, and remote sync status. */
  status(): TvPublishStatus {
    return {
      lastPublishAt: this.lastPublishAt,
      lastResult: this.lastResult,
      pending: this.pending,
      nextRetryAt: this.nextRetryAt,
      retryAttempt: this.retryAttempt,
      remote: { ...this.remote },
    };
  }

  /** Schedules a debounced automatic publish when `autoPublish` is enabled and site URL is configured. */
  schedulePublish(): void {
    if (this.stopped) return;
    this.clearTimer();
    const hadState = this.pending || this.nextRetryAt !== null || this.retryAttempt !== 0;
    this.retryAttempt = 0;
    this.nextRetryAt = null;

    const meta = this.localMeta();
    this.remote.localUpdatedAt = meta.updatedAt;
    const url = deriveTvConfigUrl(this.d.getSiteSettings().url);

    if (!meta.autoPublish || !url) {
      this.pending = false;
      if (hadState) this.emit('status', this.status());
      return;
    }

    const debounceMs = Math.max(0, this.d.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.blockedUpdatedAt = null;
    this.pending = true;
    this.setTimer('debounce', debounceMs);
    this.emit('status', this.status());
  }

  /** Cancels any pending debounced publish or scheduled retry. */
  cancelPending(): void {
    this.clearTimer();
    const changed = this.pending || this.nextRetryAt !== null || this.retryAttempt !== 0;
    this.pending = false;
    this.nextRetryAt = null;
    this.retryAttempt = 0;
    if (changed) this.emit('status', this.status());
  }

  /** Updates local `updatedAt` tracking and marks a previously synced remote status as outdated if needed. */
  notifyLocalChange(): void {
    const localUpdatedAt = this.safeLocalUpdatedAt();
    const prevLocal = this.remote.localUpdatedAt;
    const prevState = this.remote.state;
    this.remote.localUpdatedAt = localUpdatedAt;
    if (this.remote.state === 'synced' && this.remote.remoteUpdatedAt !== localUpdatedAt) {
      this.remote.state = 'outdated';
    }
    if (prevLocal !== localUpdatedAt || prevState !== this.remote.state) {
      this.emit('status', this.status());
    }
  }

  /**
   * Reacts to saved website settings. Without a valid TV URL everything pending is cancelled.
   * When the URL or token changed and auto-publish is on, the retry counter is reset and a
   * publish is scheduled (the old site/token may never have received the config); otherwise
   * the remote state is only re-checked.
   */
  onSiteSettingsChanged(prev: SiteSettings, next: SiteSettings): void {
    if (this.stopped) return;
    if (!deriveTvConfigUrl(next.url)) {
      this.cancelPending();
      this.resetRemote();
      return;
    }
    const urlChanged = prev.url !== next.url;
    const credsChanged = urlChanged || prev.token !== next.token;
    if (urlChanged) this.resetRemote();
    if (credsChanged && this.localMeta().autoPublish) {
      this.schedulePublish(); // resets retryAttempt
      return;
    }
    void this.checkRemote();
  }

  /** Resets tracked remote status back to `unknown` (e.g. when the website URL is cleared). */
  resetRemote(): void {
    const localUpdatedAt = this.safeLocalUpdatedAt();
    const changed =
      this.remote.state !== 'unknown' ||
      this.remote.checkedAt !== null ||
      this.remote.remoteUpdatedAt !== null ||
      this.remote.localUpdatedAt !== localUpdatedAt ||
      this.remote.errorCode !== undefined ||
      this.remote.status !== undefined;
    this.remote = {
      state: 'unknown',
      checkedAt: null,
      localUpdatedAt,
      remoteUpdatedAt: null,
    };
    if (changed) this.emit('status', this.status());
  }

  /** Publishes the current TV config immediately, serializing concurrent calls cleanly. */
  async publish(source: 'manual' | 'auto' = 'manual'): Promise<TvPublishResult> {
    if (this.stopped) {
      return { ok: false, errorCode: 'stopped', ms: 0 };
    }
    // An auto run replaces any scheduled timer. A manual run supersedes a pending debounce,
    // but keeps a scheduled auto-retry: if the manual attempt fails, the retry series continues.
    if (source === 'auto' || this.timerKind === 'debounce') this.clearTimer();
    if (this.timerKind !== 'retry') this.nextRetryAt = null;
    this.pending = this.timer !== null;

    if (this.inFlight) {
      if (!this.rerunRequested || source === 'manual') {
        this.rerunRequested = { source };
      }
      return this.inFlight;
    }

    const run = (async (): Promise<TvPublishResult> => {
      let activeSource: 'manual' | 'auto' = source;
      let last: TvPublishResult;
      while (true) {
        this.rerunRequested = null;
        last = await this.publishOnce(activeSource);
        const rerun = this.rerunRequested as { source: 'manual' | 'auto' } | null;
        if (!rerun || this.stopped) break;
        activeSource = rerun.source;
      }
      return last;
    })().finally(() => {
      this.inFlight = null;
    });

    this.inFlight = run;
    return run;
  }

  /** Fetches the club website's `/api/tv-config` and compares its `updatedAt` with local config. */
  async checkRemote(): Promise<TvRemoteStatus> {
    if (this.stopped) return { ...this.remote };
    if (this.remoteInFlight) return this.remoteInFlight;

    const run = (async (): Promise<TvRemoteStatus> => {
      const epochBefore = this.publishEpoch;
      const localUpdatedAt = this.safeLocalUpdatedAt();
      const site = this.d.getSiteSettings();
      const url = deriveTvConfigUrl(site.url);
      const nowIso = new Date().toISOString();

      // Just published this exact config: trust it instead of possibly reading a stale cached copy.
      if (
        url &&
        this.lastOkAtMs !== null &&
        Date.now() - this.lastOkAtMs < FRESH_AFTER_PUBLISH_MS &&
        this.lastOkUpdatedAt === localUpdatedAt
      ) {
        return { ...this.remote };
      }

      if (!url) {
        if (this.stopped || this.publishEpoch !== epochBefore) return { ...this.remote };
        this.remote = {
          state: 'unreachable',
          checkedAt: nowIso,
          localUpdatedAt,
          remoteUpdatedAt: null,
          errorCode: 'invalid_url',
        };
        this.emit('status', this.status());
        return { ...this.remote };
      }

      const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      try {
        const res = await (this.d.fetchImpl ?? fetch)(tvConfigMetaUrl(url), {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            'Cache-Control': 'no-cache',
            'User-Agent': this.d.userAgent,
          },
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (this.stopped || this.publishEpoch !== epochBefore) {
          await discardBody(res);
          return { ...this.remote };
        }

        if (!res.ok) {
          await discardBody(res);
          this.remote = {
            state: 'unreachable',
            checkedAt: nowIso,
            localUpdatedAt: this.safeLocalUpdatedAt(),
            remoteUpdatedAt: null,
            status: res.status,
            errorCode: 'http_error',
            errorParams: { status: res.status },
          };
          this.emit('status', this.status());
          return { ...this.remote };
        }

        const body = await readBodyCapped(res, REMOTE_META_MAX_BYTES);
        if (this.stopped || this.publishEpoch !== epochBefore) return { ...this.remote };

        const parsed = parseRemoteUpdatedAt(body.text, body.truncated);
        if (parsed === 'bad') {
          this.remote = {
            state: 'unreachable',
            checkedAt: nowIso,
            localUpdatedAt: this.safeLocalUpdatedAt(),
            remoteUpdatedAt: null,
            status: res.status,
            errorCode: 'bad_response',
          };
          this.emit('status', this.status());
          return { ...this.remote };
        }

        // `null`: the site has no TV config stored yet.
        const remoteUpdatedAt = parsed;
        const latestLocalUpdatedAt = this.safeLocalUpdatedAt();
        const state: TvRemoteSyncState = remoteUpdatedAt === latestLocalUpdatedAt ? 'synced' : 'outdated';
        this.remote = {
          state,
          checkedAt: nowIso,
          localUpdatedAt: latestLocalUpdatedAt,
          remoteUpdatedAt,
          status: res.status,
        };
        this.emit('status', this.status());
        // The site holds an older config than this PC: republish if auto-publish would have done it anyway.
        // A newer remote (e.g. published from another PC) is left alone.
        if ((remoteUpdatedAt ?? -1) < latestLocalUpdatedAt) this.maybeAutoRepublish(latestLocalUpdatedAt);
        return { ...this.remote };
      } catch (e) {
        if (this.stopped || this.publishEpoch !== epochBefore) return { ...this.remote };
        this.remote = {
          state: 'unreachable',
          checkedAt: nowIso,
          localUpdatedAt: this.safeLocalUpdatedAt(),
          remoteUpdatedAt: null,
          ...fetchErrorInfo(e, timeoutMs),
        };
        this.emit('status', this.status());
        return { ...this.remote };
      }
    })().finally(() => {
      this.remoteInFlight = null;
    });

    this.remoteInFlight = run;
    return run;
  }

  /** Starts periodic background checks of the remote `/api/tv-config` status. */
  startRemotePolling(): void {
    this.stopRemotePolling();
    if (this.stopped) return;
    const pollMs = Math.max(100, this.d.remotePollMs ?? DEFAULT_REMOTE_POLL_MS);
    this.pollTimer = setInterval(() => {
      if (deriveTvConfigUrl(this.d.getSiteSettings().url)) {
        void this.checkRemote();
      }
    }, pollMs);
    this.pollTimer.unref?.();
  }

  /** Stops all pending publish, retry, and remote polling timers. Nothing fires after this. */
  stop(): void {
    this.stopped = true;
    this.clearTimer();
    this.stopRemotePolling();
    this.rerunRequested = null;
    this.pending = false;
    this.nextRetryAt = null;
    this.retryAttempt = 0;
  }

  /** Auto-publish (and its retries) is possible: enabled, site URL + token configured, service running. */
  private canAutoPublish(): boolean {
    if (this.stopped) return false;
    try {
      if (!this.localMeta().autoPublish) return false;
    } catch {
      return false;
    }
    const site = this.d.getSiteSettings();
    return Boolean(deriveTvConfigUrl(site.url)) && site.token.trim() !== '';
  }

  private maybeAutoRepublish(localUpdatedAt: number): void {
    if (this.timer !== null || this.inFlight || this.pending) return;
    if (this.blockedUpdatedAt === localUpdatedAt) return;
    if (!this.canAutoPublish()) return;
    this.schedulePublish();
  }

  private setTimer(kind: TimerKind, delayMs: number): void {
    this.clearTimer();
    this.timerKind = kind;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerKind = null;
      if (this.stopped) return;
      void this.publish('auto');
    }, delayMs);
    this.timer.unref?.();
  }

  private async publishOnce(activeSource: 'manual' | 'auto'): Promise<TvPublishResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const url = deriveTvConfigUrl(site.url);
    const hydratedCfg = this.d.getHydratedConfig();
    this.remote.localUpdatedAt = hydratedCfg.updatedAt;

    if (!url) {
      return this.finish(
        {
          ok: false,
          errorCode: 'invalid_url',
          ms: Date.now() - started,
        },
        activeSource,
        hydratedCfg.updatedAt,
      );
    }

    if (!isSecureTokenUrl(url)) {
      return this.finish({ ok: false, errorCode: 'insecure_url', ms: Date.now() - started }, activeSource, hydratedCfg.updatedAt);
    }

    // Local video banners (/tv-assets/*.mp4|webm) are LAN-only: upload them to the media library (R2) first,
    // otherwise the public sanitizer drops them from the website payload.
    const needsVideoOffload = Boolean(
      this.d.uploadMedia &&
        this.d.resolveLocalRefBytes &&
        hydratedCfg.slides.some((s) => LOCAL_VIDEO_ASSET_REF_RE.test((s.imageDataUrl ?? '').trim())),
    );
    const withRemoteVideos = needsVideoOffload ? await this.offloadLocalVideosBeforePublic(hydratedCfg) : hydratedCfg;
    const activeT = this.d.getActiveTournament?.() ?? null;
    const withTournament: TvDisplayConfig = activeT
      ? { ...withRemoteVideos, activeTournament: toPublicTournament(activeT) }
      : { ...withRemoteVideos, activeTournament: null };
    const publicCfg = toPublicTvConfig(withTournament);
    const cfg = this.d.uploadMedia ? await this.offloadPublicMedia(publicCfg) : publicCfg;
    const body = JSON.stringify(cfg);
    const bytes = Buffer.byteLength(body, 'utf8');
    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': this.d.userAgent,
      };
      const token = site.token.trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await (this.d.fetchImpl ?? fetch)(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      await discardBody(res);

      return this.finish(
        {
          ok: res.ok,
          url,
          status: res.status,
          ms: Date.now() - started,
          bytes,
          ...(res.ok ? {} : { errorCode: 'http_error' as const, errorParams: { status: res.status } }),
        },
        activeSource,
        hydratedCfg.updatedAt,
      );
    } catch (e) {
      return this.finish(
        {
          ok: false,
          url,
          ...fetchErrorInfo(e, timeoutMs),
          ms: Date.now() - started,
          bytes,
        },
        activeSource,
        hydratedCfg.updatedAt,
      );
    }
  }

  private finish(
    result: TvPublishResult,
    activeSource: 'manual' | 'auto',
    publishedUpdatedAt: number,
  ): TvPublishResult {
    this.lastResult = result;

    if (result.ok) {
      const nowIso = new Date().toISOString();
      if (this.timerKind === 'retry') this.clearTimer();
      this.publishEpoch++;
      this.lastPublishAt = nowIso;
      this.retryAttempt = 0;
      this.nextRetryAt = null;
      this.blockedUpdatedAt = null;
      this.lastOkAtMs = Date.now();
      this.lastOkUpdatedAt = publishedUpdatedAt;
      const latestLocalUpdatedAt = this.safeLocalUpdatedAt();
      this.remote = {
        state: latestLocalUpdatedAt === publishedUpdatedAt ? 'synced' : 'outdated',
        checkedAt: nowIso,
        localUpdatedAt: latestLocalUpdatedAt,
        remoteUpdatedAt: publishedUpdatedAt,
      };
    } else if (!isRetryablePublishFailure(result) || !this.canAutoPublish()) {
      // Rejected payload (400/413/422/...) or auto-publish not possible: end the series and
      // wait for the next save. A rejected payload is not republished by remote checks either.
      if (this.timerKind === 'retry') this.clearTimer();
      this.retryAttempt = 0;
      this.nextRetryAt = null;
      if (!isRetryablePublishFailure(result)) this.blockedUpdatedAt = publishedUpdatedAt;
    } else if (this.timer === null && !this.rerunRequested) {
      // Start or continue the retry series (manual failures included). After the configured
      // delays run out, keep retrying with the last one. A pending debounce/retry timer or a
      // queued rerun already covers the next attempt.
      const delays = this.d.retryDelaysMs?.length ? this.d.retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;
      const delay = Math.max(0, delays[Math.min(this.retryAttempt, delays.length - 1)]);
      this.retryAttempt++;
      this.nextRetryAt = new Date(Date.now() + delay).toISOString();
      this.setTimer('retry', delay);
    }
    this.pending = this.timer !== null;

    this.emit('status', this.status());
    this.d.onPublish?.(result, activeSource);
    return result;
  }

  private localMeta(): TvLocalMeta {
    if (this.d.getLocalMeta) return this.d.getLocalMeta();
    const cfg = this.d.getHydratedConfig();
    return { updatedAt: cfg.updatedAt ?? 0, autoPublish: cfg.autoPublish !== false };
  }

  private async offloadPublicMedia(cfg: ReturnType<typeof toPublicTvConfig>): Promise<ReturnType<typeof toPublicTvConfig>> {
    const upload = this.d.uploadMedia;
    if (!upload) return cfg;

    let r2Unavailable = false;
    const maybeUpload = async (ref: string | undefined, idxHint: string): Promise<string | undefined> => {
      if (!ref || r2Unavailable) return ref;
      const m = PUBLIC_RASTER_DATA_URI_RE.exec(ref.trim());
      if (!m) return ref;
      const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
      const bytes = Buffer.from(m[2], 'base64');
      if (bytes.length === 0) return ref;
      const res = await upload(bytes, `${idxHint}.${ext}`);
      if (res.ok && res.item?.url) return res.item.url;
      if (res.status === 503 || res.status === 404) {
        r2Unavailable = true;
      }
      return ref;
    };

    for (let i = 0; i < cfg.slides.length; i++) {
      const nextUrl = await maybeUpload(cfg.slides[i].imageDataUrl, `slide-${i + 1}`);
      if (nextUrl) cfg.slides[i].imageDataUrl = nextUrl;
    }
    for (let i = 0; i < cfg.qrCards.length; i++) {
      const card = cfg.qrCards[i];
      if (card.qrImageDataUrl) {
        card.qrImageDataUrl = await maybeUpload(card.qrImageDataUrl, `qr-${i + 1}`);
      }
      if (card.bgImageDataUrl) {
        card.bgImageDataUrl = await maybeUpload(card.bgImageDataUrl, `qr-bg-${i + 1}`);
      }
    }
    return cfg;
  }

  private async offloadLocalVideosBeforePublic(hydratedCfg: TvDisplayConfig): Promise<TvDisplayConfig> {
    const upload = this.d.uploadMedia;
    const resolveBytes = this.d.resolveLocalRefBytes;
    if (!upload || !resolveBytes) return hydratedCfg;
    const hasLocalVideo = hydratedCfg.slides.some((s) => LOCAL_VIDEO_ASSET_REF_RE.test((s.imageDataUrl ?? '').trim()));
    if (!hasLocalVideo) return hydratedCfg;

    // Shallow copy: the hydrated config (large data URIs) is never mutated or deep-cloned.
    const cloned: TvDisplayConfig = { ...hydratedCfg, slides: hydratedCfg.slides.map((s) => ({ ...s })) };
    for (let i = 0; i < cloned.slides.length; i++) {
      const ref = (cloned.slides[i].imageDataUrl ?? '').trim();
      if (!LOCAL_VIDEO_ASSET_REF_RE.test(ref)) continue;
      const local = resolveBytes(ref);
      if (!local) continue;
      const res = await upload(local.bytes, local.filename || `slide-${i + 1}.mp4`);
      if (res.ok && res.item?.url) {
        cloned.slides[i].imageDataUrl = res.item.url;
      } else if (res.status === 503 || res.status === 404) {
        break;
      }
    }
    return cloned;
  }

  private safeLocalUpdatedAt(): number {
    try {
      return this.localMeta().updatedAt ?? 0;
    } catch {
      return 0;
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.timerKind = null;
  }

  private stopRemotePolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
