import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSiteContent, defaultTvConfig, MEDIA_MAX_IMAGE_BYTES, type SiteSettings } from '@vade/protocol';
import { MEDIA_LIST_MAX_PAGES, MediaClient } from '../src/main/mediaClient';
import { TvPublisher } from '../src/main/tvPublisher';
import { TvStore } from '../src/main/tvStore';
import { collectMediaUsage } from '../src/shared/mediaUsage';

const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-media-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('MediaClient, TvPublisher R2 offload, TvStore & usage map (task 11)', () => {
  const siteCfg: SiteSettings = {
    enabled: true,
    url: 'https://vade.club/api/club-status',
    token: 'TEST-media-token',
    heartbeatSec: 600,
    debounceSec: 2,
    dailyLimit: 1000,
  };

  it('rejects unsupported signatures and oversized images/videos before uploading', async () => {
    let fetchCalls = 0;
    const client = new MediaClient({
      dataDir: tmp,
      getSiteSettings: () => siteCfg,
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async () => {
        fetchCalls++;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });

    const svgRes = await client.uploadBuffer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'bad.svg');
    expect(svgRes.ok).toBe(false);
    expect(svgRes.error).toMatch(/Непідтримуваний/i);

    const bigPng = Buffer.alloc(MEDIA_MAX_IMAGE_BYTES + 10);
    ONE_BY_ONE_PNG.copy(bigPng, 0, 0, Math.min(ONE_BY_ONE_PNG.length, 12));
    const bigImgRes = await client.uploadBuffer(bigPng, 'big.png');
    expect(bigImgRes.ok).toBe(false);
    expect(bigImgRes.error).toMatch(/2 МБ/);

    // Invalid >30 MB file check on disk
    const hugeVideoPath = path.join(tmp, 'huge.mp4');
    fs.writeFileSync(hugeVideoPath, Buffer.alloc(16));
    fs.truncateSync(hugeVideoPath, 31 * 1024 * 1024);
    const bigVidRes = await client.uploadFile(hugeVideoPath);
    expect(bigVidRes.ok).toBe(false);
    expect(bigVidRes.error).toMatch(/30 МБ/);

    expect(fetchCalls).toBe(0);
  });

  it('deduplicates uploads via SHA-256 hash cache across instances and evicts on delete', async () => {
    const hashPrefix = crypto.createHash('sha256').update(ONE_BY_ONE_PNG).digest('hex').slice(0, 24);
    const expectedKey = `${hashPrefix}.png`;
    let postCalls = 0;
    let deleteCalls = 0;
    let exists = false;

    const fakeFetch = (async (input, init) => {
      const url = String(input);
      if (url === `https://vade.club/media/${expectedKey}` && init?.method === 'HEAD') {
        return new Response(null, { status: exists ? 200 : 404 });
      }
      if (url === 'https://vade.club/api/media' && init?.method === 'POST') {
        postCalls++;
        exists = true;
        return new Response(
          JSON.stringify({
            ok: true,
            deduplicated: false,
            item: {
              key: expectedKey,
              url: `/media/${expectedKey}`,
              contentType: 'image/png',
              kind: 'image',
              size: ONE_BY_ONE_PNG.length,
              uploadedAt: '2026-12-05T12:00:00.000Z',
            },
          }),
          { status: 201 },
        );
      }
      if (url === `https://vade.club/api/media/${expectedKey}` && init?.method === 'DELETE') {
        deleteCalls++;
        exists = false;
        return new Response(JSON.stringify({ ok: true, deleted: expectedKey }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const client1 = new MediaClient({
      dataDir: tmp,
      getSiteSettings: () => siteCfg,
      userAgent: 'Vade-Test/1.0',
      fetchImpl: fakeFetch,
    });

    const first = await client1.uploadBuffer(ONE_BY_ONE_PNG, 'banner.png');
    expect(first.ok).toBe(true);
    expect(first.deduplicated).toBe(false);
    expect(first.item?.url).toBe(`/media/${expectedKey}`);
    expect(postCalls).toBe(1);

    // Same bytes -> served from local SHA-256 cache without network POST
    const second = await client1.uploadBuffer(ONE_BY_ONE_PNG, 'copy.png');
    expect(second.ok).toBe(true);
    expect(second.deduplicated).toBe(true);
    expect(second.item?.url).toBe(`/media/${expectedKey}`);
    expect(postCalls).toBe(1);

    // New MediaClient instance reads persisted media_cache.json
    const client2 = new MediaClient({
      dataDir: tmp,
      getSiteSettings: () => siteCfg,
      userAgent: 'Vade-Test/1.0',
      fetchImpl: fakeFetch,
    });
    const third = await client2.uploadBuffer(ONE_BY_ONE_PNG, 'reloaded.png');
    expect(third.ok).toBe(true);
    expect(third.deduplicated).toBe(true);
    expect(postCalls).toBe(1);

    // Deleting clears cache entry so next upload hits POST /api/media again
    const del = await client2.delete(expectedKey);
    expect(del.ok).toBe(true);
    expect(deleteCalls).toBe(1);

    const fourth = await client2.uploadBuffer(ONE_BY_ONE_PNG, 'reupload.png');
    expect(fourth.ok).toBe(true);
    expect(fourth.deduplicated).toBe(false);
    expect(postCalls).toBe(2);
  });

  it('TvPublisher uploads local tv-assets once to R2 and substitutes /media/… (with 503 fallback), while TvStore preserves /media/…', async () => {
    const tvStore = new TvStore(tmp);
    const dataUri = `data:image/png;base64,${ONE_BY_ONE_PNG.toString('base64')}`;
    const r2VidUrl = '/media/0123456789abcdef01234567.mp4';

    const saved = tvStore.save({
      ...defaultTvConfig(),
      slides: [
        { id: 's1', enabled: true, mode: 'image_only', imageDataUrl: dataUri },
        { id: 's2', enabled: true, mode: 'image_only', imageDataUrl: r2VidUrl },
      ],
      qrCards: [
        {
          id: 'q-public',
          enabled: true,
          label: 'Instagram',
          qrSource: 'generate',
          qrText: 'https://instagram.com/vade',
          bgType: 'image',
          bgColor: '#161b26',
          bgImageDataUrl: dataUri,
          scope: 'public',
        },
        {
          id: 'q-wifi',
          enabled: true,
          label: 'Wi-Fi',
          qrSource: 'generate',
          qrText: 'WIFI:T:WPA;S:VADE;P:secret;;',
          bgType: 'image',
          bgColor: '#161b26',
          bgImageDataUrl: dataUri,
          scope: 'lan',
        },
      ],
    });
    expect(saved.slides[1].imageDataUrl).toBe(r2VidUrl);
    expect(tvStore.reloadFromDisk().slides[1].imageDataUrl).toBe(r2VidUrl);
    expect(tvStore.getLocalServedConfig().slides[1].imageDataUrl).toBe(r2VidUrl);

    let mediaUploadCalls = 0;
    let postedTvPayload: Record<string, unknown> = {};
    let r2Down = false;

    const mediaClient = new MediaClient({
      dataDir: tmp,
      getSiteSettings: () => siteCfg,
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async (_input, init) => {
        if (init?.method === 'HEAD') return new Response(null, { status: 200 });
        if (r2Down) return new Response(JSON.stringify({ ok: false, error: 'Media storage unavailable' }), { status: 503 });
        mediaUploadCalls++;
        const hash = crypto.createHash('sha256').update(Buffer.from(init?.body as Uint8Array)).digest('hex').slice(0, 24);
        const key = `${hash}.png`;
        return new Response(
          JSON.stringify({
            ok: true,
            deduplicated: false,
            item: { key, url: `/media/${key}`, contentType: 'image/png', kind: 'image', size: ONE_BY_ONE_PNG.length, uploadedAt: '2026-12-05T12:00:00.000Z' },
          }),
          { status: 201 },
        );
      }) as typeof fetch,
    });

    const pub = new TvPublisher({
      getSiteSettings: () => siteCfg,
      getHydratedConfig: () => tvStore.getHydratedConfig(),
      uploadMedia: (bytes, hint) => mediaClient.uploadBuffer(bytes, hint),
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async (_input, init) => {
        postedTvPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });

    const res = await pub.publish('manual');
    expect(res.ok).toBe(true);
    // Slide 1 + public QR background share the same PNG -> uploaded to R2 once!
    // LAN-only Wi-Fi QR card was stripped by toPublicTvConfig so never uploaded.
    expect(mediaUploadCalls).toBe(1);
    const slides = (postedTvPayload.slides ?? []) as Array<{ imageDataUrl: string }>;
    const qrCards = (postedTvPayload.qrCards ?? []) as Array<{ bgImageDataUrl?: string }>;
    expect(slides[0].imageDataUrl).toMatch(/^\/media\/[a-f0-9]{24}\.png$/);
    expect(slides[1].imageDataUrl).toBe(r2VidUrl);
    expect(qrCards[0].bgImageDataUrl).toBe(slides[0].imageDataUrl);

    // Clear cache and simulate 503 R2 unavailable -> gracefully falls back to base64
    fs.rmSync(mediaClient.cacheFile, { force: true });
    const mediaClientNoCache = new MediaClient({
      dataDir: path.join(tmp, 'empty-cache'),
      getSiteSettings: () => siteCfg,
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async () => new Response('{"ok":false}', { status: 503 })) as typeof fetch,
    });
    const pubFallback = new TvPublisher({
      getSiteSettings: () => siteCfg,
      getHydratedConfig: () => tvStore.getHydratedConfig(),
      uploadMedia: (bytes, hint) => mediaClientNoCache.uploadBuffer(bytes, hint),
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async (_input, init) => {
        postedTvPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });
    r2Down = true;
    const resFallback = await pubFallback.publish('manual');
    expect(resFallback.ok).toBe(true);
    expect(((postedTvPayload.slides ?? []) as Array<{ imageDataUrl: string }>)[0].imageDataUrl).toBe(dataUri);
  });

  it('a hash-cache hit whose /media/ file is gone (404) is uploaded again instead of publishing a dead URL', async () => {
    const hashPrefix = crypto.createHash('sha256').update(ONE_BY_ONE_PNG).digest('hex').slice(0, 24);
    const key = `${hashPrefix}.png`;
    let posts = 0;
    let heads = 0;
    let exists = false;
    const fetchImpl = (async (input, init) => {
      const url = String(input);
      if (init?.method === 'HEAD' && url === `https://vade.club/media/${key}`) {
        heads++;
        return new Response(null, { status: exists ? 200 : 404 });
      }
      if (init?.method === 'POST' && url === 'https://vade.club/api/media') {
        posts++;
        exists = true;
        return new Response(
          JSON.stringify({
            ok: true,
            item: { key, url: `/media/${key}`, contentType: 'image/png', kind: 'image', size: 68, uploadedAt: '2026-12-05T12:00:00.000Z' },
          }),
          { status: 201 },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const first = new MediaClient({ dataDir: tmp, getSiteSettings: () => siteCfg, userAgent: 'Vade-Test/1.0', fetchImpl });
    expect((await first.uploadBuffer(ONE_BY_ONE_PNG, 'a.png')).ok).toBe(true);
    expect(posts).toBe(1);

    // Someone deleted the file on the site (another PC, the R2 dashboard...).
    exists = false;
    const second = new MediaClient({ dataDir: tmp, getSiteSettings: () => siteCfg, userAgent: 'Vade-Test/1.0', fetchImpl });
    const res = await second.uploadBuffer(ONE_BY_ONE_PNG, 'a.png');
    expect(res).toMatchObject({ ok: true, deduplicated: false, item: { url: `/media/${key}` } });
    expect(heads).toBe(1);
    expect(posts).toBe(2);

    // Network trouble on the check keeps the cache entry (no extra upload).
    const third = new MediaClient({
      dataDir: tmp,
      getSiteSettings: () => siteCfg,
      userAgent: 'Vade-Test/1.0',
      fetchImpl: (async (input, init) => {
        if (init?.method === 'HEAD') throw new Error('offline');
        return fetchImpl(input, init);
      }) as typeof fetch,
    });
    expect(await third.uploadBuffer(ONE_BY_ONE_PNG, 'a.png')).toMatchObject({ ok: true, deduplicated: true });
    expect(posts).toBe(2);
  });

  it('list() follows the site cursor until truncated is false (capped)', async () => {
    const item = (i: number) => ({
      key: `${i.toString(16).padStart(24, '0')}.webp`,
      contentType: 'image/webp',
      size: 10,
      uploadedAt: '2026-12-05T12:00:00.000Z',
    });
    const urls: string[] = [];
    const pages = (total: number) =>
      (async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        urls.push(url.toString());
        const page = Number(url.searchParams.get('cursor')?.replace('c', '') ?? '0');
        const more = page + 1 < total;
        return new Response(
          JSON.stringify({ ok: true, items: [item(page * 2), item(page * 2 + 1)], truncated: more, cursor: more ? `c${page + 1}` : null }),
          { status: 200 },
        );
      }) as typeof fetch;

    const client = new MediaClient({ dataDir: tmp, getSiteSettings: () => siteCfg, userAgent: 'Vade-Test/1.0', fetchImpl: pages(3) });
    const res = await client.list();
    expect(res.ok).toBe(true);
    expect(res.items).toHaveLength(6);
    expect(res.truncated).toBeUndefined();
    expect(urls).toEqual([
      'https://vade.club/api/media',
      'https://vade.club/api/media?cursor=c1',
      'https://vade.club/api/media?cursor=c2',
    ]);

    urls.length = 0;
    const endless = new MediaClient({ dataDir: tmp, getSiteSettings: () => siteCfg, userAgent: 'Vade-Test/1.0', fetchImpl: pages(1000) });
    const capped = await endless.list();
    expect(capped.ok).toBe(true);
    expect(urls).toHaveLength(MEDIA_LIST_MAX_PAGES);
    expect(capped.items).toHaveLength(MEDIA_LIST_MAX_PAGES * 2);
    expect(capped.truncated).toBe(true);
  });

  it('collectMediaUsage maps /media/… across TV slides, QR cards, and SiteContent gallery', () => {
    const k1 = '0123456789abcdef01234567.webp';
    const k2 = 'fedcba9876543210fedcba98.mp4';
    const usage = collectMediaUsage(
      {
        ...defaultTvConfig(),
        slides: [
          { id: 's1', enabled: true, mode: 'image_only', imageDataUrl: `/media/${k1}`, title: 'Main Banner' },
          { id: 's2', enabled: true, mode: 'image_only', imageDataUrl: `/media/${k2}` },
        ],
        qrCards: [
          {
            id: 'q1',
            enabled: true,
            label: 'Club IG',
            qrSource: 'upload',
            qrImageDataUrl: `/media/${k1}`,
            bgType: 'color',
            bgColor: '#161b26',
          },
        ],
      },
      {
        ...defaultSiteContent(),
        gallery: [{ src: `/media/${k2}`, caption: { pl: 'Sala', uk: 'Зал' } }],
      },
    );

    expect(usage[k1]).toEqual([
      { area: 'tv-slide', index: 1, label: 'Main Banner' },
      { area: 'tv-qr', index: 1, label: 'Club IG' },
    ]);
    expect(usage[k2]).toEqual([
      { area: 'tv-slide', index: 2 },
      { area: 'site-gallery', index: 1, label: 'Sala' },
    ]);
  });
});
