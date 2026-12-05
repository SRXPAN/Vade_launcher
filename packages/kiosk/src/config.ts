export type KioskMode = 'lan' | 'site';

export interface VadeKioskConfig {
  mode?: KioskMode;
  statusUrl?: string;
  configUrl?: string;
  layoutUrl?: string;
  eventsUrl?: string;
  qrUrl?: string;
  pollIntervalMs?: number;
  configPollIntervalMs?: number;
}

export interface ResolvedKioskConfig {
  mode: KioskMode;
  statusUrl: string;
  configUrl: string;
  layoutUrl: string;
  eventsUrl: string;
  qrUrl: string;
  pollIntervalMs: number;
  configPollIntervalMs: number;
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
}

export interface TvConfigPayload {
  schemaVersion?: number;
  updatedAt?: number;
  lang?: string;
  defaultSlideDurationSec?: number;
  slides?: TvSlidePayload[];
  qrCards?: TvQrCardPayload[];
}

export interface StatusPcItem {
  id?: number | string;
  name?: string;
  zone?: string;
  pos?: number | { x: number; y: number } | null;
  state?: string;
}

export interface StatusPayload {
  updated?: number | string;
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
  zones: Array<{ id?: string; name: string; x: number; y: number; w: number; h: number; color?: string }>;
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

  const statusUrl = nonEmptyUrl(raw.statusUrl, nonEmptyUrl(siteCfg.availability?.endpoint, '/api/status'));
  const configUrl = nonEmptyUrl(raw.configUrl, '/api/tv-config');
  const layoutUrl = nonEmptyUrl(raw.layoutUrl, '/api/map-layout');
  const eventsUrl = nonEmptyUrl(raw.eventsUrl, '/api/events');
  const qrUrl = nonEmptyUrl(raw.qrUrl, '/api/qr');

  const pollIntervalMs = positiveMs(raw.pollIntervalMs, mode === 'lan' ? 15_000 : 30_000);
  const configPollIntervalMs = positiveMs(raw.configPollIntervalMs, 30_000);

  return {
    mode,
    statusUrl,
    configUrl,
    layoutUrl,
    eventsUrl,
    qrUrl,
    pollIntervalMs,
    configPollIntervalMs,
  };
}
