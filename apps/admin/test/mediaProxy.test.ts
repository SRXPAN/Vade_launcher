import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultMapLayout, type SiteSettings } from '@vade/protocol';
import { MEDIA_NEGATIVE_CACHE_MS, MediaClient } from '../src/main/mediaClient';
import { parseByteRange, TvServer } from '../src/main/tvServer';
import { TvStore } from '../src/main/tvStore';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const PNG_KEY = `${sha(PNG).slice(0, 24)}.png`;
/** Minimal MP4 header (ftyp isom) padded to 4 KB — enough for signature checks and ranges. */
const MP4 = (() => {
  const b = Buffer.alloc(4096, 7);
  b.writeUInt32BE(24, 0);
  b.write('ftypisom', 4, 'ascii');
  return b;
})();
const MP4_KEY = `${sha(MP4).slice(0, 24)}.mp4`;

const siteCfg: SiteSettings = {
  enabled: true,
  url: 'https://vade.example/api/club-status',
  token: 'TEST-proxy-token',
  heartbeatSec: 600,
  debounceSec: 2,
  dailyLimit: 1000,
};

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-media-proxy-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function clientServing(files: Record<string, Uint8Array | ReadableStream<Uint8Array>>, counter = { n: 0 }) {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    counter.n++;
    const m = /\/media\/([^/?]+)$/.exec(String(input));
    const body = m ? files[m[1]] : undefined;
    if (!body) return new Response('Not Found', { status: 404 });
    return new Response(body as BodyInit, { status: 200 });
  }) as typeof fetch;
  return new MediaClient({ dataDir: tmp, getSiteSettings: () => siteCfg, userAgent: 'Vade-Test/1.0', fetchImpl });
}

const blobPath = (key: string) => path.join(tmp, 'media-cache', key);

describe('LAN /media/ proxy (review 11)', () => {
  it('downloads once, verifies signature + sha256 prefix, then serves the local copy', async () => {
    const counter = { n: 0 };
    const client = clientServing({ [PNG_KEY]: PNG }, counter);
    const first = await client.resolveCachedMedia(PNG_KEY);
    expect(first).toMatchObject({ contentType: 'image/png', size: PNG.length });
    expect(fs.readFileSync(blobPath(PNG_KEY))).toEqual(PNG);
    expect(await client.resolveCachedMedia(`/media/${PNG_KEY}`)).toMatchObject({ size: PNG.length });
    expect(counter.n).toBe(1);
  });

  it('refuses bytes whose sha256 does not start with the key and writes nothing to disk', async () => {
    const wrongKey = 'abcdefabcdefabcdefabcdef.png';
    const client = clientServing({ [wrongKey]: PNG });
    expect(await client.resolveCachedMedia(wrongKey)).toBeNull();
    expect(fs.existsSync(blobPath(wrongKey))).toBe(false);
  });

  it('refuses content without a media signature (or with the wrong format for the extension)', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const htmlKey = `${sha(html).slice(0, 24)}.png`;
    const pngAsWebp = `${sha(PNG).slice(0, 24)}.webp`;
    const client = clientServing({ [htmlKey]: html, [pngAsWebp]: PNG });
    expect(await client.resolveCachedMedia(htmlKey)).toBeNull();
    expect(await client.resolveCachedMedia(pngAsWebp)).toBeNull();
    expect(fs.existsSync(blobPath(htmlKey))).toBe(false);
    expect(fs.existsSync(blobPath(pngAsWebp))).toBe(false);
  });

  it('stops reading a stream above 30 MB', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024);
    chunk.set(MP4.subarray(0, 32));
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        pulled++;
        if (pulled > 64) ctrl.close();
        else ctrl.enqueue(chunk);
      },
    });
    const key = 'aaaaaaaaaaaaaaaaaaaaaaaa.mp4';
    const client = clientServing({ [key]: stream });
    expect(await client.resolveCachedMedia(key)).toBeNull();
    expect(pulled).toBeLessThanOrEqual(33);
    expect(fs.existsSync(blobPath(key))).toBe(false);
  });

  it('remembers a 404 for 5 minutes', async () => {
    const counter = { n: 0 };
    const client = clientServing({}, counter);
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    expect(await client.resolveCachedMedia(PNG_KEY)).toBeNull();
    expect(await client.resolveCachedMedia(PNG_KEY)).toBeNull();
    expect(counter.n).toBe(1);
    now += MEDIA_NEGATIVE_CACHE_MS + 1;
    expect(await client.resolveCachedMedia(PNG_KEY)).toBeNull();
    expect(counter.n).toBe(2);
  });

  it('parseByteRange handles open, suffix and unsatisfiable ranges', () => {
    expect(parseByteRange(undefined, 100)).toBeNull();
    expect(parseByteRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseByteRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseByteRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseByteRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
    expect(parseByteRange('bytes=100-', 100)).toBe('invalid');
    expect(parseByteRange('bytes=5-1', 100)).toBe('invalid');
    expect(parseByteRange('items=0-1', 100)).toBeNull();
  });

  it('tvServer /media/ sends nosniff and supports Range for video', async () => {
    const client = clientServing({ [MP4_KEY]: MP4, [PNG_KEY]: PNG });
    const store = new TvStore(tmp);
    store.save({ ...store.getHydratedConfig(), localServerEnabled: true });
    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      resolveRemoteMedia: (key) => client.resolveCachedMedia(key),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });
    await server.start();
    const base = `http://127.0.0.1:${server.status().port}`;
    try {
      const full = await fetch(`${base}/media/${MP4_KEY}`);
      expect(full.status).toBe(200);
      expect(full.headers.get('x-content-type-options')).toBe('nosniff');
      expect(full.headers.get('accept-ranges')).toBe('bytes');
      expect(full.headers.get('content-type')).toBe('video/mp4');
      expect(Buffer.from(await full.arrayBuffer())).toEqual(MP4);

      const part = await fetch(`${base}/media/${MP4_KEY}`, { headers: { Range: 'bytes=100-199' } });
      expect(part.status).toBe(206);
      expect(part.headers.get('content-range')).toBe(`bytes 100-199/${MP4.length}`);
      expect(part.headers.get('x-content-type-options')).toBe('nosniff');
      expect(Buffer.from(await part.arrayBuffer())).toEqual(MP4.subarray(100, 200));

      const bad = await fetch(`${base}/media/${MP4_KEY}`, { headers: { Range: `bytes=${MP4.length}-` } });
      expect(bad.status).toBe(416);
      await bad.arrayBuffer();

      const img = await fetch(`${base}/media/${PNG_KEY}`);
      expect(img.status).toBe(200);
      expect(img.headers.get('x-content-type-options')).toBe('nosniff');
      await img.arrayBuffer();

      const missing = await fetch(`${base}/media/bbbbbbbbbbbbbbbbbbbbbbbb.png`);
      expect(missing.status).toBe(404);
      await missing.arrayBuffer();
    } finally {
      await server.stop();
    }
  });
});
