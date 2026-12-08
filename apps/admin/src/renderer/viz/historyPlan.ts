/**
 * "Night on the map" (History, visual v2): pure rules that turn the stored job history into maintenance runs,
 * one outcome per PC and a per-PC timeline. No React, no IPC: HistoryViz feeds in what the admin app already has
 * (history.json entries, the PCs, and optionally each PC's status.lastJob, its in-memory log and the last queue run).
 *
 * Outcome rules (from the real data model):
 *  - err:  the job finished with result "errors" (job.errors > 0, a game failed or a step failed);
 *  - warn: the job was cancelled, or (full job known) a game was skipped for "No subscription"
 *          or a step was skipped without the job being cancelled;
 *  - ok:   everything else that finished;
 *  - skip: the PC was expected in the run (night schedule on for it, or the maintenance queue had it) but left no job;
 *          the reason comes from the agent log ("Skipped: PC is occupied ..."), the queue item, or the Wake-on-LAN log;
 *  - none: not part of this run (TV box, excluded from the night schedule, not picked for a manual run).
 */
import {
  STEP_TITLES,
  type AppUpdateStatus,
  type JobHistoryEntry,
  type JobMode,
  type JobResult,
  type JobState,
  type PcRecord,
  type StepId,
  type StepStatus,
} from '@vade/protocol';
import type { QueueRunStatus, UiLogLine } from '../../shared/api';

/** Jobs further apart than this belong to different runs. */
export const RUN_GAP_MS = 3 * 3600_000;
/** How many runs the strip shows. */
export const RUN_STRIP_SIZE = 7;
/** A Wake-on-LAN line this long before a job start belongs to that job. */
const WAKE_LOOKBACK_MS = 45 * 60_000;
/** Skip evidence (occupied / Wake-on-LAN) is searched this far around a run. */
const SKIP_WINDOW_MS = 90 * 60_000;
/** The agent scheduler writes this (English) prefix when a night slot is skipped because of a player. */
const OCCUPIED_PREFIX = 'Skipped: PC is occupied by a player';
const WOL_RE = /Wake-on-LAN|^WoL:/;
const MARKER_RE = /^\[(\d+)\/(\d+)\]\s+(.+)$/;

export const CLEAN_STEPS: readonly StepId[] = ['closeSteam', 'cleanTemp', 'steamLogins', 'steamCache', 'userdata', 'workshop'];

export type RunScope = 'scheduled' | 'all';

export interface MaintenanceRun {
  /** Stable id: the first job of the run */
  key: string;
  startMs: number;
  endMs: number;
  startedAt: string;
  finishedAt: string;
  /** Oldest first */
  entries: JobHistoryEntry[];
  modes: JobMode[];
  /** Contains at least one night (scheduled) job */
  scheduled: boolean;
}

export type JobOutcome = 'ok' | 'warn' | 'err';
export type WarnReason = 'cancelled' | 'noSubscription' | 'stepSkipped';
export type PcOutcome = JobOutcome | 'skip' | 'none';
export type SkipReason = 'occupied' | 'queue' | 'wolSent' | 'wolFailed' | 'unknown';
export type NoneReason = 'excluded' | 'display' | 'notInRun' | 'inProgress';

export interface PcRunState {
  pcId: number;
  outcome: PcOutcome;
  /** This PC's jobs in the run, oldest first */
  entries: JobHistoryEntry[];
  warnReasons: WarnReason[];
  skipReason?: SkipReason;
  /** Raw text from the agent log or the queue (data, shown as is) */
  detail?: string;
  /** When the skip evidence was written */
  detailAt?: string;
  noneReason?: NoneReason;
}

export interface RunCounts {
  ok: number;
  warn: number;
  err: number;
  skip: number;
  /** ok + warn + err + skip */
  total: number;
  /** Skipped because a player was at the PC (agent log evidence) */
  occupied: number;
  /** Sum of updated games over every job of the run */
  updatedApps: number;
  jobs: number;
}

