/**
 * Pure logic of the simple "automation" tab: a rule told in one sentence, what the helpers may do now, whom they
 * would touch and what they did lately. The words follow what the engine really does (main/rulesEngine.ts,
 * main/actionRegistry.ts, main/maintenanceQueue.ts), never what the rule is called. Nothing here runs anything.
 */
import {
  DEFAULT_TV_SCREEN_ID,
  getWarsawClockParts,
  isDisplayPc,
  isPcScheduled,
  type AfterAction,
  type AppSettings,
  type AutomationRule,
  type PcRecord,
  type PcRuntime,
  type RuleActionId,
  type RuleActionStep,
  type RuleCompareOp,
  type RuleCondition,
  type RuleEventType,
  type RuleRunLogEntry,
  type RulesConfig,
  type RuleStepResult,
  type RuleWhen,
  type SiteContentHours,
  type TvSceneType,
} from '@vade/protocol';
import { localizeMessage } from '../../shared/l10n';
import type { I18nKey } from '../i18n';
import { ACTION_REACH, assessRisk, checkRule, daysText, ruleScope, scheduleToday, STATE_KEY, whenTitle, type RiskItem, type RuleScope } from '../viz/rulesPlan';

export type Say = (key: I18nKey, params?: Record<string, string | number>) => string;

export interface HallNow {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime | undefined>;
  settings: AppSettings;
}

/** Names of the pictures and TVs; undefined while they are not loaded. */
export interface TvNames {
  scenes: Array<{ id: string; name: string; type: TvSceneType }>;
  screens: Array<{ id: string; name: string }>;
}

/* ---------- what the helpers may do ---------- */

export type HelpersMode = 'live' | 'practice' | 'pause';

/** The pause is stronger than practice: a paused engine does not even write down what it would do. */
export function modeOf(cfg: Pick<RulesConfig, 'stopped' | 'dryRun'>): HelpersMode {
  return cfg.stopped ? 'pause' : cfg.dryRun ? 'practice' : 'live';
}

export interface ModeStep {
  flag: 'stopped' | 'dryRun';
  value: boolean;
}

/** Calls that lead to a mode. The pause is lifted last, so a failure halfway leaves the helpers standing still. */
export function modeSteps(cfg: Pick<RulesConfig, 'stopped' | 'dryRun'>, to: HelpersMode): ModeStep[] {
  // Always sent: a resume may still be on its way.
  if (to === 'pause') return [{ flag: 'stopped', value: true }];
  const dryRun = to === 'practice';
  const out: ModeStep[] = [];
  if (cfg.dryRun !== dryRun) out.push({ flag: 'dryRun', value: dryRun });
  if (cfg.stopped) out.push({ flag: 'stopped', value: false });
  return out;
}

/* ---------- one sentence ---------- */

const EVENT: Record<Exclude<RuleEventType, 'tv.screen_offline'>, I18nKey> = {
  'pc.error_in_session': 'ez.rules.when.pcError',
  'pc.offline': 'ez.rules.when.pcOff',
  'pc.disk_crit': 'ez.rules.when.disk',
  'occupancy.changed': 'ez.rules.when.busy',
};
const BUSY: Record<RuleCompareOp, I18nKey> = {
  '>=': 'ez.rules.if.busyGte',
  '<=': 'ez.rules.if.busyLte',
  '>': 'ez.rules.if.busyGt',
  '<': 'ez.rules.if.busyLt',
  '==': 'ez.rules.if.busyEq',
};
const AFTER: Record<AfterAction, I18nKey> = {
  sleep: 'ez.rules.after.sleep',
  hibernate: 'ez.rules.after.hibernate',
  shutdown: 'ez.rules.after.shutdown',
  none: 'ez.rules.after.none',
};
export const PICTURE: Record<TvSceneType, I18nKey> = {
  map_promo: 'ez.tv.picMapPromo',
  map_only: 'ez.tv.picMap',
  prices: 'ez.tv.picPrices',
  promo_full: 'ez.tv.picBanners',
  stream: 'tv.sceneType.stream',
  tournament: 'tv.sceneType.tournament',
  announcement: 'tv.sceneType.announcement',
  night: 'tv.sceneType.night',
};
/** Short names of the actions, for the journal and the warnings */
export const ACTION_WORD: Record<RuleActionId, I18nKey> = {
  'hall.open': 'ez.rules.act.open',
  'hall.close': 'ez.rules.act.close',
  'pc.wol': 'ez.rules.act.wake',
  'pc.clean_logins': 'ez.rules.act.clean',
  'queue.start': 'ez.rules.act.queue',
  'tv.ensure_server': 'ez.rules.act.tvServer',
  'tv.set_scene': 'ez.rules.act.scene',
  'tv.prune_expired': 'ez.rules.act.prune',
  'display.power': 'ez.rules.act.power',
  'screen.reload': 'ez.rules.act.reload',
  'diag.screenshot': 'ez.rules.act.shot',
  'diag.restart_launcher': 'ez.rules.act.restart',
  'pc.incident_recover': 'ez.rules.act.recover',
  'pc.set_service_note': 'ez.rules.act.repair',
  'notify.alert': 'ez.rules.act.alert',
};
const AFTER_ORDER: readonly AfterAction[] = ['shutdown', 'hibernate', 'sleep', 'none'];
/** A repeat this rare can also hold back a rule that runs once a day */
const LONG_LIMIT_MIN = 720;

