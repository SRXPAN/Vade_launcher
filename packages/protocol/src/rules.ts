/**
 * Automation Rules Engine model, sanitizer, built-in rules, and pure condition/schedule evaluators.
 * Browser-safe: zero Node imports.
 */
import { deriveDisplayStatus, isDisplayPc } from './resolve';
import { formatHHMM, parseHHMM } from './schedule';
import type { SiteContentHours } from './siteContent';
import type { DisplayStatus, PcRecord, PcRuntime } from './types';
import { WARSAW_TIMEZONE } from './warsawTime';

export const RULES_SCHEMA_VERSION = 1 as const;
export const RULES_MAX_ACTIONS_PER_MIN = 20 as const;
export const RULES_MAX_COUNT = 50 as const;
export const RULES_MAX_CONDITIONS = 15 as const;
export const RULES_MAX_ACTIONS = 15 as const;
export const RULES_MAX_LOG_ENTRIES = 200 as const;

export const RULE_EVENT_TYPES = [
  'pc.error_in_session',
  'pc.offline',
  'pc.disk_crit',
  'tv.screen_offline',
  'occupancy.changed',
] as const;

export type RuleEventType = (typeof RULE_EVENT_TYPES)[number];

export interface RuleWhenEvent {
  kind: 'event';
  event: RuleEventType;
  /** Used by tv.screen_offline / pc.offline triggers (minutes offline before firing). */
  offlineMin?: number;
}

export interface RuleWhenSchedule {
  kind: 'schedule';
  /** Fixed HH:MM wall-clock time (Europe/Warsaw). */
  time?: string;
  /** Optional club-hours anchor ('open' or 'close') instead of / in addition to fixed time. */
  relativeTo?: 'open' | 'close';
  /** Offset in minutes relative to open/close (e.g. -10 = 10 min before opening). */
  offsetMin?: number;
  /** Allowed days of week 0 (Sun)..6 (Sat). Empty/omitted = every day. */
  days?: number[];
}

export type RuleWhen = RuleWhenEvent | RuleWhenSchedule;

export const RULE_COMPARE_OPS = ['>=', '<=', '>', '<', '=='] as const;
export type RuleCompareOp = (typeof RULE_COMPARE_OPS)[number];

export const RULE_CONDITION_KINDS = [
  'occupancy_pct',
  'time_range',
  'day_of_week',
  'zone',
  'pc_state',
] as const;

export type RuleCondition =
  | { kind: 'occupancy_pct'; op: RuleCompareOp; value: number; zone?: string }
  | { kind: 'time_range'; from: string; to: string }
  | { kind: 'day_of_week'; days: number[] }
  | { kind: 'zone'; zone: string }
  | { kind: 'pc_state'; state: DisplayStatus | 'occupied' | 'free'; zone?: string; minCount?: number };

export const RULE_ACTION_IDS = [
  'hall.open',
  'hall.close',
  'pc.wol',
  'pc.clean_logins',
  'queue.start',
  'tv.ensure_server',
  'tv.set_scene',
  'tv.prune_expired',
  'display.power',
  'screen.reload',
  'diag.screenshot',
  'diag.restart_launcher',
  'pc.incident_recover',
  'pc.set_service_note',
  'notify.alert',
] as const;

export type RuleActionId = (typeof RULE_ACTION_IDS)[number];

export interface RuleActionStep {
  action: RuleActionId;
  args?: Record<string, unknown>;
}

export interface AutomationRule {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  builtin?: boolean;
  when: RuleWhen;
  if: RuleCondition[];
  then: RuleActionStep[];
  cooldownMin: number;
}

export interface RulesConfig {
  version: 1;
  dryRun: boolean;
  stopped: boolean;
  maxActionsPerMin: number;
  rules: AutomationRule[];
}

export type RuleRunOutcome =
  | 'executed'
  | 'dry_run'
  | 'skipped_cooldown'
  | 'skipped_rate_limit'
  | 'skipped_stopped'
  | 'error';

export interface RuleStepResult {
  action: RuleActionId;
  ok: boolean;
  dryRun?: boolean;
  message: string;
}

export interface RuleRunLogEntry {
  id: string;
  ts: string;
  ruleId: string;
  ruleName: string;
  trigger: string;
  dryRun: boolean;
  outcome: RuleRunOutcome;
  actionsAttempted: number;
  actionsExecuted: number;
  steps: RuleStepResult[];
  summary: string;
}

export interface RulesEngineStatus {
  stopped: boolean;
  dryRun: boolean;
  maxActionsPerMin: number;
  actionsLastMinute: number;
  enabledCount: number;
  totalCount: number;
}

