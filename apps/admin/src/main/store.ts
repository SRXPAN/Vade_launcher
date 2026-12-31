import fs from 'node:fs';
import path from 'node:path';
import {
  BROWSER_IDS,
  DEFAULT_CLEAN_LAUNCHERS,
  DEFAULT_RELAY_URL,
  defaultMapLayout,
  defaultSettings,
  isValidIPv4,
  LAUNCHER_IDS,
  normalizeMac,
  parseCidr,
  parseHHMM,
  sanitizeMapLayout,
  sanitizeRelayUrl,
  sanitizeTimestampIso,
  sanitizeTvScreenId,
  SEED_PCS,
  validatePc,
  type AppSettings,
  type ExtraUpdaterApp,
  type HealthThresholds,
  type JobHistoryEntry,
  type JobState,
  type MapLayout,
  type PcRecord,
  type PcReservation,
  type PcServiceNote,
  type ThemeMode,
  type UiPalette,
} from '@vade/protocol';
import { hashPin, newClubKey, verifyPin } from '@vade/protocol/auth';
import type { PcServiceNoteInput } from '../shared/api';
import { HistoryStore } from './history';
import { L, localizeMessage } from '../shared/l10n';

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as T;
  } catch {
    return null;
  }
}

/** Atomic write with a .bak of the previous version. */
function writeJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

/** Fills fields missing in an older settings.json with defaults (forward compatible). */
function mergeDefaults<T>(defaults: T, loaded: unknown): T {
  if (loaded === undefined || loaded === null) return defaults;
  if (Array.isArray(defaults)) return (Array.isArray(loaded) ? loaded : defaults) as T;
  if (typeof defaults !== 'object' || defaults === null) return (typeof loaded === typeof defaults ? loaded : defaults) as T;
  const out: Record<string, unknown> = { ...(defaults as Record<string, unknown>) };
  for (const k of Object.keys(out)) out[k] = mergeDefaults(out[k], (loaded as Record<string, unknown>)[k]);
  return out as T;
}

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

const cleanIds = (ids: unknown): number[] =>
  Array.isArray(ids) ? [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];

export function sanitizeServiceNote(raw: unknown): PcServiceNote | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Partial<PcServiceNote>;
  const outOfService = obj.outOfService === true;
  const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 1000) : '';
  const author = typeof obj.author === 'string' ? obj.author.trim().slice(0, 60) : '';
  if (!outOfService && !text) return undefined;
  const updatedAt = typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now();
  return {
    outOfService,
    text,
    updatedAt,
    ...(author ? { author } : {}),
  };
}

export function sanitizePcReservation(raw: unknown): PcReservation | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Partial<PcReservation>;
  const from = sanitizeTimestampIso(obj.from);
  const to = sanitizeTimestampIso(obj.to);
  if (!from || !to) return undefined;
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) return undefined;
  const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 200) : '';
  return {
    from,
    to,
    ...(note ? { note } : {}),
  };
}

function sanitizeZoneThresholds(rawMap: unknown): Record<string, Partial<HealthThresholds>> | undefined {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return undefined;
  const cleanZones: Record<string, Partial<HealthThresholds>> = {};
  for (const [z, raw] of Object.entries(rawMap as Record<string, unknown>)) {
    const zoneName = z.trim();
    if (!zoneName || !raw || typeof raw !== 'object') continue;
    const obj = raw as Partial<HealthThresholds>;
    const entry: Partial<HealthThresholds> = {};
    if (typeof obj.minRamGb === 'number' && Number.isFinite(obj.minRamGb)) entry.minRamGb = clamp(obj.minRamGb, 0, 1024, 32);
    if (typeof obj.minRefreshRateHz === 'number' && Number.isFinite(obj.minRefreshRateHz)) {
      entry.minRefreshRateHz = clamp(obj.minRefreshRateHz, 0, 1000, 240);
    }
    if (typeof obj.maxGpuTempC === 'number' && Number.isFinite(obj.maxGpuTempC)) entry.maxGpuTempC = clamp(obj.maxGpuTempC, 0, 120, 85);
    if (typeof obj.maxSsdWearPct === 'number' && Number.isFinite(obj.maxSsdWearPct)) entry.maxSsdWearPct = clamp(obj.maxSsdWearPct, 0, 100, 80);
    if (Object.keys(entry).length) cleanZones[zoneName] = entry;
  }
  return Object.keys(cleanZones).length ? cleanZones : undefined;
}

