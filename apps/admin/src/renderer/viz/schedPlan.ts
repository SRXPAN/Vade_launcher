import {
  isPcScheduled,
  isReservationWindowActive,
  nextOccurrence,
  orderQueue,
  parseHHMM,
  resolveMaintenance,
  type AfterAction,
  type AppSettings,
  type JobHistoryEntry,
  type PcRecord,
  type PcRuntime,
  type ScheduleMode,
} from '@vade/protocol';

/**
 * "Maintenance timeline: before → after" for the schedule screen.
 *
 * Pure planning logic that mirrors how the night run really works:
 *  - staggered (apps/agent scheduler + admin WolScheduler): PC N starts at startTime + (N - 1) * stepMin, Wake-on-LAN
 *    goes out wolLeadMin before that; every agent runs on its own, there is no queue, so downloads simply overlap;
 *  - queue (apps/admin maintenanceQueue): at startTime the admin PC runs at most maxConcurrentUpdates whole jobs at once,
 *    in orderQueue(zoneOrder) order; a PC waits for a free place, then gets Wake-on-LAN, then runs its job; the place
 *    frees when the job ends (the power action follows afterwards); reserved PCs are skipped.
 * A PC with a player is skipped (or retried within catchUpMin) when the detector and "skip if occupied" are on.
 *
 * All times are minutes from midnight of the run day; they may run past 1440 when a plan crosses midnight.
 * Job durations are estimates from the job history (see estimateDurations).
 */

export type SegKind = 'wake' | 'queue' | 'clean' | 'update' | 'after';

export interface PlanSeg {
  kind: SegKind;
  from: number;
  to: number;
}

export type DurationSource = 'pc' | 'club' | 'default';

export interface PcDuration {
  /** Closing Steam, cleaning and the SteamCMD check (the part every run takes) */
  cleanMin: number;
  /** Downloading game updates (the part that changes from day to day) */
  updateMin: number;
  source: DurationSource;
  /** Finished jobs of this PC the estimate is based on */
  samples: number;
}

/** Used only while the club has no job history at all; shown in the UI as "typical estimate". */
export const DEFAULT_CLEAN_MIN = 3;
export const DEFAULT_UPDATE_MIN = 10;
/** From this many simultaneous downloads on one internet link the plan warns that the end will likely be later. */
export const PARALLEL_WARN = 5;

const SAMPLE_LIMIT = 7;
/** With at least this many runs the fastest one is taken as "a day without downloads" (= cleaning and checks). */
const FLOOR_SAMPLES = 3;
/** The agent stops any job after 8 h; longer entries are broken data. */
const MAX_JOB_SEC = 8 * 3600;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

interface Sample {
  id: string;
  finishedMs: number;
  sec: number;
}

/**
 * Per-PC job length from real runs: the median of the last few finished (not cancelled) jobs is the total; the fastest
 * of them is the fixed part (cleaning and checks), the rest is downloading. PCs without history get the club median;
 * with no history anywhere a typical default is used. Every number here is an estimate and is labelled so in the UI.
 */
