import { describe, expect, it } from 'vitest';
import type { JobHistoryEntry, JobState, PcRecord } from '@vade/protocol';
import type { QueueRunStatus, UiLogLine } from '../src/shared/api';
import {
  barShares,
  buildPcTimeline,
  evaluateRun,
  firstProblemPc,
  groupRuns,
  jobOutcome,
  parseStepMarkers,
  skipEvidence,
} from '../src/renderer/viz/historyPlan';

const H = 3600_000;
const T0 = Date.parse('2026-12-01T22:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const entry = (pcId: number, startMs: number, over: Partial<JobHistoryEntry> = {}): JobHistoryEntry => ({
  id: `j${pcId}-${startMs}`,
  pcId,
  startedAt: iso(startMs),
  finishedAt: iso(startMs + 20 * 60_000),
  durationSec: 1200,
  mode: 'scheduled',
  result: 'ok',
  updatedApps: 2,
  errorApps: [],
  errors: 0,
  ...over,
});

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: '', zone: 'Regular', ...over });

const job = (e: JobHistoryEntry, over: Partial<JobState> = {}): JobState => ({
  id: e.id,
  mode: e.mode,
  startedAt: e.startedAt,
  finishedAt: e.finishedAt,
  steps: [
    { id: 'closeSteam', status: 'ok' },
    { id: 'cleanTemp', status: 'ok' },
    { id: 'update', status: 'ok', note: 'OK 2' },
    { id: 'after', status: 'ok', note: 'hibernate in 60 s' },
  ],
  apps: [
    { appId: 730, name: 'CS2', library: 'D:\\Steam', status: 'ok' },
    { appId: 570, name: 'Dota 2', library: 'D:\\Steam', status: 'ok' },
  ],
  progress: null,
  errors: 0,
  result: e.result,
  ...over,
});

describe('history viz: runs', () => {
  it('groups jobs into runs by time gaps, newest first, and filters night runs', () => {
    const night1 = [entry(1, T0), entry(2, T0 + 10 * 60_000)];
    const manual = entry(1, T0 + 14 * H, { mode: 'manual' });
    const night2 = [entry(1, T0 + 24 * H), entry(2, T0 + 24 * H + 5 * 60_000)];
    const all = [...night2, manual, ...night1];

    const nights = groupRuns(all, 'scheduled');
    expect(nights).toHaveLength(2);
    expect(nights[0].entries.map((e) => e.pcId)).toEqual([1, 2]);
    expect(nights[0].startMs).toBe(T0 + 24 * H);
    expect(nights[1].scheduled).toBe(true);

    const runs = groupRuns(all, 'all');
    expect(runs).toHaveLength(3);
    expect(runs[1].modes).toEqual(['manual']);
    expect(runs[1].scheduled).toBe(false);
  });

  it('keeps a long staggered night together (the gap counts from the last finish)', () => {
    const long = entry(1, T0, { finishedAt: iso(T0 + 4 * H) });
    const late = entry(2, T0 + 6 * H);
    expect(groupRuns([long, late], 'all')).toHaveLength(1);
    expect(groupRuns([entry(1, T0), late], 'all')).toHaveLength(2);
  });
});

