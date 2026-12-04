import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultMapLayout, type MapLayout, type SiteSettings } from '@vade/protocol';
import { MAP_MAX_BODY_BYTES, MapPublisher } from '../src/main/mapPublisher';
import type { MapPublishStatus } from '../src/shared/api';

function makeSite(over: Partial<SiteSettings> = {}): SiteSettings {
  return {
    enabled: true,
    url: 'https://club.vade.gg/api/club-status',
    token: '  secret-admin-token  ',
    heartbeatSec: 600,
    debounceSec: 2,
    dailyLimit: 900,
    ...over,
  };
}

describe('MapPublisher', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('publishes sanitized MapLayout v1 with Bearer token to derived /api/map-layout URL', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const dirtyLayout = {
      ...defaultMapLayout(),
      pcs: [{ id: 1, x: 2, y: 3, ip: '10.70.4.112', mac: '30:56:0f:3e:93:88', name: 'VIP-1' }],
    } as unknown as MapLayout;

    const publisher = new MapPublisher({
      getSiteSettings: () => makeSite(),
      getMapLayout: () => dirtyLayout,
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), init: init ?? {} });
        return new Response(JSON.stringify({ ok: true }), { status: 200, statusText: 'OK' });
      },
    });

    const emitted: MapPublishStatus[] = [];
    publisher.on('status', (s) => emitted.push(s));

    const res = await publisher.publish();
    expect(res.ok).toBe(true);
    expect(res.url).toBe('https://club.vade.gg/api/map-layout');
    expect(res.status).toBe(200);
    expect(res.bytes).toBeGreaterThan(0);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://club.vade.gg/api/map-layout');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['User-Agent']).toBe('VadeAdmin/0.6.0');
    expect(headers.Authorization).toBe('Bearer secret-admin-token');

    const bodyStr = String(calls[0].init.body);
    expect(bodyStr).not.toContain('10.70.4.112');
    expect(bodyStr).not.toContain('30:56:0f:3e:93:88');
    expect(bodyStr).not.toContain('VIP-1');
    const parsed = JSON.parse(bodyStr) as MapLayout;
    expect(parsed.version).toBe(1);
    expect(parsed.pcs).toEqual([{ id: 1, x: 2, y: 3 }]);

    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().lastPublishAt).toBeTruthy();
    expect(emitted).toHaveLength(1);
  });

  it('debounces schedulePublish() by 5s and coalesces repeated calls', async () => {
    vi.useFakeTimers();
    let fetchCount = 0;
    const publisher = new MapPublisher({
      getSiteSettings: () => makeSite(),
      getMapLayout: () => defaultMapLayout(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async () => {
        fetchCount++;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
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
  });

  it('skips schedulePublish() when site is disabled or URL is invalid and stop() cancels pending timer', async () => {
    vi.useFakeTimers();
    let fetchCount = 0;
    let site = makeSite({ enabled: false });
    const publisher = new MapPublisher({
      getSiteSettings: () => site,
      getMapLayout: () => defaultMapLayout(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async () => {
        fetchCount++;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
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

  it('rejects payloads exceeding body byte limit without calling fetch', async () => {
    expect(MAP_MAX_BODY_BYTES).toBe(256 * 1024);
    let fetchCalled = false;
    const publisher = new MapPublisher({
      getSiteSettings: () => makeSite(),
      getMapLayout: () => defaultMapLayout(),
      userAgent: 'VadeAdmin/0.6.0',
      maxBodyBytes: 500,
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    const res = await publisher.publish();
    expect(res.ok).toBe(false);
    expect(res.bytes).toBeGreaterThan(500);
    expect(fetchCalled).toBe(false);
  });

  it('handles HTTP errors, missing URLs, and timeouts cleanly', async () => {
    const httpErrPublisher = new MapPublisher({
      getSiteSettings: () => makeSite(),
      getMapLayout: () => defaultMapLayout(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async () => new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' }),
    });
    const r401 = await httpErrPublisher.publish();
    expect(r401.ok).toBe(false);
    expect(r401.status).toBe(401);
    expect(r401.error).toContain('401');
    expect(httpErrPublisher.status().lastPublishAt).toBeNull();

    const timeoutPublisher = new MapPublisher({
      getSiteSettings: () => makeSite(),
      getMapLayout: () => defaultMapLayout(),
      userAgent: 'VadeAdmin/0.6.0',
      timeoutMs: 5000,
      fetchImpl: async () => {
        const err = new Error('timed out');
        err.name = 'TimeoutError';
        throw err;
      },
    });
    const rTimeout = await timeoutPublisher.publish();
    expect(rTimeout.ok).toBe(false);
    expect(rTimeout.error).toContain('5 с');

    const badUrlPublisher = new MapPublisher({
      getSiteSettings: () => makeSite({ url: '' }),
      getMapLayout: () => defaultMapLayout(),
      userAgent: 'VadeAdmin/0.6.0',
    });
    const rBadUrl = await badUrlPublisher.publish();
    expect(rBadUrl.ok).toBe(false);
    expect(rBadUrl.error).toBeTruthy();
  });

  it('serializes concurrent publish() calls so newer layout changes are never lost', async () => {
    let layout = { ...defaultMapLayout(), cols: 12 };
    let resolveFirst!: (res: Response) => void;
    const sentCols: number[] = [];

    const publisher = new MapPublisher({
      getSiteSettings: () => makeSite(),
      getMapLayout: () => layout,
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body)) as MapLayout;
        sentCols.push(parsed.cols);
        if (sentCols.length === 1) {
          return new Promise<Response>((r) => {
            resolveFirst = r;
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    const p1 = publisher.publish();
    layout = { ...layout, cols: 18 };
    const p2 = publisher.publish();
    const p3 = publisher.publish();
    await new Promise((r) => setTimeout(r, 10));
    expect(sentCols).toEqual([12]);

    resolveFirst(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(true);
    expect(sentCols).toEqual([12, 18]);
  });
});
