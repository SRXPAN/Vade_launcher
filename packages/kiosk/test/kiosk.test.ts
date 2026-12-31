import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildKiosk, kioskDistDir } from '../scripts/build.mjs';
import {
  DEFAULT_SCREEN_ID,
  explicitScreenId,
  resolveKioskConfig,
  resolvePreviewAt,
  resolveScreenId,
  sanitizeScreenId,
  type KioskWindow,
} from '../src/config';
import { createSeasonalEffect } from '../src/effects/seasonalCanvas';
import { createSlideCarousel } from '../src/scenes/carousel';
import { createMapRenderer, extractNum, normState, pickLayout } from '../src/mapRenderer';
import { isSlideInWindow } from '../src/slideWindow';
import { createI18n } from '../src/i18n';
import { resolveActiveScene } from '../src/scenes';
import { filterActiveSlides, isCardForScreen, resolveClubStreamEmbedUrl } from '../src/scenes/mediaHelpers';
import { buildPricePages, createPricesScene, PRICE_PAGE_SEC } from '../src/scenes/prices';
import { activeSiteStreamUrl } from '../src/scenes/stream';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function makeMockElement(id = '') {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const styleProps = new Map<string, string>();
  const style = {
    setProperty: (k: string, v: string) => void styleProps.set(k, String(v)),
    getPropertyValue: (k: string) => styleProps.get(k) ?? '',
    backgroundColor: '',
    backgroundImage: '',
    borderColor: '',
    width: '',
    transition: '',
  };
  let html = '';
  const createdCards: Array<ReturnType<typeof makeMockElement>> = [];

  const el = {
    id,
    hidden: false,
    src: '',
    textContent: '',
    style,
    styleProps,
    classList: {
      add: (...c: string[]) => c.forEach((x) => classes.add(x)),
      remove: (...c: string[]) => c.forEach((x) => classes.delete(x)),
      toggle: (c: string, force?: boolean) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: (c: string) => classes.has(c),
    },
    setAttribute: (k: string, v: string) => void attrs.set(k, String(v)),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    querySelector: () => null,
    querySelectorAll: (sel: string) => {
      if (sel === '.tv-qr-card') {
        createdCards.length = 0;
        const count = (html.match(/class="tv-qr-card(?:"|\s)/g) || []).length;
        for (let i = 0; i < count; i += 1) createdCards.push(makeMockElement());
        return createdCards;
      }
      return [];
    },
    set innerHTML(val: string) {
      html = String(val);
    },
    get innerHTML() {
      return html;
    },
    get createdCards() {
      return createdCards;
    },
  };
  return el;
}

describe('@vade/kiosk config & dual status parsing (R3)', () => {
  beforeAll(async () => {
    await buildKiosk();
  });

  it('resolves site polling (30s) and lan polling (15s) from config', () => {
    const siteDefault = resolveKioskConfig({} as KioskWindow);
    expect(siteDefault.mode).toBe('site');
    expect(siteDefault.pollIntervalMs).toBe(30_000);
    expect(siteDefault.configPollIntervalMs).toBe(30_000);

    const lan = resolveKioskConfig({ VADE_KIOSK_CONFIG: { mode: 'lan' } } as KioskWindow);
    expect(lan.mode).toBe('lan');
    expect(lan.pollIntervalMs).toBe(15_000);
    expect(lan.eventsUrl).toBe('/api/events');
    expect(lan.qrUrl).toBe('/api/qr');

    const custom = resolveKioskConfig({
      VADE_KIOSK_CONFIG: { mode: 'site', pollIntervalMs: 45_000, statusUrl: '/custom/status' },
    } as KioskWindow);
    expect(custom.pollIntervalMs).toBe(45_000);
    expect(custom.statusUrl).toBe('/custom/status');
  });

  it('normalizes both LAN and site status formats', () => {
    expect(normState('occupied')).toBe('busy');
    expect(normState('free')).toBe('free');
    expect(normState('maintenance')).toBe('maintenance');
    expect(normState('offline')).toBe('offline');
    expect(normState('unknown')).toBe('offline');

    // LAN format: numeric id + {x, y} pos
    expect(extractNum({ id: 7, name: 'PC-07', pos: { x: 2, y: 3 }, state: 'free' })).toBe(7);
    // Site format: string id "vade:12" + numeric pos
    expect(extractNum({ id: 'vade:12', name: 'PC 12', pos: 12, state: 'busy' })).toBe(12);
  });

  it('runs built tv.js in LAN mode with EventSource, Wi-Fi/lan QR cards, and MapLayout SVG', async () => {
    const intervals: number[] = [];
    let openedSseUrl = '';
    const elements: Record<string, ReturnType<typeof makeMockElement>> = {
      tvRoot: makeMockElement('tvRoot'),
      tvLogo: makeMockElement('tvLogo'),
      tvBrand: makeMockElement('tvBrand'),
      tvTitle: makeMockElement('tvTitle'),
      tvZones: makeMockElement('tvZones'),
      tvMap: makeMockElement('tvMap'),
      tvLegend: makeMockElement('tvLegend'),
      tvClock: makeMockElement('tvClock'),
      tvReconnect: makeMockElement('tvReconnect'),
      tvReconnectText: makeMockElement('tvReconnectText'),
      tvUpdated: makeMockElement('tvUpdated'),
      tvRight: makeMockElement('tvRight'),
      tvBanners: makeMockElement('tvBanners'),
      tvQrRow: makeMockElement('tvQrRow'),
    };

    class MockEventSource {
      static CLOSED = 2;
      readyState = 1;
      constructor(url: string) {
        openedSseUrl = url;
      }
      addEventListener() {}
      close() {}
    }

    const sandbox: Record<string, unknown> = {
      console,
      AbortController,
      URL,
      URLSearchParams,
      Intl,
      JSON,
      Math,
      Date,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      encodeURIComponent,
      EventSource: MockEventSource,
      setTimeout,
      clearTimeout,
      setInterval: (_fn: () => void, ms: number) => {
        intervals.push(ms);
        return intervals.length;
      },
      fetch: async (url: string) => {
        if (url === '/api/status') {
          return {
            ok: true,
            json: async () => ({
              updated: '2026-12-04T19:00:00.000Z',
              pcs: [{ id: 1, name: 'PC-1', zone: 'Regular', pos: { x: 1, y: 1 }, state: 'free' }],
            }),
          };
        }
        if (url.split('?')[0] === '/api/tv-config') {
          return {
            ok: true,
            json: async () => ({
              schemaVersion: 2,
              updatedAt: 10,
              lang: 'pl',
              slides: [],
              qrCards: [
                { id: 'pub-only', enabled: true, label: 'HiddenInLan', qrSource: 'generate', qrText: 'https://vade.pl', scope: 'public' },
                { id: 'wifi-lan', enabled: true, label: 'WiFi', qrSource: 'generate', qrText: 'WIFI:T:WPA;S:VADE;P:Pass;;', scope: 'lan' },
                { id: 'broken-upload', enabled: true, label: 'EmptyUpload', qrSource: 'upload', qrImageDataUrl: '', scope: 'both' },
                { id: 'valid-both', enabled: true, label: 'Site', qrSource: 'generate', qrText: 'https://vade.pl', bgColor: '#112233', scope: 'both' },
              ],
            }),
          };
        }
        if (url === '/api/map-layout') {
          return {
            ok: true,
            json: async () => ({
              version: 1,
              cols: 12,
              rows: 8,
              pcs: [{ id: 1, x: 1, y: 1 }],
              walls: [],
              landmarks: [],
              labels: [],
              zones: [],
            }),
          };
        }
        return { ok: false };
      },
      location: { search: '' },
      navigator: {},
      document: {
        documentElement: makeMockElement('html'),
        title: '',
        hidden: false,
        getElementById: (id: string) => elements[id] ?? null,
        addEventListener() {},
      },
      VADE_KIOSK_CONFIG: { mode: 'lan' },
    };
    sandbox.window = sandbox;

    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 30));

    expect(openedSseUrl.startsWith('/api/events?screen=default&')).toBe(true);
    expect(intervals).toContain(15_000);
    expect(elements.tvMap.innerHTML).toContain('<svg');
    expect(elements.tvMap.innerHTML).toContain('data-pc-num="1"');
    expect(elements.tvMap.innerHTML).not.toMatch(/\bstyle\s*=/i);

    // pub-only and broken-upload filtered out; WiFi + valid-both rendered via /api/qr?text=...
    expect(elements.tvQrRow.innerHTML).not.toContain('HiddenInLan');
    expect(elements.tvQrRow.innerHTML).not.toContain('EmptyUpload');
    expect(elements.tvQrRow.innerHTML).toContain('WiFi');
    expect(elements.tvQrRow.innerHTML).toContain('/api/qr?text=WIFI');
  });

  it('runs built tv.js in site mode polling every 30s and stripping lan/WIFI/invalid cards', async () => {
    const intervals: number[] = [];
    const elements: Record<string, ReturnType<typeof makeMockElement>> = {
      tvRoot: makeMockElement('tvRoot'),
      tvLogo: makeMockElement('tvLogo'),
      tvBrand: makeMockElement('tvBrand'),
      tvTitle: makeMockElement('tvTitle'),
      tvZones: makeMockElement('tvZones'),
      tvMap: makeMockElement('tvMap'),
      tvLegend: makeMockElement('tvLegend'),
      tvClock: makeMockElement('tvClock'),
      tvReconnect: makeMockElement('tvReconnect'),
      tvReconnectText: makeMockElement('tvReconnectText'),
      tvUpdated: makeMockElement('tvUpdated'),
      tvRight: makeMockElement('tvRight'),
      tvBanners: makeMockElement('tvBanners'),
      tvQrRow: makeMockElement('tvQrRow'),
    };

    const sandbox: Record<string, unknown> = {
      console,
      AbortController,
      URL,
      URLSearchParams,
      Intl,
      JSON,
      Math,
      Date,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      setInterval: (_fn: () => void, ms: number) => {
        intervals.push(ms);
        return intervals.length;
      },
      fetch: async (url: string) => {
        if (url.split('?')[0] === '/api/tv-config') {
          return {
            ok: true,
            json: async () => ({
              schemaVersion: 2,
              updatedAt: 20,
              lang: 'pl',
              slides: [{ id: 's1', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only' }],
              qrCards: [
                { id: 'wifi', enabled: true, label: 'WiFiSecret', qrSource: 'generate', qrText: 'WIFI:T:WPA;S:VADE;P:123;;', scope: 'both' },
                { id: 'lan', enabled: true, label: 'DoorLan', qrSource: 'generate', qrText: 'DOOR', scope: 'lan' },
                { id: 'empty', enabled: true, label: 'EmptyCard', qrSource: 'generate', qrText: '', scope: 'public' },
                { id: 'ok', enabled: true, label: 'Instagram', qrSource: 'upload', qrImageDataUrl: PNG_DATA_URL, scope: 'public' },
              ],
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({ updated: 1700000100, pcs: [{ id: 'vade:1', zone: 'Standard', pos: 1, state: 'free' }] }),
        };
      },
      location: { search: '' },
      navigator: {},
      document: {
        documentElement: makeMockElement('html'),
        title: '',
        hidden: false,
        getElementById: (id: string) => elements[id] ?? null,
        addEventListener() {},
      },
      VADE_KIOSK_CONFIG: { mode: 'site' },
    };
    sandbox.window = sandbox;

    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 30));

    expect(intervals.filter((ms) => ms === 30_000)).toHaveLength(2);
    expect(elements.tvQrRow.innerHTML).toContain('Instagram');
    expect(elements.tvQrRow.innerHTML).not.toContain('WiFiSecret');
    expect(elements.tvQrRow.innerHTML).not.toContain('DoorLan');
    expect(elements.tvQrRow.innerHTML).not.toContain('EmptyCard');
  });

  it('sanitizes ?screen=<id> and wires LAN hello, reload/identify SSE commands, and site 60s heartbeat', async () => {
    expect(DEFAULT_SCREEN_ID).toBe('default');
    expect(sanitizeScreenId('lobby-1')).toBe('lobby-1');
    expect(sanitizeScreenId('A'.repeat(32))).toBe('A'.repeat(32));
    expect(sanitizeScreenId('A'.repeat(33))).toBe('default');
    expect(sanitizeScreenId('../evil')).toBe('default');
    expect(sanitizeScreenId('екран')).toBe('default');
    expect(sanitizeScreenId('bad_id')).toBe('default');
    expect(resolveScreenId('?lang=pl&screen=hall-2')).toBe('hall-2');
    expect(resolveScreenId('?screen=bad%20id')).toBe('default');
    expect(resolveScreenId('')).toBe('default');

    // 1. LAN mode: hello on welcome + targeted identify/reload commands
    const lanHelloCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const sseHandlers = new Map<string, Array<(ev: { data: string }) => void>>();
    let reloaded = false;
    const lanElements: Record<string, ReturnType<typeof makeMockElement>> = {
      tvRoot: makeMockElement('tvRoot'),
      tvLogo: makeMockElement('tvLogo'),
      tvBrand: makeMockElement('tvBrand'),
      tvTitle: makeMockElement('tvTitle'),
      tvZones: makeMockElement('tvZones'),
      tvMap: makeMockElement('tvMap'),
      tvLegend: makeMockElement('tvLegend'),
      tvClock: makeMockElement('tvClock'),
      tvReconnect: makeMockElement('tvReconnect'),
      tvReconnectText: makeMockElement('tvReconnectText'),
      tvUpdated: makeMockElement('tvUpdated'),
      tvRight: makeMockElement('tvRight'),
      tvBanners: makeMockElement('tvBanners'),
      tvQrRow: makeMockElement('tvQrRow'),
      tvIdentify: makeMockElement('tvIdentify'),
      tvIdentifyId: makeMockElement('tvIdentifyId'),
      tvIdentifyMeta: makeMockElement('tvIdentifyMeta'),
    };
    lanElements.tvIdentify.hidden = true;

    class LanEventSource {
      static CLOSED = 2;
      readyState = 1;
      constructor(public url: string) {}
      addEventListener(name: string, fn: (ev: { data: string }) => void) {
        const list = sseHandlers.get(name) ?? [];
        list.push(fn);
        sseHandlers.set(name, list);
      }
      close() {}
    }

    const lanSandbox: Record<string, unknown> = {
      console,
      AbortController,
      URL,
      URLSearchParams,
      Intl,
      JSON,
      Math,
      Date,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      encodeURIComponent,
      EventSource: LanEventSource,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      innerWidth: 1920,
      innerHeight: 1080,
      fetch: async (url: string, init?: { method?: string; body?: string }) => {
        if (url === '/api/tv-hello' && init?.method === 'POST') {
          lanHelloCalls.push({ url, body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown> });
          return { ok: true, json: async () => ({ ok: true }) };
        }
        return { ok: true, json: async () => ({ pcs: [], slides: [], qrCards: [], screens: [] }) };
      },
      location: {
        search: '?screen=lobby-1',
        reload: () => {
          reloaded = true;
        },
      },
      navigator: { userAgent: 'VadeKioskTest/1.0' },
      document: {
        documentElement: makeMockElement('html'),
        title: '',
        hidden: false,
        getElementById: (id: string) => lanElements[id] ?? null,
        addEventListener() {},
      },
      VADE_KIOSK_CONFIG: { mode: 'lan' },
    };
    lanSandbox.window = lanSandbox;

    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    vm.runInNewContext(tvJs, lanSandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 20));

    // Fire welcome SSE event -> sends hello with clientId, screen, dimensions, userAgent, kioskVersion
    for (const fn of sseHandlers.get('welcome') ?? []) {
      fn({ data: JSON.stringify({ clientId: 'c-42', screen: 'lobby-1' }) });
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(lanHelloCalls).toHaveLength(1);
    expect(lanHelloCalls[0].body).toEqual({
      clientId: 'c-42',
      screen: 'lobby-1',
      width: 1920,
      height: 1080,
      userAgent: 'VadeKioskTest/1.0',
      kioskVersion: '0.1.0',
      scene: 'map_promo',
      sceneType: 'map_promo',
    });

    // Identify for another screen is ignored; matching screen displays overlay
    for (const fn of sseHandlers.get('identify') ?? []) {
      fn({ data: JSON.stringify({ screen: 'other-tv', durationMs: 2000 }) });
    }
    expect(lanElements.tvIdentify.hidden).toBe(true);

    for (const fn of sseHandlers.get('identify') ?? []) {
      fn({ data: JSON.stringify({ screen: 'lobby-1', name: 'Main Lobby', durationMs: 5000 }) });
    }
    expect(lanElements.tvIdentify.hidden).toBe(false);
    expect(lanElements.tvIdentifyId.textContent).toBe('Main Lobby');
    expect(lanElements.tvIdentifyMeta.textContent).toBe('ID: lobby-1 · 1920×1080');

    // Reload only triggers for matching screen
    for (const fn of sseHandlers.get('reload') ?? []) {
      fn({ data: JSON.stringify({ screen: 'other-tv' }) });
    }
    expect(reloaded).toBe(false);
    for (const fn of sseHandlers.get('reload') ?? []) {
      fn({ data: JSON.stringify({ screen: 'lobby-1' }) });
    }
    expect(reloaded).toBe(true);

    // 2. Site mode: sends POST /api/tv-heartbeat every 60s without Authorization header
    const siteIntervals: number[] = [];
    const heartbeats: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const siteSandbox: Record<string, unknown> = {
      console,
      AbortController,
      URL,
      URLSearchParams,
      Intl,
      JSON,
      Math,
      Date,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      setInterval: (_fn: () => void, ms: number) => {
        siteIntervals.push(ms);
        return siteIntervals.length;
      },
      innerWidth: 3840,
      innerHeight: 2160,
      fetch: async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
        if (url === '/api/tv-heartbeat' && init?.method === 'POST') {
          heartbeats.push({
            url,
            headers: init.headers ?? {},
            body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>,
          });
          return { ok: true, json: async () => ({ ok: true }) };
        }
        return { ok: true, json: async () => ({ pcs: [], slides: [], qrCards: [], screens: [] }) };
      },
      location: { search: '?screen=vip-zone' },
      navigator: {},
      document: {
        documentElement: makeMockElement('html'),
        title: '',
        hidden: false,
        getElementById: () => null,
        addEventListener() {},
      },
      VADE_KIOSK_CONFIG: { mode: 'site' },
    };
    siteSandbox.window = siteSandbox;

    vm.runInNewContext(tvJs, siteSandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 20));
    expect(siteIntervals).toContain(60_000);
    expect(heartbeats).toHaveLength(1);
    expect(heartbeats[0].headers.Authorization).toBeUndefined();
    expect(heartbeats[0].body).toEqual({
      screen: 'vip-zone',
      width: 3840,
      height: 2160,
    });
  });

  it('site mode sends /api/tv-heartbeat only with a valid ?screen= (review 12)', async () => {
    expect(explicitScreenId('?screen=lobby-1')).toBe('lobby-1');
    expect(explicitScreenId('?screen=%20bar-2%20')).toBe('bar-2');
    for (const s of ['', '?', '?screen=', '?screen=bad%20id!', '?screen=../x', `?screen=${'a'.repeat(33)}`, '?other=1']) {
      expect(explicitScreenId(s), s).toBeNull();
    }

    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    const run = async (search: string) => {
      const heartbeats: Array<Record<string, unknown>> = [];
      const intervals: number[] = [];
      const sandbox: Record<string, unknown> = {
        console, AbortController, URL, URLSearchParams, Intl, JSON, Math, Date, Set, Map, Array, Object, String, Number,
        Boolean, RegExp, encodeURIComponent, setTimeout, clearTimeout,
        setInterval: (_fn: () => void, ms: number) => {
          intervals.push(ms);
          return intervals.length;
        },
        innerWidth: 1920,
        innerHeight: 1080,
        fetch: async (url: string, init?: { method?: string; body?: string }) => {
          if (url === '/api/tv-heartbeat') heartbeats.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return { ok: true, json: async () => ({ pcs: [], slides: [], qrCards: [], screens: [] }) };
        },
        location: { search },
        navigator: {},
        document: {
          documentElement: makeMockElement('html'),
          title: '',
          hidden: false,
          getElementById: () => null,
          addEventListener() {},
        },
        VADE_KIOSK_CONFIG: { mode: 'site' },
      };
      sandbox.window = sandbox;
      vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
      await new Promise((r) => setTimeout(r, 20));
      return { heartbeats, intervals };
    };

    for (const search of ['', '?screen=', '?screen=bad%20id!']) {
      const r = await run(search);
      expect(r.heartbeats, search).toEqual([]);
      expect(r.intervals, search).not.toContain(60_000);
    }
    const ok = await run('?screen=lobby-1');
    expect(ok.heartbeats).toEqual([{ screen: 'lobby-1', width: 1920, height: 1080 }]);
    expect(ok.intervals).toContain(60_000);
  });
});