/** Text typed by the owner. Its {{places}} are filled in when the rule runs; other braces would confuse the dictionary. */
const typed = (v: unknown, max = 90): string => {
  if (typeof v !== 'string') return '';
  const text = v.replace(/\{\{\w+\}\}/g, '…').replace(/[{}$]/g, '').trim();
  // A full stop of its own would stand right before the one of the sentence.
  if (text.endsWith('.') && text.length <= max) return text.slice(0, -1);
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
};

const zoneArg = (s: RuleActionStep) => typed(s.args?.zone);
const pcArg = (s: RuleActionStep): number | null => (typeof s.args?.pcId === 'number' ? s.args.pcId : null);

/** Which PCs a step means: the same order as in the engine. */
type Target = { kind: 'one'; id: number } | { kind: 'zone'; zone: string } | { kind: 'event' } | { kind: 'all' };

function targetOf(step: RuleActionStep, scope: RuleScope): Target {
  const id = pcArg(step);
  const zone = zoneArg(step);
  const whole = step.action === 'hall.open' || step.action === 'hall.close';
  if (id !== null && !whole) return { kind: 'one', id };
  if (zone && step.action !== 'hall.close') return { kind: 'zone', zone };
  return scope === 'pc' && !whole ? { kind: 'event' } : { kind: 'all' };
}

function who(target: Target, t: Say): string {
  switch (target.kind) {
    case 'one':
      return t('ez.rules.who.one', { id: target.id });
    case 'zone':
      return t('ez.rules.who.zone', { zone: target.zone });
    case 'event':
      return t('ez.rules.who.event');
    case 'all':
      return t('ez.rules.who.all');
  }
}

function where(target: Target, t: Say): string {
  switch (target.kind) {
    case 'one':
      return t('ez.rules.on.one', { id: target.id });
    case 'zone':
      return t('ez.rules.on.zone', { zone: target.zone });
    case 'event':
      return t('ez.rules.on.event');
    case 'all':
      return t('ez.rules.on.all');
  }
}

/** PCs whose night work the step can start: only those in the night schedule. */
function nightPcs(target: Target, hall: HallNow): PcRecord[] {
  return hall.pcs.filter(
    (p) =>
      !isDisplayPc(p, hall.runtimes[p.id]) &&
      isPcScheduled(hall.settings, p) &&
      (target.kind !== 'one' || p.id === target.id) &&
      (target.kind !== 'zone' || p.zone.toLowerCase() === target.zone.toLowerCase()),
  );
}

/** What the PCs do when the night work is over. An empty list: no PC is in the night schedule, nothing will start. */
export function nightEnds(step: RuleActionStep, scope: RuleScope, hall: HallNow): AfterAction[] {
  if (step.action === 'hall.close' ? step.args?.startQueue === false : step.action !== 'queue.start') return [];
  const pcs = nightPcs(targetOf(step, scope), hall);
  if (pcs.length === 0) return [];
  // A "test" night (the default of a queue step) cleans and updates for real, but leaves the PCs on.
  if (step.action === 'queue.start' && step.args?.mode !== 'manual') return ['none'];
  const ends = new Set(pcs.map((p) => p.overrides?.afterAction ?? hall.settings.maintenance.after.action));
  return AFTER_ORDER.filter((a) => ends.has(a));
}

/** Without the player detector a PC never counts as busy, so the night work does not wait for the guest. */
const blind = (hall: HallNow) => !hall.settings.detector.enabled;

