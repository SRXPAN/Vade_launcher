import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { defaultSettings, type AppSettings, type AuditEntry, type JobHistoryEntry, type JobState, type PcRecord, type PcRuntime } from '@vade/protocol';
import type { QueueRunStatus, UiLogLine } from '../src/shared/api';
import { calendar, dayReport, historyReport, isNightTime, lastNightKey, logRows, nightKey, repeatOffenders, spans, type DayReport, type NightFacts } from '../src/renderer/simple/historyModel';

/** Tuesday morning; the night work starts at 04:00 */
const NOW = new Date(2026, 11, 8, 10, 0, 0);
const TODAY = '2026-12-08';
const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `192.0.2.${id}`, mac: '', zone: 'Regular', ...over });
const hall = (n: number) => Array.from({ length: n }, (_, i) => pc(i + 1));
const job = (pcId: number, startedAt = at(8, 4), over: Partial<JobHistoryEntry> = {}): JobHistoryEntry => ({
  id: `${pcId}-${startedAt}`,
  pcId,
  startedAt,
  finishedAt: new Date(Date.parse(startedAt) + 20 * 60_000).toISOString(),
  durationSec: 1200,
  mode: 'scheduled',
  result: 'ok',
  updatedApps: 3,
  errorApps: [],
  errors: 0,
  ...over,
});
const broken = (message: string, name: string | undefined = 'Dota 2', status: 'error' | 'login_error' = 'error'): Partial<JobHistoryEntry> => ({ result: 'errors', errors: 1, errorApps: [{ appId: 570, name, status, message }] });
const settings = (fn?: (s: AppSettings) => void): AppSettings => {
  const s = defaultSettings('test-key');
  Object.assign(s.schedule, { enabled: true, startTime: '04:00', stepMin: 2, catchUpMin: 30, mode: 'staggered' });
  fn?.(s);
  return s;
};
const runtime = (pcId: number, status: Record<string, unknown>): PcRuntime => ({ pcId, link: 'online', status }) as unknown as PcRuntime;
const facts = (over: Partial<NightFacts> = {}): NightFacts => ({ entries: [], pcs: hall(3), settings: settings(), runtimes: [], queue: null, logs: {}, now: NOW, ...over });
const last = (over: Partial<NightFacts>, now = NOW) => dayReport(lastNightKey(now, 240), facts({ now, ...over }), true);
const reasons = (r: DayReport) => r.troubles.map((x) => [x.kind, x.ids]);

describe('simple history: which night is the last one', () => {
  it('counts a night by its morning', () => {
    expect([at(7, 23, 30), at(8, 4), at(8, 11)].map((x) => nightKey(Date.parse(x)))).toEqual([TODAY, TODAY, TODAY]);
    expect(lastNightKey(NOW, 240)).toBe(TODAY);
    expect(lastNightKey(new Date(2026, 11, 8, 3), 240)).toBe('2026-12-07');
    expect(lastNightKey(new Date(2026, 11, 8, 23, 45), 23 * 60 + 30)).toBe('2026-12-09');
    expect(lastNightKey(new Date(2026, 11, 8, 22), 23 * 60 + 30)).toBe(TODAY);
    expect(lastNightKey(NOW, 11 * 60)).toBe('2026-12-07');
    expect([240, 1410, 660].map(isNightTime)).toEqual([true, true, false]);
  });

  it('lays out at most two weeks, at least one', () => {
    expect(calendar([], TODAY)).toEqual({ keys: expect.objectContaining({ length: 7, 6: TODAY }), lead: 2 });
    expect(calendar([job(1, new Date(2026, 9, 1).toISOString())], TODAY).keys).toHaveLength(14);
    expect(calendar([job(1, at(1, 4))], TODAY)).toEqual({ keys: expect.objectContaining({ length: 8, 0: '2026-12-01' }), lead: 1 });
  });
});