const LAYOUT_A = { version: 1, cols: 10, rows: 6, pcs: [{ id: 1, x: 1, y: 1 }], walls: [], landmarks: [], labels: [], zones: [] };
const LAYOUT_B = { version: 1, cols: 12, rows: 6, pcs: [{ id: 2, x: 2, y: 2 }], walls: [], landmarks: [], labels: [], zones: [] };
const okJson = (body: unknown) => ({ ok: true, json: async () => body });
const flush = async (n = 5) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('@vade/kiosk map layout loading (same rules as the website club-map.js)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pickLayout accepts { ok, updatedAt, layout | null } and the old flat shape; rejects anything else', () => {
    expect(pickLayout({ ok: true, updatedAt: 1, layout: LAYOUT_A })).toEqual(LAYOUT_A);
    expect(pickLayout({ ok: true, updatedAt: 0, layout: null })).toBeNull();
    expect(pickLayout({ ...LAYOUT_B, updatedAt: 3 })).toMatchObject({ cols: 12 });
    for (const bad of [null, 'nope', [], { ok: true }, { ok: true, layout: { version: 9 } }, { version: 2, cols: 10, rows: 6, pcs: [] }]) {
      expect(pickLayout(bad)).toBeUndefined();
    }
    expect(pickLayout({ ...LAYOUT_A, pcs: [{ id: 100_000, x: 1, y: 1 }] })).toBeUndefined();
  });

  it('applies both GET shapes, keeps the layout on invalid responses, clears it on layout: null', async () => {
    const responses: unknown[] = [];
    vi.stubGlobal('fetch', async () => responses.shift());
    const r = createMapRenderer('/api/map-layout');
    responses.push(okJson({ ok: true, updatedAt: 1, layout: LAYOUT_A }));
    expect(await r.loadRemoteLayout(true)).toBe(true);
    expect(r.renderSvg(new Map())).toContain('viewBox="-16 -16 632 392"');
    for (const bad of [{ ok: true, updatedAt: 2, layout: { version: 9 } }, { ok: true }, 'nope']) {
      responses.push(okJson(bad));
      expect(await r.loadRemoteLayout(true)).toBe(false);
    }
    responses.push({ ok: false, status: 503, json: async () => ({}) });
    expect(await r.loadRemoteLayout(true)).toBe(false);
    expect(r.renderSvg(new Map())).toContain('viewBox="-16 -16 632 392"');
    responses.push(okJson({ ...LAYOUT_B, updatedAt: 3 }));
    expect(await r.loadRemoteLayout(true)).toBe(true);
    expect(r.renderSvg(new Map())).toContain('viewBox="-16 -16 752 392"');
    responses.push(okJson({ ok: true, updatedAt: 0, layout: null }));
    expect(await r.loadRemoteLayout(true)).toBe(true);
    expect(r.renderSvg(new Map())).toContain('viewBox="0 0 1440 840"');
  });

  it('the latest SUCCESSFUL response wins: an older success is dropped only after a newer one was applied', async () => {
    async function scenario(order: Array<(p: Array<ReturnType<typeof deferred<unknown>>>) => void>) {
      const pending: Array<ReturnType<typeof deferred<unknown>>> = [];
      vi.stubGlobal('fetch', () => {
        const d = deferred<unknown>();
        pending.push(d);
        return d.promise;
      });
      const r = createMapRenderer('/api/map-layout');
      void r.loadRemoteLayout(true);
      void r.loadRemoteLayout(true);
      for (const step of order) {
        step(pending);
        await flush();
      }
      return r.renderSvg(new Map());
    }
    // newer failed, older succeeded -> older layout kept
    expect(
      await scenario([(p) => p[1].reject(new Error('AbortError')), (p) => p[0].resolve(okJson({ ok: true, updatedAt: 1, layout: LAYOUT_A }))]),
    ).toContain('632 392');
    // newer success first, late older success dropped
    expect(
      await scenario([
        (p) => p[1].resolve(okJson({ ok: true, updatedAt: 2, layout: LAYOUT_B })),
        (p) => p[0].resolve(okJson({ ok: true, updatedAt: 1, layout: LAYOUT_A })),
      ]),
    ).toContain('752 392');
    // newer returned invalid data -> older success applied
    expect(
      await scenario([
        (p) => p[1].resolve(okJson({ ok: true, layout: { version: 3 } })),
        (p) => p[0].resolve(okJson({ ok: true, updatedAt: 1, layout: LAYOUT_A })),
      ]),
    ).toContain('632 392');
  });

  it('whenLayoutReady settles on the first failure, is capped by maxWaitMs, and a late layout still applies', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    const failing = createMapRenderer('/api/map-layout');
    void failing.loadRemoteLayout(true);
    await failing.whenLayoutReady(10_000);

    const slow = deferred<unknown>();
    vi.stubGlobal('fetch', () => slow.promise);
    const hanging = createMapRenderer('/api/map-layout');
    void hanging.loadRemoteLayout(true);
    const started = Date.now();
    await hanging.whenLayoutReady(30);
    expect(Date.now() - started).toBeLessThan(1000);
    slow.resolve(okJson({ ok: true, updatedAt: 1, layout: LAYOUT_A }));
    await flush();
    expect(hanging.renderSvg(new Map())).toContain('632 392');
  });

  it('draws landmarks with localized captions only: no English placeholders, no server, no caption for a blank zone', async () => {
    const r = createMapRenderer('/api/map-layout');
    expect(
      r.setLayout({
        ...LAYOUT_A,
        landmarks: ['entrance', 'exit', 'bar', 'sofa', 'console', 'server', 'reception', 'wc'].map((kind, i) => ({ kind, x: i + 0.5, y: 1.5, rot: 0 })),
        zones: [
          { name: 'VIP', x: 0, y: 0, w: 2, h: 2, color: '#eab308' },
          { name: '', x: 3, y: 3, w: 2, h: 2, color: '#22c55e' },
        ],
      }),
    ).toBe(true);
    const labels = { entrance: 'Wejście', exit: 'Wyjście', bar: 'Bar', lounge: 'Strefa relaksu', console: 'Konsola', admin: 'Admin', wc: 'WC' };
    const svg = r.renderSvg(new Map(), { labels });
    for (const caption of Object.values(labels)) expect(svg).toContain(`>${caption}</text>`);
    expect(svg).not.toMatch(/EXIT|LOUNGE|PS5|SRV|ADMIN|>IN<|map-landmark--server/);
    expect((svg.match(/map-zbox__dyn-label/g) || []).length).toBe(1);
    expect(r.renderSvg(new Map())).not.toMatch(/EXIT|BAR|LOUNGE|PS5|SRV|ADMIN|>IN</);
  });

  it('built tv.js waits for the layout before the first map render and passes localized landmark captions', async () => {
    await buildKiosk();
    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    expect(tvJs).toMatch(/whenLayoutReady\(1500\)/);
    for (const key of ['exit', 'bar', 'lounge', 'console']) expect(tvJs).toContain(`ui("availability.map.${key}")`);

    const layoutReq = deferred<unknown>();
    const elements: Record<string, ReturnType<typeof makeMockElement>> = {};
    for (const id of ['tvRoot', 'tvLogo', 'tvBrand', 'tvTitle', 'tvZones', 'tvMap', 'tvLegend', 'tvClock', 'tvReconnect', 'tvReconnectText', 'tvUpdated', 'tvRight', 'tvBanners', 'tvQrRow']) {
      elements[id] = makeMockElement(id);
    }
    const sandbox: Record<string, unknown> = {
      console, AbortController, URL, URLSearchParams, Intl, JSON, Math, Date, Set, Map, Array, Object, String, Number, Boolean, RegExp, Promise,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      fetch: (url: string) => {
        if (url === '/api/map-layout') return layoutReq.promise;
        if (url.split('?')[0] === '/api/tv-config') return Promise.resolve(okJson({ schemaVersion: 2, updatedAt: 1, slides: [], qrCards: [] }));
        return Promise.resolve(okJson({ updated: 1700000100, pcs: [{ id: 'vade:1', zone: 'Standard', pos: 1, state: 'free' }] }));
      },
      location: { search: '' },
      navigator: {},
      document: { documentElement: makeMockElement('html'), title: '', hidden: false, getElementById: (id: string) => elements[id] ?? null, addEventListener() {} },
      VADE_KIOSK_CONFIG: { mode: 'site' },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 30));
    expect(elements.tvMap.innerHTML).toBe('');
    layoutReq.resolve(okJson({ ok: true, updatedAt: 5, layout: { ...LAYOUT_A, landmarks: [{ kind: 'exit', x: 2.5, y: 2.5, rot: 0 }] } }));
    await new Promise((r) => setTimeout(r, 30));
    expect(elements.tvMap.innerHTML).toContain('data-pc-num="1"');
    expect(elements.tvMap.innerHTML).toContain('>Wyjście</text>');
  });

  it('built tv.js in site mode drops unscoped cards whose label looks like Wi-Fi and WIFI: anywhere in a card', async () => {
    await buildKiosk();
    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    const elements: Record<string, ReturnType<typeof makeMockElement>> = {};
    for (const id of ['tvRoot', 'tvLogo', 'tvBrand', 'tvTitle', 'tvZones', 'tvMap', 'tvLegend', 'tvClock', 'tvReconnect', 'tvReconnectText', 'tvUpdated', 'tvRight', 'tvBanners', 'tvQrRow']) {
      elements[id] = makeMockElement(id);
    }
    const sandbox: Record<string, unknown> = {
      console, AbortController, URL, URLSearchParams, Intl, JSON, Math, Date, Set, Map, Array, Object, String, Number, Boolean, RegExp, Promise,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      fetch: (url: string) => {
        if (url.split('?')[0] === '/api/tv-config') {
          return Promise.resolve(
            okJson({
              schemaVersion: 2,
              updatedAt: 1,
              slides: [],
              qrCards: [
                { id: 'a', enabled: true, label: 'Hasło Wi-Fi', qrSource: 'upload', qrImageDataUrl: PNG_DATA_URL },
                { id: 'b', enabled: true, label: 'Promo', sublabel: 'x WIFI:S:club;;', qrSource: 'upload', qrImageDataUrl: PNG_DATA_URL, scope: 'public' },
                { id: 'c', enabled: true, label: 'Join', qrSource: 'upload', qrImageDataUrl: PNG_DATA_URL, qrText: 'see: WIFI:T:WPA;S:a;P:b;;', scope: 'both' },
                { id: 'd', enabled: true, label: 'Instagram', qrSource: 'upload', qrImageDataUrl: PNG_DATA_URL },
              ],
            }),
          );
        }
        return Promise.resolve({ ok: false, json: async () => ({}) });
      },
      location: { search: '' },
      navigator: {},
      document: { documentElement: makeMockElement('html'), title: '', hidden: false, getElementById: (id: string) => elements[id] ?? null, addEventListener() {} },
      VADE_KIOSK_CONFIG: { mode: 'site' },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 30));
    const html = elements.tvQrRow.innerHTML;
    expect(html).toContain('Instagram');
    expect(html).not.toMatch(/Hasło|Promo|Join/);
  });
});

