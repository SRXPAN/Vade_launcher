import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { deriveMapLayoutUrl, isSecureTokenUrl, PUBLIC_MAP_STATUS_CAP, toPublicMapLayout, type MapLayout, type SiteSettings } from '@vade/protocol';
import type { MapPublishErrorCode, MapPublishResult, MapPublishStatus, MapPublishTrigger, MapPublishWarning } from '../shared/api';

export const MAP_MAX_BODY_BYTES = 256 * 1024;
/** Automatic publish retries after network errors / HTTP 5xx: 30 s → 2 min → 10 min. */
export const MAP_RETRY_DELAYS_MS: readonly number[] = [30_000, 120_000, 600_000];
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_DEBOUNCE_MS = 5_000;

export interface MapPublisherDeps {
  getSiteSettings: () => SiteSettings;
  getMapLayout: () => MapLayout;
  userAgent: string;
  /** Persists lastPublishAt / lastResult across restarts */
  stateFile?: string;
  /** Called after every publish attempt, automatic or manual (audit log) */
  onAttempt?: (result: MapPublishResult) => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  debounceMs?: number;
  maxBodyBytes?: number;
  retryDelaysMs?: readonly number[];
}

/** Audit details for a publish attempt, e.g. `ok bytes=1234 trigger=auto` or `fail code=http_503 trigger=manual`. Never contains the token. */
export function mapPublishAuditDetails(r: MapPublishResult): string {
  const parts = r.ok ? ['ok', `bytes=${r.bytes ?? 0}`] : ['fail', `code=${r.code ?? 'unknown'}`];
  parts.push(`trigger=${r.trigger}`);
  if (r.warnings?.length) parts.push(`warn=${r.warnings.join(',')}`);
  return parts.join(' ');
}

const isRetriable = (code: MapPublishErrorCode | undefined): boolean =>
  code === 'network' || code === 'timeout' || (!!code && /^http_5\d\d$/.test(code));

/**
 * Publishes the public club floor map (see `toPublicMapLayout`) to the club website's
 * `/api/map-layout` endpoint using the configured Site Bearer token.
 *
 * Automatic publishes (after a map save, a backup import or a site settings change) are debounced and
 * retried on network errors / HTTP 5xx; a new automatic request replaces pending retries.
 * Manual publishes work even with site sync disabled and are never retried.
 */
export class MapPublisher extends EventEmitter<{ status: [MapPublishStatus] }> {
  private lastPublishAt: string | null = null;
  private lastResult: MapPublishResult | null = null;
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAt: string | null = null;
  private retryAttempt = 0;
  private inFlight: Promise<MapPublishResult> | null = null;
  private rerunTrigger: MapPublishTrigger | null = null;

  constructor(private readonly d: MapPublisherDeps) {
    super();
    this.loadState();
  }

  status(): MapPublishStatus {
    return {
      lastPublishAt: this.lastPublishAt,
      lastResult: this.lastResult,
      pending: this.pending,
      retryAt: this.retryAt,
    };
  }

