import { EventEmitter } from 'node:events';
import { deriveMapLayoutUrl, toPublicMapLayout, type MapLayout, type SiteSettings } from '@vade/protocol';
import type { MapPublishResult, MapPublishStatus } from '../shared/api';

export const MAP_MAX_BODY_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_DEBOUNCE_MS = 5_000;

export interface MapPublisherDeps {
  getSiteSettings: () => SiteSettings;
  getMapLayout: () => MapLayout;
  userAgent: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  debounceMs?: number;
  maxBodyBytes?: number;
}

/**
 * Publishes the sanitized public club floor map (`MapLayout` v1) to the club website's
 * `/api/map-layout` endpoint using the configured Site Bearer token.
 */
export class MapPublisher extends EventEmitter<{ status: [MapPublishStatus] }> {
  private lastPublishAt: string | null = null;
  private lastResult: MapPublishResult | null = null;
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<MapPublishResult> | null = null;
  private rerunRequested = false;

  constructor(private readonly d: MapPublisherDeps) {
    super();
  }

  status(): MapPublishStatus {
    return {
      lastPublishAt: this.lastPublishAt,
      lastResult: this.lastResult,
      pending: this.pending,
    };
  }

  schedulePublish(): void {
    this.clearTimer();
    const site = this.d.getSiteSettings();
    const url = deriveMapLayoutUrl(site.url);
    if (!site.enabled || !url) {
      if (this.pending) {
        this.pending = false;
        this.emit('status', this.status());
      }
      return;
    }

    const debounceMs = Math.max(0, this.d.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.pending = true;
    this.emit('status', this.status());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.publish();
    }, debounceMs);
    this.timer.unref?.();
  }

  async publish(): Promise<MapPublishResult> {
    this.clearTimer();
    this.pending = false;

    if (this.inFlight) {
      this.rerunRequested = true;
      return this.inFlight;
    }

    const run = (async (): Promise<MapPublishResult> => {
      let last: MapPublishResult;
      do {
        this.rerunRequested = false;
        last = await this.publishOnce();
      } while (this.rerunRequested);
      return last;
    })().finally(() => {
      this.inFlight = null;
    });

    this.inFlight = run;
    return run;
  }

  private async publishOnce(): Promise<MapPublishResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const url = deriveMapLayoutUrl(site.url);

    if (!url) {
      return this.finish({
        ok: false,
        error: 'URL сайту не вказано або некоректний',
        ms: Date.now() - started,
      });
    }

    const layout = toPublicMapLayout(this.d.getMapLayout());
    const body = JSON.stringify(layout);
    const bytes = Buffer.byteLength(body, 'utf8');
    const maxBytes = this.d.maxBodyBytes ?? MAP_MAX_BODY_BYTES;
    if (bytes > maxBytes) {
      return this.finish({
        ok: false,
        url,
        error: `Розмір карти (${Math.ceil(bytes / 1024)} КБ) перевищує ліміт ${Math.round(maxBytes / 1024)} КБ`,
        ms: Date.now() - started,
        bytes,
      });
    }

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

      return this.finish({
        ok: res.ok,
        url,
        status: res.status,
        ms: Date.now() - started,
        bytes,
        ...(res.ok ? {} : { error: `HTTP ${res.status} ${res.statusText}`.trim() }),
      });
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      const sec = Math.max(1, Math.round(timeoutMs / 1000));
      const msg = err.name === 'TimeoutError' ? `сайт не відповів за ${sec} с` : (err.cause?.code ?? err.message);
      return this.finish({
        ok: false,
        url,
        error: msg,
        ms: Date.now() - started,
        bytes,
      });
    }
  }

  stop(): void {
    this.clearTimer();
    this.pending = false;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private finish(result: MapPublishResult): MapPublishResult {
    this.lastResult = result;
    if (result.ok) {
      this.lastPublishAt = new Date().toISOString();
    }
    this.emit('status', this.status());
    return result;
  }
}