function nightText(step: RuleActionStep, scope: RuleScope, hall: HallNow, t: Say): string {
  const ends = nightEnds(step, scope, hall);
  const tab = t('nav.schedule');
  if (ends.length === 0) return t('ez.rules.do.queueNone', { tab });
  const after = ends.map((a) => t(AFTER[a])).reduce((a, b) => t('ez.rules.or', { a, b }));
  const params = { on: where(targetOf(step, scope), t), tab, after };
  return blind(hall) ? t('ez.rules.do.queueBlind', params) : t('ez.rules.do.queue', params);
}

function sceneText(ref: string, tv: string, names: TvNames | undefined, t: Say): string {
  const clean = ref.trim().toLowerCase();
  const found = names && (names.scenes.find((s) => s.id.toLowerCase() === clean) ?? names.scenes.find((s) => s.type.toLowerCase() === clean) ?? names.scenes.find((s) => s.name.trim().toLowerCase() === clean));
  const type = found?.type ?? (Object.hasOwn(PICTURE, clean) ? (clean as TvSceneType) : null);
  const several = found && names.scenes.filter((s) => s.type === found.type).length > 1;
  const scene = several && typed(found.name) ? typed(found.name) : type ? t(PICTURE[type]) : typed(ref);
  return names && !found ? t('ez.rules.do.sceneNone', { scene }) : t('ez.rules.do.scene', { scene, tv });
}

function tvText(step: RuleActionStep, when: RuleWhen, names: TvNames | undefined, t: Say): string {
  const id = typeof step.args?.screenId === 'string' ? step.args.screenId.trim() : '';
  if (id) return t('ez.rules.tv.one', { name: typed(names?.screens.find((s) => s.id === id)?.name) || typed(id) });
  if (step.action !== 'screen.reload') return t('ez.rules.tv.all');
  if (when.kind === 'event' && when.event === 'tv.screen_offline') return t('ez.rules.tv.this');
  return t('ez.rules.tv.one', { name: typed(names?.screens.find((s) => s.id === DEFAULT_TV_SCREEN_ID)?.name) || DEFAULT_TV_SCREEN_ID });
}

/** What one step does, or null for an action this screen does not know. */
function stepText(step: RuleActionStep, rule: AutomationRule, hall: HallNow, names: TvNames | undefined, t: Say): string | null {
  const args = step.args ?? {};
  const scope = ruleScope(rule.when);
  const target = targetOf(step, scope);
  const app = args.app === 'riot' ? 'Riot' : 'Steam';
  if (ACTION_REACH[step.action] === 'eventPc' && target.kind !== 'one' && target.kind !== 'event') return t('ez.rules.do.noPc', { action: t(ACTION_WORD[step.action]) });
  switch (step.action) {
    case 'hall.open':
      return [
        t('ez.rules.do.open', { who: who(target, t) }),
        args.powerTv === false ? t('ez.rules.do.tvReady') : t('ez.rules.do.tvStart'),
        sceneText(typeof args.scene === 'string' ? args.scene : 'map_promo', t('ez.rules.tv.all'), names, t),
        t('ez.rules.do.report'),
      ].join('; ');
    case 'hall.close':
      return [
        t('ez.rules.do.clean', { on: where(target, t) }),
        ...(args.startQueue === false ? [] : [nightText(step, scope, hall, t)]),
        sceneText(typeof args.nightScene === 'string' && args.nightScene.trim() ? args.nightScene : 'night', t('ez.rules.tv.all'), names, t),
        ...(args.powerOffTv === false ? [] : [t('ez.rules.do.tvOff', { tv: t('ez.rules.tv.all') })]),
      ].join('; ');
    case 'pc.wol':
      return t('ez.rules.do.wake', { who: who(target, t) });
    case 'pc.clean_logins':
      return t('ez.rules.do.clean', { on: where(target, t) });
    case 'queue.start':
      return nightText(step, scope, hall, t);
    case 'tv.ensure_server':
      return t('ez.rules.do.tvServer');
    case 'tv.set_scene':
      return sceneText(typeof args.scene === 'string' ? args.scene : 'map_promo', tvText(step, rule.when, names, t), names, t);
    case 'tv.prune_expired':
      return args.publish === false ? t('ez.rules.do.prune') : t('ez.rules.do.prunePublish');
    case 'display.power':
      return args.state === 'off' ? t('ez.rules.do.tvOff', { tv: tvText(step, rule.when, names, t) }) : t('ez.rules.do.tvOn', { tv: tvText(step, rule.when, names, t) });
    case 'screen.reload':
      return t('ez.rules.do.reload', { tv: tvText(step, rule.when, names, t) });
    case 'diag.screenshot':
      return t('ez.rules.do.shot', { on: where(target, t) });
    case 'diag.restart_launcher':
      return t('ez.rules.do.restart', { app, on: where(target, t) });
    case 'pc.incident_recover':
      return t('ez.rules.do.recover', { app, on: where(target, t) });
    case 'pc.set_service_note': {
      const text = typed(args.note) || t('ez.rules.noteDefault');
      return args.outOfService === false ? t('ez.rules.do.note', { who: who(target, t), text }) : t('ez.rules.do.repair', { who: who(target, t), text });
    }
    case 'notify.alert': {
      const text = typeof args.message === 'string' ? typed(localizeMessage(args.message)) : '';
      return text ? t('ez.rules.do.alert', { text }) : t('ez.rules.do.alertPlain');
    }
    default:
      return null;
  }
}

