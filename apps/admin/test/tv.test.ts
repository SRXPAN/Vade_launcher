import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defaultMapLayout,
  defaultSettings,
  type AppLanguage,
  defaultTvConfig,
  type PcRecord,
  type PcRuntime,
  type SiteSettings,
  type TvDisplayConfig,
} from '@vade/protocol';
import { buildBackupEntries, validateAndImportBackupZip, writeBackupZip, type BackupStoreLike } from '../src/main/backup';
import { AdminStore } from '../src/main/store';
import { FRESH_AFTER_PUBLISH_MS, parseRemoteUpdatedAt, REMOTE_META_MAX_BYTES, TvPublisher } from '../src/main/tvPublisher';
import { fetchRemoteTvScreens, mergeTvScreens } from '../src/main/tvScreens';
import {
  CLIENT_SILENCE_MS,
  resolveKioskDistDir,
  TV_SERVER_MAX_LOGS,
  TV_SERVER_RETRY_DELAYS_MS,
  TvServer,
  tvServerErrorCode,
} from '../src/main/tvServer';
import {
  TV_SERVER_LOG_EVENTS,
  TV_SERVER_LOG_LEVELS,
  type TvServerLogEntry,
  type TvServerStatus,
} from '../src/shared/api';
import { DICTIONARIES, translate } from '../src/renderer/i18n';
import {
  tvLogLevelText,
  tvLogText,
  tvPublishErrorText,
  tvServerErrorText,
  type TvTranslate,
} from '../src/renderer/tvText';
import { TvStore } from '../src/main/tvStore';
import { writeZipFile } from '../src/main/zip';

const PNG_1X1_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const PNG_DATA_URL = `data:image/png;base64,${PNG_1X1_B64}`;
const SVG_1_B64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#2ef2c4"/></svg>', 'utf8').toString('base64');
const SVG_DATA_URL = `data:image/svg+xml;base64,${SVG_1_B64}`;
const SVG_2_B64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#e040fb"/></svg>', 'utf8').toString('base64');
const SVG_2_DATA_URL = `data:image/svg+xml;base64,${SVG_2_B64}`;

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-tv-test-'));
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeRuntime(pcId: number, state: 'free' | 'occupied' | 'maintenance' | 'offline'): PcRuntime | undefined {
  if (state === 'offline') return undefined;
  return {
    pcId,
    link: 'online',
    info: null,
    sleeping: false,
    lastSeen: new Date().toISOString(),
    lastError: null,
    wolSentAt: null,
    status: {
      state: state === 'maintenance' ? 'updating' : 'idle',
      job: null,
      lastJob: null,
      nextRunAt: null,
      pendingPower: null,
      configRev: 'rev1',
      steamcmdInstalled: true,
      dryRun: false,
      occupancy: state === 'free' ? 'free' : 'occupied',
    },
  };
}

