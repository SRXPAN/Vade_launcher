/**
 * Visual v2 · Automation: pure logic behind "the rule as a diagram + whom it would touch".
 *
 * Nothing here executes anything. It mirrors, read-only:
 *  - the trigger / condition context the engine uses (apps/admin/src/main/rulesEngine.ts),
 *  - which PCs each action picks or skips (apps/admin/src/main/actionRegistry.ts),
 * and evaluates the conditions with the same protocol helpers against the PCs, runtimes and clock it is given.
 */
import {
  computeOccupancyPct,
  DEFAULT_TV_SCREEN_ID,
  deriveDisplayStatus,
  evaluateRuleCondition,
  formatHHMM,
  getWarsawClockParts,
  isDisplayPc,
  isPcScheduled,
  parseHHMM,
  resolveClubHoursForDate,
  WARSAW_TIMEZONE,
  worstDiskLevel,
  type AppSettings,
  type AutomationRule,
  type DisplayStatus,
  type PcRecord,
  type PcRuntime,
  type RuleActionId,
  type RuleActionStep,
  type RuleCompareOp,
  type RuleCondition,
  type RuleEvalContext,
  type RuleEventType,
  type RuleWhen,
  type RuleWhenSchedule,
  type SiteContentHours,
} from '@vade/protocol';
import { partitionCloseHallPcs, partitionOpenHallPcs } from '../../shared/shiftMacros';

export type Tr = (k: string, p?: Record<string, string | number>) => string;

/** 'pc': the trigger is an event on one PC (the engine evaluates the conditions for that PC); 'club': no PC. */
export type RuleScope = 'pc' | 'club';
/** What an action does to a gaming PC it picks. */
export type PcEffect = 'wake' | 'clean' | 'queue' | 'screenshot' | 'restart' | 'incident' | 'service';
export type SkipReason = 'offline' | 'occupied' | 'unknownOccupancy' | 'noMac' | 'alreadyOnline' | 'notScheduled' | 'outOfService';
/** Where an action acts: gaming PCs it picks itself, the PC of the event, TV display PCs, or the club (TV config, alerts). */
export type ActionReach = 'pcs' | 'eventPc' | 'displays' | 'club';
/**
 * hit: an action does something to this PC · fires: the rule fires because of this PC but acts elsewhere (alert, TV)
 * skip: an action picks it but leaves it alone · noEvent: the event is not happening on it now
 * blocked: a condition fails · none: the rule fires but does not touch it.
 */
export type PcVerdict = 'hit' | 'fires' | 'skip' | 'noEvent' | 'blocked' | 'none';
export type PcLiveState = DisplayStatus | 'occupied' | 'free';
export type RiskLevel = 'ok' | 'warn' | 'err';
export type RulePart = 'when' | 'if' | 'then' | 'enabled' | 'meta';

const PC_EVENTS: ReadonlySet<RuleEventType> = new Set<RuleEventType>(['pc.error_in_session', 'pc.offline', 'pc.disk_crit']);

export const ACTION_REACH: Record<RuleActionId, ActionReach> = {
  'hall.open': 'pcs',
  'hall.close': 'pcs',
  'pc.wol': 'pcs',
  'pc.clean_logins': 'pcs',
  'queue.start': 'pcs',
  'tv.ensure_server': 'club',
  'tv.set_scene': 'club',
  'tv.prune_expired': 'club',
  'display.power': 'displays',
  'screen.reload': 'displays',
  'diag.screenshot': 'eventPc',
  'diag.restart_launcher': 'eventPc',
  'pc.incident_recover': 'eventPc',
  'pc.set_service_note': 'eventPc',
  'notify.alert': 'club',
};

/** Effects that wreck a player's session (or mark the PC out of service) when they land on an occupied PC. */
const SESSION_EFFECTS: ReadonlySet<PcEffect> = new Set<PcEffect>(['restart', 'incident']);
const DESTRUCTIVE_EFFECTS: ReadonlySet<PcEffect> = new Set<PcEffect>(['clean', 'restart', 'incident', 'service']);

/* ---------------- i18n key maps (keys stay literal for the dictionary check) ---------------- */

export const ACTION_TITLE_KEY: Record<RuleActionId, string> = {
  'hall.open': 'rules.action.hall.open',
  'hall.close': 'rules.action.hall.close',
  'pc.wol': 'rules.action.pc.wol',
  'pc.clean_logins': 'rules.action.pc.clean_logins',
  'queue.start': 'rules.action.queue.start',
  'tv.ensure_server': 'rules.action.tv.ensure_server',
  'tv.set_scene': 'rules.action.tv.set_scene',
  'tv.prune_expired': 'rules.action.tv.prune_expired',
  'display.power': 'rules.action.display.power',
  'screen.reload': 'rules.action.screen.reload',
  'diag.screenshot': 'rules.action.diag.screenshot',
  'diag.restart_launcher': 'rules.action.diag.restart_launcher',
  'pc.incident_recover': 'rules.action.pc.incident_recover',
  'pc.set_service_note': 'rules.action.pc.set_service_note',
  'notify.alert': 'rules.action.notify.alert',
};

