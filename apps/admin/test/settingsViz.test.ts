import { describe, expect, it } from 'vitest';
import { defaultSettings, type AgentStatus, type AppSettings, type HardwareHealth, type PcRecord, type PcRuntime } from '@vade/protocol';
import {
  affectedPcCount,
  broadcastReaches,
  effectiveAlerts,
  expectedBroadcast,
  maskKey,
  planRegenImpact,
  planSettingsImpacts,
  revertImpact,
  type ImpactContext,
} from '../src/renderer/viz/settingsPlan';

const GB = 1024 ** 3;
const KEY = 'club-key-0123456789abcdef';

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({
  id,
  ip: `10.70.4.${100 + id}`,
  mac: `30:56:0f:3e:93:${String(id).padStart(2, '0')}`,
  zone: 'Regular',
  ...over,
});

const status = (over: Partial<AgentStatus> = {}): AgentStatus => ({
  state: 'idle',
  job: null,
  lastJob: null,
  nextRunAt: null,
  pendingPower: null,
  configRev: null,
  steamcmdInstalled: true,
  dryRun: true,
  ...over,
});

const health = (over: Partial<HardwareHealth> = {}): HardwareHealth => ({
  ramTotalGb: 32,
  refreshRateHz: 240,
  ssd: [{ model: 'SSD', healthStatus: 'Healthy', wearPct: 10, tempC: 40 }],
  gpuTempC: 60,
  cpuTempC: 50,
  ...over,
});

const rt = (id: number, st: AgentStatus | null, online = true): PcRuntime => ({
  pcId: id,
  link: online ? 'online' : 'offline',
  info: null,
  status: st,
  sleeping: false,
  lastSeen: null,
  lastError: null,
  wolSentAt: null,
});

function setup(): { saved: AppSettings; ctx: ImpactContext } {
  const saved = defaultSettings(KEY);
  const pcs = [pc(1), pc(2), pc(3, { zone: 'VIP' }), pc(4, { role: 'display' })];
  const runtimes: Record<number, PcRuntime> = {
    1: rt(1, status({ disks: [{ drive: 'C:', freeBytes: 40 * GB, totalBytes: 500 * GB }], health: health({ refreshRateHz: 144 }) })),
    2: rt(2, status({ disks: [{ drive: 'C:', freeBytes: 200 * GB, totalBytes: 500 * GB }], health: health({ ramTotalGb: 16, gpuTempC: 84 }) }), false),
    3: rt(3, status({ disks: [{ drive: 'D:', freeBytes: 20 * GB, totalBytes: 1000 * GB }], health: health() })),
  };
  return { saved, ctx: { pcs, runtimes } };
}

const edit = (s: AppSettings, fn: (d: AppSettings) => void) => {
  const d = structuredClone(s);
  fn(d);
  return d;
};

