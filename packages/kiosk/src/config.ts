import type {
  PublicTournament,
  TvAnnouncementOverlay,
  TvPricesLayout,
  TvPricesView,
  TvSceneType as ProtocolTvSceneType,
  TvSeasonalTheme as ProtocolTvSeasonalTheme,
} from '../../protocol/src/types';

export type KioskMode = 'lan' | 'site';

export const KIOSK_VERSION = '0.1.0' as const;
/**
 * Id of this kiosk build: scripts/build.mjs replaces the placeholder with a hash of the bundle. The LAN TV server
 * compares it with the tv.js it serves and tells an outdated screen to reload (after an app update).
 */
export const KIOSK_BUILD: string = '__VADE_KIOSK_BUILD__';
export const DEFAULT_SCREEN_ID = 'default' as const;
export const SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;

/** Sanitizes a screen ID from `?screen=` query param (`[a-zA-Z0-9-]{1,32}`), defaulting to `'default'`. */
export function sanitizeScreenId(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_SCREEN_ID;
  const trimmed = raw.trim();
  return SCREEN_ID_RE.test(trimmed) ? trimmed : DEFAULT_SCREEN_ID;
}

/** Extracts and sanitizes the active kiosk screen ID from `location.search`. */
export function resolveScreenId(search: string): string {
  if (!search) return DEFAULT_SCREEN_ID;
  try {
    const params = new URLSearchParams(search);
    return sanitizeScreenId(params.get('screen'));
  } catch {
    return DEFAULT_SCREEN_ID;
  }
}

/**
 * The screen id given explicitly as a valid `?screen=<id>`, or `null` (missing / invalid).
 * Site mode sends /api/tv-heartbeat only for an explicit id: the site accepts heartbeats only
 * for screens listed in the published TV config, and a public /tv without ?screen= is not a screen.
 */