describe('@vade/kiosk TV slide date windows (startAt / endAt, Europe/Warsaw)', () => {
  it('isSlideInWindow: no dates = always; before / inside / after; zone-less times are Warsaw time', () => {
    const at = (iso: string) => Date.parse(iso);
    expect(isSlideInWindow({}, at('2026-12-24T12:00:00Z'))).toBe(true);
    expect(isSlideInWindow({ startAt: null, endAt: null }, at('2026-12-24T12:00:00Z'))).toBe(true);
    // winter: 18:00 Warsaw = 17:00 UTC
    const winter = { startAt: '2026-12-24T18:00', endAt: '2026-12-24T22:00' };
    expect(isSlideInWindow(winter, at('2026-12-24T16:59:59Z'))).toBe(false);
    expect(isSlideInWindow(winter, at('2026-12-24T17:00:00Z'))).toBe(true);
    expect(isSlideInWindow(winter, at('2026-12-24T20:59:59Z'))).toBe(true);
    expect(isSlideInWindow(winter, at('2026-12-24T21:00:00Z'))).toBe(false);
    // summer: 18:00 Warsaw = 16:00 UTC
    expect(isSlideInWindow({ startAt: '2026-07-15T18:00' }, at('2026-07-15T16:30:00Z'))).toBe(true);
    expect(isSlideInWindow({ endAt: '2026-07-15T18:00' }, at('2026-07-15T16:30:00Z'))).toBe(false);
    // explicit zone and epoch ms
    expect(isSlideInWindow({ startAt: '2026-12-24T18:00:00Z' }, at('2026-12-24T17:30:00Z'))).toBe(false);
    expect(isSlideInWindow({ endAt: at('2026-12-24T18:00:00Z') }, at('2026-12-24T17:30:00Z'))).toBe(true);
    // unreadable dates are ignored like the sanitizers drop them
    expect(isSlideInWindow({ startAt: 'soon', endAt: 'later' }, at('2026-12-24T17:30:00Z'))).toBe(true);
  });

  it('built tv.js hides slides outside their window and shows / hides them as time passes', async () => {
    await buildKiosk();
    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    let fakeNow = Date.parse('2026-12-24T16:30:00Z');
    class FakeDate extends Date {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(fakeNow);
        else super(...(args as [string]));
      }
      static now(): number {
        return fakeNow;
      }
    }
    const intervals: Array<{ fn: () => void; ms: number }> = [];
    const elements: Record<string, ReturnType<typeof makeMockElement>> = {};
    for (const id of ['tvRoot', 'tvLogo', 'tvBrand', 'tvTitle', 'tvZones', 'tvMap', 'tvLegend', 'tvClock', 'tvReconnect', 'tvReconnectText', 'tvUpdated', 'tvRight', 'tvBanners', 'tvQrRow']) {
      elements[id] = makeMockElement(id);
    }
    const slide = (id: string, extra: Record<string, unknown>) => ({ id, enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'with_text', title: `Slide-${id}`, ...extra });
    const sandbox: Record<string, unknown> = {
      console, AbortController, URL, URLSearchParams, Intl, JSON, Math, Set, Map, Array, Object, String, Number, Boolean, RegExp, Promise,
      Date: FakeDate,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      setInterval: (fn: () => void, ms: number) => {
        intervals.push({ fn, ms });
        return intervals.length;
      },
      fetch: (url: string) => {
        if (url.split('?')[0] === '/api/tv-config') {
          return Promise.resolve(
            okJson({
              schemaVersion: 2,
              updatedAt: 1,
              slides: [
                slide('before', { startAt: '2026-12-24T18:00' }),
                slide('inside', { startAt: '2026-12-24T16:00:00.000Z', endAt: '2026-12-24T20:00' }),
                slide('after', { endAt: '2026-12-24T17:00' }),
                slide('always', {}),
              ],
              qrCards: [],
            }),
          );
        }
        return Promise.resolve({ ok: false, json: async () => ({}) });
      },
      location: { search: '' },
      navigator: {},
      document: { documentElement: makeMockElement('html'), title: '', hidden: false, getElementById: (id: string) => elements[id] ?? null, addEventListener() {} },
      VADE_KIOSK_CONFIG: { mode: 'site' },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 30));

    const shown = () => (elements.tvBanners.innerHTML.match(/Slide-[a-z]+/g) ?? []).filter((v, i, a) => a.indexOf(v) === i);
    // 16:30 UTC = 17:30 Warsaw: "after" (until 17:00 Warsaw) is gone, "before" (from 18:00 Warsaw) not yet
    expect(shown()).toEqual(['Slide-inside', 'Slide-always']);

    const tick = intervals.find((i) => i.ms === 5000);
    expect(tick).toBeTruthy();
    fakeNow = Date.parse('2026-12-24T17:30:00Z'); // 18:30 Warsaw
    tick!.fn();
    expect(shown()).toEqual(['Slide-before', 'Slide-inside', 'Slide-always']);

    fakeNow = Date.parse('2026-12-24T19:30:00Z'); // 20:30 Warsaw: "inside" ended at 20:00
    tick!.fn();
    expect(shown()).toEqual(['Slide-before', 'Slide-always']);
  });
});

