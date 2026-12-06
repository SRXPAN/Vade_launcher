import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultSettings,
  defaultTvConfig,
  RULES_MAX_ACTIONS_PER_MIN,
  type AgentStatus,
  type PcRecord,
  type PcRuntime,
  type RuleActionId,
  type TvDisplayConfig,
} from '@vade/protocol';
import { ActionRegistry, type ActionContext } from '../src/main/actionRegistry';
import { ClubEventBus, type RuleAlertEvent } from '../src/main/eventBus';
import { RulesEngine } from '../src/main/rulesEngine';
import { RulesStore } from '../src/main/rulesStore';

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-rules-test-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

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

const rt = (pcId: number, link: PcRuntime['link'] = 'online', over: Partial<AgentStatus> = {}): PcRuntime => ({
  pcId,
  link,
  info: null,
  status: link === 'online' ? status(over) : null,
  sleeping: false,
  lastSeen: null,
  lastError: link === 'auth-failed' ? 'Agent error' : null,
  wolSentAt: null,
});

function createHarness(initialNow = Date.parse('2026-12-05T10:00:00.000Z')) {
  let nowMs = initialNow;
  let pcs: PcRecord[] = [
    { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular' },
    { id: 2, ip: '10.0.0.2', mac: 'aa:bb:cc:dd:ee:02', zone: 'Regular' },
    { id: 3, ip: '10.0.0.3', mac: 'aa:bb:cc:dd:ee:03', zone: 'Stream' },
    { id: 91, ip: '10.0.0.91', mac: 'aa:bb:cc:dd:ee:91', zone: 'Display', role: 'display', screenId: 'lobby' },
  ];
  const rts = new Map<number, PcRuntime>([
    [1, rt(1, 'offline')],
    [2, rt(2, 'online', { occupancy: 'free' })],
    [3, rt(3, 'online', { occupancy: 'occupied' })],
    [91, rt(91, 'online')],
  ]);

  let tvConfig: TvDisplayConfig = {
    ...defaultTvConfig(),
    localServerEnabled: false,
    scenes: [
      { id: 'map_promo', name: 'Day', type: 'map_promo' },
      { id: 'night', name: 'Night', type: 'night' },
    ],
    screens: [{ id: 'lobby', name: 'Lobby TV', sceneId: 'map_promo' }],
  };

  const calls: Array<{ op: string; args?: unknown }> = [];
  const bus = new ClubEventBus();
  const alerts: RuleAlertEvent[] = [];
  bus.on('alert', (a) => alerts.push(a));

  let tvRunning = false;
  let restartOk = true;
  const ctx: ActionContext = {
    getPcs: () => pcs,
    getRuntime: (id) => rts.get(id),
    getSettings: () => defaultSettings('club-key-0123456789abcdef'),
    wake: async (id, reason) => {
      calls.push({ op: 'wake', args: { id, reason } });
    },
    runAction: async (action, ids) => {
      calls.push({ op: `runAction:${action}`, args: ids });
      return ids.map((pcId) => ({ pcId, ok: true, message: 'ok' }));
    },
    startQueue: (req) => {
      calls.push({ op: 'startQueue', args: req });
      return { ok: true };
    },
    setServiceNote: (pcId, note) => {
      calls.push({ op: 'setServiceNote', args: { pcId, note } });
      pcs = pcs.map((p) =>
        p.id === pcId
          ? { ...p, serviceNote: note ? { ...note, updatedAt: nowMs } : undefined }
          : p,
      );
    },
    diagScreenshot: async (pcId) => {
      calls.push({ op: 'diagScreenshot', args: pcId });
      return { jpegBase64: 'ZmFrZQ==', width: 1280, height: 720, takenAt: new Date(nowMs).toISOString() };
    },
    diagRestartLauncher: async (pcId, app) => {
      calls.push({ op: 'diagRestartLauncher', args: { pcId, app } });
      return { ok: restartOk, message: restartOk ? 'restarted' : 'process stuck' };
    },
    displayPower: async (pcId, state) => {
      calls.push({ op: 'displayPower', args: { pcId, state } });
      return { ok: true, method: 'cec', message: `tv ${state}` };
    },
    displayReload: async (pcId) => {
      calls.push({ op: 'displayReload', args: pcId });
      return { ok: true, method: 'dry-run', message: 'reloaded' };
    },
    getTvConfig: () => tvConfig,
    saveTvConfig: (cfg) => {
      calls.push({ op: 'saveTvConfig', args: cfg });
      tvConfig = cfg;
      return tvConfig;
    },
    ensureTvServer: async () => {
      tvRunning = true;
      calls.push({ op: 'ensureTvServer' });
      return { enabled: true, running: tvRunning, port: 7425, urls: ['http://127.0.0.1:7425'], clients: 1, error: null, errorParams: null, retryAttempt: 0, nextRetryAt: null, retryDelaySec: null };
    },
    sendTvScreenCommand: (screenId, command) => {
      calls.push({ op: 'sendTvScreenCommand', args: { screenId, command } });
      return { ok: true, screenId, command, delivered: 1 };
    },
    publishTvConfig: async () => {
      calls.push({ op: 'publishTvConfig' });
      return { ok: true, status: 200, ms: 10 };
    },
    emitAlert: (a) => bus.emitAlert(a),
    incidentVerifyWaitMs: 0,
  };

  const store = new RulesStore(tmp);
  const registry = new ActionRegistry(ctx);
  const engine = new RulesEngine({
    store,
    registry,
    getPcs: () => pcs,
    getRuntime: (id) => rts.get(id),
    getClubHours: () => ({ mon: '10:00–23:00', sat: '10:00–23:00', exceptions: [] }),
    now: () => nowMs,
  });

  return {
    store,
    engine,
    bus,
    calls,
    alerts,
    rts,
    setPcs: (next: PcRecord[]) => {
      pcs = next;
    },
    setTvConfig: (next: TvDisplayConfig) => {
      tvConfig = next;
    },
    getTvConfig: () => tvConfig,
    setRestartOk: (ok: boolean) => {
      restartOk = ok;
    },
    advanceMs: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe('Task 25: RulesEngine, store, cooldown, dry-run, rate-limit, kill switch & built-in rules', () => {
  it('persists rules.json and recovers cleanly from .bak if rules.json is corrupted', () => {
    const dir = path.join(tmp, 'persist');
    const s1 = new RulesStore(dir);
    expect(s1.getConfig().rules).toHaveLength(5);

    const modified = s1.getConfig();
    modified.dryRun = true;
    modified.rules[0].enabled = true;
    s1.saveConfig(modified);

    // First write backup, then corrupt primary file -> RulesStore must recover from .bak
    s1.saveConfig({ ...modified, stopped: false });
    fs.writeFileSync(s1.rulesFile, '{broken-json', 'utf8');

    const s2 = new RulesStore(dir);
    expect(s2.getConfig().dryRun).toBe(true);
    expect(s2.getConfig().rules[0].enabled).toBe(true);
  });

  it('enforces cooldown, dry-run mode, global rate limit (20/min), and global kill switch', async () => {
    const h = createHarness();

    const makeAlertRule = (id: string, actionCount = 1, cooldownMin = 10) => ({
      id,
      name: id,
      enabled: true,
      when: { kind: 'event' as const, event: 'occupancy.changed' as const },
      if: [],
      then: Array.from({ length: actionCount }, (_, i) => ({
        action: 'notify.alert' as RuleActionId,
        args: { level: 'info', title: id, message: `msg-${i}` },
      })),
      cooldownMin,
    });

    // 1. Dry-run logs planned steps and executes 0 real actions
    h.engine.saveConfig({
      version: 1,
      dryRun: true,
      stopped: false,
      maxActionsPerMin: RULES_MAX_ACTIONS_PER_MIN,
      rules: [makeAlertRule('r-dry', 2, 5)],
    });
    const dryRes = await h.engine.handleEvent({ type: 'occupancy.changed', ts: new Date().toISOString() });
    expect(dryRes[0].outcome).toBe('dry_run');
    expect(dryRes[0].actionsExecuted).toBe(0);
    expect(dryRes[0].steps).toHaveLength(2);
    expect(h.alerts).toHaveLength(0);

    // 2. Cooldown blocks immediate re-trigger, allows again after cooldownMin
    h.engine.saveConfig({
      version: 1,
      dryRun: false,
      stopped: false,
      maxActionsPerMin: RULES_MAX_ACTIONS_PER_MIN,
      rules: [makeAlertRule('r-cd', 1, 10)],
    });
    const ev = { type: 'occupancy.changed' as const, ts: new Date().toISOString() };
    const first = await h.engine.handleEvent(ev);
    expect(first[0].outcome).toBe('executed');
    expect(h.alerts).toHaveLength(1);

    h.advanceMs(5 * 60_000); // 5 min < 10 min cooldown
    const blockedCd = await h.engine.handleEvent(ev);
    expect(blockedCd[0].outcome).toBe('skipped_cooldown');
    expect(h.alerts).toHaveLength(1);

    h.advanceMs(6 * 60_000); // total 11 min > 10 min cooldown
    const afterCd = await h.engine.handleEvent(ev);
    expect(afterCd[0].outcome).toBe('executed');
    expect(h.alerts).toHaveLength(2);

    // 3. Global rate limit: 20 actions/min max across the whole engine
    h.engine.saveConfig({
      version: 1,
      dryRun: false,
      stopped: false,
      maxActionsPerMin: RULES_MAX_ACTIONS_PER_MIN,
      rules: [
        makeAlertRule('r-batch-1', 12, 0),
        makeAlertRule('r-batch-2', 12, 0),
      ],
    });
    // Advance past 60s window first so the previous test action is outside window
    h.advanceMs(65_000);
    const alertsBeforeRate = h.alerts.length;
    const rateRes = await h.engine.handleEvent(ev);
    // Total executed across both rules: 19 or <=20 depending on earlier 1 call? Earlier window expired (>65s), so 12 + 8 = 20!
    expect(rateRes[0].outcome).toBe('executed');
    expect(rateRes[0].actionsExecuted).toBe(12);
    expect(rateRes[1].outcome).toBe('skipped_rate_limit');
    expect(rateRes[1].actionsExecuted).toBe(8);
    expect(h.alerts.length - alertsBeforeRate).toBe(20);
    expect(h.engine.status().actionsLastMinute).toBe(20);

    // Any further rule inside the same minute is immediately blocked
    const extra = await h.engine.runRuleNow('r-batch-1');
    expect(extra.outcome).toBe('skipped_rate_limit');

    // After 61 seconds the rolling window resets
    h.advanceMs(61_000);
    const afterWindow = await h.engine.runRuleNow('r-batch-1');
    expect(afterWindow.outcome).toBe('executed');

    // 4. Global kill switch blocks BOTH automatic events and manual runs
    h.advanceMs(65_000);
    h.engine.setStopped(true);
    const stoppedEvent = await h.engine.handleEvent(ev);
    expect(stoppedEvent[0].outcome).toBe('skipped_stopped');
    const stoppedManual = await h.engine.runRuleNow('r-batch-1');
    expect(stoppedManual.outcome).toBe('skipped_stopped');

    h.engine.setStopped(false);
    const resumed = await h.engine.runRuleNow('r-batch-1');
    expect(resumed.outcome).toBe('executed');
  });

  it('executes all 5 built-in rules cleanly end-to-end', async () => {
    // 2026-12-05T08:50:00Z == 09:50 Warsaw (10 min before 10:00 Sat opening)
    const h = createHarness(Date.parse('2026-12-05T08:50:00.000Z'));
    const cfg = h.store.getConfig();
    cfg.rules = cfg.rules.map((r) => ({ ...r, enabled: true }));
    h.engine.saveConfig(cfg);

    // 1. Built-in #1: Open hall 10 min before opening
    const schedOpen = await h.engine.tickSchedule();
    expect(schedOpen.map((r) => r.ruleId)).toContain('builtin-open-hall');
    expect(h.calls.some((c) => c.op === 'runAction:wake' && Array.isArray(c.args) && c.args.includes(1))).toBe(true);
    expect(h.calls.some((c) => c.op === 'ensureTvServer')).toBe(true);
    expect(h.calls.some((c) => c.op === 'displayPower' && (c.args as { state: string }).state === 'on')).toBe(true);
    expect(h.alerts.some((a) => a.ruleId === 'builtin-open-hall' && a.message.includes('2/3'))).toBe(true);

    // 2. Built-in #2: Close hall (23:00 Sat = 22:00Z; cleans free PC #2 only, skips occupied #3, starts queue, sets night scene & TV off)
    h.calls.length = 0;
    const closeUtc = new Date('2026-12-05T22:00:00.000Z');
    const schedClose = await h.engine.tickSchedule(closeUtc);
    expect(schedClose.map((r) => r.ruleId)).toContain('builtin-close-hall');
    expect(h.calls).toContainEqual({ op: 'runAction:clean-logins', args: [2] });
    expect(h.calls.some((c) => c.op === 'startQueue')).toBe(true);
    expect(h.getTvConfig().screens[0].sceneId).toBe('night');
    expect(h.calls).toContainEqual({ op: 'displayPower', args: { pcId: 91, state: 'off' } });

    // 3. Built-in #3: Prune expired TV banners and publish (06:00 Warsaw = 05:00Z)
    h.calls.length = 0;
    h.setTvConfig({
      ...h.getTvConfig(),
      slides: [
        { id: 'old', enabled: true, imageDataUrl: '/tv-assets/1111111111111111.webp', mode: 'image_only', endAt: '2026-12-01T00:00:00.000Z' },
        { id: 'fresh', enabled: true, imageDataUrl: '/tv-assets/2222222222222222.webp', mode: 'image_only', endAt: '2099-01-01T00:00:00.000Z' },
      ],
    });
    const schedPrune = await h.engine.tickSchedule(new Date('2026-12-06T05:00:00.000Z'));
    expect(schedPrune.map((r) => r.ruleId)).toContain('builtin-prune-banners');
    expect(h.getTvConfig().slides.map((s) => s.id)).toEqual(['fresh']);
    expect(h.calls.some((c) => c.op === 'publishTvConfig')).toBe(true);

    // 4. Built-in #4: Incident triage on pc.error_in_session (fails recovery -> screenshot, restartLauncher, service note + alert)
    h.calls.length = 0;
    h.setRestartOk(false);
    const pcs = [
      { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular' },
      { id: 2, ip: '10.0.0.2', mac: 'aa:bb:cc:dd:ee:02', zone: 'Regular' },
      { id: 3, ip: '10.0.0.3', mac: 'aa:bb:cc:dd:ee:03', zone: 'Stream' },
      { id: 91, ip: '10.0.0.91', mac: 'aa:bb:cc:dd:ee:91', zone: 'Display', role: 'display' as const, screenId: 'lobby' },
    ];
    // Initial snapshot while PC #3 is online & occupied
    h.bus.observeRuntimes(pcs, (id) => h.rts.get(id), defaultSettings('k').alerts, 1000);
    // PC #3 errors out mid-session (auth-failed -> deriveDisplayStatus === 'error')
    h.rts.set(3, rt(3, 'auth-failed'));
    const busEvents = h.bus.observeRuntimes(pcs, (id) => h.rts.get(id), defaultSettings('k').alerts, 2000);
    const errEv = busEvents.find((e) => e.type === 'pc.error_in_session');
    expect(errEv?.pcId).toBe(3);

    const incRes = await h.engine.handleEvent(errEv!);
    expect(incRes.map((r) => r.ruleId)).toContain('builtin-incident-triage');
    expect(h.calls.some((c) => c.op === 'diagScreenshot' && c.args === 3)).toBe(true);
    expect(h.calls.some((c) => c.op === 'diagRestartLauncher')).toBe(true);
    expect(h.calls.some((c) => c.op === 'setServiceNote' && (c.args as { pcId: number; note: { outOfService: boolean } }).pcId === 3 && (c.args as { note: { outOfService: boolean } }).note.outOfService)).toBe(true);
    expect(h.alerts.some((a) => a.ruleId === 'builtin-incident-triage' && a.level === 'crit')).toBe(true);

    // 5. Built-in #5: TV screen offline > 5 min -> screen.reload + alert
    h.calls.length = 0;
    const offlineScreen = { id: 'lobby', name: 'Lobby TV', sceneId: 'map_promo', online: false, tabCount: 0, width: 1920, height: 1080, userAgent: '', kioskVersion: '', lastSeen: null, source: 'config' as const };
    expect(h.bus.observeTvScreens([offlineScreen], 10_000)).toHaveLength(0);
    const tvEvs = h.bus.observeTvScreens([offlineScreen], 10_000 + 6 * 60_000);
    expect(tvEvs[0]).toMatchObject({ type: 'tv.screen_offline', screenId: 'lobby', offlineMin: 6 });

    const tvRes = await h.engine.handleEvent(tvEvs[0]);
    expect(tvRes.map((r) => r.ruleId)).toContain('builtin-tv-offline');
    expect(h.calls).toContainEqual({ op: 'sendTvScreenCommand', args: { screenId: 'lobby', command: 'reload' } });
    expect(h.calls).toContainEqual({ op: 'displayReload', args: 91 });
    expect(h.alerts.some((a) => a.ruleId === 'builtin-tv-offline' && a.message.includes('lobby'))).toBe(true);
  });
});
