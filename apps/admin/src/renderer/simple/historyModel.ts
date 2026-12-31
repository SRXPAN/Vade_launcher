/** Logic of the simple "history" tab: was the last night fine, what went wrong, and the action log in sentences. Only reads. */
import {
  isPcScheduled,
  minutesBetween,
  occurrenceKey,
  parseHHMM,
  type AppSettings,
  type AuditEntry,
  type JobHistoryEntry,
  type JobState,
  type PcRecord,
  type PcRuntime,
  type StepId,
} from '@vade/protocol';
import type { QueueRunStatus, UiLogLine } from '../../shared/api';
import type { I18nKey } from '../i18n';
import { addDays, dateOf, weekdayOf } from '../siteContent/simple/hoursModel';
import { evaluateRun, groupRuns, jobOutcome, type MaintenanceRun, type PcRunState } from '../viz/historyPlan';

const DAY_MS = 86_400_000;
/** Work that starts after this hour belongs to the next morning. */
const EVENING_MIN = 18 * 60;
const SHOWN_DAYS = 14;

/* ---------- the night work ---------- */

export type TroubleKind = 'login' | 'space' | 'net' | 'games' | 'step' | 'other' | 'silent' | 'noWake' | 'stopped' | 'notOwned' | 'skipped' | 'queue' | 'guest';
/** The most serious first */
const ORDER: readonly TroubleKind[] = ['login', 'space', 'net', 'games', 'step', 'other', 'silent', 'noWake', 'stopped', 'notOwned', 'skipped', 'queue', 'guest'];

/** Steps in words a guest would use: seven kinds of cleaning are one thing */
export type Part = 'clean' | 'update' | 'apps';
const PART: Partial<Record<StepId, Part>> = { closeSteam: 'clean', cleanTemp: 'clean', steamLogins: 'clean', steamCache: 'clean', userdata: 'clean', workshop: 'clean', update: 'update', extraUpdaters: 'apps' };

/** One reason and every PC that has it */
export interface Trouble {
  kind: TroubleKind;
  ids: number[];
  /** Names of the games; '' when the PC did not tell the name */
  games: string[];
  parts: Part[];
  /** The queue's own words, already in the language of the program */
  note?: string;
}

/**
 *  ok: every PC that had to work is done; look: at least one is not; busy: PCs are still working;
 *  empty: nothing is known about that day; off: the daily work is switched off, so nothing was to be done
 */
export type DayKind = 'ok' | 'look' | 'busy' | 'empty' | 'off';

export interface DayReport {
  /** The morning (YYYY-MM-DD) the night led to, or the day somebody started the work by hand */
  key: string;
  kind: DayKind;
  /** Nobody waited for the schedule: started by a person */
  hand: boolean;
  done: number[];
  /** Done, pending and in trouble; PCs in repair are not counted */
  total: number;
  pending: number[];
  troubles: Trouble[];
  /** Not fine at first, finished later by hand */
  fixed: Array<{ id: number; at: number }>;
  repair: number[];
  /** Taken out of the daily work on purpose */
  apart: number[];
  /** Everything that is done was cleaned and has its games updated */
  full: boolean;
  /** Not one PC answered */
  nobody: boolean;
  /** Left no job at all, whatever the reason: their logs may tell why */
  missing: number[];
  from: number | null;
  to: number | null;
}

export interface NightFacts {
  entries: JobHistoryEntry[];
  pcs: PcRecord[];
  /** Null when the settings could not be read */
  settings: AppSettings | null;
  runtimes: PcRuntime[];
  queue: QueueRunStatus | null;
  logs: Record<number, UiLogLine[]>;
  now: Date;
}

const startOf = (e: JobHistoryEntry): number => {
  const ms = Date.parse(e.startedAt);
  return Number.isFinite(ms) ? ms : Date.parse(e.finishedAt);
};
const byNumber = (a: number, b: number) => a - b;
const dayOf = (ms: number): string => occurrenceKey(new Date(ms));
/** 23:30 and 04:00 of one night have the same key */
export const nightKey = (ms: number): string => dayOf(ms + DAY_MS - EVENING_MIN * 60_000);

function slotOf(key: string, base: number): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, base >= EVENING_MIN ? d - 1 : d, 0, base).getTime();
}