function readSseEvent(
  res: http.IncomingMessage,
  predicate: (event: string, data: unknown) => boolean,
  timeoutMs = 3000,
): Promise<{ event: string; data: unknown }> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for SSE event. Buffer so far:\n${buffer}`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8').replace(/\r\n/g, '\n');
      let sep = buffer.indexOf('\n\n');
      while (sep !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        let event = 'message';
        const dataLines: string[] = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length > 0) {
          const parsed = JSON.parse(dataLines.join('\n')) as unknown;
          if (predicate(event, parsed)) {
            cleanup();
            resolve({ event, data: parsed });
            return;
          }
        }
        sep = buffer.indexOf('\n\n');
      }
    };

    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      clearTimeout(timer);
      res.off('data', onData);
      res.off('error', onErr);
    };

    res.on('data', onData);
    res.on('error', onErr);
  });
}

describe('TvStore', () => {
  it('keeps the screen HUD switches and the animation through save, reload and the served config', () => {
    const store = new TvStore(tmp);
    const hud = { showClock: false, showFreeCount: false, showBusyCount: true };
    const saved = store.save({ ...defaultTvConfig(), seasonalTheme: 'christmas', hud });
    expect(saved.hud).toEqual(hud);
    expect(saved.seasonalTheme).toBe('christmas');
    expect(store.getLocalServedConfig().hud).toEqual(hud);
    const reloaded = new TvStore(tmp);
    expect(reloaded.getHydratedConfig().hud).toEqual(hud);
    expect(reloaded.getLocalServedConfig()).toMatchObject({ hud, seasonalTheme: 'christmas' });
    // switching everything off is a real setting, not "no setting"
    const off = reloaded.save({ ...reloaded.getHydratedConfig(), hud: { showClock: false, showFreeCount: false, showBusyCount: false } });
    expect(off.hud).toEqual({ showClock: false, showFreeCount: false, showBusyCount: false });
  });

  it('extracts images to tv-assets, hydrates/serves URLs, cleans orphans, and reloads from disk', () => {
    const store = new TvStore(tmp);
    expect(fs.existsSync(store.configFile)).toBe(false);

    const saved = store.save({
      ...defaultTvConfig(),
      lang: 'ua',
      defaultSlideDurationSec: 12,
      slides: [
        {
          id: 'promo-1',
          enabled: true,
          imageDataUrl: PNG_DATA_URL,
          mode: 'with_text',
          title: 'Night Pass',
          subtitle: '22:00 - 06:00',
        },
      ],
      qrCards: [
        {
          id: 'qr-1',
          enabled: true,
          label: 'Instagram',
          qrSource: 'upload',
          qrImageDataUrl: SVG_DATA_URL,
          bgType: 'image',
          bgColor: '#161b26',
          bgImageDataUrl: SVG_2_DATA_URL,
        },
      ],
    });

    expect(saved.schemaVersion).toBe(3);
    expect(saved.updatedAt).toBeGreaterThan(0);
    expect(saved.slides[0].imageDataUrl).toBe(PNG_DATA_URL);
    expect(saved.qrCards[0].qrImageDataUrl).toBe(SVG_DATA_URL);
    expect(saved.qrCards[0].bgImageDataUrl).toBe(SVG_2_DATA_URL);

    // On disk, tv-config.json stores @asset:<sha256_16>.<ext> and preserves schemaVersion
    const diskJson = JSON.parse(fs.readFileSync(store.configFile, 'utf8')) as TvDisplayConfig;
    expect(diskJson.schemaVersion).toBe(3);
    expect(diskJson.slides[0].imageDataUrl).toMatch(/^@asset:[a-f0-9]{16}\.png$/);
    expect(diskJson.qrCards[0].qrImageDataUrl).toMatch(/^@asset:[a-f0-9]{16}\.svg$/);
    expect(diskJson.qrCards[0].bgImageDataUrl).toMatch(/^@asset:[a-f0-9]{16}\.svg$/);

    const assetsBefore = fs.readdirSync(store.assetsDir);
    expect(assetsBefore).toHaveLength(3);

    const localServed = store.getLocalServedConfig();
    expect(localServed.schemaVersion).toBe(3);
    expect(localServed.slides[0].imageDataUrl).toMatch(/^\/tv-assets\/[a-f0-9]{16}\.png$/);
    const slideAssetName = localServed.slides[0].imageDataUrl.slice('/tv-assets/'.length);
    const resolved = store.resolveAsset(slideAssetName);
    expect(resolved).not.toBeNull();
    expect(resolved?.contentType).toBe('image/png');

    // Security: reject traversal and invalid names
    expect(store.resolveAsset('../tv-config.json')).toBeNull();
    expect(store.resolveAsset('..\\tv-config.json')).toBeNull();
    expect(store.resolveAsset('not-a-hash.png')).toBeNull();
    expect(store.resolveAsset('0123456789abcdef.exe')).toBeNull();
    expect(store.resolveAsset('0123456789abcdef.png')).toBeNull();

    // Reload from disk in a fresh instance preserves everything
    const store2 = new TvStore(tmp);
    const hydrated2 = store2.getHydratedConfig();
    expect(hydrated2.lang).toBe('ua');
    expect(hydrated2.slides[0].imageDataUrl).toBe(PNG_DATA_URL);
    expect(hydrated2.qrCards[0].qrImageDataUrl).toBe(SVG_DATA_URL);

    // Save keeping localServed slide URL and dropping QR images -> prunes orphaned QR assets
    store2.save({
      ...localServed,
      qrCards: [
        {
          id: 'qr-gen',
          enabled: true,
          label: 'WiFi',
          qrSource: 'generate',
          qrText: 'WIFI:T:WPA;S:VADE;P:1234;;',
          bgType: 'color',
          bgColor: '#161b26',
        },
      ],
    });

    const assetsAfter = fs.readdirSync(store2.assetsDir);
    expect(assetsAfter).toEqual([slideAssetName]);

    // Corrupt primary config falls back to .bak cleanly on reloadFromDisk()
    fs.writeFileSync(store2.configFile, '{bad-json');
    const recovered = store2.reloadFromDisk();
    expect(recovered.slides[0].imageDataUrl).toBe(PNG_DATA_URL);
  });

  it('preserves QR card scope across save/disk/reload/hydrate/localServed and auto-migrates legacy WIFI: cards to lan', () => {
    const store = new TvStore(tmp);
    const saved = store.save({
      ...defaultTvConfig(),
      qrCards: [
        {
          id: 'q-lan',
          enabled: true,
          label: 'LAN Info',
          qrSource: 'generate',
          qrText: 'http://192.168.1.10',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'lan',
        },
        {
          id: 'q-pub',
          enabled: true,
          label: 'Site Only',
          qrSource: 'generate',
          qrText: 'https://vade.club',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'public',
        },
        {
          id: 'q-both',
          enabled: true,
          label: 'Everywhere',
          qrSource: 'generate',
          qrText: 'https://t.me/vade',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'both',
        },
      ],
    });

    expect(saved.qrCards.map((c) => c.scope)).toEqual(['lan', 'public', 'both']);
    const diskJson = JSON.parse(fs.readFileSync(store.configFile, 'utf8')) as TvDisplayConfig;
    expect(diskJson.qrCards.map((c) => c.scope)).toEqual(['lan', 'public', 'both']);
    expect(store.getLocalServedConfig().qrCards.map((c) => c.scope)).toEqual(['lan', 'public', 'both']);

    const reloaded = new TvStore(tmp).getHydratedConfig();
    expect(reloaded.qrCards.map((c) => c.scope)).toEqual(['lan', 'public', 'both']);

    // Legacy tv-config.json containing a WIFI: card without `scope` auto-migrates to 'lan'
    fs.writeFileSync(
      store.configFile,
      JSON.stringify({
        updatedAt: 1700000001,
        lang: 'pl',
        defaultSlideDurationSec: 8,
        localServerEnabled: true,
        localServerPort: 7425,
        slides: [],
        qrCards: [
          {
            id: 'legacy-wifi',
            enabled: true,
            label: 'WI-FI',
            qrSource: 'generate',
            qrText: 'WIFI:T:WPA;S:VADE_5G;P:LegacyPass;;',
            bgType: 'color',
            bgColor: '#161b26',
          },
          {
            id: 'legacy-ig',
            enabled: true,
            label: 'Instagram',
            qrSource: 'generate',
            qrText: 'https://instagram.com/vade',
            bgType: 'color',
            bgColor: '#161b26',
          },
        ],
      }),
    );

    const legacyStore = new TvStore(tmp);
    expect(legacyStore.getHydratedConfig().autoPublish).toBe(true);
    expect(legacyStore.getHydratedConfig().qrCards.map((c) => c.scope)).toEqual(['lan', 'both']);
    expect(legacyStore.getLocalServedConfig().qrCards.map((c) => c.scope)).toEqual(['lan', 'both']);

    const disabledSaved = legacyStore.save({ ...legacyStore.getHydratedConfig(), autoPublish: false });
    expect(disabledSaved.autoPublish).toBe(false);
    expect(legacyStore.getLocalServedConfig().autoPublish).toBe(false);
    expect(new TvStore(tmp).getHydratedConfig().autoPublish).toBe(false);
  });
});

describe('TvServer', () => {
  it('serves kiosk HTML, API routes, QR SVG, assets, SSE updates, and handles port conflicts', async () => {
    const store = new TvStore(tmp);
    store.save({
      ...defaultTvConfig(),
      lang: 'pl',
      localServerEnabled: true,
      slides: [{ id: 's1', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only' }],
      qrCards: [
        {
          id: 'q1',
          enabled: true,
          label: 'Book',
          qrSource: 'generate',
          qrText: 'https://vade.club',
          bgType: 'color',
          bgColor: '#161b26',
        },
      ],
    });

    const pcs: PcRecord[] = [
      { id: 1, ip: '192.0.2.11', mac: '02:00:00:00:00:01', zone: 'Regular', name: 'PC-01' },
      { id: 2, ip: '192.0.2.12', mac: '02:00:00:00:00:02', zone: 'Regular', name: 'PC-02' },
      { id: 3, ip: '192.0.2.13', mac: '02:00:00:00:00:03', zone: 'Stream', name: 'PC-03', serviceNote: { outOfService: true, text: 'GPU', updatedAt: 1 } },
      { id: 4, ip: '192.0.2.14', mac: '02:00:00:00:00:04', zone: 'Stream', name: 'PC-04' },
    ];
    const runtimes = new Map<number, PcRuntime | undefined>([
      [1, makeRuntime(1, 'free')],
      [2, makeRuntime(2, 'occupied')],
      [3, makeRuntime(3, 'free')],
      [4, undefined],
    ]);
    let layout = defaultMapLayout();

    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => pcs,
      getRuntime: (id) => runtimes.get(id),
      getMapLayout: () => layout,
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });

    await server.start();
    const st = server.status();
    expect(st.running).toBe(true);
    expect(st.port).toBeGreaterThan(0);
    expect(st.urls).toEqual([`http://127.0.0.1:${st.port}`]);
    const baseUrl = `http://127.0.0.1:${st.port}`;

    try {
      // Kiosk HTML, JS, CSS, config, stubs, and SVG logo routes
      for (const route of ['/', '/tv', '/tv.html']) {
        const res = await fetch(`${baseUrl}${route}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/html');
        const html = await res.text();
        expect(html).toContain('id="tvRoot"');
        expect(html).toContain('src="tv.js"');
        expect(html).not.toMatch(/\bstyle\s*=/i);
      }

      const tvJsRes = await fetch(`${baseUrl}/tv.js`);
      expect(tvJsRes.status).toBe(200);
      expect(tvJsRes.headers.get('content-type')).toContain('application/javascript');
      const tvJs = await tvJsRes.text();
      expect(tvJs).toContain('EventSource');
      expect(tvJs).toMatch(/[!=]==\s*["']public["']/);

      const tvCssRes = await fetch(`${baseUrl}/tv.css`);
      expect(tvCssRes.status).toBe(200);
      expect(tvCssRes.headers.get('content-type')).toContain('text/css');
      expect(await tvCssRes.text()).toContain('.tv-qr-card');

      const configJsRes = await fetch(`${baseUrl}/config.js`);
      expect(configJsRes.status).toBe(200);
      expect(configJsRes.headers.get('content-type')).toContain('application/javascript');
      expect(await configJsRes.text()).toContain('window.VADE_KIOSK_CONFIG = { mode: "lan" };');

      for (const stubRoute of ['/qr.js', '/club-map.js']) {
        const stubRes = await fetch(`${baseUrl}${stubRoute}`);
        expect(stubRes.status).toBe(200);
        expect(stubRes.headers.get('content-type')).toContain('application/javascript');
      }

      for (const svgRoute of ['/assets/logo.svg', '/assets/favicon.svg']) {
        const svgRes = await fetch(`${baseUrl}${svgRoute}`);
        expect(svgRes.status).toBe(200);
        expect(svgRes.headers.get('content-type')).toContain('image/svg+xml');
        expect(await svgRes.text()).toContain('<svg');
      }

      // /api/status
      const statusRes = await fetch(`${baseUrl}/api/status`);
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as {
        free: number;
        busy: number;
        maintenance: number;
        offline: number;
        total: number;
        pcs: Array<{ id: number; state: string; pos: { x: number; y: number } | null }>;
      };
      expect(statusJson).toMatchObject({ free: 1, busy: 1, maintenance: 1, offline: 1, total: 4 });
      expect(statusJson.pcs.find((p) => p.id === 1)?.state).toBe('free');
      expect(statusJson.pcs.find((p) => p.id === 2)?.state).toBe('busy');
      expect(statusJson.pcs.find((p) => p.id === 3)?.state).toBe('maintenance');
      expect(statusJson.pcs.find((p) => p.id === 4)?.state).toBe('offline');
      expect(statusJson.pcs.find((p) => p.id === 1)?.pos).toEqual({ x: 10, y: 1 });

      // HEAD support for HTML, JS, CSS
      for (const [route, expectedCt] of [
        ['/', 'text/html'],
        ['/tv.js', 'application/javascript'],
        ['/tv.css', 'text/css'],
      ] as const) {
        const headRes = await fetch(`${baseUrl}${route}`, { method: 'HEAD' });
        expect(headRes.status).toBe(200);
        expect(headRes.headers.get('content-type')).toContain(expectedCt);
        expect(await headRes.text()).toBe('');
      }

      // resolveKioskDistDir resolves workspace packages/kiosk/dist cleanly
      expect(resolveKioskDistDir()).toBeTruthy();

      // /api/tv-config and ?inline=1
      const cfgLocal = (await (await fetch(`${baseUrl}/api/tv-config`)).json()) as TvDisplayConfig;
      expect(cfgLocal.schemaVersion).toBe(3);
      expect(cfgLocal.slides[0].imageDataUrl).toMatch(/^\/tv-assets\/[a-f0-9]{16}\.png$/);
      const cfgInline = (await (await fetch(`${baseUrl}/api/tv-config?inline=1`)).json()) as TvDisplayConfig;
      expect(cfgInline.schemaVersion).toBe(3);
      expect(cfgInline.slides[0].imageDataUrl).toBe(PNG_DATA_URL);

      // /api/map-layout
      const mapRes = (await (await fetch(`${baseUrl}/api/map-layout`)).json()) as { cols: number; rows: number };
      expect(mapRes.cols).toBe(layout.cols);
      expect(mapRes.rows).toBe(layout.rows);

      // /api/qr
      const qrRes = await fetch(`${baseUrl}/api/qr?text=${encodeURIComponent('https://vade.club')}`);
      expect(qrRes.status).toBe(200);
      expect(qrRes.headers.get('content-type')).toContain('image/svg+xml');
      const qrSvg = await qrRes.text();
      expect(qrSvg).toContain('<svg');
      expect((await fetch(`${baseUrl}/api/qr`)).status).toBe(400);

      // /tv-assets/:name and traversal rejection
      const assetRes = await fetch(`${baseUrl}${cfgLocal.slides[0].imageDataUrl}`);
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get('content-type')).toBe('image/png');
      expect(assetRes.headers.get('cache-control')).toContain('immutable');
      const assetBuf = Buffer.from(await assetRes.arrayBuffer());
      expect(assetBuf.toString('base64')).toBe(PNG_1X1_B64);

      expect((await fetch(`${baseUrl}/tv-assets/..%2Ftv-config.json`)).status).toBe(404);
      expect((await fetch(`${baseUrl}/tv-assets/missing012345678.png`)).status).toBe(404);

      // SSE /api/events receives initial status, config, layout and live updates
      await new Promise<void>((resolve, reject) => {
        const req = http.get(`${baseUrl}/api/events`, async (res) => {
          try {
            expect(res.statusCode).toBe(200);
            expect(res.headers['content-type']).toContain('text/event-stream');

            const initStatus = await readSseEvent(res, (e) => e === 'status');
            expect((initStatus.data as { free: number }).free).toBe(1);
            expect(server.status().clients).toBe(1);

            // Trigger status change
            runtimes.set(4, makeRuntime(4, 'free'));
            server.notifyStatus();
            const updatedStatus = await readSseEvent(res, (e) => e === 'status');
            expect((updatedStatus.data as { free: number }).free).toBe(2);

            // Trigger config change via reconfigure
            store.save({ ...store.getHydratedConfig(), lang: 'en' });
            await server.reconfigure();
            const updatedCfg = await readSseEvent(res, (e) => e === 'config');
            expect((updatedCfg.data as TvDisplayConfig).lang).toBe('en');

            // Trigger layout change
            layout = { ...layout, labels: [] };
            server.notifyLayout();
            const updatedLayout = await readSseEvent(res, (e) => e === 'layout');
            expect((updatedLayout.data as { labels: unknown[] }).labels).toHaveLength(0);

            req.destroy();
            resolve();
          } catch (err) {
            req.destroy();
            reject(err);
          }
        });
        req.on('error', reject);
      });

      // Wait briefly for socket close cleanup
      await new Promise((r) => setTimeout(r, 30));
      expect(server.status().clients).toBe(0);

      // EADDRINUSE handling on second server bound to same port
      const conflictingServer = new TvServer({
        getConfig: () => ({ ...store.getHydratedConfig(), localServerPort: st.port }),
        getServedConfig: () => store.getLocalServedConfig(),
        resolveAsset: (name) => store.resolveAsset(name),
        getPcs: () => pcs,
        getRuntime: (id) => runtimes.get(id),
        getMapLayout: () => layout,
        getLocalIps: () => ['127.0.0.1'],
      });
      await conflictingServer.start();
      expect(conflictingServer.status().running).toBe(false);
      expect(conflictingServer.status().error).toBe('port_in_use');
      expect(conflictingServer.status().errorParams).toEqual({ port: st.port, code: 'EADDRINUSE' });
      const listenErr = conflictingServer.logs().find((l) => l.event === 'listen_error');
      expect(listenErr?.level).toBe('error');
      expect(listenErr?.params).toEqual({ port: st.port, code: 'EADDRINUSE' });
      await conflictingServer.stop();

      // Reconfigure disables server cleanly
      store.save({ ...store.getHydratedConfig(), localServerEnabled: false });
      await server.reconfigure();
      expect(server.status().running).toBe(false);
      expect(server.status().enabled).toBe(false);
    } finally {
      await server.stop();
    }
  });

  it('retries failed listen() with 5s -> 30s -> 2m -> 2m progression and auto-recovers once port frees', async () => {
    expect(TV_SERVER_RETRY_DELAYS_MS).toEqual([5_000, 30_000, 120_000]);
    expect(TV_SERVER_MAX_LOGS).toBe(200);

    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });

    const blocker = http.createServer((_req, res) => res.end('busy'));
    await new Promise<void>((resolve) => blocker.listen(0, '0.0.0.0', () => resolve()));
    const blockerAddr = blocker.address();
    const blockedPort = blockerAddr && typeof blockerAddr === 'object' ? blockerAddr.port : 0;
    expect(blockedPort).toBeGreaterThan(0);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: blockedPort,
    });

    const waitNextStatus = (pred: (s: TvServerStatus) => boolean): Promise<TvServerStatus> => {
      const cur = server.status();
      if (pred(cur)) return Promise.resolve(cur);
      return new Promise<TvServerStatus>((resolve) => {
        const onStatus = (s: TvServerStatus) => {
          if (pred(s)) {
            server.off('status', onStatus);
            resolve(s);
          }
        };
        server.on('status', onStatus);
      });
    };

    try {
      await server.start();
      const s1 = server.status();
      expect(s1.running).toBe(false);
      expect(s1.error).toBeTruthy();
      expect(s1.retryAttempt).toBe(1);
      expect(s1.retryDelaySec).toBe(5);
      expect(s1.nextRetryAt).toBeTruthy();

      // 5s -> attempt #2 schedules 30s
      const p2 = waitNextStatus((s) => s.retryAttempt === 2);
      await vi.advanceTimersByTimeAsync(5_000);
      const s2 = await p2;
      expect(s2.retryDelaySec).toBe(30);

      // 30s -> attempt #3 schedules 120s (2 min)
      const p3 = waitNextStatus((s) => s.retryAttempt === 3);
      await vi.advanceTimersByTimeAsync(30_000);
      const s3 = await p3;
      expect(s3.retryDelaySec).toBe(120);

      // 120s -> attempt #4 stays at 120s (2 min)
      const p4 = waitNextStatus((s) => s.retryAttempt === 4);
      await vi.advanceTimersByTimeAsync(120_000);
      const s4 = await p4;
      expect(s4.retryDelaySec).toBe(120);

      // Free the port and advance 120s -> recovers and resets retry counters to 0
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
      const pRecovered = waitNextStatus((s) => s.running);
      await vi.advanceTimersByTimeAsync(120_000);
      const sOk = await pRecovered;
      expect(sOk.running).toBe(true);
      expect(sOk.port).toBe(blockedPort);
      expect(sOk.error).toBeNull();
      expect(sOk.retryAttempt).toBe(0);
      expect(sOk.nextRetryAt).toBeNull();
      expect(sOk.retryDelaySec).toBeNull();
    } finally {
      await server.stop();
      await new Promise<void>((resolve) => {
        try {
          blocker.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  });

  it('supports restart() and cancels pending retries permanently on stop()', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });

    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
      retryDelaysMs: [40, 80],
    });

    try {
      await server.start();
      expect(server.status().running).toBe(true);

      const restarted = await server.restart();
      expect(restarted.running).toBe(true);
      expect(restarted.error).toBeNull();
      expect(restarted.retryAttempt).toBe(0);
      expect(server.logs().some((l) => l.event === 'restart')).toBe(true);
    } finally {
      await server.stop();
    }

    // Now test stop() cancelling pending retry
    const blocker = http.createServer((_req, res) => res.end('busy'));
    await new Promise<void>((resolve) => blocker.listen(0, '0.0.0.0', () => resolve()));
    const blockerAddr = blocker.address();
    const blockedPort = blockerAddr && typeof blockerAddr === 'object' ? blockerAddr.port : 0;

    const retryServer = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: blockedPort,
      retryDelaysMs: [40, 80],
    });

    try {
      await retryServer.start();
      expect(retryServer.status().running).toBe(false);
      expect(retryServer.status().retryAttempt).toBe(1);
      expect(retryServer.status().nextRetryAt).toBeTruthy();

      await retryServer.stop();
      const afterStop = retryServer.status();
      expect(afterStop.running).toBe(false);
      expect(afterStop.retryAttempt).toBe(0);
      expect(afterStop.nextRetryAt).toBeNull();
      expect(afterStop.retryDelaySec).toBeNull();
      expect(afterStop.error).toBeNull();

      const logCountAtStop = retryServer.logs().length;
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
      await new Promise((r) => setTimeout(r, 150));

      expect(retryServer.status().running).toBe(false);
      expect(retryServer.logs()).toHaveLength(logCountAtStop);
    } finally {
      await retryServer.stop();
      await new Promise<void>((resolve) => {
        try {
          blocker.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  });

  it('records ring logs without duplicate client_disconnect and enforces strict 200-entry cap with monotonic id', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });

    const blocker = http.createServer((_req, res) => res.end('busy'));
    await new Promise<void>((resolve) => blocker.listen(0, '0.0.0.0', () => resolve()));
    const blockerAddr = blocker.address();
    const blockedPort = blockerAddr && typeof blockerAddr === 'object' ? blockerAddr.port : 0;

    let useBlockedPort = true;
    const emittedLogs: TvServerLogEntry[][] = [];
    const server = new TvServer({
      getConfig: () => ({ ...store.getHydratedConfig(), localServerPort: useBlockedPort ? blockedPort : 0 }),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      retryDelaysMs: [5_000],
    });
    server.on('logs', (entries) => emittedLogs.push(entries));

    try {
      // 1. Failing start logs error + retry
      await server.start();
      expect(server.logs().some((e) => e.event === 'listen_error' && e.level === 'error')).toBe(true);
      expect(server.logs().some((e) => e.event === 'retry_scheduled' && e.level === 'warn')).toBe(true);

      // 2. Reconfigure to ephemeral free port -> logs start
      useBlockedPort = false;
      await server.reconfigure();
      const port = server.status().port;
      expect(server.status().running).toBe(true);
      expect(server.logs().some((e) => e.event === 'start')).toBe(true);

      // 3. Real SSE connect & disconnect logs exactly one client_connect and one client_disconnect
      await new Promise<void>((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${port}/api/events`, async (res) => {
          try {
            await readSseEvent(res, (e) => e === 'status');
            req.destroy();
            resolve();
          } catch (err) {
            req.destroy();
            reject(err);
          }
        });
        req.on('error', reject);
      });
      await new Promise((r) => setTimeout(r, 40));
      expect(server.status().clients).toBe(0);
      expect(server.logs().filter((e) => e.event === 'client_connected')).toHaveLength(1);
      expect(server.logs().filter((e) => e.event === 'client_disconnected')).toHaveLength(1);

      // 4. Overflow past 200 entries via real restarts -> strict cap of 200 & monotonic IDs
      for (let i = 0; i < 105; i++) {
        await server.restart();
      }
      await server.stop();

      const finalLogs = server.logs();
      expect(finalLogs).toHaveLength(TV_SERVER_MAX_LOGS);
      expect(finalLogs[0].id).toBeGreaterThan(1);
      expect(finalLogs[finalLogs.length - 1].event).toBe('stop');
      for (let i = 1; i < finalLogs.length; i++) {
        expect(finalLogs[i].id).toBe(finalLogs[i - 1].id + 1);
      }
      expect(emittedLogs.length).toBeGreaterThan(200);
    } finally {
      await server.stop();
      await new Promise<void>((resolve) => {
        try {
          blocker.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  });

  it('clears active retry on reconfigure(disabled), resets retry on queued restart(), and logs single disconnect on stop() with live SSE', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });

    const blocker = http.createServer((_req, res) => res.end('busy'));
    await new Promise<void>((resolve) => blocker.listen(0, '0.0.0.0', () => resolve()));
    const blockerAddr = blocker.address();
    const blockedPort = blockerAddr && typeof blockerAddr === 'object' ? blockerAddr.port : 0;

    let enabled = true;
    let useFreePort = false;
    const server = new TvServer({
      getConfig: () => ({
        ...store.getHydratedConfig(),
        localServerEnabled: enabled,
        localServerPort: useFreePort ? 0 : blockedPort,
      }),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      retryDelaysMs: [50, 100],
    });

    let activeReq: http.ClientRequest | null = null;
    try {
      // 1. Concurrent start() (failing on blocked port) followed immediately by restart() on free port:
      // restart() inside enqueueLifecycle must reset retry state from the queued failing start().
      const startPromise = server.start();
      useFreePort = true;
      const restartPromise = server.restart();
      await Promise.all([startPromise, restartPromise]);

      expect(server.status().running).toBe(true);
      expect(server.status().retryAttempt).toBe(0);
      expect(server.status().nextRetryAt).toBeNull();
      expect(server.status().error).toBeNull();

      // 2. Connect SSE client and call stop() while stream is open -> single client_disconnect + stop
      const livePort = server.status().port;
      activeReq = await new Promise<http.ClientRequest>((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${livePort}/api/events`, async (res) => {
          try {
            await readSseEvent(res, (e) => e === 'status');
            resolve(req);
          } catch (err) {
            reject(err);
          }
        });
        req.on('error', () => {
          // Expected when server closes connections during stop()
        });
      });
      await server.stop();
      await new Promise((r) => setTimeout(r, 30));

      expect(server.status().clients).toBe(0);
      expect(server.logs().filter((e) => e.event === 'client_connected')).toHaveLength(1);
      expect(server.logs().filter((e) => e.event === 'client_disconnected')).toHaveLength(1);

      // 3. Reconfigure to disabled during an active retry timer clears retry state and error
      useFreePort = false;
      enabled = true;
      await server.start();
      expect(server.status().running).toBe(false);
      expect(server.status().retryAttempt).toBe(1);
      expect(server.status().error).toBeTruthy();

      enabled = false;
      await server.reconfigure();
      const disabledStatus = server.status();
      expect(disabledStatus.enabled).toBe(false);
      expect(disabledStatus.running).toBe(false);
      expect(disabledStatus.retryAttempt).toBe(0);
      expect(disabledStatus.nextRetryAt).toBeNull();
      expect(disabledStatus.retryDelaySec).toBeNull();
      expect(disabledStatus.error).toBeNull();
    } finally {
      activeReq?.destroy();
      await server.stop();
      await new Promise<void>((resolve) => {
        try {
          blocker.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  });
});

describe('TvPublisher', () => {
  it('posts hydrated TvDisplayConfig with Bearer token to derived /api/tv-config URL and tracks status', async () => {
    const store = new TvStore(tmp);
    store.save({
      ...defaultTvConfig(),
      lang: 'ua',
      slides: [{ id: 's1', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only' }],
    });

    const site: SiteSettings = {
      enabled: true,
      url: 'https://club.vade.gg/api/club-status',
      token: '  super-secret-token  ',
      heartbeatSec: 600,
      debounceSec: 2,
      dailyLimit: 900,
    };

    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify({ ok: true }), { status: 200, statusText: 'OK' });
    };

    const publisher = new TvPublisher({
      getSiteSettings: () => site,
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: fetchMock,
    });

    const emitted: ReturnType<TvPublisher['status']>[] = [];
    publisher.on('status', (s) => emitted.push(s));

    const res = await publisher.publish();
    expect(res.ok).toBe(true);
    expect(res.url).toBe('https://club.vade.gg/api/tv-config');
    expect(res.status).toBe(200);
    expect(res.bytes).toBeGreaterThan(0);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://club.vade.gg/api/tv-config');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer super-secret-token');
    expect(headers['Content-Type']).toBe('application/json');
    const postedBody = JSON.parse(String(calls[0].init.body)) as TvDisplayConfig;
    expect(postedBody.slides[0].imageDataUrl).toBe(PNG_DATA_URL);

    expect(publisher.status().lastPublishAt).toBeTruthy();
    expect(publisher.status().lastResult?.ok).toBe(true);
    expect(emitted).toHaveLength(1);

    // HTTP failure and missing URL handling
    const errPublisher = new TvPublisher({
      getSiteSettings: () => ({ ...site, url: 'https://club.vade.gg/api/club-status' }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async () => new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' }),
    });
    const badRes = await errPublisher.publish();
    expect(badRes.ok).toBe(false);
    expect(badRes.status).toBe(401);
    expect(badRes.errorCode).toBe('http_error');
    expect(badRes.errorParams).toEqual({ status: 401 });

    const emptyUrlPublisher = new TvPublisher({
      getSiteSettings: () => ({ ...site, url: '' }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
    });
    const noUrlRes = await emptyUrlPublisher.publish();
    expect(noUrlRes.ok).toBe(false);
    expect(noUrlRes.errorCode).toBe('invalid_url');
  });

  it('strips lan-only cards, WIFI: payloads, and localServer fields when publishing to website', async () => {
    const store = new TvStore(tmp);
    store.save({
      ...defaultTvConfig(),
      lang: 'ua',
      localServerEnabled: true,
      localServerPort: 7425,
      slides: [{ id: 's1', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only' }],
      qrCards: [
        {
          id: 'lan-card',
          enabled: true,
          label: 'LAN Door',
          qrSource: 'generate',
          qrText: 'DOOR-4321',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'lan',
        },
        {
          id: 'wifi-card',
          enabled: true,
          label: 'Wi-Fi',
          qrSource: 'generate',
          qrText: 'WIFI:T:WPA;S:VADE_HALL;P:TopSecretWifiPwd;;',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'public',
        },
        {
          id: 'pub-card',
          enabled: true,
          label: 'Book Online',
          qrSource: 'generate',
          qrText: 'https://vade.club/book',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'public',
        },
        {
          id: 'both-card',
          enabled: true,
          label: 'Telegram',
          qrSource: 'generate',
          qrText: 'https://t.me/vadeclub',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'both',
        },
      ],
    });

    const bodies: string[] = [];
    const publisher = new TvPublisher({
      getSiteSettings: () => ({
        enabled: true,
        url: 'https://club.vade.gg/api/club-status',
        token: 'tok',
        heartbeatSec: 600,
        debounceSec: 2,
        dailyLimit: 900,
      }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async (_input, init) => {
        bodies.push(String(init?.body ?? ''));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    const res = await publisher.publish();
    expect(res.ok).toBe(true);
    expect(bodies).toHaveLength(1);
    const rawBody = bodies[0];
    expect(rawBody).not.toContain('WIFI:');
    expect(rawBody).not.toContain('TopSecretWifiPwd');
    expect(rawBody).not.toContain('localServerPort');
    expect(rawBody).not.toContain('localServerEnabled');
    expect(rawBody).not.toContain('DOOR-4321');

    const parsed = JSON.parse(rawBody) as { qrCards: Array<{ id: string }> };
    expect(parsed.qrCards.map((c) => c.id)).toEqual(['pub-card', 'both-card']);
    expect('autoPublish' in parsed).toBe(false);
  });

  it('debounces rapid schedulePublish() calls into one auto-publish after 3 s and respects autoPublish/URL gates', async () => {
    vi.useFakeTimers();
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), lang: 'ua', autoPublish: true });

    let siteUrl = 'https://club.vade.gg/api/club-status';
    const fetchCalls: Array<{ method: string }> = [];
    const onPublishCalls: Array<{ ok: boolean; source: 'manual' | 'auto' }> = [];

    const publisher = new TvPublisher({
      getSiteSettings: () => ({
        enabled: false, // TV auto-publish works even if PC status sync toggle is off, as long as URL is set
        url: siteUrl,
        token: 'tok',
        heartbeatSec: 600,
        debounceSec: 2,
        dailyLimit: 900,
      }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async (_input, init) => {
        fetchCalls.push({ method: String(init?.method ?? 'GET') });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      onPublish: (res, source) => onPublishCalls.push({ ok: res.ok, source }),
    });

    publisher.schedulePublish();
    publisher.schedulePublish();
    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(true);

    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetchCalls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchCalls).toHaveLength(1);
    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().remote.state).toBe('synced');
    expect(onPublishCalls).toEqual([{ ok: true, source: 'auto' }]);

    // Skips when autoPublish === false
    store.save({ ...store.getHydratedConfig(), autoPublish: false });
    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchCalls).toHaveLength(1);

    // Skips when URL is missing
    store.save({ ...store.getHydratedConfig(), autoPublish: true });
    siteUrl = '';
    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchCalls).toHaveLength(1);

    publisher.stop();
  });

  it('retries failed auto-publishes with 30s -> 2m -> 10m backoff, then every 10 min, and resets on manual/cancel/stop', async () => {
    vi.useFakeTimers();
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), autoPublish: true });

    let fail = true;
    const onPublishCalls: Array<{ ok: boolean; source: 'manual' | 'auto' }> = [];

    const publisher = new TvPublisher({
      getSiteSettings: () => ({
        enabled: true,
        url: 'https://club.vade.gg/api/club-status',
        token: 'tok',
        heartbeatSec: 600,
        debounceSec: 2,
        dailyLimit: 900,
      }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async () => {
        if (fail) return new Response('Server Error', { status: 500, statusText: 'Internal Server Error' });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      onPublish: (res, source) => onPublishCalls.push({ ok: res.ok, source }),
    });

    publisher.schedulePublish();
    // Initial auto publish after 3s
    await vi.advanceTimersByTimeAsync(3_000);
    expect(onPublishCalls).toHaveLength(1);
    expect(onPublishCalls[0]).toEqual({ ok: false, source: 'auto' });
    expect(publisher.status().pending).toBe(true);
    expect(publisher.status().retryAttempt).toBe(1);
    expect(publisher.status().nextRetryAt).toBeTruthy();

    // Retry #1 after 30s
    await vi.advanceTimersByTimeAsync(29_999);
    expect(onPublishCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(onPublishCalls).toHaveLength(2);
    expect(publisher.status().retryAttempt).toBe(2);

    // Retry #2 after 2 min (120s)
    await vi.advanceTimersByTimeAsync(119_999);
    expect(onPublishCalls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(onPublishCalls).toHaveLength(3);
    expect(publisher.status().retryAttempt).toBe(3);

    // Retry #3 after 10 min (600s) -> the series keeps going every 10 min
    await vi.advanceTimersByTimeAsync(599_999);
    expect(onPublishCalls).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(onPublishCalls).toHaveLength(4);
    expect(publisher.status().pending).toBe(true);
    expect(publisher.status().retryAttempt).toBe(4);
    expect(publisher.status().nextRetryAt).toBeTruthy();

    // A new save restarts the series from the first step
    publisher.schedulePublish();
    expect(publisher.status().retryAttempt).toBe(0);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(onPublishCalls).toHaveLength(5);
    expect(publisher.status().pending).toBe(true);
    expect(publisher.status().retryAttempt).toBe(1);

    // Manual success resets retryAttempt and clears the pending retry
    fail = false;
    const manualRes = await publisher.publish('manual');
    expect(manualRes.ok).toBe(true);
    expect(onPublishCalls[5]).toEqual({ ok: true, source: 'manual' });
    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().retryAttempt).toBe(0);
    expect(publisher.status().nextRetryAt).toBeNull();

    // cancelPending() cancels pending retry cleanly
    fail = true;
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(publisher.status().pending).toBe(true);
    publisher.cancelPending();
    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().retryAttempt).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onPublishCalls).toHaveLength(7);

    // stop() also cancels pending timers
    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(true);
    publisher.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onPublishCalls).toHaveLength(7);
  });

  it('checks remote sync state (synced/outdated/unreachable), updates on local change, and polls every 5 minutes', async () => {
    vi.useFakeTimers();
    const store = new TvStore(tmp);
    const saved = store.save({ ...defaultTvConfig(), lang: 'pl' });

    let siteUrl = 'https://club.vade.gg/api/club-status';
    let remoteMode: 'match' | 'stale' | 'http500' | 'networkErr' | 'badJson' = 'match';
    let getCount = 0;

    const publisher = new TvPublisher({
      getSiteSettings: () => ({
        enabled: true,
        url: siteUrl,
        token: 'tok',
        heartbeatSec: 600,
        debounceSec: 2,
        dailyLimit: 900,
      }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
      fetchImpl: async (_input, init) => {
        if (init?.method === 'GET') getCount++;
        if (remoteMode === 'http500') return new Response('Boom', { status: 500, statusText: 'Internal Server Error' });
        if (remoteMode === 'networkErr') throw new Error('ECONNREFUSED');
        if (remoteMode === 'badJson') return new Response(JSON.stringify({ nope: true }), { status: 200 });
        const ts = remoteMode === 'match' ? store.getHydratedConfig().updatedAt : saved.updatedAt - 1000;
        return new Response(JSON.stringify({ updatedAt: ts }), { status: 200 });
      },
    });

    // synced
    const r1 = await publisher.checkRemote();
    expect(r1.state).toBe('synced');
    expect(r1.localUpdatedAt).toBe(saved.updatedAt);
    expect(r1.remoteUpdatedAt).toBe(saved.updatedAt);
    expect(r1.checkedAt).toBeTruthy();

    // notifyLocalChange marks previously synced state as outdated
    await vi.advanceTimersByTimeAsync(50);
    const saved2 = store.save({ ...store.getHydratedConfig(), lang: 'en' });
    publisher.notifyLocalChange();
    expect(publisher.status().remote.state).toBe('outdated');
    expect(publisher.status().remote.localUpdatedAt).toBe(saved2.updatedAt);

    // outdated when remote updatedAt != local updatedAt
    remoteMode = 'stale';
    const r2 = await publisher.checkRemote();
    expect(r2.state).toBe('outdated');

    // unreachable on HTTP error, network error, bad JSON, and missing URL
    remoteMode = 'http500';
    const r3 = await publisher.checkRemote();
    expect(r3.state).toBe('unreachable');
    expect(r3.status).toBe(500);

    remoteMode = 'networkErr';
    const r4 = await publisher.checkRemote();
    expect(r4.state).toBe('unreachable');
    expect(r4.errorCode).toBe('network');

    remoteMode = 'badJson';
    const r5 = await publisher.checkRemote();
    expect(r5.state).toBe('unreachable');

    const prevUrl = siteUrl;
    siteUrl = '';
    const r6 = await publisher.checkRemote();
    expect(r6.state).toBe('unreachable');
    expect(r6.remoteUpdatedAt).toBeNull();

    // 5-min polling
    siteUrl = prevUrl;
    remoteMode = 'match';
    const countBeforePoll = getCount;
    publisher.startRemotePolling();
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(getCount).toBe(countBeforePoll);
    await vi.advanceTimersByTimeAsync(1);
    expect(getCount).toBe(countBeforePoll + 1);
    expect(publisher.status().remote.state).toBe('synced');

    publisher.stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(getCount).toBe(countBeforePoll + 1);
  });

  it('handles inFlight concurrency, checkRemote vs publish race, resetRemote, and stop guards safely', async () => {
    vi.useFakeTimers();
    const store = new TvStore(tmp);
    const saved = store.save({ ...defaultTvConfig(), lang: 'pl', autoPublish: true });

    let postResolver!: (res: Response) => void;
    let getResolver!: (res: Response) => void;
    let postFail = false;
    const audited: Array<{ ok: boolean; source: 'manual' | 'auto' }> = [];

    const publisher = new TvPublisher({
      getSiteSettings: () => ({
        enabled: true,
        url: 'https://club.vade.gg/api/club-status',
        token: 'tok',
        heartbeatSec: 600,
        debounceSec: 2,
        dailyLimit: 900,
      }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/0.6.0',
      debounceMs: 3000,
      retryDelaysMs: [30_000],
      onPublish: (res, source) => audited.push({ ok: res.ok, source }),
      fetchImpl: async (_input, init) => {
        if (init?.method === 'GET') {
          return new Promise<Response>((r) => {
            getResolver = r;
          });
        }
        if (postFail) {
          return new Promise<Response>((r) => {
            postResolver = r;
          });
        }
        return new Promise<Response>((r) => {
          postResolver = r;
        });
      },
    });

    // 1. schedulePublish while publish('auto') is inFlight keeps pending & does not schedule 30s retry on failure
    postFail = true;
    const inFlightAuto = publisher.publish('auto');
    publisher.schedulePublish();
    expect(publisher.status().pending).toBe(true);
    postResolver(new Response('Err', { status: 500, statusText: 'Err' }));
    await inFlightAuto;
    expect(publisher.status().pending).toBe(true);
    expect(publisher.status().nextRetryAt).toBeNull();

    // Debounce timer fires after 3s cleanly
    postFail = false;
    await vi.advanceTimersByTimeAsync(3000);
    postResolver(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(publisher.status().remote.state).toBe('synced');
    expect(publisher.status().pending).toBe(false);

    // 2. Manual publish during inFlight auto triggers single rerun and resets state
    const slowAuto = publisher.publish('auto');
    const queuedManual = publisher.publish('manual');
    postResolver(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    postResolver(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await Promise.all([slowAuto, queuedManual]);
    expect(audited.filter((a) => a.source === 'manual')).toHaveLength(1);

    // 3. Stale checkRemote resolving AFTER a newer publish succeeded does not overwrite 'synced'
    store.save({ ...store.getHydratedConfig(), lang: 'en' });
    const staleCheck = publisher.checkRemote();
    const freshPublish = publisher.publish('manual');
    postResolver(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await freshPublish;
    expect(publisher.status().remote.state).toBe('synced');

    getResolver(new Response(JSON.stringify({ updatedAt: saved.updatedAt - 5000 }), { status: 200 }));
    const resolvedCheck = await staleCheck;
    expect(resolvedCheck.state).toBe('synced');
    expect(publisher.status().remote.state).toBe('synced');

    // 4. resetRemote clears remote status cleanly
    publisher.resetRemote();
    expect(publisher.status().remote.state).toBe('unknown');
    expect(publisher.status().remote.checkedAt).toBeNull();

    // 5. stop() guards direct publish() and checkRemote()
    const auditsBeforeStop = audited.length;
    publisher.stop();
    const afterStopPub = await publisher.publish('manual');
    expect(afterStopPub.ok).toBe(false);
    expect(audited).toHaveLength(auditsBeforeStop);
    const afterStopCheck = await publisher.checkRemote();
    expect(afterStopCheck.state).toBe('unknown');
  });
});

describe('LAN TV server: screens running an older kiosk reload to the new one', () => {
  /** Event names one SSE connection gets up to its first `config` event. */
  function connectEvents(port: number, query: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const names: string[] = [];
      const req = http.get(`http://127.0.0.1:${port}/api/events${query}`, (res) => {
        readSseEvent(res, (event) => {
          names.push(event);
          return event === 'config';
        })
          .then(() => {
            req.destroy();
            resolve(names);
          })
          .catch((err) => {
            req.destroy();
            reject(err);
          });
      });
      req.on('error', reject);
    });
  }

  it('tells a screen with a missing or different build id to reload, once per cooldown; the current build stays', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });
    const kioskDir = path.join(tmp, 'kiosk-dist');
    fs.mkdirSync(kioskDir, { recursive: true });
    fs.writeFileSync(path.join(kioskDir, 'tv.html'), '<!doctype html><title>tv</title>');
    fs.writeFileSync(path.join(kioskDir, 'tv.js'), '(() => {\n  var KIOSK_BUILD = "abcdef123456";\n})();\n');
    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
      kioskDistDir: kioskDir,
    });
    try {
      await server.start();
      const port = server.status().port;
      expect(server.kioskBuildId()).toBe('abcdef123456');

      // an older kiosk (no build id) and an older build: told to reload
      expect(await connectEvents(port, '?screen=tv-1')).toContain('reload');
      expect(await connectEvents(port, '?screen=tv-2&b=000000000000')).toContain('reload');
      // the same screen reconnecting right away is not told again (no reload loop)
      expect(await connectEvents(port, '?screen=tv-1')).not.toContain('reload');
      // the current build is left alone
      expect(await connectEvents(port, '?screen=tv-3&b=abcdef123456')).not.toContain('reload');
      expect(server.logs().filter((e) => e.event === 'client_kiosk_reload')).toHaveLength(2);
    } finally {
      await server.stop();
    }
  });
});

