import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildAgentConfig,
  buildSitePayload,
  compareVersions,
  defaultMapLayout,
  defaultPublicTvConfig,
  defaultSettings,
  defaultTvConfig,
  diskLevel,
  formatGb,
  isSafePublicTvImageRef,
  isSafeQrText,
  isWifiQrText,
  LANDMARK_KINDS,
  MAP_LIMITS,
  MAX_MAP_LAYOUT_BYTES,
  orderQueue,
  parseNameList,
  publicPcStatus,
  sanitizePublicMapLayout,
  PUBLIC_MAP_LIMITS,
  sanitizePublicTvConfig,
  sanitizeQrText,
  SEED_PCS,
  sitePayloadSignature,
  SUPPORTED_TV_SCHEMA_VERSIONS,
  toPublicMapLayout,
  toPublicTvConfig,
  TV_LIMITS,
  TV_PUBLIC_MAX_BODY_BYTES,
  TV_SCHEMA_VERSION,
  validatePublicTvPayload,
  worstDiskLevel,
  type AgentStatus,
  type PcRuntime,
  sanitizeSiteContent,
  type SiteContent,
} from '../src/index';

const status = (over: Partial<AgentStatus> = {}): AgentStatus => ({
  state: 'idle',
  job: null,
  lastJob: null,
  nextRunAt: null,
  pendingPower: null,
  configRev: null,
  steamcmdInstalled: true,
  dryRun: false,
  occupancy: 'free',
  ...over,
});
const rt = (over: Partial<PcRuntime> = {}): PcRuntime => ({
  pcId: 1,
  link: 'online',
  info: null,
  status: status(),
  sleeping: false,
  lastSeen: null,
  lastError: null,
  wolSentAt: null,
  ...over,
});