/** The latest night that has already begun. */
export function lastNightKey(now: Date, base: number | null): string {
  const today = occurrenceKey(now);
  if (base === null) return today;
  return [addDays(today, 1), today].find((key) => slotOf(key, base) <= now.getTime()) ?? addDays(today, -1);
}

/** Is it work for the night, or a morning routine before opening? */
export const isNightTime = (base: number | null): boolean => base === null || base >= EVENING_MIN || base < 9 * 60;

const unique = <T>(list: T[]): T[] => [...new Set(list)];
const gameNames = (apps: Array<{ name?: string }>): string[] => unique(apps.map((a) => a.name?.trim() ?? '')).sort((a, b) => (b ? 1 : 0) - (a ? 1 : 0) || a.localeCompare(b));
const DISK_RE = /disk|space/i;
const NET_RE = /connect|network|time[d ]*out/i;

type Reason = Omit<Trouble, 'ids'>;
/** Why a PC is not fine, from the same outcome the detailed view shows. */
function reasonOf(s: PcRunState, lastJob: JobState | null | undefined): Reason {
  const plain = (kind: TroubleKind): Reason => ({ kind, games: [], parts: [] });
  if (s.outcome === 'skip') {
    if (s.skipReason === 'occupied') return plain('guest');
    if (s.skipReason === 'queue') return { ...plain('queue'), note: s.detail };
    return plain(s.skipReason === 'unknown' ? 'silent' : 'noWake');
  }
  const job = s.entries[s.entries.length - 1];
  if (job.result === 'cancelled') return plain('stopped');
  const full = lastJob?.id === job.id ? lastJob : null;
  const parts = (status: 'error' | 'skipped') => unique((full?.steps ?? []).filter((x) => x.status === status).flatMap((x) => PART[x.id] ?? []));
  const notOwned = gameNames((full?.apps ?? []).filter((a) => a.status === 'skipped_no_subscription'));
  if (s.outcome === 'warn') {
    if (notOwned.length > 0) return { kind: 'notOwned', games: notOwned, parts: parts('skipped') };
    return { kind: 'skipped', games: [], parts: parts('skipped') };
  }
  const failed = parts('error');
  const apps = job.errorApps;
  if (apps.length > 0) {
    const rest = failed.filter((p) => p !== 'update');
    if (apps.some((a) => a.status === 'login_error')) return { kind: 'login', games: [], parts: rest };
    const kind = apps.some((a) => DISK_RE.test(a.message ?? '')) ? 'space' : apps.every((a) => NET_RE.test(a.message ?? '')) ? 'net' : 'games';
    return { kind, games: gameNames(apps), parts: rest };
  }
  if (notOwned.length > 0 && failed.every((p) => p === 'update')) return { kind: 'notOwned', games: notOwned, parts: [] };
  return { kind: failed.length > 0 ? 'step' : 'other', games: [], parts: failed };
}

function group(list: Array<Reason & { id: number }>): Trouble[] {
  const found = new Map<string, Trouble>();
  for (const { id, ...reason } of list) {
    const key = JSON.stringify([reason.kind, reason.games, reason.parts, reason.note]);
    const same = found.get(key);
    if (same) same.ids.push(id);
    else found.set(key, { ...reason, ids: [id] });
  }
  return [...found.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.ids[0] - b.ids[0]);
}

const blank = (key: string, kind: DayKind): DayReport => ({ key, kind, hand: false, done: [], total: 0, pending: [], troubles: [], fixed: [], repair: [], apart: [], full: false, nobody: false, missing: [], from: null, to: null });

