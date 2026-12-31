import type { SiteContent, SiteContentHourException, SiteContentHours } from '@vade/protocol';
import { WEEK_DAYS, type WeekDay } from '../helpers';

const DAY = 1440;
/** The sanitizer keeps this many special days, counted from the start of the list, past ones included. */
export const MAX_SPECIAL_DAYS = 31;

/** Minutes from midnight. `from` is 0..1439, `to` is 1..1440 (1440 = midnight); `to <= from` means it closes the next day. */
export interface Range {
  from: number;
  to: number;
}
export type DayKind = 'closed' | 'allDay' | 'hours' | 'unset';
export type DayPlan = { kind: 'closed' | 'allDay' | 'unset' } | ({ kind: 'hours' } & Range);

/** 750 -> "12:30", 1440 -> "24:00" */
export const clock = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const duration = ({ from, to }: Range): number => (to > from ? to - from : to + DAY - from);
export const passesMidnight = ({ from, to }: Range): boolean => to <= from;

/** Reads a stored value the way sanitizeDayHours does; what it would drop is "unset". */
export function parsePlan(value: string | undefined): DayPlan {
  const s = (value ?? '').trim().toLowerCase();
  if (s === 'closed') return { kind: 'closed' };
  if (s === '24h') return { kind: 'allDay' };
  const m = s.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return { kind: 'unset' };
  const [h1, m1, h2, m2] = m.slice(1).map(Number);
  const from = h1 * 60 + m1;
  const to = h2 * 60 + m2;
  if (m1 > 59 || m2 > 59 || from > DAY || to > DAY) return { kind: 'unset' };
  if (from === 0 && to === DAY) return { kind: 'allDay' };
  return { kind: 'hours', from: from % DAY, to: to || DAY };
}

/** Text to store, or null when there is nothing valid to store. Closing at midnight is written as 00:00, like in the club's data. */
export function planValue(plan: DayPlan): string | null {
  if (plan.kind === 'closed') return 'closed';
  if (plan.kind === 'allDay') return '24h';
  if (plan.kind !== 'hours' || duration(plan) === DAY) return null;
  return `${clock(plan.from)}-${clock(plan.to % DAY)}`;
}

export const samePlan = (a: DayPlan, b: DayPlan): boolean => a.kind === b.kind && (a.kind !== 'hours' || b.kind !== 'hours' || (a.from === b.from && a.to === b.to));

/**
 * "12", "9:30", "9.30", "930" -> minutes, anything else -> null. While typing (`done` = false) only texts that already look
 * finished count: "1" may still become "18".
 */
export function parseTime(text: string, done = true): number | null {
  const s = text.trim().replace(/[.,;\s]+/g, ':');
  const m = s.match(/^(\d{1,2}):(\d{2})$/) ?? s.match(/^(\d{1,2})(\d{2})$/) ?? s.match(/^(\d{1,2})$/);
  if (!m || (!done && /^(\d|\d{3})$/.test(s))) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  return min <= 59 && h * 60 + min <= DAY ? h * 60 + min : null;
}

/** The range with one side changed, or null when it would open and close at the same time. */
export function withTime(range: Range, side: keyof Range, min: number): Range | null {
  const next = { from: range.from, to: range.to, [side]: side === 'from' ? min % DAY : min % DAY || DAY };
  return duration(next) === DAY ? null : next;
}

/** One press of − or +. Steps over the moment when opening equals closing. */
export function stepTime(range: Range, side: keyof Range, by: number): Range {
  const at = (n: number) => withTime(range, side, (range[side] + by * n + 2 * DAY) % DAY);
  return at(1) ?? at(2) ?? range;
}

export const swapTimes = ({ from, to }: Range): Range => ({ from: to % DAY, to: from || DAY });

/** Likely slips: `same` opening and closing, `early` opening at night (mixed up with closing), a very short or a very long day. */
export function rangeIssue(range: Range): 'same' | 'early' | 'short' | 'long' | null {
  const len = duration(range);
  if (len === DAY) return 'same';
  if (range.from > 0 && range.from < 5 * 60) return 'early';
  if (len <= 3 * 60) return 'short';
  return len > 20 * 60 ? 'long' : null;
}

export const weekPlans = (hours: SiteContentHours | undefined): DayPlan[] => WEEK_DAYS.map((d) => parsePlan(hours?.[d]));

/** Neighbouring days with the same hours, as indexes of the first and the last one. */
export function groupWeek(plans: DayPlan[]): Array<{ first: number; last: number; plan: DayPlan }> {
  const out: Array<{ first: number; last: number; plan: DayPlan }> = [];
  plans.forEach((plan, i) => {
    const prev = out[out.length - 1];
    if (prev && samePlan(prev.plan, plan)) prev.last = i;
    else out.push({ first: i, last: i, plan });
  });
  return out;
}

/** Hours to start from when a day becomes "from – to": what most days have. */
export function usualRange(plans: DayPlan[]): Range {
  let best: Range = { from: 12 * 60, to: DAY };
  let most = 0;
  for (const p of plans) {
    if (p.kind !== 'hours' || rangeIssue(p) === 'same') continue;
    const n = plans.filter((q) => samePlan(p, q)).length;
    if (n > most) [best, most] = [{ from: p.from, to: p.to }, n];
  }
  return best;
}

