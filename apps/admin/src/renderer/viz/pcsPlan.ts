/**
 * Pure logic of the PCs screen in "visual v2".
 *
 *  A «map console»: what a bulk action will do to every selected PC (run / interrupt a player / wait / skip and why).
 *    The rules mirror what really happens in the main process and the agent:
 *      - hub.runOne(): every command except Wake-on-LAN needs an online agent; power commands fire after
 *        POWER_DELAY_SEC and are not refused on an occupied PC; maintenance and clean are refused on a reserved PC
 *        unless forced.
 *      - agent.startJob() / agent.quickClean(): refused with "occupied" while a player is at the PC (unless forced) and
 *        while the agent is busy with another task.
 *      - MaintenanceQueue: offline PCs get Wake-on-LAN, a PC with a player goes to the end of the queue once and is
 *        skipped if still occupied, reserved PCs and PCs that already run a job are skipped.
 *      - AgentUpdater: offline PCs and PCs on the same version are skipped, 4 PCs at a time.
 *    Out-of-service (repair) PCs are left alone by default; the admin can include them.
 *
 *  B «execution wave»: which step every PC of a running maintenance queue, agent rollout or a bulk command sent from
 *    the preview is on, with counters and an ETA from the real pace.
 */
import { resolvePcReservation, type AgentStatus, type JobHistoryEntry, type PcRecord, type PcRuntime, type StepId } from '@vade/protocol';
import type { ActionResult, AgentUpdateStatus, PcAction, QueueItemStateUi, QueueRunStatus } from '../../shared/api';

/* ------------------------------------------------------------------ */
/* Kinds and their rules                                               */
/* ------------------------------------------------------------------ */

export type BulkKind = 'wake' | 'test' | 'clean-logins' | 'cancel' | 'sleep' | 'hibernate' | 'restart' | 'shutdown' | 'queue' | 'agent-update';
/** Kinds sent straight to the PCs with api.runAction (the others open their own dialog next). */
export type DirectKind = Extract<BulkKind, PcAction>;

export const BULK_KINDS: readonly BulkKind[] = ['wake', 'test', 'clean-logins', 'cancel', 'sleep', 'hibernate', 'restart', 'shutdown', 'queue', 'agent-update'];

export function isDirectKind(kind: BulkKind): kind is DirectKind {
  return kind !== 'queue' && kind !== 'agent-update';
}

/**
 * What happens to a PC with a player on it:
 *  none      - nothing that touches the player
 *  refuse    - the agent refuses (code "occupied") unless the admin forces it
 *  interrupt - the command runs anyway and interrupts the player
 *  requeue   - the maintenance queue moves the PC to the end once, then skips it
 */
export type OccupiedPolicy = 'none' | 'refuse' | 'interrupt' | 'requeue';

export const OCCUPIED_POLICY: Record<BulkKind, OccupiedPolicy> = {
  wake: 'none',
  test: 'refuse',
  'clean-logins': 'refuse',
  cancel: 'none',
  sleep: 'interrupt',
  hibernate: 'interrupt',
  restart: 'interrupt',
  shutdown: 'interrupt',
  queue: 'requeue',
  'agent-update': 'none',
};

/** Default of the "occupied PCs too" switch: power commands kept them before (with a warning), maintenance and clean did not. */
export function defaultIncludeOccupied(kind: BulkKind): boolean {
  return OCCUPIED_POLICY[kind] === 'interrupt';
}

/** Kinds that leave PCs marked "out of service" alone unless included. Cancelling a job or updating the agent does not get in the way of a repair. */
export const REPAIR_SKIPS: Record<BulkKind, boolean> = {
  wake: true,
  test: true,
  'clean-logins': true,
  cancel: false,
  sleep: true,
  hibernate: true,
  restart: true,
  shutdown: true,
  queue: true,
  'agent-update': false,
};