  /** Queues an automatic publish (debounced). Does nothing while site sync is off or the URL is invalid. */
  schedulePublish(): void {
    const hadQueued = this.pending || this.retryAt !== null;
    this.clearTimer();
    this.clearRetry();
    this.retryAttempt = 0;
    if (!this.autoEnabled()) {
      this.pending = false;
      if (hadQueued) this.emit('status', this.status());
      return;
    }

    const debounceMs = Math.max(0, this.d.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.pending = true;
    this.emit('status', this.status());
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.autoEnabled()) {
        this.pending = false;
        this.emit('status', this.status());
        return;
      }
      void this.run('auto');
    }, debounceMs);
    this.timer.unref?.();
  }

  /** Manual publish (owner action): supersedes a queued automatic publish and its retries, never retried itself. */
  publish(): Promise<MapPublishResult> {
    return this.run('manual');
  }

  stop(): void {
    this.clearTimer();
    this.clearRetry();
    this.pending = false;
  }

  private autoEnabled(): boolean {
    const site = this.d.getSiteSettings();
    return site.enabled && deriveMapLayoutUrl(site.url) !== null;
  }

  private run(trigger: MapPublishTrigger): Promise<MapPublishResult> {
    this.clearTimer();
    this.clearRetry();
    if (trigger === 'manual') this.retryAttempt = 0;
    this.pending = false;

    if (this.inFlight) {
      this.rerunTrigger = this.rerunTrigger === 'manual' || trigger === 'manual' ? 'manual' : 'auto';
      return this.inFlight;
    }

    const run = (async (): Promise<MapPublishResult> => {
      let current = trigger;
      let last = await this.publishOnce(current);
      // calls made while a request was in flight publish the newest layout once more
      for (let next = this.takeRerun(); next; next = this.takeRerun()) {
        current = next;
        last = await this.publishOnce(current);
      }
      if (current === 'auto') this.scheduleRetry(last);
      else this.retryAttempt = 0;
      return last;
    })().finally(() => {
      this.inFlight = null;
    });

    this.inFlight = run;
    return run;
  }

  private takeRerun(): MapPublishTrigger | null {
    const t = this.rerunTrigger;
    this.rerunTrigger = null;
    return t;
  }

  private scheduleRetry(last: MapPublishResult): void {
    const delays = this.d.retryDelaysMs ?? MAP_RETRY_DELAYS_MS;
    if (last.ok || !isRetriable(last.code) || this.retryAttempt >= delays.length || !this.autoEnabled()) {
      this.retryAttempt = 0;
      return;
    }
    const delay = delays[this.retryAttempt++];
    this.retryAt = new Date(Date.now() + delay).toISOString();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.retryAt = null;
      if (!this.autoEnabled()) {
        this.retryAttempt = 0;
        this.emit('status', this.status());
        return;
      }
      void this.run('auto');
    }, delay);
    this.retryTimer.unref?.();
    this.emit('status', this.status());
  }

  private async publishOnce(trigger: MapPublishTrigger): Promise<MapPublishResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const url = deriveMapLayoutUrl(site.url);

    if (!url) return this.finish({ ok: false, trigger, code: 'no_url', ms: Date.now() - started });
    if (!isSecureTokenUrl(url)) {
      return this.finish({ ok: false, trigger, url, code: 'insecure_url', ms: Date.now() - started });
    }

    const pub = toPublicMapLayout(this.d.getMapLayout());
    if (!pub.ok) return this.finish({ ok: false, trigger, url, code: pub.code, ms: Date.now() - started });

    const body = JSON.stringify(pub.layout);
    const bytes = Buffer.byteLength(body, 'utf8');
    const pcs = pub.layout.pcs.length;
    const warnings: MapPublishWarning[] = pcs > PUBLIC_MAP_STATUS_CAP ? ['site_status_cap'] : [];
    const extra = { bytes, pcs, ...(warnings.length ? { warnings } : {}) };
    const maxBytes = this.d.maxBodyBytes ?? MAP_MAX_BODY_BYTES;
    if (bytes > maxBytes) {
      return this.finish({ ok: false, trigger, url, code: 'payload_too_large', ms: Date.now() - started, ...extra });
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
        trigger,
        url,
        status: res.status,
        ms: Date.now() - started,
        ...extra,
        ...(res.ok ? {} : { code: `http_${res.status}` as const }),
      });
    } catch (e) {
      const code: MapPublishErrorCode = (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network';
      return this.finish({ ok: false, trigger, url, code, ms: Date.now() - started, ...extra });
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.retryAt = null;
  }

  private finish(result: MapPublishResult): MapPublishResult {
    this.lastResult = result;
    if (result.ok) this.lastPublishAt = new Date().toISOString();
    this.saveState();
    try {
      this.d.onAttempt?.(result);
    } catch {
      // auditing must never break publishing
    }
    this.emit('status', this.status());
    return result;
  }

  private loadState(): void {
    if (!this.d.stateFile) return;
    try {
      const s = JSON.parse(fs.readFileSync(this.d.stateFile, 'utf8')) as { lastPublishAt?: unknown; lastResult?: unknown };
      if (typeof s.lastPublishAt === 'string' && !Number.isNaN(Date.parse(s.lastPublishAt))) this.lastPublishAt = s.lastPublishAt;
      const r = s.lastResult as Partial<MapPublishResult> | null | undefined;
      if (r && typeof r === 'object' && typeof r.ok === 'boolean' && typeof r.ms === 'number') {
        this.lastResult = { ...r, ok: r.ok, ms: r.ms, trigger: r.trigger === 'manual' ? 'manual' : 'auto' };
      }
    } catch {
      // first run or unreadable state: start empty
    }
  }

  private saveState(): void {
    if (!this.d.stateFile) return;
    try {
      fs.writeFileSync(this.d.stateFile, JSON.stringify({ lastPublishAt: this.lastPublishAt, lastResult: this.lastResult }));
    } catch {
      // the state only feeds the status pill
    }
  }
}
