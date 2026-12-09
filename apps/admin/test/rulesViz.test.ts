import { describe, expect, it } from 'vitest';
import { defaultSettings, type AgentStatus, type AutomationRule, type PcRecord, type PcRuntime } from '@vade/protocol';
import { translate, type I18nKey } from '../src/renderer/i18n';
import {
  affectedIds,
  assessRisk,
  checkRule,
  condTitle,
  diffChecks,
  idsText,
  ruleChanges,
  ruleScope,
  scheduleToday,
  stepBadge,
  whenTitle,
  type CheckInput,
} from '../src/renderer/viz/rulesPlan';

const tr = (k: string, p?: Record<string, string | number>) => translate('en', k as I18nKey, p);

const status = (over: Partial<AgentStatus> = {}): AgentStatus => ({
  state: 'idle',
  job: null,
  lastJob: null,
  nextRunAt: null,
  pendingPower: null,
  configRev: null,
  steamcmdInstalled: true,
  dryRun: false,
  occupancy: 'free',
  ...over,
});

const rt = (pcId: number, link: PcRuntime['link'] = 'online', over: Partial<AgentStatus> = {}): PcRuntime => ({
  pcId,
  link,
  info: null,
  status: link === 'online' ? status(over) : null,
  sleeping: false,
  lastSeen: null,
  lastError: null,
  wolSentAt: null,
});

// Saturday 2026-12-05, 11:00 in Europe/Warsaw
const NOW = new Date('2026-12-05T10:00:00.000Z');

function input(over: Partial<CheckInput> = {}): CheckInput {
  const pcs: PcRecord[] = [
    { id: 1, ip: '10.0.0.1', mac: 'aa:bb:cc:dd:ee:01', zone: 'Regular' },
    { id: 2, ip: '10.0.0.2', mac: 'aa:bb:cc:dd:ee:02', zone: 'Regular' },
    { id: 3, ip: '10.0.0.3', mac: 'aa:bb:cc:dd:ee:03', zone: 'Stream' },
    { id: 4, ip: '10.0.0.4', mac: 'aa:bb:cc:dd:ee:04', zone: 'Stream' },
    { id: 91, ip: '10.0.0.91', mac: 'aa:bb:cc:dd:ee:91', zone: 'Display', role: 'display', screenId: 'lobby' },
  ];
  const settings = defaultSettings('test-key');
  settings.schedule.enabled = true;
  return {
    pcs,
    runtimes: {
      1: rt(1, 'offline'),
      2: rt(2, 'online', { occupancy: 'free' }),
      3: rt(3, 'online', { occupancy: 'occupied' }),
      4: rt(4, 'online', { occupancy: 'free' }),
      91: rt(91, 'online'),
    },
    settings,
    now: NOW,
    ...over,
  };
}

const rule = (over: Partial<AutomationRule>): AutomationRule => ({
  id: 'r1',
  name: 'Test',
  enabled: true,
  when: { kind: 'schedule', time: '23:55' },
  if: [],
  then: [{ action: 'notify.alert', args: {} }],
  cooldownMin: 10,
  ...over,
});

