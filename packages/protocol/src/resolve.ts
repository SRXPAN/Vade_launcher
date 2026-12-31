import { DEFAULT_HEALTH_TELEMETRY } from './defaults';
import { formatHHMM, pcRunMinute } from './schedule';
import type {
  AgentConfigPayload,
  AgentStatus,
  AlertSettings,
  AppSettings,
  DiskInfo,
  DisplayStatus,
  HardwareHealth,
  HealthThresholds,
  MaintenanceConfig,
  PcRecord,
  PcReservation,
  PcRuntime,
  PublicPcStatus,
  SitePayload,
  Tournament,
} from './types';
import { sanitizeTimestampIso } from './warsawTime';

/** Global maintenance settings with the PC's individual overrides applied. */
export function resolveMaintenance(settings: AppSettings, pc: PcRecord): MaintenanceConfig {
  const m = structuredClone(settings.maintenance);
  const o = pc.overrides;
  if (o?.afterAction) m.after.action = o.afterAction;
  if (o?.updateAppIds && o.updateAppIds.length > 0) {
    m.update.mode = 'list';
    m.update.appIds = [...o.updateAppIds];
  }
  return m;
}

/** Returns true if a PC or its connected agent runs in display (TV kiosk) role. */
export function isDisplayPc(
  pc?: Pick<PcRecord, 'role'> | null,
  rt?: Pick<PcRuntime, 'info' | 'status'> | null,
): boolean {
  return pc?.role === 'display' || rt?.info?.role === 'display' || rt?.status?.role === 'display';
}

export function isPcScheduled(settings: AppSettings, pc: PcRecord): boolean {
  if (pc.role === 'display') return false;
  return settings.schedule.enabled && pc.overrides?.scheduleEnabled !== false;
}

/** What the admin app pushes to the agent of `pc` with `config.apply`. */
export function buildAgentConfig(settings: AppSettings, pc: PcRecord): AgentConfigPayload {
  const isDisplay = pc.role === 'display';
  const runMinute = pcRunMinute(settings.schedule, pc.id);
  const detector = structuredClone(settings.detector);
  const postSessionClean = structuredClone(settings.postSessionClean);
  if (isDisplay) {
    detector.enabled = false;
    postSessionClean.enabled = false;
  }
  const body = {
    pcId: pc.id,
    ...(isDisplay ? { role: 'display' as const, ...(pc.screenId ? { screenId: pc.screenId } : {}) } : {}),
    maintenance: resolveMaintenance(settings, pc),
    schedule: {
      // In queue mode the admin PC starts the jobs; the agent's own timer would run them a second time.
      enabled: !isDisplay && isPcScheduled(settings, pc) && runMinute != null && settings.schedule.mode !== 'queue',
      runTime: formatHHMM(runMinute ?? 0),
      wakeLeadMin: settings.schedule.wolLeadMin,
      catchUpMin: settings.schedule.catchUpMin,
    },
    detector,
    postSessionClean,
    health: structuredClone(settings.health ?? DEFAULT_HEALTH_TELEMETRY),
    ...(settings.relay ? { relay: { enabled: settings.relay.enabled, url: settings.relay.url } } : {}),
  };
  return { rev: hashString(stableStringify(body)), ...body };
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/** FNV-1a 32 bit, hex. Enough to detect config drift; not a security primitive. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function agentBusy(status: AgentStatus | null): boolean {
  return !!status && (status.state === 'cleaning' || status.state === 'updating' || status.state === 'steam-login');
}

export function deriveDisplayStatus(rt: PcRuntime | undefined): DisplayStatus {
  if (!rt) return 'offline';
  if (rt.link === 'online' && rt.status) {
    const s = rt.status;
    if (s.state === 'cleaning') return 'cleaning';
    if (s.state === 'updating' || s.state === 'steam-login') return 'updating';
    if (s.lastJob?.result === 'errors') return 'error';
    return 'online';
  }
  if (rt.link === 'auth-failed' || rt.link === 'incompatible') return 'error';
  return rt.sleeping ? 'sleeping' : 'offline';
}

/** Returns true when a manual PC reservation window `[from, to)` covers `nowMs`. */
export function isReservationWindowActive(res: PcReservation | null | undefined, nowMs = Date.now()): boolean {
  if (!res || typeof res.from !== 'string' || typeof res.to !== 'string') return false;
  const fromMs = Date.parse(res.from);
  const toMs = Date.parse(res.to);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) return false;
  return nowMs >= fromMs && nowMs < toMs;
}

