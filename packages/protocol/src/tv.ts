import { isSafeMediaImageUrl, isSafeMediaUrl } from './media';
import { formatHHMM, parseHHMM } from './schedule';
import { deriveSiteEndpointUrl } from './siteUrl';
import { toPublicTournament } from './tournament';
import { sanitizeTimestampIso, WARSAW_TIMEZONE } from './warsawTime';
import type {
  PublicTvDisplayConfig,
  TvAnnouncementOverlay,
  TvAnnouncementSeverity,
  TvAnnouncementText,
  TvDisplayConfig,
  TvLang,
  TvQrBgType,
  TvQrCard,
  TvQrScope,
  TvQrSource,
  TvScene,
  TvSceneOptions,
  TvSceneType,
  TvScreenConfig,
  TvScreenScheduleRule,
  TvSeasonalTheme,
  TvSlide,
  TvSlideMode,
  TvTickerConfig,
  TvTickerText,
} from './types';

export const TV_SCHEMA_VERSION = 3 as const;
export const SUPPORTED_TV_SCHEMA_VERSIONS = [1, 2, 3] as const;
export const DEFAULT_TV_SCREEN_ID = 'default' as const;
export const DEFAULT_TV_SCENE_ID = 'map_promo' as const;
export const TV_SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;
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
export const TV_SEASONAL_THEMES: readonly TvSeasonalTheme[] = ['none', 'snow', 'halloween'] as const;
export const TV_DEFAULT_ANNOUNCEMENT_TEMPLATES = [
  'Зал закривається о 00:00',
  'Турнір починається через 10 хв',
] as const;

export const TV_LIMITS = {
  maxSlides: 8,
  maxQrCards: 4,
  maxScreens: 64,
  maxScenes: 24,
  maxScheduleRules: 24,
  minDurationSec: 5,
  maxDurationSec: 30,
  defaultDurationSec: 8,
  minFocus: 0,
  maxFocus: 100,
  minZoom: 1,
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

/** Checks whether a QR text payload encodes Wi-Fi credentials (`WIFI:...`). */
export function isWifiQrText(v: unknown): boolean {
  return typeof v === 'string' && /^WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ''));
}

