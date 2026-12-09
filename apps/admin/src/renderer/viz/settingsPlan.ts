/**
 * Visual v2, Settings: "what will this unsaved change do, and to which PCs?"
 *
 * Compares the saved settings with the draft the Settings view edits and, for every change whose effect on PCs
 * can be computed from real data (PC IPs / MACs, the agents' last status: disks and hardware health, the night
 * schedule), lists the PCs it touches and how. Values are compared after the same clamping the main process
 * applies on save (store.ts sanitizeSettings), so the preview shows what will really be stored.
 * Pure functions only: the panel (SettingsImpactViz.tsx) turns the result into words, colours and the hall map.
 */
import {
  DEFAULT_DISCOVERY_PORT,
  evaluateHealth,
  intToIp,
  ipToInt,
  isDisplayPc,
  isPcScheduled,
  isValidIPv4,
  normalizeMac,
  parseCidr,
  resolveHealthThresholds,
  worstDiskLevel,
  type AlertSettings,
  type AppSettings,
  type HardwareHealth,
  type HealthIssue,
  type HealthThresholds,
  type PcRecord,
  type PcRuntime,
} from '@vade/protocol';

const GB = 1024 ** 3;

export type ImpactKind =
  | 'clubKey'
  | 'agentPort'
  | 'subnet'
  | 'broadcast'
  | 'wolPort'
  | 'discovery'
  | 'discoveryPort'
  | 'disk'
  | 'minRam'
  | 'minHz'
  | 'maxGpuTemp'
  | 'maxSsdWear'
  | 'zone'
  | 'healthEnabled'
  | 'collectTemps'
  | 'collectSmart'
  | 'pollInterval'
  | 'autostart'
  | 'closeToTray';

/** What happens to one PC: becomes red / yellow / fine again, loses the link, or is merely touched. */
export type PcLevel = 'crit' | 'warn' | 'ok' | 'lost' | 'info';
export type Severity = 'err' | 'warn' | 'info' | 'ok';
export type Unit = 'gb' | 'hz' | 'c' | 'pct' | 'sec';
export type ImpactValue = { t: 'text'; s: string } | { t: 'num'; n: number; unit?: Unit } | { t: 'bool'; on: boolean } | { t: 'newKey' };
export type PairLabel = 'warn' | 'crit' | 'minRam' | 'minHz' | 'maxGpuTemp' | 'maxSsdWear';

export interface ImpactPair {
  label?: PairLabel;
  from: ImpactValue;
  to: ImpactValue;
}

/**
 * Sub-case of a change, picks the wording:
 *  lost     all agents lose the link (club key, agent port)
 *  invalid  the draft value is rejected on save
 *  out/in   some PCs end up outside the subnet / broadcast network, or all stay inside
 *  std/odd  a standard / unusual port
 *  on/off   a switch turned on / off
 *  more/less/mixed/none  alerts appear / disappear / both / nothing changes
 *  faster/slower         polling interval
 */
export type ImpactVariant = 'lost' | 'invalid' | 'out' | 'in' | 'std' | 'odd' | 'on' | 'off' | 'more' | 'less' | 'mixed' | 'none' | 'faster' | 'slower';

/** Extra facts for the risk card. */
export type ImpactNote = 'critAboveWarn' | 'broadcastMismatch' | 'zeroOff' | 'stale' | 'queueMode' | 'noData';

export interface ImpactPc {
  id: number;
  level: PcLevel;
  /** Number for the badge on the map, in the impact's unit (free GB, Hz, °C, %) */
  value?: number;
  /** Agent connected right now; otherwise the PC is judged by its last known data */
  online: boolean;
}

export interface ImpactFacts {
  online?: number;
  before?: number;
  after?: number;
  warnBefore?: number;
  critBefore?: number;
  warnAfter?: number;
  critAfter?: number;
  min?: number;
  max?: number;
  issues?: number;
  stale?: number;
  warn?: number;
  def?: number;
  sec?: number;
  from?: string;
  to?: string;
  expected?: string;
  subnet?: string;
  time?: string;
}

export interface SettingImpact {
  /** Stable id: the kind, `zone:<name>` for per-zone thresholds, `regen` for the regenerate-key action */
  id: string;
  kind: ImpactKind;
  zone?: string;
  pairs: ImpactPair[];
  variant: ImpactVariant;
  severity: Severity;
  affected: ImpactPc[];
  /** PCs the change was evaluated for that have the data it needs */
  scope: number[];
  /** PCs of the group the change applies to: the "of N PCs" */
  total: number;
  /** Unit of ImpactPc.value */
  unit?: Unit;
  facts: ImpactFacts;
  notes: ImpactNote[];
  /** Part of the result is an assumption (e.g. which port the agents use) */
  estimate?: boolean;
}