function conditionText(c: RuleCondition, scope: RuleScope, t: Say): string | null {
  const zoned = (text: string, zone?: string) => (zone ? t('ez.rules.if.inZone', { text, zone: typed(zone) }) : text);
  switch (c.kind) {
    case 'occupancy_pct':
      return BUSY[c.op] ? zoned(t(BUSY[c.op], { value: c.value }), c.zone) : null;
    case 'time_range':
      return t('ez.rules.if.time', { from: c.from, to: c.to });
    case 'day_of_week':
      return t('ez.rules.if.days', { days: daysText(c.days, t as Parameters<typeof daysText>[1]) });
    case 'zone':
      return scope === 'pc' ? t('ez.rules.if.zonePc', { zone: typed(c.zone) }) : t('ez.rules.if.zoneClub', { zone: typed(c.zone) });
    case 'pc_state': {
      if (!STATE_KEY[c.state]) return null;
      const state = t(STATE_KEY[c.state] as I18nKey);
      return zoned(scope === 'pc' && c.minCount === undefined ? t('ez.rules.if.state', { state }) : t('ez.rules.if.states', { state, n: c.minCount ?? 1 }), c.zone);
    }
    default:
      return null;
  }
}

function whenText(when: RuleWhen, t: Say): string | null {
  if (when.kind === 'schedule') return whenTitle(when, t as Parameters<typeof whenTitle>[1]);
  if (when.kind !== 'event') return null;
  // The event is reported from the first full minute on.
  if (when.event === 'tv.screen_offline') return t('ez.rules.when.tvOff', { min: when.offlineMin ?? 1 });
  return EVENT[when.event] ? t(EVENT[when.event]) : null;
}

/** The whole rule in one sentence, or null when a part of it is unknown: half a truth would be worse than none. */
export function describeRule(rule: AutomationRule, hall: HallNow, names: TvNames | undefined, t: Say): string | null {
  const scope = ruleScope(rule.when);
  const when = whenText(rule.when, t);
  const conds = rule.if.map((c) => conditionText(c, scope, t));
  const steps = rule.then.map((s) => stepText(s, rule, hall, names, t));
  if (when === null || conds.includes(null) || steps.includes(null)) return null;
  const limited = rule.cooldownMin > 0 && (rule.when.kind === 'event' || rule.cooldownMin >= LONG_LIMIT_MIN);
  const start = limited ? t(scope === 'pc' ? 'ez.rules.limitHall' : 'ez.rules.limit', { when, min: rule.cooldownMin }) : when;
  const what = steps.length > 0 ? steps.join('; ') : t('ez.rules.do.nothing');
  if (conds.length === 0) return t('ez.rules.sentence', { when: start, what });
  return t('ez.rules.sentenceIf', { when: start, conds: (conds as string[]).reduce((a, b) => t('ez.rules.and', { a, b })), what });
}

/** What a guest would feel most: said again next to the sentence, so that it is not lost in it. */
export function helperDangers(rule: AutomationRule, hall: HallNow): { game: boolean; off: boolean } {
  const scope = ruleScope(rule.when);
  const ends = rule.then.flatMap((s) => nightEnds(s, scope, hall));
  return {
    game: (ends.length > 0 && blind(hall)) || rule.then.some((s) => (s.action === 'diag.restart_launcher' || s.action === 'pc.incident_recover') && (scope === 'pc' || pcArg(s) !== null)),
    off: ends.some((a) => a !== 'none'),
  };
}

/* ---------- when next ---------- */

export type NextRun = { kind: 'event' } | { kind: 'unknown' } | { kind: 'never' } | { kind: 'at'; day: number; time: string; spare: boolean };

