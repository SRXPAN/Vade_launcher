import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  defaultBuiltinRules,
  defaultSettings,
  RULE_ACTION_IDS,
  RULE_COMPARE_OPS,
  RULE_CONDITION_KINDS,
  RULE_EVENT_TYPES,
  sanitizeRulesConfig,
  type AgentStatus,
  type AppLanguage,
  type AppSettings,
  type AutomationRule,
  type PcRecord,
  type PcRuntime,
  type RuleActionId,
  type RuleActionStep,
  type RuleCondition,
  type RuleRunLogEntry,
  type RulesConfig,
  type RuleWhen,
  type SiteContentHours,
} from '@vade/protocol';

vi.hoisted(() => void ((globalThis as { window?: unknown }).window = { vade: {} }));

import { DICTIONARIES, I18nProvider, translate } from '../src/renderer/i18n';
import { ACTION_WORD, describeRule, groupRuns, helperDangers, isPartly, lastDay, lastRun, modeOf, modeSteps, nextRun, reachNow, runLook, type HallNow, type Say, type TvNames } from '../src/renderer/simple/rulesModel';
import { AllowDialog, HelpersScreen, type HelperFacts } from '../src/renderer/simple/rulesParts';

const say = (lang: AppLanguage): Say => (k, p) => translate(lang, k, p);
const en = say('en');