export interface RunEvaluation {
  states: Record<number, PcRunState>;
  counts: RunCounts;
}

export interface RunExtras {
  /** status.lastJob per PC: full steps and games, valid only for the PC's newest job */
  lastJobs?: Record<number, JobState | null | undefined>;
  /** Admin-app log buffer per PC (agent lines + admin lines) */
  logs?: Record<number, UiLogLine[] | undefined>;
  /** The last maintenance queue run (kept in memory by the admin app) */
  queue?: QueueRunStatus | null;
  /** PCs that report themselves as TV boxes at runtime */
  displayIds?: readonly number[];
}

const toMs = (iso: string | undefined): number => {
  const v = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(v) ? v : Number.NaN;
};

function startOf(e: JobHistoryEntry): number {
  const s = toMs(e.startedAt);
  return Number.isFinite(s) ? s : toMs(e.finishedAt);
}

function endOf(e: JobHistoryEntry): number {
  const f = toMs(e.finishedAt);
  return Number.isFinite(f) ? f : startOf(e);
}

/**
 * Splits the history into runs: jobs sorted by start; a new run begins when a job starts more than `gapMs`
 * after everything before it has finished. `scheduled` keeps night jobs only. Newest run first.
 */
export function groupRuns(entries: readonly JobHistoryEntry[], scope: RunScope, gapMs = RUN_GAP_MS): MaintenanceRun[] {
  const list = entries
    .filter((e) => (scope === 'all' || e.mode === 'scheduled') && Number.isFinite(startOf(e)))
    .sort((a, b) => startOf(a) - startOf(b) || a.pcId - b.pcId);
  const runs: MaintenanceRun[] = [];
  let cur: MaintenanceRun | null = null;
  for (const e of list) {
    const s = startOf(e);
    const f = endOf(e);
    if (!cur || s - cur.endMs > gapMs) {
      cur = {
        key: `${e.pcId}:${e.id}`,
        startMs: s,
        endMs: f,
        startedAt: e.startedAt,
        finishedAt: e.finishedAt || e.startedAt,
        entries: [],
        modes: [],
        scheduled: false,
      };
      runs.push(cur);
    }
    cur.entries.push(e);
    if (f > cur.endMs) {
      cur.endMs = f;
      cur.finishedAt = e.finishedAt || e.startedAt;
    }
    if (!cur.modes.includes(e.mode)) cur.modes.push(e.mode);
    if (e.mode === 'scheduled') cur.scheduled = true;
  }
  return runs.reverse();
}

/** The full JobState only when it is this very job. */
function fullJob(entry: JobHistoryEntry, job: JobState | null | undefined): JobState | null {
  return job && job.id === entry.id ? job : null;
}

/** Outcome of one finished job (see the rules at the top of the file). */
export function jobOutcome(entry: JobHistoryEntry, job?: JobState | null): { outcome: JobOutcome; reasons: WarnReason[] } {
  const full = fullJob(entry, job);
  if (entry.result === 'errors' || entry.errors > 0 || entry.errorApps.length > 0) return { outcome: 'err', reasons: [] };
  if (full && (full.steps.some((s) => s.status === 'error') || full.apps.some((a) => a.status === 'error' || a.status === 'login_error'))) {
    return { outcome: 'err', reasons: [] };
  }
  const reasons: WarnReason[] = [];
  if (entry.result === 'cancelled') reasons.push('cancelled');
  if (full) {
    if (full.apps.some((a) => a.status === 'skipped_no_subscription')) reasons.push('noSubscription');
    if (entry.result !== 'cancelled' && full.steps.some((s) => s.status === 'skipped')) reasons.push('stepSkipped');
  }
  return { outcome: reasons.length > 0 ? 'warn' : 'ok', reasons };
}

export interface SkipEvidence {
  reason: 'occupied' | 'wolSent' | 'wolFailed';
  at: string;
  detail?: string;
}