/** hub.ts: power commands are scheduled on the agent this many seconds after they arrive. */
export const POWER_DELAY_SEC = 3;
/** maintenanceQueue.ts: an offline PC gets this long to connect after Wake-on-LAN. */
export const WOL_WAIT_MIN = 3;
/** agentUpdater.ts: PCs updated at once. */
export const AGENT_UPDATE_CONCURRENCY = 4;
/** Estimate (not measured): download + sha256 check + service restart of one agent. */
export const AGENT_UPDATE_PER_PC_MIN = 1;

/* ------------------------------------------------------------------ */
/* A: plan of a bulk action                                            */
/* ------------------------------------------------------------------ */

export type SkipReason = 'offline' | 'asleep' | 'repair' | 'alreadyOn' | 'alreadyPending' | 'occupied' | 'reserved' | 'busy' | 'noJob' | 'upToDate';

export const SKIP_REASONS: readonly SkipReason[] = ['offline', 'asleep', 'repair', 'alreadyOn', 'alreadyPending', 'occupied', 'reserved', 'busy', 'noJob', 'upToDate'];

/** run = the action happens; interrupt = it happens and a player is on the PC; later = queue puts it last; skip = untouched. */
export type PcFate = 'run' | 'interrupt' | 'later' | 'skip';

export interface PcPlanRow {
  id: number;
  fate: PcFate;
  reason?: SkipReason;
  /** The PC is off: it gets Wake-on-LAN first */
  viaWol?: boolean;
  /** A maintenance job runs on the PC right now and the power command will stop it */
  stopsJob?: boolean;
  /** Runs only because the admin forced it (occupied / reserved) */
  forced?: boolean;
  /** 1-based position in the maintenance queue */
  order?: number;
}

export interface PlanOptions {
  /** Occupied PCs too: forced for "refuse" kinds, kept for "interrupt" kinds */
  includeOccupied: boolean;
  /** PCs marked "out of service" too */
  includeRepair: boolean;
  /** Agent version shipped with the admin app; null when unknown */
  bundledVersion?: string | null;
  /** settings.schedule.zoneOrder (queue order) */
  zoneOrder?: string[];
  nowMs?: number;
}

export interface BulkPlan {
  kind: BulkKind;
  /** One row per selected PC: by id, or in queue order for the queue */
  rows: PcPlanRow[];
  /** Ids handed to the execute path (queue: in queue order; agent update: the whole selection, its dialog decides) */
  targetIds: number[];
  /** PCs the action changes (run + interrupt + later), by id */
  affectedIds: number[];
  interruptIds: number[];
  laterIds: number[];
  wolIds: number[];
  jobStopIds: number[];
  skipped: Partial<Record<SkipReason, number[]>>;
  skippedIds: number[];
  /** Pass force: true to the execute path */
  force: boolean;
  /** Selected PCs with a player on them */
  occupiedIds: number[];
  /** Selected PCs that are reserved now (renderer view: manual reservations; tournaments are checked by the main process) */
  reservedIds: number[];
  /** Selected PCs marked "out of service" */
  repairIds: number[];
}

function onlineStatus(rt: PcRuntime | undefined): AgentStatus | null {
  return rt && rt.link === 'online' && rt.status ? rt.status : null;
}

function agentBusy(s: AgentStatus): boolean {
  return !!s.job || s.state !== 'idle';
}

