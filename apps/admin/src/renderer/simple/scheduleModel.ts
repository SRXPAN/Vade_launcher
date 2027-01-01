import {
  isPcScheduled,
  isReservationWindowActive,
  nextOccurrence,
  occurrenceKey,
  resolveMaintenance,
  type AfterAction,
  type AppSettings,
  type PcRecord,
  type SiteContentHours,
} from '@vade/protocol';
import { addDays, duration, planOn } from '../siteContent/simple/hoursModel';
import { buildSchedulePlan, type PcDuration, type RowPlan } from '../viz/schedPlan';

const DAY = 1440;

export type StoryKind = 'wake' | 'clean' | 'update' | 'after';
export interface StoryStep {
  kind: StoryKind;
  /** Minutes from midnight of the run day; may pass 1440 */
  at: number;
  /** An estimate from earlier nights, not a set time */
  about: boolean;
}

export interface Night {
  /** The calendar day (YYYY-MM-DD) the start time belongs to */
  date: string;
  /** The moment to tell people: the queue starts, or the first PC does */
  begin: number;
  /** First and last moment a PC starts its work, and when the last one is done */
  from: number;
  lastStart: number;
  to: number;
  /** Minutes from now until the first PC wakes up or starts */
  startsIn: number;
  steps: StoryStep[];
  rows: RowPlan[];
  /** What most of the PCs do afterwards, and the PCs that do something else */
  after: AfterAction;
  apart: number[];
  /** Booked at that time: the queue leaves them out, their own timers do not know about it */
  bookedSkipped: number[];
  bookedRuns: number[];
}

/** Does this PC have anything to update? Without a Steam login or a list of games the agent gives up on this step. */
function updates(settings: AppSettings, pc: PcRecord): { steam: boolean; blocked: boolean; apps: boolean } {
  const m = resolveMaintenance(settings, pc);
  const known = m.update.steamUser.trim() !== '' && (m.update.mode !== 'list' || m.update.appIds.length > 0);
  return { steam: m.update.enabled && known, blocked: m.update.enabled && !known, apps: m.extraUpdaters.enabled && m.extraUpdaters.apps.some((a) => a.enabled) };
}

export function updateKind(settings: AppSettings, pcs: PcRecord[]): { steam: boolean; apps: boolean; blocked: number[] } {
  const list = pcs.filter((p) => isPcScheduled(settings, p)).map((p) => ({ id: p.id, ...updates(settings, p) }));
  return { steam: list.some((u) => u.steam), apps: list.some((u) => u.apps), blocked: list.filter((u) => u.blocked).map((u) => u.id) };
}

/**
 * The next night, from the plan the detailed view draws. Who is playing right now is left out on purpose: it says nothing
 * about four in the morning. Null when nothing is going to run.
 */
export function nextNight(settings: AppSettings, pcs: PcRecord[], durations: Record<number, PcDuration>, now: Date): Night | null {
  const plan = buildSchedulePlan({ settings, pcs, runtimes: {}, runtimesKnown: false, durations, now });
  const { rows, base } = plan;
  if (base === null || rows.length === 0) return null;
  const day = nextOccurrence(base, now);
  const msAt = (min: number) => day.getTime() + (min - base) * 60_000;
  const queue = plan.mode === 'queue';
  const byId = new Map(pcs.map((p) => [p.id, p]));
  const first = (kind: StoryKind, ok: (r: RowPlan) => boolean = () => true) => {
    const at = rows.filter(ok).flatMap((r) => r.segs.filter((g) => g.kind === kind).map((g) => g.from));
    return at.length > 0 ? Math.min(...at) : null;
  };
  const from = Math.min(...rows.map((r) => r.slot));
  const to = Math.max(...rows.map((r) => r.to));
  const wake = first('wake');
  const update = first('update', (r) => {
    const u = updates(settings, byId.get(r.pcId)!);
    return u.steam || u.apps;
  });
  const steps: StoryStep[] = [];
  if (wake !== null) steps.push({ kind: 'wake', at: wake, about: false });
  steps.push({ kind: 'clean', at: from, about: queue });
  if (update !== null) steps.push({ kind: 'update', at: update, about: true });
  steps.push({ kind: 'after', at: to, about: true });

  const count = (a: AfterAction) => rows.filter((r) => r.afterAction === a).length;
  const after = rows.reduce((best, r) => (count(r.afterAction) > count(best) ? r.afterAction : best), settings.maintenance.after.action);
  return {
    date: occurrenceKey(day),
    begin: queue ? base : from,
    from,
    lastStart: Math.max(...rows.map((r) => r.slot)),
    to,
    startsIn: Math.round((msAt(Math.min(from, wake ?? from)) - now.getTime()) / 60_000),
    steps,
    rows,
    after,
    apart: rows
      .filter((r) => r.afterAction !== after)
      .map((r) => r.pcId)
      .sort((a, b) => a - b),
    bookedSkipped: plan.skipped.filter((s) => s.reason === 'reserved').map((s) => s.pcId),
    bookedRuns: queue ? [] : rows.filter((r) => isReservationWindowActive(byId.get(r.pcId)?.reservation, msAt(r.slot))).map((r) => r.pcId),
  };
}