describe('@vade/kiosk TV scenes (task 13)', () => {
  it('renders all 7 modular scenes without inline style= and switches scenes live without page reload', async () => {
    const nightSceneNode = makeMockElement('night-scene');
    const stageEl = {
      ...makeMockElement('tvSceneStage'),
      querySelector(sel: string) {
        if (sel === '.tv-scene--night' && this.innerHTML.includes('tv-scene--night')) return nightSceneNode;
        if (sel === 'iframe.tv-stream__frame' && this.innerHTML.includes('tv-stream__frame')) return makeMockElement('iframe');
        return null;
      },
    };
    const rootEl = makeMockElement('tvRoot');
    const elements: Record<string, unknown> = {
      tvRoot: rootEl,
      tvSceneStage: stageEl,
      tvLogo: makeMockElement('tvLogo'),
      tvBrand: makeMockElement('tvBrand'),
      tvTitle: makeMockElement('tvTitle'),
      tvZones: makeMockElement('tvZones'),
      tvMap: makeMockElement('tvMap'),
      tvLegend: makeMockElement('tvLegend'),
      tvClock: makeMockElement('tvClock'),
      tvReconnect: makeMockElement('tvReconnect'),
      tvReconnectText: makeMockElement('tvReconnectText'),
      tvUpdated: makeMockElement('tvUpdated'),
      tvRight: makeMockElement('tvRight'),
      tvBanners: makeMockElement('tvBanners'),
      tvQrRow: makeMockElement('tvQrRow'),
    };

    const sseHandlers = new Map<string, Array<(ev: { data: string }) => void>>();
    let reloaded = false;
    class SceneEventSource {
      static CLOSED = 2;
      readyState = 1;
      addEventListener(name: string, fn: (ev: { data: string }) => void) {
        const list = sseHandlers.get(name) ?? [];
        list.push(fn);
        sseHandlers.set(name, list);
      }
      close() {}
    }

    const cfgBase = {
      schemaVersion: 3,
      updatedAt: 100,
      lang: 'uk',
      defaultSlideDurationSec: 8,
      slides: [
        { id: 's-day', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'with_text', title: 'Day Banner' },
        { id: 's-night', enabled: true, imageDataUrl: '/media/0123456789abcdef01234567.mp4', mode: 'image_only', tags: ['night'] },
      ],
      qrCards: [],
      scenes: [
        { id: 'main', name: 'Main', type: 'map_promo' },
        { id: 'map', name: 'Full Map', type: 'map_only' },
        { id: 'promo', name: 'Full Promo', type: 'promo_full', options: { showClock: true } },
        { id: 'price', name: 'Prices', type: 'prices', options: { showPackages: true } },
        { id: 'live', name: 'Stream', type: 'stream', options: { streamUrl: 'https://www.twitch.tv/vade_club', muted: true } },
        { id: 'live-yt', name: 'YT Stream', type: 'stream', options: { streamUrl: 'https://youtu.be/dQw4w9WgXcQ?si=abc', muted: true } },
        { id: 'notice', name: 'Notice', type: 'announcement', options: { title: 'Tournament! <img src=x onerror=alert(1)>', body: 'Starts at 18:00 <script>x</script>', severity: 'urgent' } },
        { id: 'night', name: 'Night', type: 'night', options: { dimOpacity: 0.7, slideTag: 'night' } },
      ],
      screens: [{ id: 'tv-1', name: 'Lobby', sceneId: 'main' }],
    };

    const sandbox: Record<string, unknown> = {
      console,
      AbortController,
      URL,
      URLSearchParams,
      Intl,
      JSON,
      Math,
      Date,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      encodeURIComponent,
      EventSource: SceneEventSource,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      fetch: async (url: string) => {
        if (url === '/api/status') {
          return {
            ok: true,
            json: async () => ({
              updated: '2026-12-05T14:00:00.000Z',
              pcs: [
                { id: 1, name: 'PC-1', zone: 'Standard', pos: { x: 1, y: 1 }, state: 'free' },
                { id: 18, name: 'PC-18', zone: 'Streamer', pos: { x: 2, y: 1 }, state: 'busy' },
              ],
            }),
          };
        }
        if (url === '/api/site-content') {
          return {
            ok: true,
            json: async () => ({
              zones: [
                {
                  name: { uk: 'Стандарт' },
                  rates: [
                    { days: { uk: 'Пн – Чт' }, price: 7 },
                    { days: { uk: 'Пт – Нд' }, price: 10 },
                  ],
                  specs: ['RTX 5070'],
                },
              ],
              packages: [{ name: { uk: 'Нічний' }, price: 55, bonus: { uk: '+ Monster' } }],
              liveStream: { active: false, url: '' },
            }),
          };
        }
        return { ok: true, json: async () => cfgBase };
      },
      location: {
        search: '?screen=tv-1',
        hostname: '192.0.2.10',
        reload: () => {
          reloaded = true;
        },
      },
      navigator: { userAgent: 'KioskSceneTest' },
      document: {
        documentElement: makeMockElement('html'),
        title: '',
        hidden: false,
        getElementById: (id: string) => elements[id] ?? null,
        addEventListener() {},
      },
      VADE_KIOSK_CONFIG: { mode: 'lan' },
    };
    sandbox.window = sandbox;

    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 35));

    // Initial scene is map_promo (#tvRoot visible, #tvSceneStage hidden)
    expect(rootEl.hidden).toBe(false);
    expect(stageEl.hidden).toBe(true);

    const pushScene = (sceneId: string) => {
      const next = { ...cfgBase, screens: [{ id: 'tv-1', name: 'Lobby', sceneId }] };
      for (const fn of sseHandlers.get('config') ?? []) fn({ data: JSON.stringify(next) });
    };

    // Switch seamlessly across all 6 new scenes without location.reload()
    pushScene('map');
    expect(rootEl.hidden).toBe(true);
    expect(stageEl.hidden).toBe(false);
    expect(stageEl.innerHTML).toContain('tv-scene--map-only');
    expect(stageEl.innerHTML).toContain('tv-maponly-card');
    // smooth transition: the stage gets the enter animation class on a scene switch
    expect(stageEl.classList.contains('tv-scene-enter')).toBe(true);
    expect(stageEl.innerHTML).not.toMatch(/\bstyle\s*=/i);

    pushScene('promo');
    expect(stageEl.innerHTML).toContain('tv-scene--promo-full');
    expect(stageEl.innerHTML).toContain('Day Banner');
    expect(stageEl.innerHTML).not.toMatch(/\bstyle\s*=/i);

    pushScene('price');
    expect(stageEl.innerHTML).toContain('tv-scene--prices');
    expect(stageEl.innerHTML).toContain('Зараз діє:');
    expect(stageEl.innerHTML).toContain('Нічний');
    expect(stageEl.innerHTML).not.toMatch(/\bstyle\s*=/i);

    // Twitch cannot play on a LAN page: the TV falls back to its map instead of a notice or a broken iframe
    pushScene('live');
    expect(rootEl.hidden).toBe(false);
    expect(stageEl.hidden).toBe(true);
    expect(stageEl.innerHTML).not.toContain('<iframe');

    pushScene('live-yt');
    expect(stageEl.innerHTML).toContain('tv-scene--stream');
    expect(stageEl.innerHTML).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(stageEl.innerHTML).toContain('sandbox="allow-scripts allow-same-origin allow-presentation"');
    expect(stageEl.innerHTML).not.toMatch(/\bstyle\s*=/i);

    pushScene('notice');
    expect(stageEl.innerHTML).toContain('tv-scene--announcement');
    expect(stageEl.innerHTML).toContain('Tournament!');
    expect(stageEl.innerHTML).toContain('Starts at 18:00');
    expect(stageEl.innerHTML).not.toContain('<img src=x onerror');
    expect(stageEl.innerHTML).not.toContain('<script>');
    expect(stageEl.innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(stageEl.innerHTML).toContain('Терміново'); // localized severity badge (lang uk)
    expect(stageEl.innerHTML).not.toMatch(/\bstyle\s*=/i);

    pushScene('night');
    expect(stageEl.innerHTML).toContain('tv-scene--night');
    expect(stageEl.innerHTML).toContain('/media/0123456789abcdef01234567.mp4');
    expect(stageEl.innerHTML).not.toContain(PNG_DATA_URL);
    expect(nightSceneNode.styleProps.get('--night-dim')).toBe('0.7');
    expect(stageEl.innerHTML).not.toMatch(/\bstyle\s*=/i);

    expect(reloaded).toBe(false);
  });

  it('applies Task 14 schedules/?at=, Task 15 banner crop CSSOM, largeCounters, ticker, QR UTM, video duration, and seasonal reduced-motion', async () => {
    expect(resolvePreviewAt('?at=2026-12-05T18:00:00Z')?.toISOString()).toBe('2026-12-05T18:00:00.000Z');
    expect(resolvePreviewAt('?at=invalid')).toBeNull();

    // Direct test of video carousel advancing on `ended`
    const listeners = new Map<string, Array<() => void>>();
    const mockVid = {
      duration: 14,
      currentTime: 5,
      loop: false,
      muted: false,
      play: async () => undefined,
      pause: () => undefined,
      addEventListener: (ev: string, fn: () => void) => {
        const list = listeners.get(ev) ?? [];
        list.push(fn);
        listeners.set(ev, list);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        listeners.set(ev, (listeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };
    const slideNodes = [
      {
        classList: makeMockElement().classList,
        querySelector: (s: string) => (s === 'video' ? mockVid : null),
      },
      {
        classList: makeMockElement().classList,
        querySelector: () => null,
      },
    ];
    const barEl = makeMockElement('bar');
    const mockContainer = {
      querySelector: (sel: string) => (sel === '.tv-slide__bar' ? barEl : null),
      querySelectorAll: (sel: string) => (sel === '.tv-slide' ? slideNodes : []),
    } as unknown as HTMLElement;

    const carousel = createSlideCarousel(() => mockContainer);
    carousel.start(
      [
        { id: 'v1', imageDataUrl: '/media/0123456789abcdef.mp4' },
        { id: 'img1', imageDataUrl: PNG_DATA_URL, durationSec: 8 },
      ],
      8,
    );
    expect(slideNodes[0].classList.contains('is-active')).toBe(true);
    expect(mockVid.currentTime).toBe(0);
    // Simulate loadedmetadata and then natural video end
    for (const fn of listeners.get('loadedmetadata') ?? []) fn();
    expect(barEl.style.transition).toBe('width 14s linear');
    for (const fn of listeners.get('ended') ?? []) fn();
    expect(slideNodes[1].classList.contains('is-active')).toBe(true);
    carousel.stop();

    // Direct test of seasonalCanvas under prefers-reduced-motion: a wall TV keeps a lighter animation (not hidden)
    const prevWin = (globalThis as Record<string, unknown>).window;
    const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
    const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;
    let rafCalls = 0;
    const mockCanvas = {
      hidden: true,
      width: 0,
      height: 0,
      getContext: () => ({ clearRect() {}, beginPath() {}, arc() {}, fill() {}, save() {}, restore() {}, translate() {}, moveTo() {}, quadraticCurveTo() {}, closePath() {}, stroke() {} }),
    } as unknown as HTMLCanvasElement;
    (globalThis as Record<string, unknown>).window = {
      innerWidth: 1920,
      innerHeight: 1080,
      matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as Record<string, unknown>).requestAnimationFrame = () => ++rafCalls;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = () => undefined;
    try {
      const fx = createSeasonalEffect(mockCanvas);
      fx.setTheme('snow');
      expect(rafCalls).toBe(1);
      expect(mockCanvas.hidden).toBe(false);
      fx.setTheme('none');
      expect(mockCanvas.hidden).toBe(true);
      fx.destroy();
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
      (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
    }

    // End-to-end built tv.js check for schedule resolution, largeCounters, ticker, crop CSSOM, and QR UTM
    const mediaEls = [
      { style: { objectPosition: '', transformOrigin: '', transform: '' } },
    ];
    const bannersEl = makeMockElement('tvBanners');
    const bannersOrigQsa = bannersEl.querySelectorAll;
    bannersEl.querySelectorAll = (sel: string) => (sel === '.tv-slide__img' ? (mediaEls as never) : bannersOrigQsa(sel));

    const bodyEl = makeMockElement('body');
    const tickerEl = makeMockElement('tvTicker');
    const zonesEl = makeMockElement('tvZones');
    const qrRowEl = makeMockElement('tvQrRow');
    const rootEl = makeMockElement('tvRoot');
    const stageEl = makeMockElement('tvSceneStage');

    const elements: Record<string, ReturnType<typeof makeMockElement>> = {
      tvRoot: rootEl,
      tvSceneStage: stageEl,
      tvTicker: tickerEl,
      tvLogo: makeMockElement('tvLogo'),
      tvBrand: makeMockElement('tvBrand'),
      tvTitle: makeMockElement('tvTitle'),
      tvZones: zonesEl,
      tvMap: makeMockElement('tvMap'),
      tvLegend: makeMockElement('tvLegend'),
      tvClock: makeMockElement('tvClock'),
      tvReconnect: makeMockElement('tvReconnect'),
      tvReconnectText: makeMockElement('tvReconnectText'),
      tvUpdated: makeMockElement('tvUpdated'),
      tvRight: makeMockElement('tvRight'),
      tvBanners: bannersEl,
      tvQrRow: qrRowEl,
    };

    const qrTextsEncoded: string[] = [];
    const sandbox: Record<string, unknown> = {
      console,
      AbortController,
      URL,
      URLSearchParams,
      Intl,
      JSON,
      Math,
      Date,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      VADE_QR: {
        toDataUrl: (text: string) => {
          qrTextsEncoded.push(text);
          return PNG_DATA_URL;
        },
      },
      fetch: async (url: string) => {
        if (url === '/api/status') {
          return {
            ok: true,
            json: async () => ({
              updated: '2026-03-28T14:00:00.000Z',
              pcs: [
                { id: 1, zone: 'Standard', pos: { x: 1, y: 1 }, state: 'free' },
                { id: 2, zone: 'Standard', pos: { x: 2, y: 1 }, state: 'busy' },
              ],
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            schemaVersion: 3,
            updatedAt: 55,
            lang: 'uk',
            seasonalTheme: 'snow',
            ticker: { enabled: true, speed: 90, text: { ua: 'Турнір о 20:00!', pl: 'Turniej!' } },
            slides: [
              {
                id: 'crop-slide',
                enabled: true,
                imageDataUrl: PNG_DATA_URL,
                mode: 'image_only',
                focusX: 80,
                focusY: 20,
                zoom: 1.5,
              },
            ],
            qrCards: [
              { id: 'site', enabled: true, label: 'Сайт', qrSource: 'generate', qrText: 'https://vade.pl/#book', scope: 'both' },
            ],
            scenes: [
              { id: 'default-map', name: 'Default', type: 'map_promo' },
              { id: 'kpi-map', name: 'KPI Map', type: 'map_promo', options: { largeCounters: true } },
            ],
            screens: [
              {
                id: 'hall-1',
                name: 'Hall 1',
                sceneId: 'default-map',
                schedule: [{ days: [6], from: '14:00', to: '18:00', sceneId: 'kpi-map' }],
              },
            ],
          }),
        };
      },
      location: { search: '?screen=hall-1&at=2026-03-28T14:00:00Z', origin: 'https://vade.pl' },
      navigator: {},
      document: {
        documentElement: makeMockElement('html'),
        body: bodyEl,
        title: '',
        hidden: false,
        getElementById: (id: string) => elements[id] ?? null,
        addEventListener() {},
      },
      VADE_KIOSK_CONFIG: { mode: 'site', siteUrl: 'https://vade.pl' },
    };
    sandbox.window = sandbox;

    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 35));

    // Scheduled kpi-map active at Sat 15:00 Warsaw -> largeCounters rendered
    expect(zonesEl.innerHTML).toContain('tv-kpi-row');
    expect(zonesEl.innerHTML).toContain('tv-kpi--free');
    // CSSOM banner crop applied
    expect(mediaEls[0].style.objectPosition).toBe('80% 20%');
    expect(mediaEls[0].style.transform).toBe('scale(1.5)');
    // Ticker enabled and no inline style=
    expect(tickerEl.hidden).toBe(false);
    expect(bodyEl.classList.contains('has-ticker')).toBe(true);
    expect(tickerEl.innerHTML).toContain('Турнір о 20:00!');
    expect(tickerEl.innerHTML).not.toMatch(/\bstyle\s*=/i);
    // QR URL received UTM with campaign=hall-1 without duplication across renders
    expect(qrTextsEncoded.length).toBeGreaterThanOrEqual(1);
    expect([...new Set(qrTextsEncoded)]).toEqual(['https://vade.pl/?utm_source=tv&utm_medium=screen&utm_campaign=hall-1#book']);
  });

  it('overlays emergency SSE announcement, auto-reverts after until, and renders reserved PCs & tournament 4/8/16 brackets + table', async () => {
    const makeDomNode = (tagName: string) => {
      const attrs = new Map<string, string>();
      const children: Array<ReturnType<typeof makeDomNode>> = [];
      let _text = '';
      const node = {
        tagName: tagName.toLowerCase(),
        className: '',
        id: '',
        hidden: false,
        src: '',
        alt: '',
        width: 0,
        height: 0,
        dataset: {} as Record<string, string>,
        style: { setProperty() {} },
        children,
        set textContent(v: string) {
          _text = String(v ?? '');
          children.length = 0;
        },
        get textContent(): string {
          return _text + children.map((c) => c.textContent).join(' ');
        },
        appendChild(ch: ReturnType<typeof makeDomNode>) {
          children.push(ch);
          return ch;
        },
        setAttribute(k: string, v: string) {
          attrs.set(k, String(v));
        },
        getAttribute(k: string) {
          return attrs.get(k) ?? null;
        },
        get childElementCount() {
          return children.length;
        },
        toMarkup(): string {
          const cls = node.className ? ` class="${node.className}"` : '';
          const inner = children.length ? children.map((c) => c.toMarkup()).join('') : _text;
          return `<${node.tagName}${cls}>${inner}</${node.tagName}>`;
        },
      };
      return node;
    };

    const sseHandlers = new Map<string, Array<(ev: { data: string }) => void>>();
    const stageNode = makeDomNode('div');
    const elements: Record<string, ReturnType<typeof makeMockElement> & { children?: unknown[]; appendChild?: (c: unknown) => unknown; toMarkup?: () => string }> = {
      tvRoot: makeMockElement('tvRoot'),
      tvLogo: makeMockElement('tvLogo'),
      tvBrand: makeMockElement('tvBrand'),
      tvTitle: makeMockElement('tvTitle'),
      tvZones: makeMockElement('tvZones'),
      tvMap: makeMockElement('tvMap'),
      tvLegend: makeMockElement('tvLegend'),
      tvClock: makeMockElement('tvClock'),
      tvReconnect: makeMockElement('tvReconnect'),
      tvReconnectText: makeMockElement('tvReconnectText'),
      tvUpdated: makeMockElement('tvUpdated'),
      tvRight: makeMockElement('tvRight'),
      tvBanners: makeMockElement('tvBanners'),
      tvQrRow: makeMockElement('tvQrRow'),
      tvSceneStage: Object.assign(makeMockElement('tvSceneStage'), {
        children: stageNode.children,
        appendChild: stageNode.appendChild.bind(stageNode),
        toMarkup: stageNode.toMarkup.bind(stageNode),
      }),
    };

    // Keep textContent synced on stageNode when tournament.ts clears stage.textContent = ''
    Object.defineProperty(elements.tvSceneStage, 'textContent', {
      get: () => stageNode.textContent,
      set: (v: string) => {
        stageNode.textContent = v;
      },
    });

    class MockEventSource {
      static CLOSED = 2;
      readyState = 1;
      constructor(public url: string) {}
      addEventListener(name: string, fn: (ev: { data: string }) => void) {
        const list = sseHandlers.get(name) ?? [];
        list.push(fn);
        sseHandlers.set(name, list);
      }
      close() {}
    }

    const { generateSingleEliminationBracket, generateTableMatches } = await import('../../protocol/src/tournament');

    let currentTourney: unknown = null;
    const timeouts: Array<{ fn: () => void; ms: number }> = [];
    let currentNowMs = Date.parse('2026-12-05T18:00:00.000Z');
    class MockDate extends Date {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(currentNowMs);
        else super(...(args as [string | number]));
      }
      static now() {
        return currentNowMs;
      }
    }

    const sandbox: Record<string, unknown> = {
      console,
      AbortController,
      URL,
      URLSearchParams,
      Intl,
      JSON,
      Math,
      Date: MockDate,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      encodeURIComponent,
      EventSource: MockEventSource,
      setTimeout: (fn: () => void, ms: number) => {
        timeouts.push({ fn, ms });
        return timeouts.length;
      },
      clearTimeout: () => {},
      setInterval: () => 1,
      innerWidth: 1920,
      innerHeight: 1080,
      fetch: async (url: string) => {
        if (url === '/api/map-layout') {
          return {
            ok: true,
            json: async () => ({
              version: 1,
              cols: 8,
              rows: 6,
              pcs: [{ id: 1, x: 1, y: 1 }, { id: 2, x: 2, y: 1 }],
              walls: [],
              landmarks: [],
              labels: [],
              zones: [],
            }),
          };
        }
        if (url === '/api/status') {
          return {
            ok: true,
            json: async () => ({
              updated: '2026-12-05T18:00:00.000Z',
              pcs: [
                { id: 1, zone: 'Regular', state: 'reserved', reservedFrom: '2026-12-05T18:00:00.000Z' },
                { id: 2, zone: 'Regular', state: 'free' },
              ],
            }),
          };
        }
        if (url.split('?')[0] === '/api/tv-config') {
          return {
            ok: true,
            json: async () => ({
              schemaVersion: 3,
              updatedAt: 1,
              lang: 'uk',
              slides: [],
              qrCards: [],
              scenes: [
                { id: 'map_promo', name: 'Map', type: 'map_promo' },
                { id: 'tournament', name: 'Cup', type: 'tournament' },
              ],
              screens: [{ id: 'hall-1', name: 'Hall 1', sceneId: 'map_promo' }],
            }),
          };
        }
        if (url === '/api/tournament') {
          return { ok: true, json: async () => currentTourney };
        }
        return { ok: true, json: async () => ({}) };
      },
      location: { search: '?screen=hall-1' },
      navigator: {},
      document: {
        documentElement: makeMockElement('html'),
        body: makeMockElement('body'),
        title: '',
        hidden: false,
        getElementById: (id: string) => elements[id] ?? null,
        createElement: (tag: string) => makeDomNode(tag),
        addEventListener() {},
      },
      VADE_KIOSK_CONFIG: { mode: 'lan' },
    };
    sandbox.window = sandbox;

    const tvJs = fs.readFileSync(path.join(kioskDistDir, 'tv.js'), 'utf8');
    vm.runInNewContext(tvJs, sandbox, { filename: 'tv.js' });
    await new Promise((r) => setTimeout(r, 35));

    // Reserved PC renders with distinct class & "заброньовано з HH:MM"
    expect(normState('reserved')).toBe('reserved');
    expect(elements.tvMap.innerHTML).toContain('map-pc--reserved');
    expect(elements.tvLegend.innerHTML).toContain('tv-key--reserved');
    expect(elements.tvLegend.innerHTML).toContain('заброньовано з');

    // Emergency SSE announce overlays announcement scene immediately and expires cleanly
    const emitSse = (ev: string, data: unknown) => {
      for (const h of sseHandlers.get(ev) ?? []) h({ data: JSON.stringify(data) });
    };
    emitSse('announce', {
      text: { ua: 'Зал зачиняється о 00:00', pl: 'Zamykamy o 00:00' },
      until: '2026-12-05T18:05:00.000Z',
      screens: ['hall-1'],
      severity: 'urgent',
    });
    expect(elements.tvRoot.hidden).toBe(true);
    expect(elements.tvSceneStage.hidden).toBe(false);
    expect(elements.tvSceneStage.innerHTML).toContain('Зал зачиняється о 00:00');
    expect(elements.tvSceneStage.innerHTML).not.toMatch(/\bstyle\s*=/i);

    // Advance clock past until and fire expiry timeout -> auto-reverts to map_promo
    currentNowMs = Date.parse('2026-12-05T18:05:01.000Z');
    const expiryCb = timeouts.find((t) => t.ms >= 290_000);
    expect(expiryCb).toBeTruthy();
    expiryCb?.fn();
    expect(elements.tvRoot.hidden).toBe(false);
    expect(elements.tvSceneStage.hidden).toBe(true);

    // Clear SSE command clears immediately too
    emitSse('announce', { text: 'Test 2', until: '2026-12-05T18:10:00.000Z' });
    expect(elements.tvRoot.hidden).toBe(true);
    emitSse('announce', null);
    expect(elements.tvRoot.hidden).toBe(false);

    // Switch screen to tournament scene and test 4, 8, 16 brackets + table standings
    emitSse('config', {
      schemaVersion: 3,
      updatedAt: 2,
      lang: 'uk',
      slides: [],
      qrCards: [],
      scenes: [{ id: 'tournament', name: 'Cup', type: 'tournament' }],
      screens: [{ id: 'hall-1', name: 'Hall 1', sceneId: 'tournament' }],
    });

    for (const size of [4, 8, 16] as const) {
      const teams = Array.from({ length: size }, (_, i) => `Squad ${i + 1}`);
      const matches = generateSingleEliminationBracket(teams, [1, 2, 3, 4]);
      currentTourney = {
        id: `t-${size}`,
        name: `VADE ${size} Cup`,
        game: 'CS2',
        startAt: '2026-12-05T19:00:00.000Z',
        pcIds: [1, 2, 3, 4],
        participants: teams,
        format: 'single_elimination',
        matches,
        status: 'active',
        screenIds: ['hall-1'],
        createdAt: '2026-12-05T18:00:00.000Z',
        updatedAt: '2026-12-05T18:00:00.000Z',
      };
      emitSse('tournament', currentTourney);
      const markup = stageNode.toMarkup();
      expect(markup).toContain(`VADE ${size} Cup`);
      expect(markup).toContain(`tv-bracket--${size}`);
      expect(markup).toContain('Squad 1');
      expect(markup).not.toMatch(/\bstyle\s*=/i);
    }

    // Table format standings
    const tableTeams = ['Alpha', 'Beta', 'Gamma', 'Delta'];
    emitSse('tournament', {
      id: 't-table',
      name: 'VADE League',
      game: 'Valorant',
      startAt: '2026-12-05T19:00:00.000Z',
      pcIds: [5, 6],
      participants: tableTeams,
      format: 'table',
      matches: generateTableMatches(tableTeams, [5, 6]),
      status: 'active',
      screenIds: ['hall-1'],
      createdAt: '2026-12-05T18:00:00.000Z',
      updatedAt: '2026-12-05T18:00:00.000Z',
    });
    const tableMarkup = stageNode.toMarkup();
    expect(tableMarkup).toContain('VADE League');
    expect(tableMarkup).toContain('tv-standings');
    expect(tableMarkup).toContain('Alpha');
    expect(tableMarkup).not.toMatch(/\bstyle\s*=/i);
  });
});

describe('@vade/kiosk scene helpers and modules (task 13 port)', () => {
  const lanCfg = resolveKioskConfig({ VADE_KIOSK_CONFIG: { mode: 'lan' } } as KioskWindow);
  const siteCfg = resolveKioskConfig({ VADE_KIOSK_CONFIG: { mode: 'site' } } as KioskWindow);

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolveActiveScene: per-screen scene, unknown id -> first scene, v1/v2 config -> map_promo, ?scene= preview', () => {
    const cfg = {
      scenes: [
        { id: 'main', type: 'map_promo' as const },
        { id: 'live', type: 'stream' as const },
        { id: 'bad', type: 'tournament' as unknown as 'night' },
      ],
      screens: [
        { id: 'tv-1', sceneId: 'live' },
        { id: 'tv-2', sceneId: 'gone' },
      ],
    };
    expect(resolveActiveScene(cfg, 'tv-1').id).toBe('live');
    expect(resolveActiveScene(cfg, 'tv-2').id).toBe('main');
    expect(resolveActiveScene(cfg, 'unknown').id).toBe('main');
    expect(resolveActiveScene({ schemaVersion: 2, slides: [] }, 'tv-1').type).toBe('map_promo');
    expect(resolveActiveScene(cfg, 'tv-1', 'main').id).toBe('main');
    expect(resolveActiveScene(cfg, 'tv-1', 'night').type).toBe('night');
    expect(resolveActiveScene(cfg, 'tv-1', 'nope').id).toBe('live');
  });

  it('isCardForScreen keeps main Wi-Fi rules: hall-only and Wi-Fi cards never on the public screen', () => {
    const cards = [
      { id: 'lan', label: 'Menu', qrText: 'https://example.test', scope: 'lan' as const },
      { id: 'pub', label: 'Web', qrText: 'https://example.test', scope: 'public' as const },
      { id: 'both', label: 'Web', qrText: 'https://example.test' },
      { id: 'wifi-label', label: 'Hasło Wi-Fi', qrImageDataUrl: PNG_DATA_URL, qrSource: 'upload' as const },
      { id: 'wifi-tail', label: 'x', qrText: 'hello W​IFI:T:WPA;S:VADE;P:1;;', scope: 'public' as const },
      { id: 'off', label: 'x', qrText: 'https://example.test', enabled: false },
    ];
    expect(cards.filter((c) => isCardForScreen(c, 'site')).map((c) => c.id)).toEqual(['pub', 'both']);
    // in the hall: everything except public-only cards (a Wi-Fi QR belongs in the hall)
    expect(cards.filter((c) => isCardForScreen(c, 'lan')).map((c) => c.id)).toEqual(['lan', 'both', 'wifi-label']);
    expect(isCardForScreen(null, 'lan')).toBe(false);
  });

  it('filterActiveSlides applies the startAt / endAt window, the tag filter and the image rules', () => {
    const now = Date.parse('2026-12-24T17:30:00Z'); // 18:30 Warsaw
    const slides = [
      { id: 'a', imageDataUrl: PNG_DATA_URL, startAt: '2026-12-24T18:00', endAt: '2026-12-24T20:00', tags: ['night'] },
      { id: 'b', imageDataUrl: PNG_DATA_URL, endAt: '2026-12-24T18:00' },
      { id: 'c', imageDataUrl: PNG_DATA_URL },
      { id: 'd', imageDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { id: 'e', imageDataUrl: PNG_DATA_URL, enabled: false, tags: ['night'] },
    ];
    expect(filterActiveSlides(slides, siteCfg, undefined, now).map((s) => s.id)).toEqual(['a', 'c']);
    expect(filterActiveSlides(slides, lanCfg, undefined, now).map((s) => s.id)).toEqual(['a', 'c', 'd']);
    expect(filterActiveSlides(slides, siteCfg, 'NIGHT', now).map((s) => s.id)).toEqual(['a']);
    expect(filterActiveSlides(slides, siteCfg, 'night', Date.parse('2026-12-24T19:30:00Z'))).toEqual([]);
  });

  it('filterActiveSlides uses the same weekday / daily hours rule as resolveScreenState (task 14)', () => {
    // 2026-12-25 is a Friday (5); Warsaw = UTC+1
    const slides = [
      { id: 'fri-night', imageDataUrl: PNG_DATA_URL, days: [5], timeFrom: '22:00', timeTo: '04:00' },
      { id: 'weekday-day', imageDataUrl: PNG_DATA_URL, days: [1, 2, 3, 4, 5], timeFrom: '10:00', timeTo: '18:00' },
      { id: 'always', imageDataUrl: PNG_DATA_URL },
    ];
    const ids = (iso: string) => filterActiveSlides(slides, siteCfg, undefined, Date.parse(iso)).map((s) => s.id);
    expect(ids('2026-12-25T12:00:00Z')).toEqual(['weekday-day', 'always']); // Fri 13:00
    expect(ids('2026-12-25T21:30:00Z')).toEqual(['fri-night', 'always']); // Fri 22:30
    expect(ids('2026-12-26T02:00:00Z')).toEqual(['fri-night', 'always']); // Sat 03:00, still Friday's night
    expect(ids('2026-12-26T12:00:00Z')).toEqual(['always']); // Sat 13:00
  });

  it('ticker: escaped text in the kiosk language, length-bounded speed, hidden when off or empty (task 15)', async () => {
    const { pickTickerText, renderTicker } = await import('../src/ticker');
    const ticker = { enabled: true, speed: 9999, text: { pl: 'PL <img src=x onerror=alert(1)>', ua: 'UA', en: '' } };
    expect(pickTickerText(ticker, 'uk')).toBe('UA');
    expect(pickTickerText(ticker, 'en')).toBe('PL <img src=x onerror=alert(1)>'); // falls back to another language
    expect(pickTickerText({ ...ticker, enabled: false }, 'pl')).toBe('');
    const el = makeMockElement('tvTicker') as unknown as HTMLElement;
    renderTicker(el, ticker, 'pl');
    expect(el.hidden).toBe(false);
    expect(el.innerHTML).toContain('&lt;img');
    expect(el.innerHTML).not.toContain('<img');
    expect(el.innerHTML).not.toMatch(/\bstyle\s*=/i);
    renderTicker(el, { enabled: true, speed: 50, text: {} }, 'pl');
    expect(el.hidden).toBe(true);
    expect(el.innerHTML).toBe('');
  });

  it('stream scene: own https Twitch/YouTube URL or the club stream only while it is on; never an arbitrary iframe src', () => {
    const now = new Date('2026-12-24T17:30:00Z');
    const content = (liveStream: Record<string, unknown>) => ({ siteContent: { liveStream }, now }) as never;
    expect(activeSiteStreamUrl(content({ active: true, url: 'https://twitch.tv/vade' }))).toBe('https://twitch.tv/vade');
    expect(activeSiteStreamUrl(content({ active: false, url: 'https://twitch.tv/vade' }))).toBe('');
    expect(activeSiteStreamUrl(content({ active: true, url: 'https://twitch.tv/vade', autoOffAt: '2026-12-24T17:00:00Z' }))).toBe('');
    expect(activeSiteStreamUrl(content({ active: true, url: 'https://twitch.tv/vade', autoOffAt: '2026-12-24T19:00:00Z' }))).toBe(
      'https://twitch.tv/vade',
    );
    for (const bad of ['https://evil.example.test/embed/x', 'http://twitch.tv/vade', 'javascript:alert(1)', 'https://twitch.tv/a/b']) {
      expect(resolveClubStreamEmbedUrl(bad, 'example.test', true), bad).toBeNull();
    }
    expect(resolveClubStreamEmbedUrl('https://youtu.be/dQw4w9WgXcQ', 'example.test', true)?.embedUrl).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&rel=0&modestbranding=1',
    );
  });

  it('prices scene reads malformed SiteContent safely (no throw, escaped, bounded, no NaN / [object])', () => {
    const stage = makeMockElement('tvSceneStage');
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'tvSceneStage' ? stage : null) });
    const i18n = createI18n({}, '?lang=en');
    const scene = createPricesScene();
    const mapStub = { normState: (s: unknown) => String(s) } as never;
    const render = (siteContent: unknown) =>
      scene.render({
        scene: { id: 'p', type: 'prices' },
        screenId: 'tv-1',
        cfg: {},
        status: null,
        siteContent: siteContent as never,
        now: new Date('2026-12-24T17:30:00Z'),
        kioskCfg: siteCfg,
        siteCfg: {},
        i18n,
        mapRenderer: mapStub,
        mapLabels: {},
        mapReady: true,
      });
    for (const bad of [null, {}, { zones: 'x', packages: 5 }, { zones: [null, 7, []], packages: [null, 'x'] }]) {
      expect(() => render(bad)).not.toThrow();
      expect(stage.innerHTML).toContain('tv-scene--prices');
    }
    render({
      zones: [
        null,
        {
          name: { en: '<img src=x onerror=alert(1)>' },
          rates: [null, { days: 'Mon', price: '<b>9</b>' }, { days: { en: 'D'.repeat(500) }, price: Number.NaN }],
          specs: [{ en: 'RTX' }, null],
        },
        { name: 'Flat', price: { evil: true } },
      ],
      packages: [null, { name: 'Night', price: 55.555, unit: 'zł' }],
    });
    const html = stage.innerHTML;
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
    expect(html).toContain('&lt;b&gt;9&lt;/b&gt;');
    expect(html).not.toMatch(/NaN|\[object|undefined/);
    expect(html).not.toContain('D'.repeat(41));
    expect(html).toContain('55.56');
    expect(html).not.toMatch(/\bstyle\s*=/i);
  });

  it('clock and free / busy counters appear only when switched on (TV HUD)', async () => {
    const { createMapOnlyScene } = await import('../src/scenes/mapOnly');
    const { createPromoFullScene } = await import('../src/scenes/promoFull');
    const stage = makeMockElement('tvSceneStage');
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'tvSceneStage' ? stage : null) });
    const i18n = createI18n({}, '?lang=en');
    const mapStub = {
      normState: (s: unknown) => String(s),
      indexPcs: () => new Map(),
      renderSvg: () => '<svg></svg>',
    } as never;
    const status = {
      updated: '2026-12-24T17:00:00.000Z',
      pcs: [
        { id: 1, zone: 'Standard', state: 'free' },
        { id: 2, zone: 'Standard', state: 'free' },
        { id: 3, zone: 'Standard', state: 'busy' },
      ],
    } as never;
    const state = (sceneType: 'map_only' | 'promo_full', hud: { clock: boolean; free: boolean; busy: boolean }) => ({
      scene: { id: sceneType, type: sceneType },
      screenId: 'tv-1',
      cfg: {},
      activeSlides: [],
      status,
      siteContent: null,
      now: new Date('2026-12-24T17:30:00Z'),
      hud,
      timeZone: 'Europe/Warsaw',
      kioskCfg: siteCfg,
      siteCfg: {},
      i18n,
      mapRenderer: mapStub,
      mapLabels: {},
      mapReady: true,
    });

    const mapOnly = createMapOnlyScene();
    mapOnly.render(state('map_only', { clock: false, free: false, busy: false }) as never);
    expect(stage.innerHTML).toContain('tv-scene--map-only');
    expect(stage.innerHTML).not.toContain('tv-clock');
    expect(stage.innerHTML).not.toContain('tv-kpi');
    expect(stage.innerHTML).not.toMatch(/18:\d\d/); // neither the clock nor "updated at 18:00"

    mapOnly.render(state('map_only', { clock: true, free: true, busy: false }) as never);
    expect(stage.innerHTML).toContain('tv-clock');
    expect(stage.innerHTML).toContain('18:30');
    expect(stage.innerHTML).toMatch(/tv-kpi--free"><b>2</);
    expect(stage.innerHTML).not.toContain('tv-kpi--busy');

    mapOnly.render(state('map_only', { clock: false, free: false, busy: true }) as never);
    expect(stage.innerHTML).toMatch(/tv-kpi--busy"><b>1</);
    expect(stage.innerHTML).not.toContain('tv-clock');
    mapOnly.destroy?.();

    const promo = createPromoFullScene();
    promo.render(state('promo_full', { clock: false, free: false, busy: false }) as never);
    expect(stage.innerHTML).not.toContain('tv-promofull__hud');
    promo.render(state('promo_full', { clock: true, free: true, busy: false }) as never);
    expect(stage.innerHTML).toContain('tv-promofull__clock');
    expect(stage.innerHTML).toContain('tv-promofull__kpis');
    promo.destroy?.();
  });
});