export interface ImpactContext {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime | undefined>;
}

/* ------------------------------------------------------------------ */
/* Effective values: the clamping store.ts applies on save              */
/* ------------------------------------------------------------------ */

const clampInt = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

function effectiveZones(raw: AlertSettings['zoneThresholds']): Record<string, Partial<HealthThresholds>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, Partial<HealthThresholds>> = {};
  for (const [z, obj] of Object.entries(raw)) {
    const name = z.trim();
    if (!name || !obj || typeof obj !== 'object') continue;
    const e: Partial<HealthThresholds> = {};
    const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    if (num(obj.minRamGb)) e.minRamGb = clampInt(obj.minRamGb, 0, 1024, 32);
    if (num(obj.minRefreshRateHz)) e.minRefreshRateHz = clampInt(obj.minRefreshRateHz, 0, 1000, 240);
    if (num(obj.maxGpuTempC)) e.maxGpuTempC = clampInt(obj.maxGpuTempC, 0, 120, 85);
    if (num(obj.maxSsdWearPct)) e.maxSsdWearPct = clampInt(obj.maxSsdWearPct, 0, 100, 80);
    if (Object.keys(e).length) out[name] = e;
  }
  return Object.keys(out).length ? out : undefined;
}

export function effectiveAlerts(a: AlertSettings): AlertSettings {
  const diskWarnGb = clampInt(a.diskWarnGb, 1, 100_000, 30);
  return {
    diskWarnGb,
    diskCritGb: Math.min(clampInt(a.diskCritGb, 1, 100_000, 15), diskWarnGb),
    minRamGb: clampInt(a.minRamGb, 0, 1024, 32),
    minRefreshRateHz: clampInt(a.minRefreshRateHz, 0, 1000, 240),
    maxGpuTempC: clampInt(a.maxGpuTempC, 0, 120, 85),
    maxSsdWearPct: clampInt(a.maxSsdWearPct, 0, 100, 80),
    zoneThresholds: effectiveZones(a.zoneThresholds),
  };
}

const effPort = (v: number, fallback: number) => clampInt(v, 1, 65535, fallback);
const effPoll = (v: number) => clampInt(v, 30, 600, 60);

/** Only the last 4 characters of the club key: it is a secret. */
export function maskKey(key: string): string {
  const k = key.trim();
  return k.length > 4 ? `••••${k.slice(-4)}` : '••••';
}

/* ------------------------------------------------------------------ */
/* Network helpers                                                     */
/* ------------------------------------------------------------------ */

const maskOf = (prefix: number) => (prefix <= 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);

function inCidr(ip: string, cidr: { network: number; broadcast: number }): boolean {
  if (!isValidIPv4(ip)) return false;
  const n = ipToInt(ip);
  return n >= cidr.network && n <= cidr.broadcast;
}

/** Does a directed broadcast to `bcast` reach `ip`, assuming the club's subnet prefix? */
export function broadcastReaches(ip: string, bcast: string, prefix: number): boolean {
  if (!isValidIPv4(ip) || !isValidIPv4(bcast)) return false;
  const m = maskOf(prefix);
  return (((ipToInt(ip) & m) | (~m >>> 0)) >>> 0) === ipToInt(bcast);
}

/** The broadcast address that belongs to a subnet, or null for an invalid subnet. */
export function expectedBroadcast(subnet: string): string | null {
  const c = parseCidr(subnet);
  return c ? intToIp(c.broadcast) : null;
}

/* ------------------------------------------------------------------ */
/* Per-PC data                                                         */
/* ------------------------------------------------------------------ */

const isOnline = (rt: PcRuntime | undefined) => rt?.link === 'online';
const levelRank: Record<'ok' | 'warn' | 'crit', number> = { ok: 0, warn: 1, crit: 2 };
const round1 = (n: number) => Math.round(n * 10) / 10;

function gamingPcs(ctx: ImpactContext): PcRecord[] {
  return ctx.pcs.filter((p) => !isDisplayPc(p, ctx.runtimes[p.id]));
}

function healthOf(ctx: ImpactContext, id: number): HardwareHealth | null {
  return ctx.runtimes[id]?.status?.health ?? null;
}

function worstOf(issues: HealthIssue[], kinds: ReadonlyArray<HealthIssue['kind']>): 'ok' | 'warn' | 'crit' {
  let lvl: 'ok' | 'warn' | 'crit' = 'ok';
  for (const i of issues) {
    if (!kinds.includes(i.kind)) continue;
    if (i.level === 'crit') return 'crit';
    lvl = 'warn';
  }
  return lvl;
}