function occupiedDetail(msg: string): string | undefined {
  const rest = msg.slice(OCCUPIED_PREFIX.length).trim();
  if (!rest.startsWith('(')) return undefined;
  const end = rest.indexOf('). ');
  const inner = end > 0 ? rest.slice(1, end) : rest.slice(1).replace(/\)\.?$/, '');
  return inner.trim() || undefined;
}

/** Why a PC left no job between fromMs and toMs: a player at the PC beats a Wake-on-LAN line. */
export function skipEvidence(lines: readonly UiLogLine[] | undefined, fromMs: number, toMs: number): SkipEvidence | null {
  if (!lines?.length) return null;
  let wol: UiLogLine | null = null;
  for (const l of lines) {
    const t = Date.parse(l.ts);
    if (!Number.isFinite(t) || t < fromMs || t > toMs) continue;
    if (!l.admin && l.msg.startsWith(OCCUPIED_PREFIX)) return { reason: 'occupied', at: l.ts, detail: occupiedDetail(l.msg) };
    if (l.admin && WOL_RE.test(l.msg)) wol = l;
  }
  if (!wol) return null;
  return { reason: wol.level === 'error' ? 'wolFailed' : 'wolSent', at: wol.ts };
}

/** The queue run that belongs to this maintenance run, if the admin app still has it in memory. */
function queueOf(run: MaintenanceRun, queue: QueueRunStatus | null | undefined): QueueRunStatus | null {
  if (!queue) return null;
  const s = toMs(queue.startedAt);
  if (!Number.isFinite(s)) return null;
  return s >= run.startMs - 2 * 3600_000 && s <= run.endMs ? queue : null;
}

/** One state per PC (every known PC and every PC that ran) plus the run's counts. */
export function evaluateRun(run: MaintenanceRun, pcs: readonly PcRecord[], extras: RunExtras = {}): RunEvaluation {
  const byPc = new Map<number, JobHistoryEntry[]>();
  for (const e of run.entries) {
    const list = byPc.get(e.pcId);
    if (list) list.push(e);
    else byPc.set(e.pcId, [e]);
  }
  const queue = queueOf(run, extras.queue);
  const queueItems = new Map((queue?.items ?? []).map((i) => [i.pcId, i]));
  const pcById = new Map(pcs.map((p) => [p.id, p]));
  const displayIds = new Set(extras.displayIds ?? []);
  const ids = [...new Set([...pcs.map((p) => p.id), ...byPc.keys()])].sort((a, b) => a - b);
  const winFrom = run.startMs - SKIP_WINDOW_MS;
  const winTo = run.endMs + SKIP_WINDOW_MS;

  const states: Record<number, PcRunState> = {};
  const counts: RunCounts = { ok: 0, warn: 0, err: 0, skip: 0, total: 0, occupied: 0, updatedApps: 0, jobs: run.entries.length };
  for (const e of run.entries) counts.updatedApps += e.updatedApps;

  const skipped = (pcId: number, fallback?: { reason: SkipReason; detail?: string }): PcRunState => {
    const ev = skipEvidence(extras.logs?.[pcId], winFrom, winTo);
    if (ev?.reason === 'occupied') return { pcId, outcome: 'skip', entries: [], warnReasons: [], skipReason: 'occupied', detail: ev.detail, detailAt: ev.at };
    if (fallback) return { pcId, outcome: 'skip', entries: [], warnReasons: [], skipReason: fallback.reason, detail: fallback.detail };
    if (ev) return { pcId, outcome: 'skip', entries: [], warnReasons: [], skipReason: ev.reason, detailAt: ev.at };
    return { pcId, outcome: 'skip', entries: [], warnReasons: [], skipReason: 'unknown' };
  };
  const none = (pcId: number, noneReason: NoneReason): PcRunState => ({ pcId, outcome: 'none', entries: [], warnReasons: [], noneReason });

  for (const id of ids) {
    const entries = byPc.get(id);
    const pc = pcById.get(id);
    let state: PcRunState;
    if (entries?.length) {
      const last = entries[entries.length - 1];
      const { outcome, reasons } = jobOutcome(last, extras.lastJobs?.[id]);
      state = { pcId: id, outcome, entries, warnReasons: reasons };
    } else {
      const item = queueItems.get(id);
      if (pc?.role === 'display' || displayIds.has(id)) state = none(id, 'display');
      else if (item && (item.state === 'queued' || item.state === 'running')) state = none(id, 'inProgress');
      else if (item && item.state !== 'done') state = skipped(id, { reason: 'queue', detail: item.message });
      else if (run.scheduled && pc && pc.overrides?.scheduleEnabled !== false) state = skipped(id);
      else if (run.scheduled && pc) state = none(id, 'excluded');
      else state = none(id, 'notInRun');
    }
    states[id] = state;
    if (state.outcome === 'none') continue;
    counts[state.outcome]++;
    counts.total++;
    if (state.skipReason === 'occupied') counts.occupied++;
  }
  return { states, counts };
}