/** One day in one answer. `last`: the latest night, where a PC that left nothing is a question and not just an old gap. */
export function dayReport(key: string, facts: NightFacts, last: boolean): DayReport {
  const { entries, pcs, settings, runtimes, now } = facts;
  const schedule = settings?.schedule;
  const base = schedule ? parseHHMM(schedule.startTime) : null;
  const nowMs = now.getTime();
  const night = entries.filter((e) => e.mode === 'scheduled' && nightKey(startOf(e)) === key);
  const byHand = entries.filter((e) => e.mode !== 'scheduled' && dayOf(startOf(e)) === key);
  const planned = last && settings && base !== null ? pcs.filter((p) => isPcScheduled(settings, p)) : [];
  const hand = night.length === 0 && planned.length === 0;
  if (hand && byHand.length === 0) return blank(key, last && settings ? 'off' : 'empty');

  const run: MaintenanceRun = groupRuns(hand ? byHand : night, 'all', Infinity)[0] ?? { key, startMs: Infinity, endMs: -Infinity, startedAt: '', finishedAt: '', entries: [], modes: [], scheduled: true };
  const seen = run.entries.length > 0 ? { from: run.startMs, to: run.endMs } : { from: null, to: null };
  const slot = base === null ? 0 : slotOf(key, base);
  const slotPc = (id: number) => slot + (schedule?.mode === 'queue' ? 0 : (id - 1) * (schedule?.stepMin ?? 0) * 60_000);
  let queue: QueueRunStatus | null = null;
  if (planned.length > 0) {
    run.startMs = Math.min(run.startMs, slot);
    run.endMs = Math.max(run.endMs, slot, Math.min(nowMs, slotPc(Math.max(...planned.map((p) => p.id)))));
    const q = facts.queue;
    if (q?.mode === 'scheduled' && nightKey(Date.parse(q.startedAt)) === key) {
      queue = q;
      run.endMs = Math.max(run.endMs, Date.parse(q.startedAt));
    }
  }

  const lastJobs = Object.fromEntries(runtimes.map((r) => [r.pcId, r.status?.lastJob ?? null]));
  const displayIds = runtimes.filter((r) => r.info?.role === 'display' || r.status?.role === 'display').map((r) => r.pcId);
  const { states } = evaluateRun(run, pcs, { lastJobs, logs: facts.logs, queue, displayIds });
  const working = new Set(last && !hand ? runtimes.filter((r) => r.status?.job && !r.status.job.finishedAt).map((r) => r.pcId) : []);
  // A PC may wait for its guest to leave, or for the queue to start, this long after its time.
  const stillWaits = (id: number) => planned.length > 0 && !queue && minutesBetween(new Date(slotPc(id)), now) <= (schedule?.catchUpMin ?? 0) + 1;

  const out = { ...blank(key, 'empty'), hand, ...seen };
  const troubles: Array<Reason & { id: number }> = [];
  let full = true;
  for (let s of Object.values(states).sort((a, b) => a.pcId - b.pcId)) {
    const id = s.pcId;
    if (s.outcome === 'none') {
      if (s.noneReason === 'inProgress') out.pending.push(id);
      if (s.noneReason === 'excluded') out.apart.push(id);
      continue;
    }
    if (s.outcome === 'skip') out.missing.push(id);
    // Somebody may have started the work again by hand: the newest finished try counts.
    const wasFine = s.outcome === 'ok';
    const after = s.entries.length > 0 ? startOf(s.entries[s.entries.length - 1]) : run.startMs;
    const again = hand ? undefined : entries.filter((e) => e.pcId === id && e.mode !== 'scheduled' && e.result !== 'cancelled' && startOf(e) > after && startOf(e) < run.startMs + DAY_MS).sort((a, b) => startOf(b) - startOf(a))[0];
    if (again) {
      const { outcome, reasons } = jobOutcome(again, lastJobs[id]);
      s = { pcId: id, outcome, warnReasons: reasons, entries: [...s.entries, again] };
    }
    if (s.outcome === 'ok') {
      const job = s.entries[s.entries.length - 1];
      out.done.push(id);
      if (job.updatedApps === 0) full = false;
      if (!wasFine) out.fixed.push({ id, at: Date.parse(job.finishedAt) || startOf(job) });
    } else if (working.has(id) || (s.outcome === 'skip' && stillWaits(id))) out.pending.push(id);
    else {
      const note = pcs.find((p) => p.id === id)?.serviceNote;
      if (s.outcome === 'skip' && note?.outOfService && (last || note.updatedAt <= run.endMs)) out.repair.push(id);
      else troubles.push({ id, ...reasonOf(s, lastJobs[id]) });
    }
  }
  const m = settings?.maintenance;
  out.full = full && !!m && (m.cleanTemp || m.cleanSteamCache || m.cleanSteamLogins || m.cleanUserdata || m.workshop.enabled);
  out.troubles = group(troubles);
  out.total = out.done.length + out.pending.length + troubles.length;
  out.nobody = out.done.length === 0 && out.pending.length === 0 && troubles.length > 1 && troubles.every((x) => x.kind === 'silent' || x.kind === 'noWake');
  if (out.pending.length > 0) out.kind = 'busy';
  else if (troubles.length > 0) out.kind = 'look';
  else if (out.done.length > 0) out.kind = 'ok';
  return out;
}