const maxWear = (h: HardwareHealth): number | null =>
  (h.ssd ?? []).reduce<number | null>((acc, d) => (d.wearPct != null && (acc == null || d.wearPct > acc) ? d.wearPct : acc), null);

interface LevelChange {
  id: number;
  before: 'ok' | 'warn' | 'crit';
  after: 'ok' | 'warn' | 'crit';
  value?: number;
  online: boolean;
}

/** Turns before/after levels of PCs into affected PCs, a wording variant and a severity. */
function summarizeLevels(changes: LevelChange[]): { affected: ImpactPc[]; variant: ImpactVariant; severity: Severity; stale: number } {
  const moved = changes.filter((c) => c.before !== c.after);
  const up = moved.filter((c) => levelRank[c.after] > levelRank[c.before]);
  const down = moved.length - up.length;
  const newCrit = up.some((c) => c.after === 'crit');
  const variant: ImpactVariant = moved.length === 0 ? 'none' : down === 0 ? 'more' : up.length === 0 ? 'less' : 'mixed';
  const severity: Severity = moved.length === 0 ? 'ok' : newCrit ? 'err' : up.length > 0 ? 'warn' : 'info';
  return {
    affected: moved.map((c) => ({ id: c.id, level: c.after, ...(c.value != null ? { value: c.value } : {}), online: c.online })),
    variant,
    severity,
    stale: moved.filter((c) => !c.online).length,
  };
}

function rangeOf(affected: ImpactPc[]): Pick<ImpactFacts, 'min' | 'max'> {
  const vals = affected.map((a) => a.value).filter((v): v is number => v != null);
  return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : {};
}

const num = (n: number, unit?: Unit): ImpactValue => ({ t: 'num', n, ...(unit ? { unit } : {}) });
const text = (s: string): ImpactValue => ({ t: 'text', s });
const bool = (on: boolean): ImpactValue => ({ t: 'bool', on });

/* ------------------------------------------------------------------ */
/* Impacts                                                             */
/* ------------------------------------------------------------------ */

/** Every agent loses the link (new club key / agent port): all registered PCs. */
function allAgentsLost(ctx: ImpactContext, kind: 'clubKey' | 'agentPort', id: string, pair: ImpactPair): SettingImpact {
  const affected: ImpactPc[] = ctx.pcs.map((p) => ({ id: p.id, level: 'lost', online: isOnline(ctx.runtimes[p.id]) }));
  return {
    id,
    kind,
    pairs: [pair],
    variant: 'lost',
    severity: affected.length ? 'err' : 'ok',
    affected,
    scope: ctx.pcs.map((p) => p.id),
    total: ctx.pcs.length,
    facts: { online: affected.filter((a) => a.online).length, from: pair.from.t === 'num' ? String(pair.from.n) : undefined },
    notes: [],
    estimate: kind === 'agentPort',
  };
}

function invalidImpact(kind: ImpactKind, pair: ImpactPair, total: number): SettingImpact {
  return { id: kind, kind, pairs: [pair], variant: 'invalid', severity: 'err', affected: [], scope: [], total, facts: {}, notes: [] };
}

function scheduleTime(s: AppSettings): string | undefined {
  return s.schedule.enabled ? s.schedule.startTime : undefined;
}

function subnetImpact(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  const from = saved.network.subnet.trim();
  const to = draft.network.subnet.trim();
  if (from === to) return null;
  const pair: ImpactPair = { from: text(from), to: text(to) };
  const next = parseCidr(to);
  if (!next) return invalidImpact('subnet', pair, ctx.pcs.length);
  const prev = parseCidr(from);
  const scoped = ctx.pcs.filter((p) => isValidIPv4(p.ip));
  const affected: ImpactPc[] = [];
  let before = 0;
  let after = 0;
  for (const p of scoped) {
    const wasIn = prev ? inCidr(p.ip, prev) : false;
    const isIn = inCidr(p.ip, next);
    if (!wasIn) before++;
    if (!isIn) after++;
    if (wasIn !== isIn) affected.push({ id: p.id, level: isIn ? 'ok' : 'warn', online: isOnline(ctx.runtimes[p.id]) });
  }
  const exp = intToIp(next.broadcast);
  const bcast = draft.network.broadcast.trim();
  const notes: ImpactNote[] = isValidIPv4(bcast) && bcast !== exp ? ['broadcastMismatch'] : [];
  const severity: Severity = after > 0 && after === scoped.length ? 'err' : after > 0 || notes.length ? 'warn' : 'ok';
  return {
    id: 'subnet',
    kind: 'subnet',
    pairs: [pair],
    variant: after > 0 ? 'out' : 'in',
    severity,
    affected,
    scope: scoped.map((p) => p.id),
    total: ctx.pcs.length,
    facts: { before, after, from, to, expected: exp, subnet: to, time: scheduleTime(saved) },
    notes,
  };
}