const EVENT_KEY: Record<Exclude<RuleEventType, 'tv.screen_offline'>, string> = {
  'pc.error_in_session': 'rulesViz.when.pcError',
  'pc.offline': 'rulesViz.when.pcOffline',
  'pc.disk_crit': 'rulesViz.when.pcDiskCrit',
  'occupancy.changed': 'rulesViz.when.occupancy',
};

const OCC_KEY: Record<RuleCompareOp, string> = {
  '>=': 'rulesViz.cond.occGte',
  '<=': 'rulesViz.cond.occLte',
  '>': 'rulesViz.cond.occGt',
  '<': 'rulesViz.cond.occLt',
  '==': 'rulesViz.cond.occEq',
};

export const STATE_KEY: Record<PcLiveState, string> = {
  occupied: 'rulesViz.state.occupied',
  free: 'rulesViz.state.free',
  online: 'rulesViz.state.online',
  offline: 'rulesViz.state.offline',
  sleeping: 'rulesViz.state.sleeping',
  cleaning: 'rulesViz.state.cleaning',
  updating: 'rulesViz.state.updating',
  error: 'rulesViz.state.error',
};

export const SKIP_KEY: Record<SkipReason, string> = {
  offline: 'rulesViz.skip.offline',
  occupied: 'rulesViz.skip.occupied',
  unknownOccupancy: 'rulesViz.skip.unknownOccupancy',
  noMac: 'rulesViz.skip.noMac',
  alreadyOnline: 'rulesViz.skip.alreadyOnline',
  notScheduled: 'rulesViz.skip.notScheduled',
  outOfService: 'rulesViz.skip.outOfService',
};

export const PART_KEY: Record<RulePart, string> = {
  when: 'rulesViz.part.when',
  if: 'rulesViz.part.if',
  then: 'rulesViz.part.then',
  enabled: 'rulesViz.part.enabled',
  meta: 'rulesViz.part.meta',
};

const DAY_KEY: Record<number, string> = {
  0: 'tv.day.0',
  1: 'tv.day.1',
  2: 'tv.day.2',
  3: 'tv.day.3',
  4: 'tv.day.4',
  5: 'tv.day.5',
  6: 'tv.day.6',
};
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/* ---------------- live state ---------------- */

export interface CheckInput {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime | undefined>;
  settings: AppSettings;
  now: Date;
  timeZone?: string;
}

export interface CheckOptions {
  /** PC events: only PCs where the event is happening right now (default: "if it happened on any PC now") */
  onlyWhereEventNow?: boolean;
  /** Treat time-range / day-of-week conditions as met ("at the rule's own time") */
  ignoreClock?: boolean;
}

export function ruleScope(when: RuleWhen): RuleScope {
  return when.kind === 'event' && PC_EVENTS.has(when.event) ? 'pc' : 'club';
}

export function pcLiveState(rt: PcRuntime | undefined): PcLiveState {
  const st = deriveDisplayStatus(rt);
  if (st === 'online') {
    const occ = rt?.status?.occupancy;
    if (occ === 'occupied') return 'occupied';
    if (occ === 'free') return 'free';
  }
  return st;
}

/** Is the PC currently in the state the PC event reports? (the engine fires on the transition into it) */
export function eventHappeningNow(event: RuleEventType, rt: PcRuntime | undefined, alerts: AppSettings['alerts']): boolean {
  switch (event) {
    case 'pc.error_in_session':
      return deriveDisplayStatus(rt) === 'error';
    case 'pc.offline':
      return !rt || (rt.link === 'offline' && !rt.sleeping);
    case 'pc.disk_crit':
      return rt?.link === 'online' && worstDiskLevel(rt.status?.disks, alerts) === 'crit';
    default:
      return false;
  }
}

export interface StepReach {
  hits: Array<{ id: number; effect: PcEffect }>;
  skips: Array<{ id: number; effect: PcEffect; reason: SkipReason }>;
  displays: number[];
  /** The action needs the PC of an event (or args.pcId) and has none */
  needsEventPc: boolean;
}