describe('simple history: the answer', () => {
  it('is fine only when every PC that had to work is done', () => {
    const all = last({ entries: hall(3).map((p) => job(p.id)) });
    expect([all.kind, all.done, all.total, all.full]).toEqual(['ok', [1, 2, 3], 3, true]);
    const gap = last({ entries: [job(1), job(2)] });
    expect([gap.kind, gap.done.length, gap.total, reasons(gap)]).toEqual(['look', 2, 3, [['silent', [3]]]]);
    // done, but there was nothing to update: do not promise fresh games
    expect(last({ entries: hall(3).map((p) => job(p.id, at(8, 4), { updatedApps: 0 })) }).full).toBe(false);
  });

  it('a night without a single report is not a good one', () => {
    const r = last({ entries: hall(3).map((p) => job(p.id, at(7, 4))) });
    expect([r.kind, r.nobody, r.total, r.from]).toEqual(['look', true, 3, null]);
    expect(last({ settings: settings((s) => (s.schedule.enabled = false)) }).kind).toBe('off');
    expect(last({ pcs: [pc(1, { overrides: { scheduleEnabled: false } })] }).kind).toBe('off');
    expect(last({ settings: null }).kind).toBe('empty');
    expect(dayReport('2026-12-05', facts(), false).kind).toBe('empty');
  });

  it('does not blame PCs that are not part of the work or are in repair', () => {
    const pcs = [pc(1), pc(2, { overrides: { scheduleEnabled: false } }), pc(3, { role: 'display' }), pc(4, { serviceNote: { outOfService: true, text: '', updatedAt: 0 } })];
    const r = last({ pcs, entries: [job(1)] });
    expect([r.kind, r.total, r.apart, r.repair]).toEqual(['ok', 1, [2], [4]]);
    // marked days later: on that day nobody knew
    const later = [pc(1), pc(4, { serviceNote: { outOfService: true, text: '', updatedAt: NOW.getTime() } })];
    expect(reasons(dayReport('2026-12-06', facts({ pcs: later, entries: [job(1, at(6, 4))] }), false))).toEqual([['silent', [4]]]);
  });

  it('gives the reason and puts equal ones together, the most serious first', () => {
    const list = [
      job(1, at(8, 4), broken('No Connection')),
      job(2, at(8, 4), broken('Not enough disk space')),
      job(3, at(8, 4), broken('x', 'CS2', 'login_error')),
      job(4, at(8, 4), broken('SteamCMD ...')),
      job(5, at(8, 4), { result: 'cancelled' }),
      job(6, at(8, 4), broken('SteamCMD ...')),
      job(7, at(8, 4), { result: 'errors', errors: 2 }),
      job(8, at(8, 4), { ...broken('...'), result: 'cancelled' }),
      job(9, at(8, 4), broken('SteamCMD ...', '')),
    ];
    const r = last({ pcs: hall(9), entries: list });
    expect(reasons(r)).toEqual([['login', [3]], ['space', [2]], ['net', [1]], ['games', [4, 6]], ['games', [9]], ['other', [7]], ['stopped', [5, 8]]]);
    expect(r.troubles[3].games).toEqual(['Dota 2']);
    expect(r.troubles[4].games).toEqual(['']);
  });

  it('knows more while the PC still has its full result', () => {
    const full = (e: JobHistoryEntry, steps: JobState['steps'], apps: JobState['apps'] = []) => runtime(e.pcId, { lastJob: { ...e, steps, apps, progress: null } });
    const [a, b, c] = [job(1, at(8, 4), { result: 'errors', errors: 2 }), job(2), job(3)];
    const r = last({
      entries: [a, b, c],
      runtimes: [
        full(a, [{ id: 'cleanTemp', status: 'error' }, { id: 'userdata', status: 'error' }]),
        full(b, [], [{ appId: 1, name: 'Rust', library: '', status: 'skipped_no_subscription' }]),
        full(c, [{ id: 'extraUpdaters', status: 'skipped' }]),
      ],
    });
    expect(r.troubles).toEqual([
      { kind: 'step', ids: [1], games: [], parts: ['clean'] },
      { kind: 'notOwned', ids: [2], games: ['Rust'], parts: [] },
      { kind: 'skipped', ids: [3], games: [], parts: ['apps'] },
    ]);
  });

  it('finds out why a PC left nothing', () => {
    const line = (msg: string, over: Partial<UiLogLine> = {}) => ({ ts: at(8, 4, 1), level: 'info', msg, ...over }) as UiLogLine;
    const r = last({ entries: [job(1)], logs: { 2: [line('Skipped: PC is occupied by a player (cs2.exe). ...')], 3: [line('Wake-on-LAN', { admin: true })] } });
    expect(reasons(r)).toEqual([['noWake', [3]], ['guest', [2]]]);
    expect(r.missing).toEqual([2, 3]);
  });

  it('a later try by hand settles it, a failed one keeps it open', () => {
    const entries = [job(1), job(2, at(8, 4), broken('...')), job(2, at(8, 9), { mode: 'manual' }), job(3, at(8, 9), { mode: 'test' })];
    const r = last({ entries });
    expect([r.kind, r.done, r.fixed.map((f) => f.id)]).toEqual(['ok', [1, 2, 3], [2, 3]]);
    expect(last({ entries: [...entries, job(1, at(8, 9, 30), { mode: 'manual', ...broken('...') })] }).kind).toBe('look');
    // the next night is not a repair of this one
    expect(dayReport('2026-12-07', facts({ entries: [job(1, at(7, 4)), job(2, at(7, 4), broken('...')), job(2)], pcs: hall(2) }), false).kind).toBe('look');
  });

  it('waits while PCs may still start or are working', () => {
    const early = new Date(2026, 11, 8, 4, 25);
    const r = last({ entries: [job(1)] }, early);
    expect([r.kind, r.done, r.pending, r.troubles]).toEqual(['busy', [1], [2, 3], []]);
    const busy = last({ entries: [job(1), job(2)], runtimes: [runtime(3, { job: { id: 'x', startedAt: at(8, 4) } })] });
    expect([busy.kind, busy.pending]).toEqual(['busy', [3]]);
  });

  it('understands the queue', () => {
    const s = settings((x) => (x.schedule.mode = 'queue'));
    const queue = (over: Partial<QueueRunStatus>) => ({ active: true, reason: '', mode: 'scheduled', concurrency: 1, startedAt: at(8, 4), counts: {}, items: [{ pcId: 1, state: 'done' }, { pcId: 2, state: 'running' }, { pcId: 3, state: 'skipped', message: 'booked' }], ...over }) as unknown as QueueRunStatus;
    const now = new Date(2026, 11, 8, 6);
    const r = last({ settings: s, entries: [job(1)], queue: queue({}) }, now);
    expect([r.kind, r.pending, r.troubles.map((x) => [x.kind, x.note])]).toEqual(['busy', [2], [['queue', 'booked']]]);
    // before the first result, and an old queue of another day
    expect(last({ settings: s, queue: queue({}) }, now).pending).toEqual([2]);
    expect(last({ settings: s, queue: queue({ startedAt: at(7, 4) }) }, now).pending).toEqual([]);
  });

  it('a day started by hand speaks only about its own PCs', () => {
    const r = dayReport('2026-12-05', facts({ entries: [job(2, at(5, 19), { mode: 'manual' })] }), false);
    expect([r.kind, r.hand, r.done, r.total]).toEqual(['ok', true, [2], 1]);
  });

  it('repeats and numbers', () => {
    const bad = [job(1, at(8, 4), broken('')), job(1, at(7, 4), broken('')), job(2, at(8, 4), broken('')), job(3, new Date(2026, 10, 1).toISOString(), broken('')), job(3, at(8, 4), broken(''))];
    expect(repeatOffenders(bad, NOW)).toEqual([1]);
    expect(spans([3, 1, 2, 7, 8, 10])).toEqual([[1, 3], [7, 7], [8, 8], [10, 10]]);
  });
});

