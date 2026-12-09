/**
 * Pure logic of the PCs screen in "visual v2": the «execution wave» - which step every PC of a running maintenance
 * queue, agent rollout or bulk command is on, with counters and an ETA from the real pace.
 */
import type { AgentStatus, JobHistoryEntry, PcRuntime, StepId } from '@vade/protocol';
import type { ActionResult, AgentUpdateStatus, PcAction, QueueItemStateUi, QueueRunStatus } from '../../shared/api';

/** maintenanceQueue.ts: an offline PC gets this long to connect after Wake-on-LAN. */
export const WOL_WAIT_MIN = 3;
/** agentUpdater.ts: PCs updated at once. */
export const AGENT_UPDATE_CONCURRENCY = 4;
/** Estimate (not measured): download + sha256 check + service restart of one agent. */
export const AGENT_UPDATE_PER_PC_MIN = 1;

function onlineStatus(rt: PcRuntime | undefined): AgentStatus | null {
  return rt && rt.link === 'online' && rt.status ? rt.status : null;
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

/* A bulk command sent from the PCs screen, followed until every PC reached the expected state. */

/** Commands worth following on the hall: their effect shows up in the runtimes a while after the command. */
export const TRACKED_KINDS: ReadonlySet<PcAction> = new Set<PcAction>(['wake', 'test', 'sleep', 'hibernate', 'shutdown', 'restart']);

/**
 * How long to wait before a PC counts as failed. Wake: the queue's WoL limit. Power and restart: estimates with a margin
 * (Windows normally shuts down within a minute and boots in 1–2 min).
 */
export const TRACK_TIMEOUT_MS = { wake: WOL_WAIT_MIN * 60_000, power: 2 * 60_000, restart: 6 * 60_000 } as const;

export interface TrackedRun {
  id: string;
  action: PcAction;
  ids: number[];
  startedAtMs: number;
  /** Captured when the command was sent: the last finished job and when the agent process started */
  baseline: Record<number, { lastJobId: string | null; agentStartedAt: string | null }>;
  /** Command results; null while the command is being sent */
  results: Record<number, { ok: boolean; message: string }> | null;
}

export function startTrackedRun(action: PcAction, ids: number[], runtimes: Record<number, PcRuntime>, nowMs: number): TrackedRun {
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