/** Which gaming PCs / display PCs one action step would pick right now (mirror of ActionRegistry, no side effects). */
export function stepReach(step: RuleActionStep, input: CheckInput, eventPcId?: number): StepReach {
  const args = step.args ?? {};
  const rt = (id: number) => input.runtimes[id];
  const out: StepReach = { hits: [], skips: [], displays: [], needsEventPc: false };
  const byId = new Map(input.pcs.map((p) => [p.id, p]));
  const gaming = input.pcs.filter((p) => !isDisplayPc(p, rt(p.id)));
  const displays = input.pcs.filter((p) => isDisplayPc(p, rt(p.id)));
  const online = (id: number) => rt(id)?.link === 'online';
  const zone = typeof args.zone === 'string' ? args.zone.trim().toLowerCase() : '';
  const argScreen = typeof args.screenId === 'string' ? args.screenId.trim() : '';

  const targets = (): number[] => {
    if (typeof args.pcId === 'number' && Number.isInteger(args.pcId)) return [args.pcId];
    if (zone) return gaming.filter((p) => p.zone.toLowerCase() === zone).map((p) => p.id);
    if (eventPcId !== undefined) return [eventPcId];
    return gaming.map((p) => p.id);
  };
  const onePc = (effect: PcEffect) => {
    const id = typeof args.pcId === 'number' ? args.pcId : eventPcId;
    if (id === undefined) out.needsEventPc = true;
    else if (byId.has(id)) out.hits.push({ id, effect });
  };

  switch (step.action) {
    case 'hall.open': {
      const part = partitionOpenHallPcs(input.pcs, rt, zone || 'all');
      for (const p of part.toWake) out.hits.push({ id: p.id, effect: 'wake' });
      for (const p of part.alreadyOnline) out.skips.push({ id: p.id, effect: 'wake', reason: 'alreadyOnline' });
      for (const p of part.skippedRepair) out.skips.push({ id: p.id, effect: 'wake', reason: 'outOfService' });
      const disp = [...(args.powerTv !== false ? part.onlineDisplays : []), ...part.offlineDisplays.filter((d) => d.mac)];
      out.displays = [...new Set(disp.map((d) => d.id))];
      break;
    }
    case 'hall.close': {
      const part = partitionCloseHallPcs(input.pcs, rt);
      for (const p of part.freeOnline) out.hits.push({ id: p.id, effect: 'clean' });
      for (const p of part.occupied) {
        out.skips.push({ id: p.id, effect: 'clean', reason: rt(p.id)?.status?.occupancy === 'occupied' ? 'occupied' : 'unknownOccupancy' });
      }
      for (const p of part.offline) out.skips.push({ id: p.id, effect: 'clean', reason: 'offline' });
      if (args.startQueue !== false) {
        for (const p of part.gamingPcs) if (isPcScheduled(input.settings, p)) out.hits.push({ id: p.id, effect: 'queue' });
      }
      if (args.powerOffTv !== false) out.displays = part.onlineDisplays.map((d) => d.id);
      break;
    }
    case 'pc.wol':
      for (const id of targets()) {
        const pc = byId.get(id);
        if (!pc || (zone && pc.zone.toLowerCase() !== zone)) continue;
        if (!pc.mac) out.skips.push({ id, effect: 'wake', reason: 'noMac' });
        else if (online(id)) out.skips.push({ id, effect: 'wake', reason: 'alreadyOnline' });
        else out.hits.push({ id, effect: 'wake' });
      }
      break;
    case 'pc.clean_logins':
      for (const id of targets()) {
        if (!byId.has(id)) continue;
        const r = rt(id);
        if (r?.link !== 'online') out.skips.push({ id, effect: 'clean', reason: 'offline' });
        else if (r.status?.occupancy === 'free') out.hits.push({ id, effect: 'clean' });
        else out.skips.push({ id, effect: 'clean', reason: r.status?.occupancy === 'occupied' ? 'occupied' : 'unknownOccupancy' });
      }
      break;
    case 'queue.start':
      for (const id of targets()) {
        const pc = byId.get(id);
        if (!pc) continue;
        if (isPcScheduled(input.settings, pc)) out.hits.push({ id, effect: 'queue' });
        else out.skips.push({ id, effect: 'queue', reason: 'notScheduled' });
      }
      break;
    case 'diag.screenshot':
      onePc('screenshot');
      break;
    case 'diag.restart_launcher':
      onePc('restart');
      break;
    case 'pc.incident_recover':
      onePc('incident');
      break;
    case 'pc.set_service_note':
      onePc('service');
      break;
    case 'display.power':
      out.displays = displays
        .filter((d) => (!argScreen || (d.screenId || DEFAULT_TV_SCREEN_ID) === argScreen) && online(d.id))
        .map((d) => d.id);
      break;
    case 'screen.reload': {
      const screen = argScreen || DEFAULT_TV_SCREEN_ID;
      out.displays = displays.filter((d) => (d.screenId || DEFAULT_TV_SCREEN_ID) === screen && online(d.id)).map((d) => d.id);
      break;
    }
    default:
      break;
  }
  return out;
}

