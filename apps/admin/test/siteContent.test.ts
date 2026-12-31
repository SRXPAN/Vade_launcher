import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultMapLayout,
  defaultSiteContent,
  MAX_SITE_CONTENT_BYTES,
  type SiteContent,
  type SiteSettings,
} from '@vade/protocol';
import {
  buildBackupEntries,
  validateAndImportBackupZip,
  writeBackupZip,
  type BackupStoreLike,
} from '../src/main/backup';
import { clampLiveHours, createSiteContentIpcHandlers } from '../src/main/siteContentIpc';
import { SiteContentPublisher, siteContentAuditDetails } from '../src/main/siteContentPublisher';
import { SiteContentStore } from '../src/main/siteContentStore';
import { AdminStore } from '../src/main/store';
import { readZipFile, writeZipFile } from '../src/main/zip';
import { RoleController } from '../src/shared/access';
import {
  IPC,
  type SiteContentLiveResult,
  type SiteContentPublishResult, type SiteContentRollbackResult, type SiteContentStatus } from '../src/shared/api';
import { translate } from '../src/renderer/i18n';
import {
  buildPromoTvSlide,
  formatPromoDateWindow,
  upcomingExceptions,
  warsawDateKey,
  computeStreamAutoOffIso,
  countSectionMissingTranslations,
  getMissingLangs,
  isoToWarsawInput,
  mergeClubGames,
  moveListItem,
  resolveClubGameNames,
  warsawInputToIso,
} from '../src/renderer/siteContent/helpers';

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-site-content-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** A store that has already been pulled from the site once (publishing allowed). */
const BASELINE = '2026-12-01T10:00:00.000Z';
const baselined = { getBaselinePulledAt: () => BASELINE };

function makeSite(over: Partial<SiteSettings> = {}): SiteSettings {
  return {
    enabled: true,
    url: 'https://club.vade.gg/api/club-status',
    token: '  TEST-admin-token  ',
    heartbeatSec: 600,
    debounceSec: 2,
    dailyLimit: 900,
    ...over,
  };
}

describe('SiteContentStore', () => {
  it('initializes defaults, saves atomically with .bak, and recovers from .bak on corruption', () => {
    const store = new SiteContentStore(tmp);
    expect(store.contentFile).toBe(path.join(tmp, 'site_content.json'));
    expect(fs.existsSync(store.contentFile)).toBe(false);
    expect(store.get()).toEqual(defaultSiteContent());

    const first = store.save({
      ...defaultSiteContent(),
      games: ['CS2', 'Valorant'],
      booking: { url: 'tel:+48515588475', title: 'Book' },
    });
    expect(first.games).toEqual(['CS2', 'Valorant']);
    expect(fs.existsSync(store.contentFile)).toBe(true);
    expect(fs.existsSync(`${store.contentFile}.bak`)).toBe(false);

    const second = store.save({
      ...first,
      games: ['Dota 2'],
    });
    expect(second.games).toEqual(['Dota 2']);
    expect(fs.existsSync(`${store.contentFile}.bak`)).toBe(true);

    // Corrupt main file -> reloadFromDisk() recovers previous valid .bak
    fs.writeFileSync(store.contentFile, '{not-valid-json', 'utf8');
    const recovered = store.reloadFromDisk();
    expect(recovered.games).toEqual(['CS2', 'Valorant']);

    // Mutating returned object does not mutate store state
    recovered.games?.push('Mutated');
    expect(store.get().games).toEqual(['CS2', 'Valorant']);
  });

  it('rejects invalid payloads and payloads exceeding 64 KB', () => {
    const store = new SiteContentStore(tmp);
    expect(() => store.save({ schemaVersion: 2 })).toThrow();
    expect(() => store.save('not-an-object')).toThrow();

    const oversized: SiteContent = {
      ...defaultSiteContent(),
      faq: Array.from({ length: 30 }, (_, i) => ({
        q: `Question ${i} ${'Q'.repeat(180)}`,
        a: {
          pl: 'P'.repeat(1000),
          en: 'E'.repeat(1000),
          uk: 'U'.repeat(1000),
          ru: 'R'.repeat(1000),
        },
      })),
    };
    expect(Buffer.byteLength(JSON.stringify(oversized), 'utf8')).toBeGreaterThan(MAX_SITE_CONTENT_BYTES);
    expect(() => store.save(oversized)).toThrow();
  });
});