function normalizeQrScope(rawScope: unknown, qrText: string): TvQrScope {
  if (rawScope === 'lan' || rawScope === 'public' || rawScope === 'both') return rawScope;
  return isWifiQrText(qrText) ? 'lan' : 'both';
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

/** Strips invisible formatting characters and drops unsafe QR text payloads. */
export function sanitizeQrText(v: unknown): string {
  if (typeof v !== 'string' || !isSafeQrText(v)) return '';
  return v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 500);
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

function cleanUniqueId(raw: unknown, used: Set<string>, prefix: string): string {
  let id = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`)) n++;
    id = `${prefix}-${n}`;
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
): { provider: 'twitch' | 'youtube'; embedUrl: string; label: string } | null {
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
    return { provider: 'twitch', embedUrl, label: `twitch.tv/${channel}` };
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
    return { provider: 'youtube', embedUrl, label: `youtube.com/watch?v=${videoId}` };
  }

  return null;
}

/** Validates and normalizes an HTTPS Twitch/YouTube stream URL for `stream` scenes (`''` if invalid). */
export function sanitizeTvStreamUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(INVISIBLE_FORMAT_RE, '').trim();
  if (!cleaned || cleaned.length > 300) return '';
  if (!resolveStreamEmbedUrl(cleaned)) return '';
  return new URL(cleaned).toString();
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
  return raw === 'none' || raw === 'snow' || raw === 'halloween' ? raw : undefined;
}

function sanitizeTicker(raw: unknown): TvTickerConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const enabled = rec.enabled === true;
  const speed = clampInt(rec.speed, TV_LIMITS.minTickerSpeed, TV_LIMITS.maxTickerSpeed, TV_LIMITS.defaultTickerSpeed);
  const rawText = rec.text && typeof rec.text === 'object' && !Array.isArray(rec.text) ? (rec.text as Record<string, unknown>) : {};
  const text: TvTickerText = {};
  const cleanText = (v: unknown): string =>
    typeof v === 'string' ? v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, TV_LIMITS.maxTickerTextLen) : '';
  const pl = cleanText(rawText.pl);
  const ua = cleanText(rawText.ua ?? rawText.uk);
  const en = cleanText(rawText.en);
  if (pl) text.pl = pl;
  if (ua) text.ua = ua;
  if (en) text.en = en;
  return { enabled, speed, text };
}

/** Sanitizes an emergency announcement overlay; returns `null` when missing valid text or expiry timestamp. */
export function sanitizeAnnouncementOverlay(raw: unknown): TvAnnouncementOverlay | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const until = sanitizeTimestampIso(rec.until);
  if (!until) return null;

  const cleanAnnText = (v: unknown): string =>
    typeof v === 'string' ? v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 500) : '';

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
    });
  }
  return slides;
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
    const qrText = options.publicOnly
      ? sanitizeQrText(c.qrText)
      : typeof c.qrText === 'string'
        ? c.qrText.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 500)
        : '';
    const scope = normalizeQrScope(c.scope, qrText);
    if (options.publicOnly && (scope === 'lan' || isWifiQrText(qrText))) continue;
    const qrImageDataUrl = options.isValidImage(c.qrImageDataUrl) ? c.qrImageDataUrl.trim() : undefined;
    const bgType: TvQrBgType = c.bgType === 'image' ? 'image' : 'color';
    const bgColorRaw = typeof c.bgColor === 'string' ? c.bgColor.trim() : '';
    const bgColor = HEX_COLOR_RE.test(bgColorRaw) ? bgColorRaw.toLowerCase() : '#161b26';
    const bgImageDataUrl = options.isValidImage(c.bgImageDataUrl) ? c.bgImageDataUrl.trim() : undefined;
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
    });
  }
  return qrCards;
}

/** Returns true when `raw` is a valid kiosk screen ID (`[a-zA-Z0-9-]{1,32}`). */
export function isValidTvScreenId(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  return TV_SCREEN_ID_RE.test(raw.trim());
}

/** Sanitizes a kiosk screen ID or falls back to `'default'` when invalid/empty. */
export function sanitizeTvScreenId(raw: unknown, fallback = DEFAULT_TV_SCREEN_ID): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return TV_SCREEN_ID_RE.test(trimmed) ? trimmed : fallback;
}

/** Returns the default scene list (legacy migration target: single `map_promo` scene). */
export function defaultTvScenes(): TvScene[] {
  return [{ id: DEFAULT_TV_SCENE_ID, name: 'Map + Promo', type: 'map_promo' }];
}

function sanitizeSceneOptions(type: TvSceneType, rawOpts: unknown): TvSceneOptions | undefined {
  if (!rawOpts || typeof rawOpts !== 'object' || Array.isArray(rawOpts)) return undefined;
  const src = rawOpts as Record<string, unknown>;
  const out: TvSceneOptions = {};

  if (type === 'stream') {
    const streamUrl = sanitizeTvStreamUrl(src.streamUrl);
    if (streamUrl) out.streamUrl = streamUrl;
    if (typeof src.muted === 'boolean') out.muted = src.muted;
  } else if (type === 'announcement') {
    const title = typeof src.title === 'string' ? src.title.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 120) : '';
    const body = typeof src.body === 'string' ? src.body.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 600) : '';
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

/** Normalizes `scenes[]` and migrates missing/empty arrays to a single default `map_promo` scene. */
export function sanitizeScenes(rawScenes: unknown): TvScene[] {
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
    const id = cleanUniqueId(rec.id, usedIds, type).slice(0, 32);
    const nameRaw =
      typeof rec.name === 'string' ? rec.name.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 60) : '';
    const name = nameRaw || id;
    const options = sanitizeSceneOptions(type, rec.options);
    scenes.push({
      id,
      name,
      type,
      ...(options ? { options } : {}),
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
    screens.push({
      id,
      name,
      sceneId,
      ...(schedule ? { schedule } : {}),
      ...(seasonalTheme ? { seasonalTheme } : {}),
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
    scenes: defaultTvScenes(),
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
  for (const item of (Array.isArray(src.scenes) ? src.scenes : []).slice(0, TV_LIMITS.maxScenes)) {
    if (!item || typeof item !== 'object') continue;
    const opts = (item as Record<string, unknown>).options;
    if (opts && typeof opts === 'object') {
      const streamUrl = (opts as Record<string, unknown>).streamUrl;
      if (typeof streamUrl === 'string' && streamUrl.trim() && !sanitizeTvStreamUrl(streamUrl)) {
        return { code: 'bad_stream_url', message: 'Unsupported stream URL', status: 400 };
      }
    }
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
  const seasonalThemeRaw = sanitizeSeasonalTheme(src.seasonalTheme !== undefined ? src.seasonalTheme : base.seasonalTheme);
  const seasonalTheme = seasonalThemeRaw === 'snow' || seasonalThemeRaw === 'halloween' ? seasonalThemeRaw : undefined;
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
    ...(ticker ? { ticker } : {}),
    ...(announcement ? { announcement } : {}),
    announcementTemplates,
    ...(activeTournament ? { activeTournament } : {}),
    slides,
    qrCards,
    scenes,
    screens,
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
  );
  const qrCards = sanitizeQrCards(
    Array.isArray(src.qrCards) ? src.qrCards : [],
    { isValidImage: isSafePublicTvCardImageRef, publicOnly: true },
  );
  const scenes = sanitizeScenes(src.scenes);
  const validSceneIds = new Set(scenes.map((s) => s.id));
  const fallbackSceneId = scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  const screens = sanitizeScreens(src.screens, validSceneIds, fallbackSceneId);
  const seasonalThemeRaw = sanitizeSeasonalTheme(src.seasonalTheme);
  const seasonalTheme = seasonalThemeRaw === 'snow' || seasonalThemeRaw === 'halloween' ? seasonalThemeRaw : undefined;
  const ticker = sanitizeTicker(src.ticker);
  const announcement = sanitizeAnnouncementOverlay(src.announcement);
  const activeTournament = toPublicTournament(src.activeTournament);

  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
    ...(seasonalTheme ? { seasonalTheme } : {}),
    ...(ticker ? { ticker } : {}),
    ...(announcement ? { announcement } : {}),
    ...(activeTournament ? { activeTournament } : {}),
    slides,
    qrCards,
    scenes,
    screens,
  };
}

/** Strips LAN-only fields and Wi-Fi / LAN-scoped QR cards before publishing to the public club website. */
export function toPublicTvConfig(cfg: TvDisplayConfig): PublicTvDisplayConfig {
  const clean = sanitizeTvConfig(cfg);
  return sanitizePublicTvConfig(clean, clean.updatedAt);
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
    const day = WEEKDAY_MAP[get('weekday')] ?? d.getDay();
    let hour = Number(get('hour'));
    if (hour === 24) hour = 0;
    const min = Number(get('minute'));
    const minute = (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(min) ? min : 0);
    return { day, prevDay: (day + 6) % 7, minute };
  } catch {
    const day = d.getDay();
    return { day, prevDay: (day + 6) % 7, minute: d.getHours() * 60 + d.getMinutes() };
  }
}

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
  const daysEmpty = !days || days.length === 0;
  if (fromMin < toMin) {
    return (daysEmpty || days.includes(day)) && minute >= fromMin && minute < toMin;
  }
  if (fromMin === toMin) {
    return daysEmpty || days.includes(day);
  }
  return ((daysEmpty || days.includes(day)) && minute >= fromMin) || ((daysEmpty || days.includes(prevDay)) && minute < toMin);
}

function parseSlideBoundMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const iso = sanitizeTimestampIso(raw);
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** Returns `true` when `slide.endAt` is a valid timestamp strictly in the past relative to `now`. */
export function isSlideExpired(slide: Pick<TvSlide, 'endAt'>, now: Date | number | string = new Date()): boolean {
  const endMs = parseSlideBoundMs(slide?.endAt);
  if (endMs === null) return false;
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(String(now));
  if (!Number.isFinite(nowMs)) return false;
  return endMs < nowMs;
}

/**
 * Appends `utm_source=tv&utm_medium=screen&utm_campaign=<screenId>` to club website QR URLs
 * without duplicating or overwriting existing UTM params, and leaves non-URL or external links untouched.
 */
export function appendTvQrUtm(qrText: string, screenId: string, siteUrl?: string): string {
  if (typeof qrText !== 'string') return '';
  const trimmed = qrText.trim();
  if (!trimmed || !HTTP_URL_RE.test(trimmed)) return trimmed;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return trimmed;

  if (siteUrl && siteUrl.trim()) {
    try {
      const siteOrigin = new URL(siteUrl.trim().includes('://') ? siteUrl.trim() : `https://${siteUrl.trim()}`);
      const normHost = (h: string) => h.replace(/^www\./i, '').toLowerCase();
      if (normHost(parsed.hostname) !== normHost(siteOrigin.hostname)) {
        return trimmed;
      }
    } catch {
      return trimmed;
    }
  }

  const cleanScreen = sanitizeTvScreenId(screenId);
  if (!parsed.searchParams.has('utm_source')) parsed.searchParams.set('utm_source', 'tv');
  if (!parsed.searchParams.has('utm_medium')) parsed.searchParams.set('utm_medium', 'screen');
  if (!parsed.searchParams.has('utm_campaign')) parsed.searchParams.set('utm_campaign', cleanScreen);
  return parsed.toString();
}