/* ---------- opening hours ---------- */

export interface Span {
  from: number;
  to: number;
}

/** When the club is open around a date, in minutes from its midnight: the evening before may last into this day. */
function openAround(hours: SiteContentHours, date: string, days: number): Span[] {
  const out: Span[] = [];
  for (let i = -1; i <= days; i++) {
    const { plan } = planOn(hours, addDays(date, i));
    if (plan.kind === 'allDay') out.push({ from: i * DAY, to: (i + 1) * DAY });
    if (plan.kind === 'hours') out.push({ from: i * DAY + plan.from, to: i * DAY + plan.from + duration(plan) });
  }
  return out;
}

/** The club's hours are filled in for every day of the coming week. Half-filled ones would call an open club closed. */
export function hoursKnown(hours: SiteContentHours | undefined, date: string): hours is SiteContentHours {
  return !!hours && Array.from({ length: 7 }, (_, i) => planOn(hours, addDays(date, i))).every(({ plan }) => plan.kind !== 'unset');
}

export type ClashKind = 'open' | 'late';
/** The work runs every night, so all seven coming days are checked. `open`: it starts among guests, `late`: it may not be done before opening. */
export function clashes(hours: SiteContentHours, night: Pick<Night, 'date' | 'from' | 'to'>): Array<{ date: string; kind: ClashKind }> {
  const out: Array<{ date: string; kind: ClashKind }> = [];
  const later = Math.floor(night.from / DAY);
  for (let i = 0; i < 7; i++) {
    const date = addDays(night.date, i);
    const hit = openAround(hours, date, Math.ceil(night.to / DAY)).filter((s) => s.from < night.to && s.to > night.from);
    if (hit.length > 0) out.push({ date: addDays(date, later), kind: hit.some((s) => s.from <= night.from) ? 'open' : 'late' });
  }
  return out;
}

/** Without the club's hours only the plain daytime is suspicious. */
export const isDaytime = (min: number): boolean => ((min % DAY) + DAY) % DAY >= 9 * 60 && ((min % DAY) + DAY) % DAY < 23 * 60;

/** For every minute of the day: is the club open then on at least one of the coming seven days? */
export function openMinutes(hours: SiteContentHours, date: string): boolean[] {
  const mask = Array<boolean>(DAY).fill(false);
  for (const s of openAround(hours, date, 6)) for (let m = Math.max(s.from, 0); m < Math.min(s.to, 7 * DAY); m++) mask[m % DAY] = true;
  return mask;
}

/** Runs of `true` seen through a window of one day that starts at `start`. */
export function maskSpans(mask: boolean[], start: number): Span[] {
  const out: Span[] = [];
  for (let i = 0; i < DAY; i++) {
    if (!mask[(((start + i) % DAY) + DAY) % DAY]) continue;
    const last = out[out.length - 1];
    if (last && last.to === start + i) last.to++;
    else out.push({ from: start + i, to: start + i + 1 });
  }
  return out;
}

/** A start time that suits every day: half an hour after the last closing, if the work then ends before opening. */
export function suggestStart(mask: boolean[], length: number): number | null {
  const firstOpen = mask.indexOf(true);
  if (firstOpen < 0) return null;
  const closed = maskSpans(mask.map((m) => !m), firstOpen);
  const gap = closed.sort((a, b) => b.to - b.from - (a.to - a.from))[0];
  if (!gap || gap.to - gap.from < length) return null;
  return (gap.from + (gap.to - gap.from >= length + 30 ? 30 : 0)) % DAY;
}

/** The picture of a day goes from evening to evening, so that a night is in one piece. */
export const windowStart = (from: number): number => (((from % DAY) + DAY) % DAY >= 18 * 60 ? 18 * 60 : -6 * 60);

/* ---------- PCs ---------- */

/** The same change the detailed view makes: every other setting of the PC stays. */
export function withNightWork(pc: PcRecord, on: boolean): PcRecord {
  const overrides = { ...pc.overrides };
  if (on) delete overrides.scheduleEnabled;
  else overrides.scheduleEnabled = false;
  return { ...pc, overrides };
}

export interface OwnSettings {
  id: number;
  after?: AfterAction;
  /** Updates only this many chosen games */
  games?: number;
}
export function ownSettings(pcs: PcRecord[]): OwnSettings[] {
  return pcs.flatMap((p) => {
    const after = p.overrides?.afterAction;
    const games = p.overrides?.updateAppIds?.length;
    return after || games ? [{ id: p.id, ...(after ? { after } : {}), ...(games ? { games } : {}) }] : [];
  });
}
