import { describe, expect, it } from 'vitest';
import { defaultSettings, type AppSettings, type JobHistoryEntry, type PcRecord, type PcRuntime } from '@vade/protocol';
import {
  alignPlan,
  buildSchedulePlan,
  comparePlans,
  DEFAULT_CLEAN_MIN,
  DEFAULT_UPDATE_MIN,
  estimateDurations,
  timeTicks,
  type PcDuration,
} from '../src/renderer/viz/schedPlan';

const NOW = new Date(2026, 11, 7, 18, 0, 0);

const pc = (id: number, zone = 'Regular', over: Partial<PcRecord> = {}): PcRecord => ({
  id,
  ip: `192.0.2.${id}`,
  mac: `02:00:00:00:00:${String(id).padStart(2, '0')}`,
  zone,
  ...over,
});

const settings = (fn?: (s: AppSettings) => void): AppSettings => {
  const s = defaultSettings('test-key');
  s.schedule.startTime = '11:00';
  s.schedule.stepMin = 1;
  s.schedule.wolLeadMin = 2;
  s.maintenance.after = { action: 'hibernate', delaySec: 60 };
  fn?.(s);
  return s;
};

const fixed = (ids: number[], cleanMin = 2, updateMin = 10): Record<number, PcDuration> =>
  Object.fromEntries(ids.map((id) => [id, { cleanMin, updateMin, source: 'pc' as const, samples: 5 }]));

const online = (id: number, occupancy: 'free' | 'occupied' = 'free'): PcRuntime =>
  ({
    pcId: id,
    link: 'online',
    info: null,
    status: { state: 'idle', job: null, lastJob: null, nextRunAt: null, pendingPower: null, configRev: null, steamcmdInstalled: true, dryRun: false, occupancy },
    sleeping: false,
    lastSeen: null,
    lastError: null,
    wolSentAt: null,
  }) as PcRuntime;

const hist = (pcId: number, n: number, durationSec: number, over: Partial<JobHistoryEntry> = {}): JobHistoryEntry => ({
  id: `j${pcId}-${n}`,
  pcId,
  startedAt: new Date(Date.UTC(2026, 11, n, 10, 0)).toISOString(),
  finishedAt: new Date(Date.UTC(2026, 11, n, 10, 0) + durationSec * 1000).toISOString(),
  durationSec,
  mode: 'scheduled',
  result: 'ok',
  updatedApps: 1,
  errorApps: [],
  errors: 0,
  ...over,
});

describe('schedule timeline: durations from history', () => {
  it('uses the median of recent runs, with the fastest run as the cleaning part', () => {
    const history = [hist(1, 1, 300), hist(1, 2, 900), hist(1, 3, 1200), hist(1, 4, 600, { result: 'cancelled' })];
    const d = estimateDurations([1], history, {});
    expect(d[1].source).toBe('pc');
    expect(d[1].samples).toBe(3);
    expect(d[1].cleanMin).toBe(5);
    expect(d[1].updateMin).toBe(10);
  });

  it('falls back to the club average for a PC without history, and to the typical default without any history', () => {
    const history = [hist(1, 1, 600), hist(1, 2, 600), hist(1, 3, 600)];
    const d = estimateDurations([1, 2], history, {});
    expect(d[2].source).toBe('club');
    expect(d[2].cleanMin + d[2].updateMin).toBe(10);
    const none = estimateDurations([3], [], {});
    expect(none[3]).toEqual({ cleanMin: DEFAULT_CLEAN_MIN, updateMin: DEFAULT_UPDATE_MIN, source: 'default', samples: 0 });
  });

  it('counts the last job from the runtime when the history does not have it', () => {
    const rt = online(4);
    rt.status!.lastJob = {
      id: 'live',
      mode: 'scheduled',
      startedAt: '2026-12-07T10:00:00.000Z',
      finishedAt: '2026-12-07T10:12:00.000Z',
      steps: [],
      apps: [],
      progress: null,
      errors: 0,
      result: 'ok',
    };
    const d = estimateDurations([4], [], { 4: rt });
    expect(d[4].source).toBe('pc');
    expect(d[4].cleanMin + d[4].updateMin).toBe(12);
  });
});

