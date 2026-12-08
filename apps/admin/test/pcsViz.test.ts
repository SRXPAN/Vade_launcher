import { describe, expect, it } from 'vitest';
import type { AgentStatus, JobHistoryEntry, JobState, PcRecord, PcRuntime } from '@vade/protocol';
import type { AgentUpdateStatus, QueueRunStatus } from '../src/shared/api';
import {
  agentUpdateWave,
  defaultIncludeOccupied,
  estimateBulk,
  formatDuration,
  formatIdList,
  jobStats,
  planBulk,
  queueWave,
  startTrackedRun,
  TRACK_TIMEOUT_MS,
  trackedWave,
  withResults,
  workStep,
} from '../src/renderer/viz/pcsPlan';

const NOW = Date.parse('2026-12-07T20:00:00Z');

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: `00:00:00:00:00:${String(id).padStart(2, '0')}`, zone: 'Regular', ...over });

function status(over: Partial<AgentStatus> = {}): AgentStatus {
  return {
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
  };
}

function online(id: number, s: Partial<AgentStatus> = {}, info: Partial<NonNullable<PcRuntime['info']>> = {}): PcRuntime {
  return {
    pcId: id,
    link: 'online',
    info: { protocol: 1, version: '0.5.0', hostname: `pc${id}`, nics: [], os: 'Windows', startedAt: '2026-12-07T10:00:00Z', ...info },
    status: status(s),
    sleeping: false,
    lastSeen: null,
    lastError: null,
    wolSentAt: null,
  };
}

const offline = (id: number, sleeping = false): PcRuntime => ({ pcId: id, link: 'offline', info: null, status: null, sleeping, lastSeen: null, lastError: null, wolSentAt: null });

function job(over: Partial<JobState> = {}): JobState {
  return { id: 'j1', mode: 'test', startedAt: '2026-12-07T19:00:00Z', steps: [], apps: [], progress: null, errors: 0, ...over };
}

const base = { includeOccupied: false, includeRepair: false, nowMs: NOW };