/** The last two weeks, or less when the history is younger. `lead`: empty places before the first day, so that weeks stand under each other. */
export function calendar(entries: JobHistoryEntry[], lastKey: string): { keys: string[]; lead: number } {
  const first = entries.map((e) => dayOf(startOf(e))).reduce((a, b) => (b < a ? b : a), lastKey);
  const week = addDays(lastKey, -6);
  const oldest = addDays(lastKey, 1 - SHOWN_DAYS);
  const from = first < oldest ? oldest : first < week ? first : week;
  const count = Math.round((dateOf(lastKey).getTime() - dateOf(from).getTime()) / DAY_MS) + 1;
  return { keys: Array.from({ length: count }, (_, i) => addDays(from, i)), lead: weekdayOf(from) };
}

export interface HistoryReport {
  /** Oldest first; the last one is the latest night */
  days: DayReport[];
  lead: number;
  night: boolean;
}

export function historyReport(facts: NightFacts): HistoryReport {
  const base = facts.settings ? parseHHMM(facts.settings.schedule.startTime) : null;
  const lastKey = lastNightKey(facts.now, base);
  const { keys, lead } = calendar(facts.entries, lastKey);
  return { days: keys.map((key) => dayReport(key, facts, key === lastKey)), lead, night: isNightTime(base) };
}

/** PCs with two or more failed runs in a week, the same rule as the "problem PCs" of the detailed view. */
export function repeatOffenders(entries: JobHistoryEntry[], now: Date): number[] {
  const count = new Map<number, number>();
  for (const e of entries) {
    if (e.result !== 'errors' || !(Date.parse(e.finishedAt || e.startedAt) >= now.getTime() - 7 * DAY_MS)) continue;
    count.set(e.pcId, (count.get(e.pcId) ?? 0) + 1);
  }
  return [...count].filter(([, n]) => n >= 2).map(([id]) => id).sort(byNumber);
}

/** 1, 2, 3, 5 -> [1, 3], [5, 5] */
export function spans(ids: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const id of unique(ids).sort(byNumber)) {
    const cur = out[out.length - 1];
    if (cur && id === cur[1] + 1) cur[1] = id;
    else out.push([id, id]);
  }
  return out.flatMap(([a, b]): Array<[number, number]> => (b === a + 1 ? [[a, a], [b, b]] : [[a, b]]));
}

/* ---------- who did what ---------- */

export type Area = 'pc' | 'power' | 'games' | 'site' | 'tv' | 'event' | 'settings' | 'access' | 'other';
export type Actor = { kind: 'self' } | { kind: 'name'; name: string } | { kind: 'owner' | 'operator' };

export interface LogRow {
  id: string;
  day: string;
  from: number;
  to: number;
  text: I18nKey;
  area: Area;
  pcs: number[];
  /** A tournament's name, or the raw name of an action this screen does not know */
  name?: string;
  actor: Actor;
}