export function explicitScreenId(search: string): string | null {
  if (!search) return null;
  try {
    const raw = new URLSearchParams(search).get('screen');
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return SCREEN_ID_RE.test(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

export interface VadeKioskConfig {
  mode?: KioskMode;
  siteUrl?: string;
  statusUrl?: string;
  configUrl?: string;
  layoutUrl?: string;
  contentUrl?: string;
  contentDefaultUrl?: string;
  tournamentUrl?: string;
  eventsUrl?: string;
  helloUrl?: string;
  heartbeatUrl?: string;
  qrUrl?: string;
  pollIntervalMs?: number;
  configPollIntervalMs?: number;
  heartbeatIntervalMs?: number;
}

export interface ResolvedKioskConfig {
  mode: KioskMode;
  siteUrl: string;
  statusUrl: string;
  configUrl: string;
  layoutUrl: string;
  contentUrl: string;
  contentDefaultUrl: string;
  tournamentUrl: string;
  eventsUrl: string;
  helloUrl: string;
  heartbeatUrl: string;
  qrUrl: string;
  pollIntervalMs: number;
  configPollIntervalMs: number;
  heartbeatIntervalMs: number;
}

/** Extracts optional `?scene=<id>` preview override from `location.search`. */
export function resolvePreviewSceneId(search: string): string | null {
  if (!search) return null;
  try {
    const raw = new URLSearchParams(search).get('scene');
    if (!raw) return null;
    const trimmed = raw.trim();
    return /^[a-zA-Z0-9_-]{1,32}$/.test(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

/** Extracts optional `?at=<ISO timestamp>` preview override from `location.search`. */
export function resolvePreviewAt(search: string): Date | null {
  if (!search) return null;
  try {
    const raw = new URLSearchParams(search).get('at');
    if (!raw) return null;
    const ms = Date.parse(raw.trim());
    return Number.isFinite(ms) ? new Date(ms) : null;
  } catch {
    return null;
  }
}

/** `?preview=1`: the launcher's live preview frame. It renders like the TV but is not counted as a connected TV. */
export function isPreviewFrame(search: string): boolean {
  try {
    return new URLSearchParams(search || '').get('preview') === '1';
  } catch {
    return false;
  }
}

export type LocalizedValue = string | Record<string, string | undefined>;

export interface LangOption {
  code: string;
  label?: string;
  name?: string;
  locale?: string;
}

export interface SiteZoneConfig {
  id?: string;
  name?: LocalizedValue;
}

export interface VadeSiteConfig {
  debug?: boolean;
  languages?: {
    default?: string;
    list?: LangOption[];
  };
  site?: {
    name?: string;
    fullName?: string;
    tagline?: LocalizedValue;
    logo?: string;
    timeZone?: string;
    url?: string;
  };
  availability?: {
    endpoint?: string;
    tvRefreshSeconds?: number;
  };
  theme?: {
    accent?: string;
    accentDeep?: string;
    accent2?: string;
  };
  zones?: SiteZoneConfig[];
  ui?: Record<string, unknown>;
}

export type TvSceneType = ProtocolTvSceneType;

export type TvSeasonalTheme = ProtocolTvSeasonalTheme;

export interface TvSceneOptionsPayload {
  streamUrl?: string;
  muted?: boolean;
  title?: string;
  body?: string;
  severity?: 'info' | 'warn' | 'urgent';
  dimOpacity?: number;
  slideTag?: string;
  showPackages?: boolean;
  showClock?: boolean;
  largeCounters?: boolean;
  tournamentId?: string;
  pricesView?: TvPricesView;
  pricesLayout?: TvPricesLayout;
  priceZones?: string[];
}

export interface TvScenePayload {
  id: string;
  name?: string;
  type: TvSceneType;
  options?: TvSceneOptionsPayload;
  /** Only on these TVs (screen ids); missing = every TV */
  screens?: string[];
}

export interface TvSlidePayload {
  id?: string;
  enabled?: boolean;
  imageDataUrl?: string;
  mode?: 'image_only' | 'with_text';
  title?: string;
  subtitle?: string;
  durationSec?: number;
  /** Shown only from startAt until endAt (ISO; zone-less = Europe/Warsaw); no dates = always. */
  startAt?: string | number | null;
  endAt?: string | number | null;
  /** Weekdays 0–6 (0 = Sunday, Europe/Warsaw); empty = every day. */
  days?: number[];
  /** Daily HH:MM window (Europe/Warsaw); from > to crosses midnight. */
  timeFrom?: string;
  timeTo?: string;
  tags?: string[];
  focusX?: number;
  focusY?: number;
  zoom?: number;
  /** cover (default) / contain: the whole picture over its blurred copy */
  fit?: 'cover' | 'contain';
  /** Only on these TVs (screen ids); missing = every TV */
  screens?: string[];
}

export interface TvQrCardPayload {
  id?: string;
  enabled?: boolean;
  label?: string;
  sublabel?: string;
  qrSource?: 'upload' | 'generate';
  qrText?: string;
  qrImageDataUrl?: string;
  bgType?: 'color' | 'image';
  bgColor?: string;
  accentColor?: string;
  bgImageDataUrl?: string;
  scope?: 'lan' | 'public' | 'both';
  screens?: string[];
}

export interface TvScreenScheduleRulePayload {
  days: number[];
  from: string;
  to: string;
  sceneId: string;
}

export interface TvScreenPayload {
  id?: string;
  name?: string;
  sceneId?: string;
  schedule?: TvScreenScheduleRulePayload[];
  seasonalTheme?: TvSeasonalTheme;
  hud?: { showClock?: boolean; showFreeCount?: boolean; showBusyCount?: boolean };
  override?: { sceneId: string; until: string | null };
}

export interface TvTickerTextPayload {
  pl?: string;
  ua?: string;
  en?: string;
}

export interface TvTickerPayload {
  enabled?: boolean;
  speed?: number;
  text?: TvTickerTextPayload;
  screens?: string[];
  items?: Array<{ id?: string; enabled?: boolean; text?: TvTickerTextPayload; screens?: string[] }>;
}

export interface TvConfigPayload {
  schemaVersion?: number;
  updatedAt?: number;
  lang?: string;
  defaultSlideDurationSec?: number;
  seasonalTheme?: TvSeasonalTheme;
  hud?: {
    showClock?: boolean;
    showFreeCount?: boolean;
    showBusyCount?: boolean;
  };
  ticker?: TvTickerPayload;
  announcement?: TvAnnouncementOverlay | null;
  activeTournament?: PublicTournament | null;
  slides?: TvSlidePayload[];
  qrCards?: TvQrCardPayload[];
  scenes?: TvScenePayload[];
  screens?: TvScreenPayload[];
}

export interface SiteContentZoneRatePayload {
  days?: LocalizedValue;
  hours?: LocalizedValue;
  price?: number;
  blocks?: Array<{ h?: number; price?: number }>;
}

export interface SiteContentZonePayload {
  name?: LocalizedValue;
  price?: number | '';
  rates?: SiteContentZoneRatePayload[];
  unit?: LocalizedValue;
  featured?: boolean;
  badge?: LocalizedValue;
  specs?: LocalizedValue[];
}

export interface SiteContentPackagePayload {
  name?: LocalizedValue;
  price?: number | '';
  unit?: LocalizedValue;
  details?: LocalizedValue;
  hours?: LocalizedValue;
  bonus?: LocalizedValue;
  badge?: LocalizedValue;
  featured?: boolean;
}

export interface SiteContentPayload {
  schemaVersion?: number;
  zones?: SiteContentZonePayload[];
  packages?: SiteContentPackagePayload[];
  liveStream?: {
    active?: boolean;
    url?: string;
    autoOffAt?: number | string | null;
    text?: LocalizedValue;
    subtitle?: LocalizedValue;
  };
}

export interface StatusPcItem {
  id?: number | string;
  name?: string;
  zone?: string;
  pos?: number | { x: number; y: number } | null;
  state?: string;
  since?: number | string | null;
  reservedFrom?: string;
}

export interface StatusPayload {
  updated?: number | string;
  reserved?: number;
  pcs: StatusPcItem[];
}

export interface MapLayoutV1 {
  version: 1;
  cols: number;
  rows: number;
  pcs: Array<{ id: number; x: number; y: number }>;
  walls: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  landmarks: Array<{ id?: string; kind: string; x: number; y: number; rot?: number }>;
  labels: Array<{ id?: string; text: string; x: number; y: number; zone?: string }>;
  zones: Array<{
    id?: string;
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
    color?: string;
    /** Any shape: the zone's cells [column, row] (missing = the whole rectangle) */
    cells?: Array<[number, number]>;
    /** Name tag position (top-left, grid units) */
    tagX?: number;
    tagY?: number;
  }>;
}

export interface ExternalClubMapApi {
  normState?: (state: unknown) => string;
  indexPcs: (pcs: StatusPcItem[]) => Map<number, unknown>;
  renderSvg: (byNum: Map<number, unknown>, opts: Record<string, unknown>) => string;
  onLayoutChange?: (cb: (layout: unknown) => void) => () => void;
  loadRemoteLayout?: (force?: boolean) => Promise<boolean>;
  setLayout?: (raw: unknown) => boolean;
  whenLayoutReady?: (maxWaitMs?: number) => Promise<unknown>;
}

export interface ExternalQrApi {
  toDataUrl?: (text: string) => string;
}

export interface KioskWindow extends Window {
  VADE_KIOSK_CONFIG?: VadeKioskConfig;
  VADE_CONFIG?: VadeSiteConfig;
  VADE_CLUB_MAP?: ExternalClubMapApi;
  VADE_QR?: ExternalQrApi;
}

function nonEmptyUrl(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function positiveMs(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Resolves runtime kiosk transport and polling configuration from `window.VADE_KIOSK_CONFIG` and `window.VADE_CONFIG`. */
export function resolveKioskConfig(win: KioskWindow = window as KioskWindow): ResolvedKioskConfig {
  const raw = win.VADE_KIOSK_CONFIG ?? {};
  const siteCfg = win.VADE_CONFIG ?? {};
  const mode: KioskMode = raw.mode === 'lan' ? 'lan' : 'site';
  const locOrigin =
    mode === 'site' && typeof location !== 'undefined' && typeof location.origin === 'string' && location.origin !== 'null'
      ? location.origin
      : '';
  const siteUrl = nonEmptyUrl(raw.siteUrl, nonEmptyUrl(siteCfg.site?.url, locOrigin));

  const statusUrl = nonEmptyUrl(raw.statusUrl, nonEmptyUrl(siteCfg.availability?.endpoint, '/api/status'));
  const configUrl = nonEmptyUrl(raw.configUrl, '/api/tv-config');
  const layoutUrl = nonEmptyUrl(raw.layoutUrl, '/api/map-layout');
  const contentUrl = nonEmptyUrl(raw.contentUrl, '/api/site-content');
  const contentDefaultUrl = nonEmptyUrl(raw.contentDefaultUrl, 'content.default.json');
  const tournamentUrl = nonEmptyUrl(raw.tournamentUrl, '/api/tournament');
  const eventsUrl = nonEmptyUrl(raw.eventsUrl, '/api/events');
  const helloUrl = nonEmptyUrl(raw.helloUrl, '/api/tv-hello');
  const heartbeatUrl = nonEmptyUrl(raw.heartbeatUrl, '/api/tv-heartbeat');
  const qrUrl = nonEmptyUrl(raw.qrUrl, '/api/qr');

  const pollIntervalMs = positiveMs(raw.pollIntervalMs, mode === 'lan' ? 15_000 : 30_000);
  const configPollIntervalMs = positiveMs(raw.configPollIntervalMs, 30_000);
  const heartbeatIntervalMs = positiveMs(raw.heartbeatIntervalMs, 60_000);

  return {
    mode,
    siteUrl,
    statusUrl,
    configUrl,
    layoutUrl,
    contentUrl,
    contentDefaultUrl,
    tournamentUrl,
    eventsUrl,
    helloUrl,
    heartbeatUrl,
    qrUrl,
    pollIntervalMs,
    configPollIntervalMs,
    heartbeatIntervalMs,
  };
}
