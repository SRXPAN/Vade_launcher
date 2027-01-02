import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ALERTS, defaultSettings, type AgentStatus, type AppLanguage, type JobState, type PcRecord, type PcRuntime, type Tournament } from '@vade/protocol';

const { runAction } = vi.hoisted(() => {
  const runAction = vi.fn();
  (globalThis as { window?: unknown }).window = { vade: { runAction } };
  return { runAction };
});

import { I18nProvider } from '../src/renderer/i18n';
import { PcsSimple } from '../src/renderer/simple/PcsSimple';
import { bulkPlan, failKind, idleMinutes, pcIssues, pcState, summarizeHall, type HallData } from '../src/renderer/simple/pcsModel';
import { BulkDialog, MessageDialog, PcPanel, RunResult } from '../src/renderer/simple/pcsParts';
import { startTrackedRun, withResults } from '../src/renderer/viz/pcsPlan';

const NOW = Date.parse('2026-12-07T20:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const GB = 1024 ** 3;

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: `00:00:00:00:00:${String(id).padStart(2, '0')}`, zone: 'Regular', ...over });
const on = (id: number, status: Partial<AgentStatus> = {}, over: Partial<PcRuntime> = {}): PcRuntime => ({
  pcId: id,
  link: 'online',
  info: null,
  status: { state: 'idle', job: null, lastJob: null, nextRunAt: null, pendingPower: null, configRev: null, steamcmdInstalled: true, dryRun: false, occupancy: 'free', ...status },
  sleeping: false,
  lastSeen: ago(0),
  lastError: null,
  wolSentAt: null,
  ...over,
});
const off = (id: number, over: Partial<PcRuntime> = {}): PcRuntime => ({ ...on(id), link: 'offline', status: null, lastSeen: ago(600), ...over });
const job = { id: 'j', mode: 'manual', startedAt: ago(5), steps: [], apps: [], progress: null, errors: 0 } satisfies JobState;
const booking = { from: ago(30), to: ago(-60) };
const broken = { outOfService: true, text: 'headset', updatedAt: NOW };
const tournament = { id: 't', status: 'active', pcIds: [8], startAt: ago(10) } as Tournament;

const hallOf = (rows: Array<[PcRecord, PcRuntime]>, tournaments: Tournament[] = []): HallData => ({
  pcs: rows.map(([p]) => p),
  runtimes: Object.fromEntries(rows.map(([p, r]) => [p.id, r])),
  tournaments,
  nowMs: NOW,
});

/** One PC of every kind. */
const mixed = hallOf(
  [
    [pc(1), on(1)],
    [pc(2), on(2, { occupancy: 'occupied' })],
    [pc(3), on(3, { occupancy: 'unknown' })],
    [pc(4, { reservation: booking }), on(4)],
    [pc(5), on(5, { state: 'updating', job })],
    [pc(6), on(6, { pendingPower: { action: 'shutdown', at: ago(-1) } })],
    [pc(7, { serviceNote: broken }), on(7)],
    [pc(8), on(8)],
    [pc(9), off(9)],
    [pc(10), off(10, { sleeping: true })],
    [pc(11), off(11, { wolSentAt: ago(1) })],
    [pc(12), off(12, { wolSentAt: ago(10) })],
    [pc(13, { serviceNote: broken }), off(13)],
    [pc(14), off(14, { link: 'auth-failed' })],
    [pc(15, { role: 'display' }), on(15)],
    [pc(16, { serviceNote: broken, reservation: booking }), on(16)],
  ],
  [tournament],
);

