import { isSafeMediaImageUrl, isSafeMediaUrl } from './media';
import { deriveSiteEndpointUrl } from './siteUrl';
import { sanitizeTimestampIso } from './warsawTime';
import type {
  PublicTvDisplayConfig,
  PublicTvScene,
  PublicTvScreenConfig,
  TvAnnouncementSeverity,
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
  TvSlide,
  TvSlideMode,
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
] as const;

export const TV_LIMITS = {
  maxSlides: 8,
  maxQrCards: 4,
  maxScreens: 64,
  maxScenes: 24,
  minDurationSec: 5,
  maxDurationSec: 30,
  defaultDurationSec: 8,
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
const SAFE_LOCAL_ASSET_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg)$/i;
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
  return matchesSafeImageRef(v, SAFE_DATA_IMAGE_RE, SAFE_LOCAL_ASSET_RE) || isSafeMediaImageUrl(v);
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
    const tags = sanitizeSlideTags(s.tags);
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
      ...(tags ? { tags } : {}),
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
    screens.push({
      id,
      name,
      sceneId,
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

  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
    localServerEnabled,
    localServerPort,
    autoPublish,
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
  const scenes = sanitizeScenes(src.scenes);
  const validSceneIds = new Set(scenes.map((s) => s.id));
  const fallbackSceneId = scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  // Scene names are editor labels: they stay in the LAN like screen names.
  const publicScenes: PublicTvScene[] = scenes.map(({ name: _name, ...rest }) => rest);
  // Public payload: screen ids (the site's heartbeat allow-list) and scenes only — names stay in the LAN.
  const screens: PublicTvScreenConfig[] = sanitizeScreens(src.screens, validSceneIds, fallbackSceneId).map(
    ({ id, sceneId }) => ({ id, sceneId }),
  );

  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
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
