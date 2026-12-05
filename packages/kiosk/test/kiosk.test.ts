import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildKiosk, kioskDistDir } from '../scripts/build.mjs';
import {
  DEFAULT_SCREEN_ID,
  resolveKioskConfig,
  resolvePreviewAt,
  resolveScreenId,
  sanitizeScreenId,
  type KioskWindow,
} from '../src/config';
import { createSeasonalEffect } from '../src/effects/seasonalCanvas';
import { createSlideCarousel } from '../src/scenes/carousel';
import { extractNum, normState } from '../src/mapRenderer';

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
        if (url === '/api/tv-config') {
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
        if (url === '/api/tv-config') {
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
    expect(lanElements.tvIdentifyId.textContent).toBe('lobby-1');
    expect(lanElements.tvIdentifyMeta.textContent).toBe('Main Lobby · 1920×1080');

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
        { id: 'notice', name: 'Notice', type: 'announcement', options: { title: 'Tournament!', body: 'Starts at 18:00', severity: 'urgent' } },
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
        hostname: '192.168.1.10',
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

    pushScene('live');
    expect(stageEl.innerHTML).toContain('tv-scene--stream');
    expect(stageEl.innerHTML).toContain('https://player.twitch.tv/?channel=vade_club');
    expect(stageEl.innerHTML).toContain('parent=192.168.1.10');
    expect(stageEl.innerHTML).not.toMatch(/\bstyle\s*=/i);

    pushScene('notice');
    expect(stageEl.innerHTML).toContain('tv-scene--announcement');
    expect(stageEl.innerHTML).toContain('Tournament!');
    expect(stageEl.innerHTML).toContain('Starts at 18:00');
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

    // Direct test of seasonalCanvas respecting prefers-reduced-motion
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
      expect(rafCalls).toBe(0);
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
        if (url === '/api/tv-config') {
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
