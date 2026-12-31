import { EventEmitter } from 'node:events';
import {
  cleanVersionNote,
  deriveSiteContentRollbackUrl,
  deriveSiteContentUrl,
  deriveSiteContentVersionsUrl,
  deriveSiteDefaultContentUrl,
  isSecureTokenUrl,
  keepLocalPriceBlocks,
  MAX_SITE_CONTENT_BYTES,
  mergeSiteContent,
  sanitizeSiteContent,
  type SiteContent,
  type SiteSettings,
} from '@vade/protocol';
import type {
  SiteContentErrorCode,
  SiteContentPublishResult,
  SiteContentPullResult,
  SiteContentRemoteResult,
  SiteContentRollbackResult,
  SiteContentStatus,
  SiteContentSyncState,
  SiteContentVersion,
  SiteContentVersionsResult,
} from '../shared/api';
import { L } from '../shared/l10n';

const DEFAULT_TIMEOUT_MS = 20_000;

export interface SiteContentPublisherDeps {
  getSiteSettings: () => SiteSettings;
  getContent: () => SiteContent;
  saveContent: (content: SiteContent) => SiteContent;
  userAgent: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  onPublish?: (result: SiteContentPublishResult, note: string) => void;
  onRollback?: (result: SiteContentRollbackResult, versionId: number) => void;
  /** Persisted time of the first successful pull (SiteContentStore); kept in memory when omitted. */
  getBaselinePulledAt?: () => string | null;
  setBaselinePulledAt?: (iso: string) => void;
}

/** Audit log details for a publish / rollback attempt: success or failure with its error code. */
export function siteContentAuditDetails(
  r: SiteContentPublishResult | SiteContentRollbackResult,
  extra: string,
): string {
  const parts = r.ok ? ['ok'] : ['fail', `code=${r.code ?? 'unknown'}`];
  if (extra) parts.push(extra);
  return parts.join(' ');
}

const httpCode = (status: number): SiteContentErrorCode => `http_${status}`;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Pulls, publishes, lists versions, and rolls back website content (`SiteContent` v1)
 * via `/content.default.json`, `/api/site-content`, `/api/site-content/versions`, and `/api/site-content/rollback`.
 */
export class SiteContentPublisher extends EventEmitter<{ status: [SiteContentStatus] }> {
  private busy = false;
  private syncState: SiteContentSyncState = 'unknown';
  private checkedAt: string | null = null;
  private lastPullAt: string | null = null;
  private lastPublishAt: string | null = null;
  private lastResult: SiteContentPublishResult | null = null;
  private remoteUpdatedAt: number | null = null;
  private lastError: string | null = null;
  private baselineMem: string | null = null;
  private pendingOp: Promise<void> = Promise.resolve();

  constructor(private readonly d: SiteContentPublisherDeps) {
    super();
  }

  /** Returns a snapshot of the current site content sync/publish status. */
  status(): SiteContentStatus {
    return {
      busy: this.busy,
      syncState: this.syncState,
      checkedAt: this.checkedAt,
      lastPullAt: this.lastPullAt,
      baselinePulledAt: this.baselinePulledAt(),
      lastPublishAt: this.lastPublishAt,
      lastResult: this.lastResult ? { ...this.lastResult } : null,
      remoteUpdatedAt: this.remoteUpdatedAt,
      lastError: this.lastError,
    };
  }

  /** Compares local content against merged remote `content.default.json` + `/api/site-content` without overwriting disk. */
  checkRemote(): Promise<SiteContentStatus> {
    return this.runSerialized(() => this.checkRemoteOnce());
  }

  /**
   * Read-only: what the website serves now (`content.default.json` + `/api/site-content`, merged and sanitized),
   * for the "now on the site → after publishing" preview. Never writes the local store and keeps the sync state.
   */
  fetchRemote(): Promise<SiteContentRemoteResult> {
    return this.runSerialized(() => this.fetchRemoteOnce());
  }

  /** Marks a previously synced remote status as outdated after local content edits. */
  markLocalChanged(): void {
    if (this.syncState === 'synced') {
      this.syncState = 'outdated';
      this.emit('status', this.status());
    }
  }

