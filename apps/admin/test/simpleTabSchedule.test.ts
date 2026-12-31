import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { defaultSettings, type AppSettings, type PcRecord, type SiteContentHours } from '@vade/protocol';
import { clashes, hoursKnown, isDaytime, maskSpans, nextNight, openMinutes, ownSettings, suggestStart, updateKind, windowStart, withNightWork } from '../src/renderer/simple/scheduleModel';

/** Monday evening */
const NOW = new Date(2026, 11, 7, 18, 0, 0);

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `192.0.2.${id}`, mac: `02:00:00:00:00:${String(id).padStart(2, '0')}`, zone: 'Regular', ...over });
const settings = (fn?: (s: AppSettings) => void): AppSettings => {
  const s = defaultSettings('test-key');
  s.schedule.startTime = '04:00';
  s.maintenance.update.steamUser = 'club';
  s.maintenance.after = { action: 'sleep', delaySec: 60 };
  fn?.(s);
  return s;
};
const week = (value: string, over: Partial<SiteContentHours> = {}): SiteContentHours => ({ mon: value, tue: value, wed: value, thu: value, fri: value, sat: value, sun: value, exceptions: [], ...over });
const kinds = (s: AppSettings, pcs = [pc(1), pc(2)]) => nextNight(s, pcs, {}, NOW)?.steps.map((x) => x.kind);

describe('simple schedule: the next night', () => {
  it('tells the real times of the plan', () => {
    const n = nextNight(settings(), [pc(1), pc(3)], {}, NOW)!;
    expect(n.date).toBe('2026-12-08');
    // typical estimate without history: 3 min of cleaning, 10 min of updates, then a minute until sleep
    expect(n.steps).toEqual([
      { kind: 'wake', at: 238, about: false },
      { kind: 'clean', at: 240, about: false },
      { kind: 'update', at: 243, about: true },
      { kind: 'after', at: 256, about: true },
    ]);
    expect([n.from, n.lastStart, n.startsIn]).toEqual([240, 242, 10 * 60 - 2]);
    expect(n.after).toBe('sleep');
  });

  it('the queue wakes the PCs at the start time itself', () => {
    const n = nextNight(settings((s) => (s.schedule.mode = 'queue')), [pc(1)], {}, NOW)!;
    expect([n.begin, n.from]).toEqual([240, 242]);
    expect(n.steps.slice(0, 2)).toEqual([
      { kind: 'wake', at: 240, about: false },
      { kind: 'clean', at: 242, about: true },
    ]);
  });

  it('promises updates only when there is something to update', () => {
    expect(kinds(settings())).toContain('update');
    const noUser = settings((s) => (s.maintenance.update.steamUser = ' '));
    expect(kinds(noUser)).not.toContain('update');
    expect(updateKind(noUser, [pc(1), pc(2, { overrides: { scheduleEnabled: false } })])).toEqual({ steam: false, apps: false, blocked: [1] });
    const emptyList = settings((s) => Object.assign(s.maintenance.update, { mode: 'list', appIds: [] }));
    expect(updateKind(emptyList, [pc(1), pc(2, { overrides: { updateAppIds: [730] } })])).toEqual({ steam: true, apps: false, blocked: [1] });
    const off = settings((s) => (s.maintenance.update.enabled = false));
    expect(kinds(off)).toEqual(['wake', 'clean', 'after']);
    expect(updateKind(off, [pc(1)]).blocked).toEqual([]);
  });

  it('nothing runs when it is off, nobody takes part, or the time is broken', () => {
    expect(nextNight(settings((s) => (s.schedule.enabled = false)), [pc(1)], {}, NOW)).toBeNull();
    expect(nextNight(settings(), [pc(1, { overrides: { scheduleEnabled: false } }), pc(2, { role: 'display' })], {}, NOW)).toBeNull();
    expect(nextNight(settings(), [], {}, NOW)).toBeNull();
    expect(nextNight(settings((s) => (s.schedule.startTime = '')), [pc(1)], {}, NOW)).toBeNull();
  });

  it('respects PCs that end the night their own way', () => {
    const n = nextNight(settings(), [pc(1), pc(2, { overrides: { afterAction: 'shutdown' } }), pc(3)], {}, NOW)!;
    expect([n.after, n.apart]).toEqual(['sleep', [2]]);
    // the picture shows what most PCs do, not what the common setting says
    const own = { overrides: { afterAction: 'none' as const } };
    expect(nextNight(settings(), [pc(1, own), pc(2, own), pc(3)], {}, NOW)).toMatchObject({ after: 'none', apart: [3] });
  });

  it('knows that only the queue leaves booked PCs out', () => {
    const reservation = { from: new Date(2026, 11, 8, 3).toISOString(), to: new Date(2026, 11, 8, 6).toISOString() };
    const pcs = [pc(1), pc(2, { reservation: reservation as PcRecord['reservation'] })];
    expect(nextNight(settings(), pcs, {}, NOW)).toMatchObject({ bookedSkipped: [], bookedRuns: [2] });
    expect(nextNight(settings((s) => (s.schedule.mode = 'queue')), pcs, {}, NOW)).toMatchObject({ bookedSkipped: [2], bookedRuns: [] });
  });
});