function planRow(kind: BulkKind, pc: PcRecord, rt: PcRuntime | undefined, opts: PlanOptions, reserved: boolean): PcPlanRow {
  const id = pc.id;
  const s = onlineStatus(rt);
  const skip = (reason: SkipReason): PcPlanRow => ({ id, fate: 'skip', reason });
  const offline: SkipReason = rt?.sleeping ? 'asleep' : 'offline';
  if (REPAIR_SKIPS[kind] && pc.serviceNote?.outOfService && !opts.includeRepair) return skip('repair');

  if (kind === 'wake') return s ? skip('alreadyOn') : { id, fate: 'run', viaWol: true };
  if (kind === 'queue') {
    if (reserved) return skip('reserved');
    if (!s) return { id, fate: 'run', viaWol: true };
    if (s.job) return skip('busy');
    if (s.occupancy === 'occupied') return { id, fate: 'later' };
    return { id, fate: 'run' };
  }
  if (!s) return skip(offline);
  if (kind === 'agent-update') {
    if (opts.bundledVersion && rt?.info?.version === opts.bundledVersion) return skip('upToDate');
    if (agentBusy(s)) return skip('busy');
    return { id, fate: 'run' };
  }
  if (kind === 'cancel') return s.job ? { id, fate: 'run' } : skip('noJob');
  if (kind === 'test' || kind === 'clean-logins') {
    if (agentBusy(s)) return skip('busy');
    const occupied = s.occupancy === 'occupied';
    if (occupied || reserved) {
      if (!opts.includeOccupied) return skip(occupied ? 'occupied' : 'reserved');
      return { id, fate: occupied ? 'interrupt' : 'run', forced: true };
    }
    return { id, fate: 'run' };
  }
  // sleep / hibernate / restart / shutdown
  if (s.state === 'powering' || s.pendingPower?.action === kind) return skip('alreadyPending');
  const stopsJob = !!s.job;
  if (s.occupancy === 'occupied') return opts.includeOccupied ? { id, fate: 'interrupt', stopsJob } : skip('occupied');
  return { id, fate: 'run', stopsJob };
}

/** Queue order (protocol orderQueue): zones in zoneOrder first, then the rest; by PC number inside a zone. */
function queueOrder(pcs: PcRecord[], zoneOrder: string[]): PcRecord[] {
  const rank = (zone: string) => {
    const i = zoneOrder.findIndex((z) => z.toLowerCase() === zone.toLowerCase());
    return i < 0 ? zoneOrder.length : i;
  };
  return [...pcs].sort((a, b) => rank(a.zone) - rank(b.zone) || a.id - b.id);
}

export function planBulk(kind: BulkKind, selected: PcRecord[], runtimes: Record<number, PcRuntime>, opts: PlanOptions): BulkPlan {
  const nowMs = opts.nowMs ?? Date.now();
  const sorted = kind === 'queue' ? queueOrder(selected, opts.zoneOrder ?? []) : [...selected].sort((a, b) => a.id - b.id);
  const reservedIds: number[] = [];
  const occupiedIds: number[] = [];
  const repairIds: number[] = [];
  const rows = sorted.map((pc) => {
    const rt = runtimes[pc.id];
    const reserved = resolvePcReservation(pc, { nowMs }).active;
    if (reserved) reservedIds.push(pc.id);
    if (onlineStatus(rt)?.occupancy === 'occupied') occupiedIds.push(pc.id);
    if (pc.serviceNote?.outOfService) repairIds.push(pc.id);
    return planRow(kind, pc, rt, opts, reserved);
  });
  let n = 0;
  if (kind === 'queue') for (const r of rows) if (r.fate !== 'skip') r.order = ++n;

  const ids = (pred: (r: PcPlanRow) => boolean) => rows.filter(pred).map((r) => r.id);
  const byId = (xs: number[]) => [...xs].sort((a, b) => a - b);
  const skipped: Partial<Record<SkipReason, number[]>> = {};
  for (const r of rows) if (r.fate === 'skip' && r.reason) (skipped[r.reason] ??= []).push(r.id);
  for (const k of Object.keys(skipped) as SkipReason[]) skipped[k] = byId(skipped[k]!);

  const affectedIds = byId(ids((r) => r.fate !== 'skip'));
  const targetIds =
    kind === 'agent-update' ? byId(selected.map((p) => p.id)) : kind === 'queue' ? ids((r) => r.fate !== 'skip') : affectedIds;
  return {
    kind,
    rows,
    targetIds,
    affectedIds,
    interruptIds: byId(ids((r) => r.fate === 'interrupt')),
    laterIds: byId(ids((r) => r.fate === 'later')),
    wolIds: byId(ids((r) => !!r.viaWol)),
    jobStopIds: byId(ids((r) => !!r.stopsJob && r.fate !== 'skip')),
    skipped,
    skippedIds: byId(ids((r) => r.fate === 'skip')),
    force: OCCUPIED_POLICY[kind] === 'refuse' && rows.some((r) => r.forced),
    occupiedIds: byId(occupiedIds),
    reservedIds: byId(reservedIds),
    repairIds: byId(repairIds),
  };
}