/** Just enough DOM for the scenes: real classes, attributes and listeners over a parsed tree of their HTML. */
class Node2 {
  children: Node2[] = [];
  text = '';
  attrs: Record<string, string> = {};
  listeners: Record<string, Array<() => void>> = {};
  style = { setProperty() {} } as never;
  hidden = false;
  error: unknown = null;
  duration = Number.NaN;
  currentTime = 0;
  complete = false;
  naturalWidth = 0;
  constructor(readonly tag: string) {}
  classList = {
    has: (c: string) => (this.attrs.class ?? '').split(/\s+/).includes(c),
    add: (c: string) => void (this.classList.has(c) || (this.attrs.class = `${this.attrs.class ?? ''} ${c}`.trim())),
    remove: (c: string) => void (this.attrs.class = (this.attrs.class ?? '').split(/\s+/).filter((x) => x && x !== c).join(' ')),
    toggle: (c: string, on?: boolean) => ((on ?? !this.classList.has(c)) ? this.classList.add(c) : this.classList.remove(c)),
  };
  set innerHTML(html: string) {
    this.children = [];
    const stack: Node2[] = [this];
    for (const m of html.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>|([^<]+)/gi)) {
      const top = stack[stack.length - 1];
      if (m[4] !== undefined) {
        if (m[4].trim()) {
          const t = new Node2('#text');
          t.text = m[4].trim();
          top.children.push(t);
        }
      } else if (m[1]) stack.pop();
      else {
        const el = new Node2(m[2].toLowerCase());
        for (const a of m[3].matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) el.attrs[a[1]] = a[2] ?? '';
        top.children.push(el);
        if (!['img', 'br', 'input'].includes(el.tag)) stack.push(el);
      }
    }
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join(' ');
  }
  set textContent(v: string) {
    this.children = [];
    this.text = v;
  }
  querySelectorAll(sel: string): Node2[] {
    const [, tag, cls] = /^([a-z0-9]*)(?:\.([\w-]+))?$/.exec(sel) ?? [];
    const hit = (n: Node2) => (!tag || n.tag === tag) && (!cls || n.classList.has(cls));
    return this.children.flatMap((c) => [...(hit(c) ? [c] : []), ...c.querySelectorAll(sel)]);
  }
  querySelector(sel: string) {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  addEventListener(ev: string, fn: () => void) {
    (this.listeners[ev] ??= []).push(fn);
  }
  removeEventListener(ev: string, fn: () => void) {
    this.listeners[ev] = (this.listeners[ev] ?? []).filter((x) => x !== fn);
  }
  fire(ev: string) {
    for (const fn of [...(this.listeners[ev] ?? [])]) fn();
  }
}

