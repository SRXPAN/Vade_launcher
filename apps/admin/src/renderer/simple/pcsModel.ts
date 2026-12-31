/** Logic of the simple "PCs" tab: what is said about every PC, and which PCs a button may touch. */
import {
  evaluateHealth,
  formatGb,
  isDisplayPc,
  resolvePcReservation,
  worstDiskLevel,
  type AlertSettings,
  type PcRecord,
  type PcRuntime,
  type Tournament,
} from '@vade/protocol';
import { partitionCloseHallPcs, partitionOpenHallPcs } from '../../shared/shiftMacros';
import { occupancyOf } from '../format';
import { TRACK_TIMEOUT_MS, type TrackedRun, type WavePc } from '../viz/pcsPlan';

/**
 * One word on the tile.
 *  maybe: on, but the detector cannot tell whether a guest is there (treated like a guest everywhere)
 *  work: maintenance, update or Steam login; leaving: a power command is counting down
 *  lost: the agent answers but refuses the connection (club key or version)
 */
export type EasyState = 'free' | 'busy' | 'maybe' | 'reserved' | 'work' | 'leaving' | 'starting' | 'repair' | 'asleep' | 'off' | 'lost';

/** Order of the summary line: what staff look for first. */
export const EASY_STATES: readonly EasyState[] = ['free', 'busy', 'reserved', 'maybe', 'work', 'starting', 'leaving', 'repair', 'lost', 'asleep', 'off'];

export interface HallData {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  tournaments: Tournament[];
  nowMs: number;
}

const isOn = (rt: PcRuntime | undefined) => rt?.link === 'online';
const refused = (rt: PcRuntime | undefined) => rt?.link === 'auth-failed' || rt?.link === 'incompatible';

/** The same rule as in the main process: a booking of the PC, or a running tournament that plays on it. */
export function reservationOf(pc: PcRecord, tournaments: Tournament[], nowMs: number): { active: boolean; from?: string } {
  return resolvePcReservation(pc, { nowMs, activeTournament: tournaments.find((x) => x.status === 'active') ?? null });
}

/** How long ago the PC was asked to turn on, when it has not come online since; otherwise null. */
function wakingForMs(rt: PcRuntime | undefined, nowMs: number): number | null {
  if (!rt?.wolSentAt || isOn(rt) || refused(rt)) return null;
  const sent = Date.parse(rt.wolSentAt);
  const seen = rt.lastSeen ? Date.parse(rt.lastSeen) : 0;
  return Number.isFinite(sent) && sent >= seen ? nowMs - sent : null;
}

export function pcState(pc: PcRecord, rt: PcRuntime | undefined, tournaments: Tournament[], nowMs: number): EasyState {
  const repair = !!pc.serviceNote?.outOfService;
  if (isOn(rt)) {
    const occ = occupancyOf(rt);
    if (occ === 'occupied') return 'busy';
    if (rt?.status?.pendingPower) return 'leaving';
    if (rt?.status && (rt.status.job || rt.status.state !== 'idle')) return 'work';
    if (repair) return 'repair';
    if (reservationOf(pc, tournaments, nowMs).active) return 'reserved';
    return occ === 'free' ? 'free' : 'maybe';
  }
  if (refused(rt)) return 'lost';
  if (repair) return 'repair';
  const waking = wakingForMs(rt, nowMs);
  if (waking !== null && waking < TRACK_TIMEOUT_MS.wake) return 'starting';
  return rt?.sleeping ? 'asleep' : 'off';
}

/* ---------- what needs attention ---------- */

export type IssueKind = 'noStart' | 'key' | 'version' | 'ssd' | 'gpu' | 'disk' | 'ram' | 'job' | 'hz';
/** The most urgent first. */
const ISSUE_ORDER: readonly IssueKind[] = ['noStart', 'key', 'version', 'ssd', 'gpu', 'disk', 'ram', 'job', 'hz'];

export interface PcIssue {
  kind: IssueKind;
  /** A number or a drive to show next to the words */
  detail?: string;
}

/** A PC that did not turn on is news for an hour; later it is just an off PC. */
const NO_START_NEWS_MS = 60 * 60_000;

/** Problems somebody has to deal with. A PC under repair has none: it is already known to be broken. */
export function pcIssues(pc: PcRecord, rt: PcRuntime | undefined, alerts: AlertSettings, nowMs: number): PcIssue[] {
  if (pc.serviceNote?.outOfService || !rt) return [];
  const out: PcIssue[] = [];
  const waking = wakingForMs(rt, nowMs);
  if (waking !== null && waking >= TRACK_TIMEOUT_MS.wake && waking < NO_START_NEWS_MS) out.push({ kind: 'noStart' });
  if (rt.link === 'auth-failed') out.push({ kind: 'key' });
  if (rt.link === 'incompatible') out.push({ kind: 'version' });
  const s = isOn(rt) ? rt.status : null;
  if (s) {
    if (worstDiskLevel(s.disks, alerts) === 'crit') {
      const full = (s.disks ?? []).filter((d) => worstDiskLevel([d], alerts) === 'crit');
      out.push({ kind: 'disk', detail: full.map((d) => `${d.drive} ${formatGb(d.freeBytes)}`).join(', ') });
    }
    if (s.lastJob?.result === 'errors') out.push({ kind: 'job' });
    const health = evaluateHealth(s.health, alerts, pc.zone);
    if (health.some((i) => i.level === 'crit' && (i.kind === 'ssdHealth' || i.kind === 'ssdWear'))) out.push({ kind: 'ssd' });
    if (health.some((i) => i.level === 'crit' && i.kind === 'gpuTemp')) out.push({ kind: 'gpu', detail: `${s.health?.gpuTempC}°C` });
    if (health.some((i) => i.kind === 'ram')) out.push({ kind: 'ram', detail: `${s.health?.ramTotalGb} GB` });
    if (health.some((i) => i.kind === 'refreshRate')) out.push({ kind: 'hz', detail: `${s.health?.refreshRateHz} Hz` });
  }
  return out.sort((a, b) => ISSUE_ORDER.indexOf(a.kind) - ISSUE_ORDER.indexOf(b.kind));
}