const act = (action: string, ts: string, over: Partial<AuditEntry> = {}): AuditEntry => ({ id: `${action}-${ts}`, ts, role: 'operator', action, targets: [], ...over });

describe('simple history: who did what', () => {
  it('turns entries into sentences and joins quick repeats', () => {
    const rows = logRows([
      act('pc.wol', at(8, 9, 0), { targets: ['1'] }),
      act('pc.wol', at(8, 9, 2), { targets: ['2'] }),
      act('pc.wol', at(8, 9, 40), { targets: ['2'] }),
      act('site.content_save', at(7, 22, 33), { operatorName: ' Ola ' }),
      act('pc.save', at(7, 22), { targets: ['6'], details: 'created' }),
      act('tv.publish', at(7, 21), { details: 'auto · http 500' }),
      act('tv.publish', at(7, 20), { details: 'manual · https://example.com/x' }),
      act('tournament.start', at(7, 19), { targets: ['1'], details: 'Cup' }),
      act('brand.new', at(7, 18), { details: 'secret 10.0.0.1' }),
      act('constructor', at(7, 17)),
      act('pc.wol', 'broken'),
    ]);
    expect(rows.map((r) => [r.text.replace('ez.history.did.', ''), r.pcs, r.name, r.actor.kind])).toEqual([
      ['on', [2], undefined, 'operator'],
      ['on', [1, 2], undefined, 'operator'],
      ['site', [], undefined, 'name'],
      ['pcAdd', [6], undefined, 'operator'],
      ['tvSiteBad', [], undefined, 'self'],
      ['tvSite', [], undefined, 'operator'],
      ['cupStart', [], 'Cup', 'operator'],
      ['other', [], 'brand.new', 'operator'],
      ['other', [], 'constructor', 'operator'],
    ]);
    expect(rows[1].to - rows[1].from).toBe(2 * 60_000);
    expect(JSON.stringify(rows)).not.toContain('secret');
  });
});

