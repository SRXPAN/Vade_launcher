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

  it('strips IPs, MACs, PC names, and service notes from public map layout', () => {
    const pub = toPublicMapLayout({
      version: 1,
      cols: 12,
      rows: 8,
      clubKey: 'super-secret-club-key',
      pcs: [
        {
          id: 1,
          x: 2,
          y: 3,
          ip: '10.70.4.112',
          mac: '30:56:0f:3e:93:88',
          name: 'Біля вікна',
          serviceNote: { outOfService: true, text: 'Залипає пробіл', author: 'Admin' },
        },
      ],
      walls: [{ x1: 0, y1: 0, x2: 12, y2: 0, secret: 'wall-note' }],
      landmarks: [{ id: 'ent', kind: 'entrance', x: 1, y: 1, rot: 0, operatorName: 'Ivan' }],
      labels: [{ id: 'l1', text: 'Regular', x: 2, y: 2, note: 'private' }],
      zones: [{ id: 'z1', name: 'Regular', x: 0, y: 0, w: 4, h: 4, color: '#4f8cff', extra: 'hidden' }],
    });

    const json = JSON.stringify(pub);
    for (const secret of [
      'super-secret-club-key',
      '10.70.4.112',
      '30:56:0f:3e:93:88',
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
        sanitizePublicMapLayout: typeof sanitizePublicMapLayout;
      };

      expect(siteTv.TV_SCHEMA_VERSION).toBe(TV_SCHEMA_VERSION);
      expect(siteTv.SUPPORTED_TV_SCHEMA_VERSIONS).toEqual(SUPPORTED_TV_SCHEMA_VERSIONS);
      expect(siteTv.TV_LIMITS).toEqual(TV_LIMITS);
      expect(siteTv.TV_PUBLIC_MAX_BODY_BYTES).toBe(TV_PUBLIC_MAX_BODY_BYTES);
      expect(siteTv.defaultPublicTvConfig()).toEqual(defaultPublicTvConfig());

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
      ];
      for (const payload of tvPayloads) {
        expect(siteTv.validatePublicTvPayload(payload)).toEqual(validatePublicTvPayload(payload));
        expect(siteTv.sanitizePublicTvConfig(payload, 999)).toEqual(sanitizePublicTvConfig(payload, 999));
      }

      expect(siteMap.MAP_LIMITS).toEqual(MAP_LIMITS);
      expect(siteMap.LANDMARK_KINDS).toEqual(LANDMARK_KINDS);
      expect(siteMap.MAX_MAP_LAYOUT_BYTES).toBe(MAX_MAP_LAYOUT_BYTES);

      const mapInputs: unknown[] = [
        null,
        [],
        { version: 2, cols: 10, rows: 8 },
        { cols: 12, rows: 10, pcs: [{ id: 1, x: 2, y: 3, ip: '10.0.0.1' }] },
        defaultMapLayout(),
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