describe('one word per PC', () => {
  it('names the state', () => {
    const s = summarizeHall(mixed, DEFAULT_ALERTS);
    expect(Object.fromEntries(s.list.map((x) => [x.pc.id, x.state]))).toEqual({
      1: 'free', 2: 'busy', 3: 'maybe', 4: 'reserved', 5: 'work', 6: 'leaving', 7: 'repair', 8: 'reserved',
      9: 'off', 10: 'asleep', 11: 'starting', 12: 'off', 13: 'repair', 14: 'lost', 16: 'repair',
    });
    expect(s.counts.reduce((sum, c) => sum + c.n, 0)).toBe(15);
    expect(s.attention).toBe(2);
    expect(s.problems.map((p) => [p.kind, p.ids])).toEqual([['noStart', [12]], ['key', [14]]]);
  });

  it('a guest matters more than anything else, and the relay changes nothing', () => {
    expect(pcState(pc(1, { serviceNote: broken, reservation: booking }), on(1, { occupancy: 'occupied', state: 'updating', job, lastJob: { ...job, result: 'errors' } }), [], NOW)).toBe('busy');
    expect(pcState(pc(1), on(1, {}, { via: 'relay' }), [], NOW)).toBe('free');
    expect(pcIssues(pc(1), on(1, {}, { via: 'relay' }), DEFAULT_ALERTS, NOW)).toEqual([]);
  });

  it('survives a PC without any data', () => {
    expect(pcState(pc(1), undefined, [], NOW)).toBe('off');
    expect(pcState(pc(1), on(1, {}, { status: null }), [], NOW)).toBe('maybe');
    expect(pcIssues(pc(1), undefined, DEFAULT_ALERTS, NOW)).toEqual([]);
    expect(summarizeHall(hallOf([]), DEFAULT_ALERTS)).toEqual({ list: [], counts: [], attention: 0, problems: [] });
  });

  it('a PC turned on, used and turned off again did not fail to start', () => {
    expect(pcIssues(pc(1), off(1, { wolSentAt: ago(30), lastSeen: ago(5) }), DEFAULT_ALERTS, NOW)).toEqual([]);
    expect(pcIssues(pc(1), off(1, { wolSentAt: ago(300) }), DEFAULT_ALERTS, NOW)).toEqual([]);
  });

  it('finds what needs somebody, but not on a PC under repair', () => {
    const sick = on(1, {
      lastJob: { ...job, result: 'errors' },
      disks: [{ drive: 'C:', freeBytes: 0.5 * GB, totalBytes: 500 * GB }, { drive: 'D:', freeBytes: 400 * GB, totalBytes: 500 * GB }],
      health: { ramTotalGb: 4, refreshRateHz: 60, ssd: [{ model: 'x', healthStatus: 'Unhealthy', wearPct: 1 }], gpuTempC: 110, cpuTempC: null } as AgentStatus['health'],
    });
    const alerts = { ...DEFAULT_ALERTS, minRamGb: 16, minRefreshRateHz: 240, maxGpuTempC: 85, maxSsdWearPct: 80, zoneThresholds: {} };
    const issues = pcIssues(pc(1), sick, alerts, NOW);
    expect(issues.map((i) => i.kind)).toEqual(['ssd', 'gpu', 'disk', 'ram', 'job', 'hz']);
    expect(issues.find((i) => i.kind === 'disk')?.detail).toBe('C: 0.5 GB');
    expect(pcIssues(pc(1, { serviceNote: broken }), sick, alerts, NOW)).toEqual([]);
  });

  it('mentions a guest who may have left', () => {
    const idle = (idleSec: number, occupancy: 'occupied' | 'free' = 'occupied') => idleMinutes(on(1, { occupancy, presence: { user: '', idleSec, locked: false, foreground: '', foregroundTitle: '' } }));
    expect([idle(60), idle(25 * 60), idle(25 * 60, 'free')]).toEqual([null, 25, null]);
  });
});

describe('commands for several PCs', () => {
  it('turns off and restarts only free PCs', () => {
    for (const action of ['shutdown', 'restart'] as const) {
      const plan = bulkPlan(action, mixed);
      expect(plan.ready).toEqual([1, 7]);
      expect(plan.left).toEqual([
        { state: 'busy', ids: [2] },
        { state: 'reserved', ids: [4, 8, 16] },
        { state: 'maybe', ids: [3] },
        { state: 'work', ids: [5] },
        { state: 'leaving', ids: [6] },
      ]);
    }
  });

  it('turns on what is off, except PCs under repair, already starting or out of control', () => {
    const plan = bulkPlan('wake', mixed);
    expect(plan.ready).toEqual([9, 10, 12]);
    expect(plan.left).toEqual([{ state: 'starting', ids: [11] }, { state: 'repair', ids: [13] }, { state: 'lost', ids: [14] }]);
  });

  it('explains a failure by what happened', () => {
    const run = startTrackedRun('shutdown', [1, 2], {}, NOW);
    expect(failKind(run, { id: 1, step: 'error', pct: null, note: 'timeoutPower' }, on(1))).toBe('off');
    expect(failKind(run, { id: 1, step: 'error', pct: null, message: 'x' }, off(1))).toBe('away');
    expect(failKind(run, { id: 1, step: 'error', pct: null, message: 'x' }, on(1))).toBe('send');
    expect(failKind({ ...run, action: 'wake' }, { id: 1, step: 'error', pct: null, message: 'x' }, off(1))).toBe('send');
  });
});