describe('SiteContentPublisher', () => {
  it('pull() merges content.default.json and /api/site-content and saves to store', async () => {
    const store = new SiteContentStore(tmp);
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const statuses: SiteContentStatus[] = [];

    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      fetchImpl: async (input, init) => {
        const url = String(input);
        calls.push({ url, init: init ?? {} });
        if (url.endsWith('/content.default.json')) {
          return new Response(
            JSON.stringify({
              schemaVersion: 1,
              hours: { mon: '12:00-00:00', fri: '12:00-06:00', exceptions: [] },
              games: ['CS2', 'Valorant'],
              booking: { url: 'tel:+48515588475', title: { pl: 'Zarezerwuj', en: 'Book' } },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            updatedAt: 1700000001234,
            hours: { fri: '12:00-07:00' },
            booking: { title: { en: 'Book now' } },
          }),
          { status: 200 },
        );
      },
    });
    publisher.on('status', (s) => statuses.push(s));

    const res = await publisher.pull();
    expect(res.ok).toBe(true);
    expect(res.hasDefaults).toBe(true);
    expect(res.hasRemote).toBe(true);
    expect(res.updatedAt).toBe(1700000001234);
    expect(res.content?.hours).toEqual({ mon: '12:00-00:00', fri: '12:00-07:00', exceptions: [] });
    expect(res.content?.games).toEqual(['CS2', 'Valorant']);
    expect(res.content?.booking).toEqual({
      url: 'tel:+48515588475',
      title: { pl: 'Zarezerwuj', en: 'Book now' },
    });

    expect(store.get().hours?.fri).toBe('12:00-07:00');
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.init.cache).toBe('no-store');
      const headers = c.init.headers as Record<string, string>;
      expect(headers.Authorization).toBeUndefined();
    }

    expect(statuses[0].busy).toBe(true);
    expect(statuses.at(-1)?.busy).toBe(false);
    expect(statuses.at(-1)?.remoteUpdatedAt).toBe(1700000001234);
    expect(statuses.at(-1)?.lastPullAt).toBeTruthy();
    expect(statuses.at(-1)?.lastError).toBeNull();
  });

  it('pull() handles empty remote { updatedAt: 0 } cleanly without losing defaults', async () => {
    const store = new SiteContentStore(tmp);
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      fetchImpl: async (input) => {
        if (String(input).endsWith('/content.default.json')) {
          return new Response(JSON.stringify({ schemaVersion: 1, games: ['CS2', 'Dota 2'] }), { status: 200 });
        }
        return new Response(JSON.stringify({ schemaVersion: 1, updatedAt: 0 }), { status: 200 });
      },
    });

    const res = await publisher.pull();
    expect(res.ok).toBe(true);
    expect(res.updatedAt).toBe(0);
    expect(res.hasDefaults).toBe(true);
    expect(res.hasRemote).toBe(true);
    expect(res.content?.games).toEqual(['CS2', 'Dota 2']);
    expect(publisher.status().remoteUpdatedAt).toBe(0);
  });

  it('publish() sends Bearer token and note, enforces 64 KB limit, and triggers onPublish', async () => {
    const store = new SiteContentStore(tmp);
    store.save({ ...defaultSiteContent(), games: ['CS2'] });
    const audited: Array<{ ok: boolean; note: string }> = [];
    const calls: Array<{ url: string; init: RequestInit }> = [];

    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      onPublish: (r, note) => audited.push({ ok: r.ok, note }),
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), init: init ?? {} });
        return new Response(JSON.stringify({ ok: true, updatedAt: 1700000009999, bytes: 120 }), { status: 200 });
      },
    });

    const res = await publisher.publish('  Updated   games\x07  ');
    expect(res.ok).toBe(true);
    expect(res.url).toBe('https://club.vade.gg/api/site-content');
    expect(res.updatedAt).toBe(1700000009999);
    expect(res.bytes).toBe(120);
    expect(calls).toHaveLength(1);

    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer TEST-admin-token');
    expect(headers['Content-Type']).toBe('application/json');
    const sent = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
    expect(sent.note).toBe('Updated   games');
    expect(sent.games).toEqual(['CS2']);

    expect(audited).toEqual([{ ok: true, note: 'Updated   games' }]);
    expect(publisher.status().lastPublishAt).toBeTruthy();
    expect(publisher.status().remoteUpdatedAt).toBe(1700000009999);

    // Oversized content is rejected before calling fetch
    const hugeContent: SiteContent = {
      ...defaultSiteContent(),
      faq: Array.from({ length: 30 }, (_, i) => ({
        q: `Question ${i}`,
        a: { pl: 'P'.repeat(800), en: 'E'.repeat(800), uk: 'U'.repeat(800) },
      })),
    };
    let fetchCalledForHuge = false;
    const hugePublisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => hugeContent,
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      fetchImpl: async () => {
        fetchCalledForHuge = true;
        return new Response('{}', { status: 200 });
      },
    });
    const overRes = await hugePublisher.publish();
    expect(overRes.ok).toBe(false);
    expect(overRes.bytes).toBeGreaterThan(MAX_SITE_CONTENT_BYTES);
    expect(fetchCalledForHuge).toBe(false);
    expect(hugePublisher.status().busy).toBe(false);
  });

  it('listVersions() and rollback(id) handle success, onRollback, and transient GET failure', async () => {
    const store = new SiteContentStore(tmp);
    store.save({ ...defaultSiteContent(), games: ['OldGame'] });
    const rollbacks: Array<{ ok: boolean; id: number }> = [];
    let failGet = false;

    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      onRollback: (r, id) => rollbacks.push({ ok: r.ok, id }),
      fetchImpl: async (input, init) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (url.endsWith('/api/site-content/versions')) {
          expect(headers.Authorization).toBe('Bearer TEST-admin-token');
          return new Response(
            JSON.stringify({
              ok: true,
              versions: [{ id: 7, createdAt: 1700000005000, note: 'before edit', bytes: 512 }],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/site-content/rollback')) {
          expect(headers.Authorization).toBe('Bearer TEST-admin-token');
          expect(JSON.parse(String(init?.body))).toEqual({ id: 7 });
          return new Response(
            JSON.stringify({ ok: true, rolledBackTo: 7, updatedAt: 1700000007777, bytes: 512 }),
            { status: 200 },
          );
        }
        if (failGet) {
          throw new Error('temporary network outage');
        }
        if (url.endsWith('/content.default.json')) {
          return new Response(JSON.stringify({ schemaVersion: 1, games: ['DefaultGame'] }), { status: 200 });
        }
        return new Response(JSON.stringify({ schemaVersion: 1, updatedAt: 1700000007777, games: ['RestoredGame'] }), {
          status: 200,
        });
      },
    });

    const versionsRes = await publisher.listVersions();
    expect(versionsRes.ok).toBe(true);
    expect(versionsRes.versions).toEqual([{ id: 7, createdAt: 1700000005000, note: 'before edit', bytes: 512 }]);

    const rbOk = await publisher.rollback(7);
    expect(rbOk.ok).toBe(true);
    expect(rbOk.rolledBackTo).toBe(7);
    expect(rbOk.updatedAt).toBe(1700000007777);
    expect(store.get().games).toEqual(['RestoredGame']);
    expect(rollbacks).toEqual([{ ok: true, id: 7 }]);

    // Even if subsequent GET fails, rollback stays ok: true and lastError stays null
    failGet = true;
    const rbResilient = await publisher.rollback(7);
    expect(rbResilient.ok).toBe(true);
    expect(publisher.status().lastError).toBeNull();
    expect(publisher.status().busy).toBe(false);
  });

  it('handles missing URL, HTTP errors, network failures, and resets busy in finally', async () => {
    const store = new SiteContentStore(tmp);
    const noUrlPub = new SiteContentPublisher({
      getSiteSettings: () => makeSite({ url: '' }),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
    });

    expect((await noUrlPub.pull()).ok).toBe(false);
    expect((await noUrlPub.publish()).ok).toBe(false);
    expect((await noUrlPub.listVersions()).ok).toBe(false);
    expect((await noUrlPub.rollback(1)).ok).toBe(false);
    expect(noUrlPub.status().busy).toBe(false);

    const errPub = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: () => {
        throw new Error('disk full');
      },
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      fetchImpl: async () => new Response(JSON.stringify({ ok: false, message: 'Forbidden' }), { status: 403 }),
    });

    const pullFail = await errPub.pull();
    expect(pullFail.ok).toBe(false);
    expect(pullFail.error).toContain('403');
    expect(errPub.status().busy).toBe(false);

    const pubFail = await errPub.publish();
    expect(pubFail.ok).toBe(false);
    expect(pubFail.error).toBe('Forbidden');
    expect(errPub.status().busy).toBe(false);

    const rbBadId = await errPub.rollback(0);
    expect(rbBadId.ok).toBe(false);
    expect(errPub.status().busy).toBe(false);
  });

  it('preserves store on partial pull() failure, rejects non-object proxy responses, and serializes concurrent calls', async () => {
    const store = new SiteContentStore(tmp);
    store.save({ ...defaultSiteContent(), games: ['PreservedGame'] });

    // 1. Partial failure: content.default.json returns 200, /api/site-content returns 500 -> store NOT overwritten
    const partialPub = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      fetchImpl: async (input) => {
        if (String(input).endsWith('/content.default.json')) {
          return new Response(JSON.stringify({ schemaVersion: 1, games: ['DefaultOnly'] }), { status: 200 });
        }
        return new Response('Internal Error', { status: 500 });
      },
    });
    const partialRes = await partialPub.pull();
    expect(partialRes.ok).toBe(false);
    expect(partialRes.error).toContain('500');
    expect(store.get().games).toEqual(['PreservedGame']);
    expect(partialPub.status().lastError).toContain('500');

    // 2. Non-object JSON response (e.g., proxy returning 200 []) fails cleanly on publish and rollback
    const proxyPub = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      fetchImpl: async () => new Response('[]', { status: 200 }),
    });
    const badPubRes = await proxyPub.publish();
    expect(badPubRes.ok).toBe(false);
    expect(badPubRes.error).toBe('Некоректна відповідь сайту');
    const badRbRes = await proxyPub.rollback(1);
    expect(badRbRes.ok).toBe(false);
    expect(badRbRes.error).toBe('Некоректна відповідь сайту');

    // 3. Serialization + note pushing payload just over 64 KB + TimeoutError message
    const seqOrder: string[] = [];
    const seqPub = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      timeoutMs: 2_000,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith('/content.default.json')) {
          await new Promise((r) => setTimeout(r, 20));
          seqOrder.push('pull:default');
          return new Response(JSON.stringify({ schemaVersion: 1, games: ['A'] }), { status: 200 });
        }
        if (url.endsWith('/api/site-content')) {
          seqOrder.push('api');
          return new Response(JSON.stringify({ ok: true, schemaVersion: 1, updatedAt: 100 }), { status: 200 });
        }
        seqOrder.push('versions');
        return new Response(JSON.stringify({ ok: true, versions: [] }), { status: 200 });
      },
    });
    const [rPull, rPublish, rVersions] = await Promise.all([
      seqPub.pull(),
      seqPub.publish('ok'),
      seqPub.listVersions(),
    ]);
    expect(rPull.ok).toBe(true);
    expect(rPublish.ok).toBe(true);
    expect(rVersions.ok).toBe(true);
    expect(seqPub.status().busy).toBe(false);
    expect(seqOrder.indexOf('pull:default')).toBeLessThan(seqOrder.indexOf('versions'));

    // TimeoutError formatting
    const timeoutPub = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      timeoutMs: 3_000,
      fetchImpl: async () => {
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      },
    });
    const toRes = await timeoutPub.publish();
    expect(toRes.ok).toBe(false);
    expect(toRes.error).toContain('3 с');
  });

  it('enforces the Owner role in the real IPC handlers (save, pull, publish, versions, rollback)', async () => {
    const role = new RoleController({
      isPinEnabled: () => true,
      verifyPin: (p) => p === '1234',
      getSessionMin: () => 20,
    });
    const store = new SiteContentStore(tmp);
    const audit: Array<{ action: string; details?: string }> = [];
    let fetches = 0;
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      onPublish: (r, note) => audit.push({ action: 'site.content_publish', details: siteContentAuditDetails(r, note) }),
      onRollback: (r, id) => audit.push({ action: 'site.content_rollback', details: siteContentAuditDetails(r, `v${id}`) }),
      fetchImpl: async (input) => {
        fetches += 1;
        const url = String(input);
        if (url.endsWith('/api/site-content/versions')) return new Response(JSON.stringify({ ok: true, versions: [] }), { status: 200 });
        if (url.endsWith('/api/site-content/rollback')) return new Response(JSON.stringify({ ok: true, rolledBackTo: 3 }), { status: 200 });
        if (url.endsWith('/api/site-content')) return new Response(JSON.stringify({ ok: true, schemaVersion: 1, updatedAt: 5 }), { status: 200 });
        return new Response(JSON.stringify({ schemaVersion: 1, games: ['CS2'] }), { status: 200 });
      },
    });
    const handlers = createSiteContentIpcHandlers({
      requireOwner: (feature) => role.requireOwner(feature),
      recordAudit: (action, _targets, details) => audit.push({ action, details }),
      store,
      publisher,
    });
    const content = { ...defaultSiteContent(), games: ['Dota 2'] };
    const writes: Array<[string, unknown[]]> = [
      [IPC.siteContentSave, [content]],
      [IPC.siteContentPull, []],
      [IPC.siteContentPublish, ['note']],
      [IPC.siteContentVersions, []],
      [IPC.siteContentRollback, [3]],
    ];

    // Operator: every write handler throws before touching the store or the network
    for (const [channel, args] of writes) {
      expect(() => handlers[channel](...args), channel).toThrow();
    }
    expect(fetches).toBe(0);
    expect(store.hasLocalFile()).toBe(false);
    expect(audit).toEqual([]);
    // Reading the status stays available to operators
    expect((handlers[IPC.siteContentStatus]() as SiteContentStatus).busy).toBe(false);

    // Owner: the same handlers run and are audited
    expect(role.unlock('1234').ok).toBe(true);
    for (const [channel, args] of writes) {
      const res = (await handlers[channel](...args)) as { ok?: boolean };
      if (channel !== IPC.siteContentSave) expect(res.ok, channel).toBe(true);
    }
    expect(audit.map((e) => e.action)).toEqual(['site.content_save', 'site.content_publish', 'site.content_rollback']);
    expect(audit[1].details).toBe('ok note');
    expect(audit[2].details).toBe('ok v3');
  });

  it('a fresh store refuses to publish with needs_pull until a successful pull (persisted baselinePulledAt)', async () => {
    const store = new SiteContentStore(tmp);
    const published: SiteContentPublishResult[] = [];
    let posts = 0;
    let pullOk = false;
    const make = (s: SiteContentStore) =>
      new SiteContentPublisher({
        getSiteSettings: () => makeSite(),
        getContent: () => s.get(),
        saveContent: (c) => s.save(c),
        userAgent: 'VadeLauncher/0.6.0',
        getBaselinePulledAt: () => s.getBaselinePulledAt(),
        setBaselinePulledAt: (iso) => s.setBaselinePulledAt(iso),
        onPublish: (r) => published.push(r),
        fetchImpl: async (input, init) => {
          if (init?.method === 'POST') {
            posts += 1;
            return new Response(JSON.stringify({ ok: true, updatedAt: 9 }), { status: 200 });
          }
          if (!pullOk) return new Response('down', { status: 503 });
          if (String(input).endsWith('/content.default.json')) {
            return new Response(JSON.stringify({ schemaVersion: 1, games: ['CS2'], faq: [{ q: 'Q?', a: 'A' }] }), { status: 200 });
          }
          return new Response(JSON.stringify({ schemaVersion: 1, updatedAt: 7, booking: { url: 'https://vade.pl/book' } }), { status: 200 });
        },
      });
    const publisher = make(store);

    expect(store.getBaselinePulledAt()).toBeNull();
    expect(publisher.status().baselinePulledAt).toBeNull();
    const refused = await publisher.publish('first');
    expect(refused).toMatchObject({ ok: false, code: 'needs_pull' });
    expect(posts).toBe(0);
    expect(published.map((r) => r.code)).toEqual(['needs_pull']);
    expect(siteContentAuditDetails(refused, 'first')).toBe('fail code=needs_pull first');

    // A failed pull does not unlock publishing
    expect((await publisher.pull()).ok).toBe(false);
    expect((await publisher.publish()).code).toBe('needs_pull');
    expect(posts).toBe(0);

    pullOk = true;
    const pulled = await publisher.pull();
    expect(pulled.ok).toBe(true);
    const baseline = store.getBaselinePulledAt();
    expect(baseline).toBeTruthy();
    expect(publisher.status().baselinePulledAt).toBe(baseline);
    expect(store.get().faq).toHaveLength(1);

    const ok = await publisher.publish('second');
    expect(ok.ok).toBe(true);
    expect(posts).toBe(1);

    // Persisted: a new store/publisher (app restart) can publish without pulling again; the first time stays
    const reopened = new SiteContentStore(tmp);
    expect(reopened.getBaselinePulledAt()).toBe(baseline);
    reopened.setBaselinePulledAt('2030-01-01T00:00:00.000Z');
    expect(reopened.getBaselinePulledAt()).toBe(baseline);
    expect((await make(reopened).publish()).ok).toBe(true);
  });

  it('opening the tab pulls the live content when site_content.json is missing, and only then', async () => {
    const store = new SiteContentStore(tmp);
    const urls: string[] = [];
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      getBaselinePulledAt: () => store.getBaselinePulledAt(),
      setBaselinePulledAt: (iso) => store.setBaselinePulledAt(iso),
      fetchImpl: async (input) => {
        urls.push(String(input));
        if (String(input).endsWith('/content.default.json')) {
          return new Response(JSON.stringify({ schemaVersion: 1, games: ['LiveGame'] }), { status: 200 });
        }
        return new Response(JSON.stringify({ schemaVersion: 1, updatedAt: 3 }), { status: 200 });
      },
    });
    const role = new RoleController({ isPinEnabled: () => true, verifyPin: () => false, getSessionMin: () => 20 });
    const handlers = createSiteContentIpcHandlers({
      requireOwner: (feature) => role.requireOwner(feature),
      recordAudit: () => undefined,
      store,
      publisher,
    });

    const first = (await handlers[IPC.siteContentGet]()) as SiteContent;
    expect(first.games).toEqual(['LiveGame']);
    expect(urls).toHaveLength(2);
    expect(store.hasLocalFile()).toBe(true);
    expect(store.getBaselinePulledAt()).toBeTruthy();

    await handlers[IPC.siteContentGet]();
    expect(urls).toHaveLength(2);
  });

  it('prices of several hours survive a website that does not store them, except for a rollback', async () => {
    const store = new SiteContentStore(tmp);
    const zones = (price: number, blocks?: Array<{ h: number; price: number }>) => [{ name: 'Standard', rates: [{ days: 'Pn – Czw', price, ...(blocks ? { blocks } : {}) }] }];
    store.save({ ...defaultSiteContent(), zones: zones(16, [{ h: 3, price: 39 }]) });
    let sitePrice = 16;
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      fetchImpl: async (input) => {
        if (String(input).endsWith('/rollback')) return new Response(JSON.stringify({ ok: true, rolledBackTo: 4 }), { status: 200 });
        const api = !String(input).endsWith('/content.default.json');
        return new Response(JSON.stringify({ ...defaultSiteContent(), ...(api ? { zones: zones(sitePrice), updatedAt: 5 } : {}) }), { status: 200 });
      },
    });
    expect((await publisher.checkRemote()).syncState).toBe('synced');
    sitePrice = 17;
    expect((await publisher.checkRemote()).syncState).toBe('outdated');
    await publisher.pull();
    expect(store.get().zones?.[0].rates?.[0]).toMatchObject({ price: 17, blocks: [{ h: 3, price: 39 }] });
    expect((await publisher.rollback(4)).ok).toBe(true);
    expect(store.get().zones?.[0].rates?.[0]).not.toHaveProperty('blocks');
  });

  it('audits publish and rollback failures with their error code', async () => {
    const store = new SiteContentStore(tmp);
    const details: string[] = [];
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      onPublish: (r: SiteContentPublishResult, note) => details.push(siteContentAuditDetails(r, note)),
      onRollback: (r: SiteContentRollbackResult, id) => details.push(siteContentAuditDetails(r, `v${id}`)),
      fetchImpl: async (input) => {
        if (String(input).endsWith('/rollback')) {
          const err = new Error('Timed out');
          err.name = 'TimeoutError';
          throw err;
        }
        return new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), { status: 401 });
      },
    });
    expect((await publisher.publish('n')).code).toBe('http_401');
    expect((await publisher.rollback(4)).code).toBe('timeout');
    expect((await publisher.rollback(0)).code).toBe('invalid_id');
    const noUrl = new SiteContentPublisher({
      getSiteSettings: () => makeSite({ url: '' }),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      ...baselined,
      onPublish: (r, note) => details.push(siteContentAuditDetails(r, note)),
    });
    await noUrl.publish();
    expect(details).toEqual(['fail code=http_401 n', 'fail code=timeout v4', 'fail code=invalid_id v0', 'fail code=no_site_url']);
  });
});