  /** Clears cached remote sync state (e.g. when `site.url` is cleared). */
  resetRemote(): void {
    this.syncState = 'unknown';
    this.checkedAt = null;
    this.remoteUpdatedAt = null;
    this.lastError = null;
    this.emit('status', this.status());
  }

  /** Pulls `content.default.json` and `/api/site-content` in parallel, merges them, and saves to local store. */
  pull(): Promise<SiteContentPullResult> {
    return this.runSerialized(() => this.pullOnce());
  }

  /** When the content was first pulled from the site; null = never (publishing is refused). */
  baselinePulledAt(): string | null {
    return this.d.getBaselinePulledAt ? this.d.getBaselinePulledAt() : this.baselineMem;
  }

  /**
   * Opening the Site → Content tab: when there is no local `site_content.json` yet, pull the live content
   * first so the editor (and a later publish) starts from what the website shows, not from empty defaults.
   */
  async ensureBaseline(hasLocalFile: boolean): Promise<SiteContentPullResult | null> {
    if (hasLocalFile) return null;
    return this.pull();
  }

  /**
   * Sanitizes local content and POSTs it to `/api/site-content` with optional version note.
   * Refused with `needs_pull` until the content was pulled from the site at least once.
   */
  publish(note?: string): Promise<SiteContentPublishResult> {
    return this.runSerialized(() => this.publishOnce(note));
  }

  /** Fetches the stored version history from `/api/site-content/versions`. */
  listVersions(): Promise<SiteContentVersionsResult> {
    return this.runSerialized(() => this.listVersionsOnce());
  }

  /** Rolls back website content to the specified version ID via `/api/site-content/rollback` and syncs local store. */
  rollback(id: number): Promise<SiteContentRollbackResult> {
    return this.runSerialized(() => this.rollbackOnce(id));
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.pendingOp.then(async () => {
      this.busy = true;
      this.emit('status', this.status());
      try {
        return await fn();
      } finally {
        this.busy = false;
        this.emit('status', this.status());
      }
    });
    this.pendingOp = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async pullOnce(opts?: { preserveErrorOnFail?: boolean; rollback?: boolean }): Promise<SiteContentPullResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const defaultUrl = deriveSiteDefaultContentUrl(site.url);
    const apiUrl = deriveSiteContentUrl(site.url);

    if (!defaultUrl || !apiUrl) {
      const error = L`URL сайту не вказано або некоректний`;
      if (!opts?.preserveErrorOnFail) {
        this.syncState = 'unknown';
        this.checkedAt = null;
        this.lastError = error;
      }
      return { ok: false, code: 'no_site_url', error, ms: Date.now() - started };
    }

    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const [defRes, apiRes] = await Promise.all([
      this.fetchJsonObject(defaultUrl, timeoutMs),
      this.fetchJsonObject(apiUrl, timeoutMs),
    ]);

    if (!defRes.ok || !apiRes.ok) {
      const failed = !apiRes.ok ? apiRes : !defRes.ok ? defRes : null;
      const error = failed?.error || L`Не вдалося завантажити контент із сайту`;
      if (!opts?.preserveErrorOnFail) {
        this.syncState = 'unreachable';
        this.checkedAt = new Date().toISOString();
        this.lastError = error;
      }
      return { ok: false, code: failed?.code ?? 'bad_response', error, ms: Date.now() - started };
    }

    const defJson = defRes.data;
    const apiJson = apiRes.data;

    try {
      const remote = mergeSiteContent(defJson, apiJson);
      // A rollback restores the old version as it was; only a plain pull keeps what the website cannot store yet.
      const merged = opts?.rollback ? remote : keepLocalPriceBlocks(remote, sanitizeSiteContent(this.d.getContent()));
      const saved = this.d.saveContent(merged);
      const rawUpdatedAt =
        typeof apiJson.updatedAt === 'number' && Number.isFinite(apiJson.updatedAt) && apiJson.updatedAt >= 0
          ? Math.floor(apiJson.updatedAt)
          : null;

      const nowIso = new Date().toISOString();
      this.lastPullAt = nowIso;
      this.checkedAt = nowIso;
      this.syncState = 'synced';
      if (!this.baselinePulledAt()) {
        this.baselineMem = nowIso;
        this.d.setBaselinePulledAt?.(nowIso);
      }
      if (rawUpdatedAt !== null) {
        this.remoteUpdatedAt = rawUpdatedAt;
      }
      this.lastError = null;

      return {
        ok: true,
        content: saved,
        updatedAt: rawUpdatedAt,
        hasDefaults: true,
        hasRemote: true,
        ms: Date.now() - started,
      };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (!opts?.preserveErrorOnFail) {
        this.syncState = 'unreachable';
        this.checkedAt = new Date().toISOString();
        this.lastError = error;
      }
      return { ok: false, code: 'save_failed', error, ms: Date.now() - started };
    }
  }

