import { describe, expect, it } from 'vitest';
import { defaultSiteContent, sanitizeSiteContent, type SiteContent, type SiteContentHours } from '@vade/protocol';
import {
  addDays,
  addSpecial,
  axisEnd,
  clock,
  dateProblem,
  duration,
  groupWeek,
  isYmd,
  MAX_SPECIAL_DAYS,
  nextHolidays,
  parsePlan,
  parseTime,
  pickWeek,
  planOn,
  planValue,
  rangeIssue,
  removePast,
  restoreWeek,
  sameWeek,
  splitSpecial,
  stepTime,
  swapTimes,
  usualRange,
  weekdayOf,
  weekPlans,
  withTime,
  writeDays,
  type Range,
} from '../src/renderer/siteContent/simple/hoursModel';

const content = (hours: Partial<SiteContentHours> = {}): SiteContent => ({
  ...defaultSiteContent(),
  hours: { mon: '12:00-00:00', tue: '12:00-00:00', wed: 'closed', thu: '12:00-06:00', fri: '12:00-06:00', sat: '24h', exceptions: [], ...hours },
});
const stored = (value: string) => sanitizeSiteContent({ hours: { mon: value, exceptions: [] } })?.hours?.mon;
const r = (from: number, to: number): Range => ({ from: from * 60, to: to * 60 });

describe('simple hours editor', () => {
  it('reads stored hours exactly like the sanitizer: what it drops is "unset"', () => {
    expect(parsePlan('closed')).toEqual({ kind: 'closed' });
    expect(parsePlan(' 24H ')).toEqual({ kind: 'allDay' });
    expect(parsePlan('00:00-24:00')).toEqual({ kind: 'allDay' });
    expect(parsePlan('12:00-00:00')).toEqual({ kind: 'hours', ...r(12, 24) });
    expect(parsePlan('12:00-24:00')).toEqual(parsePlan('12:00-00:00'));
    expect(parsePlan('9:30-06:00')).toEqual({ kind: 'hours', from: 570, to: 360 });
    for (const bad of [undefined, '', '12-24', '25:00-03:00', '12:60-13:00', '24:30-03:00', 'open', '12:00 - 18:00']) expect(parsePlan(bad), String(bad)).toEqual({ kind: 'unset' });
    for (const v of ['closed', '24h', '12:00-00:00', '9:30-06:00', '24:00-12:00', '25:00-03:00', '12:00-24:30', '12-24', '12:00 - 18:00', '1:5-2:00']) expect(parsePlan(v).kind === 'unset', v).toBe(stored(v) === undefined);
  });

  it('never writes anything the sanitizer would change', () => {
    for (let from = 0; from < 1440; from += 45) {
      for (let to = 15; to <= 1440; to += 45) {
        const value = planValue({ kind: 'hours', from, to });
        if (value === null) expect(from % 1440).toBe(to % 1440);
        else {
          expect(stored(value)).toBe(value);
          expect(parsePlan(value)).toEqual({ kind: 'hours', from, to });
        }
      }
    }
    expect(planValue({ kind: 'closed' })).toBe('closed');
    expect(planValue({ kind: 'allDay' })).toBe('24h');
    expect(planValue({ kind: 'unset' })).toBeNull();
    expect(planValue({ kind: 'hours', ...r(12, 24) })).toBe('12:00-00:00');
  });

  it('understands times the way people type them', () => {
    expect(['12', '9', '9:30', '9.30', '930', '1230', '24', '24:00', ' 02:00 ', '0'].map((s) => parseTime(s))).toEqual([720, 540, 570, 570, 570, 750, 1440, 1440, 120, 0]);
    expect(['', '25', '24:30', '12:60', 'abc', '12:3', '12:000', '-5'].map((s) => parseTime(s))).toEqual(Array(8).fill(null));
    // half-typed texts wait
    expect(['1', '12:', '12:3', '123', '12', '1230', '9:30'].map((s) => parseTime(s, false))).toEqual([null, null, null, null, 720, 750, 570]);
  });

  it('changes one side, passes midnight and never makes opening equal to closing', () => {
    expect(withTime(r(12, 24), 'to', 0)).toEqual(r(12, 24));
    expect(withTime(r(12, 24), 'to', 720)).toBeNull();
    expect(withTime(r(12, 24), 'from', 1440)).toBeNull();
    expect(stepTime(r(12, 24), 'to', 30)).toEqual({ from: 720, to: 30 });
    expect(stepTime({ from: 720, to: 30 }, 'to', -30)).toEqual(r(12, 24));
    expect(stepTime(r(0, 12), 'from', -30)).toEqual({ from: 1410, to: 720 });
    expect(stepTime({ from: 720, to: 690 }, 'to', 30)).toEqual({ from: 720, to: 750 });
    expect(duration(r(12, 6))).toBe(18 * 60);
    expect(clock(1440)).toBe('24:00');
  });

  it('notices likely slips', () => {
    expect(rangeIssue(r(12, 24))).toBeNull();
    expect(rangeIssue(r(12, 6))).toBeNull();
    expect(rangeIssue(r(6, 24))).toBeNull();
    expect(rangeIssue(r(12, 12))).toBe('same');
    expect(rangeIssue(r(10, 12))).toBe('short');
    expect(rangeIssue(r(12, 11))).toBe('long');
    expect(rangeIssue(r(2, 12))).toBe('early');
    expect(swapTimes(r(2, 12))).toEqual(r(12, 2));
    expect(swapTimes(r(0, 12))).toEqual(r(12, 24));
  });

  it('draws and describes the week', () => {
    const plans = weekPlans(content().hours);
    expect(groupWeek(plans).map((g) => [g.first, g.last, g.plan.kind])).toEqual([[0, 1, 'hours'], [2, 2, 'closed'], [3, 4, 'hours'], [5, 5, 'allDay'], [6, 6, 'unset']]);
    expect(axisEnd(plans)).toBe(30 * 60);
    expect(axisEnd(weekPlans(undefined))).toBe(1440);
    expect(usualRange(plans)).toEqual(r(12, 24));
    expect(usualRange([{ kind: 'hours', ...r(9, 9) }, { kind: 'closed' }])).toEqual(r(12, 24));
  });

  it('copies hours to other days, takes it back and keeps everything else', () => {
    const c = content({ exceptions: [{ date: '2027-01-01', hours: 'closed', note: 'x' }] });
    const before = pickWeek(c.hours);
    writeDays(c, ['wed', 'sun'], '10:00-02:00');
    expect(c.hours).toMatchObject({ mon: '12:00-00:00', wed: '10:00-02:00', sat: '24h', sun: '10:00-02:00', exceptions: [{ date: '2027-01-01', hours: 'closed', note: 'x' }] });
    expect(sanitizeSiteContent(c)).toEqual(c);
    expect(sameWeek(before, pickWeek(c.hours))).toBe(false);
    restoreWeek(c, before);
    expect(c.hours).toEqual(content({ exceptions: [{ date: '2027-01-01', hours: 'closed', note: 'x' }] }).hours);
    const empty: SiteContent = { schemaVersion: 1 };
    writeDays(empty, ['mon'], 'closed');
    expect(empty.hours).toEqual({ mon: 'closed', exceptions: [] });
  });
});