export interface ResolvedScreenState {
  screenId: string;
  scene: TvScene;
  matchedRule: TvScreenScheduleRule | null;
  slides: TvSlide[];
  seasonalTheme: TvSeasonalTheme;
}

/**
 * Pure schedule and banner resolver: computes which scene, matching banners, and seasonal theme
 * are active for `screenId` at timestamp `now` in timezone `tz` (default `Europe/Warsaw`).
 */
export function resolveScreenState(
  config: Pick<TvDisplayConfig, 'scenes' | 'screens' | 'slides' | 'seasonalTheme'>,
  screenId: string,
  now: Date | number | string = new Date(),
  tz = WARSAW_TIMEZONE,
): ResolvedScreenState {
  const cleanId = sanitizeTvScreenId(screenId);
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(String(now));
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const { day, prevDay, minute } = getWallClockInTz(safeNowMs, tz || WARSAW_TIMEZONE);

  const rawScenes = Array.isArray(config?.scenes) ? config.scenes : [];
  const validScenes = rawScenes.filter(
    (sc): sc is TvScene => Boolean(sc && typeof sc.id === 'string' && TV_SCENE_TYPES.includes(sc.type)),
  );
  const scenes = validScenes.length > 0 ? validScenes : defaultTvScenes();
  const sceneById = new Map(scenes.map((sc) => [sc.id, sc]));

  const screens = Array.isArray(config?.screens) ? config.screens : [];
  const screenRec = screens.find((s) => s && s.id === cleanId);

  let matchedRule: TvScreenScheduleRule | null = null;
  let activeScene: TvScene | undefined;

  for (const rule of Array.isArray(screenRec?.schedule) ? screenRec.schedule : []) {
    if (!rule || typeof rule !== 'object') continue;
    const candidate = sceneById.get(rule.sceneId);
    if (!candidate) continue;
    if (matchesDayTimeWindow(rule.days, rule.from, rule.to, day, prevDay, minute)) {
      matchedRule = rule;
      activeScene = candidate;
      break;
    }
  }

  if (!activeScene && screenRec?.sceneId) {
    activeScene = sceneById.get(screenRec.sceneId);
  }
  if (!activeScene) {
    activeScene = scenes[0];
  }

  const nightTag = activeScene.type === 'night' ? (activeScene.options?.slideTag?.trim().toLowerCase() || 'night') : '';
  const slides = (Array.isArray(config?.slides) ? config.slides : []).filter((s): s is TvSlide => {
    if (!s || s.enabled === false || !s.imageDataUrl) return false;
    const startMs = parseSlideBoundMs(s.startAt);
    if (startMs !== null && safeNowMs < startMs) return false;
    const endMs = parseSlideBoundMs(s.endAt);
    if (endMs !== null && safeNowMs > endMs) return false;

    const days = sanitizeDays(s.days);
    const daysEmpty = !days || days.length === 0;
    const timeFrom = sanitizeTimeHHMM(s.timeFrom);
    const timeTo = sanitizeTimeHHMM(s.timeTo);

    if (timeFrom && timeTo) {
      if (!matchesDayTimeWindow(days, timeFrom, timeTo, day, prevDay, minute)) return false;
    } else if (timeFrom) {
      const fromMin = parseHHMM(timeFrom);
      if (fromMin === null || (!daysEmpty && !days.includes(day)) || minute < fromMin) return false;
    } else if (timeTo) {
      const toMin = parseHHMM(timeTo);
      if (toMin === null || (!daysEmpty && !days.includes(day)) || minute >= toMin) return false;
    } else if (!daysEmpty && !days.includes(day)) {
      return false;
    }

    if (nightTag) {
      const tags = Array.isArray(s.tags) ? s.tags.map((t) => String(t).trim().toLowerCase()) : [];
      if (!tags.includes(nightTag)) return false;
    }
    return true;
  });

  const seasonalTheme = screenRec?.seasonalTheme ?? config?.seasonalTheme ?? 'none';

  return {
    screenId: cleanId,
    scene: activeScene,
    matchedRule,
    slides,
    seasonalTheme,
  };
}