/** [1,2,3,5,7,8] -> "1–3, 5, 7, 8" (runs of three or more collapse into a range). */
export function formatIdList(ids: number[]): string {
  const xs = [...new Set(ids)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < xs.length; ) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
    if (j - i >= 2) parts.push(`${xs[i]}–${xs[j]}`);
    else for (let k = i; k <= j; k++) parts.push(String(xs[k]));
    i = j + 1;
  }
  return parts.join(', ');
}

/* ------------------------------------------------------------------ */
/* Time estimates                                                      */
/* ------------------------------------------------------------------ */

export interface JobStats {
  /** Median duration of recent finished maintenance jobs (seconds), null without history */
  medianSec: number | null;
  samples: number;
}

/** Median of the last `limit` finished (not cancelled) maintenance jobs in history. */
export function jobStats(history: JobHistoryEntry[], limit = 30): JobStats {
  const xs = history
    .filter((h) => h.result !== 'cancelled' && h.durationSec > 0)
    .sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt))
    .slice(0, limit)
    .map((h) => h.durationSec)
    .sort((a, b) => a - b);
  if (!xs.length) return { medianSec: null, samples: 0 };
  const mid = Math.floor(xs.length / 2);
  return { medianSec: xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2, samples: xs.length };
}

/**
 * Where a "how long" figure comes from:
 *  instant / quickClean / powerDelay / restart / wol - fixed facts of the code plus a labelled estimate
 *  history   - median of real maintenance jobs
 *  noHistory - maintenance without history: unknown
 *  agentUpdate - AGENT_UPDATE_CONCURRENCY at a time, AGENT_UPDATE_PER_PC_MIN each (estimate)
 */
export type EtaBasis = 'instant' | 'quickClean' | 'powerDelay' | 'restart' | 'wol' | 'history' | 'noHistory' | 'agentUpdate';

export interface BulkEta {
  basis: EtaBasis;
  minutes?: number;
  perPcMin?: number;
  concurrency?: number;
  samples?: number;
}

const toMin = (sec: number) => Math.max(1, Math.round(sec / 60));

export function estimateBulk(kind: BulkKind, count: number, stats: JobStats, concurrency: number): BulkEta {
  switch (kind) {
    case 'cancel':
      return { basis: 'instant' };
    case 'clean-logins':
      return { basis: 'quickClean' };
    case 'sleep':
    case 'hibernate':
    case 'shutdown':
      return { basis: 'powerDelay' };
    case 'restart':
      return { basis: 'restart' };
    case 'wake':
      return { basis: 'wol' };
    case 'agent-update': {
      const c = AGENT_UPDATE_CONCURRENCY;
      return { basis: 'agentUpdate', concurrency: c, minutes: Math.max(1, Math.ceil(Math.max(1, count) / c) * AGENT_UPDATE_PER_PC_MIN) };
    }
    case 'test':
      // Sent to every PC at once: the whole batch takes about as long as one job.
      return stats.medianSec ? { basis: 'history', minutes: toMin(stats.medianSec), perPcMin: toMin(stats.medianSec), samples: stats.samples } : { basis: 'noHistory' };
    case 'queue': {
      const c = Math.max(1, Math.round(concurrency) || 1);
      if (!stats.medianSec) return { basis: 'noHistory', concurrency: c };
      const per = toMin(stats.medianSec);
      return { basis: 'history', minutes: Math.ceil(Math.max(1, count) / c) * per, perPcMin: per, concurrency: c, samples: stats.samples };
    }
  }
}