/** Length of the picture: a day, plus the part of the night that the latest closing needs. */
export function axisEnd(plans: DayPlan[]): number {
  const ends = plans.map((p) => (p.kind === 'hours' ? p.from + duration(p) : DAY));
  return Math.ceil(Math.max(DAY, ...ends) / 180) * 180;
}

export function writeDays(content: SiteContent, days: readonly WeekDay[], value: string): void {
  content.hours = content.hours ?? { exceptions: [] };
  for (const d of days) content.hours[d] = value;
}

export type Week = Partial<Record<WeekDay, string>>;
export const pickWeek = (hours: SiteContentHours | undefined): Week => Object.fromEntries(WEEK_DAYS.filter((d) => hours?.[d] !== undefined).map((d) => [d, hours?.[d]]));
export const sameWeek = (a: Week, b: Week): boolean => WEEK_DAYS.every((d) => a[d] === b[d]);
export function restoreWeek(content: SiteContent, week: Week): void {
  content.hours = content.hours ?? { exceptions: [] };
  for (const d of WEEK_DAYS) {
    if (week[d] === undefined) delete content.hours[d];
    else content.hours[d] = week[d];
  }
}

/* ---------- dates ---------- */

/** Noon UTC of a calendar date: safe for adding days and for Intl with timeZone UTC. */
export const dateOf = (ymd: string): Date => new Date(`${ymd}T12:00:00Z`);
export function isYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = dateOf(s);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export function addDays(ymd: string, n: number): string {
  const d = dateOf(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** 0 = Monday */
export const weekdayOf = (ymd: string): number => (dateOf(ymd).getUTCDay() + 6) % 7;

/** What is in force on a date: its special day, otherwise the hours of that weekday. */
export function planOn(hours: SiteContentHours | undefined, ymd: string): { plan: DayPlan; special: boolean } {
  const ex = hours?.exceptions?.find((e) => e.date === ymd && parsePlan(e.hours).kind !== 'unset');
  return { plan: parsePlan(ex ? ex.hours : hours?.[WEEK_DAYS[weekdayOf(ymd)]]), special: Boolean(ex) };
}

function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return `${year}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}

/** The nearest Polish holidays (and Christmas Eve, New Year's Eve): the days people usually change the hours for. */
export function nextHolidays(today: string, count: number): string[] {
  const year = Number(today.slice(0, 4));
  return [year, year + 1]
    .flatMap((y) => {
      const easter = easterSunday(y);
      const fixed = ['01-01', '01-06', '05-01', '05-03', '08-15', '11-01', '11-11', '12-24', '12-25', '12-26', '12-31'].map((d) => `${y}-${d}`);
      return [...fixed, easter, addDays(easter, 1), addDays(easter, 60)].sort();
    })
    .filter((d) => d > today)
    .slice(0, count);
}

/* ---------- special days ---------- */

export type DateProblem = 'bad' | 'past' | 'far' | 'taken';
/** Can this date be used? A date occurs only once: a second entry would be dropped on save. `self` is the entry being moved. */
export function dateProblem(list: readonly SiteContentHourException[], date: string, today: string, self = -1): DateProblem | null {
  if (!isYmd(date)) return 'bad';
  if (date < today) return 'past';
  if (date > addDays(today, 400)) return 'far';
  return list.some((e, i) => i !== self && e.date === date) ? 'taken' : null;
}

export interface SpecialDay {
  idx: number;
  ex: SiteContentHourException;
  /** Saving would silently drop this entry */
  lost: 'noDate' | 'twice' | 'noHours' | null;
}
/** Upcoming first to come first; past ones apart. Entries that need repair stay with the upcoming ones, in sight. */
export function splitSpecial(list: readonly SiteContentHourException[], today: string): { upcoming: SpecialDay[]; past: SpecialDay[] } {
  const all = list.map((ex, idx): SpecialDay => {
    const usable = (e: SiteContentHourException) => parsePlan(e.hours).kind !== 'unset';
    const lost = !isYmd(ex.date) ? 'noDate' : !usable(ex) ? 'noHours' : list.slice(0, idx).some((e) => e.date === ex.date && usable(e)) ? 'twice' : null;
    return { idx, ex, lost };
  });
  const isPast = (d: SpecialDay) => d.lost !== 'noDate' && d.ex.date < today;
  return {
    upcoming: all.filter((d) => !isPast(d)).sort((a, b) => a.ex.date.localeCompare(b.ex.date)),
    past: all.filter(isPast).sort((a, b) => b.ex.date.localeCompare(a.ex.date)),
  };
}

export function addSpecial(content: SiteContent, date: string, value: string): void {
  const hours = (content.hours = content.hours ?? { exceptions: [] });
  hours.exceptions = hours.exceptions ?? [];
  if (hours.exceptions.length >= MAX_SPECIAL_DAYS || hours.exceptions.some((e) => e.date === date)) return;
  hours.exceptions.push({ date, hours: value });
}

export function removePast(content: SiteContent, today: string): void {
  if (!content.hours) return;
  const past = new Set(splitSpecial(content.hours.exceptions ?? [], today).past.map((d) => d.idx));
  content.hours.exceptions = (content.hours.exceptions ?? []).filter((_, i) => !past.has(i));
}