export function estimateDurations(
  pcIds: number[],
  history: JobHistoryEntry[],
  runtimes: Record<number, PcRuntime | undefined>,
): Record<number, PcDuration> {
  const byPc = new Map<number, Sample[]>();
  const add = (pcId: number, s: Sample) => {
    const list = byPc.get(pcId) ?? [];
    if (!list.some((x) => x.id === s.id)) list.push(s);
    byPc.set(pcId, list);
  };
  for (const h of history) {
    if (h.result === 'cancelled' || !(h.durationSec > 0) || h.durationSec > MAX_JOB_SEC) continue;
    add(h.pcId, { id: h.id, finishedMs: Date.parse(h.finishedAt) || 0, sec: h.durationSec });
  }
  for (const id of pcIds) {
    const job = runtimes[id]?.status?.lastJob;
    if (!job?.finishedAt || job.result === 'cancelled') continue;
    const sec = (Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / 1000;
    if (Number.isFinite(sec) && sec > 0 && sec <= MAX_JOB_SEC) add(id, { id: job.id, finishedMs: Date.parse(job.finishedAt), sec });
  }

  const own = new Map<number, { total: number; floor: number | null; samples: number }>();
  for (const [pcId, list] of byPc) {
    const recent = [...list].sort((a, b) => b.finishedMs - a.finishedMs).slice(0, SAMPLE_LIMIT);
    const secs = recent.map((s) => s.sec);
    own.set(pcId, {
      total: median(secs) / 60,
      floor: secs.length >= FLOOR_SAMPLES ? Math.min(...secs) / 60 : null,
      samples: secs.length,
    });
  }
  const totals = [...own.values()].map((o) => o.total);
  const floors = [...own.values()].map((o) => o.floor).filter((f): f is number => f != null);
  const clubTotal = totals.length ? median(totals) : null;
  const clubFloor = floors.length ? median(floors) : DEFAULT_CLEAN_MIN;

  const out: Record<number, PcDuration> = {};
  for (const id of pcIds) {
    const o = own.get(id);
    if (o) {
      const clean = Math.min(o.total, o.floor ?? clubFloor);
      out[id] = { cleanMin: clean, updateMin: o.total - clean, source: 'pc', samples: o.samples };
    } else if (clubTotal != null) {
      const clean = Math.min(clubTotal, clubFloor);
      out[id] = { cleanMin: clean, updateMin: clubTotal - clean, source: 'club', samples: 0 };
    } else {
      out[id] = { cleanMin: DEFAULT_CLEAN_MIN, updateMin: DEFAULT_UPDATE_MIN, source: 'default', samples: 0 };
    }
  }
  return out;
}

export type SkipReason = 'occupied' | 'reserved';
/** offline: not connected now (relies on Wake-on-LAN); repair: marked out of service; occupiedRuns: a player is on it and skipping is off */
export type RiskFlag = 'offline' | 'repair' | 'occupiedRuns';

export interface RowPlan {
  pcId: number;
  zone: string;
  /** 1-based place in the run order */
  order: number;
  /** When the job itself starts */
  slot: number;
  segs: PlanSeg[];
  from: number;
  to: number;
  waitMin: number;
  afterAction: AfterAction;
  dur: PcDuration;
  risks: RiskFlag[];
}

export interface SchedulePlan {
  enabled: boolean;
  mode: ScheduleMode;
  /** Start minute (PC #1 in staggered mode, the queue in queue mode); null for an invalid time */
  base: number | null;
  concurrency: number;
  /** PCs that will run, in run order */
  rows: RowPlan[];
  skipped: Array<{ pcId: number; reason: SkipReason }>;
  /** PCs left out of the schedule (switched off for the PC, or the whole schedule is off) */
  off: number[];
  /** End of the last job's power action (or of the last job when nothing follows) */
  end: number | null;
  maxWait: number;
  /** Most PCs downloading updates at the same moment */
  peakUpdates: number;
}

export interface PlanInput {
  settings: AppSettings;
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime | undefined>;
  /** false until the first runtime snapshot arrived: no offline/occupied guesses before that */
  runtimesKnown: boolean;
  durations: Record<number, PcDuration>;
  now: Date;
}

const FALLBACK_DUR: PcDuration = { cleanMin: DEFAULT_CLEAN_MIN, updateMin: DEFAULT_UPDATE_MIN, source: 'default', samples: 0 };

function peakOverlap(intervals: Array<{ from: number; to: number }>): number {
  const ev: Array<[number, number]> = [];
  for (const i of intervals) {
    if (i.to <= i.from) continue;
    ev.push([i.from, 1], [i.to, -1]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let peak = 0;
  for (const [, d] of ev) {
    cur += d;
    peak = Math.max(peak, cur);
  }
  return peak;
}

export function buildSchedulePlan(input: PlanInput): SchedulePlan {
  const { settings, pcs, runtimes, runtimesKnown, durations, now } = input;
  const s = settings.schedule;
  const base = parseHHMM(s.startTime);
  const concurrency = Math.max(1, Math.min(10, Math.round(Number(s.maxConcurrentUpdates) || 1)));
  const plan: SchedulePlan = {
    enabled: s.enabled,
    mode: s.mode,
    base,
    concurrency,
    rows: [],
    skipped: [],
    off: [],
    end: null,
    maxWait: 0,
    peakUpdates: 0,
  };
  const scheduled = pcs.filter((p) => isPcScheduled(settings, p));
  plan.off = pcs.filter((p) => !isPcScheduled(settings, p)).map((p) => p.id);
  if (base == null || !scheduled.length) return plan;

  const skipOccupied = settings.detector.enabled && settings.maintenance.skipIfOccupied;
  const runDayMs = nextOccurrence(base, now).getTime();
  const msAt = (minute: number) => runDayMs + (minute - base) * 60_000;
  const occupied = (id: number) => {
    const rt = runtimes[id];
    return rt?.link === 'online' && rt.status?.occupancy === 'occupied';
  };
  const risksOf = (pc: PcRecord): RiskFlag[] => {
    const out: RiskFlag[] = [];
    const rt = runtimes[pc.id];
    if (runtimesKnown && (!rt || (rt.link !== 'online' && !rt.sleeping))) out.push('offline');
    if (pc.serviceNote?.outOfService) out.push('repair');
    if (!skipOccupied && occupied(pc.id)) out.push('occupiedRuns');
    return out;
  };
  const wakeMin = Math.max(0, Number(s.wolLeadMin) || 0);
  const stepMin = Math.max(0, Number(s.stepMin) || 0);

  /** Segments of one job that starts at `start` (after any wait / wake-up). */
  const jobSegs = (pc: PcRecord, start: number) => {
    const m = resolveMaintenance(settings, pc);
    const dur = durations[pc.id] ?? FALLBACK_DUR;
    const updates = m.update.enabled || m.extraUpdaters?.enabled === true;
    const segs: PlanSeg[] = [];
    const cleanEnd = start + dur.cleanMin;
    segs.push({ kind: 'clean', from: start, to: cleanEnd });
    let jobEnd = cleanEnd;
    if (updates && dur.updateMin > 0) {
      jobEnd = cleanEnd + dur.updateMin;
      segs.push({ kind: 'update', from: cleanEnd, to: jobEnd });
    }
    let to = jobEnd;
    if (m.after.action !== 'none') {
      to = jobEnd + Math.max(0, m.after.delaySec) / 60;
      segs.push({ kind: 'after', from: jobEnd, to });
    }
    return { segs, jobEnd, to, dur, action: m.after.action };
  };

  if (s.mode === 'queue') {
    const free: number[] = Array(concurrency).fill(base);
    for (const pc of orderQueue(scheduled, s.zoneOrder)) {
      if (skipOccupied && occupied(pc.id)) {
        plan.skipped.push({ pcId: pc.id, reason: 'occupied' });
        continue;
      }
      free.sort((a, b) => a - b);
      const turn = free[0];
      if (isReservationWindowActive(pc.reservation, msAt(turn))) {
        plan.skipped.push({ pcId: pc.id, reason: 'reserved' });
        continue;
      }
      const segs: PlanSeg[] = [];
      if (turn > base) segs.push({ kind: 'queue', from: base, to: turn });
      if (wakeMin > 0) segs.push({ kind: 'wake', from: turn, to: turn + wakeMin });
      const slot = turn + wakeMin;
      const job = jobSegs(pc, slot);
      segs.push(...job.segs);
      free[0] = job.jobEnd;
      plan.rows.push({
        pcId: pc.id,
        zone: pc.zone,
        order: plan.rows.length + 1,
        slot,
        segs,
        from: segs[0].from,
        to: job.to,
        waitMin: turn - base,
        afterAction: job.action,
        dur: job.dur,
        risks: risksOf(pc),
      });
    }
  } else {
    const ordered = [...scheduled].sort((a, b) => a.id - b.id);
    for (const pc of ordered) {
      if (skipOccupied && occupied(pc.id)) {
        plan.skipped.push({ pcId: pc.id, reason: 'occupied' });
        continue;
      }
      const slot = base + (pc.id - 1) * stepMin;
      const segs: PlanSeg[] = [];
      if (wakeMin > 0) segs.push({ kind: 'wake', from: slot - wakeMin, to: slot });
      const job = jobSegs(pc, slot);
      segs.push(...job.segs);
      plan.rows.push({
        pcId: pc.id,
        zone: pc.zone,
        order: plan.rows.length + 1,
        slot,
        segs,
        from: segs[0].from,
        to: job.to,
        waitMin: 0,
        afterAction: job.action,
        dur: job.dur,
        risks: risksOf(pc),
      });
    }
  }

  if (plan.rows.length) {
    plan.end = Math.max(...plan.rows.map((r) => r.to));
    plan.maxWait = Math.max(...plan.rows.map((r) => r.waitMin));
    plan.peakUpdates = peakOverlap(plan.rows.flatMap((r) => r.segs.filter((g) => g.kind === 'update')));
  }
  return plan;
}

/** Moves a plan by whole days so that it sits next to `ref` (e.g. 23:50 vs 00:10 is 20 minutes apart, not 23 h). */
export function alignPlan(plan: SchedulePlan, ref: SchedulePlan): SchedulePlan {
  if (plan.base == null || ref.base == null) return plan;
  const diff = plan.base - ref.base;
  const shift = diff > 720 ? -1440 : diff < -720 ? 1440 : 0;
  if (!shift) return plan;
  const mv = (m: number) => m + shift;
  return {
    ...plan,
    base: mv(plan.base),
    end: plan.end == null ? null : mv(plan.end),
    rows: plan.rows.map((r) => ({
      ...r,
      slot: mv(r.slot),
      from: mv(r.from),
      to: mv(r.to),
      segs: r.segs.map((g) => ({ ...g, from: mv(g.from), to: mv(g.to) })),
    })),
  };
}

export type PlanWarning = 'parallel' | 'shutdown';

export interface PlanDiff {
  /** Anything a person would notice changed: rows, skips, end time */
  changed: boolean;
  endBefore: number | null;
  endAfter: number | null;
  /** Rounded minutes, negative = earlier */
  deltaMin: number | null;
  waitBefore: number;
  waitAfter: number;
  peakBefore: number;
  peakAfter: number;
  warnings: PlanWarning[];
}

const sameRow = (a: RowPlan, b: RowPlan) =>
  Math.round(a.from) === Math.round(b.from) && Math.round(a.to) === Math.round(b.to) && a.segs.length === b.segs.length;

export function comparePlans(before: SchedulePlan, after: SchedulePlan): PlanDiff {
  const beforeRows = new Map(before.rows.map((r) => [r.pcId, r]));
  const rowsChanged =
    before.rows.length !== after.rows.length ||
    after.rows.some((r) => {
      const b = beforeRows.get(r.pcId);
      return !b || !sameRow(b, r) || b.afterAction !== r.afterAction;
    });
  const skipKey = (p: SchedulePlan) =>
    p.skipped
      .map((x) => `${x.pcId}:${x.reason}`)
      .sort()
      .join(',');
  const deltaMin = before.end != null && after.end != null ? Math.round(after.end) - Math.round(before.end) : null;
  const warnings: PlanWarning[] = [];
  if (after.peakUpdates >= PARALLEL_WARN) warnings.push('parallel');
  if (after.rows.some((r) => r.afterAction === 'shutdown')) warnings.push('shutdown');
  return {
    changed: rowsChanged || skipKey(before) !== skipKey(after) || before.enabled !== after.enabled || deltaMin !== 0,
    endBefore: before.end,
    endAfter: after.end,
    deltaMin,
    waitBefore: before.maxWait,
    waitAfter: after.maxWait,
    peakBefore: before.peakUpdates,
    peakAfter: after.peakUpdates,
    warnings,
  };
}

/** Tick marks for a time axis: a "round" step so that at most `maxTicks` labels fit. */
export function timeTicks(lo: number, hi: number, maxTicks = 9): number[] {
  if (!(hi > lo)) return [];
  const steps = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360];
  const step = steps.find((st) => (hi - lo) / st <= maxTicks) ?? 720;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(t);
  return out;
}

/** Visible range of the timeline: both plans with a small margin on each side. */
export function timelineRange(plans: SchedulePlan[]): { lo: number; hi: number } | null {
  const rows = plans.flatMap((p) => p.rows);
  if (!rows.length) return null;
  const lo = Math.min(...rows.map((r) => r.from));
  const hi = Math.max(...rows.map((r) => r.to));
  const pad = Math.max(2, (hi - lo) * 0.03);
  return { lo: Math.floor(lo - pad), hi: Math.ceil(hi + pad) };
}