/* ------------------------------------------------------------------ */
/* B: execution wave                                                   */
/* ------------------------------------------------------------------ */

export type WaveStep = 'waiting' | 'waking' | 'starting' | 'cleaning' | 'updating' | 'powering' | 'restarting' | 'done' | 'error' | 'skipped' | 'cancelled';

export const WAVE_STEPS: readonly WaveStep[] = ['waiting', 'waking', 'starting', 'cleaning', 'updating', 'powering', 'restarting', 'done', 'error', 'skipped', 'cancelled'];

const FINISHED: ReadonlySet<WaveStep> = new Set<WaveStep>(['done', 'error', 'skipped', 'cancelled']);

export function isFinishedStep(step: WaveStep): boolean {
  return FINISHED.has(step);
}

export type WaveNote = 'timeoutWake' | 'timeoutPower' | 'timeoutRestart' | 'lost' | 'sendFailed' | 'jobErrors';

export interface WavePc {
  id: number;
  step: WaveStep;
  /** Download progress of the game being updated (0..100) */
  pct: number | null;
  /** Maintenance step that runs now */
  stepId?: StepId;
  /** Text from the main process (queue / rollout / command result) */
  message?: string;
  note?: WaveNote;
  /** Error count of a finished job (note jobErrors) */
  errors?: number;
}

export type EtaKind = 'pace' | 'history' | 'estimate';

export interface WaveState {
  pcs: WavePc[];
  counts: Record<WaveStep, number>;
  total: number;
  finished: number;
  active: boolean;
  startedAtMs: number;
  etaSec: number | null;
  etaKind: EtaKind | null;
  /** Mean download % of the PCs that update a game now */
  avgPct: number | null;
}

const UPDATE_STEPS: ReadonlySet<StepId> = new Set<StepId>(['update', 'extraUpdaters']);

/** Step of a PC whose agent is online and was asked to run maintenance. */
export function workStep(rt: PcRuntime | undefined): Pick<WavePc, 'step' | 'pct' | 'stepId'> {
  const s = onlineStatus(rt);
  if (!s) return { step: 'waking', pct: null };
  const job = s.job;
  const stepId = job?.steps.find((x) => x.status === 'running')?.id;
  const pct = job?.progress ? Math.round(Math.min(100, Math.max(0, job.progress.pct))) : null;
  if (stepId === 'after') return { step: 'powering', pct: null, stepId };
  if ((stepId && UPDATE_STEPS.has(stepId)) || s.state === 'updating' || s.state === 'steam-login' || pct != null) return { step: 'updating', pct, stepId };
  if (job || s.state === 'cleaning') return { step: 'cleaning', pct: null, stepId };
  return { step: 'starting', pct: null };
}

const ITEM_STEP: Record<Exclude<QueueItemStateUi, 'running'>, WaveStep> = {
  queued: 'waiting',
  done: 'done',
  failed: 'error',
  skipped: 'skipped',
  cancelled: 'cancelled',
};

function summarize(pcs: WavePc[], startedAtMs: number, eta: { etaSec: number | null; etaKind: EtaKind | null }): WaveState {
  const counts = Object.fromEntries(WAVE_STEPS.map((s) => [s, 0])) as Record<WaveStep, number>;
  for (const p of pcs) counts[p.step]++;
  const finished = pcs.filter((p) => isFinishedStep(p.step)).length;
  const pcts = pcs.filter((p) => p.step === 'updating' && p.pct != null).map((p) => p.pct!);
  return {
    pcs,
    counts,
    total: pcs.length,
    finished,
    active: finished < pcs.length,
    startedAtMs,
    ...eta,
    avgPct: pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
  };
}