/* ---------- the hall ---------- */

export interface EasyPc {
  pc: PcRecord;
  state: EasyState;
  issues: PcIssue[];
}

export interface HallSummary {
  list: EasyPc[];
  counts: Array<{ state: EasyState; n: number }>;
  /** PCs (not problems) that need somebody */
  attention: number;
  problems: Array<{ kind: IssueKind; ids: number[]; detail?: string }>;
}

/** TV players are not gaming PCs: they live in the TV tab. */
export function summarizeHall({ pcs, runtimes, tournaments, nowMs }: HallData, alerts: AlertSettings): HallSummary {
  const list = pcs
    .filter((p) => !isDisplayPc(p, runtimes[p.id]))
    .sort((a, b) => a.id - b.id)
    .map((pc) => ({ pc, state: pcState(pc, runtimes[pc.id], tournaments, nowMs), issues: pcIssues(pc, runtimes[pc.id], alerts, nowMs) }));
  return {
    list,
    counts: EASY_STATES.map((state) => ({ state, n: list.filter((x) => x.state === state).length })).filter((c) => c.n > 0),
    attention: list.filter((x) => x.issues.length > 0).length,
    problems: ISSUE_ORDER.flatMap((kind) => {
      const hit = list.filter((x) => x.issues.some((i) => i.kind === kind));
      if (!hit.length) return [];
      const detail = hit.length === 1 ? hit[0].issues.find((i) => i.kind === kind)?.detail : undefined;
      return [{ kind, ids: hit.map((x) => x.pc.id), ...(detail ? { detail } : {}) }];
    }),
  };
}

/* ---------- commands for several PCs ---------- */

export type BulkAction = 'wake' | 'shutdown' | 'restart';

export interface BulkPlan {
  /** PCs the command may go to */
  ready: number[];
  /** PCs left alone, by the reason */
  left: Array<{ state: EasyState; ids: number[] }>;
}

/**
 * Who a command for several PCs may reach. Turning off and restarting start from the shift macro's "free and online"
 * list; booked, working and already leaving PCs are taken out of it too, because the agent itself refuses nothing.
 */
export function bulkPlan(action: BulkAction, { pcs, runtimes, tournaments, nowMs }: HallData): BulkPlan {
  const rt = (id: number) => runtimes[id];
  const state = (pc: PcRecord) => pcState(pc, runtimes[pc.id], tournaments, nowMs);
  let ready: PcRecord[];
  let left: PcRecord[];
  if (action === 'wake') {
    const { toWake, skippedRepair } = partitionOpenHallPcs(pcs, rt);
    ready = toWake.filter((p) => !['lost', 'starting'].includes(state(p)));
    left = [...toWake.filter((p) => !ready.includes(p)), ...skippedRepair.filter((p) => !isOn(runtimes[p.id]))];
  } else {
    const { freeOnline, occupied } = partitionCloseHallPcs(pcs, rt);
    ready = freeOnline.filter((p) => (state(p) === 'free' || state(p) === 'repair') && !reservationOf(p, tournaments, nowMs).active);
    left = [...occupied, ...freeOnline.filter((p) => !ready.includes(p))];
  }
  // A booked PC under repair is left alone because of the booking.
  const why = (p: PcRecord): EasyState => (action !== 'wake' && state(p) === 'repair' ? (occupancyOf(runtimes[p.id]) === 'free' ? 'reserved' : 'maybe') : state(p));
  return {
    ready: ready.map((p) => p.id),
    left: EASY_STATES.map((s) => ({ state: s, ids: left.filter((p) => why(p) === s).map((p) => p.id).sort((a, b) => a - b) })).filter((g) => g.ids.length > 0),
  };
}

/* ---------- after a command ---------- */

export type FailKind = 'wake' | 'off' | 'restart' | 'away' | 'send';

/** Why a followed command did not work, for a sentence that says what to do. */
export function failKind(run: TrackedRun, pc: WavePc, rt: PcRuntime | undefined): FailKind {
  if (pc.note === 'timeoutWake') return 'wake';
  if (pc.note === 'timeoutPower') return 'off';
  if (pc.note === 'timeoutRestart') return 'restart';
  return run.action !== 'wake' && !isOn(rt) ? 'away' : 'send';
}

/** Minutes without mouse and keyboard at a PC with a guest, once it is long enough to go and look. */
export function idleMinutes(rt: PcRuntime | undefined): number | null {
  if (occupancyOf(rt) !== 'occupied') return null;
  const min = Math.floor((rt?.status?.presence?.idleSec ?? 0) / 60);
  return min >= 15 ? min : null;
}

/** NotifyModal's limits: 1000 characters, 30 seconds on the screen. */
export const MESSAGE_MAX = 1000;
export const MESSAGE_SEC = 30;
