import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSiteContent, defaultTvConfig, type SiteSettings } from '@vade/protocol';
import { MediaClient } from '../src/main/mediaClient';
import { fetchPublishedConfigTexts, mediaKeysInText, MediaUsageGuard } from '../src/main/mediaUsageGuard';
import { TvStore } from '../src/main/tvStore';
import type { MediaDeleteResult } from '../src/shared/api';

const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const KEY_TV = '0123456789abcdef01234567.webp';
const KEY_SITE = 'fedcba9876543210fedcba98.jpg';
const KEY_FREE = 'aaaaaaaaaaaaaaaaaaaaaaaa.png';

const siteCfg: SiteSettings = {
  enabled: true,
  url: 'https://vade.example/api/club-status',
  token: 'TEST-media-token',
  heartbeatSec: 600,
  debounceSec: 2,
  dailyLimit: 1000,
};

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-media-guard-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function publishedFetch(opts: { tv?: string; site?: string; tvStatus?: number; fail?: boolean }): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    if (opts.fail) throw Object.assign(new Error('down'), { cause: { code: 'ECONNREFUSED' } });
    const url = String(input);
    if (url === 'https://vade.example/api/tv-config') {
      return new Response(opts.tv ?? '', { status: opts.tvStatus ?? (opts.tv === undefined ? 404 : 200) });
    }
    if (url === 'https://vade.example/api/site-content') {
      return new Response(opts.site ?? '{"schemaVersion":1,"updatedAt":0}', { status: 200 });
    }
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
}

function guardWith(fetchImpl: typeof fetch, extra: Partial<ConstructorParameters<typeof MediaUsageGuard>[0]> = {}) {
  return new MediaUsageGuard({
    getLocalTvConfig: () => defaultTvConfig(),
    getLocalSiteContent: () => defaultSiteContent(),
    fetchPublishedTexts: () => fetchPublishedConfigTexts(siteCfg.url, { fetchImpl, userAgent: 'Vade-Test/1.0' }),
    cachedKeyForSha256: () => null,
    ...extra,
  });
}

function recordingDelete() {
  const calls: string[] = [];
  const del = async (key: string): Promise<MediaDeleteResult> => {
    calls.push(key);
    return { ok: true, deleted: key, ms: 0 };
  };
  return { calls, del };
}

describe('media usage guard (review 11: "Delete unused" never deletes media in use)', () => {
  it('finds /media/ keys in raw and escaped JSON text', () => {
    const keys = mediaKeysInText(`{"a":"/media/${KEY_TV}","b":"https:\\/\\/x\\/media\\/${KEY_SITE.toUpperCase()}"}`);
    expect([...keys].sort()).toEqual([KEY_SITE, KEY_TV].sort());
  });

  it('a key used only by the PUBLISHED tv-config is refused with in_use and never deleted', async () => {
    const tv = JSON.stringify({ updatedAt: 1, slides: [{ imageDataUrl: `/media/${KEY_TV}` }], qrCards: [] });
    const guard = guardWith(publishedFetch({ tv }));
    const { calls, del } = recordingDelete();
    const res = await guard.guardedDelete(KEY_TV, del);
    expect(res).toMatchObject({ ok: false, code: 'in_use' });
    expect(calls).toEqual([]);
  });

  it('a key used only by the PUBLISHED site-content is refused', async () => {
    const site = JSON.stringify({ schemaVersion: 2, updatedAt: 5, gallery: [{ src: `/media/${KEY_SITE}` }] });
    const guard = guardWith(publishedFetch({ site }));
    const { calls, del } = recordingDelete();
    expect(await guard.guardedDelete(`/media/${KEY_SITE}`, del)).toMatchObject({ ok: false, code: 'in_use' });
    expect(calls).toEqual([]);
  });

  it('a key that the hash cache maps to a current local TV image (data URI / tv-asset) is refused', async () => {
    const hash = crypto.createHash('sha256').update(ONE_BY_ONE_PNG).digest('hex');
    const key = `${hash.slice(0, 24)}.png`;
    const client = new MediaClient({
      dataDir: tmp,
      getSiteSettings: () => siteCfg,
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            item: { key, url: `/media/${key}`, contentType: 'image/png', kind: 'image', size: 68, uploadedAt: '2026-12-05T12:00:00.000Z' },
          }),
          { status: 201 },
        )) as typeof fetch,
    });
    expect((await client.uploadBuffer(ONE_BY_ONE_PNG, 'slide.png')).ok).toBe(true);

    const tvStore = new TvStore(tmp);
    tvStore.save({
      ...defaultTvConfig(),
      slides: [{ id: 's1', enabled: true, mode: 'image_only', imageDataUrl: `data:image/png;base64,${ONE_BY_ONE_PNG.toString('base64')}` }],
    });

    // Published configs say nothing about it (e.g. not published yet / published as base64).
    const guard = guardWith(publishedFetch({}), {
      getLocalTvConfig: () => tvStore.getHydratedConfig(),
      cachedKeyForSha256: (sha) => client.cachedKeyForSha256(sha),
    });
    const { calls, del } = recordingDelete();
    expect(await guard.guardedDelete(key, del)).toMatchObject({ ok: false, code: 'in_use' });
    expect(calls).toEqual([]);
  });

  it('a key used by the local site content is refused', async () => {
    const guard = guardWith(publishedFetch({}), {
      getLocalSiteContent: () => ({ ...defaultSiteContent(), gallery: [{ src: `/media/${KEY_SITE}` }] }),
    });
    const { calls, del } = recordingDelete();
    expect(await guard.guardedDelete(KEY_SITE, del)).toMatchObject({ ok: false, code: 'in_use' });
    expect(calls).toEqual([]);
  });

  it('refuses with usage_unknown when the published configs cannot be fetched (network / 5xx)', async () => {
    for (const fetchImpl of [publishedFetch({ fail: true }), publishedFetch({ tv: '{}', tvStatus: 503 })]) {
      const guard = guardWith(fetchImpl);
      const { calls, del } = recordingDelete();
      expect(await guard.guardedDelete(KEY_FREE, del)).toMatchObject({ ok: false, code: 'usage_unknown' });
      expect(await guard.usedKeys()).toEqual({ ok: false, code: 'usage_unknown' });
      expect(calls).toEqual([]);
    }
  });

  it('deletes a key that is unused everywhere (404 tv-config = nothing published)', async () => {
    const tv = JSON.stringify({ slides: [{ imageDataUrl: `/media/${KEY_TV}` }] });
    const guard = guardWith(publishedFetch({ tv }));
    const { calls, del } = recordingDelete();
    expect(await guard.guardedDelete(KEY_FREE, del)).toMatchObject({ ok: true, deleted: KEY_FREE });
    expect(calls).toEqual([KEY_FREE]);

    const guard404 = guardWith(publishedFetch({}));
    const used = await guard404.usedKeys();
    expect(used.ok && used.keys.size).toBe(0);
  });
});