/* ---------- what a person reads ---------- */

const textOf = (el: ReactElement, lang: AppLanguage = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { lang, children: el }))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const noop = () => undefined;
const screen = (hall: HallData) =>
  createElement(PcsSimple, { pcs: hall.pcs, setPcs: noop, runtimes: hall.runtimes, settings: defaultSettings('0123456789abcdef'), onSettingsSaved: noop, hasActiveAnnouncement: false, onOpenAnnounce: noop });
const panel = (hall: HallData, id: number) =>
  textOf(createElement(PcPanel, { item: summarizeHall(hall, DEFAULT_ALERTS).list.find((x) => x.pc.id === id)!, rt: hall.runtimes[id], hall, busy: false, onRun: noop, onMessage: noop, onNote: noop, onReserve: noop, onFixHz: noop, onClose: noop }));

describe('screen', () => {
  it('says how the hall is doing, and does nothing by itself', () => {
    expect(textOf(screen(hallOf([])))).toContain('There are no PCs here yet');
    const good = textOf(screen(hallOf([[pc(1), on(1)], [pc(2), on(2, { occupancy: 'occupied' })]])));
    expect(good).toContain('Free: 1');
    expect(good).toContain('Everything is fine');
    const bad = textOf(screen(hallOf([[pc(1), off(1, { link: 'auth-failed' })], [pc(2), off(2, { link: 'auth-failed' })]])));
    expect(bad).toContain('Needs attention: 2');
    expect(bad).toContain('Tell the owner');
    expect(runAction).not.toHaveBeenCalled();
  });

  it('offers only what works on this PC', () => {
    expect(panel(mixed, 1)).toMatch(/Write to the guest.*Restart.*Turn off/);
    expect(panel(mixed, 9)).toContain('Turn on');
    expect(panel(mixed, 9)).not.toMatch(/Restart|Turn off|Write/);
    expect(panel(mixed, 14)).not.toMatch(/Restart|Turn off|Turn on|Write/);
    expect(panel(mixed, 6)).toContain('Do not turn off');
    // sleep only for a PC that answers; a booking may be made for any PC
    expect(panel(mixed, 1)).toContain('Sleep');
    expect(panel(mixed, 9)).not.toContain('Sleep');
    expect(panel(mixed, 9)).toContain('Book');
  });

  it('lists the PCs before a command for several', () => {
    const bulk = (action: 'shutdown' | 'restart' | 'wake', preselect?: number[]) => textOf(createElement(BulkDialog, { action, preselect, hall: mixed, onRun: noop, onClose: noop }));
    expect(bulk('shutdown')).toContain('These will turn off: #1, #7.');
    expect(bulk('shutdown')).toContain('Playing: #2');
    expect(bulk('shutdown')).toContain('Turn off: 2');
    expect(bulk('restart', [])).toContain('Restart: 0');
    // A retry never reaches a PC that is not free any more.
    expect(bulk('shutdown', [2, 7])).toContain('These will turn off: #7.');
  });

  it('shows what came of a command on every PC', () => {
    const run = withResults(startTrackedRun('shutdown', [1, 2, 9], mixed.runtimes, NOW), [
      { pcId: 1, ok: true, message: '' },
      { pcId: 2, ok: false, message: 'boom' },
      { pcId: 9, ok: true, message: '' },
    ]);
    const said = textOf(createElement(RunResult, { run, runtimes: mixed.runtimes, nowMs: NOW + 1000, onRetry: noop, onClose: noop }));
    expect(said).toMatch(/Turning off: #1.*Turned off: #9.*Did not work: #2.*Try again.*boom/);
  });

  it('offers ready messages in every language', () => {
    for (const lang of ['uk', 'pl', 'en'] as const) {
      const said = textOf(createElement(MessageDialog, { pc: pc(1), online: true, onClose: noop }), lang);
      expect(said).not.toMatch(/ez\.|\{\w+\}/);
    }
  });
});