describe('history viz: outcome rules', () => {
  it('maps job results and app / step statuses to ok, warn and err', () => {
    const ok = entry(1, T0);
    expect(jobOutcome(ok).outcome).toBe('ok');
    expect(jobOutcome(entry(1, T0, { result: 'errors', errors: 1 })).outcome).toBe('err');
    expect(jobOutcome(entry(1, T0, { errorApps: [{ appId: 730, status: 'error', message: 'disk full' }] })).outcome).toBe('err');
    expect(jobOutcome(entry(1, T0, { result: 'cancelled' }))).toEqual({ outcome: 'warn', reasons: ['cancelled'] });

    const noSub = job(ok, { apps: [{ appId: 1, library: 'D:', status: 'skipped_no_subscription' }] });
    expect(jobOutcome(ok, noSub)).toEqual({ outcome: 'warn', reasons: ['noSubscription'] });
    const skippedStep = job(ok, { steps: [{ id: 'update', status: 'skipped', note: 'empty list' }] });
    expect(jobOutcome(ok, skippedStep).reasons).toEqual(['stepSkipped']);
    // a JobState of another job is ignored
    expect(jobOutcome(ok, { ...noSub, id: 'other' }).outcome).toBe('ok');
  });

  it('marks expected PCs without a job as skipped and explains why', () => {
    const run = groupRuns([entry(1, T0), entry(2, T0 + 5 * 60_000, { result: 'errors', errors: 2 })], 'scheduled')[0];
    const pcs = [pc(1), pc(2), pc(3), pc(4), pc(5, { overrides: { scheduleEnabled: false } }), pc(6, { role: 'display' }), pc(7)];
    const logs: Record<number, UiLogLine[]> = {
      3: [{ ts: iso(T0 + 15 * 60_000), level: 'info', msg: 'Skipped: PC is occupied by a player (cs2.exe · Player). Steam stays open' }],
      4: [{ ts: iso(T0 - 5 * 60_000), level: 'info', msg: 'Wake-on-LAN → aa:bb (schedule)', admin: true }],
    };
    const { states, counts } = evaluateRun(run, pcs, { logs });
    expect(states[1].outcome).toBe('ok');
    expect(states[2].outcome).toBe('err');
    expect(states[3]).toMatchObject({ outcome: 'skip', skipReason: 'occupied', detail: 'cs2.exe · Player' });
    expect(states[4]).toMatchObject({ outcome: 'skip', skipReason: 'wolSent' });
    expect(states[5]).toMatchObject({ outcome: 'none', noneReason: 'excluded' });
    expect(states[6]).toMatchObject({ outcome: 'none', noneReason: 'display' });
    expect(states[7]).toMatchObject({ outcome: 'skip', skipReason: 'unknown' });
    expect(counts).toMatchObject({ ok: 1, warn: 0, err: 1, skip: 3, total: 5, occupied: 1, updatedApps: 4, jobs: 2 });
    expect(firstProblemPc(states)).toBe(2);
    const bar = barShares(counts);
    expect(bar.ok + bar.warn + bar.err + bar.skip).toBeCloseTo(100);
  });

  it('manual runs only count the PCs that ran or were in the queue', () => {
    const run = groupRuns([entry(1, T0, { mode: 'manual' })], 'all')[0];
    const queue: QueueRunStatus = {
      active: false,
      reason: 'manual',
      mode: 'manual',
      concurrency: 2,
      startedAt: iso(T0 - 60_000),
      finishedAt: iso(T0 + H),
      counts: { running: 0, queued: 0, done: 1, failed: 1, skipped: 0, cancelled: 0 },
      items: [
        { pcId: 1, state: 'done' },
        { pcId: 2, state: 'failed', message: 'no answer after WoL' },
      ],
    };
    const { states, counts } = evaluateRun(run, [pc(1), pc(2), pc(3)], { queue });
    expect(states[2]).toMatchObject({ outcome: 'skip', skipReason: 'queue', detail: 'no answer after WoL' });
    expect(states[3]).toMatchObject({ outcome: 'none', noneReason: 'notInRun' });
    expect(counts.total).toBe(2);
  });

  it('skip evidence prefers a player at the PC over Wake-on-LAN and ignores lines outside the window', () => {
    const lines: UiLogLine[] = [
      { ts: iso(T0 - 3 * H), level: 'info', msg: 'Skipped: PC is occupied by a player (old)' },
      { ts: iso(T0), level: 'error', msg: 'Wake-on-LAN failed', admin: true },
    ];
    expect(skipEvidence(lines, T0 - H, T0 + H)).toMatchObject({ reason: 'wolFailed' });
    expect(skipEvidence(lines, T0 - 4 * H, T0 + H)).toMatchObject({ reason: 'occupied', detail: 'old' });
    expect(skipEvidence([], T0, T0)).toBeNull();
  });
});