function broadcastImpact(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  const from = saved.network.broadcast.trim();
  const to = draft.network.broadcast.trim();
  if (from === to) return null;
  const pair: ImpactPair = { from: text(from), to: text(to) };
  if (!isValidIPv4(to)) return invalidImpact('broadcast', pair, ctx.pcs.length);
  const prefixNow = parseCidr(saved.network.subnet)?.prefix ?? 24;
  const draftCidr = parseCidr(draft.network.subnet);
  const prefixNext = draftCidr?.prefix ?? prefixNow;
  const scoped = ctx.pcs.filter((p) => isValidIPv4(p.ip) && normalizeMac(p.mac));
  const affected: ImpactPc[] = [];
  let before = 0;
  let after = 0;
  for (const p of scoped) {
    const was = broadcastReaches(p.ip, from, prefixNow);
    const will = broadcastReaches(p.ip, to, prefixNext);
    if (!was) before++;
    if (!will) after++;
    if (was !== will) affected.push({ id: p.id, level: will ? 'ok' : 'warn', online: isOnline(ctx.runtimes[p.id]) });
  }
  const exp = draftCidr ? intToIp(draftCidr.broadcast) : undefined;
  const notes: ImpactNote[] = exp && exp !== to ? ['broadcastMismatch'] : [];
  const severity: Severity = after > 0 && after === scoped.length ? 'err' : after > 0 || notes.length ? 'warn' : 'ok';
  return {
    id: 'broadcast',
    kind: 'broadcast',
    pairs: [pair],
    variant: after > 0 ? 'out' : 'in',
    severity,
    affected,
    scope: scoped.map((p) => p.id),
    total: ctx.pcs.length,
    facts: { before, after, from, to, expected: exp, subnet: draft.network.subnet.trim(), time: scheduleTime(saved) },
    notes,
  };
}

function wolPortImpact(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  const from = saved.network.wolPort;
  const to = effPort(draft.network.wolPort, 9);
  if (from === to) return null;
  const scoped = ctx.pcs.filter((p) => normalizeMac(p.mac));
  const std = to === 7 || to === 9;
  return {
    id: 'wolPort',
    kind: 'wolPort',
    pairs: [{ from: num(from), to: num(to) }],
    variant: std ? 'std' : 'odd',
    severity: scoped.length === 0 ? 'ok' : std ? 'info' : 'warn',
    affected: scoped.map((p) => ({ id: p.id, level: std ? 'info' : 'warn', online: isOnline(ctx.runtimes[p.id]) })),
    scope: scoped.map((p) => p.id),
    total: ctx.pcs.length,
    facts: { from: String(from), to: String(to), time: scheduleTime(saved) },
    notes: [],
  };
}

function discoveryImpact(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  const from = saved.network.discoveryEnabled !== false;
  const to = draft.network.discoveryEnabled !== false;
  if (from === to) return null;
  return {
    id: 'discovery',
    kind: 'discovery',
    pairs: [{ from: bool(from), to: bool(to) }],
    variant: to ? 'on' : 'off',
    severity: !to && ctx.pcs.length ? 'warn' : 'ok',
    affected: ctx.pcs.map((p) => ({ id: p.id, level: to ? 'ok' : 'warn', online: isOnline(ctx.runtimes[p.id]) })),
    scope: ctx.pcs.map((p) => p.id),
    total: ctx.pcs.length,
    facts: {},
    notes: [],
  };
}

function discoveryPortImpact(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  if (draft.network.discoveryEnabled === false) return null;
  const from = saved.network.discoveryPort;
  const to = effPort(draft.network.discoveryPort, DEFAULT_DISCOVERY_PORT);
  if (from === to) return null;
  // The agent installer never writes a beacon port, so agents send beacons to the default one.
  const std = to === DEFAULT_DISCOVERY_PORT;
  return {
    id: 'discoveryPort',
    kind: 'discoveryPort',
    pairs: [{ from: num(from), to: num(to) }],
    variant: std ? 'std' : 'odd',
    severity: !std && ctx.pcs.length ? 'warn' : 'ok',
    affected: ctx.pcs.map((p) => ({ id: p.id, level: std ? 'ok' : 'warn', online: isOnline(ctx.runtimes[p.id]) })),
    scope: ctx.pcs.map((p) => p.id),
    total: ctx.pcs.length,
    facts: { from: String(from), to: String(to), def: DEFAULT_DISCOVERY_PORT },
    notes: [],
    estimate: true,
  };
}

