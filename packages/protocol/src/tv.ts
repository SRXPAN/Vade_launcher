import { isSafeMediaImageUrl, isSafeMediaUrl } from './media';
import { formatHHMM, parseHHMM } from './schedule';
import { deriveSiteEndpointUrl } from './siteUrl';
import { toPublicTournament } from './tournament';
import { isForScreen, isValidTvScreenId, sanitizeScreenTargets, sanitizeTvScreenId, TV_SCREEN_ID_RE } from './tvTargets';
import { sanitizeTimestampIso, WARSAW_TIMEZONE } from './warsawTime';
import type {
  PublicTvDisplayConfig,
  PublicTvScene,
  PublicTvScreenConfig,
  TvAnnouncementOverlay,
  TvAnnouncementSeverity,
  TvAnnouncementText,
  TvDisplayConfig,
  TvHudConfig,
  TvLang,
  TvPricesView,
  TvQrBgType,
  TvQrCard,
  TvQrScope,
  TvQrSource,
  TvScene,
  TvSceneOptions,
  TvSceneType,
  TvScheduleRule,
  TvScreenConfig,
  TvScreenOverride,
  TvScreenScheduleRule,
  TvSeasonalTheme,
  TvSlide,
  TvSlideFit,
  TvSlideMode,
  TvTickerConfig,
  TvTickerItem,
  TvTickerText,
} from './types';

export * from './tvTargets';

export const TV_SCHEMA_VERSION = 3 as const;
export const SUPPORTED_TV_SCHEMA_VERSIONS = [1, 2, 3] as const;
export const DEFAULT_TV_SCENE_ID = 'map_promo' as const;
export const TV_SCENE_TYPES: readonly TvSceneType[] = [
  'map_promo',
  'map_only',
  'promo_full',
  'prices',
  'stream',
  'announcement',
  'night',
  'tournament',
] as const;
export const TV_SEASONAL_THEMES: readonly TvSeasonalTheme[] = [
  'none',
  'auto',
  'snow',
  'christmas',
  'newyear',
  'valentine',
  'womensday',
  'easter',
  'spring',
  'summer',
  'autumn',
  'halloween',
  'ukraine',
  'poland',
  'confetti',
  'balloons',
  'lanterns',
  'stars',
  'cyber',
] as const;
/**
 * Themes that draw something (everything except `none` and `auto`). A plain list, not a .filter() of the one above:
 * a module-level call would be bundled into every generated site schema (the tests keep the two lists in step).
 */
export const TV_ANIMATED_THEMES: readonly TvSeasonalTheme[] = [
  'snow',
  'christmas',
  'newyear',
  'valentine',
  'womensday',
  'easter',
  'spring',
  'summer',
  'autumn',
  'halloween',
  'ukraine',
  'poland',
  'confetti',
  'balloons',
  'lanterns',
  'stars',
  'cyber',
] as const;
export const TV_DEFAULT_ANNOUNCEMENT_TEMPLATES = [
  'Зал закривається о 00:00',
  'Турнір починається через 10 хв',
] as const;

export const TV_LIMITS = {
  /** All banners / QR cards of all TVs together; one TV shows at most maxQrCardsPerScreen cards */
  maxSlides: 24,
  maxQrCards: 12,
  maxQrCardsPerScreen: 4,
  maxScreens: 64,
  maxScenes: 24,
  maxScheduleRules: 24,
  /** Rules of the shared schedule (each TV still applies at most maxScheduleRules of them) */
  maxSharedScheduleRules: 64,
  maxTickerItems: 12,
  maxPriceZones: 24,
  minDurationSec: 5,
  maxDurationSec: 30,
  defaultDurationSec: 8,
  minFocus: 0,
  maxFocus: 100,
  /** Below 1 the picture gets smaller than its frame (the frame is filled with its blurred copy). */
  minZoom: 0.5,
  maxZoom: 2,
  minTickerSpeed: 20,
  maxTickerSpeed: 200,
  defaultTickerSpeed: 70,
  maxTickerTextLen: 400,
  minPort: 1024,
  maxPort: 65535,
  maxDataUrlBytes: 1_500_000,
} as const;

export const TV_PUBLIC_MAX_BODY_BYTES = 4 * 1024 * 1024;

export interface TvPayloadValidationError {
  code: string;
  message: string;
  status: number;
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|jpg|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_LOCAL_ASSET_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg|mp4|webm)$/i;
const SAFE_LOCAL_CARD_ASSET_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg)$/i;
const SAFE_PUBLIC_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_PUBLIC_LOCAL_ASSET_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UNSAFE_URI_SCHEME_RE = /^(?:javascript|vbscript|data|file|blob|about|filesystem):/i;
const HTTP_URL_RE = /^https?:\/\//i;
const INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const INVISIBLE_OR_SPACE_RE = /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const WIFI_LABEL_RE = /wi-?fi|wlan|has[lł]o|пароль|password/i;

/**
 * Checks whether a text contains a Wi-Fi credentials payload: `WIFI:` anywhere in it, case-insensitive,
 * ignoring whitespace and invisible/format characters. Keep in sync with the club website (functions/api/tv-config.js).
 */
export function isWifiQrText(v: unknown): boolean {
  return typeof v === 'string' && /WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ''));
}

/**
 * Heuristic for QR cards without a valid explicit scope (e.g. a Wi-Fi QR uploaded as an image):
 * true if any text mentions Wi-Fi, WLAN or a password.
 */
export function looksLikeWifiLabel(...texts: unknown[]): boolean {
  return texts.some((t) => typeof t === 'string' && WIFI_LABEL_RE.test(t.replace(INVISIBLE_FORMAT_RE, '')));
}

function parseQrScope(raw: unknown): TvQrScope | null {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return s === 'lan' || s === 'public' || s === 'both' ? s : null;
}

/** Resolves a card's scope from RAW (uncleaned) input; cards without a valid scope that look like Wi-Fi stay in the hall. */
function normalizeQrScope(rawScope: unknown, rawQrText: unknown, rawLabel: unknown, rawSublabel: unknown): TvQrScope {
  const explicit = parseQrScope(rawScope);
  if (explicit) return explicit;
  return isWifiQrText(rawQrText) || looksLikeWifiLabel(rawLabel, rawSublabel) ? 'lan' : 'both';
}

function matchesSafeImageRef(v: unknown, dataRe: RegExp, localRe: RegExp): v is string {
  if (typeof v !== 'string') return false;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > TV_LIMITS.maxDataUrlBytes) return false;
  return dataRe.test(trimmed) || localRe.test(trimmed);
}

/** Checks whether a TV banner or QR image reference is a safe base64 data URI, local /tv-assets/, or /media/ path. */
export function isSafeTvImageRef(v: unknown): v is string {
  return matchesSafeImageRef(v, SAFE_DATA_IMAGE_RE, SAFE_LOCAL_ASSET_RE) || isSafeMediaUrl(v);
}

/** Checks whether a public TV slide media reference is a safe raster base64, /tv-assets/ path, or /media/ URL. */
export function isSafePublicTvImageRef(v: unknown): v is string {
  return matchesSafeImageRef(v, SAFE_PUBLIC_DATA_IMAGE_RE, SAFE_PUBLIC_LOCAL_ASSET_RE) || isSafeMediaUrl(v);
}

function isSafeTvCardImageRef(v: unknown): v is string {
  return matchesSafeImageRef(v, SAFE_DATA_IMAGE_RE, SAFE_LOCAL_CARD_ASSET_RE) || isSafeMediaImageUrl(v);
}

function isSafePublicTvCardImageRef(v: unknown): v is string {
  return matchesSafeImageRef(v, SAFE_PUBLIC_DATA_IMAGE_RE, SAFE_PUBLIC_LOCAL_ASSET_RE) || isSafeMediaImageUrl(v);
}

/** Rejects dangerous URI schemes (including space/zero-width obfuscated ones) and non-HTTP(S) protocol URLs in QR payloads. */
export function isSafeQrText(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 500);
  if (!cleaned) return true;
  const collapsed = v.replace(INVISIBLE_OR_SPACE_RE, '');
  if (UNSAFE_URI_SCHEME_RE.test(collapsed)) return false;
  if (/:\/\//.test(collapsed) && (!HTTP_URL_RE.test(collapsed) || !HTTP_URL_RE.test(cleaned))) {
    return false;
  }
  return true;
}