describe('history viz: timeline', () => {
  it('builds wake, start, cleaning, updates, finish and after-action from a full job', () => {
    const e = entry(1, T0);
    const run = groupRuns([e], 'scheduled')[0];
    const state = evaluateRun(run, [pc(1)]).states[1];
    const logs: UiLogLine[] = [
      { ts: iso(T0 - 4 * 60_000), level: 'info', msg: 'Wake-on-LAN → aa:bb', admin: true },
      { ts: iso(T0 + 60_000), level: 'info', msg: '[1/4] Close Steam', jobId: e.id },
      { ts: iso(T0 + 5 * 60_000), level: 'info', msg: '[3/4] Update', jobId: e.id },
    ];
    const tl = buildPcTimeline(state, { lastJob: job(e), logs });
    expect(tl.detailed).toBe(true);
    expect(tl.events.map((x) => x.kind)).toEqual(['wake', 'start', 'cleaning', 'update', 'finish', 'after']);
    const cleaning = tl.events.find((x) => x.kind === 'cleaning');
    expect(cleaning?.at).toBe(iso(T0 + 60_000));
    expect(cleaning?.steps?.map((s) => s.id)).toEqual(['closeSteam', 'cleanTemp']);
    const update = tl.events.find((x) => x.kind === 'update');
    expect(update?.at).toBe(iso(T0 + 5 * 60_000));
    expect(update?.appCounts).toEqual({ ok: 2, error: 0, noSub: 0, ignored: 0 });
    expect(tl.events.find((x) => x.kind === 'after')?.note).toBe('hibernate in 60 s');
  });

  it('falls back to the history entry: game errors with their messages, no step detail', () => {
    const e = entry(2, T0, {
      result: 'errors',
      errors: 1,
      updatedApps: 3,
      errorApps: [{ appId: 578080, name: 'PUBG', status: 'login_error', message: 'Steam Guard' }],
    });
    const state = evaluateRun(groupRuns([e], 'all')[0], [pc(2)]).states[2];
    const tl = buildPcTimeline(state);
    expect(tl.detailed).toBe(false);
    expect(tl.events.map((x) => x.kind)).toEqual(['start', 'update', 'appError', 'finish']);
    expect(tl.events[2].app).toMatchObject({ name: 'PUBG', status: 'login_error', message: 'Steam Guard' });
    expect(tl.events[3]).toMatchObject({ tone: 'err', result: 'errors', errors: 1 });
  });

  it('reads step markers and step errors from the agent log when the full job is gone', () => {
    const e = entry(3, T0, { result: 'errors', errors: 1, updatedApps: 0 });
    const lines: UiLogLine[] = [
      { ts: iso(T0 + 1000), level: 'info', msg: '[1/2] Закриття Steam', jobId: e.id },
      { ts: iso(T0 + 2000), level: 'info', msg: '[2/2] Очищення кешу Steam', jobId: e.id },
      { ts: iso(T0 + 3000), level: 'error', msg: '  cache: file is locked', jobId: e.id },
      { ts: iso(T0 + 4000), level: 'error', msg: 'RESULT: 1', jobId: e.id },
    ];
    const markers = parseStepMarkers(lines, null);
    expect(markers.map((m) => m.id)).toEqual(['closeSteam', 'steamCache']);
    expect(markers[1].errors).toEqual(['cache: file is locked']);
    const state = evaluateRun(groupRuns([e], 'all')[0], [pc(3)]).states[3];
    const tl = buildPcTimeline(state, { logs: lines });
    expect(tl.detailed).toBe(true);
    expect(tl.events.find((x) => x.kind === 'stepError')).toMatchObject({ step: 'steamCache', note: 'cache: file is locked' });
  });

  it('a test run says the PC stayed on; skipped and absent PCs get one explaining event', () => {
    const e = entry(4, T0, { mode: 'test' });
    const run = groupRuns([e], 'all')[0];
    const tl = buildPcTimeline(evaluateRun(run, [pc(4)]).states[4]);
    expect(tl.events.at(-1)?.kind).toBe('testNoAfter');

    expect(buildPcTimeline({ pcId: 9, outcome: 'skip', entries: [], warnReasons: [], skipReason: 'occupied', detail: 'x' }).events).toEqual([
      { kind: 'skipOccupied', at: null, tone: 'muted', note: 'x' },
    ]);
    expect(buildPcTimeline({ pcId: 9, outcome: 'none', entries: [], warnReasons: [], noneReason: 'excluded' }).events[0]).toMatchObject({
      kind: 'none',
      noneReason: 'excluded',
    });
  });
});