describe('prices scene', () => {
  const rate = (price: number, days: string) => ({ days, hours: '06:00', price });
  const zone = (name: string, over: object = {}) => ({ name, rates: [rate(10, 'Pn – Czw'), rate(13, 'Pt – Nd')], specs: ['RTX 5070'], ...over });
  const WEEKDAY = new Date('2026-12-15T14:00:00Z');
  const WEEKEND = new Date('2026-12-19T14:00:00Z');
  let stage: Node2;
  const setup = (width = 1920, height = 1080) => {
    stage = new Node2('div');
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'tvSceneStage' ? stage : null) });
    vi.stubGlobal('window', { innerWidth: width, innerHeight: height });
    const scene = createPricesScene();
    const render = (siteContent: unknown, opts: { options?: object; now?: Date; lang?: string } = {}) =>
      scene.render({
        scene: { id: 'p', type: 'prices', options: opts.options },
        screenId: 'tv-1',
        cfg: {},
        status: null,
        siteContent: siteContent as never,
        now: opts.now ?? WEEKDAY,
        kioskCfg: {} as never,
        siteCfg: {},
        i18n: createI18n({}, `?lang=${opts.lang ?? 'pl'}`),
        mapRenderer: {} as never,
        mapLabels: {},
        mapReady: true,
      } as never);
    return { scene, render };
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const main = () => stage.querySelectorAll('.tv-pz-main').map((m) => m.textContent.replace(/\s+/g, ' ').trim());

  it('shows the tariff of the moment as the main price, the other one next to it', () => {
    const { render } = setup();
    render({ zones: [zone('Standard')] });
    expect(main()[0]).toMatch(/^Teraz · Pn – Czw 10 zł/);
    expect(stage.querySelector('.tv-pz-alt')?.textContent).toContain('13');
    render({ zones: [zone('Standard')] }, { now: WEEKEND, lang: 'uk' });
    expect(main()[0]).toMatch(/^Зараз · Pt – Nd 13 zł/);
  });

  it('three or more tariffs: no guess about which one is on', () => {
    const { render } = setup();
    render({ zones: [zone('VIP', { rates: [rate(18, 'Pn – Czw'), rate(22, 'Pt – Nd'), rate(25, 'Święta')] })] });
    expect(stage.querySelector('.is-now')).toBeNull();
    expect(stage.querySelector('.tv-pz-tariff')).toBeNull();
    expect(stage.querySelectorAll('.tv-pz-alt')).toHaveLength(2);
  });

  it('a zone without a price says to ask the administrator, in every language', () => {
    const { render } = setup();
    const content = { zones: [zone('Standard'), { name: 'PS5', price: '' }] };
    const expected: Record<string, string> = {
      pl: 'O cenę zapytaj administratora',
      uk: 'Ціну уточнюйте в адміністратора',
      en: 'Ask the administrator for the price',
      ru: 'Цену уточняйте у администратора',
    };
    for (const [lang, text] of Object.entries(expected)) {
      render(content, { lang });
      expect(stage.querySelectorAll('.tv-pz-ask').map((a) => a.textContent)).toEqual([expect.stringContaining(text)]);
    }
  });

  it('a package shows złoty and its unit, and stands out only when the club marked it', () => {
    const { render } = setup();
    render({ packages: [{ name: 'Noc', price: 55, unit: 'pakiet' }, { name: '5h', price: 42, unit: 'zł', featured: true }, { name: '3h', price: 27, badge: 'Nowość' }] });
    const cards = stage.querySelectorAll('.tv-pz-pack');
    expect(cards.map((c) => c.querySelector('.tv-pz-price')?.textContent.replace(/\s+/g, ' ').trim())).toEqual(['55 zł pakiet', '42 zł', '27 zł']);
    expect(cards.map((c) => c.querySelector('.tv-pz-badge')?.textContent.trim() ?? '')).toEqual(['', 'Najlepsza cena', 'Nowość']);
    expect(cards.map((c) => c.classList.has('is-featured'))).toEqual([false, true, false]);
  });

  it('never drops a zone or a package: what does not fit goes to the next page', () => {
    const { render } = setup();
    const zones = Array.from({ length: 16 }, (_, i) => zone(`Z${i + 1}`, i % 4 === 3 ? { rates: undefined } : {}));
    const packages = Array.from({ length: 16 }, (_, i) => ({ name: `P${i + 1}`, price: 10 + i }));
    for (const [w, h] of [[1920, 1080], [1080, 1920]]) {
      const one = setup(w, h);
      one.render({ zones, packages });
      const names = stage.querySelectorAll('h2').map((n) => n.textContent.trim());
      for (const item of [...zones, ...packages]) expect(names).toContain(item.name);
      expect(stage.querySelectorAll('.tv-pz-dot')).toHaveLength(stage.querySelectorAll('.tv-pz-page').length);
      for (const page of stage.querySelectorAll('.tv-pz-page')) expect(page.querySelectorAll('.tv-pz-card').length).toBeLessThanOrEqual(4);
    }
    render({ zones: zones.slice(0, 2), packages: packages.slice(0, 1) });
  });

  it('pages: a few packages share the page of the zones, a full screen gives them their own', () => {
    const z = (priced: boolean) => ({ rates: priced ? [{}] : [] }) as never;
    const p = (n: number) => Array.from({ length: n }, () => ({}) as never);
    const shape = (zones: never[], packs: never[], portrait = false) =>
      buildPricePages(zones, packs, portrait).map((x) => [x.zones.length, x.asks.length, x.packages.length]);
    expect(shape([z(true), z(true), z(false), z(false)], p(1))).toEqual([[2, 2, 1]]);
    expect(shape([z(true), z(true), z(true), z(false)], p(2))).toEqual([[3, 1, 0], [0, 0, 2]]);
    expect(shape([z(true), z(true), z(true), z(true)], p(3))).toEqual([[4, 0, 3]]);
    expect(shape(Array.from({ length: 6 }, () => z(true)), p(5))).toEqual([[4, 0, 0], [2, 0, 0], [0, 0, 4], [0, 0, 1]]);
    expect(shape([z(true), z(true), z(true)], p(1), true)).toEqual([[3, 0, 0], [0, 0, 1]]);
    expect(shape([], [])).toEqual([]);
  });

  it('turns the pages by itself, keeps the page on a re-render, and stops when the scene is left', () => {
    vi.useFakeTimers();
    const { scene, render } = setup();
    const content = { zones: Array.from({ length: 6 }, (_, i) => zone(`Z${i}`)) };
    render(content);
    const active = () => stage.querySelectorAll('.tv-pz-page').findIndex((x) => x.classList.has('is-active'));
    expect(active()).toBe(0);
    vi.advanceTimersByTime(PRICE_PAGE_SEC * 1000);
    expect(active()).toBe(1);
    render(content); // the 5 s tick: nothing changed
    expect(active()).toBe(1);
    render({ zones: content.zones.map((z) => ({ ...z, badge: 'Hit' })) });
    expect(active()).toBe(1);
    vi.advanceTimersByTime(PRICE_PAGE_SEC * 1000);
    expect(active()).toBe(0);
    scene.destroy?.();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('per-TV filter: chosen zones, only packages, and a placeholder instead of an empty screen', () => {
    const { render } = setup();
    const content = { zones: [zone('Standard'), zone('VIP')], packages: [{ name: 'Noc', price: 55 }] };
    render(content, { options: { priceZones: ['vip'], pricesView: 'zones' } });
    expect(stage.querySelectorAll('h2').map((n) => n.textContent.trim())).toEqual(['VIP']);
    expect(stage.querySelector('.tv-pz-card')!.classList.has('tv-pz--c2')).toBe(true); // the zone keeps its colour on every TV
    render(content, { options: { pricesView: 'packages' } });
    expect(stage.querySelectorAll('.tv-pz-card')).toHaveLength(0);
    expect(stage.querySelectorAll('.tv-pz-pack')).toHaveLength(1);
    render({});
    expect(stage.querySelector('.tv-pz-empty')?.textContent).toContain('Cennik');
  });
});