function diskImpact(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  const a0 = effectiveAlerts(saved.alerts);
  const a1 = effectiveAlerts(draft.alerts);
  if (a0.diskWarnGb === a1.diskWarnGb && a0.diskCritGb === a1.diskCritGb) return null;
  const gaming = gamingPcs(ctx);
  const scoped = gaming.filter((p) => (ctx.runtimes[p.id]?.status?.disks ?? []).length > 0);
  let warnBefore = 0;
  let critBefore = 0;
  let warnAfter = 0;
  let critAfter = 0;
  const changes: LevelChange[] = scoped.map((p) => {
    const disks = ctx.runtimes[p.id]!.status!.disks!;
    const before = worstDiskLevel(disks, a0);
    const after = worstDiskLevel(disks, a1);
    if (before === 'warn') warnBefore++;
    if (before === 'crit') critBefore++;
    if (after === 'warn') warnAfter++;
    if (after === 'crit') critAfter++;
    const minFree = Math.min(...disks.map((d) => d.freeBytes)) / GB;
    return { id: p.id, before, after, value: round1(minFree), online: isOnline(ctx.runtimes[p.id]) };
  });
  const s = summarizeLevels(changes);
  const pairs: ImpactPair[] = [];
  if (a0.diskWarnGb !== a1.diskWarnGb) pairs.push({ label: 'warn', from: num(a0.diskWarnGb, 'gb'), to: num(a1.diskWarnGb, 'gb') });
  if (a0.diskCritGb !== a1.diskCritGb) pairs.push({ label: 'crit', from: num(a0.diskCritGb, 'gb'), to: num(a1.diskCritGb, 'gb') });
  const notes: ImpactNote[] = [];
  if (Number.isFinite(draft.alerts.diskCritGb) && draft.alerts.diskCritGb > a1.diskWarnGb) notes.push('critAboveWarn');
  if (s.stale) notes.push('stale');
  if (!scoped.length) notes.push('noData');
  return {
    id: 'disk',
    kind: 'disk',
    pairs,
    variant: s.variant,
    severity: s.severity,
    affected: s.affected,
    scope: scoped.map((p) => p.id),
    total: gaming.length,
    unit: 'gb',
    facts: { warnBefore, critBefore, warnAfter, critAfter, stale: s.stale, warn: a1.diskWarnGb, ...rangeOf(s.affected) },
    notes,
  };
}

interface HwSpec {
  kind: 'minRam' | 'minHz' | 'maxGpuTemp' | 'maxSsdWear';
  field: keyof HealthThresholds;
  issue: HealthIssue['kind'];
  unit: Unit;
  value: (h: HardwareHealth) => number | null;
}

export const HW_SPECS: readonly HwSpec[] = [
  { kind: 'minRam', field: 'minRamGb', issue: 'ram', unit: 'gb', value: (h) => (h.ramTotalGb > 0 ? h.ramTotalGb : null) },
  { kind: 'minHz', field: 'minRefreshRateHz', issue: 'refreshRate', unit: 'hz', value: (h) => h.refreshRateHz },
  { kind: 'maxGpuTemp', field: 'maxGpuTempC', issue: 'gpuTemp', unit: 'c', value: (h) => h.gpuTempC },
  { kind: 'maxSsdWear', field: 'maxSsdWearPct', issue: 'ssdWear', unit: 'pct', value: maxWear },
];

const THRESHOLD_ISSUES: ReadonlyArray<HealthIssue['kind']> = ['ram', 'refreshRate', 'gpuTemp', 'ssdWear'];

function hwImpact(spec: HwSpec, saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  const a0 = effectiveAlerts(saved.alerts);
  const a1 = effectiveAlerts(draft.alerts);
  if (a0[spec.field] === a1[spec.field]) return null;
  // Only this threshold changes: the effect of this one field on top of the saved settings.
  const mixed: AlertSettings = { ...a0, [spec.field]: a1[spec.field] };
  const gaming = gamingPcs(ctx);
  const changes: LevelChange[] = [];
  for (const p of gaming) {
    const h = healthOf(ctx, p.id);
    const v = h ? spec.value(h) : null;
    if (!h || v == null) continue;
    changes.push({
      id: p.id,
      before: worstOf(evaluateHealth(h, a0, p.zone), [spec.issue]),
      after: worstOf(evaluateHealth(h, mixed, p.zone), [spec.issue]),
      value: v,
      online: isOnline(ctx.runtimes[p.id]),
    });
  }
  const s = summarizeLevels(changes);
  const notes: ImpactNote[] = [];
  if (a1[spec.field] === 0) notes.push('zeroOff');
  if (s.stale) notes.push('stale');
  if (!changes.length) notes.push('noData');
  return {
    id: spec.kind,
    kind: spec.kind,
    pairs: [{ from: num(a0[spec.field], spec.unit), to: num(a1[spec.field], spec.unit) }],
    variant: s.variant,
    severity: s.severity,
    affected: s.affected,
    scope: changes.map((c) => c.id),
    total: gaming.length,
    unit: spec.unit,
    facts: {
      before: changes.filter((c) => c.before !== 'ok').length,
      after: changes.filter((c) => c.after !== 'ok').length,
      stale: s.stale,
      ...rangeOf(s.affected),
    },
    notes,
  };
}