type Say = readonly [Area, I18nKey];
const SAY: Record<string, Say> = {
  'pc.wol': ['power', 'ez.history.did.on'],
  'pc.shutdown': ['power', 'ez.history.did.off'],
  'pc.restart': ['power', 'ez.history.did.restart'],
  'pc.sleep': ['power', 'ez.history.did.sleep'],
  'pc.hibernate': ['power', 'ez.history.did.sleep'],
  'pc.cancel_power': ['power', 'ez.history.did.keepOn'],
  'pc.maintenance': ['pc', 'ez.history.did.work'],
  'queue.start': ['pc', 'ez.history.did.work'],
  'pc.maintenance_cancel': ['pc', 'ez.history.did.workStop'],
  'queue.cancel': ['pc', 'ez.history.did.workStop'],
  'pc.clean': ['pc', 'ez.history.did.logins'],
  'pc.sync_time': ['pc', 'ez.history.did.clock'],
  'pc.steam_login': ['pc', 'ez.history.did.steam'],
  'pc.save': ['pc', 'ez.history.did.pcSave'],
  'pc.delete': ['pc', 'ez.history.did.pcDelete'],
  'pc.repair_set': ['pc', 'ez.history.did.repair'],
  'pc.repair_clear': ['pc', 'ez.history.did.repaired'],
  'pc.note_set': ['pc', 'ez.history.did.note'],
  'diag.kill': ['pc', 'ez.history.did.closeApp'],
  'diag.restart_explorer': ['pc', 'ez.history.did.desktop'],
  'diag.screenshot': ['pc', 'ez.history.did.look'],
  'diag.notify': ['pc', 'ez.history.did.message'],
  'diag.restore_hz': ['pc', 'ez.history.did.monitor'],
  'diag.restart_launcher': ['games', 'ez.history.did.launcher'],
  'deploy.exec': ['pc', 'ez.history.did.command'],
  'deploy.file': ['pc', 'ez.history.did.file'],
  'agent.update': ['pc', 'ez.history.did.agent'],
  'games.install': ['games', 'ez.history.did.gameAdd'],
  'games.uninstall': ['games', 'ez.history.did.gameRemove'],
  'games.move': ['games', 'ez.history.did.gameMove'],
  'settings.save': ['settings', 'ez.history.did.settings'],
  'settings.regen_key': ['access', 'ez.history.did.key'],
  'settings.pin_change': ['access', 'ez.history.did.pin'],
  'backup.export': ['settings', 'ez.history.did.backup'],
  'backup.import': ['settings', 'ez.history.did.restore'],
  'map.save': ['settings', 'ez.history.did.map'],
  'map.publish': ['site', 'ez.history.did.mapSite'],
  'site.content_save': ['site', 'ez.history.did.site'],
  'site.content_publish': ['site', 'ez.history.did.siteSend'],
  'site.content_rollback': ['site', 'ez.history.did.siteBack'],
  'media.upload': ['site', 'ez.history.did.mediaAdd'],
  'media.delete': ['site', 'ez.history.did.mediaRemove'],
  'tv.save': ['tv', 'ez.history.did.tv'],
  'tv.publish': ['tv', 'ez.history.did.tvSite'],
  'tv.server_toggle': ['tv', 'ez.history.did.tvOff'],
  'tv.server_restart': ['tv', 'ez.history.did.tvRestart'],
  'tv.video_import': ['tv', 'ez.history.did.tvVideo'],
  'tv.screen_command': ['tv', 'ez.history.did.tvCommand'],
  'tv.force_scene': ['tv', 'ez.history.did.tvScene'],
  'tv.announce': ['tv', 'ez.history.did.announce'],
  'display.open': ['tv', 'ez.history.did.tvOpen'],
  'display.reload': ['tv', 'ez.history.did.tvCommand'],
  'display.power': ['tv', 'ez.history.did.tvPower'],
  'tournament.start': ['event', 'ez.history.did.cupStart'],
  'tournament.finish': ['event', 'ez.history.did.cupEnd'],
  'shift.open': ['access', 'ez.history.did.shiftOpen'],
  'shift.close': ['access', 'ez.history.did.shiftClose'],
  'role.unlock': ['access', 'ez.history.did.ownerIn'],
  'role.lock': ['access', 'ez.history.did.ownerOut'],
  'rules.save': ['settings', 'ez.history.did.rules'],
  'rules.trigger': ['settings', 'ez.history.did.rule'],
  'rules.kill_switch': ['settings', 'ez.history.did.rulesOff'],
  'rules.dry_run_toggle': ['settings', 'ez.history.did.rulesTry'],
};