export interface CondFact {
  index: number;
  cond: RuleCondition;
  /** Depends on the event PC (zone / single-PC state in a PC-event rule) */
  perPc: boolean;
  clock: boolean;
  ignored: boolean;
  /** Global result, or "passes for at least one PC" when perPc */
  pass: boolean;
  passCount: number;
  actual: { pct?: number; time?: string; day?: number; count?: number };
}

export interface PcRow {
  id: number;
  zone: string;
  state: PcLiveState;
  occupied: boolean;
  eventNow: boolean;
  noEvent: boolean;
  verdict: PcVerdict;
  /** First condition that fails for this PC */
  failed?: number;
  /** Steps that act on this PC */
  steps: number[];
  /** Steps fired because of this PC that act elsewhere (alert, TV) */
  about: number[];
  effects: PcEffect[];
  skips: Array<{ step: number; effect: PcEffect; reason: SkipReason }>;
}

export interface RuleCheck {
  scope: RuleScope;
  fires: boolean;
  failedGlobal?: number;
  conds: CondFact[];
  rows: PcRow[];
  hitIds: number[];
  firesIds: number[];
  skipIds: number[];
  blockedIds: number[];
  busyHitIds: number[];
  sessionRiskIds: number[];
  serviceRiskIds: number[];
  cleanSparedIds: number[];
  queueDeferredIds: number[];
  destructiveHitIds: number[];
  displayIds: number[];
  /** Steps that act without gaming PCs (TV, alerts, display power) and would run */
  clubSteps: number[];
  needsEventPcSteps: number[];
  eventNowIds: number[];
  occupancyPct: number;
  time: string;
  day: number;
}

function countState(state: PcLiveState, pcs: PcRecord[], rt: (id: number) => PcRuntime | undefined, zone?: string): number {
  let n = 0;
  for (const p of pcs) {
    if (zone && p.zone.toLowerCase() !== zone.toLowerCase()) continue;
    const r = rt(p.id);
    if (state === 'occupied' || state === 'free') {
      if (r?.link === 'online' && r.status?.occupancy === state) n++;
    } else if (deriveDisplayStatus(r) === state) n++;
  }
  return n;
}

const uniqSorted = (a: number[]) => [...new Set(a)].sort((x, y) => x - y);