export interface RuleEvalContext {
  now: Date;
  timeZone?: string;
  pcs: PcRecord[];
  runtimes: (id: number) => PcRuntime | undefined;
  eventPcId?: number;
  eventZone?: string;
  eventScreenId?: string;
}

export interface WarsawClockParts {
  dateIso: string;
  dayMonth: string;
  day: number;
  hour: number;
  minute: number;
  minuteOfDay: number;
  minuteKey: string;
}

const WEEKDAY_EN_SHORT: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const HOUR_KEY_BY_DAY: Array<keyof Omit<SiteContentHours, 'exceptions'>> = [
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
];

const PC_STATES_SET = new Set<string>(['online', 'offline', 'sleeping', 'cleaning', 'updating', 'error', 'occupied', 'free']);
const EVENT_SET = new Set<string>(RULE_EVENT_TYPES);
const ACTION_SET = new Set<string>(RULE_ACTION_IDS);
const OP_SET = new Set<string>(RULE_COMPARE_OPS);
const FORBIDDEN_ARG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function cleanStr(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNum(v, min, max, fallback));
}

function normalizeDays(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: number[] = [];
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6 && !out.includes(n)) out.push(n);
  }
  out.sort((a, b) => a - b);
  return out.length > 0 ? out : undefined;
}

function normalizeHHMM(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const mins = parseHHMM(raw);
  return mins === null ? undefined : formatHHMM(mins);
}

function sanitizeArgs(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const k of Object.keys(src)) {
    if (FORBIDDEN_ARG_KEYS.has(k) || !/^[a-zA-Z0-9_]{1,40}$/.test(k)) continue;
    const v = src[k];
    if (typeof v === 'string') out[k] = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001f\u007f]/g, '').slice(0, 500);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else continue;
    count++;
    if (count >= 16) break;
  }
  return count > 0 ? out : undefined;
}

function sanitizeWhen(raw: unknown): RuleWhen | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const w = raw as Record<string, unknown>;
  if (w.kind === 'event') {
    if (typeof w.event !== 'string' || !EVENT_SET.has(w.event)) return null;
    const offlineMin =
      w.offlineMin !== undefined ? clampInt(w.offlineMin, 1, 120, 5) : undefined;
    return {
      kind: 'event',
      event: w.event as RuleEventType,
      ...(offlineMin !== undefined ? { offlineMin } : {}),
    };
  }
  if (w.kind === 'schedule') {
    const time = normalizeHHMM(w.time);
    const relativeTo = w.relativeTo === 'open' || w.relativeTo === 'close' ? w.relativeTo : undefined;
    const offsetMin = relativeTo ? clampInt(w.offsetMin, -180, 180, 0) : undefined;
    const days = normalizeDays(w.days);
    if (!time && !relativeTo) return null;
    return {
      kind: 'schedule',
      ...(time ? { time } : {}),
      ...(relativeTo ? { relativeTo, offsetMin } : {}),
      ...(days ? { days } : {}),
    };
  }
  return null;
}

function sanitizeCondition(raw: unknown): RuleCondition | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  switch (c.kind) {
    case 'occupancy_pct': {
      const op = typeof c.op === 'string' && OP_SET.has(c.op) ? (c.op as RuleCompareOp) : '>=';
      const value = clampInt(c.value, 0, 100, 50);
      const zone = cleanStr(c.zone, 40);
      return { kind: 'occupancy_pct', op, value, ...(zone ? { zone } : {}) };
    }
    case 'time_range': {
      const from = normalizeHHMM(c.from);
      const to = normalizeHHMM(c.to);
      if (!from || !to) return null;
      return { kind: 'time_range', from, to };
    }
    case 'day_of_week': {
      const days = normalizeDays(c.days);
      if (!days || days.length === 0) return null;
      return { kind: 'day_of_week', days };
    }
    case 'zone': {
      const zone = cleanStr(c.zone, 40);
      if (!zone) return null;
      return { kind: 'zone', zone };
    }
    case 'pc_state': {
      if (typeof c.state !== 'string' || !PC_STATES_SET.has(c.state)) return null;
      const zone = cleanStr(c.zone, 40);
      const minCount = c.minCount !== undefined ? clampInt(c.minCount, 1, 500, 1) : undefined;
      return {
        kind: 'pc_state',
        state: c.state as DisplayStatus | 'occupied' | 'free',
        ...(zone ? { zone } : {}),
        ...(minCount !== undefined ? { minCount } : {}),
      };
    }
    default:
      return null;
  }
}