describe('prices scene: table look', () => {
  const zone = (name: string, over: object = {}) => ({
    name,
    rates: [
      { days: 'Pn – Czw', price: 16, blocks: [{ h: 5, price: 55 }, { h: 3, price: 39 }] },
      { days: 'Pt – Nd', price: 18, blocks: [{ h: 3, price: 64 }] },
    ],
    ...over,
  });
  const render = (siteContent: unknown, lang = 'pl', size = [1920, 1080]) => {
    const stage = new Node2('div');
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'tvSceneStage' ? stage : null) });
    vi.stubGlobal('window', { innerWidth: size[0], innerHeight: size[1] });
    createPricesScene().render({
      scene: { id: 'p', type: 'prices', options: { pricesLayout: 'table' } },
      screenId: 'tv-1',
      cfg: {},
      status: null,
      siteContent,
      now: new Date('2026-12-15T14:00:00Z'),
      kioskCfg: {},
      siteCfg: {},
      i18n: createI18n({}, `?lang=${lang}`),
      mapRenderer: {},
      mapLabels: {},
      mapReady: true,
    } as never);
    return stage;
  };
  const texts = (root: Node2, sel: string) => root.querySelectorAll(sel).map((n) => n.textContent.replace(/\s+/g, ' ').trim());
  afterEach(() => void vi.unstubAllGlobals());

  it('a row per tariff, a column per number of hours, the price of one hour under it', () => {
    const stage = render({ zones: [zone('Standard')] });
    expect(texts(stage, '.tv-pt-cols')).toEqual(['1 godz. 3 godz. 5 godz.']);
    const rows = stage.querySelectorAll('.tv-pt-row');
    expect(texts(rows[0], '.tv-pt-cell')).toEqual(['16 PLN', '39 13 zł/h', '55 11 zł/h']);
    expect(texts(rows[1], '.tv-pt-cell')).toEqual(['18 PLN', '64 21,33 zł/h', '–']);
    expect(rows.map((r) => r.classList.has('is-now'))).toEqual([true, false]);
  });

  it('marks the cheapest hour only when a longer block really is cheaper', () => {
    const rows = render({ zones: [zone('Standard')] }).querySelectorAll('.tv-pt-row');
    expect(texts(rows[0], '.is-best')).toEqual(['55 11 zł/h']);
    expect(rows[1].querySelectorAll('.is-best')).toHaveLength(0); // 21.33 an hour is dearer than 18
  });

  it('works without blocks, and bad blocks are ignored', () => {
    const bad = [{ h: 1, price: 5 }, { h: 2.5, price: 5 }, { h: 3, price: 0 }, { h: 4, price: 'x' }, null, { h: 99, price: 1 }, { h: 6, price: Number.NaN }];
    const stage = render({ zones: [zone('A', { rates: [{ days: 'Pn', price: 10, blocks: bad }] }), zone('B', { rates: undefined, price: 12 })] });
    expect(texts(stage, '.tv-pt-cols')).toEqual(['1 godz.', '1 godz.']);
    expect(texts(stage, '.tv-pt-days')).toEqual(['Pn', 'Codziennie']);
    expect(stage.textContent).not.toMatch(/NaN|undefined|\[object/);
  });

  it('names are not doubled by the words above them; only the night package has a moon', () => {
    const stage = render({ zones: [zone('Strefa Stream')], packages: [{ name: { pl: 'Pakiet nocny' }, price: 55, unit: 'pakiet', bonus: '<b>+</b>' }, { name: 'Pakiet', price: 70, unit: 'zł' }] });
    expect(texts(stage, 'h2')).toEqual(['Stream', 'nocny', 'Pakiet']);
    expect(texts(stage, '.tv-pt-packprice')).toEqual(['55 PLN / pakiet', '70 PLN']);
    expect(stage.querySelectorAll('.tv-pt-pack').map((p) => p.classList.has('is-night'))).toEqual([true, false]);
    expect(stage.querySelector('.tv-pt-bonus')!.querySelectorAll('b')).toHaveLength(0); // text, not markup
  });

  it('never drops a zone or a package', () => {
    const zones = Array.from({ length: 16 }, (_, i) => zone(`Z${i + 1}`, i % 4 === 3 ? { rates: undefined } : {}));
    const packages = Array.from({ length: 7 }, (_, i) => ({ name: `P${i + 1}`, price: 10 + i }));
    for (const size of [[1920, 1080], [1080, 1920]]) {
      for (const n of [1, 2, 3, 4, 5, 16]) {
        for (const p of [0, 1, 2, 3, 7]) {
          const names = texts(render({ zones: zones.slice(0, n), packages: packages.slice(0, p) }, 'uk', size), 'h2').sort();
          expect(names).toEqual([...zones.slice(0, n), ...packages.slice(0, p)].map((x) => x.name).sort());
        }
      }
    }
  });
});