describe('Backup integration with site_content.json', () => {
  function makeBackupStore(dir: string): BackupStoreLike & { siteContentReloads: number } {
    const admin = new AdminStore(dir);
    const s = structuredClone(admin.settings);
    s.security.clubKey = 'club-secret-key-0123456789abcdef';
    admin.settings = s;
    fs.writeFileSync(admin.settingsFile, JSON.stringify(s, null, 2));
    admin.pcs = [{ id: 1, ip: '192.0.2.101', mac: '02:00:00:00:00:01', zone: 'Regular' }];
    fs.writeFileSync(admin.pcsFile, JSON.stringify(admin.pcs, null, 2));
    admin.saveMapLayout(defaultMapLayout());

    return {
      dir: admin.dir,
      settings: admin.settings,
      pcs: admin.pcs,
      mapLayout: admin.mapLayout,
      settingsFile: admin.settingsFile,
      pcsFile: admin.pcsFile,
      mapFile: admin.mapFile,
      siteContentReloads: 0,
      reloadFromDisk() {
        const r = new AdminStore(this.dir);
        this.settings = r.settings;
        this.pcs = r.pcs;
        this.mapLayout = r.mapLayout;
      },
      siteContentReloadFromDisk() {
        this.siteContentReloads++;
      },
    };
  }

  it('packs, validates, restores site_content.json and calls siteContentReloadFromDisk()', async () => {
    const srcDir = path.join(tmp, 'src');
    const dstDir = path.join(tmp, 'dst');
    const srcStore = makeBackupStore(srcDir);
    const srcContent = new SiteContentStore(srcDir);
    srcContent.save({
      ...defaultSiteContent(),
      games: ['CS2', 'Fortnite'],
      booking: { url: 'https://vade.club/book', title: 'Book now' },
    });

    const zipPath = path.join(tmp, 'with-site-content.zip');
    await writeBackupZip(zipPath, srcStore, '0.6.0');
    const entries = await readZipFile(zipPath);
    expect(entries.has('site_content.json')).toBe(true);
    const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8')) as { files: string[] };
    expect(manifest.files).toContain('site_content.json');

    const dstStore = makeBackupStore(dstDir);
    const dstContent = new SiteContentStore(dstDir);
    dstContent.save({ ...defaultSiteContent(), games: ['OldGame'] });

    const res = await validateAndImportBackupZip(zipPath, dstStore);
    expect(dstStore.siteContentReloads).toBe(1);
    const restored = JSON.parse(fs.readFileSync(path.join(dstDir, 'site_content.json'), 'utf8')) as SiteContent;
    expect(restored.games).toEqual(['CS2', 'Fortnite']);
    expect(restored.booking?.url).toBe('https://vade.club/book');

    // Pre-import safety copy has old site_content.json
    const preContent = JSON.parse(fs.readFileSync(path.join(res.preBackupDir, 'site_content.json'), 'utf8')) as SiteContent;
    expect(preContent.games).toEqual(['OldGame']);
  });

  it('rejects invalid site_content.json inside backup ZIP without modifying disk', async () => {
    const dstDir = path.join(tmp, 'bad-dst');
    const dstStore = makeBackupStore(dstDir);
    const dstContent = new SiteContentStore(dstDir);
    dstContent.save({ ...defaultSiteContent(), games: ['KeepMe'] });
    const beforeRaw = fs.readFileSync(dstContent.contentFile, 'utf8');

    const baseEntries = buildBackupEntries(dstStore, '0.6.0').filter((e) => e.name !== 'site_content.json');
    const badZip = path.join(tmp, 'bad-site-content.zip');
    await writeZipFile(badZip, [
      ...baseEntries,
      { name: 'site_content.json', data: JSON.stringify({ schemaVersion: 99 }) },
    ]);

    await expect(validateAndImportBackupZip(badZip, dstStore)).rejects.toThrow(/site_content\.json/);
    expect(dstStore.siteContentReloads).toBe(0);
    expect(fs.readFileSync(dstContent.contentFile, 'utf8')).toBe(beforeRaw);
  });

  it('rejects oversized (>64 KB) site_content.json in backup ZIP and preserves existing file on legacy ZIP without site_content.json', async () => {
    const dstDir = path.join(tmp, 'legacy-dst');
    const dstStore = makeBackupStore(dstDir);
    const dstContent = new SiteContentStore(dstDir);
    dstContent.save({ ...defaultSiteContent(), games: ['KeepExistingContent'] });

    const baseEntries = buildBackupEntries(dstStore, '0.6.0').filter((e) => e.name !== 'site_content.json');

    // Oversized valid-structure site_content.json (> 64 KB) must fail backup validation
    const hugeContent: SiteContent = {
      ...defaultSiteContent(),
      faq: Array.from({ length: 30 }, (_, i) => ({
        q: `Question ${i}`,
        a: { pl: 'P'.repeat(1000), en: 'E'.repeat(1000), uk: 'U'.repeat(1000) },
      })),
    };
    const hugeZip = path.join(tmp, 'huge-site-content.zip');
    await writeZipFile(hugeZip, [...baseEntries, { name: 'site_content.json', data: JSON.stringify(hugeContent) }]);
    await expect(validateAndImportBackupZip(hugeZip, dstStore)).rejects.toThrow(/64 КБ/);

    // Legacy backup ZIP without site_content.json restores cleanly and keeps existing site_content.json
    const legacyZip = path.join(tmp, 'legacy-no-site-content.zip');
    await writeZipFile(legacyZip, baseEntries);
    await validateAndImportBackupZip(legacyZip, dstStore);
    const kept = JSON.parse(fs.readFileSync(dstContent.contentFile, 'utf8')) as SiteContent;
    expect(kept.games).toEqual(['KeepExistingContent']);
  });
});

