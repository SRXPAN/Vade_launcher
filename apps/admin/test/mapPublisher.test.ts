import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultMapLayout, type MapLayout, type PublicMapLayout, type SiteSettings } from '@vade/protocol';
import { MAP_MAX_BODY_BYTES, MapPublisher, mapPublishAuditDetails, type MapPublisherDeps } from '../src/main/mapPublisher';
import type { MapPublishResult, MapPublishStatus } from '../src/shared/api';

function makeSite(over: Partial<SiteSettings> = {}): SiteSettings {
  return {
    enabled: true,
    url: 'https://club.example.com/api/club-status',
    token: '  secret-admin-token  ',
    heartbeatSec: 600,
    debounceSec: 2,
    dailyLimit: 900,
    ...over,
  };
}

const UA = 'VadeLauncher/0.6.0';
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200, statusText: 'OK' });

function makePublisher(over: Partial<MapPublisherDeps> = {}): MapPublisher {
  return new MapPublisher({
    getSiteSettings: () => makeSite(),
    getMapLayout: () => defaultMapLayout(),
    userAgent: UA,
    fetchImpl: async () => ok(),
    ...over,
  });
}

/** A 70-column map saved before the public 64-column limit. */
function wideMap(pcX: number): MapLayout {
  return {
    ...defaultMapLayout(),
    cols: 70,
    pcs: [
      { id: 1, x: 1, y: 1 },
      { id: 2, x: pcX, y: 2 },
    ],
  };
}

