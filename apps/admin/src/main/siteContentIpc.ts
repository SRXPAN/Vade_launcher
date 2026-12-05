import type { AuditAction, SiteContent } from '@vade/protocol';
import type { ProtectedFeature } from '../shared/access';
import { IPC } from '../shared/api';
import type { SiteContentPublisher } from './siteContentPublisher';
import type { SiteContentStore } from './siteContentStore';

export interface SiteContentIpcDeps {
  /** Throws unless the session is in Owner mode (RoleController.requireOwner). */
  requireOwner: (feature: ProtectedFeature) => void;
  recordAudit: (action: AuditAction, targets?: Array<string | number>, details?: string) => void;
  store: Pick<SiteContentStore, 'get' | 'save' | 'hasLocalFile'>;
  publisher: Pick<
    SiteContentPublisher,
    'pull' | 'publish' | 'listVersions' | 'rollback' | 'status' | 'ensureBaseline' | 'checkRemote' | 'markLocalChanged'
  >;
}

type Handler = (...args: unknown[]) => unknown;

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
      return saved;
    },
    [IPC.siteContentPull]: () => {
      d.requireOwner('site.content');
      return d.publisher.pull();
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
      return d.publisher.rollback(Number(id));
    },
    [IPC.siteContentCheckRemote]: () => d.publisher.checkRemote(),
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