function sanitizeActionStep(raw: unknown): RuleActionStep | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.action !== 'string' || !ACTION_SET.has(a.action)) return null;
  const args = sanitizeArgs(a.args);
  return {
    action: a.action as RuleActionId,
    ...(args ? { args } : {}),
  };
}

/**
 * The 5 built-in automation rules shipped with Vade Launcher (all disabled by default).
 */
export function defaultBuiltinRules(): AutomationRule[] {
  return [
    {
      id: 'builtin-open-hall',
      name: 'Відкрити зал за 10 хв до відкриття',
      description: 'WoL, перевірка здоровʼя, старт TV-сервера, сцена «День», підрахунок готових ПК.',
      enabled: false,
      builtin: true,
      when: { kind: 'schedule', relativeTo: 'open', offsetMin: -10, time: '09:50' },
      if: [],
      then: [{ action: 'hall.open', args: { scene: 'map_promo', powerTv: true } }],
      cooldownMin: 60,
    },
    {
      id: 'builtin-close-hall',
      name: 'Закрити зал',
      description: 'Очистити вільні ПК, запустити нічну чергу оновлень, перемкнути TV на «Ніч» і вимкнути дисплеї.',
      enabled: false,
      builtin: true,
      when: { kind: 'schedule', relativeTo: 'close', offsetMin: 0, time: '23:55' },
      if: [],
      then: [{ action: 'hall.close', args: { waitFree: true, startQueue: true, nightScene: 'night', powerOffTv: true } }],
      cooldownMin: 60,
    },
    {
      id: 'builtin-prune-banners',
      name: 'Прибрати прострочені банери і опублікувати',
      description: 'Видаляє прострочені слайди TV за розкладом і публікує оновлення на сайт.',
      enabled: false,
      builtin: true,
      when: { kind: 'schedule', time: '06:00' },
      if: [],
      then: [{ action: 'tv.prune_expired', args: { publish: true } }],
      cooldownMin: 120,
    },
    {
      id: 'builtin-incident-triage',
      name: 'Розбір інциденту на ПК під час сесії',
      description: 'Скріншот → перезапуск Steam або Riot → якщо не допомогло: статус «сервіс», нотатка зміни та сповіщення.',
      enabled: false,
      builtin: true,
      when: { kind: 'event', event: 'pc.error_in_session' },
      if: [{ kind: 'pc_state', state: 'error' }],
      then: [{ action: 'pc.incident_recover', args: { app: 'steam', note: 'Авто-сервіс: помилка під час сесії' } }],
      cooldownMin: 15,
    },
    {
      id: 'builtin-tv-offline',
      name: 'TV-екран офлайн понад 5 хв',
      description: 'Перезавантажує екран через screen.reload та надсилає сповіщення адміністратору.',
      enabled: false,
      builtin: true,
      when: { kind: 'event', event: 'tv.screen_offline', offlineMin: 5 },
      if: [],
      then: [
        { action: 'screen.reload', args: {} },
        {
          action: 'notify.alert',
          args: {
            level: 'warn',
            title: 'TV-екран офлайн',
            message: 'Екран {{screenId}} був офлайн понад 5 хв — виконано перезавантаження.',
          },
        },
      ],
      cooldownMin: 15,
    },
  ];
}

export function defaultRulesConfig(): RulesConfig {
  return {
    version: RULES_SCHEMA_VERSION,
    dryRun: false,
    stopped: false,
    maxActionsPerMin: RULES_MAX_ACTIONS_PER_MIN,
    rules: defaultBuiltinRules(),
  };
}

export function sanitizeRule(raw: unknown, usedIds?: Set<string>): AutomationRule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const when = sanitizeWhen(r.when);
  if (!when) return null;

  let id = cleanStr(r.id, 64).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!id || usedIds?.has(id)) {
    const seq = (usedIds?.size ?? 0) + 1;
    id = `rule-${seq}`;
    while (usedIds?.has(id)) {
      id = `${id}-1`;
    }
  }
  usedIds?.add(id);

  const name = cleanStr(r.name, 120) || id;
  const description = cleanStr(r.description, 240);
  const conds: RuleCondition[] = [];
  if (Array.isArray(r.if)) {
    for (const item of r.if) {
      if (conds.length >= RULES_MAX_CONDITIONS) break;
      const clean = sanitizeCondition(item);
      if (clean) conds.push(clean);
    }
  }
  const actions: RuleActionStep[] = [];
  if (Array.isArray(r.then)) {
    for (const item of r.then) {
      if (actions.length >= RULES_MAX_ACTIONS) break;
      const clean = sanitizeActionStep(item);
      if (clean) actions.push(clean);
    }
  }

  return {
    id,
    name,
    ...(description ? { description } : {}),
    enabled: r.enabled === true,
    ...(r.builtin === true ? { builtin: true } : {}),
    when,
    if: conds,
    then: actions,
    cooldownMin: clampInt(r.cooldownMin, 0, 1440, 10),
  };
}