/** Dry evaluation: whom the rule would touch if its trigger fired at `input.now`. Executes nothing. */
export function checkRule(rule: AutomationRule, input: CheckInput, opts: CheckOptions = {}): RuleCheck {
  const tz = input.timeZone ?? WARSAW_TIMEZONE;
  const rt = (id: number) => input.runtimes[id];
  const scope = ruleScope(rule.when);
  const parts = getWarsawClockParts(input.now, tz);
  const gaming = input.pcs.filter((p) => !isDisplayPc(p, rt(p.id))).sort((a, b) => a.id - b.id);
  const base: RuleEvalContext = { now: input.now, timeZone: tz, pcs: input.pcs, runtimes: rt };
  const isClock = (c: RuleCondition) => c.kind === 'time_range' || c.kind === 'day_of_week';
  const isPerPc = (c: RuleCondition) => scope === 'pc' && (c.kind === 'zone' || (c.kind === 'pc_state' && c.minCount === undefined));
  const passes = (c: RuleCondition, ctx: RuleEvalContext) => (opts.ignoreClock === true && isClock(c)) || evaluateRuleCondition(c, ctx);
  const firstFail = (ctx: RuleEvalContext) => {
    const i = rule.if.findIndex((c) => !passes(c, ctx));
    return i < 0 ? undefined : i;
  };
  const pcCtx = (p: PcRecord): RuleEvalContext => ({ ...base, eventPcId: p.id, eventZone: p.zone });

  const rows = new Map<number, PcRow>();
  for (const p of gaming) {
    const r = rt(p.id);
    rows.set(p.id, {
      id: p.id,
      zone: p.zone,
      state: pcLiveState(r),
      occupied: r?.link === 'online' && r.status?.occupancy === 'occupied',
      eventNow: false,
      noEvent: false,
      verdict: 'none',
      steps: [],
      about: [],
      effects: [],
      skips: [],
    });
  }

  const displayIds = new Set<number>();
  const clubSteps = new Set<number>();
  const needs = new Set<number>();
  const eventNowIds: number[] = [];

  const applyStep = (idx: number, step: RuleActionStep, eventPcId?: number) => {
    const reach = ACTION_REACH[step.action];
    if (reach === 'club' || reach === 'displays') {
      clubSteps.add(idx);
      if (eventPcId !== undefined) rows.get(eventPcId)?.about.push(idx);
    }
    if (reach === 'club') return;
    const r = stepReach(step, input, eventPcId);
    if (r.needsEventPc) needs.add(idx);
    for (const d of r.displays) displayIds.add(d);
    for (const h of r.hits) {
      const row = rows.get(h.id);
      if (!row) continue;
      row.steps.push(idx);
      row.effects.push(h.effect);
    }
    for (const s of r.skips) rows.get(s.id)?.skips.push({ step: idx, effect: s.effect, reason: s.reason });
  };

  let fires = false;
  let failedGlobal: number | undefined;
  if (scope === 'club') {
    failedGlobal = firstFail(base);
    fires = failedGlobal === undefined;
    if (fires) rule.then.forEach((s, i) => applyStep(i, s));
    else for (const row of rows.values()) row.failed = failedGlobal;
    rule.then.forEach((s, i) => {
      if (ACTION_REACH[s.action] === 'eventPc' && typeof s.args?.pcId !== 'number') needs.add(i);
    });
  } else {
    const event = rule.when.kind === 'event' ? rule.when.event : 'pc.offline';
    for (const p of gaming) {
      const row = rows.get(p.id)!;
      row.eventNow = eventHappeningNow(event, rt(p.id), input.settings.alerts);
      if (row.eventNow) eventNowIds.push(p.id);
      row.failed = firstFail(pcCtx(p));
      if (opts.onlyWhereEventNow && !row.eventNow) {
        row.noEvent = true;
        continue;
      }
      if (row.failed !== undefined) continue;
      fires = true;
      rule.then.forEach((s, i) => applyStep(i, s, p.id));
    }
  }

  for (const row of rows.values()) {
    row.steps = uniqSorted(row.steps);
    row.about = uniqSorted(row.about);
    row.effects = [...new Set(row.effects)];
    row.verdict = row.steps.length
      ? 'hit'
      : row.about.length
        ? 'fires'
        : row.skips.length
          ? 'skip'
          : row.noEvent
            ? 'noEvent'
            : row.failed !== undefined
              ? 'blocked'
              : 'none';
  }

  const list = [...rows.values()];
  const ids = (f: (r: PcRow) => boolean) => list.filter(f).map((r) => r.id);
  const conds: CondFact[] = rule.if.map((cond, index) => {
    const clock = isClock(cond);
    const perPc = isPerPc(cond);
    let passCount = 0;
    let pass: boolean;
    if (perPc) {
      for (const p of gaming) if (passes(cond, pcCtx(p))) passCount++;
      pass = passCount > 0;
    } else pass = passes(cond, base);
    const actual: CondFact['actual'] = {};
    if (cond.kind === 'occupancy_pct') actual.pct = computeOccupancyPct(input.pcs, rt, cond.zone);
    else if (cond.kind === 'time_range') actual.time = formatHHMM(parts.minuteOfDay);
    else if (cond.kind === 'day_of_week') actual.day = parts.day;
    else if (cond.kind === 'zone') actual.count = gaming.filter((p) => p.zone.toLowerCase() === cond.zone.toLowerCase()).length;
    else actual.count = countState(cond.state, gaming, rt, cond.zone);
    return { index, cond, perPc, clock, ignored: clock && opts.ignoreClock === true, pass, passCount, actual };
  });

  return {
    scope,
    fires,
    failedGlobal,
    conds,
    rows: list,
    hitIds: ids((r) => r.verdict === 'hit'),
    firesIds: ids((r) => r.verdict === 'fires'),
    skipIds: ids((r) => r.verdict === 'skip'),
    blockedIds: ids((r) => r.verdict === 'blocked'),
    busyHitIds: ids((r) => r.verdict === 'hit' && r.occupied),
    sessionRiskIds: ids((r) => r.occupied && r.effects.some((e) => SESSION_EFFECTS.has(e))),
    serviceRiskIds: ids((r) => r.occupied && r.effects.includes('service') && !r.effects.some((e) => SESSION_EFFECTS.has(e))),
    cleanSparedIds: ids((r) => r.skips.some((s) => s.effect === 'clean' && (s.reason === 'occupied' || s.reason === 'unknownOccupancy'))),
    queueDeferredIds: ids((r) => r.occupied && r.effects.includes('queue')),
    destructiveHitIds: ids((r) => r.effects.some((e) => DESTRUCTIVE_EFFECTS.has(e))),
    displayIds: [...displayIds].sort((a, b) => a - b),
    clubSteps: [...clubSteps].sort((a, b) => a - b),
    needsEventPcSteps: [...needs].sort((a, b) => a - b),
    eventNowIds,
    occupancyPct: computeOccupancyPct(input.pcs, rt),
    time: formatHHMM(parts.minuteOfDay),
    day: parts.day,
  };
}