/**
 * Remaining time: from the pace so far (finished jobs per elapsed time) once a PC has done real work,
 * before that from `fallbackPerPcSec` (history median or an estimate) and the number of PCs run at once.
 */
export function waveEta(
  pcs: WavePc[],
  startedAtMs: number,
  nowMs: number,
  concurrency: number,
  fallback: { perPcSec: number | null; kind: EtaKind },
): { etaSec: number | null; etaKind: EtaKind | null } {
  const remaining = pcs.filter((p) => !isFinishedStep(p.step)).length;
  if (!remaining) return { etaSec: null, etaKind: null };
  const worked = pcs.filter((p) => p.step === 'done' || p.step === 'error').length;
  const elapsedSec = Math.max(0, (nowMs - startedAtMs) / 1000);
  if (worked > 0 && elapsedSec > 0) return { etaSec: Math.round((elapsedSec / worked) * remaining), etaKind: 'pace' };
  if (fallback.perPcSec) return { etaSec: Math.round(Math.ceil(remaining / Math.max(1, concurrency)) * fallback.perPcSec), etaKind: fallback.kind };
  return { etaSec: null, etaKind: null };
}

export function queueWave(s: QueueRunStatus, runtimes: Record<number, PcRuntime>, nowMs: number, stats: JobStats): WaveState {
  const pcs = s.items.map((i): WavePc => {
    const base = { id: i.pcId, message: i.message || undefined };
    if (i.state !== 'running') return { ...base, step: ITEM_STEP[i.state], pct: null };
    return { ...base, ...workStep(runtimes[i.pcId]) };
  });
  const startedAtMs = Date.parse(s.startedAt) || nowMs;
  const eta = s.active ? waveEta(pcs, startedAtMs, nowMs, s.concurrency, { perPcSec: stats.medianSec, kind: 'history' }) : { etaSec: null, etaKind: null };
  return { ...summarize(pcs, startedAtMs, eta), active: s.active };
}

export function agentUpdateWave(s: AgentUpdateStatus, runtimes: Record<number, PcRuntime>, nowMs: number): WaveState {
  const pcs = s.items.map((i): WavePc => {
    const base = { id: i.pcId, message: i.message || undefined };
    if (i.state !== 'running') return { ...base, step: ITEM_STEP[i.state], pct: null };
    return { ...base, step: onlineStatus(runtimes[i.pcId]) ? 'updating' : 'restarting', pct: null };
  });
  const startedAtMs = Date.parse(s.startedAt) || nowMs;
  const eta = s.active
    ? waveEta(pcs, startedAtMs, nowMs, AGENT_UPDATE_CONCURRENCY, { perPcSec: AGENT_UPDATE_PER_PC_MIN * 60, kind: 'estimate' })
    : { etaSec: null, etaKind: null };
  return { ...summarize(pcs, startedAtMs, eta), active: s.active };
}

/* A bulk command sent from the preview, followed until every PC reached the expected state. */

/** Commands worth following on the hall: their effect shows up in the runtimes a while after the command. */
export const TRACKED_KINDS: ReadonlySet<DirectKind> = new Set<DirectKind>(['wake', 'test', 'sleep', 'hibernate', 'shutdown', 'restart']);

/**
 * How long to wait before a PC counts as failed. Wake: the queue's WoL limit. Power and restart: estimates with a margin
 * (Windows normally shuts down within a minute and boots in 1–2 min).
 */
export const TRACK_TIMEOUT_MS = { wake: WOL_WAIT_MIN * 60_000, power: 2 * 60_000, restart: 6 * 60_000 } as const;