describe('simple schedule: opening hours', () => {
  const night = { date: '2026-12-08', from: 240, to: 300 };

  it('finds the days when guests are still there', () => {
    expect(clashes(week('12:00-00:00'), night)).toEqual([]);
    expect(clashes(week('12:00-04:00'), night)).toEqual([]);
    // open on Friday until 6: the clash is on Saturday morning
    expect(clashes(week('12:00-00:00', { fri: '12:00-06:00' }), night)).toEqual([{ date: '2026-12-12', kind: 'open' }]);
    expect(clashes(week('04:30-22:00'), night)).toHaveLength(7);
    expect(clashes(week('04:30-22:00'), night)[0].kind).toBe('late');
    // work that passes midnight, and a special day
    expect(clashes(week('closed', { wed: '00:10-05:00' }), { date: '2026-12-08', from: 1430, to: 1460 })).toEqual([{ date: '2026-12-08', kind: 'late' }]);
    expect(clashes(week('closed', { wed: '00:00-05:00' }), { date: '2026-12-08', from: 1450, to: 1460 })).toEqual([{ date: '2026-12-09', kind: 'open' }]);
    expect(clashes(week('closed', { exceptions: [{ date: '2026-12-08', hours: '24h' }] }), night)).toEqual([{ date: '2026-12-08', kind: 'open' }]);
  });

  it('does not judge by hours that are not filled in', () => {
    expect(hoursKnown(undefined, night.date)).toBe(false);
    expect(hoursKnown({ exceptions: [] }, night.date)).toBe(false);
    expect(hoursKnown(week('12:00-00:00', { sun: '' }), night.date)).toBe(false);
    expect(hoursKnown(week('closed'), night.date)).toBe(true);
    expect([240, 11 * 60, 23 * 60 + 30, 1440 + 600].map(isDaytime)).toEqual([false, true, false, true]);
  });

  it('suggests a time that suits every day, or nothing', () => {
    const mask = (h: SiteContentHours) => openMinutes(h, night.date);
    const mixed = mask(week('12:00-00:00', { fri: '12:00-06:00' }));
    expect(maskSpans(mixed, -360)).toEqual([
      { from: -360, to: 360 },
      { from: 720, to: 1080 },
    ]);
    const start = suggestStart(mixed, 60)!;
    expect(start).toBe(390);
    expect(clashes(week('12:00-00:00', { fri: '12:00-06:00' }), { date: night.date, from: start, to: start + 60 })).toEqual([]);
    expect(suggestStart(mixed, 350)).toBe(360);
    expect(suggestStart(mixed, 400)).toBeNull();
    expect(suggestStart(mask(week('24h')), 10)).toBeNull();
    expect(suggestStart(mask(week('closed')), 10)).toBeNull();
    // the closed time may pass midnight
    expect(suggestStart(mask(week('08:00-22:00')), 60)).toBe(22 * 60 + 30);
    expect([240, 660, 1080, 1430].map(windowStart)).toEqual([-360, -360, 1080, 1080]);
  });
});

describe('simple schedule: PCs', () => {
  it('changes only the part in the night work', () => {
    const p = pc(5, { name: 'Five', overrides: { afterAction: 'shutdown', updateAppIds: [730] } });
    const off = withNightWork(p, false);
    expect(off).toEqual({ ...p, overrides: { afterAction: 'shutdown', updateAppIds: [730], scheduleEnabled: false } });
    expect(withNightWork(off, true)).toEqual(p);
    expect(p.overrides).not.toHaveProperty('scheduleEnabled');
    expect(ownSettings([pc(1), pc(2, { overrides: { scheduleEnabled: false } }), p])).toEqual([{ id: 5, after: 'shutdown', games: 1 }]);
  });
});

describe('simple schedule: the screen', () => {
  const render = async (s: AppSettings, pcs: PcRecord[]) => {
    vi.stubGlobal('window', { vade: {} });
    const { ScheduleSimple } = await import('../src/renderer/simple/ScheduleSimple');
    const html = renderToStaticMarkup(createElement(ScheduleSimple, { settings: s, onSaved: () => undefined, pcs, setPcs: () => undefined }));
    vi.unstubAllGlobals();
    return html;
  };

  it('shows an ordinary night, an empty club and everything going wrong', async () => {
    const usual = await render(settings(), [pc(1), pc(2), pc(3, { overrides: { scheduleEnabled: false } })]);
    expect(usual).toContain('ez-schedule-story');
    expect(usual).toContain('value="04:00"');
    expect(usual.match(/aria-pressed="false"[^>]*><b>№3/g)).toHaveLength(1);
    expect(usual).not.toMatch(/\{\w+\}|savebar/);

    const empty = await render(settings((s) => (s.schedule.enabled = false)), []);
    expect(empty).not.toContain('ez-schedule-pcs');

    const bad = await render(
      settings((s) => {
        s.schedule.startTime = '15:00';
        s.schedule.mode = 'queue';
        s.detector.enabled = false;
        s.maintenance.update.steamUser = '';
        s.maintenance.after.action = 'hibernate';
      }),
      [pc(1, { overrides: { afterAction: 'shutdown', updateAppIds: [730, 570] } }), pc(2), pc(3)],
    );
    expect(bad.match(/role="alert"/g)).toHaveLength(3);
    expect(bad).not.toMatch(/\{\w+\}/);
    expect(await render(settings(), [pc(1, { overrides: { scheduleEnabled: false } })])).toContain('role="alert"');
  });
});
