import { sanitizeSiteContent, type AuditAction, type SiteContent } from '@vade/protocol';
import type { ProtectedFeature } from '../shared/access';
import { IPC, type SiteContentLiveResult, type SiteContentRemoteResult } from '../shared/api';
import type { SiteContentPublisher } from './siteContentPublisher';
import type { SiteContentStore } from './siteContentStore';

export interface SiteContentIpcDeps {
  /** Throws unless the session is in Owner mode (RoleController.requireOwner). */
  requireOwner: (feature: ProtectedFeature) => void;
  recordAudit: (action: AuditAction, targets?: Array<string | number>, details?: string) => void;
  now?: () => number;
  /** Called after the local content changed (save, pull, rollback, live switch): LAN TV screens get it at once. */
  onContentChanged?: () => void;
  store: Pick<SiteContentStore, 'get' | 'save' | 'hasLocalFile'>;
  publisher: Pick<
    SiteContentPublisher,
    | 'pull'
    | 'publish'
    | 'listVersions'
    | 'rollback'
    | 'status'
    | 'ensureBaseline'
    | 'checkRemote'
    | 'markLocalChanged'
    | 'baselinePulledAt'
  > &
    Partial<Pick<SiteContentPublisher, 'fetchRemote'>>;
}

type Handler = (...args: unknown[]) => unknown;

function notifyIfOk<T>(d: SiteContentIpcDeps, res: T): T {
  if (res && typeof res === 'object' && (res as { ok?: unknown }).ok === true) d.onContentChanged?.();
  return res;
}

const DEFAULT_LIVE_HOURS = 4;
const HTTPS_RE = /^https:\/\//i;

/** Hours until auto-off: 0.5..48, default 4. */
export function clampLiveHours(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(48, Math.max(0.5, n)) : DEFAULT_LIVE_HOURS;
}

/**
 * IPC handlers of the Site → Content tab, keyed by channel. Every write (save, pull, publish, rollback)
 * checks the Owner role here in the main process; publish/rollback are audited by the publisher callbacks.
 */
export function createSiteContentIpcHandlers(d: SiteContentIpcDeps): Record<string, Handler> {
  return {
    // Opening the tab: without a local site_content.json the live content is pulled first (read-only GET of
    // public data), so the editor never starts from empty defaults.
    [IPC.siteContentGet]: async () => {
      await d.publisher.ensureBaseline(d.store.hasLocalFile());
      return d.store.get();
    },
    [IPC.siteContentSave]: (content: unknown) => {
      d.requireOwner('site.content');
      const saved = d.store.save(content as SiteContent);
      d.publisher.markLocalChanged();
      d.recordAudit('site.content_save');
      d.onContentChanged?.();
      return saved;
    },
    [IPC.siteContentPull]: () => {
      d.requireOwner('site.content');
      return d.publisher.pull().then((res) => notifyIfOk(d, res));
    },
    [IPC.siteContentPublish]: (note: unknown) => {
      d.requireOwner('site.content');
      return d.publisher.publish(typeof note === 'string' ? note : undefined);
    },
    [IPC.siteContentVersions]: () => {
      d.requireOwner('site.content');
      return d.publisher.listVersions();
    },
    [IPC.siteContentRollback]: (id: unknown) => {
      d.requireOwner('site.content');
      return d.publisher.rollback(Number(id)).then((res) => notifyIfOk(d, res));
    },
    // "We are live" / "End stream": saves the given draft with the stream switched and publishes it at once.
    // autoOffAt is computed here, right before publishing, so the timer starts when the site actually changes.
    [IPC.siteContentSetLive]: async (content: unknown, opts: unknown): Promise<SiteContentLiveResult> => {
      d.requireOwner('site.content');
      const started = Date.now();
      const o = opts && typeof opts === 'object' ? (opts as Record<string, unknown>) : {};
      const active = o.active === true;
      if (!d.publisher.baselinePulledAt()) {
        return { ok: false, code: 'needs_pull', ms: Date.now() - started };
      }
      const clean = sanitizeSiteContent(content);
      const stream = clean?.liveStream;
      if (!clean || (active && (!stream || !HTTPS_RE.test(stream.url)))) {
        return { ok: false, code: 'invalid_content', ms: Date.now() - started };
      }
      const nowMs = (d.now ?? Date.now)();
      const autoOffAt = active ? new Date(nowMs + Math.round(clampLiveHours(o.autoOffHours) * 3_600_000)).toISOString() : null;
      const saved = d.store.save({
        ...clean,
        liveStream: { ...(stream ?? { url: '' }), active, autoOffAt },
      });
      d.publisher.markLocalChanged();
      d.recordAudit('site.content_save', [], active ? 'live on' : 'live off');
      d.onContentChanged?.();
      // audited by the publisher (site.content_publish, with the error code on failure)
      const res = await d.publisher.publish(active ? 'live on' : 'live off');
      return { ...res, content: saved, autoOffAt };
    },
    [IPC.siteContentCheckRemote]: () => d.publisher.checkRemote(),
    // Publish preview: read-only GET of the public content (like checkRemote), nothing is saved or sent.
    [IPC.siteContentRemote]: (): Promise<SiteContentRemoteResult> =>
      d.publisher.fetchRemote ? d.publisher.fetchRemote() : Promise.resolve({ ok: false, code: 'bad_response', ms: 0 }),
    [IPC.siteContentStatus]: () => d.publisher.status(),
  } as Record<string, Handler>;
}

/** Registers the handlers on `ipcMain` (the event argument is dropped). */
export function registerSiteContentIpc(
  ipc: { handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void },
  handlers: Record<string, Handler>,
): void {
  for (const [channel, handler] of Object.entries(handlers)) {
    ipc.handle(channel, (_event, ...args) => handler(...args));
  }
}