  private async checkRemoteOnce(): Promise<SiteContentStatus> {
    const site = this.d.getSiteSettings();
    const defaultUrl = deriveSiteDefaultContentUrl(site.url);
    const apiUrl = deriveSiteContentUrl(site.url);

    if (!defaultUrl || !apiUrl) {
      this.syncState = 'unknown';
      this.checkedAt = null;
      this.remoteUpdatedAt = null;
      this.lastError = null;
      return this.status();
    }

    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const [defRes, apiRes] = await Promise.all([
      this.fetchJsonObject(defaultUrl, timeoutMs),
      this.fetchJsonObject(apiUrl, timeoutMs),
    ]);

    if (!defRes.ok || !apiRes.ok) {
      this.syncState = 'unreachable';
      this.checkedAt = new Date().toISOString();
      this.lastError = (!apiRes.ok ? apiRes.error : undefined) || (!defRes.ok ? defRes.error : undefined) || L`Сайт недоступний`;
      return this.status();
    }

    try {
      const localClean = sanitizeSiteContent(this.d.getContent());
      const merged = sanitizeSiteContent(keepLocalPriceBlocks(mergeSiteContent(defRes.data, apiRes.data), localClean));
      const rawUpdatedAt =
        typeof apiRes.data.updatedAt === 'number' && Number.isFinite(apiRes.data.updatedAt) && apiRes.data.updatedAt >= 0
          ? Math.floor(apiRes.data.updatedAt)
          : null;

      if (rawUpdatedAt !== null) this.remoteUpdatedAt = rawUpdatedAt;
      this.checkedAt = new Date().toISOString();
      this.syncState =
        merged !== null && localClean !== null && JSON.stringify(localClean) === JSON.stringify(merged)
          ? 'synced'
          : 'outdated';
      this.lastError = null;
    } catch (e) {
      this.syncState = 'unreachable';
      this.checkedAt = new Date().toISOString();
      this.lastError = e instanceof Error ? e.message : String(e);
    }
    return this.status();
  }