describe('pcs viz A: what a bulk action does to each selected PC', () => {
  const pcs = [pc(1), pc(2), pc(3), pc(4), pc(5, { serviceNote: { outOfService: true, text: 'fan', updatedAt: 0 } })];
  const rts: Record<number, PcRuntime> = {
    1: online(1),
    2: online(2, { occupancy: 'occupied' }),
    3: offline(3),
    4: offline(4, true),
    5: online(5),
  };

  it('power commands interrupt players by default and skip offline / repair PCs', () => {
    expect(defaultIncludeOccupied('shutdown')).toBe(true);
    const p = planBulk('shutdown', pcs, rts, { ...base, includeOccupied: true });
    expect(p.affectedIds).toEqual([1, 2]);
    expect(p.targetIds).toEqual([1, 2]);
    expect(p.interruptIds).toEqual([2]);
    expect(p.skipped).toEqual({ offline: [3], asleep: [4], repair: [5] });
    expect(p.force).toBe(false);

    const skipOcc = planBulk('shutdown', pcs, rts, base);
    expect(skipOcc.targetIds).toEqual([1]);
    expect(skipOcc.skipped.occupied).toEqual([2]);

    const withRepair = planBulk('shutdown', pcs, rts, { ...base, includeRepair: true });
    expect(withRepair.targetIds).toEqual([1, 5]);
    expect(withRepair.repairIds).toEqual([5]);
  });

  it('maintenance is refused on occupied / reserved PCs unless forced', () => {
    const now = NOW;
    const reserved = pc(6, { reservation: { from: new Date(now - 3600_000).toISOString(), to: new Date(now + 3600_000).toISOString() } as PcRecord['reservation'] });
    const list = [...pcs, reserved];
    const all = { ...rts, 6: online(6) };
    expect(defaultIncludeOccupied('test')).toBe(false);
    const p = planBulk('test', list, all, base);
    expect(p.targetIds).toEqual([1]);
    expect(p.skipped.occupied).toEqual([2]);
    expect(p.skipped.reserved).toEqual([6]);
    expect(p.force).toBe(false);

    const forced = planBulk('test', list, all, { ...base, includeOccupied: true });
    expect(forced.targetIds).toEqual([1, 2, 6]);
    expect(forced.interruptIds).toEqual([2]);
    expect(forced.force).toBe(true);
  });

  it('skips PCs busy with a job for maintenance and clean, and PCs without a job for cancel', () => {
    const busy = { 1: online(1, { state: 'updating', job: job() }), 2: online(2) };
    expect(planBulk('clean-logins', [pc(1), pc(2)], busy, base).skipped.busy).toEqual([1]);
    expect(planBulk('cancel', [pc(1), pc(2)], busy, base)).toMatchObject({ targetIds: [1], skipped: { noJob: [2] } });
    // A power command stops a running job
    expect(planBulk('restart', [pc(1), pc(2)], busy, base).jobStopIds).toEqual([1]);
  });

  it('wake skips PCs that are already on and marks the rest for Wake-on-LAN', () => {
    const p = planBulk('wake', pcs.slice(0, 4), rts, base);
    expect(p.targetIds).toEqual([3, 4]);
    expect(p.wolIds).toEqual([3, 4]);
    expect(p.skipped.alreadyOn).toEqual([1, 2]);
  });

  it('a power command already waiting on the PC is not sent again', () => {
    const r = { 1: online(1, { pendingPower: { action: 'sleep', at: new Date(NOW + 2000).toISOString() } }) };
    expect(planBulk('sleep', [pc(1)], r, base).skipped.alreadyPending).toEqual([1]);
    expect(planBulk('shutdown', [pc(1)], r, base).targetIds).toEqual([1]);
  });

  it('queue: zone order, WoL for offline PCs, occupied PCs go last, running jobs are skipped', () => {
    const list = [pc(1, { zone: 'Regular' }), pc(2, { zone: 'VIP' }), pc(3, { zone: 'VIP' }), pc(4, { zone: 'Regular' })];
    const r = { 1: online(1), 2: online(2, { occupancy: 'occupied' }), 3: offline(3), 4: online(4, { job: job() }) };
    const p = planBulk('queue', list, r, { ...base, zoneOrder: ['VIP'] });
    expect(p.targetIds).toEqual([2, 3, 1]);
    expect(p.rows.map((x) => [x.id, x.fate, x.order ?? null])).toEqual([
      [2, 'later', 1],
      [3, 'run', 2],
      [1, 'run', 3],
      [4, 'skip', null],
    ]);
    expect(p.laterIds).toEqual([2]);
    expect(p.wolIds).toEqual([3]);
    expect(p.skipped.busy).toEqual([4]);
  });

  it('agent update: offline and same-version PCs skipped, the whole selection goes to the dialog', () => {
    const r = { 1: online(1, {}, { version: '0.6.0' }), 2: online(2, {}, { version: '0.5.0' }), 3: offline(3) };
    const p = planBulk('agent-update', [pc(1), pc(2), pc(3)], r, { ...base, bundledVersion: '0.6.0' });
    expect(p.affectedIds).toEqual([2]);
    expect(p.skipped).toEqual({ upToDate: [1], offline: [3] });
    expect(p.targetIds).toEqual([1, 2, 3]);
  });

  it('formats PC lists with ranges', () => {
    expect(formatIdList([7, 1, 2, 3, 5, 8])).toBe('1–3, 5, 7, 8');
    expect(formatIdList([4])).toBe('4');
    expect(formatIdList([])).toBe('');
  });
});