export interface TrackedRun {
  id: string;
  action: DirectKind;
  ids: number[];
  startedAtMs: number;
  /** Captured when the command was sent: the last finished job and when the agent process started */
  baseline: Record<number, { lastJobId: string | null; agentStartedAt: string | null }>;
  /** Command results; null while the command is being sent */
  results: Record<number, { ok: boolean; message: string }> | null;
}

export function startTrackedRun(action: DirectKind, ids: number[], runtimes: Record<number, PcRuntime>, nowMs: number): TrackedRun {
  const baseline: TrackedRun['baseline'] = {};
  for (const id of ids) {
    const rt = runtimes[id];
    baseline[id] = { lastJobId: rt?.status?.lastJob?.id ?? null, agentStartedAt: rt?.info?.startedAt ?? null };
  }
  return { id: `${action}:${nowMs}`, action, ids: [...ids].sort((a, b) => a - b), startedAtMs: nowMs, baseline, results: null };
}

/** null = the call itself failed: every PC counts as not sent. */
export function withResults(run: TrackedRun, res: ActionResult[] | null): TrackedRun {
  const results: NonNullable<TrackedRun['results']> = {};
  for (const id of run.ids) results[id] = { ok: false, message: '' };
  for (const r of res ?? []) results[r.pcId] = { ok: r.ok, message: r.ok ? '' : r.message };
  return { ...run, results };
}

function trackedPc(run: TrackedRun, id: number, rt: PcRuntime | undefined, nowMs: number): WavePc {
  const r = run.results?.[id];
  if (r && !r.ok) return { id, step: 'error', pct: null, ...(r.message ? { message: r.message } : { note: 'sendFailed' }) };
  const s = onlineStatus(rt);
  const age = nowMs - run.startedAtMs;
  switch (run.action) {
    case 'wake':
      if (s) return { id, step: 'done', pct: null };
      return age > TRACK_TIMEOUT_MS.wake ? { id, step: 'error', pct: null, note: 'timeoutWake' } : { id, step: 'waking', pct: null };
    case 'sleep':
    case 'hibernate':
    case 'shutdown':
      if (!s) return { id, step: 'done', pct: null };
      return age > TRACK_TIMEOUT_MS.power ? { id, step: 'error', pct: null, note: 'timeoutPower' } : { id, step: 'powering', pct: null };
    case 'restart': {
      const base = run.baseline[id]?.agentStartedAt ?? null;
      if (s && rt?.info?.startedAt && rt.info.startedAt !== base) return { id, step: 'done', pct: null };
      if (age > TRACK_TIMEOUT_MS.restart) return { id, step: 'error', pct: null, note: 'timeoutRestart' };
      return { id, step: s ? 'powering' : 'restarting', pct: null };
    }
    case 'test': {
      if (!s) return { id, step: 'error', pct: null, note: 'lost' };
      if (s.job) return { id, ...workStep(rt) };
      const last = s.lastJob;
      if (last && last.id !== (run.baseline[id]?.lastJobId ?? null) && last.finishedAt) {
        if (last.result === 'errors') return { id, step: 'error', pct: null, note: 'jobErrors', errors: last.errors };
        if (last.result === 'cancelled') return { id, step: 'cancelled', pct: null };
        return { id, step: 'done', pct: null };
      }
      return { id, step: r ? 'starting' : 'waiting', pct: null };
    }
    default:
      return { id, step: r?.ok ? 'done' : 'waiting', pct: null };
  }
}

export function trackedWave(run: TrackedRun, runtimes: Record<number, PcRuntime>, nowMs: number, stats: JobStats): WaveState {
  const pcs = run.ids.map((id) => trackedPc(run, id, runtimes[id], nowMs));
  const eta =
    run.action === 'test'
      ? waveEta(pcs, run.startedAtMs, nowMs, run.ids.length, { perPcSec: stats.medianSec, kind: 'history' })
      : { etaSec: null, etaKind: null };
  return summarize(pcs, run.startedAtMs, eta);
}

/** 75 -> "1:15", 3725 -> "1:02:05" */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