const EDGE_INVISIBLE_OR_SPACE_RE = new RegExp(`^(?:${INVISIBLE_OR_SPACE_RE.source})+|(?:${INVISIBLE_OR_SPACE_RE.source})+$`, 'g');

/**
 * Drops unsafe QR text payloads and trims whitespace / invisible characters at both ends. The inside of the text is kept
 * as is (multi-line vCard, tabs, ZWJ): obfuscated URI schemes are already rejected by isSafeQrText on the collapsed text.
 */
export function sanitizeQrText(v: unknown): string {
  if (typeof v !== 'string' || !isSafeQrText(v)) return '';
  return v.replace(EDGE_INVISIBLE_OR_SPACE_RE, '').slice(0, 500);
}

function normalizeLang(v: unknown, fallback: TvLang = 'pl'): TvLang {
  if (v === 'pl' || v === 'ua' || v === 'en') return v;
  if (v === 'uk') return 'ua';
  return fallback;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function cleanUniqueId(raw: unknown, used: Set<string>, prefix: string, maxLen = 48): string {
  let id = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen) : '';
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`.slice(0, maxLen))) n++;
    id = `${prefix}-${n}`.slice(0, maxLen);
  }
  used.add(id);
  return id;
}

const SLIDE_TAG_RE = /^[a-z0-9_-]{1,24}$/;
const TWITCH_HOSTS = new Set(['twitch.tv', 'www.twitch.tv', 'm.twitch.tv', 'player.twitch.tv']);
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com']);
const TWITCH_CHANNEL_RE = /^[a-zA-Z0-9_]{1,32}$/;
const YOUTUBE_VIDEO_RE = /^[a-zA-Z0-9_-]{11}$/;

function cleanSlideTag(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = raw.replace(INVISIBLE_FORMAT_RE, '').trim().toLowerCase();
  return SLIDE_TAG_RE.test(clean) ? clean : '';
}

function sanitizeSlideTags(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= 8) break;
    const tag = cleanSlideTag(item);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Resolves a safe Twitch or YouTube stream link into an embeddable player URL.
 * Returns null for unsupported hosts, unsafe schemes, or missing channel/video IDs.
 */
export function resolveStreamEmbedUrl(
  rawUrl: unknown,
  parentHost = 'localhost',
  muted = true,
): { provider: 'twitch' | 'youtube'; embedUrl: string; label: string; canonicalUrl: string } | null {
  if (typeof rawUrl !== 'string') return null;
  const cleaned = rawUrl.replace(INVISIBLE_FORMAT_RE, '').trim();
  if (!cleaned || cleaned.length > 300) return null;

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();

  if (TWITCH_HOSTS.has(host)) {
    let channel = '';
    if (host === 'player.twitch.tv') {
      channel = (parsed.searchParams.get('channel') ?? '').trim();
    } else {
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (segs.length === 1) channel = segs[0] ?? '';
    }
    if (!TWITCH_CHANNEL_RE.test(channel)) return null;
    const safeParent = /^[a-zA-Z0-9.-]{1,128}$/.test(parentHost) ? parentHost : 'localhost';
    const embedUrl = `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=${encodeURIComponent(safeParent)}&muted=${muted ? 'true' : 'false'}&autoplay=true`;
    return {
      provider: 'twitch',
      embedUrl,
      label: `twitch.tv/${channel}`,
      canonicalUrl: `https://www.twitch.tv/${channel}`,
    };
  }

  if (YOUTUBE_HOSTS.has(host)) {
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    } else {
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v') ?? '';
      } else if ((segs[0] === 'embed' || segs[0] === 'live') && segs[1]) {
        videoId = segs[1];
      }
    }
    if (!YOUTUBE_VIDEO_RE.test(videoId)) return null;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=${muted ? '1' : '0'}&rel=0&modestbranding=1`;
    return {
      provider: 'youtube',
      embedUrl,
      label: `youtube.com/watch?v=${videoId}`,
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    };
  }

  return null;
}

/** Validates and normalizes an HTTPS Twitch/YouTube stream URL to canonical form (drops query/hash; `''` if invalid). */
export function sanitizeTvStreamUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(INVISIBLE_FORMAT_RE, '').trim();
  if (!cleaned || cleaned.length > 300) return '';
  const resolved = resolveStreamEmbedUrl(cleaned);
  return resolved ? resolved.canonicalUrl : '';
}

function sanitizeTimeHHMM(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const m = parseHHMM(raw);
  return m === null ? undefined : formatHHMM(m);
}

function sanitizeDays(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const set = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      set.add(n);
    }
  }
  return set.size > 0 ? [...set].sort((a, b) => a - b) : undefined;
}

function sanitizeFocus(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(TV_LIMITS.maxFocus, Math.max(TV_LIMITS.minFocus, Math.round(n)));
}

function sanitizeZoom(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  const clamped = Math.min(TV_LIMITS.maxZoom, Math.max(TV_LIMITS.minZoom, n));
  return Math.round(clamped * 100) / 100;
}

function sanitizeSeasonalTheme(raw: unknown): TvSeasonalTheme | undefined {
  return typeof raw === 'string' && (TV_SEASONAL_THEMES as readonly string[]).includes(raw) ? (raw as TvSeasonalTheme) : undefined;
}

/** Global theme: `none` is the same as no theme, so it is not stored. */
function sanitizeGlobalSeasonalTheme(raw: unknown): TvSeasonalTheme | undefined {
  const theme = sanitizeSeasonalTheme(raw);
  return theme && theme !== 'none' ? theme : undefined;
}

/** HUD switches; a missing switch is off. Not an object -> undefined (the config has no HUD setting yet). */
export function sanitizeTvHud(raw: unknown): TvHudConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  return {
    showClock: src.showClock === true,
    showFreeCount: src.showFreeCount === true,
    showBusyCount: src.showBusyCount === true,
  };
}

export interface ResolvedTvHud {
  clock: boolean;
  free: boolean;
  busy: boolean;
}

/**
 * What a screen shows besides its scene: the clock and the free / busy counters. Configs without `hud` (saved before
 * 0.9.1) show no clock, and the counters only on map scenes switched to "large counters", as those scenes did.
 */
export function resolveTvHud(
  config: { hud?: unknown; screens?: unknown } | null | undefined,
  scene?: { options?: { largeCounters?: boolean } | null } | null,
  screenId?: string,
): ResolvedTvHud {
  const own =
    screenId !== undefined && Array.isArray(config?.screens)
      ? (config.screens as Array<{ id?: unknown; hud?: unknown } | null>).find((s) => s && s.id === sanitizeTvScreenId(screenId))
      : undefined;
  const hud = sanitizeTvHud(own?.hud) ?? sanitizeTvHud(config?.hud);
  if (hud) return { clock: hud.showClock, free: hud.showFreeCount, busy: hud.showBusyCount };
  const legacyCounters = scene?.options?.largeCounters === true;
  return { clock: false, free: legacyCounters, busy: legacyCounters };
}

/** HUD switches to show in an editor for a config that may not have them yet (same result as resolveTvHud). */
export function effectiveTvHud(config: { hud?: unknown; scenes?: ReadonlyArray<{ options?: { largeCounters?: boolean } | null }> | null }): TvHudConfig {
  const hud = sanitizeTvHud(config?.hud);
  if (hud) return hud;
  const legacyCounters = Array.isArray(config?.scenes) && config.scenes.some((s) => s?.options?.largeCounters === true);
  return { showClock: false, showFreeCount: legacyCounters, showBusyCount: legacyCounters };
}

function sanitizeTicker(raw: unknown): TvTickerConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const enabled = rec.enabled === true;
  const speed = clampInt(rec.speed, TV_LIMITS.minTickerSpeed, TV_LIMITS.maxTickerSpeed, TV_LIMITS.defaultTickerSpeed);
  const rawText = rec.text && typeof rec.text === 'object' && !Array.isArray(rec.text) ? (rec.text as Record<string, unknown>) : {};
  const text = sanitizeTickerText(rawText);
  const screens = sanitizeScreenTargets(rec.screens, TV_LIMITS.maxScreens);
  const items: TvTickerItem[] = [];
  const usedIds = new Set<string>();
  for (const raw of Array.isArray(rec.items) ? rec.items : []) {
    if (items.length >= TV_LIMITS.maxTickerItems) break;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const it = raw as Record<string, unknown>;
    const itemScreens = sanitizeScreenTargets(it.screens, TV_LIMITS.maxScreens);
    items.push({
      id: cleanUniqueId(it.id, usedIds, 'line'),
      enabled: it.enabled !== false,
      text: sanitizeTickerText(it.text && typeof it.text === 'object' ? (it.text as Record<string, unknown>) : {}),
      ...(itemScreens ? { screens: itemScreens } : {}),
    });
  }
  return { enabled, speed, text, ...(screens ? { screens } : {}), ...(items.length > 0 ? { items } : {}) };
}

function sanitizeTickerText(raw: Record<string, unknown>): TvTickerText {
  const text: TvTickerText = {};
  const cleanText = (v: unknown): string =>
    typeof v === 'string' ? v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, TV_LIMITS.maxTickerTextLen) : '';
  const pl = cleanText(raw.pl);
  const ua = cleanText(raw.ua ?? raw.uk);
  const en = cleanText(raw.en);
  if (pl) text.pl = pl;
  if (ua) text.ua = ua;
  if (en) text.en = en;
  return text;
}

/**
 * Public ticker: a text with a Wi-Fi payload (`WIFI:`) or that mentions Wi-Fi / a password never leaves the LAN
 * (the hall screens still show it); the website /tv page is public.
 */
function toPublicTicker(ticker: TvTickerConfig | undefined): TvTickerConfig | undefined {
  if (!ticker) return undefined;
  const publicText = (src: TvTickerText): TvTickerText => {
    const text: TvTickerText = {};
    for (const key of ['pl', 'ua', 'en'] as const) {
      const v = src[key];
      if (v && !isWifiQrText(v) && !looksLikeWifiLabel(v)) text[key] = v;
    }
    return text;
  };
  const items = (ticker.items ?? [])
    .filter((it) => it.enabled)
    .map((it): TvTickerItem => ({ ...it, text: publicText(it.text) }))
    .filter((it) => Object.keys(it.text).length > 0);
  return {
    enabled: ticker.enabled,
    speed: ticker.speed,
    text: publicText(ticker.text),
    ...(ticker.screens ? { screens: ticker.screens } : {}),
    ...(items.length > 0 ? { items } : {}),
  };
}

/** The ticker lines of one TV in `lang` (falling back to another filled language); [] when the ticker is off there. */
export function resolveTickerLines(ticker: unknown, screenId: string, lang: string): string[] {
  const src = ticker && typeof ticker === 'object' ? (ticker as Partial<TvTickerConfig>) : null;
  if (!src || src.enabled !== true) return [];
  const key = lang === 'uk' ? 'ua' : lang;
  const pick = (t: TvTickerText | undefined): string => {
    const own = key === 'pl' || key === 'ua' || key === 'en' ? t?.[key] : undefined;
    return String(own || t?.pl || t?.ua || t?.en || '').trim();
  };
  const lines: string[] = [];
  if (isForScreen(src, screenId)) lines.push(pick(src.text));
  for (const it of Array.isArray(src.items) ? src.items : []) {
    if (it && it.enabled !== false && isForScreen(it, screenId)) lines.push(pick(it.text));
  }
  return lines.filter(Boolean);
}

/** Sanitizes an emergency announcement overlay; returns `null` when missing valid text or expiry timestamp. */
export function sanitizeAnnouncementOverlay(raw: unknown, publicOnly = false): TvAnnouncementOverlay | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const until = sanitizeTimestampIso(rec.until);
  if (!until) return null;

  const cleanAnnText = (v: unknown): string => {
    if (typeof v !== 'string') return '';
    if (publicOnly && isPublicWifiFreeText(v)) return '';
    return v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 500);
  };

  let text: TvAnnouncementText | null = null;
  if (typeof rec.text === 'string') {
    const s = cleanAnnText(rec.text);
    if (s) text = s;
  } else if (rec.text && typeof rec.text === 'object' && !Array.isArray(rec.text)) {
    const obj = rec.text as Record<string, unknown>;
    const pl = cleanAnnText(obj.pl);
    const ua = cleanAnnText(obj.ua ?? obj.uk);
    const en = cleanAnnText(obj.en);
    if (pl || ua || en) {
      text = {
        ...(pl ? { pl } : {}),
        ...(ua ? { ua } : {}),
        ...(en ? { en } : {}),
      };
    }
  }
  if (!text) return null;

  const screens: string[] = [];
  if (Array.isArray(rec.screens)) {
    const seen = new Set<string>();
    for (const item of rec.screens) {
      if (screens.length >= TV_LIMITS.maxScreens) break;
      if (typeof item !== 'string') continue;
      const cleanId = item.trim();
      if (!TV_SCREEN_ID_RE.test(cleanId) || seen.has(cleanId)) continue;
      seen.add(cleanId);
      screens.push(cleanId);
    }
  }

  const severity: TvAnnouncementSeverity =
    rec.severity === 'info' || rec.severity === 'warn' || rec.severity === 'urgent' ? rec.severity : 'urgent';

  return {
    text,
    until,
    ...(screens.length > 0 ? { screens } : {}),
    severity,
  };
}

/** Returns the active announcement overlay for `screenId` at `now`, or `null` if expired or targeting other screens. */
export function resolveActiveAnnouncement(
  announcement: TvAnnouncementOverlay | null | undefined,
  screenId: string,
  now: Date | number | string = new Date(),
): TvAnnouncementOverlay | null {
  const clean = sanitizeAnnouncementOverlay(announcement);
  if (!clean) return null;
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(String(now));
  const untilMs = Date.parse(clean.until);
  if (!Number.isFinite(nowMs) || !Number.isFinite(untilMs) || untilMs <= nowMs) return null;
  const cleanScreen = sanitizeTvScreenId(screenId);
  if (clean.screens && clean.screens.length > 0 && !clean.screens.includes(cleanScreen)) return null;
  return clean;
}

/** Sanitizes saved announcement quick-insert templates (admin LAN only). */
export function sanitizeAnnouncementTemplates(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...TV_DEFAULT_ANNOUNCEMENT_TEMPLATES];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= 20) break;
    if (typeof item !== 'string') continue;
    const clean = item.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 200);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function sanitizeScreenSchedule(raw: unknown, validSceneIds: Set<string>): TvScreenScheduleRule[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const rules: TvScreenScheduleRule[] = [];
  for (const item of raw) {
    if (rules.length >= TV_LIMITS.maxScheduleRules) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const from = sanitizeTimeHHMM(rec.from);
    const to = sanitizeTimeHHMM(rec.to);
    const sceneId = typeof rec.sceneId === 'string' ? rec.sceneId.trim() : '';
    if (!from || !to || !validSceneIds.has(sceneId)) continue;
    const days = sanitizeDays(rec.days) ?? [];
    rules.push({ days, from, to, sceneId });
  }
  return rules.length > 0 ? rules : undefined;
}

/** The shared schedule: the rules of every TV in one list, each with its TVs. */
function sanitizeSharedSchedule(raw: unknown, validSceneIds: Set<string>): TvScheduleRule[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rules: TvScheduleRule[] = [];
  for (const item of raw) {
    if (rules.length >= TV_LIMITS.maxSharedScheduleRules) break;
    const rule = sanitizeScreenSchedule([item], validSceneIds)?.[0];
    if (!rule) continue;
    const screens = sanitizeScreenTargets((item as { screens?: unknown }).screens, TV_LIMITS.maxScreens);
    rules.push({ ...rule, ...(screens ? { screens } : {}) });
  }
  return rules.length > 0 ? rules : undefined;
}

function sanitizeOverride(raw: unknown, validSceneIds: Set<string>): TvScreenOverride | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const sceneId = typeof rec.sceneId === 'string' ? rec.sceneId.trim() : '';
  if (!validSceneIds.has(sceneId)) return undefined;
  if (rec.until === null || rec.until === undefined) return { sceneId, until: null };
  // An unreadable end time must not turn into "forever".
  const until = sanitizeTimestampIso(rec.until);
  return until ? { sceneId, until } : undefined;
}

function sanitizeSlides(
  rawSlides: unknown[],
  defaultSlideDurationSec: number,
  isValidImage: (v: unknown) => v is string,
): TvSlide[] {
  const slideIds = new Set<string>();
  const slides: TvSlide[] = [];
  for (const item of rawSlides) {
    if (slides.length >= TV_LIMITS.maxSlides) break;
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const imageDataUrl = isValidImage(s.imageDataUrl) ? s.imageDataUrl.trim() : '';
    const mode: TvSlideMode = s.mode === 'with_text' ? 'with_text' : 'image_only';
    const title = typeof s.title === 'string' ? s.title.trim().slice(0, 120) : '';
    const subtitle = typeof s.subtitle === 'string' ? s.subtitle.trim().slice(0, 220) : '';
    const durationSec =
      s.durationSec != null && s.durationSec !== ''
        ? clampInt(s.durationSec, TV_LIMITS.minDurationSec, TV_LIMITS.maxDurationSec, defaultSlideDurationSec)
        : undefined;
    const startAt = sanitizeTimestampIso(s.startAt);
    const endAt = sanitizeTimestampIso(s.endAt);
    const days = sanitizeDays(s.days);
    const timeFrom = sanitizeTimeHHMM(s.timeFrom);
    const timeTo = sanitizeTimeHHMM(s.timeTo);
    const tags = sanitizeSlideTags(s.tags);
    const focusX = sanitizeFocus(s.focusX);
    const focusY = sanitizeFocus(s.focusY);
    const zoom = sanitizeZoom(s.zoom);
    const fit: TvSlideFit | undefined = s.fit === 'contain' ? 'contain' : undefined;
    const screens = sanitizeScreenTargets(s.screens, TV_LIMITS.maxScreens);
    slides.push({
      id: cleanUniqueId(s.id, slideIds, 'slide'),
      enabled: s.enabled !== false,
      imageDataUrl,
      mode,
      ...(title ? { title } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      ...(startAt !== null ? { startAt } : {}),
      ...(endAt !== null ? { endAt } : {}),
      ...(days ? { days } : {}),
      ...(timeFrom ? { timeFrom } : {}),
      ...(timeTo ? { timeTo } : {}),
      ...(tags ? { tags } : {}),
      ...(focusX !== undefined ? { focusX } : {}),
      ...(focusY !== undefined ? { focusY } : {}),
      ...(zoom !== undefined ? { zoom } : {}),
      ...(fit ? { fit } : {}),
      ...(screens ? { screens } : {}),
    });
  }
  return slides;
}

/** True when the banner is shown on `screenId` (no screen list = every TV). */
export function isSlideForScreen(slide: { screens?: unknown }, screenId: string): boolean {
  return isForScreen(slide, screenId);
}

export interface SlideMediaStyle {
  objectFit: TvSlideFit;
  objectPosition: string;
  transformOrigin: string;
  transform: string;
  /** The frame shows empty space around the picture: fill it with a blurred copy */
  backdrop: boolean;
}

/** How a banner picture sits in its frame (kiosk and launcher previews alike): focus, zoom 0.5–2, cover / contain. */
export function slideMediaStyle(s: { focusX?: unknown; focusY?: unknown; zoom?: unknown; fit?: unknown }): SlideMediaStyle {
  const fx = sanitizeFocus(s?.focusX) ?? 50;
  const fy = sanitizeFocus(s?.focusY) ?? 50;
  const zoom = sanitizeZoom(s?.zoom) ?? 1;
  const objectFit: TvSlideFit = s?.fit === 'contain' ? 'contain' : 'cover';
  return {
    objectFit,
    objectPosition: `${fx}% ${fy}%`,
    transformOrigin: `${fx}% ${fy}%`,
    transform: zoom !== 1 ? `scale(${zoom})` : '',
    backdrop: objectFit === 'contain' || zoom < 1,
  };
}

function sanitizeQrCards(
  rawCards: unknown[],
  options: { isValidImage: (v: unknown) => v is string; publicOnly: boolean },
): TvQrCard[] {
  const cardIds = new Set<string>();
  const qrCards: TvQrCard[] = [];
  for (const item of rawCards) {
    if (qrCards.length >= TV_LIMITS.maxQrCards) break;
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const label = typeof c.label === 'string' ? c.label.trim().slice(0, 40) : '';
    const sublabel = typeof c.sublabel === 'string' ? c.sublabel.trim().slice(0, 60) : '';
    const qrSource: TvQrSource = c.qrSource === 'upload' ? 'upload' : 'generate';
    // Detection and scope resolution run on the RAW input, so a WIFI: tail beyond the 500-char limit still counts.
    const rawQrText = typeof c.qrText === 'string' ? c.qrText : '';
    const qrText = options.publicOnly ? sanitizeQrText(c.qrText) : rawQrText.trim().slice(0, 500);
    const scope = normalizeQrScope(c.scope, c.qrText, c.label, c.sublabel);
    if (
      options.publicOnly &&
      (c.enabled === false || scope === 'lan' || isWifiQrText(rawQrText) || isWifiQrText(label) || isWifiQrText(sublabel))
    ) {
      continue;
    }
    const qrImageDataUrl = options.isValidImage(c.qrImageDataUrl) ? c.qrImageDataUrl.trim() : undefined;
    const bgType: TvQrBgType = c.bgType === 'image' ? 'image' : 'color';
    const bgColorRaw = typeof c.bgColor === 'string' ? c.bgColor.trim() : '';
    const bgColor = HEX_COLOR_RE.test(bgColorRaw) ? bgColorRaw.toLowerCase() : '#161b26';
    const bgImageDataUrl = options.isValidImage(c.bgImageDataUrl) ? c.bgImageDataUrl.trim() : undefined;
    const screens = sanitizeScreenTargets(c.screens, TV_LIMITS.maxScreens);
    qrCards.push({
      id: cleanUniqueId(c.id, cardIds, 'qr'),
      enabled: c.enabled !== false,
      label,
      ...(sublabel ? { sublabel } : {}),
      qrSource,
      ...(qrText ? { qrText } : {}),
      ...(qrImageDataUrl ? { qrImageDataUrl } : {}),
      bgType,
      bgColor,
      ...(bgImageDataUrl ? { bgImageDataUrl } : {}),
      scope,
      ...(screens ? { screens } : {}),
    });
  }
  return qrCards;
}

/** Returns the default scene list (legacy migration target: single `map_promo` scene). */
export function defaultTvScenes(): TvScene[] {
  return [{ id: DEFAULT_TV_SCENE_ID, name: 'Map + Promo', type: 'map_promo' }];
}

function isPublicWifiFreeText(raw: unknown): boolean {
  return isWifiQrText(raw) || looksLikeWifiLabel(raw);
}

function sanitizeSceneOptions(type: TvSceneType, rawOpts: unknown, publicOnly = false): TvSceneOptions | undefined {
  if (!rawOpts || typeof rawOpts !== 'object' || Array.isArray(rawOpts)) return undefined;
  const src = rawOpts as Record<string, unknown>;
  const out: TvSceneOptions = {};

  if (type === 'stream') {
    const streamUrl = sanitizeTvStreamUrl(src.streamUrl);
    if (streamUrl) out.streamUrl = streamUrl;
    if (typeof src.muted === 'boolean') out.muted = src.muted;
  } else if (type === 'announcement') {
    const rawTitle = typeof src.title === 'string' ? src.title : '';
    const rawBody = typeof src.body === 'string' ? src.body : '';
    const title = publicOnly && isPublicWifiFreeText(rawTitle) ? '' : rawTitle.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 120);
    const body = publicOnly && isPublicWifiFreeText(rawBody) ? '' : rawBody.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 600);
    const severity: TvAnnouncementSeverity | undefined =
      src.severity === 'info' || src.severity === 'warn' || src.severity === 'urgent' ? src.severity : undefined;
    if (title) out.title = title;
    if (body) out.body = body;
    if (severity) out.severity = severity;
  } else if (type === 'night') {
    if (src.dimOpacity != null && src.dimOpacity !== '') {
      const dim = Number(src.dimOpacity);
      if (Number.isFinite(dim)) {
        out.dimOpacity = Math.round(Math.min(0.9, Math.max(0, dim)) * 100) / 100;
      }
    }
    const slideTag = cleanSlideTag(src.slideTag);
    if (slideTag) out.slideTag = slideTag;
  } else if (type === 'prices') {
    if (typeof src.showPackages === 'boolean') out.showPackages = src.showPackages;
    if (src.pricesView === 'zones' || src.pricesView === 'packages') out.pricesView = src.pricesView;
    if (src.pricesLayout === 'table') out.pricesLayout = 'table';
    if (Array.isArray(src.priceZones)) {
      const keys = [...new Set(src.priceZones.map((z) => (typeof z === 'string' ? tvZoneKey(z) : '')).filter(Boolean))];
      if (keys.length > 0) out.priceZones = keys.slice(0, TV_LIMITS.maxPriceZones);
    }
  } else if (type === 'promo_full') {
    if (typeof src.showClock === 'boolean') out.showClock = src.showClock;
  } else if (type === 'map_promo' || type === 'map_only') {
    if (typeof src.largeCounters === 'boolean') out.largeCounters = src.largeCounters;
  } else if (type === 'tournament') {
    const tid = typeof src.tournamentId === 'string' ? src.tournamentId.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 48) : '';
    if (tid) out.tournamentId = tid;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Stable key of a price zone from its (localized) name: the site content has no zone ids, so the name in the first
 * filled language identifies the zone for the prices scene filter.
 */
export function tvZoneKey(name: unknown): string {
  const raw =
    typeof name === 'string'
      ? name
      : name && typeof name === 'object'
        ? ['pl', 'en', 'uk', 'ua', 'ru'].map((l) => (name as Record<string, unknown>)[l]).find((v) => typeof v === 'string' && v.trim())
        : '';
  return String(raw ?? '')
    .replace(INVISIBLE_FORMAT_RE, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .slice(0, 60);
}

/** Which blocks a prices scene shows; `showPackages: false` is the setting of configs saved before 0.10. */
export function resolvePricesView(options: { pricesView?: unknown; showPackages?: unknown } | null | undefined): TvPricesView {
  if (options?.pricesView === 'zones' || options?.pricesView === 'packages') return options.pricesView;
  return options?.showPackages === false ? 'zones' : 'all';
}

/** Normalizes `scenes[]` and migrates missing/empty arrays to a single default `map_promo` scene. */
export function sanitizeScenes(rawScenes: unknown, publicOnly = false): TvScene[] {
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) return defaultTvScenes();
  const usedIds = new Set<string>();
  const scenes: TvScene[] = [];
  for (const item of rawScenes) {
    if (scenes.length >= TV_LIMITS.maxScenes) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawType = rec.type;
    if (typeof rawType !== 'string' || !TV_SCENE_TYPES.includes(rawType as TvSceneType)) continue;
    const type = rawType as TvSceneType;
    const id = cleanUniqueId(rec.id, usedIds, type, 32);
    const nameRaw =
      typeof rec.name === 'string' ? rec.name.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 60) : '';
    const name = nameRaw || id;
    const options = sanitizeSceneOptions(type, rec.options, publicOnly);
    const screens = sanitizeScreenTargets(rec.screens, TV_LIMITS.maxScreens);
    scenes.push({
      id,
      name,
      type,
      ...(options ? { options } : {}),
      ...(screens ? { screens } : {}),
    });
  }
  return scenes.length > 0 ? scenes : defaultTvScenes();
}

function sanitizeScreens(rawScreens: unknown, validSceneIds: Set<string>, fallbackSceneId: string): TvScreenConfig[] {
  if (!Array.isArray(rawScreens)) return [];
  const used = new Set<string>();
  const screens: TvScreenConfig[] = [];
  for (const item of rawScreens) {
    if (screens.length >= TV_LIMITS.maxScreens) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (!isValidTvScreenId(rec.id)) continue;
    const id = (rec.id as string).trim();
    if (used.has(id)) continue;
    used.add(id);
    const name =
      typeof rec.name === 'string'
        ? rec.name.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 60)
        : '';
    const rawSceneId = typeof rec.sceneId === 'string' ? rec.sceneId.trim() : '';
    const sceneId = validSceneIds.has(rawSceneId) ? rawSceneId : fallbackSceneId;
    const schedule = sanitizeScreenSchedule(rec.schedule, validSceneIds);
    const seasonalTheme = sanitizeSeasonalTheme(rec.seasonalTheme);
    const hud = sanitizeTvHud(rec.hud);
    const override = sanitizeOverride(rec.override, validSceneIds);
    screens.push({
      id,
      name,
      sceneId,
      ...(schedule ? { schedule } : {}),
      ...(seasonalTheme ? { seasonalTheme } : {}),
      ...(hud ? { hud } : {}),
      ...(override ? { override } : {}),
    });
  }
  return screens;
}

/** Returns default empty public TV display config with current schemaVersion. */
export function defaultPublicTvConfig(): PublicTvDisplayConfig {
  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt: 0,
    lang: 'pl',
    defaultSlideDurationSec: TV_LIMITS.defaultDurationSec,
    slides: [],
    qrCards: [],
    scenes: defaultTvScenes().map(({ name: _name, ...rest }) => rest),
    screens: [],
  };
}

/** Validates an untrusted public TV config POST body before sanitization. */
export function validatePublicTvPayload(raw: unknown): TvPayloadValidationError | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { code: 'bad_payload', message: 'Invalid payload', status: 400 };
  }
  const src = raw as Record<string, unknown>;
  if (
    src.schemaVersion !== undefined &&
    (typeof src.schemaVersion !== 'number' || !SUPPORTED_TV_SCHEMA_VERSIONS.includes(src.schemaVersion as 1 | 2 | 3))
  ) {
    return { code: 'bad_schema_version', message: 'Unsupported TV schema version', status: 400 };
  }
  for (const item of (Array.isArray(src.slides) ? src.slides : []).slice(0, 64)) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (typeof s.imageDataUrl === 'string' && s.imageDataUrl.trim() && !isSafePublicTvImageRef(s.imageDataUrl)) {
      return { code: 'bad_image', message: 'Unsupported image format', status: 400 };
    }
  }
  for (const item of (Array.isArray(src.qrCards) ? src.qrCards : []).slice(0, 64)) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    for (const field of [c.qrImageDataUrl, c.bgImageDataUrl]) {
      if (typeof field === 'string' && field.trim() && !isSafePublicTvCardImageRef(field)) {
        return { code: 'bad_image', message: 'Unsupported image format', status: 400 };
      }
    }
    if (typeof c.qrText === 'string' && c.qrText.trim() && !isSafeQrText(c.qrText)) {
      return { code: 'bad_qr_text', message: 'Unsafe QR text', status: 400 };
    }
    if (typeof c.bgColor === 'string' && c.bgColor.trim() && !HEX_COLOR_RE.test(c.bgColor.trim())) {
      return { code: 'bad_color', message: 'Invalid color format', status: 400 };
    }
  }
  return null;
}

/** Normalises and bounds an untrusted TvDisplayConfig payload before saving, serving, or publishing. */
export function sanitizeTvConfig(raw: unknown, fallback?: TvDisplayConfig): TvDisplayConfig {
  const base: TvDisplayConfig = fallback ?? {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt: 0,
    lang: 'pl',
    defaultSlideDurationSec: TV_LIMITS.defaultDurationSec,
    localServerEnabled: true,
    localServerPort: 7425,
    autoPublish: true,
    slides: [],
    qrCards: [],
    scenes: defaultTvScenes(),
    screens: [],
  };
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const updatedAtRaw = Number(src.updatedAt);
  const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw >= 0 ? Math.floor(updatedAtRaw) : base.updatedAt;
  const lang = normalizeLang(src.lang, base.lang);
  const defaultSlideDurationSec = clampInt(
    src.defaultSlideDurationSec,
    TV_LIMITS.minDurationSec,
    TV_LIMITS.maxDurationSec,
    base.defaultSlideDurationSec,
  );
  const localServerEnabled = typeof src.localServerEnabled === 'boolean' ? src.localServerEnabled : base.localServerEnabled;
  const localServerPort = clampInt(src.localServerPort, TV_LIMITS.minPort, TV_LIMITS.maxPort, base.localServerPort);
  const autoPublish = typeof src.autoPublish === 'boolean' ? src.autoPublish : (base.autoPublish ?? true);

  const slides = sanitizeSlides(
    Array.isArray(src.slides) ? src.slides : base.slides,
    defaultSlideDurationSec,
    isSafeTvImageRef,
  );
  const qrCards = sanitizeQrCards(
    Array.isArray(src.qrCards) ? src.qrCards : base.qrCards,
    { isValidImage: isSafeTvCardImageRef, publicOnly: false },
  );
  const scenes = sanitizeScenes(Array.isArray(src.scenes) ? src.scenes : (base.scenes ?? []));
  const validSceneIds = new Set(scenes.map((s) => s.id));
  const fallbackSceneId = scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  const screens = sanitizeScreens(Array.isArray(src.screens) ? src.screens : (base.screens ?? []), validSceneIds, fallbackSceneId);
  const schedule = sanitizeSharedSchedule(src.schedule !== undefined ? src.schedule : base.schedule, validSceneIds);
  const seasonalTheme = sanitizeGlobalSeasonalTheme(src.seasonalTheme !== undefined ? src.seasonalTheme : base.seasonalTheme);
  const hud = sanitizeTvHud(src.hud !== undefined ? src.hud : base.hud);
  const ticker = sanitizeTicker(src.ticker !== undefined ? src.ticker : base.ticker);
  const rawAnn = src.announcement !== undefined ? src.announcement : base.announcement;
  const announcement = rawAnn === null ? null : sanitizeAnnouncementOverlay(rawAnn);
  const announcementTemplates = sanitizeAnnouncementTemplates(
    src.announcementTemplates !== undefined ? src.announcementTemplates : base.announcementTemplates,
  );
  const rawTourney = src.activeTournament !== undefined ? src.activeTournament : base.activeTournament;
  const activeTournament = rawTourney === null ? null : toPublicTournament(rawTourney);

  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
    localServerEnabled,
    localServerPort,
    autoPublish,
    ...(seasonalTheme ? { seasonalTheme } : {}),
    ...(hud ? { hud } : {}),
    ...(ticker ? { ticker } : {}),
    ...(announcement ? { announcement } : {}),
    announcementTemplates,
    ...(activeTournament ? { activeTournament } : {}),
    slides,
    qrCards,
    scenes,
    screens,
    ...(schedule ? { schedule } : {}),
  };
}

/** Normalises an untrusted public TV config payload for the club website (raster images only, no LAN/Wi-Fi/localServer). */
export function sanitizePublicTvConfig(raw: unknown, fallbackUpdatedAt?: number): PublicTvDisplayConfig {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const updatedAtRaw = Number(src.updatedAt);
  const updatedAt =
    Number.isFinite(updatedAtRaw) && updatedAtRaw > 0
      ? Math.floor(updatedAtRaw)
      : fallbackUpdatedAt !== undefined
        ? fallbackUpdatedAt
        : Date.now();
  const lang = normalizeLang(src.lang, 'pl');
  const defaultSlideDurationSec = clampInt(
    src.defaultSlideDurationSec,
    TV_LIMITS.minDurationSec,
    TV_LIMITS.maxDurationSec,
    TV_LIMITS.defaultDurationSec,
  );
  const slides = sanitizeSlides(
    Array.isArray(src.slides) ? src.slides : [],
    defaultSlideDurationSec,
    isSafePublicTvImageRef,
  )
    .filter((s) => s.enabled)
    .map(({ title, subtitle, ...rest }): TvSlide => ({
      ...rest,
      ...(title && !isWifiQrText(title) ? { title } : {}),
      ...(subtitle && !isWifiQrText(subtitle) ? { subtitle } : {}),
    }));
  const qrCards = sanitizeQrCards(
    Array.isArray(src.qrCards) ? src.qrCards : [],
    { isValidImage: isSafePublicTvCardImageRef, publicOnly: true },
  );
  const scenes = sanitizeScenes(src.scenes, true);
  const validSceneIds = new Set(scenes.map((s) => s.id));
  const fallbackSceneId = scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  // Public payload: screen ids (the site's heartbeat allow-list), scene, schedule and theme only — names stay in the LAN.
  const screens: PublicTvScreenConfig[] = sanitizeScreens(src.screens, validSceneIds, fallbackSceneId).map(
    ({ id, sceneId, schedule, seasonalTheme: screenTheme, hud: screenHud, override }) => ({
      id,
      sceneId,
      ...(schedule ? { schedule } : {}),
      ...(screenTheme ? { seasonalTheme: screenTheme } : {}),
      ...(screenHud ? { hud: screenHud } : {}),
      ...(override ? { override } : {}),
    }),
  );
  // Publish only the default/fallback scene and scenes referenced by at least one screen or its schedule.
  const referencedSceneIds = new Set<string>([fallbackSceneId]);
  for (const scr of screens) {
    referencedSceneIds.add(scr.sceneId);
    if (scr.override) referencedSceneIds.add(scr.override.sceneId);
    for (const rule of scr.schedule ?? []) {
      referencedSceneIds.add(rule.sceneId);
    }
  }
  // Scene names are editor labels: they stay in the LAN like screen names.
  const publicScenes: PublicTvScene[] = scenes
    .filter((s) => referencedSceneIds.has(s.id))
    .map(({ name: _name, ...rest }) => rest);
  const seasonalTheme = sanitizeGlobalSeasonalTheme(src.seasonalTheme);
  // Three booleans; nothing private (the website TV shows the same clock / counters as the hall TVs).
  const hud = sanitizeTvHud(src.hud);
  const ticker = toPublicTicker(sanitizeTicker(src.ticker));
  const announcement = sanitizeAnnouncementOverlay(src.announcement, true);
  const activeTournament = toPublicTournament(src.activeTournament);

  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
    ...(seasonalTheme ? { seasonalTheme } : {}),
    ...(hud ? { hud } : {}),
    ...(ticker ? { ticker } : {}),
    ...(announcement ? { announcement } : {}),
    ...(activeTournament ? { activeTournament } : {}),
    slides,
    qrCards,
    scenes: publicScenes,
    screens,
  };
}

/**
 * Builds the config published to the public club website: no localServer* fields, no disabled slides/cards,
 * no LAN-scoped or Wi-Fi QR cards (`WIFI:` in qrText, label or sublabel), and no slide title/subtitle containing `WIFI:`.
 * An explicit 'public'/'both' scope on a non-Wi-Fi card is respected even if its label looks like Wi-Fi.
 */
export function toPublicTvConfig(cfg: TvDisplayConfig): PublicTvDisplayConfig {
  const clean = sanitizeTvConfig(cfg);
  // Decide announcement text Wi-Fi drops on the RAW fields (before clipping) just like QR cards/slides.
  const rawSceneOptsById = new Map<string, Record<string, unknown>>();
  if (Array.isArray(cfg?.scenes)) {
    for (const sc of cfg.scenes) {
      if (sc && typeof sc === 'object' && typeof sc.id === 'string' && sc.options && typeof sc.options === 'object') {
        rawSceneOptsById.set(sc.id.trim().slice(0, 32), sc.options as Record<string, unknown>);
      }
    }
  }
  const scenesWithRawOpts = clean.scenes.map((s) => {
    const rawOpts = rawSceneOptsById.get(s.id);
    if (s.type !== 'announcement' || !rawOpts || !s.options) return s;
    const titleOk = !isPublicWifiFreeText(rawOpts.title);
    const bodyOk = !isPublicWifiFreeText(rawOpts.body);
    if (titleOk && bodyOk) return s;
    return {
      ...s,
      options: {
        ...s.options,
        ...(titleOk ? {} : { title: rawOpts.title as string }),
        ...(bodyOk ? {} : { body: rawOpts.body as string }),
      },
    };
  });
  // The website gets each TV's complete schedule: the shared rules are folded into the screens they apply to.
  const screens = clean.screens.map((s) => withSharedSchedule(s, clean.schedule));
  return sanitizePublicTvConfig({ ...clean, scenes: scenesWithRawOpts, screens }, clean.updatedAt);
}

/** Derives the club website TV config endpoint (/api/tv-config) from the configured site webhook URL. */
export function deriveTvConfigUrl(siteStatusUrl: string): string | null {
  return deriveSiteEndpointUrl(siteStatusUrl, '/api/tv-config');
}

/** Derives the club website TV screen heartbeat endpoint (/api/tv-heartbeat) from `site.url`. */
export function deriveTvHeartbeatUrl(siteStatusUrl: string): string | null {
  return deriveSiteEndpointUrl(siteStatusUrl, '/api/tv-heartbeat');
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Club wall clock at `nowMs` in `tz`: weekday (0 = Sunday), the previous weekday, and minute of day. DST via Intl. */
function getWallClockInTz(nowMs: number, tz: string): { day: number; prevDay: number; minute: number } {
  const d = new Date(nowMs);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(d);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
    const day = WEEKDAY_MAP[get('weekday')] ?? d.getUTCDay();
    let hour = Number(get('hour'));
    if (hour === 24) hour = 0;
    const min = Number(get('minute'));
    const minute = (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(min) ? min : 0);
    return { day, prevDay: (day + 6) % 7, minute };
  } catch {
    // Unknown zone: fall back to Europe/Warsaw rather than the host's zone.
    return tz === WARSAW_TIMEZONE
      ? { day: d.getUTCDay(), prevDay: (d.getUTCDay() + 6) % 7, minute: d.getUTCHours() * 60 + d.getUTCMinutes() }
      : getWallClockInTz(nowMs, WARSAW_TIMEZONE);
  }
}

/** Calendar date of `nowMs` in `tz` (month 1–12). */
function getClubDateInTz(nowMs: number, tz: string): { year: number; month: number; day: number } {
  const d = new Date(nowMs);
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d);
    const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
    const year = get('year');
    const month = get('month');
    const day = get('day');
    if ([year, month, day].every(Number.isFinite)) return { year, month, day };
  } catch {
    if (tz !== WARSAW_TIMEZONE) return getClubDateInTz(nowMs, WARSAW_TIMEZONE);
  }
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Western (Gregorian) Easter Sunday: anonymous Gregorian algorithm. */
export function westernEaster(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return { month: Math.floor(n / 31), day: (n % 31) + 1 };
}

/** Orthodox Easter Sunday as a Gregorian date (Julian computus + 13 days, valid 1900–2099). */
export function orthodoxEaster(year: number): { month: number; day: number } {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const n = d + e + 114;
  const julian = Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
  const g = new Date(julian + 13 * 86_400_000);
  return { month: g.getUTCMonth() + 1, day: g.getUTCDate() };
}

/** Whole days from `date` to the Easter `sunday` of the same year (negative = before Easter). */
function daysFromEaster(date: { year: number; month: number; day: number }, sunday: { month: number; day: number }): number {
  return Math.round((Date.UTC(date.year, date.month - 1, date.day) - Date.UTC(date.year, sunday.month - 1, sunday.day)) / 86_400_000);
}

/**
 * The `auto` theme: a holiday when there is one (club time zone), otherwise the season.
 * New Year 30.12–2.01, Christmas 18–29.12, Valentine's 12–14.02, Women's Day 7–8.03, Easter (Western and Orthodox)
 * Thursday–Monday, Poland 2–3.05 and 10–11.11, Ukraine 23–24.08, Children's Day 1.06 (balloons), Halloween 25–31.10;
 * then winter (Dec–Feb) snow, spring (Mar–May), summer (Jun–Aug), autumn (Sep–Nov).
 */
export function autoSeasonalTheme(now: Date | number | string = new Date(), tz = WARSAW_TIMEZONE): TvSeasonalTheme {
  const date = getClubDateInTz(toNowMs(now), tz || WARSAW_TIMEZONE);
  const { month: m, day: d } = date;
  const md = m * 100 + d;
  if (md >= 1230 || md <= 102) return 'newyear';
  if (md >= 1218 && md <= 1229) return 'christmas';
  if (md >= 212 && md <= 214) return 'valentine';
  if (md === 307 || md === 308) return 'womensday';
  for (const sunday of [westernEaster(date.year), orthodoxEaster(date.year)]) {
    const diff = daysFromEaster(date, sunday);
    if (diff >= -3 && diff <= 1) return 'easter';
  }
  if (md === 502 || md === 503 || md === 1110 || md === 1111) return 'poland';
  if (md === 823 || md === 824) return 'ukraine';
  if (md === 601) return 'balloons';
  if (md >= 1025 && md <= 1031) return 'halloween';
  if (m === 12 || m <= 2) return 'snow';
  if (m <= 5) return 'spring';
  if (m <= 8) return 'summer';
  return 'autumn';
}

/**
 * Day/time window check. `from < to`: same day; `from === to`: the whole day; `from > to`: crosses midnight and
 * the part after midnight belongs to the previous day's rule (Fri 22:00–06:00 is still on at Sat 03:00).
 */
function matchesDayTimeWindow(
  days: number[] | undefined,
  fromStr: string,
  toStr: string,
  day: number,
  prevDay: number,
  minute: number,
): boolean {
  const fromMin = parseHHMM(fromStr);
  const toMin = parseHHMM(toStr);
  if (fromMin === null || toMin === null) return false;
  const onDay = (d: number) => !days || days.length === 0 || days.includes(d);
  if (fromMin < toMin) return onDay(day) && minute >= fromMin && minute < toMin;
  if (fromMin === toMin) return onDay(day);
  return (onDay(day) && minute >= fromMin) || (onDay(prevDay) && minute < toMin);
}

function parseSlideBoundMs(raw: unknown): number | null {
  const iso = sanitizeTimestampIso(raw);
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function toNowMs(now: Date | number | string): number {
  const ms = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(String(now));
  return Number.isFinite(ms) ? ms : Date.now();
}

/** Slide timing fields as they may arrive from a stored config, the LAN server or the website (all optional). */
export interface TvSlideTiming {
  startAt?: unknown;
  endAt?: unknown;
  days?: unknown;
  timeFrom?: unknown;
  timeTo?: unknown;
}

/**
 * Date window of a TV slide: no dates = always; shown from `startAt` (inclusive) until `endAt` (exclusive).
 * Date-times without a zone are Europe/Warsaw wall time; an unreadable date is ignored (the sanitizers drop it).
 */
export function isSlideInDateWindow(slide: Pick<TvSlideTiming, 'startAt' | 'endAt'>, nowMs: number): boolean {
  const start = parseSlideBoundMs(slide?.startAt);
  const end = parseSlideBoundMs(slide?.endAt);
  if (start !== null && nowMs < start) return false;
  if (end !== null && nowMs >= end) return false;
  return true;
}

/**
 * The one slide timing rule (launcher preview, LAN kiosk, website kiosk): the `startAt`/`endAt` date window,
 * then weekdays (`days`, 0 = Sunday) and the daily `timeFrom`–`timeTo` window in `tz` (default Europe/Warsaw).
 * Only `timeFrom`: until midnight; only `timeTo`: from midnight; `timeFrom > timeTo` crosses midnight.
 */
export function isSlideActiveAt(slide: TvSlideTiming, now: Date | number | string = Date.now(), tz = WARSAW_TIMEZONE): boolean {
  if (!slide || typeof slide !== 'object') return false;
  const nowMs = toNowMs(now);
  if (!isSlideInDateWindow(slide, nowMs)) return false;
  const days = sanitizeDays(slide.days);
  const timeFrom = sanitizeTimeHHMM(slide.timeFrom);
  const timeTo = sanitizeTimeHHMM(slide.timeTo);
  if (!days && !timeFrom && !timeTo) return true;
  const { day, prevDay, minute } = getWallClockInTz(nowMs, tz || WARSAW_TIMEZONE);
  if (timeFrom && timeTo) return matchesDayTimeWindow(days, timeFrom, timeTo, day, prevDay, minute);
  if (days && !days.includes(day)) return false;
  if (timeFrom) return minute >= (parseHHMM(timeFrom) ?? 0);
  if (timeTo) return minute < (parseHHMM(timeTo) ?? 0);
  return true;
}

/** Returns `true` when `slide.endAt` is a valid timestamp that is already reached (the slide is no longer shown). */
export function isSlideExpired(slide: Pick<TvSlideTiming, 'endAt'>, now: Date | number | string = new Date()): boolean {
  const endMs = parseSlideBoundMs(slide?.endAt);
  if (endMs === null) return false;
  return endMs <= toNowMs(now);
}

const UTM_PARAMS = [
  ['utm_source', 'tv'],
  ['utm_medium', 'screen'],
] as const;

/**
 * Appends `utm_source=tv&utm_medium=screen&utm_campaign=<screenId>` to club website QR URLs without duplicating or
 * overwriting existing UTM params (any case); non-URL texts and links to other hosts are left untouched.
 */
export function appendTvQrUtm(qrText: string, screenId: string, siteUrl?: string): string {
  if (typeof qrText !== 'string') return '';
  const trimmed = qrText.trim();
  if (!trimmed || !HTTP_URL_RE.test(trimmed) || isWifiQrText(trimmed)) return trimmed;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return trimmed;
  if (!siteUrl || !siteUrl.trim()) return trimmed;

  try {
    const site = siteUrl.trim();
    const siteOrigin = new URL(site.includes('://') ? site : `https://${site}`);
    const normHost = (h: string) => h.replace(/^www\./i, '').toLowerCase();
    if (normHost(parsed.hostname) !== normHost(siteOrigin.hostname)) return trimmed;
  } catch {
    return trimmed;
  }

  const existing = new Set([...parsed.searchParams.keys()].map((k) => k.toLowerCase()));
  for (const [key, value] of UTM_PARAMS) {
    if (!existing.has(key)) parsed.searchParams.append(key, value);
  }
  if (!existing.has('utm_campaign')) parsed.searchParams.append('utm_campaign', sanitizeTvScreenId(screenId));
  return parsed.toString();
}

