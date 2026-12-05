import { describe, expect, it } from 'vitest';
import {
  buildAgentConfig,
  buildSitePayload,
  compareVersions,
  defaultSettings,
  defaultTvConfig,
  diskLevel,
  formatGb,
  orderQueue,
  parseNameList,
  publicPcStatus,
  SEED_PCS,
  sitePayloadSignature,
  toPublicMapLayout,
  toPublicTvConfig,
  worstDiskLevel,
  type AgentStatus,
  type PcRuntime,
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
      'Staff Door Code',
      'LAN ONLY SECRET',
      'STAFF-9911',
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(pub.qrCards.map((c) => c.id)).toEqual(['pub-card']);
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