/** PCs the rule acts on or fires for. */
export function affectedIds(c: RuleCheck): number[] {
  return uniqSorted([...c.hitIds, ...c.firesIds]);
}

/* ---------------- schedule ---------------- */

export interface ScheduleToday {
  allowedToday: boolean;
  at: string | null;
  passed: boolean;
  /** Relative to opening/closing but the club hours are unknown: the fixed time is used */
  fallback: boolean;
}

/** When a schedule trigger fires today (same arithmetic as matchesRuleSchedule). */
export function scheduleToday(when: RuleWhenSchedule, now: Date, hours?: SiteContentHours, tz = WARSAW_TIMEZONE): ScheduleToday {
  const parts = getWarsawClockParts(now, tz);
  const allowedToday = !when.days || when.days.length === 0 || when.days.includes(parts.day);
  let target: number | null = null;
  let fallback = false;
  if (when.relativeTo) {
    const club = resolveClubHoursForDate(hours, now, tz);
    const b = when.relativeTo === 'open' ? club.openMin : club.closeMin;
    if (b !== null) target = (((b + (when.offsetMin ?? 0)) % 1440) + 1440) % 1440;
  }
  if (target === null && when.time) {
    target = parseHHMM(when.time);
    fallback = Boolean(when.relativeTo) && target !== null;
  }
  return { allowedToday, at: target === null ? null : formatHHMM(target), passed: target !== null && parts.minuteOfDay > target, fallback };
}

/* ---------------- plain-language text ---------------- */

export function daysText(days: number[], tr: Tr): string {
  return DAY_ORDER.filter((d) => days.includes(d))
    .map((d) => tr(DAY_KEY[d]))
    .join(', ');
}

export function dayName(day: number, tr: Tr): string {
  return tr(DAY_KEY[day] ?? DAY_KEY[0]);
}

export function whenTitle(when: RuleWhen, tr: Tr): string {
  if (when.kind === 'event') {
    if (when.event === 'tv.screen_offline') {
      return when.offlineMin ? tr('rulesViz.when.tvOffline', { min: when.offlineMin }) : tr('rulesViz.when.tvOfflineAny');
    }
    return tr(EVENT_KEY[when.event]);
  }
  const days = when.days?.length ? daysText(when.days, tr) : tr('rulesViz.when.everyDay');
  const off = when.offsetMin ?? 0;
  if (when.relativeTo === 'open') {
    if (off < 0) return tr('rulesViz.when.beforeOpen', { days, min: -off });
    if (off > 0) return tr('rulesViz.when.afterOpen', { days, min: off });
    return tr('rulesViz.when.atOpen', { days });
  }
  if (when.relativeTo === 'close') {
    if (off < 0) return tr('rulesViz.when.beforeClose', { days, min: -off });
    if (off > 0) return tr('rulesViz.when.afterClose', { days, min: off });
    return tr('rulesViz.when.atClose', { days });
  }
  return tr('rulesViz.when.fixed', { days, time: when.time ?? '—' });
}

export function condTitle(c: RuleCondition, scope: RuleScope, tr: Tr): string {
  switch (c.kind) {
    case 'occupancy_pct': {
      const text = tr(OCC_KEY[c.op], { value: c.value });
      return c.zone ? tr('rulesViz.cond.inZone', { text, zone: c.zone }) : text;
    }
    case 'time_range':
      return tr('rulesViz.cond.time', { from: c.from, to: c.to });
    case 'day_of_week':
      return tr('rulesViz.cond.days', { days: daysText(c.days, tr) });
    case 'zone':
      return scope === 'pc' ? tr('rulesViz.cond.zonePc', { zone: c.zone }) : tr('rulesViz.cond.zoneClub', { zone: c.zone });
    case 'pc_state': {
      const state = tr(STATE_KEY[c.state]);
      const text =
        scope === 'pc' && c.minCount === undefined
          ? tr('rulesViz.cond.statePc', { state })
          : tr('rulesViz.cond.stateCount', { state, n: c.minCount ?? 1 });
      return c.zone ? tr('rulesViz.cond.inZone', { text, zone: c.zone }) : text;
    }
  }
}