/** Config fields `resolveScreenState` reads: the full launcher config or the public (website) one. */
export interface TvScreenStateInput {
  scenes?: ReadonlyArray<PublicTvScene | TvScene> | null;
  screens?: ReadonlyArray<PublicTvScreenConfig | TvScreenConfig> | null;
  schedule?: ReadonlyArray<TvScheduleRule> | null;
  slides?: ReadonlyArray<TvSlide> | null;
  seasonalTheme?: TvSeasonalTheme;
}

/** The rules of one TV in the order they are checked: its own, then the shared ones that include it. */
export function scheduleForScreen(
  own: ReadonlyArray<TvScreenScheduleRule> | null | undefined,
  shared: ReadonlyArray<TvScheduleRule> | null | undefined,
  screenId: string,
): TvScreenScheduleRule[] {
  const rules: TvScreenScheduleRule[] = Array.isArray(own) ? own.filter((r) => r && typeof r === 'object') : [];
  for (const r of Array.isArray(shared) ? (shared as TvScheduleRule[]) : []) {
    if (!r || typeof r !== 'object' || !isForScreen(r, screenId)) continue;
    const { screens: _screens, ...rule } = r;
    rules.push(rule);
  }
  return rules;
}

/** The screen with the shared rules folded into its own schedule: what kiosks and the website get. */
export function withSharedSchedule<T extends PublicTvScreenConfig>(
  screen: T,
  shared: ReadonlyArray<TvScheduleRule> | null | undefined,
): T {
  if (!shared?.length) return screen;
  const schedule = scheduleForScreen(screen.schedule, shared, screen.id).slice(0, TV_LIMITS.maxScheduleRules);
  return schedule.length > 0 ? { ...screen, schedule } : screen;
}