describe('simple history: the screen', () => {
  const render = async (f: NightFacts, audit: AuditEntry[] = []) => {
    vi.stubGlobal('window', { vade: {} });
    const { HistoryScreen } = await import('../src/renderer/simple/historyParts');
    const html = renderToStaticMarkup(createElement(HistoryScreen, { report: historyReport(f), entries: f.entries, pcs: f.pcs, now: f.now, audit, pin: false }));
    vi.unstubAllGlobals();
    expect(html).not.toMatch(/\{\w+\}|ez\.history|undefined|NaN|Invalid/);
    return html;
  };

  it('shows an empty club, an ordinary day and everything going wrong', async () => {
    expect(await render(facts({ pcs: [] }))).not.toContain('ez-history-say');

    const log = Array.from({ length: 40 }, (_, i) => act(i % 2 ? 'pc.save' : 'site.content_save', at(8, 9, 59 - i), { targets: i % 2 ? ['6'] : [] }));
    const usual = await render(facts({ pcs: hall(22), entries: [7, 8].flatMap((d) => hall(22).map((p) => job(p.id, at(d, 4)))) }), log);
    expect(usual).toContain('ez-history-say is-ok');
    expect(usual).not.toContain('ez-history-troubles');
    expect(usual.match(/ez-history-day is-/g)).toHaveLength(7);
    expect(usual.match(/<li>/g)).toHaveLength(12);
    expect(usual).toContain('ez-history-more');

    const bad = await render(
      facts({
        pcs: hall(12),
        entries: [...[1, 2, 3, 4].map((id) => job(id)), job(5, at(8, 4), broken('...', 'CS2', 'login_error')), job(6, at(8, 4), broken('...', 'CS2', 'login_error')), job(7, at(8, 4), broken('Timeout')), job(7, at(7, 4), broken('Timeout')), job(8, at(8, 4), broken('...', '')), job(9, at(8, 4), { result: 'cancelled' }), job(10, at(8, 4), broken('...')), job(10, at(8, 9), { mode: 'manual' })],
      }),
      [act('rules.trigger', at(8, 9), { targets: ['r-1'], details: 'executed · event:pc.online' }), act('pc.shutdown', at(7, 23), { targets: hall(12).map((p) => String(p.id)), role: 'owner' }), act('brand.new', at(6, 18))],
    );
    expect(bad).toContain('ez-history-say is-look');
    expect(bad.match(/<b class="ez-history-ids">/g)).toHaveLength(5);
    expect(bad).toContain('brand.new');
    expect(bad).not.toContain('r-1');
    expect(bad).toMatch(/role="alert"/);

    expect(await render(facts())).toContain('ez-history-say is-look');
    expect(await render(facts({ settings: settings((s) => Object.assign(s.schedule, { enabled: false, startTime: '11:00' })) }))).toContain('ez-history-say is-off');
    expect(await render(facts({ entries: [job(1)], now: new Date(2026, 11, 8, 4, 25) }))).toContain('ez-history-say is-busy');
  });

  it('says nothing before the data is there', async () => {
    vi.stubGlobal('window', { vade: {} });
    const { HistorySimple } = await import('../src/renderer/simple/HistorySimple');
    const html = renderToStaticMarkup(createElement(HistorySimple, { pcs: hall(3) }));
    vi.unstubAllGlobals();
    expect(html).toContain('class="empty"');
    expect(html).not.toContain('ez-history');
  });

  it('has the same place for every language', async () => {
    const { historyTabTexts } = await import('../src/renderer/i18n/simple/tabs/history');
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const lang of ['pl', 'en'] as const) {
      expect(Object.keys(historyTabTexts[lang])).toEqual(Object.keys(historyTabTexts.uk));
      for (const [k, v] of Object.entries(historyTabTexts.uk)) expect(holes(historyTabTexts[lang][k as keyof typeof historyTabTexts.uk]), k).toBe(holes(v));
    }
  });
});