/** What the condition sees right now (club-wide). */
export function condActual(f: CondFact, total: number, tr: Tr): string {
  if (f.ignored) return tr('rulesViz.actual.ignored');
  if (f.perPc) return tr('rulesViz.actual.passPcs', { n: f.passCount, total });
  switch (f.cond.kind) {
    case 'occupancy_pct':
      return tr('rulesViz.actual.pct', { pct: f.actual.pct ?? 0 });
    case 'time_range':
      return tr('rulesViz.actual.time', { time: f.actual.time ?? '' });
    case 'day_of_week':
      return tr('rulesViz.actual.day', { day: dayName(f.actual.day ?? 0, tr) });
    case 'zone':
      return tr('rulesViz.actual.inZone', { n: f.actual.count ?? 0 });
    case 'pc_state':
      return tr('rulesViz.actual.count', { n: f.actual.count ?? 0 });
  }
}

/** What the condition sees for one PC. */
export function condActualForPc(f: CondFact, row: PcRow, total: number, tr: Tr): string {
  if (f.perPc && f.cond.kind === 'zone') return tr('rulesViz.actual.zoneOf', { zone: row.zone });
  if (f.perPc && f.cond.kind === 'pc_state') return tr('rulesViz.actual.stateOf', { state: tr(STATE_KEY[row.state]) });
  return condActual(f, total, tr);
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function actionDetail(step: RuleActionStep, tr: Tr): string {
  const a = step.args ?? {};
  const out: string[] = [];
  const zone = str(a.zone);
  const app = a.app === 'riot' ? 'Riot' : 'Steam';
  switch (step.action) {
    case 'hall.open':
      out.push(zone ? tr('rulesViz.arg.zone', { zone }) : tr('rulesViz.arg.allZones'));
      out.push(tr('rulesViz.arg.scene', { scene: str(a.scene) || 'map_promo' }));
      if (a.powerTv !== false) out.push(tr('rulesViz.arg.tvOn'));
      break;
    case 'hall.close':
      if (a.startQueue !== false) out.push(tr('rulesViz.arg.queue'));
      out.push(tr('rulesViz.arg.scene', { scene: str(a.nightScene) || 'night' }));
      if (a.powerOffTv !== false) out.push(tr('rulesViz.arg.tvOff'));
      break;
    case 'pc.wol':
    case 'pc.clean_logins':
    case 'queue.start':
      if (zone) out.push(tr('rulesViz.arg.zone', { zone }));
      break;
    case 'tv.set_scene':
      out.push(tr('rulesViz.arg.scene', { scene: str(a.scene) || 'map_promo' }));
      if (str(a.screenId)) out.push(tr('rulesViz.arg.screen', { id: str(a.screenId) }));
      break;
    case 'display.power':
      out.push(a.state === 'off' ? tr('rulesViz.arg.powerOff') : tr('rulesViz.arg.powerOn'));
      if (str(a.screenId)) out.push(tr('rulesViz.arg.screen', { id: str(a.screenId) }));
      break;
    case 'screen.reload':
      if (str(a.screenId)) out.push(tr('rulesViz.arg.screen', { id: str(a.screenId) }));
      break;
    case 'diag.restart_launcher':
      out.push(app);
      break;
    case 'pc.incident_recover':
      out.push(app);
      if (str(a.note)) out.push(tr('rulesViz.arg.quote', { text: str(a.note).slice(0, 60) }));
      break;
    case 'pc.set_service_note':
      if (str(a.note)) out.push(tr('rulesViz.arg.quote', { text: str(a.note).slice(0, 60) }));
      break;
    case 'tv.prune_expired':
      if (a.publish !== false) out.push(tr('rulesViz.arg.publish'));
      break;
    case 'notify.alert':
      if (str(a.message)) out.push(tr('rulesViz.arg.quote', { text: str(a.message).slice(0, 60) }));
      break;
    default:
      break;
  }
  return out.join(' · ');
}

/** Whom an action step touches, in words. */
export function reachText(step: RuleActionStep, scope: RuleScope, tr: Tr): string {
  const a = step.args ?? {};
  const zone = str(a.zone);
  switch (ACTION_REACH[step.action]) {
    case 'club':
      return tr('rulesViz.reach.club');
    case 'displays':
      return tr('rulesViz.reach.displays');
    case 'eventPc':
      if (typeof a.pcId === 'number') return tr('rulesViz.reach.pc', { id: a.pcId });
      return scope === 'pc' ? tr('rulesViz.reach.eventPc') : tr('rulesViz.reach.needsPc');
    case 'pcs': {
      let who: string;
      if (step.action === 'hall.close') who = tr('rulesViz.reach.allPcs');
      else if (typeof a.pcId === 'number' && step.action !== 'hall.open') who = tr('rulesViz.reach.pc', { id: a.pcId });
      else if (zone) who = tr('rulesViz.reach.zone', { zone });
      else if (scope === 'pc' && step.action !== 'hall.open') who = tr('rulesViz.reach.eventPc');
      else who = tr('rulesViz.reach.allPcs');
      const filter =
        step.action === 'pc.clean_logins' || step.action === 'hall.close'
          ? tr('rulesViz.filter.clean')
          : step.action === 'pc.wol' || step.action === 'hall.open'
            ? tr('rulesViz.filter.wake')
            : tr('rulesViz.filter.queue');
      return `${who} · ${filter}`;
    }
  }
}

/** Badge on a PC in the hall: the numbers of the steps from the diagram ("1", "1+2", "1+…"). */
export function stepBadge(steps: number[]): string {
  const n = steps.map((s) => s + 1);
  if (n.length === 0) return '';
  if (n.length === 1) return String(n[0]);
  if (n.length === 2) return `${n[0]}+${n[1]}`;
  return `${n[0]}+…`;
}

/** "3, 7, 12" with an overflow tail. */
export function idsText(ids: number[], max = 14): string {
  const shown = ids.slice(0, max).join(', ');
  return ids.length > max ? `${shown}… (+${ids.length - max})` : shown;
}

/* ---------------- before → after, risk ---------------- */

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** Which parts of the rule an edit changed (empty: nothing to review). */
export function ruleChanges(before: AutomationRule | null, after: AutomationRule): RulePart[] {
  if (!before) return ['when', 'if', 'then'];
  const out: RulePart[] = [];
  if (stableJson(before.when) !== stableJson(after.when)) out.push('when');
  if (stableJson(before.if) !== stableJson(after.if)) out.push('if');
  if (stableJson(before.then) !== stableJson(after.then)) out.push('then');
  if (before.enabled !== after.enabled) out.push('enabled');
  if (before.name !== after.name || (before.description ?? '') !== (after.description ?? '') || before.cooldownMin !== after.cooldownMin) {
    out.push('meta');
  }
  return out;
}

export interface RuleDiff {
  before: number[];
  after: number[];
  added: number[];
  removed: number[];
  beforeBusy: number;
  afterBusy: number;
}

export function diffChecks(before: RuleCheck | null, after: RuleCheck): RuleDiff {
  const b = before ? affectedIds(before) : [];
  const a = affectedIds(after);
  return {
    before: b,
    after: a,
    added: a.filter((id) => !b.includes(id)),
    removed: b.filter((id) => !a.includes(id)),
    beforeBusy: before ? before.busyHitIds.length : 0,
    afterBusy: after.busyHitIds.length,
  };
}

export interface RiskItem {
  level: RiskLevel;
  key: string;
  params?: Record<string, string | number>;
  /** Step index whose action title the text needs as {action} */
  step?: number;
}

export interface RiskReport {
  level: RiskLevel;
  items: RiskItem[];
}

/** Risk of the rule right now: destructive actions on occupied PCs, actions that cannot work, engine state. */
export function assessRisk(
  rule: AutomationRule,
  check: RuleCheck,
  engine: { dryRun: boolean; stopped: boolean } = { dryRun: false, stopped: false },
): RiskReport {
  const items: RiskItem[] = [];
  if (check.sessionRiskIds.length) items.push({ level: 'err', key: 'rulesViz.risk.session', params: { ids: idsText(check.sessionRiskIds) } });
  if (check.serviceRiskIds.length) items.push({ level: 'warn', key: 'rulesViz.risk.service', params: { ids: idsText(check.serviceRiskIds) } });
  const gamingCount = check.rows.length;
  if (gamingCount > 1 && check.destructiveHitIds.length === gamingCount) items.push({ level: 'warn', key: 'rulesViz.risk.allPcs' });
  for (const step of check.needsEventPcSteps) items.push({ level: 'warn', key: 'rulesViz.risk.needsPc', step });
  if (engine.stopped) items.push({ level: 'warn', key: 'rulesViz.risk.stopped' });
  if (check.cleanSparedIds.length) items.push({ level: 'ok', key: 'rulesViz.risk.cleanSpared', params: { ids: idsText(check.cleanSparedIds) } });
  if (check.queueDeferredIds.length) items.push({ level: 'ok', key: 'rulesViz.risk.queueDeferred', params: { ids: idsText(check.queueDeferredIds) } });
  if (!check.sessionRiskIds.length && !check.serviceRiskIds.length) items.push({ level: 'ok', key: 'rulesViz.risk.none' });
  if (!rule.enabled) items.push({ level: 'ok', key: 'rulesViz.risk.disabled' });
  if (engine.dryRun) items.push({ level: 'ok', key: 'rulesViz.risk.dryRun' });
  const level: RiskLevel = items.some((i) => i.level === 'err') ? 'err' : items.some((i) => i.level === 'warn') ? 'warn' : 'ok';
  return { level, items };
}