describe('carousel with files that cannot be loaded', () => {
  const build = (srcs: string[]) => {
    const box = new Node2('div');
    box.innerHTML = srcs.map((x) => `<div class="tv-slide">${/mp4/.test(x) ? `<video class="tv-slide__img" src="${x}"></video>` : `<img class="tv-slide__img" src="${x}">`}</div>`).join('');
    const broken = vi.fn();
    const carousel = createSlideCarousel(() => box as never);
    carousel.start(srcs.map((x, i) => ({ id: String(i), imageDataUrl: x })), 8, broken);
    const active = () => box.querySelectorAll('.tv-slide').findIndex((x) => x.classList.has('is-active'));
    return { box, broken, carousel, active };
  };
  afterEach(() => void vi.useRealTimers());

  it('a video that failed while it was waiting is skipped at once', () => {
    vi.useFakeTimers();
    const { box, active, broken, carousel } = build(['a.png', 'b.mp4', 'c.png']);
    box.querySelector('video')!.fire('error');
    expect(active()).toBe(0);
    vi.advanceTimersByTime(8000);
    expect(active()).toBe(2);
    vi.advanceTimersByTime(8000);
    expect(active()).toBe(0);
    expect(broken).not.toHaveBeenCalled();
    carousel.stop();
  });

  it('nothing can be loaded: the scene is told, so that a fallback replaces the black frame', () => {
    vi.useFakeTimers();
    const one = build(['a.png']);
    one.box.querySelector('img')!.fire('error');
    vi.advanceTimersByTime(1);
    expect(one.broken).toHaveBeenCalledTimes(1);
    const two = build(['a.png', 'b.mp4']);
    two.box.querySelector('video')!.fire('error');
    two.box.querySelector('img')!.fire('error');
    vi.advanceTimersByTime(1);
    expect(two.broken).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('ticker lines by screen', () => {
  it('joins the lines of this TV and leaves out the others', async () => {
    const { pickTickerText } = await import('../src/ticker');
    const ticker = {
      enabled: true,
      text: { pl: 'wspólny' },
      items: [
        { id: 'a', enabled: true, text: { pl: 'bar', ua: 'бар' }, screens: ['bar'] },
        { id: 'b', enabled: false, text: { pl: 'off' } },
      ],
    };
    expect(pickTickerText(ticker, 'uk', 'bar')).toBe('wspólny   •   бар');
    expect(pickTickerText(ticker, 'pl', 'hall')).toBe('wspólny');
    expect(pickTickerText({ ...ticker, screens: ['hall'] }, 'pl', 'bar')).toBe('bar');
  });
});