export interface PcStatusResolveOptions {
  nowMs?: number;
  activeTournament?: Pick<Tournament, 'status' | 'pcIds' | 'startAt'> | null;
}

/** Resolves whether `pc` is currently reserved (by active tournament or `pc.reservation`), returning public `from` ISO only. */
export function resolvePcReservation(
  pc: Pick<PcRecord, 'id' | 'reservation'> | undefined,
  opts?: PcStatusResolveOptions,
): { active: boolean; from?: string } {
  if (!pc) return { active: false };
  const nowMs = opts?.nowMs ?? Date.now();
  const activeT = opts?.activeTournament;
  if (activeT && activeT.status === 'active' && Array.isArray(activeT.pcIds) && activeT.pcIds.includes(pc.id)) {
    const cleanFrom = sanitizeTimestampIso(activeT.startAt);
    return { active: true, ...(cleanFrom ? { from: cleanFrom } : {}) };
  }
  if (isReservationWindowActive(pc.reservation, nowMs)) {
    const cleanFrom = sanitizeTimestampIso(pc.reservation?.from);
    return { active: true, ...(cleanFrom ? { from: cleanFrom } : {}) };
  }
  return { active: false };
}

/**
 * Status for the public booking map.
 *  - maintenance: out-of-service note or an agent job / SteamCMD login / power action is running
 *  - occupied:    a player is actively at the PC (or unknown occupancy on non-reserved PCs)
 *  - reserved:    an active reservation or active tournament holds the PC (never reported as free)
 *  - offline:     the agent is not connected (PC off, asleep, or not reachable)
 *  - free:        the detector says nobody is there
 */
export function publicPcStatus(
  rt: PcRuntime | undefined,
  pc?: Pick<PcRecord, 'id' | 'serviceNote' | 'reservation'> | Pick<PcRecord, 'serviceNote'>,
  opts?: PcStatusResolveOptions,
): PublicPcStatus {
  if (pc?.serviceNote?.outOfService) return 'maintenance';
  const onlineStatus = rt && rt.link === 'online' ? rt.status : undefined;
  if (onlineStatus && (onlineStatus.job || onlineStatus.state !== 'idle')) return 'maintenance';
  if (onlineStatus && onlineStatus.occupancy === 'occupied') return 'occupied';

  if (pc && 'id' in pc && resolvePcReservation(pc, opts).active) {
    return 'reserved';
  }

  if (!rt || rt.link !== 'online' || !rt.status) return 'offline';
  return rt.status.occupancy === 'free' ? 'free' : 'occupied';
}

/** Payload for the club website. Deliberately contains only id, zone, public status, and optional reservation start timestamp. */
export function buildSitePayload(
  pcs: PcRecord[],
  runtimes: (id: number) => PcRuntime | undefined,
  now = new Date(),
  opts?: PcStatusResolveOptions,
): SitePayload {
  const resolveOpts: PcStatusResolveOptions = {
    nowMs: opts?.nowMs ?? now.getTime(),
    activeTournament: opts?.activeTournament ?? null,
  };
  return {
    updatedAt: now.toISOString(),
    pcs: [...pcs]
      .filter((pc) => !isDisplayPc(pc, runtimes(pc.id)))
      .sort((a, b) => a.id - b.id)
      .map((pc) => {
        const status = publicPcStatus(runtimes(pc.id), pc, resolveOpts);
        if (status === 'reserved') {
          const resInfo = resolvePcReservation(pc, resolveOpts);
          return {
            id: pc.id,
            zone: pc.zone,
            status,
            ...(resInfo.from ? { reservedFrom: resInfo.from } : {}),
          };
        }
        return { id: pc.id, zone: pc.zone, status };
      }),
  };
}