describe('public status for the website', () => {
  it('maps the runtime to free / occupied / maintenance / offline', () => {
    expect(publicPcStatus(undefined)).toBe('offline');
    expect(publicPcStatus(rt({ link: 'offline' }))).toBe('offline');
    expect(publicPcStatus(rt({ link: 'auth-failed' }))).toBe('offline');
    expect(publicPcStatus(rt())).toBe('free');
    expect(publicPcStatus(rt({ status: status({ occupancy: 'occupied' }) }))).toBe('occupied');
    expect(publicPcStatus(rt({ status: status({ state: 'updating', occupancy: 'occupied' }) }))).toBe('maintenance');
    expect(publicPcStatus(rt({ status: status({ state: 'steam-login' }) }))).toBe('maintenance');
    // unknown never advertises a seat as free
    expect(publicPcStatus(rt({ status: status({ occupancy: 'unknown' }) }))).toBe('occupied');
    expect(publicPcStatus(rt({ status: status({ occupancy: undefined }) }))).toBe('occupied');
  });

  it('builds a payload without any private data', () => {
    const pcs = [{ ...SEED_PCS[1], name: 'Біля вікна' }, SEED_PCS[0], SEED_PCS[13]];
    const p = buildSitePayload(pcs, (id) => (id === 1 ? rt({ status: status({ occupancy: 'occupied' }) }) : undefined), new Date('2026-11-21T14:30:00Z'));
    expect(p).toEqual({
      updatedAt: '2026-11-21T14:30:00.000Z',
      pcs: [
        { id: 1, zone: 'Regular', status: 'occupied' },
        { id: 2, zone: 'Regular', status: 'offline' },
        { id: 18, zone: 'Stream', status: 'offline' },
      ],
    });
    const json = JSON.stringify(p);
    for (const secret of ['10.70.4.', '30:56:0f', 'Біля вікна', 'mac', 'ip']) expect(json).not.toContain(secret);
  });

  it('signature ignores the timestamp', () => {
    const a = buildSitePayload(SEED_PCS, () => undefined, new Date(1));
    const b = buildSitePayload(SEED_PCS, () => undefined, new Date(2));
    expect(sitePayloadSignature(a)).toBe(sitePayloadSignature(b));
    const c = buildSitePayload(SEED_PCS, (id) => (id === 5 ? rt() : undefined), new Date(2));
    expect(sitePayloadSignature(c)).not.toBe(sitePayloadSignature(a));
  });

  it('strips Wi-Fi credentials, LAN-only QR cards, and localServer fields from public TV config', () => {
    const pub = toPublicTvConfig({
      ...defaultTvConfig(),
      updatedAt: 1700000999,
      localServerEnabled: true,
      localServerPort: 7425,
      qrCards: [
        {
          id: 'wifi-card',
          enabled: true,
          label: 'Club Wi-Fi',
          qrSource: 'generate',
          qrText: 'WIFI:T:WPA;S:VADE_INTERNAL_SSID;P:SuperSecretWifiPass;;',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'public',
        },
        {
          id: 'lan-card',
          enabled: true,
          label: 'Staff Door Code',
          sublabel: 'LAN ONLY SECRET',
          qrSource: 'generate',
          qrText: 'STAFF-9911',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'lan',
        },
        {
          id: 'pub-card',
          enabled: true,
          label: 'Instagram',
          qrSource: 'generate',
          qrText: 'https://instagram.com/vadeclub',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'both',
        },
        {
          id: 'zw-wifi',
          enabled: true,
          label: 'Obfuscated',
          qrSource: 'generate',
          qrText: '\u200BWIFI:T:WPA;S:VADE_ZW_SSID;P:ZeroWidthPass;;',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'public',
        },
      ],
    });

    const json = JSON.stringify(pub);
    for (const secret of [
      'WIFI:',
      'VADE_INTERNAL_SSID',
      'SuperSecretWifiPass',
      'VADE_ZW_SSID',
      'ZeroWidthPass',
      'localServerPort',
      'localServerEnabled',
      'autoPublish',
      'Staff Door Code',
      'LAN ONLY SECRET',
      'STAFF-9911',
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(pub.qrCards.map((c) => c.id)).toEqual(['pub-card']);
  });

  it('publishes TV screens as {id, sceneId} only — never their names (review 12)', () => {
    const local = {
      ...defaultTvConfig(),
      screens: [
        { id: 'lobby-1', name: 'Фойє біля каси Івана', sceneId: 'map_promo' },
        { id: 'bar', name: 'Bar 192.0.2.10', sceneId: 'map_promo' },
        { id: 'bad id!', name: 'x', sceneId: 'map_promo' },
      ],
    };
    const pub = toPublicTvConfig(local);
    // Screens ARE published: the site accepts heartbeats only for ids listed here.
    expect(pub.screens).toEqual([
      { id: 'lobby-1', sceneId: 'map_promo' },
      { id: 'bar', sceneId: 'map_promo' },
    ]);
    const json = JSON.stringify(pub);
    expect(json).not.toContain('Фойє');
    expect(json).not.toContain('192.0.2.10');
    expect(json).not.toMatch(/"name"/);

    // The public sanitizer (also generated for the site) drops names from a raw payload too.
    const raw = { ...pub, screens: [{ id: 'lobby-1', name: 'Secret name', sceneId: 'map_promo', ip: '192.0.2.5' }] };
    expect(sanitizePublicTvConfig(raw).screens).toEqual([{ id: 'lobby-1', sceneId: 'map_promo' }]);
  });

  it('publishes TV scenes without names; stream URLs are https Twitch/YouTube only; texts are bounded (task 13)', () => {
    const local = {
      ...defaultTvConfig(),
      scenes: [
        { id: 'hall', name: 'Зал біля каси Івана 192.0.2.10', type: 'map_promo' },
        { id: 'live', name: 'Secret stream name', type: 'stream', options: { streamUrl: 'https://www.twitch.tv/vade_club', muted: true } },
        { id: 'evil', name: 'x', type: 'stream', options: { streamUrl: 'https://evil.example.test/embed/abc' } },
        { id: 'http', name: 'x', type: 'stream', options: { streamUrl: 'http://www.youtube.com/watch?v=dQw4w9WgXcQ' } },
        { id: 'js', name: 'x', type: 'stream', options: { streamUrl: 'javascript:alert(1)//twitch.tv/x' } },
        {
          id: 'note',
          name: 'x',
          type: 'announcement',
          options: { title: `Tur​niej ${'T'.repeat(300)}`, body: 'B'.repeat(2000), severity: 'urgent', extra: '<script>' },
        },
        { id: 'future', name: 'x', type: 'future_unknown_scene' },
      ],
      screens: [
        { id: 'lobby-1', name: 'Фойє', sceneId: 'live' },
        { id: 'bar', name: 'Bar 192.0.2.11', sceneId: 'future' },
        { id: 's-evil', name: 'E', sceneId: 'evil' },
        { id: 's-http', name: 'H', sceneId: 'http' },
        { id: 's-js', name: 'J', sceneId: 'js' },
        { id: 's-note', name: 'N', sceneId: 'note' },
      ],
    };
    const pub = toPublicTvConfig(local as unknown as Parameters<typeof toPublicTvConfig>[0]);
    const json = JSON.stringify(pub);
    for (const secret of ['Івана', '192.0.2.10', '192.0.2.11', 'Secret stream name', 'Фойє', 'evil.example', 'javascript', '<script>']) {
      expect(json, secret).not.toContain(secret);
    }
    expect(json).not.toMatch(/"name"/);
    expect(pub.scenes?.map((s) => s.id)).toEqual(['hall', 'live', 'evil', 'http', 'js', 'note']);
    expect(pub.scenes?.[1].options).toEqual({ streamUrl: 'https://www.twitch.tv/vade_club', muted: true });
    for (const i of [2, 3, 4]) expect(pub.scenes?.[i].options?.streamUrl, String(i)).toBeUndefined();
    const note = pub.scenes?.[5].options;
    expect(note?.title?.startsWith('Turniej ')).toBe(true);
    expect(note?.title?.length).toBeLessThanOrEqual(120);
    expect(note?.body?.length).toBeLessThanOrEqual(600);
    expect(note?.severity).toBe('urgent');
    // a screen on an unknown scene falls back to the first scene
    expect(pub.screens).toEqual([
      { id: 'lobby-1', sceneId: 'live' },
      { id: 'bar', sceneId: 'hall' },
      { id: 's-evil', sceneId: 'evil' },
      { id: 's-http', sceneId: 'http' },
      { id: 's-js', sceneId: 'js' },
      { id: 's-note', sceneId: 'note' },
    ]);
    // The generated site sanitizer (same function) drops names from a raw v3 POST as well
    const raw = { schemaVersion: 3, scenes: [{ id: 'a', name: 'Leak', type: 'night', options: { dimOpacity: 5 } }] };
    const fromRaw = sanitizePublicTvConfig(raw);
    expect(JSON.stringify(fromRaw)).not.toContain('Leak');
    expect(fromRaw.scenes).toEqual([{ id: 'a', type: 'night', options: { dimOpacity: 0.9 } }]);
  });

  it('publishes schedules, seasonal theme, crop and ticker without names, Wi-Fi texts or unknown fields (tasks 14-15)', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const local = {
      ...defaultTvConfig(),
      seasonalTheme: 'snow',
      ticker: {
        enabled: true,
        speed: 90,
        text: { pl: 'Turniej w sobotę <b>', ua: 'WIFI:T:WPA;S:VADE;P:TEST-secret-pass;;', en: 'Wi-Fi: VADE / TEST-secret-pass' },
        note: 'Ivan 192.0.2.10',
      },
      scenes: [
        { id: 'hall', name: 'Зал біля каси Івана', type: 'map_promo', options: { largeCounters: true } },
        { id: 'night', name: 'Night for Ivan', type: 'night' },
      ],
      screens: [
        {
          id: 'lobby-1',
          name: 'Фойє біля каси Івана',
          sceneId: 'hall',
          seasonalTheme: 'halloween',
          schedule: [{ days: [5, 6], from: '22:00', to: '06:00', sceneId: 'night', name: 'Ivan rule', ip: '192.0.2.11' }],
          ip: '192.0.2.12',
        },
      ],
      slides: [
        {
          id: 's1',
          enabled: true,
          imageDataUrl: png,
          mode: 'image_only',
          focusX: 30,
          focusY: 70,
          zoom: 1.5,
          days: [1, 2],
          timeFrom: '10:00',
          timeTo: '18:00',
          note: 'Ivan 02:00:00:00:00:01',
        },
        // a LAN-only video asset never reaches the website (only /media/ videos do)
        { id: 's2', enabled: true, imageDataUrl: '/tv-assets/0123456789abcdef.mp4', mode: 'image_only' },
      ],
    };
    const pub = toPublicTvConfig(local as unknown as Parameters<typeof toPublicTvConfig>[0]);
    const json = JSON.stringify(pub);
    for (const secret of ['Фойє', 'Івана', 'Ivan', '192.0.2.', '02:00:00:00:00:01', 'TEST-secret-pass', 'WIFI:', '/tv-assets/']) {
      expect(json, secret).not.toContain(secret);
    }
    expect(json).not.toMatch(/"name"|"ip"|"note"|localServer/);
    expect(pub.seasonalTheme).toBe('snow');
    expect(pub.ticker).toEqual({ enabled: true, speed: 90, text: { pl: 'Turniej w sobotę <b>' } });
    expect(pub.screens).toEqual([
      {
        id: 'lobby-1',
        sceneId: 'hall',
        seasonalTheme: 'halloween',
        schedule: [{ days: [5, 6], from: '22:00', to: '06:00', sceneId: 'night' }],
      },
    ]);
    expect(pub.slides[0]).toMatchObject({ focusX: 30, focusY: 70, zoom: 1.5, days: [1, 2], timeFrom: '10:00', timeTo: '18:00' });
    expect(pub.slides[1].imageDataUrl).toBe('');
    // The site-side sanitizer (same function, generated) gives the same result from a raw POST.
    expect(sanitizePublicTvConfig(JSON.parse(JSON.stringify(local)), pub.updatedAt)).toEqual(pub);
  });

  it('strips IPs, MACs, PC names, and service notes from public map layout', () => {
    const res = toPublicMapLayout({
      version: 1,
      cols: 12,
      rows: 8,
      clubKey: 'super-secret-club-key',
      pcs: [
        {
          id: 1,
          x: 2,
          y: 3,
          ip: '192.0.2.112',
          mac: '02:00:00:00:00:88',
          name: 'Біля вікна',
          serviceNote: { outOfService: true, text: 'Залипає пробіл', author: 'Admin' },
        },
      ],
      walls: [{ x1: 0, y1: 0, x2: 12, y2: 0, secret: 'wall-note' }],
      landmarks: [{ id: 'ent', kind: 'entrance', x: 1, y: 1, rot: 0, operatorName: 'Ivan' }],
      labels: [{ id: 'l1', text: 'Regular', x: 2, y: 2, note: 'private' }],
      zones: [{ id: 'z1', name: 'Regular', x: 0, y: 0, w: 4, h: 4, color: '#4f8cff', extra: 'hidden' }],
    });
    if (!res.ok) throw new Error(res.code);
    const pub = res.layout;

    const json = JSON.stringify(pub);
    for (const secret of [
      'super-secret-club-key',
      '192.0.2.112',
      '02:00:00:00:00:88',
      'Біля вікна',
      'Залипає пробіл',
      'wall-note',
      'operatorName',
      'private',
      'hidden',
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(pub.pcs).toEqual([{ id: 1, x: 2, y: 3 }]);
  });
});

/** Every [parentKey, key] pair in a JSON value, e.g. ['zones', 'name']. */
function keyPaths(v: unknown, parent = ''): Array<[string, string]> {
  if (Array.isArray(v)) return v.flatMap((x) => keyPaths(x, parent));
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => [[parent, k] as [string, string], ...keyPaths(x, k)]);
}

function publicMap(input: unknown) {
  const res = toPublicMapLayout(input);
  if (!res.ok) throw new Error(res.code);
  return res.layout;
}

describe('public map privacy', () => {
  const dirty = {
    version: 1,
    cols: 20,
    rows: 10,
    pcs: [
      { id: 1, x: 1, y: 1, ip: '192.0.2.21', mac: '02:00:00:00:00:21', name: 'Біля вікна' },
      { id: 2, x: 2, y: 1, ip: '192.0.2.22', mac: '02:00:00:00:00:22', name: 'VIP-2' },
    ],
    walls: [{ x1: 0, y1: 0, x2: 20, y2: 0 }],
    landmarks: [
      { id: 'door', kind: 'entrance', x: 1.5, y: 0.5, rot: 0 },
      { id: 'rack', kind: 'server', x: 5.5, y: 5.5, rot: 0 },
      { id: 'wc', kind: 'wc', x: 8.5, y: 5.5, rot: 90 },
    ],
    labels: [
      { id: 'l1', text: 'Stream', x: 3, y: 3, zone: 'Stream' },
      { id: 'l2', text: 'WIFI:T:WPA;S:CLUB;P:pass;;', x: 4, y: 4 },
      { id: 'l3', text: 'Пароль 1234', x: 5, y: 5 },
      { id: 'l4', text: 'Bar', x: 6, y: 6, zone: 'Wi-Fi zone' },
      { id: 'l5', text: '‮Bar​⁦﻿ ', x: 7, y: 7 },
    ],
    zones: [
      { id: 'z1', name: 'VIP', x: 0, y: 0, w: 4, h: 3, color: '#EAB308' },
      { id: 'z2', name: 'Free WiFi', x: 6, y: 6, w: 2, h: 2, color: '#10b981' },
    ],
  };

  it('has no ip / mac / name keys (except zone.name) and no ids outside pcs', () => {
    const pub = publicMap(dirty);
    const paths = keyPaths(pub);
    expect(paths.filter(([, k]) => k === 'ip' || k === 'mac')).toEqual([]);
    expect(paths.filter(([p, k]) => k === 'name' && p !== 'zones')).toEqual([]);
    expect(paths.filter(([p, k]) => k === 'id' && p !== 'pcs')).toEqual([]);
    for (const key of ['walls', 'landmarks', 'labels', 'zones'] as const) {
      for (const item of pub[key]) expect(item).not.toHaveProperty('id');
    }
    for (const pc of pub.pcs) expect(Object.keys(pc).sort()).toEqual(['id', 'x', 'y']);
  });

  it('drops server landmarks', () => {
    expect(publicMap(dirty).landmarks.map((m) => m.kind)).toEqual(['entrance', 'wc']);
  });

  it('drops Wi-Fi / password labels and blanks Wi-Fi zone names', () => {
    const pub = publicMap(dirty);
    expect(pub.labels.map((l) => l.text)).toEqual(['Stream', 'Bar']);
    expect(pub.zones.map((z) => z.name)).toEqual(['VIP', '']);
    expect(pub.zones).toHaveLength(2);
    expect(JSON.stringify(pub)).not.toMatch(/wi-?fi|пароль|WIFI:/i);
  });

  it('strips control, zero-width and bidi characters from texts', () => {
    const pub = publicMap(dirty);
    expect(pub.labels[1].text).toBe('Bar');
    expect(JSON.stringify(pub)).not.toMatch(/[\u0000-\u001f\u007f​-‏‪-‮⁠-⁯﻿]/);
  });

  it('SHARED PARITY FIXTURE: same output rules as the club website sanitizer', () => {
    const PARITY_MAP = {
      version: 1, cols: 30, rows: 12,
      pcs: [
        { id: 1, x: 1, y: 1 },
        { id: 2, x: 2, y: 1, ip: '192.0.2.10', mac: '02:00:00:00:00:01', name: 'VIP-2' },
        { id: 100000, x: 4, y: 1 },
        { id: 'x', x: 5, y: 1 },
      ],
      walls: [{ id: 'w1', x1: 0, y1: 0, x2: 30, y2: 0 }],
      landmarks: [
        { id: 'door', kind: 'entrance', x: 1.5, y: 0.5, rot: 0 },
        { id: 'rack', kind: 'server', x: 5.5, y: 5.5, rot: 0 },
      ],
      labels: [
        { id: 'l1', text: 'Regular', x: 3, y: 3, zone: 'Regular' },
        { id: 'l2', text: 'Wi-Fi: VADE / 12345678', x: 4, y: 4 },
        { id: 'l3', text: 'Bar‮​x', x: 5, y: 5 },
      ],
      zones: [
        { id: 'z1', name: 'VIP', x: 0, y: 0, w: 4, h: 3, color: '#FF0000' },
        { id: 'z2', name: 'WLAN hasło 1234', x: 6, y: 6, w: 2, h: 2, color: 'red' },
      ],
    };

    const out = publicMap(PARITY_MAP);
    expect(out.pcs.map((p) => p.id)).toEqual([1, 2]);
    const paths = keyPaths(out);
    expect(paths.filter(([, k]) => k === 'ip' || k === 'mac')).toEqual([]);
    expect(paths.filter(([p, k]) => k === 'name' && p !== 'zones')).toEqual([]);
    for (const key of ['walls', 'landmarks', 'labels', 'zones'] as const) {
      for (const item of out[key]) expect(item).not.toHaveProperty('id');
    }
    expect(out.landmarks.map((m) => m.kind)).toEqual(['entrance']);
    expect(out.labels.map((l) => l.text)).toEqual(['Regular', 'Barx']);
    expect(out.zones).toHaveLength(2);
    expect(out.zones[0].name).toBe('VIP');
    expect(out.zones[1].name).toBe('');
    for (const z of out.zones) expect(z.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(JSON.stringify(out)).not.toMatch(/wi-?fi|wlan|has[lł]o|12345678|192\.0\.2|02:00:00/i);
  });
});

describe('public site content privacy', () => {
  // A full SiteContent document: every section and every nested object/array the sanitizer knows.
  const RICH: SiteContent = {
    schemaVersion: 1,
    hours: { mon: '12:00-00:00', fri: '12:00-06:00', exceptions: [{ date: '2026-12-24', hours: '12:00-18:00', note: { pl: 'Wigilia' } }] },
    zones: [
      { name: { pl: 'VIP', en: 'VIP' }, price: 12, unit: 'h', featured: true, badge: 'Top', specs: ['RTX 4070'], rates: [{ days: 'Pn-Pt', hours: '12-18', price: 10 }] },
    ],
    packages: [{ name: 'Noc', price: 40, unit: 'noc', details: '22-08', hours: '10h', bonus: 'Cola' }],
    liveStream: { active: true, url: 'https://twitch.tv/vade', autoOffAt: '2026-12-24T23:00', text: 'Live', subtitle: 'CS2' },
    booking: { url: 'tel:+48515588475', title: 'Book', subtitle: 'Call us' },
    games: ['CS2', { pl: 'Dota 2' }],
    highlights: ['144 Hz'],
    reviews: { rating: 4.9, count: 120, showRatingFrom: 4, url: 'https://g.page/vade', writeUrl: 'https://g.page/vade/review', quotes: [{ author: 'Ola', text: 'Super', stars: 5, lang: 'pl', translated: { en: 'Great' } }] },
    faq: [{ q: 'Parking?', a: { pl: 'Tak', en: 'Yes' } }],
    socials: [{ network: 'instagram', url: 'https://instagram.com/vade' }],
    links: [{ id: 'menu', type: 'link', icon: 'utensils', color: '#ff0000', url: 'https://vade.pl/menu', title: 'Menu', subtitle: 'Bar' }],
    promoBar: { enabled: true, text: { pl: 'Promo' }, url: 'https://vade.pl/promo', startAt: '2026-12-01T00:00', endAt: '2026-12-31T23:59' },
  };

  const PRIVATE: Record<string, string> = {
    ip: '192.0.2.55',
    ipAddress: '192.0.2.56',
    mac: '02:00:00:00:00:42',
    macAddress: '02:00:00:00:00:43',
    pcName: 'PC-SECRET-07',
    hostname: 'VADE-PC-SECRET',
    clubKey: 'TEST-club-key-token',
    key: 'TEST-club-key-token-2',
    token: 'TEST-admin-token',
    adminToken: 'TEST-admin-token-2',
    authorization: 'Bearer TEST-bearer-token',
    password: 'TEST-password-token',
    wifiPassword: 'TEST-wifi-token',
    agentPort: '7420',
  };

  /** Adds every private field to every object in the document (top level, sections, array items, localized maps). */
  function inject(v: unknown): unknown {
    if (Array.isArray(v)) return [...v.map(inject), { ...PRIVATE }];
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = inject(x);
      return { ...out, ...PRIVATE, pcs: [{ id: 1, ...PRIVATE }], logs: ['TEST-log-line ' + PRIVATE.ip] };
    }
    return v;
  }

  it('IP / MAC / PC name / club key / token-like fields injected anywhere never pass sanitizeSiteContent', () => {
    const clean = sanitizeSiteContent(RICH);
    expect(clean).not.toBeNull();
    const dirty = sanitizeSiteContent(inject(RICH));
    // Injected fields change nothing: the output equals the clean document
    expect(dirty).toEqual(clean);

    const text = JSON.stringify(dirty);
    for (const value of Object.values(PRIVATE)) expect(text, value).not.toContain(value);
    for (const leak of ['192.0.2.', '02:00:00:00:00', 'TEST-', 'PC-SECRET', 'Bearer']) expect(text, leak).not.toContain(leak);
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (keys.add(k), walk(x));
    };
    walk(dirty);
    for (const key of [...Object.keys(PRIVATE), 'pcs', 'logs']) expect(keys.has(key), key).toBe(false);
  });

  it('every section of the rich fixture survives (the privacy test really covers all of them)', () => {
    const clean = sanitizeSiteContent(RICH)!;
    for (const key of ['hours', 'zones', 'packages', 'liveStream', 'booking', 'games', 'highlights', 'reviews', 'faq', 'socials', 'links', 'promoBar'] as const) {
      expect(clean[key], key).toBeTruthy();
    }
    expect(clean.zones?.[0].rates).toHaveLength(1);
    expect(clean.reviews?.quotes).toHaveLength(1);
    expect(clean.links).toHaveLength(1);
  });
});

describe('disks, versions, queue order', () => {
  const GB = 1024 ** 3;
  const alerts = { diskWarnGb: 30, diskCritGb: 15 };
  it('disk thresholds: yellow below warn, red below crit', () => {
    expect(diskLevel(42 * GB, alerts)).toBe('ok');
    expect(diskLevel(30 * GB, alerts)).toBe('ok');
    expect(diskLevel(29.9 * GB, alerts)).toBe('warn');
    expect(diskLevel(15 * GB, alerts)).toBe('warn');
    expect(diskLevel(14.9 * GB, alerts)).toBe('crit');
    expect(worstDiskLevel([{ drive: 'C:', freeBytes: 42 * GB, totalBytes: 1 }, { drive: 'D:', freeBytes: 18 * GB, totalBytes: 1 }], alerts)).toBe('warn');
    expect(worstDiskLevel([{ drive: 'C:', freeBytes: 2 * GB, totalBytes: 1 }], alerts)).toBe('crit');
    expect(worstDiskLevel(undefined, alerts)).toBe('ok');
    expect(formatGb(42.7 * GB)).toBe('42 GB');
    expect(formatGb(7.44 * GB)).toBe('7.4 GB');
  });
  it('compares versions numerically', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1);
    expect(compareVersions('0.3.0', '0.3')).toBe(0);
    expect(compareVersions('0.2.0', '0.3.0')).toBe(-1);
  });
  it('orders the queue by zone priority, then by PC number', () => {
    expect(orderQueue(SEED_PCS, ['Stream']).slice(0, 4).map((p) => p.id)).toEqual([18, 19, 1, 2]);
    expect(orderQueue(SEED_PCS, []).map((p) => p.id)).toEqual(SEED_PCS.map((p) => p.id));
  });
  it('queue mode switches the agents own night timer off', () => {
    const s = defaultSettings('k');
    expect(buildAgentConfig(s, SEED_PCS[0]).schedule.enabled).toBe(true);
    s.schedule.mode = 'queue';
    expect(buildAgentConfig(s, SEED_PCS[0]).schedule.enabled).toBe(false);
    expect(buildAgentConfig(s, SEED_PCS[0]).postSessionClean).toMatchObject({ enabled: true, delaySec: 45, cleanSteamLogins: true });
  });
});