/** The forced scene of a screen while it lasts, else null. */
export function activeOverride(override: TvScreenOverride | null | undefined, nowMs: number): TvScreenOverride | null {
  if (!override || typeof override.sceneId !== 'string') return null;
  if (override.until === null || override.until === undefined) return override;
  const until = Date.parse(override.until);
  return Number.isFinite(until) && until > nowMs ? override : null;
}

export interface ResolvedScreenState {
  screenId: string;
  /** The active scene (no name: public configs have none; look it up by id in the editor). */
  scene: PublicTvScene;
  matchedRule: TvScreenScheduleRule | null;
  /** The forced scene that is on now (it wins over `matchedRule`) */
  override: TvScreenOverride | null;
  slides: TvSlide[];
  /** The animation to draw now: never `auto` (resolved by the club calendar). */
  seasonalTheme: TvSeasonalTheme;
}

/**
 * Slides shown by `scene` at `now`: enabled, with media, inside their timing window (`isSlideActiveAt`), and for
 * a `night` scene only the ones tagged with its `slideTag` (default `night`).
 */
export function selectSceneSlides(
  slides: ReadonlyArray<TvSlide> | null | undefined,
  scene: Pick<PublicTvScene, 'type' | 'options'>,
  now: Date | number | string = new Date(),
  tz = WARSAW_TIMEZONE,
  /** Only banners meant for this TV (slide.screens); omitted = every banner */
  screenId?: string,
): TvSlide[] {
  const nowMs = toNowMs(now);
  const nightTag = scene.type === 'night' ? scene.options?.slideTag?.trim().toLowerCase() || 'night' : '';
  const list: ReadonlyArray<TvSlide> = Array.isArray(slides) ? slides : [];
  return list.filter((s): s is TvSlide => {
    if (!s || s.enabled === false || !s.imageDataUrl) return false;
    if (screenId !== undefined && !isSlideForScreen(s, screenId)) return false;
    if (!isSlideActiveAt(s, nowMs, tz)) return false;
    if (!nightTag) return true;
    const tags = Array.isArray(s.tags) ? s.tags.map((t) => String(t).trim().toLowerCase()) : [];
    return tags.includes(nightTag);
  });
}