/** Identity of a payload without the timestamp: equal signatures = nothing changed for the site. */
export function sitePayloadSignature(p: SitePayload): string {
  return p.pcs.map((x) => `${x.id}:${x.zone}:${x.status}${x.reservedFrom ? `:${x.reservedFrom}` : ''}`).join('|');
}

/** "cs2.exe, dota2.exe\nTslGame.exe" -> ["cs2.exe", "dota2.exe", "TslGame.exe"] (deduplicated, case-insensitive). */
export function parseNameList(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\r\n,;]+/)) {
    const v = raw.trim();
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Disks                                                               */
/* ------------------------------------------------------------------ */

export type DiskLevel = 'ok' | 'warn' | 'crit';
const GB = 1024 ** 3;

/** Free space below diskCritGb = crit (red), below diskWarnGb = warn (yellow). */
export function diskLevel(freeBytes: number, alerts: Pick<AlertSettings, 'diskWarnGb' | 'diskCritGb'>): DiskLevel {
  const gb = freeBytes / GB;
  if (gb < alerts.diskCritGb) return 'crit';
  if (gb < alerts.diskWarnGb) return 'warn';
  return 'ok';
}

export function worstDiskLevel(disks: DiskInfo[] | undefined, alerts: Pick<AlertSettings, 'diskWarnGb' | 'diskCritGb'>): DiskLevel {
  let worst: DiskLevel = 'ok';
  for (const d of disks ?? []) {
    const l = diskLevel(d.freeBytes, alerts);
    if (l === 'crit') return 'crit';
    if (l === 'warn') worst = 'warn';
  }
  return worst;
}

/** 45.2 GB -> "45 GB", 7.4 GB -> "7.4 GB" */
export function formatGb(bytes: number): string {
  const gb = bytes / GB;
  return `${gb < 10 ? gb.toFixed(1) : Math.floor(gb)} GB`;
}

/* ------------------------------------------------------------------ */
/* Versions and queue order                                            */
/* ------------------------------------------------------------------ */

/** "0.10.1" vs "0.9" -> 1; non-numeric parts are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => parseInt(x, 10));
  const pb = b.split(/[.+-]/).map((x) => parseInt(x, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isFinite(pa[i]) ? pa[i] : 0;
    const y = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Queue order: zones in zoneOrder first (in that order), then the remaining zones; by PC number inside a zone. */
export function orderQueue<T extends Pick<PcRecord, 'id' | 'zone'>>(pcs: T[], zoneOrder: string[]): T[] {
  const rank = (zone: string) => {
    const i = zoneOrder.findIndex((z) => z.toLowerCase() === zone.toLowerCase());
    return i < 0 ? zoneOrder.length : i;
  };
  return [...pcs].sort((a, b) => rank(a.zone) - rank(b.zone) || a.id - b.id);
}

export const DISPLAY_STATUS_TITLES: Record<DisplayStatus, string> = {
  online: 'Online',
  offline: 'Offline',
  sleeping: 'Sleeping',
  cleaning: 'Cleaning',
  updating: 'Updating',
  error: 'Error',
};

/* ------------------------------------------------------------------ */
/* Hardware health evaluation                                          */
/* ------------------------------------------------------------------ */

export interface HealthIssue {
  kind: 'ram' | 'refreshRate' | 'gpuTemp' | 'ssdWear' | 'ssdHealth';
  level: 'warn' | 'crit';
  message: string;
}

export function resolveHealthThresholds(alerts: AlertSettings, zone?: string): HealthThresholds {
  const base: HealthThresholds = {
    minRamGb: alerts.minRamGb ?? 32,
    minRefreshRateHz: alerts.minRefreshRateHz ?? 240,
    maxGpuTempC: alerts.maxGpuTempC ?? 85,
    maxSsdWearPct: alerts.maxSsdWearPct ?? 80,
  };
  if (!zone || !alerts.zoneThresholds) return base;
  const key = Object.keys(alerts.zoneThresholds).find((k) => k.toLowerCase() === zone.toLowerCase());
  const ov = key ? alerts.zoneThresholds[key] : undefined;
  if (!ov) return base;
  return {
    minRamGb: ov.minRamGb ?? base.minRamGb,
    minRefreshRateHz: ov.minRefreshRateHz ?? base.minRefreshRateHz,
    maxGpuTempC: ov.maxGpuTempC ?? base.maxGpuTempC,
    maxSsdWearPct: ov.maxSsdWearPct ?? base.maxSsdWearPct,
  };
}

export function evaluateHealth(health: HardwareHealth | null | undefined, alerts: AlertSettings, zone?: string): HealthIssue[] {
  if (!health) return [];
  const t = resolveHealthThresholds(alerts, zone);
  const issues: HealthIssue[] = [];

  if (t.minRamGb > 0 && health.ramTotalGb > 0 && health.ramTotalGb < t.minRamGb) {
    issues.push({ kind: 'ram', level: 'crit', message: `RAM ${health.ramTotalGb} ГБ (норма ≥ ${t.minRamGb} ГБ)` });
  }
  if (t.minRefreshRateHz > 0 && health.refreshRateHz != null && health.refreshRateHz < t.minRefreshRateHz) {
    issues.push({ kind: 'refreshRate', level: 'warn', message: `Монітор ${health.refreshRateHz} Гц (норма ≥ ${t.minRefreshRateHz} Гц)` });
  }
  if (t.maxGpuTempC > 0 && health.gpuTempC != null && health.gpuTempC >= t.maxGpuTempC) {
    const level = health.gpuTempC >= t.maxGpuTempC + 8 ? 'crit' : 'warn';
    issues.push({ kind: 'gpuTemp', level, message: `GPU ${health.gpuTempC}°C (поріг ${t.maxGpuTempC}°C)` });
  }
  for (const d of health.ssd ?? []) {
    const hs = d.healthStatus?.trim() ?? '';
    if (hs && !/^(healthy|ok)$/i.test(hs)) {
      issues.push({ kind: 'ssdHealth', level: 'crit', message: `SSD ${d.model || 'Disk'}: ${hs}` });
    }
    if (t.maxSsdWearPct > 0 && d.wearPct != null && d.wearPct >= t.maxSsdWearPct) {
      const level = d.wearPct >= Math.min(95, t.maxSsdWearPct + 10) ? 'crit' : 'warn';
      issues.push({ kind: 'ssdWear', level, message: `SSD ${d.model || 'Disk'} знос ${d.wearPct}%` });
    }
  }
  return issues;
}

export function worstHealthLevel(health: HardwareHealth | null | undefined, alerts: AlertSettings, zone?: string): DiskLevel {
  const issues = evaluateHealth(health, alerts, zone);
  let level: DiskLevel = 'ok';
  for (const i of issues) {
    if (i.level === 'crit') return 'crit';
    if (i.level === 'warn') level = 'warn';
  }
  return level;
}

/* ------------------------------------------------------------------ */
/* Clock drift detection (NTP)                                         */
/* ------------------------------------------------------------------ */

export const CLOCK_DRIFT_THRESHOLD_SEC = 120;

export function clockDriftSec(agentTimeMs: number | null | undefined, nowMs = Date.now()): number | null {
  if (typeof agentTimeMs !== 'number' || !Number.isFinite(agentTimeMs)) return null;
  return Math.round((agentTimeMs - nowMs) / 1000);
}

export function isClockDrifted(
  agentTimeMs: number | null | undefined,
  nowMs = Date.now(),
  thresholdSec = CLOCK_DRIFT_THRESHOLD_SEC,
): boolean {
  const d = clockDriftSec(agentTimeMs, nowMs);
  return d != null && Math.abs(d) > thresholdSec;
}

export function formatClockDrift(driftSec: number, units: readonly string[] = ['с', 'хв', 'год']): string {
  const sign = driftSec >= 0 ? '+' : '−';
  const abs = Math.abs(driftSec);
  if (abs < 60) return `${sign}${abs} ${units[0]}`;
  const min = Math.round(abs / 60);
  if (min < 60) return `${sign}${min} ${units[1]}`;
  const hrs = Math.round(min / 60);
  return `${sign}${hrs} ${units[2]}`;
}