describe('TV server log as event codes + params (review fix 05)', () => {
  const t = (lang: AppLanguage): TvTranslate => (key, params) => translate(lang, key, params);

  it('log entries carry event/params, never ready-made (Ukrainian) text', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });
    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
      retryDelaysMs: [50],
    });
    try {
      await server.start();
      const port = server.status().port;
      await server.restart();
      // A current kiosk (same build id as the served tv.js): no "reload to the new kiosk" entry in this log.
      const build = encodeURIComponent(server.kioskBuildId() ?? '');
      await new Promise<void>((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${server.status().port}/api/events?b=${build}`, async (res) => {
          await readSseEvent(res, (e) => e === 'status').catch(reject);
          req.destroy();
          resolve();
        });
        req.on('error', reject);
      });
      await new Promise((r) => setTimeout(r, 40));
      await server.stop();

      const logs = server.logs();
      for (const entry of logs) {
        expect(Object.keys(entry).sort()).toEqual(['event', 'id', 'level', 'params', 'ts']);
        expect((TV_SERVER_LOG_EVENTS as readonly string[]).includes(entry.event)).toBe(true);
        for (const v of Object.values(entry.params)) expect(['string', 'number']).toContain(typeof v);
      }
      expect(JSON.stringify(logs)).not.toMatch(/[А-Яа-яІіЇїЄєҐґ]/);
      expect(logs.map((l) => l.event)).toEqual([
        'start',
        'restart',
        'start',
        'client_connected',
        'client_disconnected',
        'stop',
      ]);
      expect(logs[0].params).toEqual({ port });
      expect(logs[3].params.remote).toBe('127.0.0.1');
    } finally {
      await server.stop();
    }
  });

  it('maps listen errors to status codes: EADDRINUSE -> port_in_use, EACCES -> port_forbidden, else unknown', async () => {
    expect(tvServerErrorCode('EADDRINUSE')).toBe('port_in_use');
    expect(tvServerErrorCode('EACCES')).toBe('port_forbidden');
    expect(tvServerErrorCode('EADDRNOTAVAIL')).toBe('unknown');
    expect(tvServerErrorCode(undefined)).toBe('unknown');

    const blocker = http.createServer((_req, res) => res.end('busy'));
    await new Promise<void>((resolve) => blocker.listen(0, '0.0.0.0', () => resolve()));
    const addr = blocker.address();
    const blockedPort = addr && typeof addr === 'object' ? addr.port : 0;
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });
    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: blockedPort,
      retryDelaysMs: [60_000],
    });
    try {
      await server.start();
      const st = server.status();
      expect(st.error).toBe('port_in_use');
      expect(st.errorParams).toEqual({ port: blockedPort, code: 'EADDRINUSE' });
      const retry = server.logs().find((l) => l.event === 'retry_scheduled');
      expect(retry).toMatchObject({ level: 'warn', params: { attempt: 1, sec: 60 } });

      expect(tvServerErrorText(t('en'), st)).toBe(`Port ${blockedPort} is already used by another program`);
      expect(tvServerErrorText(t('pl'), { error: 'port_forbidden', errorParams: { port: 80, code: 'EACCES' } })).toBe(
        'Brak uprawnień do otwarcia portu 80',
      );
      expect(tvServerErrorText(t('uk'), { error: 'unknown', errorParams: { port: 7425, code: 'EINVAL' } })).toContain('EINVAL');
      expect(tvServerErrorText(t('en'), { error: null, errorParams: null })).toBeNull();
    } finally {
      await server.stop();
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('renders known events/levels translated and unknown ones as their code without crashing', () => {
    for (const lang of ['uk', 'pl', 'en'] as AppLanguage[]) {
      const text = tvLogText(t(lang), { event: 'start', params: { port: 7425 } });
      expect(text).toContain('7425');
      expect(text).not.toContain('tv.log');
      expect(tvLogLevelText(t(lang), 'warn')).not.toContain('tv.log');
    }
    expect(tvLogText(t('en'), { event: 'retry_scheduled', params: { attempt: 2, sec: 30 } })).toBe('Start retry #2 in 30 s');

    const unknown = { event: 'disk_on_fire', params: { x: 1 } } as unknown as TvServerLogEntry;
    expect(tvLogText(t('uk'), unknown)).toBe('disk_on_fire');
    expect(tvLogText(t('uk'), { event: 'toString', params: {} } as unknown as TvServerLogEntry)).toBe('toString');
    expect(tvLogText(t('uk'), { event: 'start', params: undefined } as unknown as TvServerLogEntry)).toBeTypeOf('string');
    expect(tvLogLevelText(t('uk'), 'debug')).toBe('debug');
  });

  it('has tv.log.* keys for every event and level in uk, pl and en', () => {
    for (const lang of ['uk', 'pl', 'en'] as AppLanguage[]) {
      const dict = DICTIONARIES[lang] as Record<string, string>;
      for (const ev of TV_SERVER_LOG_EVENTS) expect(dict[`tv.log.${ev}`], `${lang} tv.log.${ev}`).toBeTruthy();
      for (const lv of TV_SERVER_LOG_LEVELS) expect(dict[`tv.log.level.${lv}`], `${lang} tv.log.level.${lv}`).toBeTruthy();
      for (const k of ['tv.serverErrPortInUse', 'tv.serverErrPortForbidden', 'tv.serverErrUnknown']) {
        expect(dict[k], `${lang} ${k}`).toBeTruthy();
      }
    }
  });
});

const TEST_SITE: SiteSettings = {
  enabled: true,
  url: 'https://club.example.test/api/club-status',
  token: 'TEST-tv-token',
  heartbeatSec: 600,
  debounceSec: 2,
  dailyLimit: 900,
};

interface FakeSite {
  posts: number;
  gets: string[];
  postStatus: number;
  /** `updatedAt` returned by GET; a function receives the local value. */
  remoteUpdatedAt: (local: number) => number | null;
  fetchImpl: typeof fetch;
}

function fakeSite(): FakeSite {
  const site: FakeSite = {
    posts: 0,
    gets: [],
    postStatus: 200,
    remoteUpdatedAt: (local) => local,
    fetchImpl: async () => new Response('{}'),
  };
  let lastLocal = 0;
  site.fetchImpl = async (input, init) => {
    if (init?.method === 'POST') {
      site.posts++;
      if (site.postStatus === 200) lastLocal = (JSON.parse(String(init.body)) as { updatedAt: number }).updatedAt;
      return new Response(site.postStatus === 200 ? '{"ok":true}' : 'nope', { status: site.postStatus });
    }
    site.gets.push(String(input));
    return new Response(JSON.stringify({ updatedAt: site.remoteUpdatedAt(lastLocal) }), { status: 200 });
  };
  return site;
}

describe('TvPublisher retry policy (review fix 04)', () => {
  function setup(opts: { autoPublish?: boolean; site?: Partial<SiteSettings> } = {}) {
    vi.useFakeTimers();
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), autoPublish: opts.autoPublish ?? true });
    const fake = fakeSite();
    const sources: Array<{ ok: boolean; source: 'manual' | 'auto' }> = [];
    const publisher = new TvPublisher({
      getSiteSettings: () => ({ ...TEST_SITE, ...opts.site }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/test',
      fetchImpl: fake.fetchImpl,
      onPublish: (res, source) => sources.push({ ok: res.ok, source }),
    });
    return { store, fake, sources, publisher };
  }

  it('after 3 failed retries tries again 10 min later and then every 10 min; success resets the counter', async () => {
    const { fake, publisher } = setup();
    fake.postStatus = 503;
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(3_000 + 30_000 + 120_000 + 600_000);
    expect(fake.posts).toBe(4); // first attempt + 3 retries
    expect(publisher.status().retryAttempt).toBe(4);
    expect(publisher.status().pending).toBe(true);

    await vi.advanceTimersByTimeAsync(599_999);
    expect(fake.posts).toBe(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.posts).toBe(5);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fake.posts).toBe(6);
    expect(publisher.status().retryAttempt).toBe(6);

    fake.postStatus = 200;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fake.posts).toBe(7);
    expect(publisher.status().lastResult?.ok).toBe(true);
    expect(publisher.status().retryAttempt).toBe(0);
    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().nextRetryAt).toBeNull();

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fake.posts).toBe(7);

    // After the reset a new failure starts again from the first (30 s) step
    fake.postStatus = 500;
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(publisher.status().retryAttempt).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fake.posts).toBe(9);
    publisher.stop();
  });

  it('retries network errors, timeouts, 5xx, 429 and 401/403 but not 400/413/422', async () => {
    for (const status of [500, 502, 429, 401, 403]) {
      const { fake, publisher } = setup();
      fake.postStatus = status;
      publisher.schedulePublish();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(publisher.status().pending, `HTTP ${status} retried`).toBe(true);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(fake.posts, `HTTP ${status} retried`).toBe(2);
      publisher.stop();
      vi.useRealTimers();
    }

    for (const status of [400, 413, 422]) {
      const { fake, publisher } = setup();
      fake.postStatus = status;
      publisher.schedulePublish();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(fake.posts).toBe(1);
      expect(publisher.status().lastResult?.status).toBe(status);
      expect(publisher.status().pending, `HTTP ${status} not retried`).toBe(false);
      expect(publisher.status().nextRetryAt).toBeNull();
      expect(publisher.status().retryAttempt).toBe(0);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(fake.posts, `HTTP ${status} not retried`).toBe(1);

      // Remote checks do not republish the rejected config either; only the next save does
      fake.remoteUpdatedAt = () => 1;
      expect((await publisher.checkRemote()).state).toBe('outdated');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fake.posts).toBe(1);
      publisher.schedulePublish();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(fake.posts).toBe(2);
      publisher.stop();
      vi.useRealTimers();
    }

    // Network error and timeout are retried
    for (const err of [Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), new DOMException('t', 'TimeoutError')]) {
      vi.useFakeTimers();
      const store = new TvStore(tmp);
      store.save({ ...defaultTvConfig(), autoPublish: true });
      let posts = 0;
      const publisher = new TvPublisher({
        getSiteSettings: () => TEST_SITE,
        getHydratedConfig: () => store.getHydratedConfig(),
        userAgent: 'VadeAdmin/test',
        fetchImpl: async () => {
          posts++;
          throw err;
        },
      });
      publisher.schedulePublish();
      await vi.advanceTimersByTimeAsync(3_000 + 30_000);
      expect(posts, err.name).toBe(2);
      publisher.stop();
      vi.useRealTimers();
    }
  });

  it('a failed manual publish keeps the scheduled auto-retry, or starts a series when there is none', async () => {
    const { fake, sources, publisher } = setup();
    fake.postStatus = 500;
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(3_000);
    const scheduledAt = publisher.status().nextRetryAt;
    expect(scheduledAt).toBeTruthy();
    expect(publisher.status().retryAttempt).toBe(1);

    await vi.advanceTimersByTimeAsync(10_000);
    const manual = await publisher.publish('manual');
    expect(manual.ok).toBe(false);
    expect(publisher.status().pending).toBe(true);
    expect(publisher.status().nextRetryAt).toBe(scheduledAt);

    // the auto-retry still fires on its original schedule (30 s after the first failure)
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sources.map((s) => s.source)).toEqual(['auto', 'manual', 'auto']);
    expect(publisher.status().retryAttempt).toBe(2);
    publisher.stop();
    vi.useRealTimers();

    // No series running: a failed manual publish starts one
    const second = setup();
    second.fake.postStatus = 502;
    expect((await second.publisher.publish('manual')).ok).toBe(false);
    expect(second.publisher.status().pending).toBe(true);
    expect(second.publisher.status().retryAttempt).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(second.sources.map((s) => s.source)).toEqual(['manual', 'auto']);
    second.publisher.stop();
    vi.useRealTimers();

    // autoPublish off: a failed manual publish is not retried
    const off = setup({ autoPublish: false });
    off.fake.postStatus = 502;
    expect((await off.publisher.publish('manual')).ok).toBe(false);
    expect(off.publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(off.fake.posts).toBe(1);
    off.publisher.stop();
  });

  it('does not retry without a site token', async () => {
    const { fake, publisher } = setup({ site: { token: '  ' } });
    fake.postStatus = 401;
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fake.posts).toBe(1);
    expect(publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fake.posts).toBe(1);
    publisher.stop();
  });

  it('a remote check that finds an older site config schedules a publish; a newer remote is left alone', async () => {
    const { store, fake, publisher } = setup();
    const local = store.getHydratedConfig().updatedAt;

    fake.remoteUpdatedAt = () => local + 60_000; // newer remote, e.g. published from another PC
    expect((await publisher.checkRemote()).state).toBe('outdated');
    expect(publisher.status().pending).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.posts).toBe(0);

    fake.remoteUpdatedAt = () => local - 60_000; // the site is behind
    expect((await publisher.checkRemote()).state).toBe('outdated');
    expect(publisher.status().pending).toBe(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fake.posts).toBe(1);
    expect(publisher.status().remote.state).toBe('synced');
    publisher.stop();
    vi.useRealTimers();

    // autoPublish off -> the check only reports
    const off = setup({ autoPublish: false });
    off.fake.remoteUpdatedAt = () => 1;
    expect((await off.publisher.checkRemote()).state).toBe('outdated');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(off.fake.posts).toBe(0);
    off.publisher.stop();
  });

  it('after stop() no timer fires: no retries, no polling, no republish from an in-flight check', async () => {
    vi.useFakeTimers();
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), autoPublish: true });
    let posts = 0;
    let gets = 0;
    let releaseGet: ((res: Response) => void) | null = null;
    const publisher = new TvPublisher({
      getSiteSettings: () => TEST_SITE,
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/test',
      remotePollMs: 60_000,
      fetchImpl: async (_input, init) => {
        if (init?.method === 'POST') {
          posts++;
          return new Response('down', { status: 503 });
        }
        gets++;
        return new Promise<Response>((r) => {
          releaseGet = r;
        });
      },
    });

    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(3_000 + 30_000 + 120_000 + 600_000);
    expect(posts).toBe(4);
    expect(publisher.status().pending).toBe(true); // the series is still running after 3 retries

    publisher.startRemotePolling();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(gets).toBe(1);
    publisher.stop();
    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().nextRetryAt).toBeNull();

    // the in-flight check resolves after stop with an older remote: nothing gets scheduled
    releaseGet!(new Response(JSON.stringify({ updatedAt: 1 }), { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(posts).toBe(4);
    expect(gets).toBe(1);
    expect(publisher.status().pending).toBe(false);
  });
});

describe('TvPublisher remote check via ?meta=1 (review fix 04)', () => {
  function setup(respond: (url: string) => Response | Promise<Response>) {
    const store = new TvStore(tmp);
    store.save({
      ...defaultTvConfig(),
      autoPublish: false,
      slides: [{ id: 's1', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only' }],
    });
    const getHydratedConfig = vi.fn(() => store.getHydratedConfig());
    const urls: string[] = [];
    const publisher = new TvPublisher({
      getSiteSettings: () => TEST_SITE,
      getHydratedConfig,
      getLocalMeta: () => ({ updatedAt: store.getUpdatedAt(), autoPublish: store.isAutoPublish() }),
      userAgent: 'VadeAdmin/test',
      fetchImpl: async (input, init) => {
        if (init?.method === 'POST') return new Response('{"ok":true}', { status: 200 });
        urls.push(String(input));
        return respond(String(input));
      },
    });
    return { store, publisher, getHydratedConfig, urls };
  }

  it('TvStore.getUpdatedAt/isAutoPublish match the stored config without hydrating images', () => {
    const store = new TvStore(tmp);
    const saved = store.save({ ...defaultTvConfig(), autoPublish: false });
    expect(store.getUpdatedAt()).toBe(saved.updatedAt);
    expect(store.isAutoPublish()).toBe(false);
    expect(new TvStore(tmp).getUpdatedAt()).toBe(saved.updatedAt);
  });

  it('asks for ?meta=1 and never hydrates the config (no images loaded) while checking', async () => {
    const { store, publisher, getHydratedConfig, urls } = setup(
      () => new Response(JSON.stringify({ updatedAt: store.getUpdatedAt() }), { status: 200 }),
    );
    const st = await publisher.checkRemote();
    expect(st.state).toBe('synced');
    expect(urls).toHaveLength(1);
    const u = new URL(urls[0]);
    expect(u.pathname).toBe('/api/tv-config');
    expect(u.searchParams.get('meta')).toBe('1');
    expect(getHydratedConfig).not.toHaveBeenCalled();

    // outdated + periodic polling + status() also stay hydration-free
    store.save({ ...store.getHydratedConfig(), lang: 'en', autoPublish: true });
    getHydratedConfig.mockClear();
    vi.useFakeTimers();
    publisher.notifyLocalChange();
    publisher.startRemotePolling();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(urls).toHaveLength(2);
    publisher.status();
    expect(getHydratedConfig).not.toHaveBeenCalled();
    publisher.stop();
  });

  it('works with an old site that returns the full config (only the numeric updatedAt is used)', async () => {
    let body = '';
    // an old site ignores ?meta=1 and answers with the full config
    const { store, publisher, urls } = setup(() => new Response(body, { status: 200 }));
    const local = store.getUpdatedAt();
    const fullConfig = (updatedAt: number, padKb: number) =>
      JSON.stringify({
        updatedAt,
        lang: 'pl',
        defaultSlideDurationSec: 8,
        slides: [{ id: 'x', enabled: true, mode: 'image_only', imageDataUrl: `data:image/png;base64,${'A'.repeat(padKb * 1024)}` }],
        qrCards: [],
      });

    body = fullConfig(local, 1);
    expect((await publisher.checkRemote()).state).toBe('synced');
    body = fullConfig(local - 5, 1);
    const outdated = await publisher.checkRemote();
    expect(outdated.state).toBe('outdated');
    expect(outdated.remoteUpdatedAt).toBe(local - 5);

    // Old site with large images (> 64 KB): the leading updatedAt is still read
    body = fullConfig(local, 300);
    const big = await publisher.checkRemote();
    expect(big.state).toBe('synced');
    expect(big.remoteUpdatedAt).toBe(local);

    // String updatedAt is accepted as a number; new site with an empty D1 -> null -> outdated
    body = JSON.stringify({ updatedAt: String(local) });
    expect((await publisher.checkRemote()).state).toBe('synced');
    body = JSON.stringify({ updatedAt: null });
    const empty = await publisher.checkRemote();
    expect(empty.state).toBe('outdated');
    expect(empty.remoteUpdatedAt).toBeNull();
    expect(urls.every((u) => u.endsWith('/api/tv-config?meta=1'))).toBe(true);
  });

  it('a response over 64 KB that is not an old full config is a bad response, not a crash', async () => {
    const huge = JSON.stringify({ lang: 'pl', pad: 'x'.repeat(REMOTE_META_MAX_BYTES + 10), updatedAt: 1 });
    const { publisher } = setup(() => new Response(huge, { status: 200 }));
    const st = await publisher.checkRemote();
    expect(st.state).toBe('unreachable');
    expect(st.remoteUpdatedAt).toBeNull();
    expect(st.errorCode).toBe('bad_response');

    expect(parseRemoteUpdatedAt('{"updatedAt":5}', false)).toBe(5);
    expect(parseRemoteUpdatedAt('{"updatedAt":null}', false)).toBeNull();
    expect(parseRemoteUpdatedAt('{"nope":1}', false)).toBe('bad');
    expect(parseRemoteUpdatedAt('[1]', false)).toBe('bad');
    expect(parseRemoteUpdatedAt('not json', false)).toBe('bad');
    expect(parseRemoteUpdatedAt('{"updatedAt":-1}', false)).toBe('bad');
    expect(parseRemoteUpdatedAt('{"updatedAt":{"x":1}}', false)).toBe('bad');
    expect(parseRemoteUpdatedAt('{"lang":"pl","updatedAt":5', true)).toBe('bad');
    expect(parseRemoteUpdatedAt('{"updatedAt":5,"lang":"p', true)).toBe(5);
  });

  it('treats the site as up to date for 30 s after a successful publish without asking it', async () => {
    vi.useFakeTimers();
    const { store, publisher, urls } = setup(() => new Response(JSON.stringify({ updatedAt: 1 }), { status: 200 }));
    expect((await publisher.publish('manual')).ok).toBe(true);
    const st = await publisher.checkRemote();
    expect(urls).toHaveLength(0);
    expect(st.state).toBe('synced');
    expect(st.remoteUpdatedAt).toBe(store.getUpdatedAt());

    await vi.advanceTimersByTimeAsync(FRESH_AFTER_PUBLISH_MS);
    expect((await publisher.checkRemote()).state).toBe('outdated');
    expect(urls).toHaveLength(1);

    // A local change inside the window is checked right away
    await publisher.publish('manual');
    await vi.advanceTimersByTimeAsync(10);
    store.save({ ...store.getHydratedConfig(), lang: 'en' });
    publisher.notifyLocalChange();
    await publisher.checkRemote();
    expect(urls).toHaveLength(2);
    publisher.stop();
  });
});

describe('TvPublisher error codes (review fix 04)', () => {
  const SECRET_URL = 'https://club.example.test/api/club-status?key=TEST-url-secret';

  function make(fetchImpl: typeof fetch, site: Partial<SiteSettings> = {}) {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), autoPublish: false });
    return new TvPublisher({
      getSiteSettings: () => ({ ...TEST_SITE, ...site }),
      getHydratedConfig: () => store.getHydratedConfig(),
      userAgent: 'VadeAdmin/test',
      timeoutMs: 15_000,
      fetchImpl,
    });
  }

  const leakyError = () =>
    Object.assign(new Error(`connect failed for ${SECRET_URL} with Bearer TEST-tv-token`), {
      cause: { code: 'ECONNREFUSED' },
    });

  it('returns an errorCode (+ params) on every publish and check failure path, without token or URL', async () => {
    const results: Array<{ errorCode?: string; errorParams?: Record<string, string | number> }> = [];
    const expectCode = (
      r: { ok?: boolean; state?: string; errorCode?: string; errorParams?: Record<string, string | number> },
      code: string,
      params?: Record<string, string | number>,
    ) => {
      expect(r.errorCode).toBe(code);
      if (params) expect(r.errorParams).toEqual(params);
      expect(r).not.toHaveProperty('error');
      results.push(r);
    };

    // publish
    expectCode(await make(async () => new Response('x', { status: 500 })).publish(), 'http_error', { status: 500 });
    expectCode(await make(async () => new Response('x', { status: 400 })).publish(), 'http_error', { status: 400 });
    expectCode(await make(async () => new Response('x'), { url: '' }).publish(), 'invalid_url');
    expectCode(
      await make(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }).publish(),
      'timeout',
      { sec: 15 },
    );
    expectCode(
      await make(async () => {
        throw leakyError();
      }, { url: SECRET_URL }).publish(),
      'network',
      { code: 'ECONNREFUSED' },
    );
    expectCode(
      await make(async () => {
        throw new TypeError('fetch failed: weird thing');
      }).publish(),
      'network',
      {},
    );
    const stopped = make(async () => new Response('{}'));
    stopped.stop();
    expectCode(await stopped.publish(), 'stopped');

    // remote check
    expectCode(await make(async () => new Response('x', { status: 503 })).checkRemote(), 'http_error', { status: 503 });
    expectCode(await make(async () => new Response('<html>')).checkRemote(), 'bad_response');
    expectCode(await make(async () => new Response('x'), { url: 'not a url' }).checkRemote(), 'invalid_url');
    expectCode(
      await make(async () => {
        throw new DOMException('t', 'TimeoutError');
      }).checkRemote(),
      'timeout',
      { sec: 15 },
    );
    expectCode(
      await make(async () => {
        throw leakyError();
      }, { url: SECRET_URL }).checkRemote(),
      'network',
      { code: 'ECONNREFUSED' },
    );

    const blob = JSON.stringify(results);
    expect(blob).not.toContain('TEST-tv-token');
    expect(blob).not.toContain('TEST-url-secret');
    expect(blob).not.toMatch(/[А-Яа-яІіЇїЄєҐґ]/);
    const errorFields = JSON.stringify(results.map((r) => [r.errorCode, r.errorParams]));
    expect(errorFields).not.toContain('://');
    expect(errorFields).not.toContain('club.example.test');
  });

  it('renderer translates every publish error code in uk/pl/en', () => {
    const codes = ['stopped', 'bad_response', 'timeout', 'invalid_url', 'http_error', 'network'] as const;
    for (const lang of ['uk', 'pl', 'en'] as AppLanguage[]) {
      const tl: TvTranslate = (key, params) => translate(lang, key, params);
      for (const code of codes) {
        const text = tvPublishErrorText(tl, { errorCode: code, errorParams: { sec: 20, status: 502 } });
        expect(text, `${lang} ${code}`).not.toMatch(/^tv\./);
        expect(text).not.toContain('{');
      }
      expect(tvPublishErrorText(tl, { errorCode: 'http_error', errorParams: { status: 502 } })).toContain('502');
      expect(tvPublishErrorText(tl, { errorCode: 'timeout', errorParams: { sec: 20 } })).toContain('20');
      expect(tvPublishErrorText(tl, { errorCode: 'network', errorParams: { code: 'ECONNRESET' } })).toContain('ECONNRESET');
    }
    expect(tvPublishErrorText((k) => translate('en', k), {})).toBe('Unknown publish error');
  });
});

describe('TvPublisher after website settings change (review fix 04)', () => {
  function setup(autoPublish: boolean) {
    vi.useFakeTimers();
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), autoPublish });
    let site: SiteSettings = { ...TEST_SITE, token: 'TEST-old-token' };
    const calls: Array<{ method: string; auth?: string }> = [];
    let postStatus = 200;
    const publisher = new TvPublisher({
      getSiteSettings: () => site,
      getHydratedConfig: () => store.getHydratedConfig(),
      getLocalMeta: () => ({ updatedAt: store.getUpdatedAt(), autoPublish: store.isAutoPublish() }),
      userAgent: 'VadeAdmin/test',
      fetchImpl: async (_input, init) => {
        const method = String(init?.method ?? 'GET');
        calls.push({ method, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
        if (method === 'POST') return new Response('nope', { status: postStatus });
        return new Response(JSON.stringify({ updatedAt: store.getUpdatedAt() }), { status: 200 });
      },
    });
    const change = (patch: Partial<SiteSettings>) => {
      const prev = site;
      site = { ...site, ...patch };
      publisher.onSiteSettingsChanged(prev, site);
    };
    return {
      publisher,
      calls,
      change,
      setPostStatus: (s: number) => {
        postStatus = s;
      },
    };
  }

  it('token change with autoPublish on: resets the retry counter and publishes with the new token', async () => {
    const { publisher, calls, change, setPostStatus } = setup(true);
    setPostStatus(401); // old token rejected -> retry series
    publisher.schedulePublish();
    await vi.advanceTimersByTimeAsync(3_000 + 30_000);
    expect(publisher.status().retryAttempt).toBe(2);
    calls.length = 0;

    setPostStatus(200);
    change({ token: 'TEST-new-token' });
    expect(publisher.status().retryAttempt).toBe(0);
    expect(publisher.status().pending).toBe(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toEqual([{ method: 'POST', auth: 'Bearer TEST-new-token' }]);
    expect(publisher.status().lastResult?.ok).toBe(true);
    expect(publisher.status().retryAttempt).toBe(0);
    publisher.stop();
  });

  it('token change with autoPublish off only checks the site', async () => {
    const { publisher, calls, change } = setup(false);
    change({ token: 'TEST-new-token' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.map((c) => c.method)).toEqual(['GET']);
    expect(publisher.status().remote.state).toBe('synced');
    publisher.stop();
  });

  it('a non-credential site change only checks; clearing the URL cancels everything', async () => {
    const { publisher, calls, change } = setup(true);
    change({ heartbeatSec: 900 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.map((c) => c.method)).toEqual(['GET']);

    change({ url: 'https://other.example.test/api/club-status' });
    expect(publisher.status().remote.state).toBe('unknown');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);

    publisher.schedulePublish();
    change({ url: '' });
    expect(publisher.status().pending).toBe(false);
    expect(publisher.status().remote.state).toBe('unknown');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
    publisher.stop();
  });
});

describe('Backup integration for TV config & assets', () => {
  function makeBackupStore(dir: string, clubKey: string): BackupStoreLike & { tvStore: TvStore; tvReloads: number } {
    const admin = new AdminStore(dir);
    admin.settings = { ...admin.settings, security: { ...admin.settings.security, clubKey } };
    fs.writeFileSync(admin.settingsFile, JSON.stringify(admin.settings, null, 2));
    const tvStore = new TvStore(dir);
    const wrapper: BackupStoreLike & { tvStore: TvStore; tvReloads: number } = {
      dir: admin.dir,
      settings: admin.settings,
      pcs: admin.pcs,
      mapLayout: admin.mapLayout,
      settingsFile: admin.settingsFile,
      pcsFile: admin.pcsFile,
      mapFile: admin.mapFile,
      tvStore,
      tvReloads: 0,
      reloadFromDisk() {
        admin.reloadFromDisk();
        this.settings = admin.settings;
        this.pcs = admin.pcs;
        this.mapLayout = admin.mapLayout;
      },
      tvReloadFromDisk() {
        this.tvReloads++;
        tvStore.reloadFromDisk();
      },
    };
    return wrapper;
  }

  it('roundtrips tv-config.json and tv-assets/* in backup ZIP and rejects unsafe tv-assets entries', async () => {
    const src = makeBackupStore(path.join(tmp, 'src'), 'source-club-key-0123456789abcdef');
    src.tvStore.save({
      ...defaultTvConfig(),
      lang: 'en',
      slides: [{ id: 's1', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'with_text', title: 'Promo' }],
      qrCards: [
        {
          id: 'q1',
          enabled: true,
          label: 'Discord',
          qrSource: 'upload',
          qrImageDataUrl: SVG_DATA_URL,
          bgType: 'color',
          bgColor: '#161b26',
        },
      ],
    });

    const entries = buildBackupEntries(src, '0.6.0');
    const names = entries.map((e) => e.name);
    expect(names).toContain('tv-config.json');
    expect(names.some((n) => /^tv-assets\/[a-f0-9]{16}\.png$/.test(n))).toBe(true);
    expect(names.some((n) => /^tv-assets\/[a-f0-9]{16}\.svg$/.test(n))).toBe(true);

    const zipPath = path.join(tmp, 'tv-backup.zip');
    await writeBackupZip(zipPath, src, '0.6.0');

    const dst = makeBackupStore(path.join(tmp, 'dst'), 'target-club-key-0123456789abcdef');
    dst.tvStore.save({
      ...defaultTvConfig(),
      lang: 'pl',
      slides: [{ id: 'old', enabled: true, imageDataUrl: SVG_2_DATA_URL, mode: 'image_only' }],
    });

    const res = await validateAndImportBackupZip(zipPath, dst);
    expect(res.manifest.format).toBe('vade-backup');
    expect(dst.tvReloads).toBe(1);

    const restored = dst.tvStore.getHydratedConfig();
    expect(restored.lang).toBe('en');
    expect(restored.slides).toHaveLength(1);
    expect(restored.slides[0].imageDataUrl).toBe(PNG_DATA_URL);
    expect(restored.qrCards[0].qrImageDataUrl).toBe(SVG_DATA_URL);
    // Old SVG_2 asset should have been cleaned up and backed up in preBackupDir
    expect(fs.readdirSync(dst.tvStore.assetsDir)).toHaveLength(2);
    expect(fs.existsSync(path.join(res.preBackupDir, 'tv-config.json'))).toBe(true);

    // Reject backup ZIP with invalid tv-assets filename without modifying target
    const badZipPath = path.join(tmp, 'bad-tv-asset.zip');
    await writeZipFile(badZipPath, [
      { name: 'manifest.json', data: JSON.stringify({ format: 'vade-backup', version: 1, appVersion: '0.6.0', createdAt: new Date().toISOString(), files: [] }) },
      { name: 'settings.json', data: JSON.stringify(defaultSettings('valid-key-0123456789abcdef')) },
      { name: 'pcs.json', data: JSON.stringify(dst.pcs) },
      { name: 'map_layout.json', data: JSON.stringify(dst.mapLayout) },
      { name: 'tv-config.json', data: JSON.stringify(defaultTvConfig()) },
      { name: 'tv-assets/evil.txt', data: 'bad' },
    ]);

    await expect(validateAndImportBackupZip(badZipPath, dst)).rejects.toThrow(/TV/i);
    expect(dst.tvStore.getHydratedConfig().lang).toBe('en');
  });

  it('keeps QR card scope (lan / public) through backup export and import', async () => {
    const src = makeBackupStore(path.join(tmp, 'src'), 'source-club-key-0123456789abcdef');
    src.tvStore.save({
      ...defaultTvConfig(),
      qrCards: [
        {
          id: 'hall-wifi',
          enabled: true,
          label: 'Guests',
          qrSource: 'upload',
          qrImageDataUrl: PNG_DATA_URL,
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'lan',
        },
        {
          id: 'site-promo',
          enabled: true,
          label: 'Book online',
          qrSource: 'generate',
          qrText: 'https://vade.club/book',
          bgType: 'color',
          bgColor: '#161b26',
          scope: 'public',
        },
      ],
    });

    const zipPath = path.join(tmp, 'tv-scope-backup.zip');
    await writeBackupZip(zipPath, src, '0.6.0');

    const dst = makeBackupStore(path.join(tmp, 'dst'), 'target-club-key-0123456789abcdef');
    await validateAndImportBackupZip(zipPath, dst);
    expect(dst.tvReloads).toBe(1);

    const expected = [
      ['hall-wifi', 'lan'],
      ['site-promo', 'public'],
    ];
    const diskJson = JSON.parse(fs.readFileSync(dst.tvStore.configFile, 'utf8')) as TvDisplayConfig;
    expect(diskJson.qrCards.map((c) => [c.id, c.scope])).toEqual(expected);
    expect(dst.tvStore.getHydratedConfig().qrCards.map((c) => [c.id, c.scope])).toEqual(expected);
    expect(new TvStore(path.join(tmp, 'dst')).getHydratedConfig().qrCards.map((c) => [c.id, c.scope])).toEqual(expected);
  });
});

describe('TvServer screen registry & remote merge (Task 12)', () => {
  it('tracks LAN screen hello, multi-tab counts, offline history, and targeted reload/identify SSE commands', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), localServerEnabled: true });

    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });

    await server.start();
    const st = server.status();
    expect(st.running).toBe(true);
    const base = `http://127.0.0.1:${st.port}`;

    const openSse = (qs: string) =>
      new Promise<{ req: http.ClientRequest; res: http.IncomingMessage; clientId: string }>((resolve, reject) => {
        const req = http.get(`${base}/api/events?${qs}`, async (res) => {
          try {
            const welcome = await readSseEvent(res, (e) => e === 'welcome');
            const clientId = String((welcome.data as { clientId?: string }).clientId ?? '');
            resolve({ req, res, clientId });
          } catch (err) {
            req.destroy();
            reject(err);
          }
        });
        req.on('error', reject);
      });

    try {
      // Connect 2 tabs for 'lobby-1' and 1 tab for 'bar-2'
      const tab1 = await openSse('screen=lobby-1&w=1920&h=1080');
      const tab2 = await openSse('screen=lobby-1&w=1920&h=1080');
      const barTab = await openSse('screen=bar-2&w=1280&h=720');

      // Send POST /api/tv-hello updating resolution and kioskVersion for barTab
      const helloRes = await fetch(`${base}/api/tv-hello`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: barTab.clientId,
          screen: 'bar-2',
          width: 3840,
          height: 2160,
          userAgent: 'ChromiumTest',
          kioskVersion: '0.1.0',
        }),
      });
      expect(helloRes.status).toBe(200);

      // clientId is an unguessable UUID, not a counter (review 12)
      for (const tab of [tab1, tab2, barTab]) {
        expect(tab.clientId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      }
      expect(new Set([tab1.clientId, tab2.clientId, barTab.clientId]).size).toBe(3);

      // hello is accepted only as application/json (no cross-site form posts)
      const badHeaders: Array<Record<string, string>> = [
        { 'Content-Type': 'text/plain' },
        { 'Content-Type': 'application/x-www-form-urlencoded' },
        {},
      ];
      for (const headers of badHeaders) {
        const bad = await fetch(`${base}/api/tv-hello`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ clientId: barTab.clientId, screen: 'bar-2', width: 640, height: 480 }),
        });
        expect(bad.status).toBe(415);
        await bad.arrayBuffer();
      }

      const live = server.screens();
      expect(live).toHaveLength(2);
      const lobby = live.find((s) => s.id === 'lobby-1');
      const bar = live.find((s) => s.id === 'bar-2');
      expect(lobby).toMatchObject({ id: 'lobby-1', online: true, tabCount: 2, width: 1920, height: 1080, source: 'lan' });
      expect(bar).toMatchObject({
        id: 'bar-2',
        online: true,
        tabCount: 1,
        width: 3840,
        height: 2160,
        userAgent: 'ChromiumTest',
        kioskVersion: '0.1.0',
      });

      // Targeted identify -> only lobby-1 tabs receive it, NOT bar-2
      const barEventsPromise = new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('none'), 80);
        void readSseEvent(barTab.res, (e) => e === 'identify' || e === 'reload')
          .then((ev) => {
            clearTimeout(timer);
            resolve(ev.event);
          })
          .catch(() => resolve('none'));
      });
      const lobbyIdPromise = readSseEvent(tab1.res, (e) => e === 'identify');
      const cmdIdRes = server.sendScreenCommand('lobby-1', 'identify', { durationMs: 10_000, name: 'Фойє' });
      expect(cmdIdRes).toEqual({ ok: true, delivered: 2 });
      const lobbyIdEv = await lobbyIdPromise;
      expect(lobbyIdEv.data).toMatchObject({ screen: 'lobby-1', durationMs: 10_000, name: 'Фойє' });
      expect(await barEventsPromise).toBe('none');

      // Targeted reload -> only bar-2 receives reload
      const barReloadPromise = readSseEvent(barTab.res, (e) => e === 'reload');
      const cmdReloadRes = server.sendScreenCommand('bar-2', 'reload');
      expect(cmdReloadRes).toEqual({ ok: true, delivered: 1 });
      expect((await barReloadPromise).data).toEqual({ screen: 'bar-2' });

      // An invalid id is refused, never mapped to 'default' (review 12)
      const defaultTab = await openSse('w=800&h=600');
      const defaultEvents = new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('none'), 80);
        void readSseEvent(defaultTab.res, (e) => e === 'identify' || e === 'reload')
          .then((ev) => {
            clearTimeout(timer);
            resolve(ev.event);
          })
          .catch(() => resolve('none'));
      });
      for (const bad of ['bad id!', '../default', '', 'x'.repeat(33)]) {
        expect(server.sendScreenCommand(bad, 'reload')).toEqual({
          ok: false,
          delivered: 0,
          code: 'invalid_screen_id',
          error: 'invalid_screen_id',
        });
      }
      expect(await defaultEvents).toBe('none');
      defaultTab.req.destroy();

      // Disconnect barTab -> stays in registry as offline with tabCount = 0
      barTab.req.destroy();
      await new Promise((r) => setTimeout(r, 30));
      const afterDisconnect = server.screens().find((s) => s.id === 'bar-2');
      expect(afterDisconnect).toMatchObject({ id: 'bar-2', online: false, tabCount: 0, width: 3840, height: 2160 });
      expect(server.sendScreenCommand('bar-2', 'reload')).toMatchObject({ ok: false, delivered: 0 });

      tab1.req.destroy();
      tab2.req.destroy();
    } finally {
      await server.stop();
    }
  });

  it('merges LAN, remote site heartbeats, and configured TvDisplayConfig screens cleanly', async () => {
    const site: SiteSettings = {
      enabled: true,
      url: 'https://vade.pl/api/club-status',
      token: 'secret-token',
      heartbeatSec: 600,
      debounceSec: 2,
      dailyLimit: 900,
    };

    const remoteRes = await fetchRemoteTvScreens(site, 'VadeTest/1.0', (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          screens: [
            { id: 'lobby-1', width: 1920, height: 1080, lastSeen: 1700000000000, online: true },
            { id: 'site-only', width: 1280, height: 720, lastSeen: 1700000005000, online: false },
          ],
        }),
        { status: 200 },
      )) as typeof fetch);

    expect(remoteRes.error).toBeUndefined();
    expect(remoteRes.screens).toHaveLength(2);

    const merged = mergeTvScreens(
      [
        {
          id: 'lobby-1',
          sceneId: 'map_promo',
          source: 'lan',
          online: true,
          tabCount: 2,
          width: 3840,
          height: 2160,
          lastSeen: '2026-12-05T12:00:00.000Z',
        },
      ],
      remoteRes.screens,
      [
        { id: 'lobby-1', name: 'Головний TV', sceneId: 'map_promo' },
        { id: 'cfg-only', name: 'Запланований', sceneId: 'map_promo' },
      ],
    );

    expect(merged.map((s) => s.id)).toEqual(['lobby-1', 'cfg-only', 'site-only']);
    expect(merged[0]).toMatchObject({
      id: 'lobby-1',
      name: 'Головний TV',
      source: 'both',
      online: true,
      tabCount: 2,
      width: 3840,
      height: 2160,
    });
    expect(merged[1]).toMatchObject({ id: 'cfg-only', name: 'Запланований', source: 'config', online: false });
    expect(merged[2]).toMatchObject({ id: 'site-only', source: 'site', online: false, width: 1280, height: 720 });
  });

  it('preserves scenes and slide tags in TvStore and serves/pushes /api/site-content via TvServer (Task 13)', async () => {
    const store = new TvStore(tmp);
    const saved = store.save({
      ...defaultTvConfig(),
      slides: [{ id: 's-night', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only', tags: ['night'] }],
      scenes: [
        { id: 'main', name: 'Main', type: 'map_promo' },
        { id: 'live', name: 'Stream', type: 'stream', options: { streamUrl: 'https://www.twitch.tv/vade_club', muted: false } },
        { id: 'night', name: 'Night', type: 'night', options: { dimOpacity: 0.65, slideTag: 'night' } },
      ],
      screens: [{ id: 'lobby-1', name: 'Lobby', sceneId: 'live' }],
    });
    expect(saved.schemaVersion).toBe(3);
    expect(saved.slides[0].tags).toEqual(['night']);
    expect(saved.scenes.map((s) => s.id)).toEqual(['main', 'live', 'night']);
    expect(saved.screens[0].sceneId).toBe('live');

    const reloaded = new TvStore(tmp).getHydratedConfig();
    expect(reloaded.scenes).toEqual(saved.scenes);
    expect(reloaded.slides[0].tags).toEqual(['night']);

    let siteContent: Record<string, unknown> = { schemaVersion: 1, zones: [{ name: 'Standard', price: 7 }], packages: [] };
    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getSiteContent: () => siteContent as never,
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });

    await server.start();
    const st = server.status();
    const base = `http://127.0.0.1:${st.port}`;
    try {
      const res = await fetch(`${base}/api/site-content`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(siteContent);

      await new Promise<void>((resolve, reject) => {
        const req = http.get(`${base}/api/events?screen=lobby-1`, async (sseRes) => {
          try {
            const initContent = await readSseEvent(sseRes, (e) => e === 'content');
            expect(initContent.data).toEqual(siteContent);

            siteContent = { schemaVersion: 1, zones: [{ name: 'Streamer', price: 10 }], packages: [] };
            server.notifyContent();
            const pushed = await readSseEvent(sseRes, (e) => e === 'content');
            expect(pushed.data).toEqual(siteContent);

            req.destroy();
            resolve();
          } catch (err) {
            req.destroy();
            reject(err);
          }
        });
        req.on('error', reject);
      });
    } finally {
      await server.stop();
    }
  });

  it('persists Task 14/15 schedules, crop, seasonalTheme, ticker, imports local MP4, and serves Range 206 + siteUrl', async () => {
    // Valid minimal ISO BMFF / ftyp isom MP4 header (>= 12 bytes)
    const mp4Path = path.join(tmp, 'sample.mp4');
    const mp4Bytes = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypisom', 'ascii'),
      Buffer.from([0x00, 0x00, 0x02, 0x00]),
      Buffer.from('isomiso2', 'ascii'),
      Buffer.from('0123456789abcdef', 'ascii'),
    ]);
    fs.writeFileSync(mp4Path, mp4Bytes);

    const store = new TvStore(tmp);
    const imported = store.importLocalVideoFile(mp4Path);
    expect(imported.ref).toMatch(/^\/tv-assets\/[a-f0-9]{16}\.mp4$/);
    expect(imported.contentType).toBe('video/mp4');

    const saved = store.save({
      ...defaultTvConfig(),
      seasonalTheme: 'snow',
      ticker: { enabled: true, speed: 95, text: { pl: 'Promocja', ua: 'Акція', en: 'Sale' } },
      slides: [
        {
          id: 'vid-1',
          enabled: true,
          imageDataUrl: imported.ref,
          mode: 'image_only',
          focusX: 70,
          focusY: 30,
          zoom: 1.4,
          days: [5, 6],
          timeFrom: '18:00',
          timeTo: '04:00',
          startAt: '2026-12-01T00:00:00Z',
          endAt: '2027-01-01T00:00:00Z',
        },
      ],
      scenes: [
        { id: 'main', name: 'Main', type: 'map_promo', options: { largeCounters: true } },
        { id: 'night', name: 'Night', type: 'night' },
      ],
      screens: [
        {
          id: 'lobby-1',
          name: 'Lobby',
          sceneId: 'main',
          seasonalTheme: 'halloween',
          schedule: [{ days: [5, 6], from: '22:00', to: '06:00', sceneId: 'night' }],
        },
      ],
    });

    // Videos stay as /tv-assets/<hash>.mp4 in hydrated config (not base64-encoded)
    expect(saved.slides[0].imageDataUrl).toBe(imported.ref);
    expect(saved.slides[0].focusX).toBe(70);
    expect(saved.slides[0].zoom).toBe(1.4);
    expect(saved.seasonalTheme).toBe('snow');
    expect(saved.ticker).toEqual({ enabled: true, speed: 95, text: { pl: 'Promocja', ua: 'Акція', en: 'Sale' } });
    expect(saved.screens[0].seasonalTheme).toBe('halloween');
    expect(saved.screens[0].schedule).toEqual([{ days: [5, 6], from: '22:00', to: '06:00', sceneId: 'night' }]);

    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getSiteUrl: () => 'https://vade.pl/api/club-status',
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });

    await server.start();
    const base = `http://127.0.0.1:${server.status().port}`;
    try {
      const cfgJs = await (await fetch(`${base}/config.js`)).text();
      expect(cfgJs).toContain('"mode":"lan"');
      expect(cfgJs).toContain('"siteUrl":"https://vade.pl"');

      const fullRes = await fetch(`${base}${imported.ref}`);
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get('accept-ranges')).toBe('bytes');

      const rangeRes = await fetch(`${base}${imported.ref}`, { headers: { Range: 'bytes=0-11' } });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('content-range')).toBe(`bytes 0-11/${mp4Bytes.length}`);
      const partBuf = Buffer.from(await rangeRes.arrayBuffer());
      expect(partBuf).toEqual(mp4Bytes.subarray(0, 12));
    } finally {
      await server.stop();
    }
  });

  it('serves reserved PCs with reservedFrom, GET /api/tournament, and SSE announce/tournament pushes', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), lang: 'ua' });
    const now = Date.now();
    const fromIso = new Date(now - 10 * 60_000).toISOString();
    const toIso = new Date(now + 50 * 60_000).toISOString();
    const activeT = {
      id: 'trn-1',
      name: 'CS2 Weekend',
      game: 'CS2',
      startAt: fromIso,
      pcIds: [2],
      participants: ['NaVi', 'FaZe'],
      format: 'single_elimination' as const,
      matches: [{ id: 'r1-m1', round: 1, slot: 0, teamA: 'NaVi', teamB: 'FaZe', pcIds: [2], status: 'live' as const }],
      status: 'active' as const,
      screenIds: ['default'],
      createdAt: fromIso,
      updatedAt: fromIso,
    };

    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [
        { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular', reservation: { from: fromIso, to: toIso, note: 'SECRET_NOTE' } },
        { id: 2, ip: '10.0.0.2', mac: 'aa:bb:cc:dd:ee:02', zone: 'Stream' },
      ],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getActiveTournament: () => activeT,
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });

    await server.start();
    const base = `http://127.0.0.1:${server.status().port}`;
    try {
      const statusRes = await (await fetch(`${base}/api/status`)).json() as {
        reserved: number;
        pcs: Array<{ id: number; state: string; reservedFrom?: string }>;
      };
      expect(statusRes.reserved).toBe(2);
      expect(statusRes.pcs[0]).toMatchObject({ id: 1, state: 'reserved', reservedFrom: fromIso });
      expect(statusRes.pcs[1]).toMatchObject({ id: 2, state: 'reserved', reservedFrom: fromIso });
      expect(JSON.stringify(statusRes)).not.toContain('SECRET_NOTE');

      const trnRes = await (await fetch(`${base}/api/tournament`)).json() as { id: string; name: string };
      expect(trnRes).toMatchObject({ id: 'trn-1', name: 'CS2 Weekend' });

      await new Promise<void>((resolve, reject) => {
        const req = http.get(`${base}/api/events?screen=default`, async (sseRes) => {
          try {
            const initTrn = await readSseEvent(sseRes, (e) => e === 'tournament');
            expect((initTrn.data as { id: string }).id).toBe('trn-1');

            const ann = { text: 'Closing soon', until: toIso, severity: 'urgent' as const };
            server.notifyAnnouncement(ann);
            const pushedAnn = await readSseEvent(sseRes, (e) => e === 'announce');
            expect(pushedAnn.data).toEqual(ann);

            req.destroy();
            resolve();
          } catch (err) {
            req.destroy();
            reject(err);
          }
        });
        req.on('error', reject);
      });
    } finally {
      await server.stop();
    }
  });

  it('excludes role=display PCs from GET /api/status hall counts and map array', async () => {
    const store = new TvStore(tmp);
    store.save({ ...defaultTvConfig(), lang: 'ua' });
    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [
        { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular' },
        { id: 91, ip: '10.0.0.91', mac: 'aa:bb:cc:dd:ee:91', zone: 'Display', role: 'display', screenId: 'lobby' },
      ],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });

    await server.start();
    const base = `http://127.0.0.1:${server.status().port}`;
    try {
      const res = (await (await fetch(`${base}/api/status`)).json()) as {
        total: number;
        offline: number;
        pcs: Array<{ id: number }>;
      };
      expect(res.total).toBe(1);
      expect(res.offline).toBe(1);
      expect(res.pcs.map((p) => p.id)).toEqual([1]);
    } finally {
      await server.stop();
    }
  });
});