/**
 * Pure schedule and banner resolver: which scene (a forced one, else the first matching schedule rule, else the
 * screen's `sceneId`, else the first scene; always one that is meant for this TV), which banners and which seasonal
 * theme are active for `screenId` at `now` in `tz` (default Europe/Warsaw). Used by the kiosk (LAN and website) and by
 * the launcher preview. A scene with nothing to show is replaced afterwards by `applySceneFallback`.
 */
export function resolveScreenState(
  config: TvScreenStateInput,
  screenId: string,
  now: Date | number | string = new Date(),
  tz = WARSAW_TIMEZONE,
): ResolvedScreenState {
  const cleanId = sanitizeTvScreenId(screenId);
  const nowMs = toNowMs(now);
  const { day, prevDay, minute } = getWallClockInTz(nowMs, tz || WARSAW_TIMEZONE);

  const rawScenes = Array.isArray(config?.scenes) ? config.scenes : [];
  const validScenes: PublicTvScene[] = rawScenes.filter((sc): sc is PublicTvScene =>
    Boolean(sc && typeof sc.id === 'string' && TV_SCENE_TYPES.includes(sc.type)),
  );
  // Scenes of other TVs do not exist for this one: a rule or base scene that points at them is skipped.
  const ownScenes = validScenes.filter((sc) => isForScreen(sc, cleanId));
  const scenes: PublicTvScene[] = ownScenes.length > 0 ? ownScenes : defaultTvScenes();
  const sceneById = new Map(scenes.map((sc) => [sc.id, sc]));

  const screens = Array.isArray(config?.screens) ? config.screens : [];
  const screenRec = screens.find((s) => s && s.id === cleanId);

  let matchedRule: TvScreenScheduleRule | null = null;
  let activeScene: PublicTvScene | undefined;
  for (const rule of scheduleForScreen(screenRec?.schedule, config?.schedule, cleanId)) {
    const candidate = sceneById.get(rule.sceneId);
    if (!candidate) continue;
    if (matchesDayTimeWindow(sanitizeDays(rule.days), rule.from, rule.to, day, prevDay, minute)) {
      matchedRule = rule;
      activeScene = candidate;
      break;
    }
  }
  const forced = activeOverride(screenRec?.override, nowMs);
  const forcedScene = forced ? sceneById.get(forced.sceneId) : undefined;
  if (forcedScene) activeScene = forcedScene;
  if (!activeScene && screenRec?.sceneId) activeScene = sceneById.get(screenRec.sceneId);
  if (!activeScene) activeScene = scenes[0];

  const chosen = sanitizeSeasonalTheme(screenRec?.seasonalTheme) ?? sanitizeSeasonalTheme(config?.seasonalTheme) ?? 'none';
  const theme = chosen === 'auto' ? autoSeasonalTheme(nowMs, tz) : chosen;

  return {
    screenId: cleanId,
    scene: activeScene,
    matchedRule,
    override: forcedScene ? forced : null,
    slides: selectSceneSlides(config?.slides, activeScene, nowMs, tz, cleanId),
    seasonalTheme: theme,
  };
}