// Saturday 2026-12-05, 11:00 in Warsaw
const NOW = new Date('2026-12-05T10:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: `00:00:00:00:00:0${id % 10}`, zone: 'Regular', ...over });
const rt = (pcId: number, status: Partial<AgentStatus> | null): PcRuntime => ({
  pcId,
  link: status ? 'online' : 'offline',
  info: null,
  status: status && { state: 'idle', job: null, lastJob: null, nextRunAt: null, pendingPower: null, configRev: null, steamcmdInstalled: true, dryRun: false, occupancy: 'free', ...status },
  sleeping: false,
  lastSeen: null,
  lastError: null,
  wolSentAt: null,
});
const settings = (edit: (s: AppSettings) => void = () => undefined): AppSettings => {
  const s = defaultSettings('test-key');
  s.schedule.enabled = true;
  s.detector.enabled = true;
  s.maintenance.after.action = 'shutdown';
  edit(s);
  return s;
};
const hall = (edit?: (s: AppSettings) => void, pcs = [pc(1), pc(2), pc(3, { zone: 'VIP' }), pc(9, { zone: 'TV', role: 'display' })]): HallNow => ({
  pcs,
  runtimes: { 1: rt(1, null), 2: rt(2, { occupancy: 'occupied' }), 3: rt(3, {}), 9: rt(9, {}) },
  settings: settings(edit),
});
const NAMES: TvNames = {
  scenes: [
    { id: 'map_promo', name: 'Map', type: 'map_promo' },
    { id: 'night', name: 'Night', type: 'night' },
    { id: 'p1', name: 'Weekend', type: 'prices' },
    { id: 'p2', name: 'Workdays', type: 'prices' },
  ],
  screens: [
    { id: 'default', name: 'Bar' },
    { id: 'tv-2', name: 'Lounge' },
  ],
};

const EVENT: RuleWhen = { kind: 'event', event: 'pc.offline' };
const SIX: RuleWhen = { kind: 'schedule', time: '06:00' };
const rule = (then: RuleActionStep[], over: Partial<AutomationRule> = {}): AutomationRule => ({ id: 'r', name: 'Helper', enabled: true, when: SIX, if: [], then, cooldownMin: 0, ...over });
const tell = (r: AutomationRule, h = hall(), names: TvNames | undefined = NAMES, t = en) => describeRule(r, h, names, t);
const does = (step: RuleActionStep, when: RuleWhen = SIX, h = hall()) => tell(rule([step], { when }), h)!.replace(/^[^:]*(06:00|network): |\.$/g, '');
const when = (w: RuleWhen, over: Partial<AutomationRule> = {}) => tell(rule([], { when: w, ...over }))!.split(': does nothing')[0];
const only = (c: RuleCondition, w: RuleWhen = SIX) => /but only if (.*): does nothing/.exec(tell(rule([], { when: w, if: [c] }))!)![1];

describe('simple rules: one sentence', () => {
  it('tells every trigger', () => {
    const events = Object.fromEntries(RULE_EVENT_TYPES.map((event) => [event, when({ kind: 'event', event })]));
    expect(events).toEqual({
      'pc.error_in_session': 'When an error happens on a PC someone is playing on',
      'pc.offline': 'When a PC turns off or drops off the network',
      'pc.disk_crit': 'When a PC disk has almost no space left',
      'tv.screen_offline': 'When a TV has not answered for 1 min or longer',
      'occupancy.changed': 'Every time the number of busy PCs changes',
    });
    expect(when({ kind: 'event', event: 'tv.screen_offline', offlineMin: 5 })).toContain('for 5 min or longer');
    // the engine does not wait for these minutes with PCs, so the sentence does not promise it
    expect(when({ kind: 'event', event: 'pc.offline', offlineMin: 30 })).not.toContain('30');
    expect(when(SIX)).toBe('Every day at 06:00');
    expect(when({ kind: 'schedule', relativeTo: 'open', offsetMin: -10 })).toBe('Every day, 10 min before opening');
    expect(when({ kind: 'schedule', relativeTo: 'close', offsetMin: 0, days: [5, 6] })).toBe('Fri, Sat, at closing time');
  });

  it('tells every condition', () => {
    expect(RULE_COMPARE_OPS.map((op) => only({ kind: 'occupancy_pct', op, value: 70 }))).toEqual([
      '70% of PCs or more are busy',
      '70% of PCs or fewer are busy',
      'more than 70% of PCs are busy',
      'fewer than 70% of PCs are busy',
      'exactly 70% of PCs are busy',
    ]);
    expect(only({ kind: 'occupancy_pct', op: '>=', value: 70, zone: 'VIP' })).toBe('70% of PCs or more are busy (zone “VIP”)');
    expect(only({ kind: 'time_range', from: '20:00', to: '02:00' })).toBe('it is between 20:00 and 02:00');
    expect(only({ kind: 'day_of_week', days: [0, 5] })).toBe('today is one of these days: Fri, Sun');
    expect(only({ kind: 'zone', zone: 'VIP' })).toBe('the club has the zone “VIP”');
    expect(only({ kind: 'zone', zone: 'VIP' }, EVENT)).toBe('this PC is in the zone “VIP”');
    expect(only({ kind: 'pc_state', state: 'free' }, EVENT)).toBe('the state of this PC is now “free”');
    expect(only({ kind: 'pc_state', state: 'free', minCount: 3, zone: 'VIP' }, EVENT)).toBe('PCs in the state “free” number at least 3 (zone “VIP”)');
    expect(only({ kind: 'pc_state', state: 'error' })).toBe('PCs in the state “error” number at least 1');
    expect(new Set(RULE_CONDITION_KINDS).size).toBe(5);
  });

  it('tells every action, for the PC of the event and for the whole hall', () => {
    const night = 'starts the night work from the “Schedule & tasks” tab';
    const tab = translate('en', 'nav.schedule');
    const texts: Record<RuleActionId, string> = {
      'hall.open': 'turns on all PCs, except those under repair; turns on the TVs and the picture on them; switches all TVs to the picture “Hall map and banners”; says on this computer how many PCs are ready',
      'hall.close': `closes programs and removes guests’ sign-ins on all PCs, but only where nobody is playing; ${night} on all PCs (only PCs in the schedule; it turns on those that are off and skips busy ones), and at the end turns the PCs off; switches all TVs to the picture “Night Mode”; turns off all TVs`,
      'pc.wol': 'turns on this PC if off',
      'pc.clean_logins': 'closes programs and removes guests’ sign-ins on this PC, but only where nobody is playing',
      'queue.start': `${night} on this PC (only PCs in the schedule; it turns on those that are off and skips busy ones), and at the end leaves the PCs on`,
      'tv.ensure_server': 'turns on the picture on the TVs if it is not working',
      'tv.set_scene': 'switches all TVs to the picture “Hall map and banners”',
      'tv.prune_expired': 'deletes banners whose time is over, for good, and publishes this to the website',
      'display.power': 'turns on all TVs',
      'screen.reload': 'reloads the TV “Bar”',
      'diag.screenshot': 'takes a picture of the screen on this PC',
      'diag.restart_launcher': 'forces Steam to close on this PC and opens it again, even if someone is playing',
      'pc.incident_recover': 'takes a picture of the screen on this PC, forces Steam to close and opens it again, even if someone is playing, and if the error stays, marks the PC as “under repair” and warns you',
      'pc.set_service_note': 'marks this PC as “under repair” with the note “marked by a helper”',
      'notify.alert': 'shows a message on this computer that it acted',
    };
    const map = translate('en', 'ez.tv.picMapPromo');
    for (const action of RULE_ACTION_IDS) {
      expect(does({ action }, EVENT), action).toBe(texts[action].replaceAll('Schedule & tasks', tab).replaceAll('Hall map and banners', map).replaceAll('Night Mode', translate('en', 'tv.sceneType.night')));
    }
  });

  it('follows the options of the actions', () => {
    expect(does({ action: 'pc.wol' })).toBe('turns on all PCs if off');
    expect(does({ action: 'pc.wol', args: { zone: 'VIP' } }, EVENT)).toBe('turns on the PCs in the zone “VIP” if off');
    expect(does({ action: 'pc.clean_logins', args: { pcId: 2, zone: 'VIP' } })).toContain('on PC 2,');
    expect(does({ action: 'diag.restart_launcher', args: { pcId: 2, app: 'riot' } })).toBe('forces Riot to close on PC 2 and opens it again, even if someone is playing');
    // without an event there is no PC to act on
    for (const action of ['diag.screenshot', 'diag.restart_launcher', 'pc.incident_recover', 'pc.set_service_note'] as const) expect(does({ action })).toContain('will not work');
    expect(does({ action: 'pc.set_service_note', args: { note: 'PC {{pcId}} is $& broken' } }, EVENT)).toBe('marks this PC as “under repair” with the note “PC … is & broken”');
    expect(does({ action: 'pc.set_service_note', args: { note: 'ok', outOfService: false } }, EVENT)).toContain('removes the “under repair” mark');
    expect(does({ action: 'notify.alert', args: { message: 'Look at {{screenId}}' } })).toBe('shows the message “Look at …” on this computer');
    expect(does({ action: 'notify.alert', args: { message: 'All good.' } })).toBe('shows the message “All good” on this computer');
    expect(does({ action: 'tv.prune_expired', args: { publish: false } })).toBe('deletes banners whose time is over, for good');
    expect(does({ action: 'display.power', args: { state: 'off', screenId: 'tv-2' } })).toBe('turns off the TV “Lounge”');
    expect(does({ action: 'tv.set_scene', args: { scene: 'p2', screenId: 'tv-2' } })).toBe('switches the TV “Lounge” to the picture “Workdays”');
    expect(does({ action: 'tv.set_scene', args: { scene: 'gone' } })).toBe('will not change the picture on the TVs, because there is no “gone”');
    expect(tell(rule([{ action: 'tv.set_scene', args: { scene: 'gone' } }]), hall(), undefined as never)).toContain('gone');
    expect(tell(rule([{ action: 'screen.reload' }], { when: { kind: 'event', event: 'tv.screen_offline' } }))).toContain('reloads this TV');
    const close = does({ action: 'hall.close', args: { startQueue: false, powerOffTv: false } });
    expect(close).not.toMatch(/night work|turns off/);
    expect(does({ action: 'hall.open', args: { powerTv: false, zone: 'VIP' } })).toMatch(/^turns on the PCs in the zone “VIP”.*computers of the TVs/);
  });

  it('never hides that PCs go off or that a game may break off', () => {
    const real: RuleActionStep = { action: 'queue.start', args: { mode: 'manual' } };
    expect(does(real)).toContain('at the end turns the PCs off');
    expect(does(real, SIX, hall((s) => (s.maintenance.after.action = 'sleep')))).toContain('puts the PCs to sleep');
    expect(does(real, SIX, hall(undefined, [pc(1), pc(2, { overrides: { afterAction: 'sleep' } })]))).toContain('at the end turns the PCs off or puts the PCs to sleep');
    expect(does(real, SIX, hall((s) => (s.detector.enabled = false)))).toContain('cannot see whether someone is playing');
    expect(does(real, SIX, hall((s) => (s.schedule.enabled = false)))).toContain('will not start the night work');
    expect(helperDangers(rule([real]), hall())).toEqual({ game: false, off: true });
    expect(helperDangers(rule([real]), hall((s) => (s.detector.enabled = false)))).toEqual({ game: true, off: true });
    expect(helperDangers(rule([{ action: 'queue.start' }]), hall())).toEqual({ game: false, off: false });
    expect(helperDangers(rule([{ action: 'pc.incident_recover' }], { when: EVENT }), hall())).toEqual({ game: true, off: false });
    expect(helperDangers(rule([{ action: 'pc.incident_recover' }]), hall()).game).toBe(false);
  });

  it('puts the parts together, and says nothing rather than half of it', () => {
    const full = rule([{ action: 'pc.wol' }, { action: 'notify.alert' }], { when: EVENT, cooldownMin: 15, if: [{ kind: 'zone', zone: 'VIP' }, { kind: 'time_range', from: '10:00', to: '12:00' }] });
    expect(tell(full)).toBe(
      'When a PC turns off or drops off the network (at most once every 15 min for the whole club), but only if this PC is in the zone “VIP” and it is between 10:00 and 12:00: turns on this PC if off; shows a message on this computer that it acted.',
    );
    expect(tell(rule([], { cooldownMin: 60 }))).not.toContain('at most');
    expect(tell(rule([], { cooldownMin: 1440 }))).toContain('at most once every 1440 min');
    expect(tell(rule([{ action: 'pc.explode' } as unknown as RuleActionStep]))).toBeNull();
    expect(tell(rule([], { if: [{ kind: 'moon' } as unknown as RuleCondition] }))).toBeNull();
    expect(tell(rule([], { when: { kind: 'event', event: 'pc.new' } as unknown as RuleWhen }))).toBeNull();
    for (const lang of Object.keys(DICTIONARIES) as AppLanguage[]) for (const r of [full, ...defaultBuiltinRules()]) expect(tell(r, hall(), NAMES, say(lang))).not.toMatch(/[{}]|ez\.|undefined/);
  });
});

describe('simple rules: practice and pause', () => {
  it('never lets helpers act on the way to another mode', () => {
    expect([modeOf({ stopped: true, dryRun: true }), modeOf({ stopped: false, dryRun: true }), modeOf({ stopped: false, dryRun: false })]).toEqual(['pause', 'practice', 'live']);
    for (const stopped of [true, false])
      for (const dryRun of [true, false])
        for (const to of ['live', 'practice', 'pause'] as const) {
          let cur = { stopped, dryRun };
          const start = modeOf(cur);
          const steps = modeSteps(cur, to);
          steps.forEach((s, i) => {
            cur = { ...cur, [s.flag]: s.value };
            if (i < steps.length - 1) expect(modeOf(cur)).toBe(start);
          });
          expect(modeOf(cur)).toBe(to);
        }
    expect(modeSteps({ stopped: true, dryRun: false }, 'pause')).toEqual([{ flag: 'stopped', value: true }]);
  });

  it('knows the next time', () => {
    const hours = { mon: '12:00-00:00', tue: '12:00-00:00', wed: '12:00-00:00', thu: '12:00-00:00', fri: '12:00-00:00', sat: '12:00-23:00', sun: 'closed', exceptions: [] } as unknown as SiteContentHours;
    expect(nextRun(EVENT, NOW, hours)).toEqual({ kind: 'event' });
    expect(nextRun(SIX, NOW, undefined)).toEqual({ kind: 'at', day: 1, time: '06:00', spare: false });
    expect(nextRun({ ...SIX, days: [6] }, NOW, undefined)).toMatchObject({ day: 7 });
    expect(nextRun({ kind: 'schedule', relativeTo: 'close', offsetMin: 0 }, NOW, hours)).toEqual({ kind: 'at', day: 0, time: '23:00', spare: false });
    expect(nextRun({ kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50', days: [0] }, NOW, hours)).toEqual({ kind: 'at', day: 1, time: '09:50', spare: true });
    expect(nextRun({ kind: 'schedule', relativeTo: 'open', days: [0] }, NOW, hours)).toEqual({ kind: 'never' });
    expect(nextRun({ kind: 'schedule', relativeTo: 'open' }, NOW, undefined)).toEqual({ kind: 'unknown' });
  });

  it('checks the hall like the detailed view', () => {
    const restart = rule([{ action: 'diag.restart_launcher' }], { id: 'a', when: EVENT });
    const wake = rule([{ action: 'pc.wol' }], { id: 'b', if: [{ kind: 'time_range', from: '01:00', to: '02:00' }] });
    const r = reachNow([restart, wake, rule([{ action: 'diag.screenshot' }], { id: 'c' })], hall(), NOW);
    expect(r).toMatchObject({ touched: [1, 2, 3], busy: [2], broken: [2] });
    expect(r.rows.map((x) => x.notes.map((w) => w.key))).toEqual([['rulesViz.risk.session', 'rulesViz.risk.allPcs'], [], ['rulesViz.risk.needsPc']]);
    expect(reachNow([rule([{ action: 'hall.close' }])], hall(), NOW).rows[0].notes.map((n) => [n.key, n.level])).toEqual([
      ['rulesViz.risk.cleanSpared', 'ok'],
      ['rulesViz.risk.queueDeferred', 'ok'],
    ]);
    // a condition on the clock does not make the check look harmless
    expect(reachNow([wake], hall(), NOW).touched).toEqual([1]);
    expect(reachNow([], hall(), NOW)).toEqual({ rows: [], touched: [], broken: [], busy: [] });
  });
});

let seq = 0;
const run = (over: Partial<RuleRunLogEntry> = {}): RuleRunLogEntry => ({ id: `run-${++seq}`, ts: ago(seq), ruleId: 'r', ruleName: 'Helper', trigger: 'event:pc.offline', dryRun: false, outcome: 'executed', actionsAttempted: 1, actionsExecuted: 1, steps: [], summary: '', ...over });

describe('simple rules: what happened lately', () => {
  it('does not call a half-done job done', () => {
    const step = (action: RuleActionId, message: string) => ({ action, ok: true, message });
    expect(isPartly(step('pc.wol', 'WoL: 1/3'))).toBe(true);
    expect(isPartly(step('pc.wol', 'WoL: 3/3'))).toBe(false);
    expect(isPartly(step('hall.open', 'Ready: 0/20, TV: OK, displays: 2/2'))).toBe(false);
    expect(isPartly(step('hall.open', 'Ready: 0/20, TV: err, displays: 0/0'))).toBe(true);
    expect(isPartly(step('hall.open', 'Ready: 0/20, TV: OK, displays: 1/2'))).toBe(true);
    expect(isPartly(step('notify.alert', 'Tournament 1/8'))).toBe(false);
    expect(runLook(run({ steps: [step('hall.close', 'Cleaned: 2/5, TV: 1/1')] }))).toBe('partly');
    expect(runLook(run({ outcome: 'skipped_rate_limit', actionsExecuted: 1, actionsAttempted: 3 }))).toBe('failed');
    expect(runLook(run({ outcome: 'skipped_rate_limit', actionsExecuted: 0 }))).toBe('skipped');
    expect(runLook(run({ steps: undefined as never }))).toBe('done');
  });

  it('folds repeated skips and keeps failures', () => {
    const cool = () => run({ outcome: 'skipped_cooldown' });
    const logs = [cool(), run({ ruleId: 'x', outcome: 'skipped_cooldown' }), cool(), run({ outcome: 'error' }), cool(), run({ outcome: 'dry_run', dryRun: true }), run(), run()];
    expect(groupRuns(logs).map((g) => [g.entry.ruleId, g.entry.outcome, g.times])).toEqual([
      ['r', 'skipped_cooldown', 2],
      ['x', 'skipped_cooldown', 1],
      ['r', 'error', 1],
      ['r', 'skipped_cooldown', 1],
      ['r', 'dry_run', 1],
      ['r', 'executed', 1],
      ['r', 'executed', 1],
    ]);
    expect(groupRuns(logs, 3)).toHaveLength(3);
    expect(lastRun(logs, 'r')?.outcome).toBe('error');
    expect(lastRun(logs, 'x')).toBeUndefined();
    expect(lastDay(logs, NOW)).toEqual({ runs: 3, bad: 1, practice: 1 });
    expect(lastDay([run({ ts: ago(3000) })], NOW)).toEqual({ runs: 0, bad: 0, practice: 0 });
  });
});

describe('simple rules: the screen', () => {
  const config = (over: Partial<RulesConfig> = {}): RulesConfig => ({ ...sanitizeRulesConfig({}), ...over });
  const facts = (h = hall()): HelperFacts => ({ hall: h, names: NAMES, hours: undefined, now: NOW });
  const show = (cfg: RulesConfig, logs: RuleRunLogEntry[] = [], h = hall(), lang: AppLanguage = 'uk') =>
    renderToStaticMarkup(createElement(I18nProvider, { lang, children: createElement(HelpersScreen, { config: cfg, logs, facts: facts(h), busy: false, onMode: () => undefined, onToggle: () => undefined }) }));
  const ask = (rules: AutomationRule[], mode: 'live' | 'practice' | 'pause', one = false) =>
    renderToStaticMarkup(createElement(I18nProvider, { lang: 'uk', children: createElement(AllowDialog, { rules, one, mode, facts: facts(), onYes: () => undefined, onClose: () => undefined }) }));
  const builtins = (...on: string[]) => defaultBuiltinRules().map((r) => ({ ...r, enabled: on.some((x) => r.id.includes(x)) }));
  const bad = [
    run({ ruleId: 'builtin-incident-triage', outcome: 'error', steps: [{ action: 'pc.incident_recover', ok: false, message: 'PC 2 is marked' }] }),
    run({ ruleId: 'builtin-tv-offline', outcome: 'skipped_cooldown' }),
    run({ ruleId: 'builtin-close-hall', outcome: 'dry_run', dryRun: true, trigger: 'manual', steps: [{ action: 'hall.close', ok: true, dryRun: true, message: '[dry-run] {"waitFree":true}' }] }),
    run({ ruleId: 'gone', ruleName: 'Old one', steps: [{ action: 'pc.wol', ok: true, message: 'WoL: 1/3' }] }),
  ];

  it('shows an empty tab, an ordinary day and everything going wrong', () => {
    const empty = show(config({ rules: [] }));
    expect(empty).not.toContain('ez-rules-helper');

    const usual = show(config({ rules: builtins('close', 'prune') }), [run({ ruleId: 'builtin-prune-banners' })]);
    expect(usual.match(/ez-rules-helper is-on is-live/g)).toHaveLength(2);
    expect(usual).toMatch(/aria-checked="true"[^>]*ez-choice-btn is-on/);

    const paused = show(config({ rules: builtins('close', 'incident', 'tv'), stopped: true, dryRun: true }), bad);
    expect(paused).toContain('ez-rules-say is-pause');
    expect(paused).not.toMatch(/is-live|is-practice"><span class="ez-card-ico|waitFree/);
    expect(paused).toContain('PC 2 is marked');
    expect(show(config({ rules: builtins('close'), dryRun: true }))).toContain('is-on is-practice');

    for (const html of [empty, usual, paused, show(config({ rules: builtins('close') }), bad, hall(), 'pl')]) expect(html).not.toMatch(/\{\w+\}|ez\.rules|undefined/);
  });

  it('asks before helpers may act and points at the risk', () => {
    const risky = ask([rule([{ action: 'diag.restart_launcher' }], { when: EVENT })], 'live', true);
    expect(risky).toContain('btn ez-rules-btn danger solid');
    expect(risky).toContain('role="alert"');
    const calm = ask(builtins('prune').filter((r) => r.enabled), 'pause');
    expect(calm).toContain('btn ez-rules-btn primary');
    expect(calm).toContain(translate('uk', 'ez.rules.leadMissed'));
    expect(ask([], 'practice')).toContain(translate('uk', 'ez.rules.leadNobody'));
  });

  it('has a short name for every action', () => {
    expect(Object.keys(ACTION_WORD).sort()).toEqual([...RULE_ACTION_IDS].sort());
  });
});