describe('special days', () => {
  const today = '2026-12-31';

  it('knows dates', () => {
    expect(['2028-02-29', '2027-02-29', '2027-1-1', ''].map(isYmd)).toEqual([true, false, false, false]);
    expect(addDays(today, 1)).toBe('2027-01-01');
    expect(addDays('2027-03-28', 1)).toBe('2027-03-29');
    expect(weekdayOf(today)).toBe(3);
    expect(nextHolidays(today, 4)).toEqual(['2027-01-01', '2027-01-06', '2027-03-28', '2027-03-29']); // Easter 2027 is on 28 March
    expect(nextHolidays('2026-04-01', 2)).toEqual(['2026-04-05', '2026-04-06']);
  });

  it('refuses a wrong date and says why', () => {
    const list = [{ date: '2027-01-01', hours: 'closed' }];
    const check = (d: string, self?: number) => dateProblem(list, d, today, self);
    expect(['', '2026-12-30', '2036-12-31', '2027-01-01', today, '2027-01-02'].map((d) => check(d))).toEqual(['bad', 'past', 'far', 'taken', null, null]);
    expect(check('2027-01-01', 0)).toBeNull();
  });

  it('a special day wins over the week, and only on its date', () => {
    const hours = content({ exceptions: [{ date: '2027-01-01', hours: 'closed' }, { date: '2027-01-02', hours: 'oops' }] }).hours;
    expect(planOn(hours, '2027-01-01')).toEqual({ plan: { kind: 'closed' }, special: true });
    expect(planOn(hours, '2027-01-02')).toEqual({ plan: { kind: 'allDay' }, special: false });
    expect(planOn(undefined, today)).toEqual({ plan: { kind: 'unset' }, special: false });
  });

  it('adds a date once and never more than the sanitizer keeps', () => {
    const c = content();
    addSpecial(c, '2027-01-01', 'closed');
    addSpecial(c, '2027-01-01', '24h');
    expect(c.hours!.exceptions).toEqual([{ date: '2027-01-01', hours: 'closed' }]);
    for (let i = 1; i < 40; i++) addSpecial(c, addDays('2027-01-01', i), '12:00-18:00');
    expect(c.hours!.exceptions).toHaveLength(MAX_SPECIAL_DAYS);
    expect(sanitizeSiteContent(c)).toEqual(c);
  });

  it('shows upcoming days first, past ones apart, and points at entries that would be lost', () => {
    const exceptions = [
      { date: '2027-01-06', hours: 'closed' },
      { date: '2026-12-24', hours: '10:00-16:00' },
      { date: today, hours: '12:00-18:00' },
      { date: '2027-01-06', hours: '24h' },
      { date: '', hours: 'closed' },
      { date: '2027-01-02', hours: '' },
      { date: '2027-01-02', hours: 'closed' },
    ];
    const { upcoming, past } = splitSpecial(exceptions, today);
    expect(upcoming.map((d) => [d.idx, d.lost])).toEqual([[4, 'noDate'], [2, null], [5, 'noHours'], [6, null], [0, null], [3, 'twice']]);
    expect(past.map((d) => d.idx)).toEqual([1]);
    const c = content({ exceptions });
    const kept = upcoming.concat(past).filter((d) => !d.lost).map((d) => d.idx).sort();
    expect(sanitizeSiteContent(c)!.hours!.exceptions).toEqual(kept.map((i) => exceptions[i]));
    removePast(c, today);
    expect(c.hours!.exceptions).toEqual(exceptions.filter((_, i) => i !== 1));
    removePast({ schemaVersion: 1 }, today);
  });
});