/** First PC worth opening: an error, then a warning, then a skip. Null when the run went fine. */
export function firstProblemPc(states: Record<number, PcRunState>): number | null {
  const list = Object.values(states).sort((a, b) => a.pcId - b.pcId);
  for (const outcome of ['err', 'warn', 'skip'] as const) {
    const hit = list.find((s) => s.outcome === outcome);
    if (hit) return hit.pcId;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Per-PC timeline                                                      */
/* ------------------------------------------------------------------ */

export type TlTone = 'ok' | 'warn' | 'err' | 'muted' | 'accent' | 'violet';

export type TlKind =
  | 'wake'
  | 'wakeFailed'
  | 'start'
  | 'cleaning'
  | 'stepError'
  | 'stepSkipped'
  | 'update'
  | 'appError'
  | 'appNoSub'
  | 'extra'
  | 'finish'
  | 'after'
  | 'afterSkipped'
  | 'testNoAfter'
  | 'skipOccupied'
  | 'skipQueue'
  | 'skipWol'
  | 'skipWolFailed'
  | 'skipUnknown'
  | 'none';

export interface TlApp {
  appId: number;
  name?: string;
  status: AppUpdateStatus;
  message?: string;
}

export interface TlAppCounts {
  ok: number;
  error: number;
  noSub: number;
  ignored: number;
}

export interface TlEvent {
  kind: TlKind;
  /** ISO time, null when the data has no time for it */
  at: string | null;
  tone: TlTone;
  mode?: JobMode;
  jobIndex?: number;
  jobCount?: number;
  step?: StepId;
  steps?: Array<{ id: StepId; status: StepStatus }>;
  status?: StepStatus;
  /** Raw agent / queue text */
  note?: string;
  app?: TlApp;
  apps?: TlApp[];
  appCounts?: TlAppCounts;
  result?: JobResult;
  errors?: number;
  durationSec?: number;
  noneReason?: NoneReason;
}

export interface PcTimeline {
  events: TlEvent[];
  /** Step-level data (full job or step markers in the log) was found for every job */
  detailed: boolean;
}

interface StepMarker {
  id: StepId;
  at: string;
  errors: string[];
}

const TITLE_TO_STEP = new Map<string, StepId>((Object.keys(STEP_TITLES) as StepId[]).map((id) => [STEP_TITLES[id], id]));

/** "[n/N] Step title" lines of one job, with the error lines written while that step ran. */
export function parseStepMarkers(jobLines: readonly UiLogLine[], full: JobState | null): StepMarker[] {
  const out: StepMarker[] = [];
  let cur: StepMarker | null = null;
  for (const l of jobLines) {
    const msg = l.msg.trim();
    const m = MARKER_RE.exec(msg);
    if (m) {
      const id = full?.steps[Number(m[1]) - 1]?.id ?? TITLE_TO_STEP.get(m[3].trim());
      if (id) {
        cur = { id, at: l.ts, errors: [] };
        out.push(cur);
        continue;
      }
    }
    if (cur && l.level === 'error' && !msg.startsWith('RESULT:')) cur.errors.push(msg);
  }
  return out;
}

function stepTone(status: StepStatus): TlTone {
  if (status === 'error') return 'err';
  if (status === 'skipped') return 'warn';
  if (status === 'ok') return 'ok';
  return 'muted';
}

function worstTone(statuses: StepStatus[]): TlTone {
  if (statuses.includes('error')) return 'err';
  if (statuses.includes('skipped')) return 'warn';
  if (statuses.every((s) => s === 'ok')) return 'ok';
  return 'muted';
}

const OUTCOME_TONE: Record<JobOutcome, TlTone> = { ok: 'ok', warn: 'warn', err: 'err' };

function jobTimeline(
  entry: JobHistoryEntry,
  job: JobState | null | undefined,
  lines: readonly UiLogLine[],
  jobIndex: number,
  jobCount: number,
): { events: TlEvent[]; detailed: boolean } {
  const full = fullJob(entry, job);
  const events: TlEvent[] = [];
  const startMs = toMs(entry.startedAt);

  let wake: UiLogLine | null = null;
  for (const l of lines) {
    const t = Date.parse(l.ts);
    if (l.admin && WOL_RE.test(l.msg) && Number.isFinite(t) && t <= startMs && t >= startMs - WAKE_LOOKBACK_MS) wake = l;
  }
  if (wake) events.push({ kind: wake.level === 'error' ? 'wakeFailed' : 'wake', at: wake.ts, tone: wake.level === 'error' ? 'warn' : 'muted' });

  events.push({ kind: 'start', at: entry.startedAt, tone: 'accent', mode: entry.mode, jobIndex, jobCount });

  const markers = parseStepMarkers(
    lines.filter((l) => l.jobId === entry.id),
    full,
  );
  const markerAt = (id: StepId): string | null => markers.find((m) => m.id === id)?.at ?? null;
  const steps: Array<{ id: StepId; status: StepStatus; note?: string }> | null = full
    ? full.steps.map((s) => ({ id: s.id, status: s.status, note: s.note }))
    : markers.length > 0
      ? markers.map((m) => ({ id: m.id, status: m.errors.length > 0 ? ('error' as const) : ('ok' as const), note: m.errors[0] }))
      : null;
  const cancelled = entry.result === 'cancelled';

  const cleaning = (steps ?? []).filter((s) => CLEAN_STEPS.includes(s.id));
  if (cleaning.length > 0) {
    events.push({
      kind: 'cleaning',
      at: markerAt(cleaning[0].id),
      tone: worstTone(cleaning.map((s) => s.status)),
      steps: cleaning.map((s) => ({ id: s.id, status: s.status })),
    });
    for (const s of cleaning) {
      if (s.status === 'error') events.push({ kind: 'stepError', at: markerAt(s.id), tone: 'err', step: s.id, note: s.note });
      else if (s.status === 'skipped' && !cancelled) events.push({ kind: 'stepSkipped', at: markerAt(s.id), tone: 'warn', step: s.id, note: s.note });
    }
  }

  const upd = steps?.find((s) => s.id === 'update');
  const apps: TlApp[] = full
    ? full.apps.map((a) => ({ appId: a.appId, name: a.name, status: a.status, message: a.message }))
    : entry.errorApps.map((a) => ({ appId: a.appId, name: a.name, status: a.status, message: a.message }));
  const appErrors = apps.filter((a) => a.status === 'error' || a.status === 'login_error');
  const noSub = apps.filter((a) => a.status === 'skipped_no_subscription');
  const appCounts: TlAppCounts = full
    ? {
        ok: apps.filter((a) => a.status === 'ok').length,
        error: appErrors.length,
        noSub: noSub.length,
        ignored: apps.filter((a) => a.status === 'ignored').length,
      }
    : { ok: entry.updatedApps, error: appErrors.length, noSub: 0, ignored: 0 };
  if (upd || entry.updatedApps > 0 || appErrors.length > 0) {
    const status: StepStatus = upd?.status ?? (appErrors.length > 0 ? 'error' : 'ok');
    events.push({
      kind: 'update',
      at: markerAt('update'),
      tone: status === 'error' || appErrors.length > 0 ? 'err' : noSub.length > 0 ? 'warn' : stepTone(status),
      status,
      // The agent's own summary repeats the counts; keep it only when it explains an empty update ("no games").
      note: full && upd?.status === 'ok' && apps.length === 0 ? upd.note : undefined,
      appCounts,
      apps: full ? apps.filter((a) => a.status === 'ok') : undefined,
    });
    for (const a of appErrors) events.push({ kind: 'appError', at: null, tone: 'err', app: a });
    if (noSub.length > 0) events.push({ kind: 'appNoSub', at: null, tone: 'warn', apps: noSub });
    if (upd?.status === 'error' && appErrors.length === 0) events.push({ kind: 'stepError', at: markerAt('update'), tone: 'err', step: 'update', note: upd.note });
    if (upd?.status === 'skipped' && !cancelled) events.push({ kind: 'stepSkipped', at: markerAt('update'), tone: 'warn', step: 'update', note: upd.note });
  }

  const extra = steps?.find((s) => s.id === 'extraUpdaters');
  if (extra && !(cancelled && extra.status === 'skipped')) {
    events.push({ kind: 'extra', at: markerAt('extraUpdaters'), tone: stepTone(extra.status), step: 'extraUpdaters', status: extra.status, note: extra.note });
  }

  const { outcome } = jobOutcome(entry, job);
  events.push({
    kind: 'finish',
    at: entry.finishedAt || null,
    tone: OUTCOME_TONE[outcome],
    result: entry.result,
    errors: entry.errors,
    durationSec: entry.durationSec,
  });

  const after = full?.steps.find((s) => s.id === 'after');
  if (after) {
    events.push(
      after.status === 'ok'
        ? { kind: 'after', at: entry.finishedAt || null, tone: 'violet', note: after.note }
        : { kind: 'afterSkipped', at: entry.finishedAt || null, tone: 'muted', note: after.note },
    );
  } else if (entry.mode === 'test') {
    events.push({ kind: 'testNoAfter', at: null, tone: 'muted' });
  }

  return { events, detailed: steps !== null };
}

/** Everything known about one PC in one run, in time order. */
export function buildPcTimeline(
  state: PcRunState,
  extras: { lastJob?: JobState | null; logs?: readonly UiLogLine[] } = {},
): PcTimeline {
  if (state.outcome === 'none') {
    return { events: [{ kind: 'none', at: null, tone: 'muted', noneReason: state.noneReason ?? 'notInRun' }], detailed: true };
  }
  if (state.outcome === 'skip') {
    const at = state.detailAt ?? null;
    const reason = state.skipReason ?? 'unknown';
    const kind: TlKind =
      reason === 'occupied' ? 'skipOccupied' : reason === 'queue' ? 'skipQueue' : reason === 'wolSent' ? 'skipWol' : reason === 'wolFailed' ? 'skipWolFailed' : 'skipUnknown';
    return { events: [{ kind, at, tone: reason === 'wolFailed' ? 'warn' : 'muted', note: state.detail }], detailed: true };
  }
  const lines = extras.logs ?? [];
  const events: TlEvent[] = [];
  let detailed = true;
  state.entries.forEach((entry, i) => {
    const part = jobTimeline(entry, extras.lastJob, lines, i + 1, state.entries.length);
    events.push(...part.events);
    if (!part.detailed) detailed = false;
  });
  return { events, detailed };
}

/** Bar segment widths in percent (ok, warn, err, skip); all zero for an empty run. */
export function barShares(c: RunCounts): { ok: number; warn: number; err: number; skip: number } {
  if (c.total <= 0) return { ok: 0, warn: 0, err: 0, skip: 0 };
  const pct = (n: number) => (n / c.total) * 100;
  return { ok: pct(c.ok), warn: pct(c.warn), err: pct(c.err), skip: pct(c.skip) };
}