/** The next time of a scheduled rule. `spare`: the club has no hours that day, so the rule's own time is used. */
export function nextRun(when: RuleWhen, now: Date, hours: SiteContentHours | undefined): NextRun {
  if (when.kind === 'event') return { kind: 'event' };
  if (when.relativeTo && !hours) return { kind: 'unknown' };
  const noon = Date.parse(`${getWarsawClockParts(now).dateIso}T11:00:00Z`);
  for (let day = 0; day <= 7; day++) {
    const s = scheduleToday(when, day === 0 ? now : new Date(noon + day * 86_400_000), hours);
    if (!s.allowedToday || s.at === null || (day === 0 && s.passed)) continue;
    return { kind: 'at', day, time: s.at, spare: s.fallback };
  }
  return { kind: 'never' };
}

/* ---------- whom it would touch ---------- */

export interface Reach {
  /** `notes`: the remarks of the detailed view about players and actions that cannot work */
  rows: Array<{ rule: AutomationRule; notes: RiskItem[] }>;
  /** Gaming PCs that would get a command if every rule fired now */
  touched: number[];
  /** Of them: a guest is playing now and the game would break off */
  broken: number[];
  /** Of them: a guest is playing now */
  busy: number[];
}

/** The check of the detailed view for several rules at once. Clock conditions count as met: later they will be. */
export function reachNow(rules: AutomationRule[], hall: HallNow, now: Date): Reach {
  const touched = new Set<number>();
  const broken = new Set<number>();
  const busy = new Set<number>();
  const rows = rules.map((rule) => {
    const check = checkRule(rule, { ...hall, now }, { ignoreClock: true });
    for (const id of check.hitIds) touched.add(id);
    for (const id of check.sessionRiskIds) broken.add(id);
    for (const id of check.busyHitIds) busy.add(id);
    return { rule, notes: assessRisk(rule, check).items.filter((i) => i.level !== 'ok' || i.params) };
  });
  const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b);
  return { rows, touched: sorted(touched), broken: sorted(broken), busy: sorted(busy) };
}

/* ---------- what happened lately ---------- */

export type RunLook = 'done' | 'partly' | 'failed' | 'practice' | 'skipped';

/** "3/5" in an action's own report: some PCs or TVs did not obey although the action counts as done. */
export function isPartly(step: RuleStepResult): boolean {
  if (!step.ok) return false;
  const pairs = [...step.message.matchAll(/(\d+)\/(\d+)/g)].map((m) => Number(m[1]) < Number(m[2]));
  switch (step.action) {
    case 'pc.wol':
    case 'pc.clean_logins':
    case 'display.power':
    case 'hall.close':
      return pairs.some(Boolean);
    case 'hall.open':
      // The first pair counts the PCs that were already on before the others were woken.
      return pairs.slice(1).some(Boolean) || /\berr\b/.test(step.message);
    default:
      return false;
  }
}

export function runLook(e: RuleRunLogEntry): RunLook {
  switch (e.outcome) {
    case 'executed':
      return (e.steps ?? []).some(isPartly) ? 'partly' : 'done';
    case 'dry_run':
      return 'practice';
    case 'error':
      return 'failed';
    case 'skipped_rate_limit':
      return e.actionsExecuted > 0 ? 'failed' : 'skipped';
    default:
      return 'skipped';
  }
}

export interface RunGroup {
  entry: RuleRunLogEntry;
  /** How many times in a row: a TV that stays off reports itself every minute */
  times: number;
}

/** Newest first; repeated skips of one rule become one line. */
export function groupRuns(logs: RuleRunLogEntry[], max = 8): RunGroup[] {
  const out: RunGroup[] = [];
  for (const entry of logs) {
    if (runLook(entry) === 'skipped') {
      const from = out.findLastIndex((g) => runLook(g.entry) !== 'skipped') + 1;
      const same = out.slice(from).find((g) => g.entry.ruleId === entry.ruleId && g.entry.outcome === entry.outcome);
      if (same) {
        same.times++;
        continue;
      }
    }
    if (out.length === max) break;
    out.push({ entry, times: 1 });
  }
  return out;
}

/** The last time the rule really came to its actions (or practised them). */
export function lastRun(logs: RuleRunLogEntry[], ruleId: string): RuleRunLogEntry | undefined {
  return logs.find((e) => e.ruleId === ruleId && runLook(e) !== 'skipped');
}

export function lastDay(logs: RuleRunLogEntry[], now: Date): { runs: number; bad: number; practice: number } {
  const looks = logs.filter((e) => now.getTime() - Date.parse(e.ts) < 86_400_000).map(runLook);
  const count = (...of: RunLook[]) => looks.filter((l) => of.includes(l)).length;
  return { runs: count('done', 'partly', 'failed'), bad: count('partly', 'failed'), practice: count('practice') };
}