  private async fetchRemoteOnce(): Promise<SiteContentRemoteResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const defaultUrl = deriveSiteDefaultContentUrl(site.url);
    const apiUrl = deriveSiteContentUrl(site.url);
    if (!defaultUrl || !apiUrl) return { ok: false, code: 'no_site_url', ms: Date.now() - started };

    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const [defRes, apiRes] = await Promise.all([
      this.fetchJsonObject(defaultUrl, timeoutMs),
      this.fetchJsonObject(apiUrl, timeoutMs),
    ]);
    if (!defRes.ok || !apiRes.ok) {
      const failed = !apiRes.ok ? apiRes : !defRes.ok ? defRes : null;
      return { ok: false, code: failed?.code ?? 'bad_response', error: failed?.error, ms: Date.now() - started };
    }
    try {
      // Blocks an older website cannot store are not a difference the admin could publish away.
      const content = sanitizeSiteContent(keepLocalPriceBlocks(mergeSiteContent(defRes.data, apiRes.data), sanitizeSiteContent(this.d.getContent())));
      if (!content) return { ok: false, code: 'invalid_content', ms: Date.now() - started };
      const updatedAt =
        typeof apiRes.data.updatedAt === 'number' && Number.isFinite(apiRes.data.updatedAt) && apiRes.data.updatedAt >= 0
          ? Math.floor(apiRes.data.updatedAt)
          : null;
      return { ok: true, content, updatedAt, ms: Date.now() - started };
    } catch (e) {
      return { ok: false, code: 'bad_response', error: e instanceof Error ? e.message : String(e), ms: Date.now() - started };
    }
  }

  private async publishOnce(note?: string): Promise<SiteContentPublishResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const apiUrl = deriveSiteContentUrl(site.url);
    const cleanNote = cleanVersionNote(note);

    if (!this.baselinePulledAt()) {
      const res: SiteContentPublishResult = {
        ok: false,
        code: 'needs_pull',
        error: L`Спершу завантажте контент із сайту: публікація замінює весь контент сайту`,
        ms: Date.now() - started,
      };
      this.lastResult = res;
      this.lastError = res.error ?? null;
      this.d.onPublish?.(res, cleanNote);
      return res;
    }

    if (!apiUrl) {
      const res: SiteContentPublishResult = {
        ok: false,
        code: 'no_site_url',
        error: L`URL сайту не вказано або некоректний`,
        ms: Date.now() - started,
      };
      this.lastResult = res;
      this.lastError = res.error ?? null;
      this.d.onPublish?.(res, cleanNote);
      return res;
    }

    if (!isSecureTokenUrl(apiUrl)) {
      const res: SiteContentPublishResult = { ok: false, code: 'insecure_url', error: L`Токен передається лише через https:// (http — тільки для localhost)`, ms: Date.now() - started };
      this.lastResult = res;
      this.lastError = res.error ?? null;
      this.d.onPublish?.(res, cleanNote);
      return res;
    }

    const clean = sanitizeSiteContent(this.d.getContent());
    if (!clean) {
      const res: SiteContentPublishResult = {
        ok: false,
        url: apiUrl,
        code: 'invalid_content',
        error: L`Некоректний контент сайту`,
        ms: Date.now() - started,
      };
      this.lastResult = res;
      this.lastError = res.error ?? null;
      this.d.onPublish?.(res, cleanNote);
      return res;
    }

    const payload = {
      ...clean,
      ...(cleanNote ? { note: cleanNote } : {}),
    };
    const body = JSON.stringify(payload);
    const bytes = Buffer.byteLength(body, 'utf8');
    if (bytes > MAX_SITE_CONTENT_BYTES) {
      const res: SiteContentPublishResult = {
        ok: false,
        url: apiUrl,
        code: 'too_large',
        error: L`Розмір контенту (${Math.ceil(bytes / 1024)} КБ) перевищує ліміт ${Math.round(MAX_SITE_CONTENT_BYTES / 1024)} КБ`,
        ms: Date.now() - started,
        bytes,
      };
      this.lastResult = res;
      this.lastError = res.error ?? null;
      this.d.onPublish?.(res, cleanNote);
      return res;
    }

    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': this.d.userAgent,
      };
      const token = site.token.trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await (this.d.fetchImpl ?? fetch)(apiUrl, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawParsed = (await res.json().catch(() => null)) as unknown;
      const parsed = isPlainObject(rawParsed) ? rawParsed : null;
      const updatedAt =
        parsed && typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) && parsed.updatedAt >= 0
          ? Math.floor(parsed.updatedAt)
          : undefined;
      const respBytes =
        parsed && typeof parsed.bytes === 'number' && Number.isFinite(parsed.bytes) && parsed.bytes >= 0
          ? Math.floor(parsed.bytes)
          : bytes;
      const ok = res.ok && parsed !== null && parsed.ok !== false;
      const errDetail =
        this.extractErrorText(parsed) ||
        (res.ok && parsed === null ? L`Некоректна відповідь сайту` : `HTTP ${res.status} ${res.statusText}`.trim());

      const result: SiteContentPublishResult = {
        ok,
        url: apiUrl,
        status: res.status,
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        bytes: respBytes,
        ms: Date.now() - started,
        ...(ok ? {} : { code: res.ok ? 'bad_response' : httpCode(res.status), error: errDetail }),
      };

      this.lastResult = result;
      if (ok) {
        const nowIso = new Date().toISOString();
        this.lastPublishAt = nowIso;
        this.checkedAt = nowIso;
        this.syncState = 'synced';
        if (updatedAt !== undefined) this.remoteUpdatedAt = updatedAt;
        this.lastError = null;
      } else {
        this.lastError = result.error ?? null;
      }
      this.d.onPublish?.(result, cleanNote);
      return result;
    } catch (e) {
      const result: SiteContentPublishResult = {
        ok: false,
        url: apiUrl,
        code: this.fetchErrorCode(e),
        error: this.formatFetchError(e, timeoutMs),
        ms: Date.now() - started,
        bytes,
      };
      this.lastResult = result;
      this.lastError = result.error ?? null;
      this.d.onPublish?.(result, cleanNote);
      return result;
    }
  }

  private async listVersionsOnce(): Promise<SiteContentVersionsResult> {
    const started = Date.now();
    const site = this.d.getSiteSettings();
    const apiUrl = deriveSiteContentVersionsUrl(site.url);

    if (!apiUrl) {
      return {
        ok: false,
        code: 'no_site_url',
        versions: [],
        error: L`URL сайту не вказано або некоректний`,
        ms: Date.now() - started,
      };
    }
    if (!isSecureTokenUrl(apiUrl)) {
      return { ok: false, code: 'insecure_url', versions: [], error: L`Токен передається лише через https:// (http — тільки для localhost)`, ms: Date.now() - started };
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
      if (!res.ok || (parsed && parsed.ok === false)) {
        const error = this.extractErrorText(parsed) || `HTTP ${res.status} ${res.statusText}`.trim();
        return {
          ok: false,
          code: res.ok ? 'bad_response' : httpCode(res.status),
          versions: [],
          status: res.status,
          error,
          ms: Date.now() - started,
        };
      }

      if (!parsed || !Array.isArray(parsed.versions)) {
        return {
          ok: false,
          code: 'bad_response',
          versions: [],
          status: res.status,
          error: L`Некоректна відповідь сайту`,
          ms: Date.now() - started,
        };
      }

      const versions: SiteContentVersion[] = [];
      for (const item of parsed.versions) {
        if (!isPlainObject(item)) continue;
        const id = Number(item.id);
        if (!Number.isInteger(id) || id <= 0) continue;
        versions.push({
          id,
          createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? Math.floor(item.createdAt) : 0,
          note: typeof item.note === 'string' ? item.note : '',
          bytes: typeof item.bytes === 'number' && Number.isFinite(item.bytes) ? Math.floor(item.bytes) : 0,
        });
      }

      return {
        ok: true,
        versions,
        status: res.status,
        ms: Date.now() - started,
      };
    } catch (e) {
      return {
        ok: false,
        code: this.fetchErrorCode(e),
        versions: [],
        error: this.formatFetchError(e, timeoutMs),
        ms: Date.now() - started,
      };
    }
  }

  private async rollbackOnce(id: number): Promise<SiteContentRollbackResult> {
    const started = Date.now();
    if (!Number.isInteger(id) || id <= 0) {
      const res: SiteContentRollbackResult = {
        ok: false,
        code: 'invalid_id',
        error: L`Некоректний ідентифікатор версії`,
        ms: Date.now() - started,
      };
      this.d.onRollback?.(res, id);
      return res;
    }

    const site = this.d.getSiteSettings();
    const apiUrl = deriveSiteContentRollbackUrl(site.url);
    if (!apiUrl) {
      const res: SiteContentRollbackResult = {
        ok: false,
        code: 'no_site_url',
        error: L`URL сайту не вказано або некоректний`,
        ms: Date.now() - started,
      };
      this.lastError = res.error ?? null;
      this.d.onRollback?.(res, id);
      return res;
    }
    if (!isSecureTokenUrl(apiUrl)) {
      const res: SiteContentRollbackResult = { ok: false, code: 'insecure_url', error: L`Токен передається лише через https:// (http — тільки для localhost)`, ms: Date.now() - started };
      this.lastError = res.error ?? null;
      this.d.onRollback?.(res, id);
      return res;
    }

    const timeoutMs = this.d.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': this.d.userAgent,
      };
      const token = site.token.trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await (this.d.fetchImpl ?? fetch)(apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawParsed = (await res.json().catch(() => null)) as unknown;
      const parsed = isPlainObject(rawParsed) ? rawParsed : null;
      const ok = res.ok && parsed !== null && parsed.ok !== false;
      if (!ok) {
        const error =
          this.extractErrorText(parsed) ||
          (res.ok && parsed === null ? L`Некоректна відповідь сайту` : `HTTP ${res.status} ${res.statusText}`.trim());
        this.lastError = error;
        const failRes: SiteContentRollbackResult = {
          ok: false,
          code: res.ok ? 'bad_response' : httpCode(res.status),
          status: res.status,
          error,
          ms: Date.now() - started,
        };
        this.d.onRollback?.(failRes, id);
        return failRes;
      }

      const rolledBackTo =
        parsed && typeof parsed.rolledBackTo === 'number' && Number.isInteger(parsed.rolledBackTo)
          ? parsed.rolledBackTo
          : id;
      const updatedAt =
        parsed && typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) && parsed.updatedAt >= 0
          ? Math.floor(parsed.updatedAt)
          : undefined;
      const bytes =
        parsed && typeof parsed.bytes === 'number' && Number.isFinite(parsed.bytes) && parsed.bytes >= 0
          ? Math.floor(parsed.bytes)
          : undefined;

      const nowIso = new Date().toISOString();
      this.lastPublishAt = nowIso;
      if (updatedAt !== undefined) {
        this.remoteUpdatedAt = updatedAt;
      }
      this.lastError = null;

      // Best-effort sync of local store; a transient GET failure must not fail the rollback itself.
      const pulled = await this.pullOnce({ preserveErrorOnFail: true, rollback: true }).catch(() => ({ ok: false as const }));
      if (!pulled.ok) {
        this.syncState = 'outdated';
        this.checkedAt = nowIso;
      }

      const okRes: SiteContentRollbackResult = {
        ok: true,
        rolledBackTo,
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        ...(bytes !== undefined ? { bytes } : {}),
        status: res.status,
        ms: Date.now() - started,
      };
      this.d.onRollback?.(okRes, id);
      return okRes;
    } catch (e) {
      const error = this.formatFetchError(e, timeoutMs);
      this.lastError = error;
      const failRes: SiteContentRollbackResult = {
        ok: false,
        code: this.fetchErrorCode(e),
        error,
        ms: Date.now() - started,
      };
      this.d.onRollback?.(failRes, id);
      return failRes;
    }
  }

  private async fetchJsonObject(
    url: string,
    timeoutMs: number,
  ): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; code: SiteContentErrorCode; error: string }> {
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

      if (!res.ok) {
        await res.arrayBuffer().catch(() => undefined);
        return { ok: false, code: httpCode(res.status), error: `HTTP ${res.status} ${res.statusText}`.trim() };
      }

      const data = (await res.json().catch(() => null)) as unknown;
      if (!isPlainObject(data)) {
        return { ok: false, code: 'bad_response', error: L`Некоректна JSON-відповідь сайту` };
      }

      return { ok: true, data };
    } catch (e) {
      return { ok: false, code: this.fetchErrorCode(e), error: this.formatFetchError(e, timeoutMs) };
    }
  }

  private extractErrorText(parsed: Record<string, unknown> | null): string {
    if (!parsed) return '';
    if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim();
    if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim();
    return '';
  }

  private fetchErrorCode(e: unknown): SiteContentErrorCode {
    return (e as Error | null)?.name === 'TimeoutError' ? 'timeout' : 'network';
  }

  private formatFetchError(e: unknown, timeoutMs: number): string {
    const err = e as Error & { cause?: { code?: string } };
    const sec = Math.max(1, Math.round(timeoutMs / 1000));
    return err.name === 'TimeoutError' ? L`сайт не відповів за ${sec} с` : (err.cause?.code ?? err.message);
  }
}
