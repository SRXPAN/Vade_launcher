import { EventEmitter } from 'node:events';
import {
  deriveTvConfigUrl,
  toPublicTournament,
  toPublicTvConfig,
  type PublicTournament,
  type SiteSettings,
  type TvDisplayConfig,
} from '@vade/protocol';
import type { MediaUploadResult, TvPublishResult, TvPublishStatus, TvRemoteStatus, TvRemoteSyncState } from '../shared/api';

export const DEFAULT_DEBOUNCE_MS = 3_000;
export const DEFAULT_RETRY_DELAYS_MS = [30_000, 120_000, 600_000] as const;
export const DEFAULT_REMOTE_POLL_MS = 5 * 60_000;
const DEFAULT_TIMEOUT_MS = 20_000;
const PUBLIC_RASTER_DATA_URI_RE = /^data:image\/(webp|jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/i;
const LOCAL_VIDEO_ASSET_REF_RE = /^(?:\/tv-assets\/|@asset:)[a-f0-9]{16}\.(mp4|webm)$/i;

export interface TvPublisherDeps {
  getSiteSettings: () => SiteSettings;
  getHydratedConfig: () => TvDisplayConfig;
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
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<TvPublishResult> | null = null;
  private rerunRequested: { source: 'manual' | 'auto' } | null = null;
  private remoteInFlight: Promise<TvRemoteStatus> | null = null;
  private publishEpoch = 0;
  private stopped = false;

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

    const cfg = this.d.getHydratedConfig();
    this.remote.localUpdatedAt = cfg.updatedAt;
    const url = deriveTvConfigUrl(this.d.getSiteSettings().url);

    if (cfg.autoPublish === false || !url) {
      this.pending = false;
      if (hadState) this.emit('status', this.status());
      return;
    }

    const debounceMs = Math.max(0, this.d.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.pending = true;
    this.emit('status', this.status());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.publish('auto');
    }, debounceMs);
    this.timer.unref?.();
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

  /** Resets tracked remote status back to `unknown` (e.g. when the website URL is cleared). */
  resetRemote(): void {
    const localUpdatedAt = this.safeLocalUpdatedAt();
    const changed =
      this.remote.state !== 'unknown' ||
      this.remote.checkedAt !== null ||
      this.remote.remoteUpdatedAt !== null ||
      this.remote.localUpdatedAt !== localUpdatedAt ||
      this.remote.error !== undefined ||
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
      return { ok: false, error: 'Сервіс зупинено', ms: 0 };
    }
    this.clearTimer();
    this.nextRetryAt = null;
    this.pending = false;
    if (source === 'manual') {
      this.retryAttempt = 0;
    }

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

      if (!url) {
        if (this.stopped || this.publishEpoch !== epochBefore) return { ...this.remote };
        this.remote = {
          state: 'unreachable',
          checkedAt: nowIso,
          localUpdatedAt,
          remoteUpdatedAt: null,
          error: 'URL сайту не вказано або некоректний',
        };
        this.emit('status', this.status());
        return { ...this.remote };
      }

      const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      try {
        const res = await (this.d.fetchImpl ?? fetch)(url, {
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
          await res.arrayBuffer().catch(() => undefined);
          return { ...this.remote };
        }

        if (!res.ok) {
          await res.arrayBuffer().catch(() => undefined);
          this.remote = {
            state: 'unreachable',
            checkedAt: nowIso,
            localUpdatedAt: this.safeLocalUpdatedAt(),
            remoteUpdatedAt: null,
            status: res.status,
            error: `HTTP ${res.status} ${res.statusText}`.trim(),
          };
          this.emit('status', this.status());
          return { ...this.remote };
        }

        const data = (await res.json()) as Record<string, unknown> | null;
        if (this.stopped || this.publishEpoch !== epochBefore) return { ...this.remote };

        const rawUpdatedAt =
          data && typeof data === 'object' && !Array.isArray(data) && data.updatedAt != null && data.updatedAt !== ''
            ? Number(data.updatedAt)
            : Number.NaN;

        if (!Number.isFinite(rawUpdatedAt) || rawUpdatedAt < 0) {
          this.remote = {
            state: 'unreachable',
            checkedAt: nowIso,
            localUpdatedAt: this.safeLocalUpdatedAt(),
            remoteUpdatedAt: null,
            status: res.status,
            error: 'Некоректна відповідь сайту',
          };
          this.emit('status', this.status());
          return { ...this.remote };
        }

        const remoteUpdatedAt = Math.floor(rawUpdatedAt);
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
        return { ...this.remote };
      } catch (e) {
        if (this.stopped || this.publishEpoch !== epochBefore) return { ...this.remote };
        this.remote = {
          state: 'unreachable',
          checkedAt: nowIso,
          localUpdatedAt: this.safeLocalUpdatedAt(),
          remoteUpdatedAt: null,
          error: this.formatFetchError(e, timeoutMs),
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

  /** Stops all pending publish, retry, and remote polling timers. */
  stop(): void {
    this.stopped = true;
    this.clearTimer();
    this.stopRemotePolling();
    this.rerunRequested = null;
    this.pending = false;
    this.nextRetryAt = null;
    this.retryAttempt = 0;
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
          error: 'URL сайту не вказано або некоректний',
          ms: Date.now() - started,
        },
        activeSource,
        hydratedCfg.updatedAt,
      );
    }

    const needsVideoOffload = Boolean(
      this.d.uploadMedia &&
        this.d.resolveLocalRefBytes &&
        hydratedCfg.slides.some((s) => LOCAL_VIDEO_ASSET_REF_RE.test((s.imageDataUrl ?? '').trim())),
    );
    const preUploadedSlides = needsVideoOffload ? await this.offloadLocalVideosBeforePublic(hydratedCfg) : hydratedCfg;
    const activeT = this.d.getActiveTournament?.() ?? null;
    const withTournament: TvDisplayConfig = activeT
      ? { ...preUploadedSlides, activeTournament: toPublicTournament(activeT) }
      : { ...preUploadedSlides, activeTournament: null };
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
      await res.arrayBuffer().catch(() => undefined);

      return this.finish(
        {
          ok: res.ok,
          url,
          status: res.status,
          ms: Date.now() - started,
          bytes,
          ...(res.ok ? {} : { error: `HTTP ${res.status} ${res.statusText}`.trim() }),
        },
        activeSource,
        hydratedCfg.updatedAt,
      );
    } catch (e) {
      return this.finish(
        {
          ok: false,
          url,
          error: this.formatFetchError(e, timeoutMs),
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
    const hasDebounceTimer = this.timer !== null;
    this.pending = hasDebounceTimer;

    if (result.ok) {
      const nowIso = new Date().toISOString();
      this.publishEpoch++;
      this.lastPublishAt = nowIso;
      this.retryAttempt = 0;
      this.nextRetryAt = null;
      const latestLocalUpdatedAt = this.safeLocalUpdatedAt();
      this.remote = {
        state: latestLocalUpdatedAt === publishedUpdatedAt ? 'synced' : 'outdated',
        checkedAt: nowIso,
        localUpdatedAt: latestLocalUpdatedAt,
        remoteUpdatedAt: publishedUpdatedAt,
      };
    } else {
      const cfg = this.d.getHydratedConfig();
      const url = deriveTvConfigUrl(this.d.getSiteSettings().url);
      const delays = this.d.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
      if (
        activeSource === 'auto' &&
        cfg.autoPublish !== false &&
        Boolean(url) &&
        !this.stopped &&
        !this.rerunRequested &&
        !hasDebounceTimer &&
        this.retryAttempt < delays.length
      ) {
        const delay = Math.max(0, delays[this.retryAttempt++]);
        this.pending = true;
        this.nextRetryAt = new Date(Date.now() + delay).toISOString();
        this.clearTimer();
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.publish('auto');
        }, delay);
        this.timer.unref?.();
      } else if (activeSource === 'auto') {
        this.nextRetryAt = null;
      }
    }

    this.emit('status', this.status());
    this.d.onPublish?.(result, activeSource);
    return result;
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

    const cloned = structuredClone(hydratedCfg);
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
      return this.d.getHydratedConfig().updatedAt ?? 0;
    } catch {
      return 0;
    }
  }

  private formatFetchError(e: unknown, timeoutMs: number): string {
    const err = e as Error & { cause?: { code?: string } };
    const sec = Math.max(1, Math.round(timeoutMs / 1000));
    return err.name === 'TimeoutError' ? `сайт не відповів за ${sec} с` : (err.cause?.code ?? err.message);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private stopRemotePolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