describe('MapPublisher', () => {
  const dirs: string[] = [];
  afterEach(() => {
    vi.useRealTimers();
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it('publishes sanitized MapLayout v1 with Bearer token to derived /api/map-layout URL', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const dirtyLayout = {
      ...defaultMapLayout(),
      pcs: [{ id: 1, x: 2, y: 3, ip: '192.0.2.112', mac: '02:00:00:00:00:88', name: 'VIP-1' }],
    } as unknown as MapLayout;
    const attempts: MapPublishResult[] = [];

    const publisher = makePublisher({
      getMapLayout: () => dirtyLayout,
      onAttempt: (r) => attempts.push(r),
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), init: init ?? {} });
        return ok();
      },
    });

    const emitted: MapPublishStatus[] = [];
    publisher.on('status', (s) => emitted.push(s));

    const res = await publisher.publish();
    expect(res.ok).toBe(true);
    expect(res.trigger).toBe('manual');
    expect(res.url).toBe('https://club.example.com/api/map-layout');
    expect(res.status).toBe(200);
    expect(res.bytes).toBeGreaterThan(0);
    expect(res.warnings).toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://club.example.com/api/map-layout');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['User-Agent']).toBe(UA);
    expect(headers.Authorization).toBe('Bearer secret-admin-token');

    const bodyStr = String(calls[0].init.body);
    expect(bodyStr).not.toContain('192.0.2.112');
    expect(bodyStr).not.toContain('02:00:00:00:00:88');
    expect(bodyStr).not.toContain('VIP-1');
    const parsed = JSON.parse(bodyStr) as PublicMapLayout;
    expect(parsed.version).toBe(1);
    expect(parsed.pcs).toEqual([{ id: 1, x: 2, y: 3 }]);

    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().lastPublishAt).toBeTruthy();
    expect(emitted).toHaveLength(1);

    expect(attempts).toHaveLength(1);
    const details = mapPublishAuditDetails(attempts[0]);
    expect(details).toMatch(/^ok bytes=\d+ trigger=manual$/);
    expect(details).not.toContain('secret-admin-token');
  });

  it('debounces schedulePublish() by 5s, coalesces repeated calls and audits the automatic attempt', async () => {
    vi.useFakeTimers();
    let fetchCount = 0;
    const attempts: MapPublishResult[] = [];
    const publisher = makePublisher({
      onAttempt: (r) => attempts.push(r),
      fetchImpl: async () => {
        fetchCount++;
        return ok();
      },
    });

    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchCount).toBe(0);

    // Re-trigger resets 5s debounce timer
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchCount).toBe(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchCount).toBe(1);
    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().lastResult?.ok).toBe(true);
    expect(attempts.map((r) => r.trigger)).toEqual(['auto']);
    expect(mapPublishAuditDetails(attempts[0])).toMatch(/^ok bytes=\d+ trigger=auto$/);
  });

  it('skips schedulePublish() when site is disabled or URL is invalid and stop() cancels pending timer', async () => {
    vi.useFakeTimers();
    let fetchCount = 0;
    let site = makeSite({ enabled: false });
    const publisher = makePublisher({
      getSiteSettings: () => site,
      fetchImpl: async () => {
        fetchCount++;
        return ok();
      },
    });

    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchCount).toBe(0);

    site = makeSite({ enabled: true, url: 'ftp://invalid.example/api/status' });
    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchCount).toBe(0);

    site = makeSite({ enabled: true });
    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(true);
    publisher.stop();
    expect(publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchCount).toBe(0);
  });

  it('manual publish works while site sync is disabled', async () => {
    let fetchCount = 0;
    const publisher = makePublisher({
      getSiteSettings: () => makeSite({ enabled: false }),
      fetchImpl: async () => {
        fetchCount++;
        return ok();
      },
    });
    expect((await publisher.publish()).ok).toBe(true);
    expect(fetchCount).toBe(1);
  });

  it('rejects payloads exceeding body byte limit without calling fetch', async () => {
    expect(MAP_MAX_BODY_BYTES).toBe(256 * 1024);
    let fetchCalled = false;
    const publisher = makePublisher({
      maxBodyBytes: 500,
      fetchImpl: async () => {
        fetchCalled = true;
        return ok();
      },
    });

    const res = await publisher.publish();
    expect(res.ok).toBe(false);
    expect(res.code).toBe('payload_too_large');
    expect(res.bytes).toBeGreaterThan(500);
    expect(fetchCalled).toBe(false);
  });

  it('returns error codes (not texts) for HTTP errors, missing URLs, timeouts and network errors', async () => {
    const attempts: MapPublishResult[] = [];
    const r401 = await makePublisher({
      onAttempt: (r) => attempts.push(r),
      fetchImpl: async () => new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' }),
    }).publish();
    expect(r401.ok).toBe(false);
    expect(r401.status).toBe(401);
    expect(r401.code).toBe('http_401');
    expect(mapPublishAuditDetails(attempts[0])).toBe('fail code=http_401 trigger=manual');

    const rTimeout = await makePublisher({
      timeoutMs: 5000,
      fetchImpl: async () => {
        const err = new Error('timed out');
        err.name = 'TimeoutError';
        throw err;
      },
    }).publish();
    expect(rTimeout).toMatchObject({ ok: false, code: 'timeout' });

    const rNet = await makePublisher({
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    }).publish();
    expect(rNet).toMatchObject({ ok: false, code: 'network' });

    const rBadUrl = await makePublisher({ getSiteSettings: () => makeSite({ url: '' }) }).publish();
    expect(rBadUrl).toMatchObject({ ok: false, code: 'no_url' });

    for (const r of [r401, rTimeout, rNet, rBadUrl]) expect(r).not.toHaveProperty('error');
  });

  it('publishes a 70-column map shrunk to 64 when the content fits, refuses with map_too_large otherwise', async () => {
    const sent: PublicMapLayout[] = [];
    let layout = wideMap(40);
    const publisher = makePublisher({
      getMapLayout: () => layout,
      fetchImpl: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)) as PublicMapLayout);
        return ok();
      },
    });

    const fits = await publisher.publish();
    expect(fits.ok).toBe(true);
    expect(sent[0].cols).toBe(64);
    expect(sent[0].pcs.map((p) => p.id)).toEqual([1, 2]);

    layout = wideMap(64);
    const tooLarge = await publisher.publish();
    expect(tooLarge).toMatchObject({ ok: false, code: 'map_too_large' });
    expect(sent).toHaveLength(1);
  });

  it('warns with site_status_cap when the map has more than 100 PCs', async () => {
    const big: MapLayout = {
      ...defaultMapLayout(),
      cols: 40,
      rows: 20,
      pcs: Array.from({ length: 101 }, (_, i) => ({ id: i + 1, x: i % 40, y: Math.floor(i / 40) })),
    };
    const attempts: MapPublishResult[] = [];
    const res = await makePublisher({ getMapLayout: () => big, onAttempt: (r) => attempts.push(r) }).publish();
    expect(res.ok).toBe(true);
    expect(res.pcs).toBe(101);
    expect(res.warnings).toEqual(['site_status_cap']);
    expect(mapPublishAuditDetails(attempts[0])).toMatch(/trigger=manual warn=site_status_cap$/);

    const small = await makePublisher().publish();
    expect(small.warnings).toBeUndefined();
  });

  it('retries automatic publishes on network errors and 5xx with 30 s / 2 min / 10 min backoff, max 3 retries', async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    const publisher = makePublisher({
      fetchImpl: async () => {
        times.push(Date.now());
        return new Response('down', { status: 503 });
      },
    });
    const start = Date.now();
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(times).toHaveLength(1);
    expect(publisher.status().retryAt).not.toBeNull();

    await vi.advanceTimersByTimeAsync(30_000);
    expect(times).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(times).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(times).toHaveLength(4);
    expect(publisher.status().retryAt).toBeNull();

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(times).toHaveLength(4);
    expect(times.map((t) => t - start)).toEqual([5_000, 35_000, 155_000, 755_000]);
  });

  it('does not retry 4xx, manual publishes, and a new save replaces pending retries', async () => {
    vi.useFakeTimers();
    let status = 400;
    let calls = 0;
    const publisher = makePublisher({
      fetchImpl: async () => {
        calls++;
        return new Response('', { status });
      },
    });

    // 4xx: no retry
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toBe(1);
    expect(publisher.status().retryAt).toBeNull();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls).toBe(1);

    // manual 5xx: no retry
    status = 502;
    await publisher.publish();
    expect(calls).toBe(2);
    expect(publisher.status().retryAt).toBeNull();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls).toBe(2);

    // auto 5xx schedules a retry; a new save cancels it and restarts the backoff
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toBe(3);
    expect(publisher.status().retryAt).not.toBeNull();
    await vi.advanceTimersByTimeAsync(20_000);
    publisher.schedulePublish();
    expect(publisher.status().retryAt).toBeNull();
    await vi.advanceTimersByTimeAsync(10_000); // the old 30 s retry would have fired here
    expect(calls).toBe(4); // only the debounced publish of the new save
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(5); // first retry of the new backoff
  });

  it('persists lastPublishAt / lastResult and restores them on start', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-mappub-'));
    dirs.push(dir);
    const stateFile = path.join(dir, 'map-publish.json');

    const first = makePublisher({ stateFile });
    const res = await first.publish();
    expect(res.ok).toBe(true);
    const before = first.status();
    expect(fs.readFileSync(stateFile, 'utf8')).not.toContain('secret-admin-token');

    const second = makePublisher({ stateFile });
    expect(second.status().lastPublishAt).toBe(before.lastPublishAt);
    expect(second.status().lastResult).toEqual(before.lastResult);
    expect(second.status().pending).toBe(false);

    fs.writeFileSync(stateFile, '{broken');
    expect(makePublisher({ stateFile }).status()).toEqual({ lastPublishAt: null, lastResult: null, pending: false, retryAt: null });
  });

  it('serializes concurrent publish() calls so newer layout changes are never lost', async () => {
    let layout = { ...defaultMapLayout(), cols: 12 };
    let resolveFirst!: (res: Response) => void;
    const sentCols: number[] = [];

    const publisher = makePublisher({
      getMapLayout: () => layout,
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body)) as PublicMapLayout;
        sentCols.push(parsed.cols);
        if (sentCols.length === 1) {
          return new Promise<Response>((r) => {
            resolveFirst = r;
          });
        }
        return ok();
      },
    });

    const p1 = publisher.publish();
    layout = { ...layout, cols: 18 };
    const p2 = publisher.publish();
    const p3 = publisher.publish();
    await new Promise((r) => setTimeout(r, 10));
    expect(sentCols).toEqual([12]);

    resolveFirst(ok());
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(true);
    expect(sentCols).toEqual([12, 18]);
  });
});