function zoneImpacts(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact[] {
  const a0 = effectiveAlerts(saved.alerts);
  const a1 = effectiveAlerts(draft.alerts);
  // Only the per-zone overrides change: global thresholds stay as saved.
  const az: AlertSettings = { ...a0, zoneThresholds: a1.zoneThresholds };
  const names = new Map<string, string>();
  for (const z of [...Object.keys(a1.zoneThresholds ?? {}), ...Object.keys(a0.zoneThresholds ?? {})]) {
    if (!names.has(z.toLowerCase())) names.set(z.toLowerCase(), z);
  }
  const out: SettingImpact[] = [];
  for (const [low, zone] of names) {
    const t0 = resolveHealthThresholds(a0, zone);
    const t1 = resolveHealthThresholds(az, zone);
    const changed = HW_SPECS.filter((s) => t0[s.field] !== t1[s.field]);
    if (!changed.length) continue;
    const single = changed.length === 1 ? changed[0] : null;
    const zonePcs = gamingPcs(ctx).filter((p) => p.zone.toLowerCase() === low);
    const changes: LevelChange[] = [];
    for (const p of zonePcs) {
      const h = healthOf(ctx, p.id);
      if (!h) continue;
      const v = single ? single.value(h) : null;
      changes.push({
        id: p.id,
        before: worstOf(evaluateHealth(h, a0, p.zone), THRESHOLD_ISSUES),
        after: worstOf(evaluateHealth(h, az, p.zone), THRESHOLD_ISSUES),
        ...(v != null ? { value: v } : {}),
        online: isOnline(ctx.runtimes[p.id]),
      });
    }
    const s = summarizeLevels(changes);
    const notes: ImpactNote[] = [];
    if (changed.some((c) => t1[c.field] === 0)) notes.push('zeroOff');
    if (s.stale) notes.push('stale');
    if (!changes.length) notes.push('noData');
    out.push({
      id: `zone:${low}`,
      kind: 'zone',
      zone,
      pairs: changed.map((c) => ({ label: c.kind, from: num(t0[c.field], c.unit), to: num(t1[c.field], c.unit) })),
      variant: s.variant,
      severity: s.severity,
      affected: s.affected,
      scope: changes.map((c) => c.id),
      total: zonePcs.length,
      ...(single ? { unit: single.unit } : {}),
      facts: {
        before: changes.filter((c) => c.before !== 'ok').length,
        after: changes.filter((c) => c.after !== 'ok').length,
        stale: s.stale,
        ...rangeOf(s.affected),
      },
      notes,
    });
  }
  return out;
}

function healthSwitchImpact(
  kind: 'healthEnabled' | 'collectTemps' | 'collectSmart',
  from: boolean,
  to: boolean,
  saved: AppSettings,
  ctx: ImpactContext,
): SettingImpact {
  const gaming = gamingPcs(ctx);
  const a0 = effectiveAlerts(saved.alerts);
  const issueKinds: ReadonlyArray<HealthIssue['kind']> =
    kind === 'collectTemps' ? ['gpuTemp'] : kind === 'collectSmart' ? ['ssdWear', 'ssdHealth'] : THRESHOLD_ISSUES;
  const hasData = (h: HardwareHealth | null): h is HardwareHealth =>
    !!h && (kind === 'collectTemps' ? h.gpuTempC != null : kind === 'collectSmart' ? (h.ssd ?? []).length > 0 : true);
  const value = (h: HardwareHealth) => (kind === 'collectTemps' ? h.gpuTempC : kind === 'collectSmart' ? maxWear(h) : null);
  const online = gaming.filter((p) => isOnline(ctx.runtimes[p.id])).length;
  const base = { id: kind, kind, pairs: [{ from: bool(from), to: bool(to) }], total: gaming.length } as const;
  if (to) {
    // Turning collection on: every gaming PC starts sending this data.
    return {
      ...base,
      pairs: [...base.pairs],
      variant: 'on',
      severity: 'ok',
      affected: gaming.map((p) => ({ id: p.id, level: 'ok', online: isOnline(ctx.runtimes[p.id]) })),
      scope: gaming.map((p) => p.id),
      facts: { online, sec: effPoll(saved.health.pollIntervalSec) },
      notes: [],
    };
  }
  const scoped: ImpactPc[] = [];
  let issues = 0;
  for (const p of gaming) {
    const h = healthOf(ctx, p.id);
    if (!hasData(h)) continue;
    const lvl = worstOf(evaluateHealth(h, a0, p.zone), issueKinds);
    if (lvl !== 'ok') issues++;
    const v = value(h);
    scoped.push({ id: p.id, level: lvl === 'ok' ? 'info' : 'warn', ...(v != null ? { value: v } : {}), online: isOnline(ctx.runtimes[p.id]) });
  }
  const notes: ImpactNote[] = [];
  if (!scoped.length) notes.push('noData');
  return {
    ...base,
    pairs: [...base.pairs],
    variant: 'off',
    severity: scoped.length ? 'warn' : 'ok',
    affected: scoped,
    scope: scoped.map((a) => a.id),
    ...(kind === 'collectTemps' ? { unit: 'c' as const } : kind === 'collectSmart' ? { unit: 'pct' as const } : {}),
    facts: { before: scoped.length, issues, online },
    notes,
  };
}

function pollImpact(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact | null {
  if (draft.health.enabled === false) return null;
  const from = saved.health.pollIntervalSec;
  const to = effPoll(draft.health.pollIntervalSec);
  if (from === to) return null;
  const gaming = gamingPcs(ctx);
  const scoped = gaming.filter((p) => healthOf(ctx, p.id));
  return {
    id: 'pollInterval',
    kind: 'pollInterval',
    pairs: [{ from: num(from, 'sec'), to: num(to, 'sec') }],
    variant: to < from ? 'faster' : 'slower',
    severity: scoped.length ? 'info' : 'ok',
    affected: scoped.map((p) => ({ id: p.id, level: 'info', online: isOnline(ctx.runtimes[p.id]) })),
    scope: scoped.map((p) => p.id),
    total: gaming.length,
    facts: { before: scoped.length, sec: to },
    notes: scoped.length ? [] : ['noData'],
  };
}

function appRunImpact(kind: 'autostart' | 'closeToTray', from: boolean, to: boolean, saved: AppSettings, ctx: ImpactContext): SettingImpact {
  const gaming = gamingPcs(ctx);
  const scheduled = gaming.filter((p) => isPcScheduled(saved, p));
  return {
    id: kind,
    kind,
    pairs: [{ from: bool(from), to: bool(to) }],
    variant: to ? 'on' : 'off',
    severity: !to && scheduled.length ? 'warn' : 'ok',
    affected: scheduled.map((p) => ({ id: p.id, level: to ? 'ok' : 'warn', online: isOnline(ctx.runtimes[p.id]) })),
    scope: scheduled.map((p) => p.id),
    total: gaming.length,
    facts: { before: scheduled.length, time: scheduleTime(saved) },
    notes: saved.schedule.enabled && saved.schedule.mode === 'queue' ? ['queueMode'] : [],
  };
}

const SEVERITY_RANK: Record<Severity, number> = { err: 0, warn: 1, info: 2, ok: 3 };

/** Every unsaved change of the Settings view that touches PCs, the most dangerous first. */
export function planSettingsImpacts(saved: AppSettings, draft: AppSettings, ctx: ImpactContext): SettingImpact[] {
  const out: SettingImpact[] = [];
  const add = (x: SettingImpact | null) => {
    if (x) out.push(x);
  };

  const keyFrom = saved.security.clubKey.trim();
  const keyTo = draft.security.clubKey.trim();
  if (keyFrom !== keyTo) {
    const pair: ImpactPair = { from: text(maskKey(keyFrom)), to: text(maskKey(keyTo)) };
    add(keyTo.length < 16 ? invalidImpact('clubKey', pair, ctx.pcs.length) : allAgentsLost(ctx, 'clubKey', 'clubKey', pair));
  }
  const portFrom = saved.network.agentPort;
  const portTo = effPort(draft.network.agentPort, 7420);
  if (portFrom !== portTo) add(allAgentsLost(ctx, 'agentPort', 'agentPort', { from: num(portFrom), to: num(portTo) }));
  add(subnetImpact(saved, draft, ctx));
  add(broadcastImpact(saved, draft, ctx));
  add(wolPortImpact(saved, draft, ctx));
  add(discoveryImpact(saved, draft, ctx));
  add(discoveryPortImpact(saved, draft, ctx));

  add(diskImpact(saved, draft, ctx));
  for (const spec of HW_SPECS) add(hwImpact(spec, saved, draft, ctx));
  out.push(...zoneImpacts(saved, draft, ctx));

  const h0 = saved.health.enabled !== false;
  const h1 = draft.health.enabled !== false;
  if (h0 !== h1) add(healthSwitchImpact('healthEnabled', h0, h1, saved, ctx));
  if (h1) {
    const t0 = saved.health.collectTemps !== false;
    const t1 = draft.health.collectTemps !== false;
    if (t0 !== t1) add(healthSwitchImpact('collectTemps', t0, t1, saved, ctx));
    const s0 = saved.health.collectSmart !== false;
    const s1 = draft.health.collectSmart !== false;
    if (s0 !== s1) add(healthSwitchImpact('collectSmart', s0, s1, saved, ctx));
    add(pollImpact(saved, draft, ctx));
  }

  if (saved.ui.autostart !== draft.ui.autostart) add(appRunImpact('autostart', saved.ui.autostart, draft.ui.autostart, saved, ctx));
  if (saved.ui.closeToTray !== draft.ui.closeToTray) add(appRunImpact('closeToTray', saved.ui.closeToTray, draft.ui.closeToTray, saved, ctx));

  return out
    .map((x, i) => ({ x, i }))
    .sort((a, b) => SEVERITY_RANK[a.x.severity] - SEVERITY_RANK[b.x.severity] || a.i - b.i)
    .map(({ x }) => x);
}

/** The "regenerate club key" button: the same preview, saved at once instead of on Save. */
export function planRegenImpact(saved: AppSettings, ctx: ImpactContext): SettingImpact {
  return allAgentsLost(ctx, 'clubKey', 'regen', { from: text(maskKey(saved.security.clubKey)), to: { t: 'newKey' } });
}

/** PCs touched by at least one change (for the save bar). */
export function affectedPcCount(impacts: SettingImpact[]): number {
  return new Set(impacts.flatMap((i) => i.affected.map((a) => a.id))).size;
}

/** Puts the saved value of one change back into the draft (mutates `draft`, for useDraft's update()). */
export function revertImpact(impact: Pick<SettingImpact, 'kind' | 'zone'>, draft: AppSettings, saved: AppSettings): void {
  const n = draft.network;
  const a = draft.alerts;
  switch (impact.kind) {
    case 'clubKey':
      draft.security.clubKey = saved.security.clubKey;
      return;
    case 'agentPort':
      n.agentPort = saved.network.agentPort;
      return;
    case 'subnet':
      n.subnet = saved.network.subnet;
      return;
    case 'broadcast':
      n.broadcast = saved.network.broadcast;
      return;
    case 'wolPort':
      n.wolPort = saved.network.wolPort;
      return;
    case 'discovery':
      n.discoveryEnabled = saved.network.discoveryEnabled;
      return;
    case 'discoveryPort':
      n.discoveryPort = saved.network.discoveryPort;
      return;
    case 'disk':
      a.diskWarnGb = saved.alerts.diskWarnGb;
      a.diskCritGb = saved.alerts.diskCritGb;
      return;
    case 'minRam':
      a.minRamGb = saved.alerts.minRamGb;
      return;
    case 'minHz':
      a.minRefreshRateHz = saved.alerts.minRefreshRateHz;
      return;
    case 'maxGpuTemp':
      a.maxGpuTempC = saved.alerts.maxGpuTempC;
      return;
    case 'maxSsdWear':
      a.maxSsdWearPct = saved.alerts.maxSsdWearPct;
      return;
    case 'zone': {
      const low = (impact.zone ?? '').toLowerCase();
      const map = a.zoneThresholds ?? {};
      for (const k of Object.keys(map)) if (k.toLowerCase() === low) delete map[k];
      for (const [k, v] of Object.entries(saved.alerts.zoneThresholds ?? {})) {
        if (k.toLowerCase() === low) map[k] = structuredClone(v);
      }
      if (Object.keys(map).length) a.zoneThresholds = map;
      else if (saved.alerts.zoneThresholds) a.zoneThresholds = {};
      else delete a.zoneThresholds;
      return;
    }
    case 'healthEnabled':
      draft.health.enabled = saved.health.enabled;
      return;
    case 'collectTemps':
      draft.health.collectTemps = saved.health.collectTemps;
      return;
    case 'collectSmart':
      draft.health.collectSmart = saved.health.collectSmart;
      return;
    case 'pollInterval':
      draft.health.pollIntervalSec = saved.health.pollIntervalSec;
      return;
    case 'autostart':
      draft.ui.autostart = saved.ui.autostart;
      return;
    case 'closeToTray':
      draft.ui.closeToTray = saved.ui.closeToTray;
      return;
  }
}