/** The same action with a different meaning: the note the program wrote next to it decides. */
const SAY_BY_NOTE: Array<[action: string, note: RegExp, text: I18nKey]> = [
  ['pc.save', /^created/, 'ez.history.did.pcAdd'],
  ['pc.save', /^reserved/, 'ez.history.did.book'],
  ['pc.save', /^reservation cleared/, 'ez.history.did.unbook'],
  ['pc.save', /^IP by MAC/, 'ez.history.did.found'],
  ['pc.note_set', /^cleared/, 'ez.history.did.noteOff'],
  ['settings.save', /^network/, 'ez.history.did.network'],
  ['settings.pin_change', /^disabled/, 'ez.history.did.pinOff'],
  ['map.publish', /^fail/, 'ez.history.did.mapSiteBad'],
  ['site.content_save', /^live on/, 'ez.history.did.streamOn'],
  ['site.content_save', /^live off/, 'ez.history.did.streamOff'],
  ['site.content_publish', /^fail/, 'ez.history.did.siteSendBad'],
  ['site.content_rollback', /^fail/, 'ez.history.did.siteBackBad'],
  ['tv.publish', /^\w+ · (?!https?:|ok$)/, 'ez.history.did.tvSiteBad'],
  ['tv.server_toggle', /^enabled/, 'ez.history.did.tvOn'],
  ['tv.force_scene', /^cleared/, 'ez.history.did.tvSceneOff'],
  ['tv.announce', /^cleared/, 'ez.history.did.announceOff'],
  ['rules.trigger', /^dry-run/, 'ez.history.did.ruleTry'],
  ['rules.trigger', /^(error|skipped)/, 'ez.history.did.ruleBad'],
  ['rules.kill_switch', /^resumed/, 'ez.history.did.rulesOn'],
  ['rules.dry_run_toggle', /^disabled/, 'ez.history.did.rulesReal'],
];

/** Nobody pressed anything: a rule fired, a timer ran out, changes went to the website by themselves. */
function bySelf(action: string, note: string): boolean {
  if (action === 'rules.trigger') return !/· manual$/.test(note);
  if (action === 'role.lock') return note === 'timeout';
  if (action === 'map.publish') return note.includes('trigger=auto');
  return note.startsWith('rule:') || (action === 'tv.publish' && note.startsWith('auto'));
}

const PC_ACTION = /^(pc|diag|deploy|agent|queue|games|shift)\./;
/** Pressing the same button again and again is one line, as long as the pauses are short. */
const MERGE_MS = 10 * 60_000;

/** The action log as sentences, newest first. Nothing is left out: an unknown action keeps its raw name. */
export function logRows(entries: AuditEntry[]): LogRow[] {
  const out: LogRow[] = [];
  const sorted = entries
    .map((e) => ({ e, at: Date.parse(e.ts) }))
    .filter((x) => Number.isFinite(x.at))
    .sort((a, b) => b.at - a.at);
  for (const { e, at } of sorted) {
    const note = e.details ?? '';
    const say: Say | undefined = Object.hasOwn(SAY, e.action) ? SAY[e.action] : undefined;
    const text = SAY_BY_NOTE.find(([action, re]) => action === e.action && re.test(note))?.[2] ?? say?.[1] ?? 'ez.history.did.other';
    const person = e.operatorName?.trim();
    const row: LogRow = {
      id: e.id,
      day: dayOf(at),
      from: at,
      to: at,
      text,
      area: say?.[0] ?? 'other',
      pcs: PC_ACTION.test(e.action) ? unique((e.targets ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0)).sort(byNumber) : [],
      name: !say ? e.action : say[0] === 'event' ? note.trim() || undefined : undefined,
      actor: bySelf(e.action, note) ? { kind: 'self' } : person ? { kind: 'name', name: person } : { kind: e.role === 'owner' ? 'owner' : 'operator' },
    };
    const prev = out[out.length - 1];
    if (prev && prev.text === text && prev.day === row.day && prev.name === row.name && prev.from - at <= MERGE_MS && JSON.stringify(prev.actor) === JSON.stringify(row.actor) && prev.pcs.length > 0 === row.pcs.length > 0) {
      prev.from = at;
      prev.pcs = unique([...prev.pcs, ...row.pcs]).sort(byNumber);
    } else out.push(row);
  }
  return out;
}

export const isAllPcs = (ids: number[], pcs: PcRecord[]): boolean => {
  const all = pcs.filter((p) => p.role !== 'display');
  return all.length > 2 && all.every((p) => ids.includes(p.id));
};