export function sanitizeRulesConfig(raw: unknown): RulesConfig {
  const def = defaultRulesConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;
  const obj = raw as Record<string, unknown>;
  const usedIds = new Set<string>();
  const rules: AutomationRule[] = [];
  if (Array.isArray(obj.rules)) {
    for (const item of obj.rules) {
      if (rules.length >= RULES_MAX_COUNT) break;
      const clean = sanitizeRule(item, usedIds);
      if (clean) rules.push(clean);
    }
  } else {
    rules.push(...def.rules);
  }
  return {
    version: RULES_SCHEMA_VERSION,
    dryRun: obj.dryRun === true,
    stopped: obj.stopped === true,
    maxActionsPerMin: clampInt(obj.maxActionsPerMin, 1, RULES_MAX_ACTIONS_PER_MIN, RULES_MAX_ACTIONS_PER_MIN),
    rules,
  };
}

/** Extracts calendar date, weekday (0..6), and HH:MM clock components in `timeZone` (default `Europe/Warsaw`). */
export function getWarsawClockParts(now = new Date(), timeZone = WARSAW_TIMEZONE): WarsawClockParts {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
    const year = get('year');
    const month = get('month').padStart(2, '0');
    const dayNum = get('day').padStart(2, '0');
    const hour = Number(get('hour')) % 24;
    const minute = Number(get('minute'));
    const weekday = WEEKDAY_EN_SHORT[get('weekday')] ?? now.getDay();
    const dateIso = `${year}-${month}-${dayNum}`;
    return {
      dateIso,
      dayMonth: `${dayNum}.${month}`,
      day: weekday,
      hour,
      minute,
      minuteOfDay: hour * 60 + minute,
      minuteKey: `${dateIso}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    };
  } catch {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const h = now.getHours();
    const min = now.getMinutes();
    const dateIso = `${y}-${m}-${d}`;
    return {
      dateIso,
      dayMonth: `${d}.${m}`,
      day: now.getDay(),
      hour: h,
      minute: min,
      minuteOfDay: h * 60 + min,
      minuteKey: `${dateIso}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    };
  }
}

function parseHoursRangeText(text: string): { openMin: number | null; closeMin: number | null } {
  const m = /(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})/.exec(text.trim());
  if (!m) return { openMin: null, closeMin: null };
  const openMin = parseHHMM(m[1]);
  let closeMin = parseHHMM(m[2]);
  if (closeMin === null && /^24:00$/.test(m[2].trim())) closeMin = 0;
  return { openMin, closeMin };
}

/** Resolves open/close minute-of-day for `now` using `SiteContent.hours` (exceptions override weekly schedule). */
export function resolveClubHoursForDate(
  hours: SiteContentHours | undefined,
  now = new Date(),
  timeZone = WARSAW_TIMEZONE,
): { openMin: number | null; closeMin: number | null } {
  if (!hours) return { openMin: null, closeMin: null };
  const parts = getWarsawClockParts(now, timeZone);
  if (Array.isArray(hours.exceptions)) {
    const ex = hours.exceptions.find((e) => {
      const d = (e.date ?? '').trim();
      return d === parts.dateIso || d === parts.dayMonth;
    });
    if (ex?.hours) {
      const parsed = parseHoursRangeText(ex.hours);
      if (parsed.openMin !== null || parsed.closeMin !== null) return parsed;
    }
  }
  const dayKey = HOUR_KEY_BY_DAY[parts.day] ?? 'mon';
  const raw = hours[dayKey];
  if (!raw || typeof raw !== 'string') return { openMin: null, closeMin: null };
  return parseHoursRangeText(raw);
}

/** Checks whether a scheduled rule should trigger at the current minute in `timeZone`. */
export function matchesRuleSchedule(
  when: RuleWhenSchedule,
  now = new Date(),
  hours?: SiteContentHours,
  timeZone = WARSAW_TIMEZONE,
): boolean {
  const parts = getWarsawClockParts(now, timeZone);
  if (when.days && when.days.length > 0 && !when.days.includes(parts.day)) {
    return false;
  }

  let targetMin: number | null = null;
  if (when.relativeTo) {
    const club = resolveClubHoursForDate(hours, now, timeZone);
    const base = when.relativeTo === 'open' ? club.openMin : club.closeMin;
    if (base !== null) {
      targetMin = (((base + (when.offsetMin ?? 0)) % 1440) + 1440) % 1440;
    }
  }
  if (targetMin === null && when.time) {
    targetMin = parseHHMM(when.time);
  }
  if (targetMin === null) return false;
  return parts.minuteOfDay === targetMin;
}