describe('SiteContentPublisher remote sync state & renderer helpers (task 10)', () => {
  const siteCfg: SiteSettings = {
    enabled: true,
    url: 'https://vade.club/api/club-status',
    token: 'vade-secret',
    heartbeatSec: 600,
    debounceSec: 2,
    dailyLimit: 1000,
  };

  it('checkRemote() compares merged remote against local store and updates syncState without overwriting disk', async () => {
    const store = new SiteContentStore(tmp);
    const localDoc: SiteContent = {
      ...defaultSiteContent(),
      games: ['CS2', 'Valorant'],
      promoBar: { enabled: true, text: { pl: 'Promo' }, url: 'https://vade.pl', startAt: null, endAt: null },
    };
    store.save(localDoc);

    let remoteMode: 'same' | 'different' | 'down' = 'same';
    let urlEmpty = false;
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => (urlEmpty ? { ...siteCfg, url: '' } : siteCfg),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async (input) => {
        if (remoteMode === 'down') return new Response('down', { status: 503 });
        const url = String(input);
        if (url.endsWith('/content.default.json')) {
          return new Response(JSON.stringify({ ...defaultSiteContent(), games: ['CS2', 'Valorant'] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            updatedAt: 9999,
            promoBar: {
              enabled: true,
              text: { pl: remoteMode === 'same' ? 'Promo' : 'New Promo' },
              url: 'https://vade.pl',
              startAt: null,
              endAt: null,
            },
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    const synced = await publisher.checkRemote();
    expect(synced.syncState).toBe('synced');
    expect(synced.remoteUpdatedAt).toBe(9999);
    expect(synced.checkedAt).toBeTruthy();

    publisher.markLocalChanged();
    expect(publisher.status().syncState).toBe('outdated');

    remoteMode = 'different';
    const outdated = await publisher.checkRemote();
    expect(outdated.syncState).toBe('outdated');
    // Local disk must NOT be overwritten by checkRemote()
    expect(store.get().promoBar?.text).toEqual({ pl: 'Promo' });

    remoteMode = 'down';
    const down = await publisher.checkRemote();
    expect(down.syncState).toBe('unreachable');

    urlEmpty = true;
    const unknown = await publisher.checkRemote();
    expect(unknown.syncState).toBe('unknown');

    publisher.resetRemote();
    expect(publisher.status().syncState).toBe('unknown');
    expect(publisher.status().checkedAt).toBeNull();
  });

  it('pure helpers resolve club games, missing translations, Warsaw datetimes, stream auto-off, and promo TV slide', () => {
    expect(moveListItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b']);

    expect(getMissingLangs('CS2')).toEqual([]);
    expect(getMissingLangs({ pl: 'Start', uk: '', en: 'Start', ru: '' })).toEqual(['uk', 'ru']);
    expect(getMissingLangs({ pl: '', uk: '', en: '', ru: '' }, false)).toEqual([]);
    expect(getMissingLangs({ pl: '', uk: '', en: '', ru: '' }, true)).toEqual(['pl', 'uk', 'en', 'ru']);

    const iso = warsawInputToIso('2026-12-05T12:00');
    expect(iso).toBe('2026-12-05T11:00:00.000Z');
    expect(isoToWarsawInput(iso)).toBe('2026-12-05T12:00');

    expect(computeStreamAutoOffIso(3, 1_700_000_000_000)).toBe(new Date(1_700_000_000_000 + 3 * 3_600_000).toISOString());

    const resolved = resolveClubGameNames(
      [730, 570, 999999],
      [
        {
          pcId: 1,
          ok: true,
          games: [
            { appId: 730, name: 'Counter-Strike 2', libraryPath: 'C:/Steam', sizeOnDiskBytes: 1000 },
            { appId: 999999, name: 'App 999999', libraryPath: 'C:/Steam', sizeOnDiskBytes: 500 },
          ],
        },
        {
          pcId: 2,
          ok: true,
          games: [{ appId: 570, name: 'Dota 2', libraryPath: 'C:/Steam', sizeOnDiskBytes: 1000 }],
        },
      ],
    );
    expect(resolved).toEqual(['Counter-Strike 2', 'Dota 2']);

    const merged = mergeClubGames(['Valorant', 'dota 2'], resolved);
    expect(merged.added).toBe(1);
    expect(merged.next).toEqual(['Valorant', 'dota 2', 'Counter-Strike 2']);

    const slide = buildPromoTvSlide(
      {
        enabled: true,
        text: { pl: 'Noc za 49 zł', uk: 'Ніч за 49 зл' },
        url: 'https://vade.pl/promo',
        startAt: '2026-12-05T12:00',
        endAt: '2026-12-06T06:00',
      },
      ['promo-1'],
      { lang: 'uk', windowWords: tvWords('uk') },
    );
    expect(slide.id.startsWith('promo-')).toBe(true);
    expect(slide.title).toBe('Ніч за 49 зл');
    expect(slide.startAt).toBe('2026-12-05T11:00:00.000Z');
    expect(slide.endAt).toBe('2026-12-06T05:00:00.000Z');
    expect(slide.imageDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const missing = countSectionMissingTranslations({
      schemaVersion: 1,
      promoBar: { enabled: true, text: { pl: 'Promo' }, url: '', startAt: null, endAt: null },
      faq: [{ q: { pl: 'Q', uk: 'Q' }, a: { pl: 'A' } }],
    });
    expect(missing.promo).toBe(3);
    expect(missing.reviewsFaq).toBe(5);
  });
});

/** Window words in a given admin language, as PromoEditor builds them for the TV slide. */
const tvWords = (lang: 'uk' | 'pl' | 'en') => ({
  from: (time: string) => translate(lang, 'siteContent.windowFrom', { time }),
  until: (time: string) => translate(lang, 'siteContent.windowUntil', { time }),
});

describe('Site content texts follow the target language (review 10)', () => {
  it('one-sided promo windows use the TV / UI language words, never hard-coded Ukrainian', () => {
    expect(formatPromoDateWindow('2026-12-24T18:00', null, tvWords('pl'))).toBe('od 24.12 18:00');
    expect(formatPromoDateWindow(null, '2026-12-31T23:59', tvWords('pl'))).toBe('do 31.12 23:59');
    expect(formatPromoDateWindow('2026-12-24T18:00', null, tvWords('en'))).toBe('from 24.12 18:00');
    expect(formatPromoDateWindow(null, '2026-12-31T23:59', tvWords('en'))).toBe('until 31.12 23:59');
    expect(formatPromoDateWindow('2026-12-24T18:00', null, tvWords('uk'))).toBe('від 24.12 18:00');
    expect(formatPromoDateWindow('2026-12-24T18:00', '2026-12-26T06:00', tvWords('en'))).toBe('24.12 18:00 – 26.12 06:00');
    expect(formatPromoDateWindow(null, null, tvWords('en'))).toBe('');

    const slide = buildPromoTvSlide(
      { enabled: true, text: { pl: 'Promo' }, url: '', startAt: '2026-12-24T18:00', endAt: null },
      [],
      { lang: 'pl', windowWords: tvWords('pl') },
    );
    expect(slide.subtitle).toBe('od 24.12 18:00');
    expect(slide.subtitle).not.toMatch(/від|до /);
  });

  it('preview lists only hours exceptions from today (club date) on', () => {
    const now = Date.parse('2026-12-05T22:30:00Z'); // 23:30 in Warsaw, still 5 December
    expect(warsawDateKey(now)).toBe('2026-12-05');
    expect(warsawDateKey(Date.parse('2026-12-05T23:30:00Z'))).toBe('2026-12-06');
    const list = upcomingExceptions(
      [
        { date: '2026-12-31', hours: '12:00-02:00' },
        { date: '2026-12-04', hours: 'closed' },
        { date: '2026-12-05', hours: '12:00-18:00' },
        { date: '2025-12-24', hours: 'closed' },
      ],
      now,
    );
    expect(list.map((e) => e.date)).toEqual(['2026-12-05', '2026-12-31']);
    expect(upcomingExceptions(undefined, now)).toEqual([]);
  });

  it('site content UI keys exist in uk, pl and en', () => {
    const keys = [
      'siteContent.windowFrom',
      'siteContent.windowUntil',
      'siteContent.sizeOfLimitKb',
      'siteContent.sizeKb',
      'siteContent.bookingUrlPlaceholder',
      'siteContent.streamLiveHint',
      'siteContent.liveConfirmText',
      'siteContent.errNeedsPull',
      'siteContent.rollbackDirtyWarn',
    ] as const;
    for (const lang of ['uk', 'pl', 'en'] as const) {
      for (const key of keys) expect(translate(lang, key), `${lang} ${key}`).not.toBe(key);
    }
    expect(translate('en', 'siteContent.sizeKb', { size: '1.5' })).toBe('1.5 KB');
    expect(translate('uk', 'siteContent.sizeKb', { size: '1.5' })).toBe('1.5 КБ');
  });
});

describe('"We are live" saves and publishes in one action (review 10)', () => {
  it('owner-only; computes autoOffAt in main at publish time; refuses needs_pull / non-https before saving', async () => {
    const role = new RoleController({ isPinEnabled: () => true, verifyPin: (p) => p === '1234', getSessionMin: () => 20 });
    const store = new SiteContentStore(tmp);
    let baseline: string | null = null;
    const posted: Array<Record<string, unknown>> = [];
    const audit: string[] = [];
    let nowMs = Date.parse('2026-12-05T18:00:00Z');
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => makeSite(),
      getContent: () => store.get(),
      saveContent: (c) => store.save(c),
      userAgent: 'VadeLauncher/0.6.0',
      getBaselinePulledAt: () => baseline,
      onPublish: (r, note) => audit.push(`publish ${siteContentAuditDetails(r, note)}`),
      fetchImpl: async (_input, init) => {
        posted.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true, updatedAt: 1 }), { status: 200 });
      },
    });
    const handlers = createSiteContentIpcHandlers({
      requireOwner: (feature) => role.requireOwner(feature),
      recordAudit: (action, _t, details) => audit.push(`${action} ${details ?? ''}`.trim()),
      store,
      publisher,
      now: () => nowMs,
    });
    const draft: SiteContent = {
      ...defaultSiteContent(),
      games: ['CS2'],
      liveStream: { active: false, url: 'https://twitch.tv/vade', autoOffAt: null, text: 'Live' },
    };

    await expect(Promise.resolve().then(() => handlers[IPC.siteContentSetLive](draft, { active: true, autoOffHours: 2 }))).rejects.toThrow();
    expect(store.hasLocalFile()).toBe(false);
    expect(role.unlock('1234').ok).toBe(true);

    // Fresh store: refused before anything is saved or sent
    const fresh = (await handlers[IPC.siteContentSetLive](draft, { active: true, autoOffHours: 2 })) as SiteContentLiveResult;
    expect(fresh).toMatchObject({ ok: false, code: 'needs_pull' });
    expect(store.hasLocalFile()).toBe(false);
    expect(posted).toHaveLength(0);

    baseline = '2026-12-01T00:00:00.000Z';
    const noUrl = (await handlers[IPC.siteContentSetLive](
      { ...draft, liveStream: { ...draft.liveStream!, url: 'http://twitch.tv/vade' } },
      { active: true },
    )) as SiteContentLiveResult;
    expect(noUrl).toMatchObject({ ok: false, code: 'invalid_content' });
    expect(posted).toHaveLength(0);

    nowMs = Date.parse('2026-12-05T19:30:00Z');
    const live = (await handlers[IPC.siteContentSetLive](draft, { active: true, autoOffHours: 2 })) as SiteContentLiveResult;
    expect(live.ok).toBe(true);
    expect(live.autoOffAt).toBe('2026-12-05T21:30:00.000Z');
    expect(store.get().liveStream).toMatchObject({ active: true, autoOffAt: '2026-12-05T21:30:00.000Z' });
    expect(store.get().games).toEqual(['CS2']);
    expect(live.content?.liveStream?.active).toBe(true);
    expect(posted).toHaveLength(1);
    expect(posted[0].liveStream).toMatchObject({ active: true, autoOffAt: '2026-12-05T21:30:00.000Z' });

    const off = (await handlers[IPC.siteContentSetLive](live.content, { active: false })) as SiteContentLiveResult;
    expect(off.ok).toBe(true);
    expect(off.autoOffAt).toBeNull();
    expect(posted[1].liveStream).toMatchObject({ active: false, autoOffAt: null });
    expect(audit).toEqual([
      'site.content_save live on',
      'publish ok live on',
      'site.content_save live off',
      'publish ok live off',
    ]);
    expect(clampLiveHours(100)).toBe(48);
    expect(clampLiveHours(0.1)).toBe(0.5);
    expect(clampLiveHours('x')).toBe(4);
  });
});

describe('Site content -> LAN TV screens (task 13)', () => {
  it('notifies LAN TV screens after save, successful pull / rollback and the live switch, never after a failure', async () => {
    let notified = 0;
    let pullOk = true;
    const saved: unknown[] = [];
    const handlers = createSiteContentIpcHandlers({
      requireOwner: () => undefined,
      recordAudit: () => undefined,
      onContentChanged: () => {
        notified += 1;
      },
      store: {
        get: () => defaultSiteContent(),
        save: (c: unknown) => {
          saved.push(c);
          return c as ReturnType<typeof defaultSiteContent>;
        },
        hasLocalFile: () => true,
      },
      publisher: {
        pull: async () => (pullOk ? { ok: true } : { ok: false, error: 'x' }),
        publish: async () => ({ ok: true }),
        listVersions: async () => ({ ok: true, versions: [] }),
        rollback: async () => (pullOk ? { ok: true } : { ok: false, error: 'x' }),
        status: () => ({}),
        ensureBaseline: async () => undefined,
        checkRemote: async () => ({}),
        markLocalChanged: () => undefined,
        baselinePulledAt: () => 1,
      } as never,
    });
    handlers[IPC.siteContentSave](defaultSiteContent());
    expect(notified).toBe(1);
    await handlers[IPC.siteContentPull]();
    await handlers[IPC.siteContentRollback](2);
    expect(notified).toBe(3);
    pullOk = false;
    await handlers[IPC.siteContentPull]();
    await handlers[IPC.siteContentRollback](2);
    await handlers[IPC.siteContentPublish]('note');
    expect(notified).toBe(3);
    const live = { ...defaultSiteContent(), liveStream: { active: false, url: 'https://www.twitch.tv/vade_club' } };
    await handlers[IPC.siteContentSetLive](live, { active: true, autoOffHours: 2 });
    expect(notified).toBe(4);
  });
});