describe('schedule timeline: plans', () => {
  const pcs = [pc(1), pc(2), pc(3)];

  it('staggered: PC N starts at start + (N - 1) * step, wake-up goes before it, no queue', () => {
    const plan = buildSchedulePlan({ settings: settings(), pcs, runtimes: {}, runtimesKnown: false, durations: fixed([1, 2, 3]), now: NOW });
    expect(plan.rows.map((r) => r.slot)).toEqual([660, 661, 662]);
    expect(plan.rows[0].segs.map((g) => g.kind)).toEqual(['wake', 'clean', 'update', 'after']);
    expect(plan.rows[0].from).toBe(658);
    expect(plan.maxWait).toBe(0);
    expect(plan.end).toBe(662 + 12 + 1);
    expect(plan.peakUpdates).toBe(3);
  });

  it('queue: at most N whole jobs at once in zone order, the rest wait (hatched)', () => {
    const s = settings((x) => {
      x.schedule.mode = 'queue';
      x.schedule.maxConcurrentUpdates = 2;
      x.schedule.zoneOrder = ['VIP'];
    });
    const list = [pc(1), pc(2), pc(3, 'VIP')];
    const plan = buildSchedulePlan({ settings: s, pcs: list, runtimes: {}, runtimesKnown: false, durations: fixed([1, 2, 3]), now: NOW });
    expect(plan.rows.map((r) => r.pcId)).toEqual([3, 1, 2]);
    // wake 2 + clean 2 + update 10 = 14 minutes per place
    expect(plan.rows[2].waitMin).toBe(14);
    expect(plan.rows[2].segs[0]).toEqual({ kind: 'queue', from: 660, to: 674 });
    expect(plan.maxWait).toBe(14);
    expect(plan.peakUpdates).toBe(2);
    expect(plan.end).toBe(674 + 14 + 1);
  });

  it('skips PCs with a player when the detector and "skip occupied" are on; flags them otherwise', () => {
    const runtimes = { 1: online(1), 2: online(2, 'occupied'), 3: online(3) };
    const on = buildSchedulePlan({ settings: settings(), pcs, runtimes, runtimesKnown: true, durations: fixed([1, 2, 3]), now: NOW });
    expect(on.skipped).toEqual([{ pcId: 2, reason: 'occupied' }]);
    expect(on.rows.map((r) => r.pcId)).toEqual([1, 3]);
    const off = buildSchedulePlan({
      settings: settings((x) => void (x.maintenance.skipIfOccupied = false)),
      pcs,
      runtimes,
      runtimesKnown: true,
      durations: fixed([1, 2, 3]),
      now: NOW,
    });
    expect(off.skipped).toEqual([]);
    expect(off.rows.find((r) => r.pcId === 2)?.risks).toContain('occupiedRuns');
  });

  it('marks offline and out-of-service PCs as risks but keeps them in the plan; leaves out PCs switched off', () => {
    const list = [pc(1), pc(2, 'Regular', { serviceNote: { outOfService: true, text: 'GPU', updatedAt: 1 } }), pc(3, 'Regular', { overrides: { scheduleEnabled: false } })];
    const plan = buildSchedulePlan({ settings: settings(), pcs: list, runtimes: { 2: online(2) }, runtimesKnown: true, durations: fixed([1, 2, 3]), now: NOW });
    expect(plan.rows.map((r) => r.pcId)).toEqual([1, 2]);
    expect(plan.rows[0].risks).toEqual(['offline']);
    expect(plan.rows[1].risks).toEqual(['repair']);
    expect(plan.off).toEqual([3]);
  });

  it('queue: a PC reserved at its turn is skipped', () => {
    const s = settings((x) => void (x.schedule.mode = 'queue'));
    const from = new Date(2026, 11, 8, 10, 30).toISOString();
    const to = new Date(2026, 11, 8, 12, 0).toISOString();
    const list = [pc(1), pc(2, 'Regular', { reservation: { from, to } })];
    const plan = buildSchedulePlan({ settings: s, pcs: list, runtimes: {}, runtimesKnown: false, durations: fixed([1, 2]), now: NOW });
    expect(plan.skipped).toEqual([{ pcId: 2, reason: 'reserved' }]);
  });

  it('per-PC after-action override and disabled updates shape the bars', () => {
    const s = settings((x) => {
      x.maintenance.update.enabled = false;
      x.maintenance.extraUpdaters.enabled = false;
    });
    const list = [pc(1, 'Regular', { overrides: { afterAction: 'none' } })];
    const plan = buildSchedulePlan({ settings: s, pcs: list, runtimes: {}, runtimesKnown: false, durations: fixed([1]), now: NOW });
    expect(plan.rows[0].segs.map((g) => g.kind)).toEqual(['wake', 'clean']);
    expect(plan.peakUpdates).toBe(0);
  });

  it('disabled schedule or an invalid time give an empty plan', () => {
    const off = buildSchedulePlan({ settings: settings((x) => void (x.schedule.enabled = false)), pcs, runtimes: {}, runtimesKnown: false, durations: {}, now: NOW });
    expect(off.rows).toEqual([]);
    expect(off.off).toEqual([1, 2, 3]);
    const bad = buildSchedulePlan({ settings: settings((x) => void (x.schedule.startTime = '')), pcs, runtimes: {}, runtimesKnown: false, durations: {}, now: NOW });
    expect(bad.base).toBeNull();
    expect(bad.end).toBeNull();
  });
});