const HEX6_RE = /^#[0-9a-fA-F]{6}$/;
const PRESET_RE = /^[a-z0-9_-]{1,32}$/i;
const PALETTE_COLOR_KEYS = [
  'sidebarBg',
  'appBg',
  'surfaceBg',
  'elevatedBg',
  'borderColor',
  'accent',
  'textPrimary',
  'textSecondary',
] as const;

export function sanitizeUiPalette(raw: unknown): UiPalette | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: UiPalette = {};
  if (typeof r.preset === 'string') {
    const cleanPreset = r.preset.trim();
    if (PRESET_RE.test(cleanPreset)) out.preset = cleanPreset;
  }
  for (const k of PALETTE_COLOR_KEYS) {
    const v = r[k];
    if (typeof v === 'string') {
      const clean = v.trim();
      if (HEX6_RE.test(clean)) out[k] = clean.toLowerCase();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export const NAV_TAB_IDS = ['pcs', 'games', 'schedule', 'history', 'tv', 'site', 'site-content', 'media', 'tournaments', 'rules', 'settings'] as const;
const NAV_TAB_SET = new Set<string>(NAV_TAB_IDS);

export function sanitizeNavLabels(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!NAV_TAB_SET.has(k) || typeof v !== 'string') continue;
    const clean = v.trim().slice(0, 36);
    if (clean) out[k] = clean;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeSectionGuides(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 64) break;
    if (!/^[a-z0-9._-]{1,48}$/i.test(k) || typeof v !== 'string') continue;
    const clean = v.trim().slice(0, 4000);
    if (clean) {
      out[k] = clean;
      count++;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Settings are normalised before saving so a bad value can never reach the agents. */
export function sanitizeSettings(input: AppSettings, current: AppSettings): AppSettings {
  const s = mergeDefaults(current, input);
  const errors: string[] = [];
  if (parseHHMM(s.schedule.startTime) == null) errors.push(L`Некоректний час старту (HH:MM).`);
  if (!parseCidr(s.network.subnet)) errors.push(L`Некоректна підмережа (наприклад 192.168.1.0/24).`);
  if (!isValidIPv4(s.network.broadcast)) errors.push(L`Некоректна broadcast-адреса.`);
  if (!/^[A-Za-z]:\\.+/.test(s.maintenance.steamPath)) errors.push(L`Шлях до Steam має бути повним, наприклад C:\\Program Files (x86)\\Steam.`);
  if (!/^[A-Za-z]:\\.+/.test(s.maintenance.steamcmdDir)) errors.push(L`Шлях до SteamCMD має бути повним, наприклад C:\\steamcmd.`);
  if (s.security.clubKey.trim().length < 16) errors.push(L`Ключ клубу закороткий (мінімум 16 символів).`);
  if (String(s.relay.url ?? '').trim() && !sanitizeRelayUrl(s.relay.url)) errors.push(L`Адреса хмарного мосту має починатися з https:// (до 300 символів).`);
  s.site.url = s.site.url.trim();
  if (s.site.enabled && !s.site.url) errors.push(L`Вкажіть Webhook URL або вимкніть синхронізацію з сайтом.`);
  if (s.site.url) {
    let ok = false;
    try {
      ok = ['https:', 'http:'].includes(new URL(s.site.url).protocol);
    } catch {
      ok = false;
    }
    if (!ok) errors.push(L`Webhook URL має бути повною адресою: https://…`);
  }
  if (errors.length) throw new Error(errors.join('\n'));

  const cleanNames = (list: unknown): string[] => {
    const out: string[] = [];
    for (const v of Array.isArray(list) ? list : []) {
      const t = String(v).trim();
      if (t && t.length <= 200 && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
    }
    return out.slice(0, 300);
  };
  s.detector.idleMinutes = clamp(s.detector.idleMinutes, 1, 240, 10);
  s.detector.gameProcesses = cleanNames(s.detector.gameProcesses);
  s.detector.senetProcesses = cleanNames(s.detector.senetProcesses);
  s.detector.senetLockTitles = cleanNames(s.detector.senetLockTitles);
  s.schedule.mode = s.schedule.mode === 'queue' ? 'queue' : 'staggered';
  s.schedule.maxConcurrentUpdates = clamp(s.schedule.maxConcurrentUpdates, 1, 10, 3);
  s.schedule.zoneOrder = cleanNames(s.schedule.zoneOrder);
  s.schedule.autoSyncTime = s.schedule.autoSyncTime !== false;
  const p = s.postSessionClean;
  p.delaySec = clamp(p.delaySec, 0, 600, 45);
  p.closeApps = cleanNames(p.closeApps);
  p.browsers = BROWSER_IDS.filter((b) => p.browsers.includes(b));
  const rawLaunchers = (p.cleanLaunchers ?? {}) as Record<string, unknown>;
  p.cleanLaunchers = {
    riot: typeof rawLaunchers.riot === 'boolean' ? rawLaunchers.riot : DEFAULT_CLEAN_LAUNCHERS.riot,
    epic: typeof rawLaunchers.epic === 'boolean' ? rawLaunchers.epic : DEFAULT_CLEAN_LAUNCHERS.epic,
    battlenet: typeof rawLaunchers.battlenet === 'boolean' ? rawLaunchers.battlenet : DEFAULT_CLEAN_LAUNCHERS.battlenet,
    ea: typeof rawLaunchers.ea === 'boolean' ? rawLaunchers.ea : DEFAULT_CLEAN_LAUNCHERS.ea,
    discord: typeof rawLaunchers.discord === 'boolean' ? rawLaunchers.discord : DEFAULT_CLEAN_LAUNCHERS.discord,
    telegram: typeof rawLaunchers.telegram === 'boolean' ? rawLaunchers.telegram : DEFAULT_CLEAN_LAUNCHERS.telegram,
  };
  for (const id of LAUNCHER_IDS) {
    if (typeof p.cleanLaunchers[id] !== 'boolean') p.cleanLaunchers[id] = DEFAULT_CLEAN_LAUNCHERS[id];
  }
  s.alerts.diskWarnGb = clamp(s.alerts.diskWarnGb, 1, 100_000, 30);
  s.alerts.diskCritGb = Math.min(clamp(s.alerts.diskCritGb, 1, 100_000, 15), s.alerts.diskWarnGb);
  s.alerts.minRamGb = clamp(s.alerts.minRamGb, 0, 1024, 32);
  s.alerts.minRefreshRateHz = clamp(s.alerts.minRefreshRateHz, 0, 1000, 240);
  s.alerts.maxGpuTempC = clamp(s.alerts.maxGpuTempC, 0, 120, 85);
  s.alerts.maxSsdWearPct = clamp(s.alerts.maxSsdWearPct, 0, 100, 80);
  s.alerts.zoneThresholds = sanitizeZoneThresholds(input.alerts?.zoneThresholds);
  s.site.token = s.site.token.trim();
  s.site.heartbeatSec = clamp(s.site.heartbeatSec, 15, 86_400, 600);
  s.site.debounceSec = clamp(s.site.debounceSec, 0, 60, 2);
  s.site.dailyLimit = clamp(s.site.dailyLimit, 0, 1_000_000, 900);

  s.schedule.stepMin = clamp(s.schedule.stepMin, 0, 60, 1);
  s.schedule.wolLeadMin = clamp(s.schedule.wolLeadMin, 1, 15, 2);
  s.schedule.catchUpMin = clamp(s.schedule.catchUpMin, 0, 240, 30);
  s.network.agentPort = clamp(s.network.agentPort, 1, 65535, 7420);
  s.network.wolPort = clamp(s.network.wolPort, 1, 65535, 9);
  s.network.discoveryEnabled = s.network.discoveryEnabled !== false;
  s.network.discoveryPort = clamp(s.network.discoveryPort, 1, 65535, 7422);
  s.relay = { enabled: s.relay.enabled !== false, url: sanitizeRelayUrl(s.relay.url) ?? DEFAULT_RELAY_URL };
  s.maintenance.after.delaySec = clamp(s.maintenance.after.delaySec, 30, 60, 30);
  s.maintenance.update.appIds = cleanIds(s.maintenance.update.appIds);
  s.maintenance.update.ignoreAppIds = cleanIds(s.maintenance.update.ignoreAppIds);
  s.maintenance.update.treatNoSubscriptionAsError = s.maintenance.update.treatNoSubscriptionAsError === true;
  s.maintenance.workshop.appIds = cleanIds(s.maintenance.workshop.appIds);
  s.maintenance.update.steamUser = s.maintenance.update.steamUser.trim();
  s.maintenance.steamPath = s.maintenance.steamPath.trim().replace(/\\+$/, '');
  s.maintenance.steamcmdDir = s.maintenance.steamcmdDir.trim().replace(/\\+$/, '');
  const eu = s.maintenance.extraUpdaters;
  eu.enabled = eu.enabled === true;
  eu.minWaitMin = clamp(eu.minWaitMin, 0, 60, 3);
  eu.maxWaitMin = Math.max(eu.minWaitMin, clamp(eu.maxWaitMin, 1, 180, 20));
  eu.idleKbps = clamp(eu.idleKbps, 10, 100_000, 200);
  const rawApps = Array.isArray(input.maintenance?.extraUpdaters?.apps) ? input.maintenance.extraUpdaters.apps : eu.apps;
  const cleanApps: ExtraUpdaterApp[] = [];
  for (const a of Array.isArray(rawApps) ? rawApps : []) {
    if (!a || typeof a !== 'object') continue;
    const name = String(a.name ?? '').trim().slice(0, 80);
    const exePath = String(a.exePath ?? '').trim().slice(0, 400);
    if (!name && !exePath) continue;
    const id = String(a.id ?? '').trim().slice(0, 40) || `app-${cleanApps.length + 1}`;
    const args = typeof a.args === 'string' ? a.args.trim().slice(0, 400) : '';
    cleanApps.push({ id, name: name || 'Client', exePath, ...(args ? { args } : {}), enabled: a.enabled !== false });
  }
  eu.apps = cleanApps.slice(0, 30);
  s.security.clubKey = s.security.clubKey.trim();
  // Preserve existing pinHash unless changed explicitly through setPin()
  s.security.pinHash = current.security.pinHash ?? '';
  s.security.ownerSessionMin = clamp(s.security.ownerSessionMin, 1, 240, 20);
  s.health.enabled = s.health.enabled !== false;
  s.health.pollIntervalSec = clamp(s.health.pollIntervalSec, 30, 600, 60);
  s.health.collectTemps = s.health.collectTemps !== false;
  s.health.collectSmart = s.health.collectSmart !== false;
  s.backup.autoEnabled = s.backup.autoEnabled === true;
  s.backup.dir = String(s.backup.dir ?? '').trim().slice(0, 500);
  s.backup.keepCount = clamp(s.backup.keepCount, 1, 30, 7);
  if (s.backup.lastAutoBackupAt != null) {
    const cleanAt = String(s.backup.lastAutoBackupAt).trim();
    if (cleanAt) s.backup.lastAutoBackupAt = cleanAt;
    else delete s.backup.lastAutoBackupAt;
  }
  s.clubAppIds = cleanIds(s.clubAppIds);
  s.ui.theme = s.ui.theme === 'light' || s.ui.theme === 'dark' || s.ui.theme === 'system' ? s.ui.theme : 'system';
  const cleanPalette = sanitizeUiPalette(input.ui?.palette);
  if (cleanPalette) s.ui.palette = cleanPalette;
  else delete s.ui.palette;
  const cleanNavLabels = sanitizeNavLabels(input.ui?.navLabels);
  if (cleanNavLabels) s.ui.navLabels = cleanNavLabels;
  else delete s.ui.navLabels;
  const cleanSectionGuides = sanitizeSectionGuides(input.ui?.sectionGuides);
  if (cleanSectionGuides) s.ui.sectionGuides = cleanSectionGuides;
  else delete s.ui.sectionGuides;
  s.ui.language = s.ui.language === 'uk' || s.ui.language === 'pl' || s.ui.language === 'en' ? s.ui.language : 'uk';
  s.ui.historyRetentionDays = clamp(s.ui.historyRetentionDays, 1, 365, 14);
  return s;
}

/** Reads map_layout.json; a damaged file falls back to its .bak, then to the seed (without overwriting it). */
function loadMapLayout(file: string): { layout: MapLayout; fresh: boolean } {
  for (const f of [file, `${file}.bak`]) {
    const raw = readJson<unknown>(f);
    if (raw == null) continue;
    try {
      return { layout: sanitizeMapLayout(raw), fresh: false };
    } catch {
      // not a layout object: try the backup
    }
  }
  return { layout: defaultMapLayout(), fresh: !fs.existsSync(file) };
}

/** settings.json + pcs.json + map_layout.json + history.json in %APPDATA%\Vade Launcher\data */
export class AdminStore {
  settings: AppSettings;
  pcs: PcRecord[];
  mapLayout: MapLayout;
  readonly history: HistoryStore;
  readonly settingsFile: string;
  readonly pcsFile: string;
  readonly mapFile: string;
  readonly historyFile: string;

  constructor(readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    this.settingsFile = path.join(dir, 'settings.json');
    this.pcsFile = path.join(dir, 'pcs.json');
    this.mapFile = path.join(dir, 'map_layout.json');
    this.historyFile = path.join(dir, 'history.json');

    this.mapLayout = defaultMapLayout();
    this.settings = defaultSettings(newClubKey());
    this.pcs = [];
    this.loadFromDisk(true);

    this.history = new HistoryStore(this.historyFile, this.settings.ui.historyRetentionDays);
  }

  private loadFromDisk(seedMissing: boolean): void {
    const map = loadMapLayout(this.mapFile);
    this.mapLayout = map.layout;
    if (seedMissing && map.fresh) writeJson(this.mapFile, this.mapLayout);

    const loaded = readJson<AppSettings>(this.settingsFile);
    const baseKey = loaded?.security?.clubKey?.trim() || this.settings?.security?.clubKey || newClubKey();
    this.settings = mergeDefaults(defaultSettings(baseKey), loaded);
    this.settings.alerts.zoneThresholds = sanitizeZoneThresholds(loaded?.alerts?.zoneThresholds);
    this.settings.clubAppIds = cleanIds(this.settings.clubAppIds);
    this.settings.relay = { enabled: this.settings.relay.enabled !== false, url: sanitizeRelayUrl(this.settings.relay.url) ?? DEFAULT_RELAY_URL };
    this.settings.security.ownerSessionMin = clamp(this.settings.security.ownerSessionMin, 1, 240, 20);
    this.settings.health.enabled = this.settings.health.enabled !== false;
    this.settings.health.pollIntervalSec = clamp(this.settings.health.pollIntervalSec, 30, 600, 60);
    this.settings.health.collectTemps = this.settings.health.collectTemps !== false;
    this.settings.health.collectSmart = this.settings.health.collectSmart !== false;
    this.settings.backup.autoEnabled = this.settings.backup.autoEnabled === true;
    this.settings.backup.dir = String(this.settings.backup.dir ?? '').trim().slice(0, 500);
    this.settings.backup.keepCount = clamp(this.settings.backup.keepCount, 1, 30, 7);
    this.settings.ui.theme = ['light', 'dark', 'system'].includes(this.settings.ui.theme) ? this.settings.ui.theme : 'system';
    const loadedPalette = sanitizeUiPalette(loaded?.ui?.palette);
    if (loadedPalette) this.settings.ui.palette = loadedPalette;
    else delete this.settings.ui.palette;
    const loadedNavLabels = sanitizeNavLabels(loaded?.ui?.navLabels);
    if (loadedNavLabels) this.settings.ui.navLabels = loadedNavLabels;
    else delete this.settings.ui.navLabels;
    const loadedSectionGuides = sanitizeSectionGuides(loaded?.ui?.sectionGuides);
    if (loadedSectionGuides) this.settings.ui.sectionGuides = loadedSectionGuides;
    else delete this.settings.ui.sectionGuides;
    this.settings.ui.language = ['uk', 'pl', 'en'].includes(this.settings.ui.language) ? this.settings.ui.language : 'uk';
    if (!this.settings.security.clubKey) this.settings.security.clubKey = newClubKey();
    if (seedMissing && !loaded) writeJson(this.settingsFile, this.settings);

    const rawPcs = readJson<unknown[]>(this.pcsFile);
    this.pcs = Array.isArray(rawPcs)
      ? rawPcs
          .filter((p): p is PcRecord => !!p && typeof p === 'object' && Number.isInteger(Number((p as PcRecord).id)) && Number((p as PcRecord).id) > 0)
          .map((p) => {
            const note = sanitizeServiceNote(p.serviceNote);
            const reservation = sanitizePcReservation(p.reservation);
            const role = p.role === 'display' ? 'display' : undefined;
            const screenId = role === 'display' ? sanitizeTvScreenId(p.screenId) : undefined;
            return {
              ...p,
              id: Number(p.id),
              ip: String(p.ip ?? '').trim(),
              mac: normalizeMac(String(p.mac ?? '')) ?? String(p.mac ?? '').trim().toLowerCase(),
              zone: String(p.zone ?? '').trim() || 'Regular',
              ...(role ? { role } : {}),
              ...(screenId ? { screenId } : {}),
              ...(note ? { serviceNote: note } : {}),
              ...(reservation ? { reservation } : {}),
            };
          })
      : structuredClone(SEED_PCS);
    if (seedMissing && !Array.isArray(rawPcs)) writeJson(this.pcsFile, this.pcs);
    this.sortPcs();
  }

  reloadFromDisk(): void {
    this.loadFromDisk(false);
    this.history.prune(this.settings.ui.historyRetentionDays);
  }

  setThemeOnly(theme: ThemeMode): AppSettings {
    const clean: ThemeMode = theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system';
    this.settings = { ...this.settings, ui: { ...this.settings.ui, theme: clean } };
    writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  setPaletteOnly(palette: UiPalette | null): AppSettings {
    const clean = palette ? sanitizeUiPalette(palette) : undefined;
    const nextUi = { ...this.settings.ui };
    if (clean) nextUi.palette = clean;
    else delete nextUi.palette;
    this.settings = { ...this.settings, ui: nextUi };
    writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  setNavLabelsOnly(labels: Record<string, string> | null): AppSettings {
    const clean = labels ? sanitizeNavLabels(labels) : undefined;
    const nextUi = { ...this.settings.ui };
    if (clean) nextUi.navLabels = clean;
    else delete nextUi.navLabels;
    this.settings = { ...this.settings, ui: nextUi };
    writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  setSectionGuidesOnly(guides: Record<string, string> | null): AppSettings {
    const clean = guides ? sanitizeSectionGuides(guides) : undefined;
    const nextUi = { ...this.settings.ui };
    if (clean) nextUi.sectionGuides = clean;
    else delete nextUi.sectionGuides;
    this.settings = { ...this.settings, ui: nextUi };
    writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  setLastAutoBackupAt(iso: string): void {
    this.settings = { ...this.settings, backup: { ...this.settings.backup, lastAutoBackupAt: iso } };
    writeJson(this.settingsFile, this.settings);
  }

  saveSettings(next: AppSettings): AppSettings {
    this.settings = sanitizeSettings(next, this.settings);
    writeJson(this.settingsFile, this.settings);
    this.history.prune(this.settings.ui.historyRetentionDays);
    return this.settings;
  }

  listHistory(): JobHistoryEntry[] {
    return this.history.entries;
  }

  recordJobHistory(pcId: number, job: JobState): boolean {
    return this.history.record(pcId, job, this.settings.ui.historyRetentionDays);
  }

  saveMapLayout(next: unknown): MapLayout {
    this.mapLayout = sanitizeMapLayout(next);
    writeJson(this.mapFile, this.mapLayout);
    return this.mapLayout;
  }

  regenerateKey(): AppSettings {
    this.settings = { ...this.settings, security: { ...this.settings.security, clubKey: newClubKey() } };
    writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  verifyPin(pin: string): boolean {
    return verifyPin(pin, this.settings.security.pinHash);
  }

  setPin(currentPin: string | undefined, newPin: string | null): { ok: boolean; settings?: AppSettings; error?: string } {
    const hasExisting = !!(this.settings.security.pinHash ?? '').trim();
    if (hasExisting && !verifyPin(currentPin ?? '', this.settings.security.pinHash)) {
      return { ok: false, error: L`Невірний поточний PIN-код` };
    }
    if (newPin === null || newPin.trim() === '') {
      this.settings = { ...this.settings, security: { ...this.settings.security, pinHash: '' } };
      writeJson(this.settingsFile, this.settings);
      return { ok: true, settings: this.settings };
    }
    try {
      const nextHash = hashPin(newPin);
      this.settings = { ...this.settings, security: { ...this.settings.security, pinHash: nextHash } };
      writeJson(this.settingsFile, this.settings);
      return { ok: true, settings: this.settings };
    } catch (e) {
      return { ok: false, error: localizeMessage(e instanceof Error ? e.message : String(e)) };
    }
  }

  savePc(input: PcRecord, originalId: number | null): { ok: true } | { ok: false; errors: string[] } {
    const existing = originalId == null ? undefined : this.pcs.find((p) => p.id === originalId);
    const note = input.serviceNote !== undefined ? sanitizeServiceNote(input.serviceNote) : existing?.serviceNote;
    const reservation =
      input.reservation !== undefined
        ? sanitizePcReservation(input.reservation)
        : existing?.reservation
          ? sanitizePcReservation(existing.reservation)
          : undefined;
    const role = input.role === 'display' ? 'display' : undefined;
    const screenId = role === 'display' ? sanitizeTvScreenId(input.screenId) : undefined;
    const pc: PcRecord = {
      id: Number(input.id),
      ip: String(input.ip ?? '').trim(),
      mac: String(input.mac ?? '').trim(),
      zone: String(input.zone ?? '').trim() || (role === 'display' ? 'Display' : 'Regular'),
      ...(role ? { role } : {}),
      ...(screenId ? { screenId } : {}),
      ...(note ? { serviceNote: note } : {}),
      ...(reservation ? { reservation } : {}),
    };
    if (input.name?.trim()) pc.name = input.name.trim();
    if (role !== 'display') {
      const o = input.overrides ?? {};
      const overrides: PcRecord['overrides'] = {};
      if (o.scheduleEnabled === false) overrides.scheduleEnabled = false;
      if (o.afterAction) overrides.afterAction = o.afterAction;
      const ids = cleanIds(o.updateAppIds);
      if (ids.length) overrides.updateAppIds = ids;
      if (Object.keys(overrides).length) pc.overrides = overrides;
    }

    const errors = validatePc(pc, this.pcs, originalId);
    if (errors.length) return { ok: false, errors: errors.map(localizeMessage) };
    pc.mac = normalizeMac(pc.mac)!;
    const idx = originalId == null ? -1 : this.pcs.findIndex((p) => p.id === originalId);
    if (idx >= 0) this.pcs[idx] = pc;
    else this.pcs.push(pc);
    this.sortPcs();
    writeJson(this.pcsFile, this.pcs);
    return { ok: true };
  }

  setServiceNote(id: number, note: PcServiceNoteInput | null): PcRecord | null {
    const pc = this.pcs.find((p) => p.id === id);
    if (!pc) return null;
    if (note == null) {
      delete pc.serviceNote;
    } else {
      const next = sanitizeServiceNote({ ...note, updatedAt: Date.now() });
      if (next) pc.serviceNote = next;
      else delete pc.serviceNote;
    }
    writeJson(this.pcsFile, this.pcs);
    return pc;
  }

  setReservation(id: number, reservation: PcReservation | null): PcRecord | null {
    const pc = this.pcs.find((p) => p.id === id);
    if (!pc) return null;
    if (reservation == null) {
      delete pc.reservation;
    } else {
      const next = sanitizePcReservation(reservation);
      if (next) pc.reservation = next;
      else delete pc.reservation;
    }
    writeJson(this.pcsFile, this.pcs);
    return pc;
  }

  deletePcs(ids: number[]): void {
    this.pcs = this.pcs.filter((p) => !ids.includes(p.id));
    writeJson(this.pcsFile, this.pcs);
  }

  /** Used when an agent reports its MAC and the record has none / an obviously wrong one. */
  setMac(id: number, mac: string): void {
    const pc = this.pcs.find((p) => p.id === id);
    if (!pc) return;
    pc.mac = mac;
    writeJson(this.pcsFile, this.pcs);
  }

  /** Updates a PC's IP in pcs.json when a UDP discovery beacon reports a new DHCP address for its MAC. */
  setIp(id: number, ip: string): boolean {
    const clean = ip.trim();
    if (!isValidIPv4(clean)) return false;
    const pc = this.pcs.find((p) => p.id === id);
    if (!pc || pc.ip === clean) return false;
    if (this.pcs.some((other) => other.id !== id && other.ip === clean)) return false;
    pc.ip = clean;
    writeJson(this.pcsFile, this.pcs);
    return true;
  }

  /**
   * Applies IP moves found by MAC (see planIpMovesByMac) in one write. Applied together, so two
   * PCs may swap addresses; refused as a whole if the result would give one IP to two PCs.
   */
  setIps(moves: Array<{ id: number; to: string }>): boolean {
    const next = new Map(this.pcs.map((p) => [p.id, p.ip]));
    for (const m of moves) {
      if (!next.has(m.id) || !isValidIPv4(m.to)) return false;
      next.set(m.id, m.to.trim());
    }
    const ips = [...next.values()].filter(Boolean);
    if (new Set(ips).size !== ips.length) return false;
    let changed = false;
    for (const pc of this.pcs) {
      const ip = next.get(pc.id)!;
      if (pc.ip !== ip) {
        pc.ip = ip;
        changed = true;
      }
    }
    if (changed) writeJson(this.pcsFile, this.pcs);
    return changed;
  }

  private sortPcs(): void {
    this.pcs.sort((a, b) => a.id - b.id);
  }
}
