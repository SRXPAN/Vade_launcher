import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildKiosk, kioskDistDir } from '../scripts/build.mjs';
import { resolveKioskConfig, type KioskWindow } from '../src/config';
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

    expect(openedSseUrl).toBe('/api/events');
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
});