describe('schedule timeline: before → after', () => {
  const ids = Array.from({ length: 8 }, (_, i) => i + 1);
  const pcs = ids.map((id) => pc(id));
  const durations = fixed(ids);
  const plan = (s: AppSettings) => buildSchedulePlan({ settings: s, pcs, runtimes: {}, runtimesKnown: false, durations, now: NOW });

  it('more PCs at once ends earlier but warns about the shared internet link', () => {
    const queue = (n: number) =>
      settings((x) => {
        x.schedule.mode = 'queue';
        x.schedule.maxConcurrentUpdates = n;
      });
    const d = comparePlans(plan(queue(3)), plan(queue(5)));
    expect(d.changed).toBe(true);
    expect(d.deltaMin).toBeLessThan(0);
    expect(d.waitAfter).toBeLessThan(d.waitBefore);
    expect(d.peakAfter).toBe(5);
    expect(d.warnings).toContain('parallel');
  });

  it('identical settings: nothing changed; shutdown adds its warning', () => {
    expect(comparePlans(plan(settings()), plan(settings())).changed).toBe(false);
    const d = comparePlans(plan(settings()), plan(settings((x) => void (x.maintenance.after.action = 'shutdown'))));
    expect(d.changed).toBe(true);
    expect(d.warnings).toContain('shutdown');
  });

  it('a later start is reported as later, also across midnight', () => {
    const d = comparePlans(plan(settings()), plan(settings((x) => void (x.schedule.startTime = '11:10'))));
    expect(d.deltaMin).toBe(10);
    const late = plan(settings((x) => void (x.schedule.startTime = '23:50')));
    const after = alignPlan(plan(settings((x) => void (x.schedule.startTime = '00:10'))), late);
    expect(comparePlans(late, after).deltaMin).toBe(20);
  });

  it('ticks use a round step', () => {
    expect(timeTicks(655, 720)).toEqual([660, 670, 680, 690, 700, 710, 720]);
    expect(timeTicks(600, 600)).toEqual([]);
  });
});