describe('visual v2 rules: dry check of whom a rule touches', () => {
  it('close hall: cleans only free online PCs, spares occupied and offline ones, queues scheduled PCs', () => {
    const r = rule({ when: { kind: 'schedule', relativeTo: 'close', offsetMin: 0, time: '23:55' }, then: [{ action: 'hall.close', args: {} }] });
    const c = checkRule(r, input());
    expect(c.scope).toBe('club');
    expect(c.fires).toBe(true);
    const row = (id: number) => c.rows.find((x) => x.id === id)!;
    expect(row(2).effects).toContain('clean');
    expect(row(3).effects).not.toContain('clean');
    expect(row(3).skips.map((s) => s.reason)).toContain('occupied');
    expect(row(1).skips.map((s) => s.reason)).toContain('offline');
    expect(c.cleanSparedIds).toEqual([3]);
    expect(c.queueDeferredIds).toEqual([3]);
    expect(c.displayIds).toEqual([91]);
    expect(c.rows.map((x) => x.id)).toEqual([1, 2, 3, 4]);
    const risk = assessRisk(r, c);
    expect(risk.level).toBe('ok');
    expect(risk.items.map((i) => i.key)).toContain('rulesViz.risk.cleanSpared');
  });

  it('PC event: evaluates conditions per PC and reports the first failing one', () => {
    const r = rule({
      when: { kind: 'event', event: 'pc.offline' },
      if: [{ kind: 'zone', zone: 'Stream' }, { kind: 'pc_state', state: 'free' }],
      then: [{ action: 'pc.clean_logins', args: {} }, { action: 'notify.alert', args: {} }],
    });
    const c = checkRule(r, input());
    expect(c.scope).toBe('pc');
    const row = (id: number) => c.rows.find((x) => x.id === id)!;
    expect(row(1).verdict).toBe('blocked');
    expect(row(1).failed).toBe(0);
    expect(row(3).failed).toBe(1);
    expect(row(4).verdict).toBe('hit');
    expect(row(4).steps).toEqual([0]);
    expect(row(4).about).toEqual([1]);
    expect(c.hitIds).toEqual([4]);
    expect(c.conds[0].perPc).toBe(true);
    expect(c.conds[0].passCount).toBe(2);
    expect(c.eventNowIds).toEqual([1]);
  });

  it('"only where the event is now" limits PC-event rules to PCs in that state', () => {
    const r = rule({ when: { kind: 'event', event: 'pc.offline' }, then: [{ action: 'pc.wol', args: {} }] });
    const any = checkRule(r, input());
    expect(any.hitIds).toEqual([1]);
    expect(any.skipIds).toEqual([2, 3, 4]);
    const now = checkRule(r, input(), { onlyWhereEventNow: true });
    expect(now.hitIds).toEqual([1]);
    expect(now.rows.filter((x) => x.verdict === 'noEvent').map((x) => x.id)).toEqual([2, 3, 4]);
  });

  it('flags launcher restarts on occupied PCs as a risk for players', () => {
    const r = rule({ when: { kind: 'event', event: 'pc.error_in_session' }, then: [{ action: 'diag.restart_launcher', args: { app: 'steam' } }] });
    const c = checkRule(r, input());
    expect(c.sessionRiskIds).toEqual([3]);
    expect(c.busyHitIds).toEqual([3]);
    expect(assessRisk(r, c).level).toBe('err');
  });

  it('warns when a PC-only action has no event PC', () => {
    const r = rule({ when: { kind: 'schedule', time: '12:00' }, then: [{ action: 'diag.screenshot', args: {} }] });
    const c = checkRule(r, input());
    expect(c.needsEventPcSteps).toEqual([0]);
    const risk = assessRisk(r, c, { dryRun: true, stopped: false });
    expect(risk.level).toBe('warn');
    expect(risk.items.map((i) => i.key)).toEqual(expect.arrayContaining(['rulesViz.risk.needsPc', 'rulesViz.risk.dryRun']));
  });

  it('time conditions block the rule now; "ignore time" shows whom it touches at its own time', () => {
    const r = rule({ when: { kind: 'schedule', time: '23:00' }, if: [{ kind: 'time_range', from: '22:00', to: '06:00' }], then: [{ action: 'pc.clean_logins', args: {} }] });
    const blocked = checkRule(r, input());
    expect(blocked.fires).toBe(false);
    expect(blocked.failedGlobal).toBe(0);
    expect(blocked.conds[0].actual.time).toBe('11:00');
    expect(affectedIds(blocked)).toEqual([]);
    const atTime = checkRule(r, input(), { ignoreClock: true });
    expect(atTime.fires).toBe(true);
    expect(atTime.hitIds).toEqual([2, 4]);
    expect(atTime.conds[0].ignored).toBe(true);
  });

  it('before → after: diff of touched PCs and changed parts', () => {
    const before = rule({ when: { kind: 'event', event: 'pc.offline' }, if: [{ kind: 'zone', zone: 'Regular' }], then: [{ action: 'pc.clean_logins', args: { zone: '' } }] });
    const after = { ...before, if: [{ kind: 'zone' as const, zone: 'Stream' }] };
    const d = diffChecks(checkRule(before, input()), checkRule(after, input()));
    expect(d.before).toEqual([2]);
    expect(d.after).toEqual([4]);
    expect(d.added).toEqual([4]);
    expect(d.removed).toEqual([2]);
    expect(ruleChanges(before, after)).toEqual(['if']);
    expect(ruleChanges(before, { ...before, then: [{ action: 'pc.clean_logins', args: { zone: '' } }] })).toEqual([]);
    expect(ruleChanges(null, after)).toEqual(['when', 'if', 'then']);
  });

  it('writes the rule in plain language', () => {
    expect(ruleScope({ kind: 'event', event: 'occupancy.changed' })).toBe('club');
    expect(whenTitle({ kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50' }, tr)).toBe('Every day, 10 min before opening');
    expect(whenTitle({ kind: 'schedule', time: '06:00', days: [6, 1] }, tr)).toBe('Mon, Sat at 06:00');
    expect(condTitle({ kind: 'occupancy_pct', op: '>=', value: 70, zone: 'VIP' }, 'club', tr)).toBe('At least 70% of PCs occupied (zone VIP)');
    expect(condTitle({ kind: 'pc_state', state: 'free' }, 'pc', tr)).toBe('This PC is: free');
    expect(stepBadge([0])).toBe('1');
    expect(stepBadge([0, 2])).toBe('1+3');
    expect(stepBadge([0, 1, 2])).toBe('1+…');
    expect(idsText([1, 2, 3], 2)).toBe('1, 2… (+1)');
  });

  it('resolves today\'s schedule time from the club hours or the fallback time', () => {
    const hours = { mon: '10:00–23:00', tue: '10:00–23:00', wed: '10:00–23:00', thu: '10:00–23:00', fri: '10:00–23:00', sat: '12:00–23:00', sun: '12:00–23:00' };
    expect(scheduleToday({ kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50' }, NOW, hours as never)).toEqual({
      allowedToday: true,
      at: '11:50',
      passed: false,
      fallback: false,
    });
    expect(scheduleToday({ kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50' }, NOW)).toMatchObject({ at: '09:50', passed: true, fallback: true });
    expect(scheduleToday({ kind: 'schedule', time: '06:00', days: [1] }, NOW).allowedToday).toBe(false);
  });
});
