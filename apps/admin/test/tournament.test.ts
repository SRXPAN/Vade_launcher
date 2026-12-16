import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defaultMapLayout,
  defaultTvConfig,
  ERR_RESERVED,
  generateSingleEliminationBracket,
  resolveScreenState,
  type DiagNotifyArgs,
  type PcRuntime,
  type Tournament,
} from '@vade/protocol';
import { executeTvAnnouncement } from '../src/main/announce';
import { buildBackupEntries, validateAndImportBackupZip } from '../src/main/backup';
import { AgentHub } from '../src/main/hub';
import { AdminStore } from '../src/main/store';
import { TournamentManager } from '../src/main/tournamentManager';
import { TournamentStore } from '../src/main/tournamentStore';
import { TvStore } from '../src/main/tvStore';
import { writeZipFile } from '../src/main/zip';

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-trn-test-'));
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('Tasks 16 & 17: Announce, Reserved Maintenance Guard & Tournaments', () => {
  it('executeTvAnnouncement requires occupied confirmation before sending diag.notify', async () => {
    const tvStore = new TvStore(tmp);
    const adminStore = new AdminStore(tmp);
    const saveRes = adminStore.savePc({ id: 91, ip: '10.0.0.91', mac: 'aa:bb:cc:dd:ee:91', zone: 'Regular' }, null);
    expect(saveRes.ok).toBe(true);
    const saveRes2 = adminStore.savePc({ id: 92, ip: '10.0.0.92', mac: 'aa:bb:cc:dd:ee:92', zone: 'Regular' }, null);
    expect(saveRes2.ok).toBe(true);

    const notified: Array<{ pcId: number; args: DiagNotifyArgs }> = [];
    const ssePushes: unknown[] = [];
    const audits: Array<{ action: string; targets: Array<string | number>; details?: string }> = [];

    const makeRuntime = (pcId: number, occupancy: 'free' | 'occupied'): PcRuntime => ({
      pcId,
      link: 'online',
      info: null,
      status: {
        state: 'idle',
        job: null,
        lastJob: null,
        nextRunAt: null,
        pendingPower: null,
        configRev: null,
        steamcmdInstalled: true,
        dryRun: false,
        occupancy,
      },
      sleeping: false,
      lastSeen: null,
      lastError: null,
      wolSentAt: null,
    });

    const deps = {
      getConfig: () => tvStore.getHydratedConfig(),
      saveConfig: (c: ReturnType<TvStore['getHydratedConfig']>) => tvStore.save(c),
      getPcs: () => adminStore.pcs.filter((p) => p.id === 91 || p.id === 92),
      getRuntime: (id: number) => makeRuntime(id, id === 91 ? 'occupied' : 'free'),
      notifyPc: async (pcId: number, args: DiagNotifyArgs) => {
        notified.push({ pcId, args });
      },
      pushSseAnnouncement: (a: unknown) => ssePushes.push(a),
      scheduleSitePublish: () => undefined,
      onAudit: (action: string, targets: Array<string | number>, details?: string) => audits.push({ action, targets, details }),
    };

    // Unconfirmed occupied PC -> refused with needsConfirmOccupied
    const first = await executeTvAnnouncement({ text: 'Closing in 10 min', durationMin: 10, notifyPcs: true }, deps);
    expect(first.ok).toBe(false);
    expect(first.needsConfirmOccupied).toBe(true);
    expect(first.occupiedPcIds).toEqual([91]);
    expect(notified).toHaveLength(0);
    expect(ssePushes).toHaveLength(0);

    // Confirmed -> saves announcement, pushes SSE, notifies both PCs, and records tv.announce audit
    const confirmed = await executeTvAnnouncement(
      { text: 'Closing in 10 min', durationMin: 10, screens: ['lobby-1'], notifyPcs: true, confirmOccupied: true },
      deps,
    );
    expect(confirmed.ok).toBe(true);
    expect(confirmed.notifiedCount).toBe(2);
    expect(notified.map((n) => n.pcId)).toEqual([91, 92]);
    expect(ssePushes).toHaveLength(1);
    expect(tvStore.getHydratedConfig().announcement?.screens).toEqual(['lobby-1']);
    expect(audits).toEqual([{ action: 'tv.announce', targets: ['lobby-1'], details: '10 min + 2 PC' }]);
  });

  it('AgentHub refuses non-forced maintenance on reserved PCs (ERR_RESERVED)', async () => {
    const store = new AdminStore(tmp);
    const now = Date.now();
    const saveRes = store.savePc(
      {
        id: 1,
        ip: '10.70.4.112',
        mac: '30:56:0f:3e:93:88',
        zone: 'Regular',
        reservation: {
          from: new Date(now - 5 * 60_000).toISOString(),
          to: new Date(now + 55 * 60_000).toISOString(),
        },
      },
      1,
    );
    expect(saveRes.ok).toBe(true);

    const hub = new AgentHub(store, () => ({
      id: 't1',
      name: 'Cup',
      game: 'CS2',
      startAt: new Date(now).toISOString(),
      pcIds: [2],
      participants: ['A', 'B'],
      format: 'single_elimination',
      matches: [],
      status: 'active',
      screenIds: ['default'],
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    }));

    expect(hub.isPcReserved(1)).toBe(true);
    expect(hub.isPcReserved(2)).toBe(true);
    await expect(hub.startJob(1, 'test', false)).rejects.toMatchObject({ code: ERR_RESERVED });
    const actionRes = await hub.runAction('run', [2], { force: false });
    expect(actionRes[0]).toMatchObject({ pcId: 2, ok: false, code: ERR_RESERVED });
  });

  it('TournamentStore persists atomically with .bak & backup.ts round-trips tournaments.json', async () => {
    const adminStore = new AdminStore(tmp);
    const tStore = new TournamentStore(tmp);
    const t: Tournament = {
      id: 'cup-1',
      name: 'VADE Open',
      game: 'CS2',
      startAt: '2026-12-05T19:00:00.000Z',
      pcIds: [1, 2, 3, 4],
      participants: ['A', 'B', 'C', 'D'],
      format: 'single_elimination',
      matches: generateSingleEliminationBracket(['A', 'B', 'C', 'D'], [1, 2, 3, 4]),
      status: 'draft',
      screenIds: ['hall-1'],
      createdAt: '2026-12-05T18:00:00.000Z',
      updatedAt: '2026-12-05T18:00:00.000Z',
    };
    tStore.save(t);
    tStore.save({ ...t, name: 'VADE Open v2' });
    expect(fs.existsSync(tStore.file)).toBe(true);
    expect(fs.existsSync(`${tStore.file}.bak`)).toBe(true);

    const entries = buildBackupEntries(
      {
        dir: tmp,
        settings: adminStore.settings,
        pcs: adminStore.pcs,
        mapLayout: defaultMapLayout(),
        settingsFile: adminStore.settingsFile,
        pcsFile: adminStore.pcsFile,
        mapFile: adminStore.mapFile,
      },
      '0.6.0',
    );
    expect(entries.some((e) => e.name === 'tournaments.json')).toBe(true);

    const zipPath = path.join(tmp, 'backup.zip');
    await writeZipFile(zipPath, entries);
    tStore.remove('cup-1');
    expect(tStore.list()).toHaveLength(0);

    let reloaded = false;
    await validateAndImportBackupZip(zipPath, {
      dir: tmp,
      settings: adminStore.settings,
      pcs: adminStore.pcs,
      mapLayout: adminStore.mapLayout,
      settingsFile: adminStore.settingsFile,
      pcsFile: adminStore.pcsFile,
      mapFile: adminStore.mapFile,
      tournamentsReloadFromDisk: () => {
        tStore.reloadFromDisk();
        reloaded = true;
      },
    });
    expect(reloaded).toBe(true);
    expect(tStore.list()[0].name).toBe('VADE Open v2');
  });

  it('TournamentManager start() switches screens, schedules T-10min notify, and finish() restores screens', async () => {
    vi.useFakeTimers();
    const nowMs = Date.parse('2026-12-05T18:45:00.000Z');
    vi.setSystemTime(nowMs);

    const tvStore = new TvStore(tmp);
    tvStore.save({
      ...defaultTvConfig(),
      scenes: [{ id: 'map_promo', name: 'Main', type: 'map_promo' }],
      screens: [{ id: 'hall-1', name: 'Hall', sceneId: 'map_promo' }],
    });
    const tStore = new TournamentStore(tmp);
    tStore.save({
      id: 'cup-t10',
      name: 'Valorant Cup',
      game: 'Valorant',
      startAt: new Date(nowMs + 12 * 60_000).toISOString(), // starts in 12 min -> T-10m notify in 2 min
      pcIds: [1, 2],
      participants: ['T1', 'T2', 'T3', 'T4'],
      format: 'single_elimination',
      matches: generateSingleEliminationBracket(['T1', 'T2', 'T3', 'T4'], [1, 2]),
      status: 'draft',
      screenIds: ['hall-1'],
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    });

    const notified: Array<{ pcId: number; args: DiagNotifyArgs }> = [];
    const audits: string[] = [];
    const manager = new TournamentManager({
      store: tStore,
      getTvConfig: () => tvStore.getHydratedConfig(),
      saveTvConfig: (cfg) => tvStore.save(cfg),
      getPcs: () => [
        { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular' },
        { id: 2, ip: '10.0.0.2', mac: 'aa:bb:cc:dd:ee:02', zone: 'Regular' },
      ],
      getRuntime: (pcId) => ({
        pcId,
        link: pcId === 1 ? 'online' : 'offline',
        info: null,
        status: null,
        sleeping: false,
        lastSeen: null,
        lastError: null,
        wolSentAt: null,
      }),
      notifyPc: async (pcId, args) => {
        notified.push({ pcId, args });
      },
      onTvChanged: () => undefined,
      onStatusChanged: () => undefined,
      onAudit: (action) => audits.push(action),
    });

    const startRes = await manager.start('cup-t10');
    expect(startRes.ok).toBe(true);
    expect(tvStore.getHydratedConfig().screens[0].sceneId).toBe('tournament');
    expect(audits).toContain('tournament.start');

    // T-10min fires 2 minutes later -> notifies online PC 1 (skips offline PC 2)
    await vi.advanceTimersByTimeAsync(2 * 60_000 + 50);
    expect(notified).toHaveLength(1);
    expect(notified[0].pcId).toBe(1);
    expect(notified[0].args.message).toContain('Valorant Cup');

    const finishRes = await manager.finish('cup-t10');
    expect(finishRes.ok).toBe(true);
    expect(tStore.getActive()).toBeNull();
    expect(tvStore.getHydratedConfig().screens[0].sceneId).toBe('map_promo');
    expect(audits).toContain('tournament.finish');
    manager.dispose();
  });
});

describe('tournament on a TV with a schedule', () => {
  const setup = (startAt: string) => {
    const tvStore = new TvStore(tmp);
    tvStore.save({
      ...tvStore.getHydratedConfig(),
      scenes: [
        { id: 'map_promo', name: 'Map', type: 'map_promo' },
        { id: 'prices', name: 'Prices', type: 'prices' },
      ],
      screens: [
        { id: 'tv-1', name: 'Hall', sceneId: 'map_promo', schedule: [{ days: [], from: '00:00', to: '00:00', sceneId: 'prices' }] },
        { id: 'tv-2', name: 'Bar', sceneId: 'map_promo' },
      ],
    });
    const notified: string[] = [];
    const manager = new TournamentManager({
      store: new TournamentStore(tmp),
      getTvConfig: () => tvStore.getRefConfig(),
      saveTvConfig: (c) => tvStore.save(c),
      getPcs: () => [{ id: 1, ip: '127.0.0.1', mac: '', zone: 'Regular' }],
      getRuntime: () => ({ link: 'online' }) as PcRuntime,
      notifyPc: async (_id, args) => void notified.push(args.message),
      onTvChanged: () => undefined,
      onStatusChanged: () => undefined,
      onAudit: () => undefined,
    });
    const t = { id: 't1', name: 'Cup', game: 'CS2', startAt, pcIds: [1], participants: ['A', 'B'], format: 'single_elimination', matches: [], status: 'draft', screenIds: ['tv-1'], createdAt: startAt, updatedAt: startAt } as Tournament;
    const shown = (id: string) => resolveScreenState(tvStore.getRefConfig(), id).scene.type;
    return { tvStore, manager, notified, t, shown };
  };

  it('shows the bracket over the schedule and gives the TV back to it afterwards', async () => {
    const { tvStore, manager, t, shown } = setup(new Date(Date.now() + 3600_000).toISOString());
    await manager.save(t);
    expect(shown('tv-1')).toBe('prices');
    expect((await manager.start('t1')).ok).toBe(true);
    expect(shown('tv-1')).toBe('tournament');
    expect(shown('tv-2')).toBe('map_promo');
    await manager.finish('t1');
    expect(shown('tv-1')).toBe('prices');
    expect(tvStore.getRefConfig().screens[0]).toMatchObject({ sceneId: 'map_promo' });
    expect(tvStore.getRefConfig().screens[0]).not.toHaveProperty('override');
    manager.dispose();
  });

  it('keeps a main scene the admin chose during the tournament', async () => {
    const { tvStore, manager, t } = setup(new Date(Date.now() + 3600_000).toISOString());
    await manager.save(t);
    await manager.start('t1');
    tvStore.update((c) => void (c.screens[0].sceneId = 'prices'));
    await manager.finish('t1');
    expect(tvStore.getRefConfig().screens[0]).toMatchObject({ sceneId: 'prices' });
    manager.dispose();
  });

  it('never announces "starts in 10 minutes" for a tournament that has begun; a late start says the real minutes', async () => {
    const late = setup(new Date(Date.now() - 2 * 3600_000).toISOString());
    await late.manager.save(late.t);
    await late.manager.start('t1');
    await new Promise((r) => setTimeout(r, 20));
    expect(late.notified).toEqual([]);
    late.manager.dispose();
    fs.rmSync(path.join(tmp, 'tournaments.json'), { force: true });
    const soon = setup(new Date(Date.now() + 4 * 60_000).toISOString());
    await soon.manager.save({ ...soon.t, id: 't2' });
    await soon.manager.start('t2');
    await new Promise((r) => setTimeout(r, 20));
    expect(soon.notified).toEqual(['Cup (CS2) — початок за 4 хв']);
    soon.manager.dispose();
  });
});