/** Computes occupied percentage (0..100) across gaming PCs (display agents excluded). */
export function computeOccupancyPct(
  pcs: PcRecord[],
  runtimes: (id: number) => PcRuntime | undefined,
  zone?: string,
): number {
  const target = pcs.filter((p) => !isDisplayPc(p, runtimes(p.id)) && (!zone || p.zone.toLowerCase() === zone.toLowerCase()));
  if (target.length === 0) return 0;
  let occ = 0;
  for (const p of target) {
    const rt = runtimes(p.id);
    if (rt?.link === 'online' && rt.status?.occupancy === 'occupied') occ++;
  }
  return Math.round((occ / target.length) * 100);
}

function compareNum(actual: number, op: RuleCompareOp, target: number): boolean {
  switch (op) {
    case '>=':
      return actual >= target;
    case '<=':
      return actual <= target;
    case '>':
      return actual > target;
    case '<':
      return actual < target;
    case '==':
      return actual === target;
  }
}

function matchesTimeRange(minuteOfDay: number, fromStr: string, toStr: string): boolean {
  const from = parseHHMM(fromStr);
  const to = parseHHMM(toStr);
  if (from === null || to === null) return false;
  if (from <= to) return minuteOfDay >= from && minuteOfDay <= to;
  // Overnight wrap, e.g. 22:00..06:00
  return minuteOfDay >= from || minuteOfDay <= to;
}

function countMatchingPcState(
  state: DisplayStatus | 'occupied' | 'free',
  pcs: PcRecord[],
  runtimes: (id: number) => PcRuntime | undefined,
  zone?: string,
): number {
  let count = 0;
  for (const p of pcs) {
    if (isDisplayPc(p, runtimes(p.id))) continue;
    if (zone && p.zone.toLowerCase() !== zone.toLowerCase()) continue;
    const rt = runtimes(p.id);
    if (state === 'occupied') {
      if (rt?.link === 'online' && rt.status?.occupancy === 'occupied') count++;
    } else if (state === 'free') {
      if (rt?.link === 'online' && rt.status?.occupancy === 'free') count++;
    } else if (deriveDisplayStatus(rt) === state) {
      count++;
    }
  }
  return count;
}

/** Evaluates a single rule condition against the current club snapshot & optional event target. */
export function evaluateRuleCondition(cond: RuleCondition, ctx: RuleEvalContext): boolean {
  const tz = ctx.timeZone ?? WARSAW_TIMEZONE;
  const parts = getWarsawClockParts(ctx.now, tz);

  switch (cond.kind) {
    case 'occupancy_pct': {
      const pct = computeOccupancyPct(ctx.pcs, ctx.runtimes, cond.zone);
      return compareNum(pct, cond.op, cond.value);
    }
    case 'time_range':
      return matchesTimeRange(parts.minuteOfDay, cond.from, cond.to);
    case 'day_of_week':
      return cond.days.includes(parts.day);
    case 'zone': {
      const targetZone = cond.zone.toLowerCase();
      if (ctx.eventZone) return ctx.eventZone.toLowerCase() === targetZone;
      if (ctx.eventPcId !== undefined) {
        const pc = ctx.pcs.find((p) => p.id === ctx.eventPcId);
        return pc ? pc.zone.toLowerCase() === targetZone : false;
      }
      return ctx.pcs.some((p) => !isDisplayPc(p, ctx.runtimes(p.id)) && p.zone.toLowerCase() === targetZone);
    }
    case 'pc_state': {
      if (ctx.eventPcId !== undefined && cond.minCount === undefined) {
        const pc = ctx.pcs.find((p) => p.id === ctx.eventPcId);
        if (!pc) return false;
        if (cond.zone && pc.zone.toLowerCase() !== cond.zone.toLowerCase()) return false;
        return countMatchingPcState(cond.state, [pc], ctx.runtimes) >= 1;
      }
      return countMatchingPcState(cond.state, ctx.pcs, ctx.runtimes, cond.zone) >= (cond.minCount ?? 1);
    }
  }
}

export function evaluateRuleConditions(conds: RuleCondition[], ctx: RuleEvalContext): boolean {
  for (const c of conds) {
    if (!evaluateRuleCondition(c, ctx)) return false;
  }
  return true;
}