describe('settings impact plan (visual v2)', () => {
  it('no changes, or changes without PC impact, give no impacts', () => {
    const { saved, ctx } = setup();
    expect(planSettingsImpacts(saved, structuredClone(saved), ctx)).toEqual([]);
    const lang = edit(saved, (d) => {
      d.ui.language = 'en';
      d.ui.historyRetentionDays = 30;
    });
    expect(planSettingsImpacts(saved, lang, ctx)).toEqual([]);
  });

  it('a new club key drops every agent, the online ones counted', () => {
    const { saved, ctx } = setup();
    const [imp] = planSettingsImpacts(saved, edit(saved, (d) => void (d.security.clubKey = 'another-club-key-0000000')), ctx);
    expect(imp.kind).toBe('clubKey');
    expect(imp.severity).toBe('err');
    expect(imp.affected.map((a) => a.id)).toEqual([1, 2, 3, 4]);
    expect(imp.affected.every((a) => a.level === 'lost')).toBe(true);
    expect(imp.facts.online).toBe(2);
    expect(imp.pairs[0].from).toEqual({ t: 'text', s: maskKey(KEY) });
    expect(maskKey(KEY)).not.toContain(KEY.slice(0, 8));
  });

  it('a too short club key is flagged as rejected on save', () => {
    const { saved, ctx } = setup();
    const [imp] = planSettingsImpacts(saved, edit(saved, (d) => void (d.security.clubKey = 'short')), ctx);
    expect(imp.variant).toBe('invalid');
    expect(imp.affected).toEqual([]);
  });

  it('regenerating the key previews the same outage', () => {
    const { saved, ctx } = setup();
    const imp = planRegenImpact(saved, ctx);
    expect(imp.id).toBe('regen');
    expect(imp.pairs[0].to).toEqual({ t: 'newKey' });
    expect(imp.affected).toHaveLength(4);
  });

  it('agent port change: all agents, estimate', () => {
    const { saved, ctx } = setup();
    const [imp] = planSettingsImpacts(saved, edit(saved, (d) => void (d.network.agentPort = 7500)), ctx);
    expect(imp.kind).toBe('agentPort');
    expect(imp.estimate).toBe(true);
    expect(imp.facts.from).toBe('7420');
  });

  it('subnet: PCs whose IP falls outside the new subnet, plus a broadcast mismatch note', () => {
    const { saved, ctx } = setup();
    const ctx2: ImpactContext = { ...ctx, pcs: [...ctx.pcs, pc(5, { ip: '10.70.5.20' })] };
    const imps = planSettingsImpacts(saved, edit(saved, (d) => void (d.network.subnet = '10.70.5.0/24')), ctx2);
    const imp = imps.find((i) => i.kind === 'subnet')!;
    expect(imp.affected.filter((a) => a.level === 'warn').map((a) => a.id)).toEqual([1, 2, 3, 4]);
    expect(imp.affected.filter((a) => a.level === 'ok').map((a) => a.id)).toEqual([5]);
    expect(imp.facts).toMatchObject({ before: 1, after: 4, expected: '10.70.5.255' });
    expect(imp.notes).toContain('broadcastMismatch');
    expect(imp.severity).toBe('warn');
  });

  it('subnet: invalid value is rejected; all PCs outside is an error', () => {
    const { saved, ctx } = setup();
    expect(planSettingsImpacts(saved, edit(saved, (d) => void (d.network.subnet = '10.70.4.0')), ctx)[0].variant).toBe('invalid');
    const all = planSettingsImpacts(
      saved,
      edit(saved, (d) => {
        d.network.subnet = '192.168.1.0/24';
        d.network.broadcast = '192.168.1.255';
      }),
      ctx,
    );
    expect(all.find((i) => i.kind === 'subnet')!.severity).toBe('err');
    expect(all.find((i) => i.kind === 'broadcast')!.affected).toHaveLength(4);
  });

  it('broadcast reachability follows the subnet prefix', () => {
    expect(broadcastReaches('10.70.4.101', '10.70.4.255', 24)).toBe(true);
    expect(broadcastReaches('10.70.4.101', '10.70.5.255', 24)).toBe(false);
    expect(broadcastReaches('10.70.5.7', '10.70.7.255', 22)).toBe(true);
    expect(expectedBroadcast('10.70.4.0/23')).toBe('10.70.5.255');
    expect(expectedBroadcast('nope')).toBeNull();
  });

  it('WoL port: every PC with a MAC, unusual ports are a warning', () => {
    const { saved, ctx } = setup();
    const odd = planSettingsImpacts(saved, edit(saved, (d) => void (d.network.wolPort = 4000)), ctx)[0];
    expect(odd.variant).toBe('odd');
    expect(odd.severity).toBe('warn');
    expect(odd.affected).toHaveLength(4);
    const std = planSettingsImpacts(saved, edit(saved, (d) => void (d.network.wolPort = 7)), ctx)[0];
    expect(std.severity).toBe('info');
  });

  it('discovery: turning off warns for all PCs; port away from the agents default is an estimate warning', () => {
    const { saved, ctx } = setup();
    const off = planSettingsImpacts(saved, edit(saved, (d) => void (d.network.discoveryEnabled = false)), ctx);
    expect(off.map((i) => i.kind)).toEqual(['discovery']);
    expect(off[0].severity).toBe('warn');
    const port = planSettingsImpacts(saved, edit(saved, (d) => void (d.network.discoveryPort = 7500)), ctx)[0];
    expect(port).toMatchObject({ kind: 'discoveryPort', variant: 'odd', estimate: true });
  });

  it('disk thresholds: PCs that change colour by their current free space (display PCs ignored)', () => {
    const { saved, ctx } = setup();
    const imp = planSettingsImpacts(saved, edit(saved, (d) => void (d.alerts.diskWarnGb = 50)), ctx)[0];
    expect(imp.kind).toBe('disk');
    // PC1 40 GB: ok -> warn; PC3 20 GB was already warn (15 < 20 < 30); PC2 200 GB stays ok
    expect(imp.affected).toEqual([{ id: 1, level: 'warn', value: 40, online: true }]);
    expect(imp.facts).toMatchObject({ warnBefore: 1, critBefore: 0, warnAfter: 2, critAfter: 0, min: 40, max: 40 });
    expect(imp.total).toBe(3);
    expect(imp.variant).toBe('more');
    expect(imp.severity).toBe('warn');
  });

  it('disk thresholds: crit above warn is clamped like the store does, and noted', () => {
    const { saved, ctx } = setup();
    const draft = edit(saved, (d) => {
      d.alerts.diskWarnGb = 25;
      d.alerts.diskCritGb = 60;
    });
    expect(effectiveAlerts(draft.alerts).diskCritGb).toBe(25);
    const imp = planSettingsImpacts(saved, draft, ctx)[0];
    expect(imp.notes).toContain('critAboveWarn');
    // PC3 20 GB: warn -> crit
    expect(imp.affected).toEqual([{ id: 3, level: 'crit', value: 20, online: true }]);
    expect(imp.severity).toBe('err');
  });

  it('hardware thresholds: refresh rate, RAM and GPU temperature, with offline PCs marked', () => {
    const { saved, ctx } = setup();
    const hz = planSettingsImpacts(saved, edit(saved, (d) => void (d.alerts.minRefreshRateHz = 144)), ctx)[0];
    expect(hz).toMatchObject({ kind: 'minHz', variant: 'less', severity: 'info' });
    expect(hz.affected).toEqual([{ id: 1, level: 'ok', value: 144, online: true }]);

    const gpu = planSettingsImpacts(saved, edit(saved, (d) => void (d.alerts.maxGpuTempC = 80)), ctx)[0];
    expect(gpu.affected).toEqual([{ id: 2, level: 'warn', value: 84, online: false }]);
    expect(gpu.notes).toContain('stale');

    const ram = planSettingsImpacts(saved, edit(saved, (d) => void (d.alerts.minRamGb = 0)), ctx)[0];
    expect(ram.notes).toContain('zeroOff');
    expect(ram.affected).toEqual([{ id: 2, level: 'ok', value: 16, online: false }]);
  });

  it('zone overrides only touch PCs of that zone', () => {
    const { saved, ctx } = setup();
    const imps = planSettingsImpacts(saved, edit(saved, (d) => void (d.alerts.zoneThresholds = { VIP: { minRamGb: 64 } })), ctx);
    expect(imps).toHaveLength(1);
    expect(imps[0]).toMatchObject({ id: 'zone:vip', kind: 'zone', zone: 'VIP', total: 1, severity: 'err' });
    expect(imps[0].affected).toEqual([{ id: 3, level: 'crit', value: 32, online: true }]);
    // An empty zone entry is dropped on save: no effect, no card
    expect(planSettingsImpacts(saved, edit(saved, (d) => void (d.alerts.zoneThresholds = { Stream: {} })), ctx)).toEqual([]);
  });

  it('health telemetry: switching it off hides the data of reporting PCs; temps off is about GPU only', () => {
    const { saved, ctx } = setup();
    const off = planSettingsImpacts(saved, edit(saved, (d) => void (d.health.enabled = false)), ctx);
    expect(off.map((i) => i.kind)).toEqual(['healthEnabled']);
    expect(off[0].facts).toMatchObject({ before: 3, issues: 2 });
    const temps = planSettingsImpacts(saved, edit(saved, (d) => void (d.health.collectTemps = false)), ctx)[0];
    expect(temps.affected.map((a) => [a.id, a.level, a.value])).toEqual([
      [1, 'info', 60],
      [2, 'info', 84],
      [3, 'info', 60],
    ]);
    const poll = planSettingsImpacts(saved, edit(saved, (d) => void (d.health.pollIntervalSec = 5)), ctx)[0];
    expect(poll.pairs[0].to).toEqual({ t: 'num', n: 30, unit: 'sec' });
    expect(poll.variant).toBe('faster');
  });

  it('autostart / tray off: PCs on the night schedule', () => {
    const { saved, ctx } = setup();
    const imp = planSettingsImpacts(saved, edit(saved, (d) => void (d.ui.autostart = false)), ctx)[0];
    expect(imp).toMatchObject({ kind: 'autostart', variant: 'off', severity: 'warn', total: 3 });
    expect(imp.affected.map((a) => a.id)).toEqual([1, 2, 3]);
    const noSched = edit(saved, (d) => void (d.schedule.enabled = false));
    const none = planSettingsImpacts(noSched, edit(noSched, (d) => void (d.ui.closeToTray = false)), ctx)[0];
    expect(none.affected).toEqual([]);
    expect(none.severity).toBe('ok');
  });

  it('impacts are sorted by danger and the save bar counts distinct PCs', () => {
    const { saved, ctx } = setup();
    const imps = planSettingsImpacts(
      saved,
      edit(saved, (d) => {
        d.alerts.diskWarnGb = 50;
        d.security.clubKey = 'another-club-key-0000000';
      }),
      ctx,
    );
    expect(imps.map((i) => i.kind)).toEqual(['clubKey', 'disk']);
    expect(affectedPcCount(imps)).toBe(4);
  });

  it('revert puts back just that field', () => {
    const { saved, ctx } = setup();
    const draft = edit(saved, (d) => {
      d.alerts.diskWarnGb = 50;
      d.alerts.diskCritGb = 20;
      d.network.wolPort = 4000;
      d.alerts.zoneThresholds = { VIP: { minRamGb: 64 } };
      d.ui.language = 'pl';
    });
    for (const imp of planSettingsImpacts(saved, draft, ctx)) revertImpact(imp, draft, saved);
    expect(planSettingsImpacts(saved, draft, ctx)).toEqual([]);
    expect(draft.alerts).toEqual(saved.alerts);
    expect(draft.network).toEqual(saved.network);
    expect(draft.ui.language).toBe('pl');
  });
});