describe('settings helpers', () => {
  it('parses name lists', () => {
    expect(parseNameList('cs2.exe\n dota2.exe, CS2.exe;\n\nTslGame.exe')).toEqual(['cs2.exe', 'dota2.exe', 'TslGame.exe']);
  });
  it('sends the detector to agents and defaults are budget friendly', () => {
    const s = defaultSettings('k');
    expect(s.maintenance.skipIfOccupied).toBe(true);
    expect(s.site).toMatchObject({ enabled: false, heartbeatSec: 600, debounceSec: 2, dailyLimit: 900 });
    expect(86_400 / s.site.heartbeatSec).toBeLessThan(s.site.dailyLimit);
    const cfg = buildAgentConfig(s, SEED_PCS[0]);
    expect(cfg.detector.gameProcesses).toContain('cs2.exe');
    expect(cfg.detector.idleMinutes).toBe(10);
  });
});

describe('generated site schema bundles', () => {
  it('builds CSP-safe ESM modules whose behaviour matches @vade/protocol identically', async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const genScriptUrl = pathToFileURL(path.resolve(here, '../../../scripts/generate-site-schemas.mjs')).href;
    const { buildSiteSchemaOutputs } = (await import(genScriptUrl)) as {
      buildSiteSchemaOutputs: () => Promise<{ 'tv-schema.js': string; 'map-schema.js': string }>;
    };

    const outputs = await buildSiteSchemaOutputs();
    for (const [name, code] of Object.entries(outputs)) {
      expect(code.startsWith('// AUTO-GENERATED from SRXPAN/Vade_launcher (packages/protocol). DO NOT EDIT MANUALLY.\n'), name).toBe(true);
      expect(code.includes('\r\n'), name).toBe(false);
      expect(code.includes('eval('), name).toBe(false);
      expect(code.includes('new Function('), name).toBe(false);
      expect(code.includes('style='), name).toBe(false);
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-site-schemas-'));
    try {
      const tvPath = path.join(tmpDir, 'tv-schema.mjs');
      const mapPath = path.join(tmpDir, 'map-schema.mjs');
      fs.writeFileSync(tvPath, outputs['tv-schema.js'], 'utf8');
      fs.writeFileSync(mapPath, outputs['map-schema.js'], 'utf8');

      const siteTv = (await import(pathToFileURL(tvPath).href)) as {
        TV_SCHEMA_VERSION: typeof TV_SCHEMA_VERSION;
        SUPPORTED_TV_SCHEMA_VERSIONS: typeof SUPPORTED_TV_SCHEMA_VERSIONS;
        TV_LIMITS: typeof TV_LIMITS;
        TV_PUBLIC_MAX_BODY_BYTES: typeof TV_PUBLIC_MAX_BODY_BYTES;
        isWifiQrText: typeof isWifiQrText;
        isSafePublicTvImageRef: typeof isSafePublicTvImageRef;
        isSafeQrText: typeof isSafeQrText;
        sanitizeQrText: typeof sanitizeQrText;
        defaultPublicTvConfig: typeof defaultPublicTvConfig;
        validatePublicTvPayload: typeof validatePublicTvPayload;
        sanitizePublicTvConfig: typeof sanitizePublicTvConfig;
      };

      const siteMap = (await import(pathToFileURL(mapPath).href)) as {
        MAP_LIMITS: typeof MAP_LIMITS;
        LANDMARK_KINDS: typeof LANDMARK_KINDS;
        MAX_MAP_LAYOUT_BYTES: typeof MAX_MAP_LAYOUT_BYTES;
        PUBLIC_MAP_LIMITS: typeof PUBLIC_MAP_LIMITS;
        sanitizePublicMapLayout: typeof sanitizePublicMapLayout;
      };

      expect(siteTv.TV_SCHEMA_VERSION).toBe(TV_SCHEMA_VERSION);
      expect(siteTv.SUPPORTED_TV_SCHEMA_VERSIONS).toEqual(SUPPORTED_TV_SCHEMA_VERSIONS);
      expect(siteTv.TV_LIMITS).toEqual(TV_LIMITS);
      expect(siteTv.TV_PUBLIC_MAX_BODY_BYTES).toBe(TV_PUBLIC_MAX_BODY_BYTES);
      expect(siteTv.defaultPublicTvConfig()).toEqual(defaultPublicTvConfig());
      const withScreens = {
        ...defaultPublicTvConfig(),
        updatedAt: 1_700_000_000_000,
        screens: [{ id: 'lobby-1', name: 'Secret name', sceneId: 'map_promo' }, { id: '../x' }],
      };
      expect(siteTv.sanitizePublicTvConfig(withScreens)).toEqual(sanitizePublicTvConfig(withScreens));
      expect(siteTv.sanitizePublicTvConfig(withScreens).screens).toEqual([{ id: 'lobby-1', sceneId: 'map_promo' }]);

      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      const svg = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
      for (const ref of [png, svg, '/tv-assets/0123456789abcdef.webp', '/tv-assets/0123456789abcdef.svg', 'https://evil/a.png']) {
        expect(siteTv.isSafePublicTvImageRef(ref)).toBe(isSafePublicTvImageRef(ref));
      }

      for (const text of ['https://vade.pl', 'WIFI:T:WPA;S:Club;P:Pass;;', '\u00A0javascript:alert(1)', 'ftp://vade.pl', '']) {
        expect(siteTv.isWifiQrText(text)).toBe(isWifiQrText(text));
        expect(siteTv.isSafeQrText(text)).toBe(isSafeQrText(text));
        expect(siteTv.sanitizeQrText(text)).toBe(sanitizeQrText(text));
      }

      const tvPayloads: unknown[] = [
        null,
        [],
        { schemaVersion: 1 },
        { schemaVersion: 2 },
        { schemaVersion: 3 },
        { slides: [{ imageDataUrl: svg }] },
        { qrCards: [{ qrText: 'java\u200Bscript:alert(1)' }] },
        { qrCards: [{ bgColor: 'red' }] },
        {
          schemaVersion: 1,
          updatedAt: 1700000500,
          lang: 'uk',
          localServerEnabled: true,
          localServerPort: 7425,
          slides: [{ id: 's1', imageDataUrl: png, mode: 'with_text', title: 'Hi' }],
          qrCards: [
            { id: 'w', qrText: 'WIFI:T:WPA;S:VADE;P:123;;', scope: 'public' },
            { id: 'p', qrText: 'https://vade.pl', bgColor: '#ABCDEF', qrImageDataUrl: png },
          ],
        },
        {
          schemaVersion: 3,
          seasonalTheme: 'halloween',
          ticker: { enabled: true, speed: 999, text: { pl: ' Hej ', uk: 'WIFI:S:x;;', en: 'E'.repeat(900) } },
          slides: [{ id: 's', imageDataUrl: png, focusX: -5, focusY: 'x', zoom: 9, days: [7, 0, 0], timeFrom: '9:00', timeTo: '24:00' }],
          scenes: [{ id: 'n', name: 'Leak', type: 'night' }],
          screens: [{ id: 'tv-1', name: 'Leak', sceneId: 'n', seasonalTheme: 'snow', schedule: [{ days: [1], from: '1:00', to: '2:00', sceneId: 'n' }, { from: 'x' }] }],
        },
      ];
      for (const payload of tvPayloads) {
        expect(siteTv.validatePublicTvPayload(payload)).toEqual(validatePublicTvPayload(payload));
        expect(siteTv.sanitizePublicTvConfig(payload, 999)).toEqual(sanitizePublicTvConfig(payload, 999));
      }

      expect(siteMap.MAP_LIMITS).toEqual(MAP_LIMITS);
      expect(siteMap.LANDMARK_KINDS).toEqual(LANDMARK_KINDS);
      expect(siteMap.MAX_MAP_LAYOUT_BYTES).toBe(MAX_MAP_LAYOUT_BYTES);
      expect(siteMap.PUBLIC_MAP_LIMITS).toEqual(PUBLIC_MAP_LIMITS);

      // Task 13 review: scene announcement drops WIFI:/password text on RAW fields, and unreferenced scenes are omitted
      const scenePrivacyRaw = {
        schemaVersion: 3,
        updatedAt: 1700000900,
        scenes: [
          { id: 'main', name: 'Main Editor Label', type: 'map_promo' },
          {
            id: 'wifi-note',
            name: 'Secret Room',
            type: 'announcement',
            options: {
              title: 'Wi-Fi Guest',
              body: `${'Welcome '.repeat(90)}WIFI:T:WPA;S:VADE;P:SecretPass;;`,
              severity: 'warn',
            },
          },
          { id: 'draft-only', name: 'Draft', type: 'announcement', options: { title: 'Internal Only' } },
          { id: 'night-ref', name: 'Night', type: 'night' },
        ],
        screens: [
          {
            id: 'lobby-1',
            name: 'Lobby Display',
            sceneId: 'wifi-note',
            schedule: [{ days: [5], from: '22:00', to: '06:00', sceneId: 'night-ref' }],
          },
        ],
      };
      const pubSceneLocal = toPublicTvConfig(scenePrivacyRaw as never);
      expect(siteTv.sanitizePublicTvConfig(scenePrivacyRaw, 999)).toEqual(
        sanitizePublicTvConfig(scenePrivacyRaw, 999),
      );
      expect(pubSceneLocal.scenes?.map((s) => s.id)).toEqual(['main', 'wifi-note', 'night-ref']);
      const wifiNoteScene = pubSceneLocal.scenes?.find((s) => s.id === 'wifi-note');
      expect(wifiNoteScene?.options?.title).toBeUndefined();
      expect(wifiNoteScene?.options?.body).toBeUndefined();
      expect(JSON.stringify(pubSceneLocal)).not.toMatch(/SecretPass|Internal Only|WIFI:|Main Editor Label|Lobby Display/i);

      const mapInputs: unknown[] = [
        null,
        [],
        { version: 2, cols: 10, rows: 8 },
        { cols: 12, rows: 10, pcs: [{ id: 1, x: 2, y: 3, ip: '192.0.2.1' }] },
        defaultMapLayout(),
        {
          version: 1,
          cols: 100,
          rows: 100,
          pcs: [{ id: 100000, x: 1, y: 1 }, { id: 2, x: 90, y: 90 }],
          landmarks: [{ kind: 'server', x: 2, y: 2 }],
          labels: [{ text: 'Wi-Fi', x: 1, y: 1 }, { text: '\u202ESalt', x: 2, y: 2, zone: ' ' }],
          zones: [{ name: '', x: 0, y: 0, w: 2, h: 2, color: '#ABCDEF' }],
        },
      ];
  for (const mapInput of mapInputs) {
        expect(siteMap.sanitizePublicMapLayout(mapInput)).toEqual(sanitizePublicMapLayout(mapInput));
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes reserved PC status from manual reservation & active tournament without leaking private note', () => {
    const now = new Date('2026-12-05T18:15:00.000Z');
    const freeStatus: AgentStatus = {
      state: 'idle',
      job: null,
      lastJob: null,
      nextRunAt: null,
      pendingPower: null,
      configRev: null,
      steamcmdInstalled: true,
      dryRun: false,
      occupancy: 'free',
    };
    const busyStatus: AgentStatus = { ...freeStatus, occupancy: 'occupied' };

    const pcs = [
      // Active manual reservation with private note (even offline reports reserved)
      {
        id: 1,
        ip: '10.0.0.1',
        mac: 'aa:bb:cc:dd:ee:01',
        zone: 'Regular',
        reservation: {
          from: '2026-12-05T18:00:00.000Z',
          to: '2026-12-05T20:00:00.000Z',
          note: 'PRIVATE_PHONE_0501234567_ALEX',
        },
      },
      // Manual reservation already expired -> free if online & idle
      {
        id: 2,
        ip: '10.0.0.2',
        mac: 'aa:bb:cc:dd:ee:02',
        zone: 'Regular',
        reservation: {
          from: '2026-12-05T14:00:00.000Z',
          to: '2026-12-05T17:00:00.000Z',
          note: 'EXPIRED_NOTE',
        },
      },
      // Reserved via active tournament, currently free agent -> reserved
      { id: 3, ip: '10.0.0.3', mac: 'aa:bb:cc:dd:ee:03', zone: 'Stream' },
      // Reserved via manual reservation, but player already seated (occupied) -> occupied
      {
        id: 4,
        ip: '10.0.0.4',
        mac: 'aa:bb:cc:dd:ee:04',
        zone: 'Regular',
        reservation: {
          from: '2026-12-05T18:00:00.000Z',
          to: '2026-12-05T20:00:00.000Z',
          note: 'SHOULD_STAY_PRIVATE',
        },
      },
    ];

    const rts = new Map<number, PcRuntime>([
      [1, { pcId: 1, link: 'offline', info: null, status: null, sleeping: false, lastSeen: null, lastError: null, wolSentAt: null }],
      [2, { pcId: 2, link: 'online', info: null, status: freeStatus, sleeping: false, lastSeen: null, lastError: null, wolSentAt: null }],
      [3, { pcId: 3, link: 'online', info: null, status: freeStatus, sleeping: false, lastSeen: null, lastError: null, wolSentAt: null }],
      [4, { pcId: 4, link: 'online', info: null, status: busyStatus, sleeping: false, lastSeen: null, lastError: null, wolSentAt: null }],
    ]);

    const payload = buildSitePayload(pcs, (id) => rts.get(id), now, {
      activeTournament: {
        status: 'active',
        pcIds: [3],
        startAt: '2026-12-05T18:30:00.000Z',
      },
    });

    expect(payload.pcs).toEqual([
      { id: 1, zone: 'Regular', status: 'reserved', reservedFrom: '2026-12-05T18:00:00.000Z' },
      { id: 2, zone: 'Regular', status: 'free' },
      { id: 3, zone: 'Stream', status: 'reserved', reservedFrom: '2026-12-05T18:30:00.000Z' },
      { id: 4, zone: 'Regular', status: 'occupied' },
    ]);

    const json = JSON.stringify(payload);
    expect(json).not.toContain('PRIVATE_PHONE_0501234567_ALEX');
    expect(json).not.toContain('EXPIRED_NOTE');
    expect(json).not.toContain('SHOULD_STAY_PRIVATE');
    expect(json).not.toContain('"note"');

    // Reserved PCs are NOT counted as free
    expect(payload.pcs.filter((p) => p.status === 'free')).toHaveLength(1);

    // Signature detects reservedFrom change
    const p2 = buildSitePayload(
      [{ ...pcs[0], reservation: { from: '2026-12-05T18:10:00.000Z', to: '2026-12-05T20:00:00.000Z' } }],
      (id) => rts.get(id),
      now,
    );
    const p1 = buildSitePayload([pcs[0]], (id) => rts.get(id), now);
    expect(sitePayloadSignature(p1)).not.toBe(sitePayloadSignature(p2));

    // Legacy site allowlist (without reserved) skips reserved entries safely without crashing
    const LEGACY_STATE = { free: 'free', occupied: 'busy', maintenance: 'maintenance', offline: 'offline' };
    const filtered = payload.pcs.filter((p) => Object.hasOwn(LEGACY_STATE, p.status));
    expect(filtered.map((p) => p.id)).toEqual([2, 4]);
  });

  it('excludes role=display PCs from SitePayload and disables schedule/detector/postSessionClean in buildAgentConfig', () => {
    const s = defaultSettings('k');
    const gamingPc = { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular' };
    const displayPc = {
      id: 91,
      ip: '10.0.0.91',
      mac: 'aa:bb:cc:dd:ee:91',
      zone: 'Display',
      role: 'display' as const,
      screenId: 'lobby-1',
    };
    const payload = buildSitePayload([gamingPc, displayPc], () => undefined, new Date('2026-12-05T18:15:00.000Z'));
    expect(payload.pcs.map((p) => p.id)).toEqual([1]);

    const dispCfg = buildAgentConfig(s, displayPc);
    expect(dispCfg.role).toBe('display');
    expect(dispCfg.screenId).toBe('lobby-1');
    expect(dispCfg.schedule.enabled).toBe(false);
    expect(dispCfg.detector.enabled).toBe(false);
    expect(dispCfg.postSessionClean.enabled).toBe(false);
  });
});
