import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultMapLayout, defaultSiteContent, defaultTvConfig, isSecureTokenUrl, type SiteSettings } from '@vade/protocol';
import { MapPublisher } from '../src/main/mapPublisher';
import { MediaClient } from '../src/main/mediaClient';
import { SiteContentPublisher } from '../src/main/siteContentPublisher';
import { SitePublisher } from '../src/main/sitePublisher';
import { isRetryablePublishFailure, TvPublisher } from '../src/main/tvPublisher';
import { fetchRemoteTvScreens } from '../src/main/tvScreens';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const UA = 'Vade-Test/1.0';

function site(url: string): SiteSettings {
  return { enabled: true, url, token: 'TEST-insecure-token', heartbeatSec: 600, debounceSec: 2, dailyLimit: 1000 };
}

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-insecure-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Records every request; fails the test if a token is ever sent over plain http to a non-local host. */
function spyFetch() {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(input), auth: headers.get('authorization') });
    return new Response(JSON.stringify({ ok: true, items: [], versions: [], updatedAt: 1 }), { status: 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe('Bearer token only over https: (review 11)', () => {
  it('isSecureTokenUrl: https anywhere, http only for localhost / 127.0.0.1', () => {
    expect(isSecureTokenUrl('https://vade.example/api/media')).toBe(true);
    expect(isSecureTokenUrl('http://vade.example/api/media')).toBe(false);
    expect(isSecureTokenUrl('http://192.0.2.10/api/media')).toBe(false);
    expect(isSecureTokenUrl('http://localhost:8788/api/media')).toBe(true);
    expect(isSecureTokenUrl('http://127.0.0.1:8788/api/media')).toBe(true);
    expect(isSecureTokenUrl('http://localhost.evil.example/api')).toBe(false);
    expect(isSecureTokenUrl('ftp://vade.example/')).toBe(false);
    expect(isSecureTokenUrl('not a url')).toBe(false);
  });

  it('every token-bearing request refuses http:// with insecure_url and sends nothing', async () => {
    const { calls, fetchImpl } = spyFetch();
    const s = site('http://vade.example/api/club-status');

    const media = new MediaClient({ dataDir: tmp, getSiteSettings: () => s, userAgent: UA, fetchImpl });
    expect(await media.uploadBuffer(PNG, 'a.png')).toMatchObject({ ok: false, code: 'insecure_url' });
    expect(await media.list()).toMatchObject({ ok: false, code: 'insecure_url' });
    expect(await media.delete('0123456789abcdef01234567.png')).toMatchObject({ ok: false, code: 'insecure_url' });

    const tv = new TvPublisher({ getSiteSettings: () => s, getHydratedConfig: () => defaultTvConfig(), userAgent: UA, fetchImpl });
    expect(await tv.publish('manual')).toMatchObject({ ok: false, errorCode: 'insecure_url' });
    expect(tv.status().nextRetryAt ?? null).toBeNull();
    expect(isRetryablePublishFailure({ ok: false, errorCode: 'insecure_url' })).toBe(false);
    tv.stop();

    const map = new MapPublisher({ getSiteSettings: () => s, getMapLayout: () => defaultMapLayout(), userAgent: UA, fetchImpl });
    expect(await map.publish()).toMatchObject({ ok: false, code: 'insecure_url' });

    const content = new SiteContentPublisher({
      getSiteSettings: () => s,
      getContent: () => defaultSiteContent(),
      saveContent: (c) => c,
      getBaselinePulledAt: () => '2026-12-01T00:00:00.000Z',
      userAgent: UA,
      fetchImpl,
    });
    expect(await content.publish()).toMatchObject({ ok: false, code: 'insecure_url' });
    expect(await content.listVersions()).toMatchObject({ ok: false, code: 'insecure_url' });
    expect(await content.rollback(1)).toMatchObject({ ok: false, code: 'insecure_url' });

    const status = new SitePublisher({
      getSettings: () => s,
      getPcs: () => [],
      getRuntime: () => undefined,
      stateFile: path.join(tmp, 'site-counter.json'),
      userAgent: UA,
      fetchImpl,
    });
    const st = await status.test(s.url, s.token);
    expect(st.ok).toBe(false);
    expect(st.error).toMatch(/^insecure_url/);

    expect(await fetchRemoteTvScreens(s, UA, fetchImpl)).toEqual({ screens: [], error: 'insecure_url' });

    expect(calls.filter((c) => c.auth !== null)).toEqual([]);
  });

  it('http://localhost still works for development', async () => {
    const { calls, fetchImpl } = spyFetch();
    const s = site('http://localhost:8788/api/club-status');
    const media = new MediaClient({ dataDir: tmp, getSiteSettings: () => s, userAgent: UA, fetchImpl });
    expect((await media.list()).ok).toBe(true);
    const map = new MapPublisher({ getSiteSettings: () => s, getMapLayout: () => defaultMapLayout(), userAgent: UA, fetchImpl });
    expect((await map.publish()).ok).toBe(true);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.every((c) => c.auth === 'Bearer TEST-insecure-token')).toBe(true);
  });
});