describe('TV editor, program changes and images', () => {
  const twoScreens = (store: TvStore) =>
    store.save({
      ...store.getHydratedConfig(),
      scenes: [
        { id: 'map', name: 'Map', type: 'map_promo' },
        { id: 'prices', name: 'Prices', type: 'prices' },
        { id: 'promo', name: 'Promo', type: 'promo_full', screens: ['tv-2'] },
      ],
      screens: [
        { id: 'tv-1', name: 'One', sceneId: 'map' },
        { id: 'tv-2', name: 'Two', sceneId: 'map' },
      ],
    });

  it('saving an editor draft does not undo what the program changed meanwhile', () => {
    const store = new TvStore(tmp);
    const draft = structuredClone(twoScreens(store));
    const until = new Date(Date.now() + 600_000).toISOString();
    store.update((c) => {
      c.announcement = { text: 'Fire drill', until, severity: 'urgent' };
    });
    store.update((c) => {
      c.screens[1].sceneId = 'prices';
    });
    draft.lang = 'en';
    draft.screens[0].name = 'Reception';
    const saved = store.saveDraft(draft);
    expect(saved.announcement?.text).toBe('Fire drill');
    expect(saved.screens.map((s) => [s.name, s.sceneId])).toEqual([['Reception', 'map'], ['Two', 'prices']]);
    expect(saved.lang).toBe('en');
    // the next save of the fresh copy is a plain save again: clearing works
    expect(store.saveDraft({ ...saved, announcement: null }).announcement).toBeUndefined();
  });

  it('every save gets a new version number, also within one millisecond', () => {
    const store = new TvStore(tmp);
    const seen = new Set(Array.from({ length: 20 }, () => store.save(store.getRefConfig()).updatedAt));
    expect(seen.size).toBe(20);
  });

  it('a picked video survives program saves until the editor saves it; a cancelled one is pruned after a restart', () => {
    const file = path.join(tmp, 'v.mp4');
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32, 1)]));
    const store = new TvStore(tmp);
    const { ref } = store.importLocalVideoFile(file);
    const draft = structuredClone(store.getHydratedConfig());
    draft.slides.push({ id: 'v', enabled: true, imageDataUrl: ref, mode: 'image_only' });
    store.update((c) => void (c.lang = 'en'));
    expect(store.saveDraft(draft).slides[0].imageDataUrl).toBe(ref);
    store.save({ ...store.getRefConfig(), slides: [] });
    expect(fs.readdirSync(store.assetsDir)).toEqual([]);

    store.importLocalVideoFile(file);
    const restarted = new TvStore(tmp);
    restarted.update(() => undefined);
    expect(fs.readdirSync(restarted.assetsDir)).toEqual([]);
  });

  it('an image file that cannot be read for a moment never costs the banner its picture', () => {
    const store = new TvStore(tmp);
    store.save({ ...store.getHydratedConfig(), slides: [{ id: 's', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only' }] });
    const [name] = fs.readdirSync(store.assetsDir);
    const away = path.join(tmp, name);
    fs.renameSync(path.join(store.assetsDir, name), away);
    store.update((c) => void (c.lang = 'ua')); // program save
    const seen = store.getHydratedConfig();
    expect(seen.slides[0].imageDataUrl).toBe('');
    store.saveDraft({ ...seen, lang: 'en' }); // editor save of the copy without the picture
    fs.renameSync(away, path.join(store.assetsDir, name));
    expect(store.getHydratedConfig().slides[0].imageDataUrl).toBe(PNG_DATA_URL);
  });

  it('keeps all targeting fields through save, reload and the served config', () => {
    const store = new TvStore(tmp);
    const cfg = twoScreens(store);
    cfg.slides = [{ id: 's', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only', screens: ['tv-2'] }];
    cfg.qrCards = [{ id: 'q', enabled: true, label: 'x', qrSource: 'generate', qrText: 'https://a.pl', bgType: 'color', bgColor: '#112233', screens: ['tv-1'] }];
    cfg.ticker = { enabled: true, speed: 70, text: { pl: 'a' }, screens: ['tv-1'], items: [{ id: 'l', enabled: true, text: { pl: 'b' }, screens: ['tv-2'] }] };
    cfg.schedule = [{ days: [1], from: '10:00', to: '11:00', sceneId: 'prices', screens: ['tv-1', 'tv-2'] }];
    cfg.screens[0].override = { sceneId: 'prices', until: null };
    cfg.screens[1].hud = { showClock: true, showFreeCount: false, showBusyCount: false };
    const saved = store.save(cfg);
    const again = new TvStore(tmp);
    for (const c of [saved, again.getHydratedConfig(), again.getLocalServedConfig(), again.getRefConfig()]) {
      expect(c.slides[0].screens).toEqual(['tv-2']);
      expect(c.qrCards[0].screens).toEqual(['tv-1']);
      expect(c.ticker).toEqual(cfg.ticker);
      expect(c.schedule).toEqual(cfg.schedule);
      expect(c.scenes[2].screens).toEqual(['tv-2']);
      expect(c.screens).toEqual(cfg.screens);
    }
  });
});

describe('TvServer per-screen content', () => {
  const start = async () => {
    const store = new TvStore(tmp);
    store.save({
      ...store.getHydratedConfig(),
      slides: [
        { id: 'all', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only' },
        { id: 'two', enabled: true, imageDataUrl: PNG_DATA_URL, mode: 'image_only', screens: ['tv-2'] },
      ],
      screens: [
        { id: 'tv-1', name: 'One', sceneId: 'map_promo' },
        { id: 'tv-2', name: 'Two', sceneId: 'map_promo' },
      ],
    });
    const server = new TvServer({
      getConfig: () => store.getHydratedConfig(),
      getServedConfig: () => store.getLocalServedConfig(),
      resolveAsset: (name) => store.resolveAsset(name),
      getPcs: () => [],
      getRuntime: () => undefined,
      getMapLayout: () => defaultMapLayout(),
      getLocalIps: () => ['127.0.0.1'],
      portOverride: 0,
    });
    await server.start();
    return { store, server, base: `http://127.0.0.1:${server.status().port}` };
  };
  const connect = (base: string, query: string) =>
    new Promise<{ req: http.ClientRequest; res: http.IncomingMessage }>((resolve, reject) => {
      const req = http.get(`${base}/api/events?${query}`, (res) => resolve({ req, res }));
      req.on('error', reject);
    });
  const hello = (base: string, body: object) =>
    fetch(`${base}/api/tv-hello`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('each TV gets its own banners over SSE and /api/tv-config?screen=; announcements go only to their TVs', async () => {
    const { store, server, base } = await start();
    const one = await connect(base, 'screen=tv-1');
    const two = await connect(base, 'screen=tv-2');
    one.req.on('error', () => undefined);
    two.req.on('error', () => undefined);
    try {
      const slides = (e: { data: unknown }) => (e.data as TvDisplayConfig).slides.map((s) => s.id);
      expect(slides(await readSseEvent(one.res, (e) => e === 'config'))).toEqual(['all']);
      expect(slides(await readSseEvent(two.res, (e) => e === 'config'))).toEqual(['all', 'two']);
      const get = async (q: string) => (await (await fetch(`${base}/api/tv-config${q}`)).json()) as TvDisplayConfig;
      expect((await get('?screen=tv-1')).slides.map((s) => s.id)).toEqual(['all']);
      expect((await get('?screen=tv-1')).screens.map((s) => s.id)).toEqual(['tv-1']);
      expect((await get('')).slides).toHaveLength(2);

      store.update((c) => void (c.slides[0].screens = ['tv-1']));
      const pushed = [readSseEvent(one.res, (e) => e === 'config'), readSseEvent(two.res, (e) => e === 'config')];
      await server.reconfigure();
      expect((await Promise.all(pushed)).map(slides)).toEqual([['all'], ['two']]);

      const ann = { text: 'Only two', until: new Date(Date.now() + 60_000).toISOString(), screens: ['tv-2'] };
      const announced = [readSseEvent(one.res, (e) => e === 'announce'), readSseEvent(two.res, (e) => e === 'announce')];
      server.notifyAnnouncement(ann);
      const [a, b] = await Promise.all(announced);
      expect(a.data).toBeNull();
      expect(b.data).toMatchObject({ text: 'Only two' });
    } finally {
      one.req.destroy();
      two.req.destroy();
      await server.stop();
    }
  });

  it('reports what a TV shows; the launcher preview frame is not a TV', async () => {
    const { server, base } = await start();
    const tv = await connect(base, 'screen=tv-1');
    const frame = await connect(base, 'screen=tv-2&p=1');
    tv.req.on('error', () => undefined);
    frame.req.on('error', () => undefined);
    try {
      const { clientId } = (await readSseEvent(tv.res, (e) => e === 'welcome')).data as { clientId: string };
      await readSseEvent(frame.res, (e) => e === 'welcome');
      const logs = server.logs().length;
      await hello(base, { clientId, screen: 'tv-1', width: 1920, height: 1080, scene: 'map_promo', sceneType: 'map_promo', emptyScene: 'live' });
      await hello(base, { clientId, screen: 'tv-1', width: 1920, height: 1080, scene: 'map_promo', sceneType: 'map_promo', emptyScene: 'live' });
      expect(server.logs().length).toBe(logs + 1); // the repeated "alive" report is not news
      expect(server.screens()).toHaveLength(1);
      expect(server.screens()[0]).toMatchObject({ id: 'tv-1', online: true, shown: { sceneId: 'map_promo', type: 'map_promo', emptySceneId: 'live' } });
      expect(server.status().clients).toBe(1);
      expect(server.sendScreenCommand('tv-2', 'reload').ok).toBe(false);
      await hello(base, { clientId, screen: 'tv-1', scene: '<script>', sceneType: 'map_promo' });
      expect(server.screens()[0].shown).toBeUndefined();
    } finally {
      tv.req.destroy();
      frame.req.destroy();
      await server.stop();
    }
  });

  it('a TV that stops reporting goes offline; an older kiosk that never reports stays', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { server, base } = await start();
    const quiet = await connect(base, 'screen=tv-1');
    const old = await connect(base, 'screen=tv-2');
    quiet.res.on('error', () => undefined);
    quiet.req.on('error', () => undefined);
    old.req.on('error', () => undefined);
    try {
      const { clientId } = (await readSseEvent(quiet.res, (e) => e === 'welcome')).data as { clientId: string };
      await readSseEvent(old.res, (e) => e === 'welcome');
      await hello(base, { clientId, screen: 'tv-1', scene: 'map_promo', sceneType: 'map_promo' });
      vi.advanceTimersByTime(CLIENT_SILENCE_MS - 25_000);
      expect(server.screens().filter((s) => s.online)).toHaveLength(2);
      vi.advanceTimersByTime(75_000);
      expect(server.screens().filter((s) => s.online).map((s) => s.id)).toEqual(['tv-2']);
    } finally {
      quiet.req.destroy();
      old.req.destroy();
      await server.stop();
    }
  });
});