describe('pcs viz: time estimates', () => {
  const entry = (sec: number, result: JobHistoryEntry['result'] = 'ok', i = 0): JobHistoryEntry => ({
    id: `h${sec}-${i}`,
    pcId: 1,
    startedAt: '2026-12-07T01:00:00Z',
    finishedAt: new Date(NOW - i * 60_000).toISOString(),
    durationSec: sec,
    mode: 'scheduled',
    result,
    updatedApps: 0,
    errorApps: [],
    errors: 0,
  });

  it('median of recent finished jobs, cancelled ones ignored', () => {
    expect(jobStats([])).toEqual({ medianSec: null, samples: 0 });
    expect(jobStats([entry(600, 'ok', 1), entry(1200, 'errors', 2), entry(60, 'cancelled', 3), entry(900, 'ok', 4)])).toEqual({ medianSec: 900, samples: 3 });
  });

  it('queue time = batches × median; maintenance now runs all at once', () => {
    const stats = { medianSec: 600, samples: 5 };
    expect(estimateBulk('queue', 5, stats, 2)).toEqual({ basis: 'history', minutes: 30, perPcMin: 10, concurrency: 2, samples: 5 });
    expect(estimateBulk('test', 5, stats, 2)).toMatchObject({ basis: 'history', minutes: 10 });
    expect(estimateBulk('queue', 5, { medianSec: null, samples: 0 }, 2)).toEqual({ basis: 'noHistory', concurrency: 2 });
    expect(estimateBulk('agent-update', 9, stats, 2)).toMatchObject({ basis: 'agentUpdate', minutes: 3, concurrency: 4 });
    expect(estimateBulk('shutdown', 3, stats, 2).basis).toBe('powerDelay');
  });

  it('formats durations', () => {
    expect(formatDuration(75)).toBe('1:15');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
});

describe('pcs viz B: execution wave', () => {
  it('maps queue items and the live runtime to steps, with an ETA from the pace', () => {
    const q: QueueRunStatus = {
      active: true,
      reason: 'test',
      mode: 'test',
      concurrency: 2,
      startedAt: new Date(NOW - 20 * 60_000).toISOString(),
      counts: { running: 3, queued: 1, done: 2, failed: 0, skipped: 0, cancelled: 0 },
      items: [
        { pcId: 1, state: 'done' },
        { pcId: 2, state: 'done' },
        { pcId: 3, state: 'running', message: 'WoL' },
        { pcId: 4, state: 'running' },
        { pcId: 5, state: 'running' },
        { pcId: 6, state: 'queued' },
      ],
    };
    const r: Record<number, PcRuntime> = {
      3: offline(3),
      4: online(4, { state: 'updating', job: job({ steps: [{ id: 'update', status: 'running' }], progress: { appId: 730, pct: 41.6, phase: 'downloading', doneBytes: 1, totalBytes: 2 } }) }),
      5: online(5, { state: 'cleaning', job: job({ steps: [{ id: 'cleanTemp', status: 'running' }] }) }),
    };
    const w = queueWave(q, r, NOW, { medianSec: null, samples: 0 });
    expect(w.pcs.map((p) => p.step)).toEqual(['done', 'done', 'waking', 'updating', 'cleaning', 'waiting']);
    expect(w.pcs[3].pct).toBe(42);
    expect(w.avgPct).toBe(42);
    expect(w.finished).toBe(2);
    expect(w.etaKind).toBe('pace');
    // 2 PCs in 20 min -> 4 left take ~40 min
    expect(w.etaSec).toBe(40 * 60);
  });

  it('falls back to the history median before the first PC is done', () => {
    const q: QueueRunStatus = {
      active: true,
      reason: 'x',
      mode: 'test',
      concurrency: 2,
      startedAt: new Date(NOW - 60_000).toISOString(),
      counts: { running: 2, queued: 1, done: 0, failed: 0, skipped: 0, cancelled: 0 },
      items: [
        { pcId: 1, state: 'running' },
        { pcId: 2, state: 'running' },
        { pcId: 3, state: 'queued' },
      ],
    };
    const w = queueWave(q, { 1: online(1), 2: online(2) }, NOW, { medianSec: 600, samples: 4 });
    expect(w.pcs.map((p) => p.step)).toEqual(['starting', 'starting', 'waiting']);
    expect(w.etaKind).toBe('history');
    expect(w.etaSec).toBe(1200);
  });

  it('agent rollout: running PCs restart while their agent is offline', () => {
    const u: AgentUpdateStatus = {
      version: '0.6.0',
      active: true,
      startedAt: new Date(NOW - 60_000).toISOString(),
      port: 7421,
      counts: { running: 2, queued: 0, done: 0, failed: 1, skipped: 0, cancelled: 0 },
      items: [
        { pcId: 1, state: 'running' },
        { pcId: 2, state: 'running' },
        { pcId: 3, state: 'failed', message: 'x' },
      ],
    };
    const w = agentUpdateWave(u, { 1: online(1), 2: offline(2) }, NOW);
    expect(w.pcs.map((p) => p.step)).toEqual(['updating', 'restarting', 'error']);
    expect(w.counts.error).toBe(1);
  });

  it('follows a wake command until the PCs connect, then times out', () => {
    const run = withResults(startTrackedRun('wake', [2, 1], { 1: offline(1), 2: offline(2) }, NOW), [
      { pcId: 1, ok: true, message: '' },
      { pcId: 2, ok: true, message: '' },
    ]);
    expect(run.ids).toEqual([1, 2]);
    const w = trackedWave(run, { 1: online(1), 2: offline(2) }, NOW + 30_000, { medianSec: null, samples: 0 });
    expect(w.pcs.map((p) => p.step)).toEqual(['done', 'waking']);
    expect(w.active).toBe(true);
    const late = trackedWave(run, { 1: online(1), 2: offline(2) }, NOW + TRACK_TIMEOUT_MS.wake + 1, { medianSec: null, samples: 0 });
    expect(late.pcs[1]).toMatchObject({ step: 'error', note: 'timeoutWake' });
    expect(late.active).toBe(false);
  });

  it('restart is done when the agent came back with a new start time; failed sends are errors', () => {
    const before = { 1: online(1), 2: online(2) };
    const run = withResults(startTrackedRun('restart', [1, 2], before, NOW), [
      { pcId: 1, ok: true, message: '' },
      { pcId: 2, ok: false, message: 'agent offline' },
    ]);
    expect(trackedWave(run, { 1: offline(1), 2: online(2) }, NOW + 10_000, { medianSec: null, samples: 0 }).pcs.map((p) => p.step)).toEqual(['restarting', 'error']);
    const back = trackedWave(run, { 1: online(1, {}, { startedAt: '2026-12-07T20:01:00Z' }) }, NOW + 90_000, { medianSec: null, samples: 0 });
    expect(back.pcs[0].step).toBe('done');
    expect(back.pcs[1]).toMatchObject({ step: 'error', message: 'agent offline' });
    expect(withResults(run, null).results).toEqual({ 1: { ok: false, message: '' }, 2: { ok: false, message: '' } });
  });

  it('maintenance now: running job steps, then done / errors from the new last job', () => {
    const before = { 1: online(1, { lastJob: job({ id: 'old', finishedAt: '2026-12-06T03:00:00Z', result: 'ok' }) }), 2: online(2) };
    const run = withResults(startTrackedRun('test', [1, 2], before, NOW), [
      { pcId: 1, ok: true, message: '' },
      { pcId: 2, ok: true, message: '' },
    ]);
    const mid = trackedWave(run, { 1: online(1, { state: 'cleaning', job: job({ id: 'new' }), lastJob: before[1].status!.lastJob }), 2: before[2] }, NOW + 5000, {
      medianSec: null,
      samples: 0,
    });
    expect(mid.pcs.map((p) => p.step)).toEqual(['cleaning', 'starting']);
    const end = trackedWave(
      run,
      {
        1: online(1, { lastJob: job({ id: 'new', finishedAt: '2026-12-07T20:30:00Z', result: 'ok' }) }),
        2: online(2, { lastJob: job({ id: 'n2', finishedAt: '2026-12-07T20:30:00Z', result: 'errors', errors: 2 }) }),
      },
      NOW + 1800_000,
      { medianSec: null, samples: 0 },
    );
    expect(end.pcs.map((p) => p.step)).toEqual(['done', 'error']);
    expect(end.pcs[1]).toMatchObject({ note: 'jobErrors', errors: 2 });
  });

  it('reads the running maintenance step from the job', () => {
    expect(workStep(online(1, { job: job({ steps: [{ id: 'after', status: 'running' }] }) })).step).toBe('powering');
    expect(workStep(online(1, { job: job({ steps: [{ id: 'steamCache', status: 'running' }] }) })).step).toBe('cleaning');
    expect(workStep(offline(1)).step).toBe('waking');
  });
});
