import { appendTvQrUtm } from '../../../protocol/src/tv';
import type {
  ExternalQrApi,
  ResolvedKioskConfig,
  SiteContentPayload,
  StatusPayload,
  TvQrCardPayload,
  TvSlidePayload,
} from '../config';
import type { KioskI18n } from '../i18n';
import type { MapRenderer } from '../mapRenderer';

const SAFE_RASTER_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_LAN_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_RASTER_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
const SAFE_LAN_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg|mp4|webm)$/i;
const SAFE_MEDIA_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm)$/i;
const SAFE_MEDIA_IMG_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png)$/i;
const SAFE_BG_LOCAL_ASSET_RE =
  /^(?:\/tv-assets\/[a-f0-9]{16}|\/media\/[a-f0-9]{16,64}|(?:\.?\/)?assets\/[a-zA-Z0-9._/-]+)\.(?:webp|jpg|jpeg|png)$/i;
const INVISIBLE_OR_SPACE_RE =
  /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const TWITCH_HOSTS = new Set(['twitch.tv', 'www.twitch.tv', 'm.twitch.tv', 'player.twitch.tv']);
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com']);
const TWITCH_CHANNEL_RE = /^[a-zA-Z0-9_]{1,32}$/;
const YOUTUBE_VIDEO_RE = /^[a-zA-Z0-9_-]{11}$/;

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function safeImgSrc(src: unknown, kioskCfg: ResolvedKioskConfig): string {
  if (typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (kioskCfg.mode === 'lan') {
    return SAFE_LAN_DATA_RE.test(trimmed) || SAFE_LAN_LOCAL_RE.test(trimmed) || SAFE_MEDIA_RE.test(trimmed)
      ? trimmed
      : '';
  }
  return SAFE_RASTER_DATA_RE.test(trimmed) || SAFE_RASTER_LOCAL_RE.test(trimmed) || SAFE_MEDIA_RE.test(trimmed)
    ? trimmed
    : '';
}

export function safeCardBgSrc(src: unknown): string {
  if (typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed || trimmed.includes('..')) return '';
  return SAFE_RASTER_DATA_RE.test(trimmed) || SAFE_BG_LOCAL_ASSET_RE.test(trimmed) || SAFE_MEDIA_IMG_RE.test(trimmed)
    ? trimmed
    : '';
}

export function isWifiQrText(v: unknown): boolean {
  return typeof v === 'string' && /^WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ''));
}

export function resolveQrSrc(
  card: TvQrCardPayload,
  kioskCfg: ResolvedKioskConfig,
  screenId: string,
  qrApi?: ExternalQrApi,
): string {
  if (card.qrSource === 'upload') {
    return safeImgSrc(card.qrImageDataUrl, kioskCfg);
  }
  if (card.qrText) {
    const rawText = String(card.qrText);
    const targetText = isWifiQrText(rawText) ? rawText : appendTvQrUtm(rawText, screenId, kioskCfg.siteUrl);
    if (qrApi && typeof qrApi.toDataUrl === 'function') {
      try {
        return qrApi.toDataUrl(targetText);
      } catch {
        return '';
      }
    }
    if (kioskCfg.mode === 'lan') {
      return `${kioskCfg.qrUrl}?text=${encodeURIComponent(targetText)}`;
    }
  }
  return '';
}

export function filterActiveSlides(
  rawSlides: TvSlidePayload[] | undefined,
  kioskCfg: ResolvedKioskConfig,
  filterTag?: string,
): TvSlidePayload[] {
  const tag = filterTag ? filterTag.trim().toLowerCase() : '';
  return (Array.isArray(rawSlides) ? rawSlides : []).filter((s): s is TvSlidePayload => {
    if (!s || s.enabled === false || !safeImgSrc(s.imageDataUrl, kioskCfg)) return false;
    if (!tag) return true;
    const tags = Array.isArray(s.tags) ? s.tags.map((t) => String(t).trim().toLowerCase()) : [];
    return tags.includes(tag);
  });
}

export function slideSignature(slides: TvSlidePayload[], extra = ''): string {
  const refSig = (v: unknown): string => {
    const s = typeof v === 'string' ? v : '';
    return s.length <= 48 ? s : `${s.length}:${s.slice(0, 24)}:${s.slice(-16)}`;
  };
  return JSON.stringify({
    extra,
    slides: slides.map(
      (s) =>
        `${s.id}:${s.enabled}:${s.mode}:${s.title}:${s.subtitle}:${s.durationSec}:${s.focusX ?? 50}:${s.focusY ?? 50}:${s.zoom ?? 1}:${(s.tags || []).join(',')}:${refSig(s.imageDataUrl)}`,
    ),
  });
}

export interface ZoneGroupCount {
  key: string;
  label: string;
  free: number;
  total: number;
  stream: boolean;
}

export function computeZoneGroups(
  status: StatusPayload | null,
  mapRenderer: MapRenderer,
  i18n: KioskI18n,
): ZoneGroupCount[] {
  if (!status || !Array.isArray(status.pcs) || !status.pcs.length) {
    return [
      { key: 'Standard', label: i18n.zoneTitle('Standard'), free: 0, total: 20, stream: false },
      { key: 'Streamer', label: i18n.zoneTitle('Streamer'), free: 0, total: 2, stream: true },
    ];
  }
  const groups: ZoneGroupCount[] = [];
  for (const raw of status.pcs) {
    const state = mapRenderer.normState(raw.state);
    const key = raw.zone || '';
    let group = groups.find((g) => g.key === key);
    if (!group) {
      group = {
        key,
        label: i18n.zoneTitle(key) || i18n.ui('availability.otherZone'),
        free: 0,
        total: 0,
        stream: /stream/i.test(key),
      };
      groups.push(group);
    }
    group.total += 1;
    if (state === 'free') group.free += 1;
  }
  return groups;
}

export function resolveClubStreamEmbedUrl(
  rawUrl: unknown,
  parentHost: string,
  muted: boolean,
): { provider: 'twitch' | 'youtube'; embedUrl: string } | null {
  if (typeof rawUrl !== 'string') return null;
  const cleaned = rawUrl.trim();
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
    return {
      provider: 'twitch',
      embedUrl: `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=${encodeURIComponent(safeParent)}&muted=${muted ? 'true' : 'false'}&autoplay=true`,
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
    return {
      provider: 'youtube',
      embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=${muted ? '1' : '0'}&rel=0&modestbranding=1`,
    };
  }

  return null;
}

/**
 * Determines whether the club's weekend tariff (Fri 00:00 -> Mon 06:00 Warsaw time) is currently active.
 */
export function isWeekendTariffNow(i18n: KioskI18n): boolean {
  const { day, hour } = i18n.clubDayAndMinute();
  if (day === 5 || day === 6 || day === 0) return true;
  if (day === 1 && hour < 6) return true;
  return false;
}

export function resolveActiveTariffLabel(content: SiteContentPayload | null, i18n: KioskI18n): string {
  const weekend = isWeekendTariffNow(i18n);
  const zones = Array.isArray(content?.zones) ? content.zones : [];
  for (const z of zones) {
    if (!z || !Array.isArray(z.rates) || z.rates.length < 2) continue;
    const candidate = weekend ? z.rates[1] : z.rates[0];
    if (candidate?.days) return i18n.t(candidate.days);
  }
  return weekend ? i18n.ui('availability.scenes.weekendTariff') : i18n.ui('availability.scenes.weekdayTariff');
}

export function parseUpdatedDate(updated: unknown): Date | null {
  if (typeof updated === 'number' && Number.isFinite(updated) && updated > 0) {
    return new Date(updated > 1e11 ? updated : updated * 1000);
  }
  if (typeof updated === 'string' && updated.trim()) {
    const ms = Date.parse(updated);
    if (!Number.isNaN(ms)) return new Date(ms);
  }
  return null;
}

export interface ReservedPcSummary {
  count: number;
  labelText: string;
}

export function summarizeReservedPcs(
  status: StatusPayload | null,
  mapRenderer: MapRenderer,
  i18n: KioskI18n,
): ReservedPcSummary {
  if (!status || !Array.isArray(status.pcs)) return { count: 0, labelText: '' };
  const reserved = status.pcs.filter((p) => mapRenderer.normState(p?.state) === 'reserved');
  if (!reserved.length) return { count: 0, labelText: '' };
  const parts = reserved.slice(0, 4).map((p) => {
    const num =
      typeof p.pos === 'number' && Number.isInteger(p.pos)
        ? p.pos
        : typeof p.id === 'number' && Number.isInteger(p.id)
          ? p.id
          : String(p.id ?? p.name ?? '').replace(/^.*:/, '');
    const fromDate = p.reservedFrom
      ? parseUpdatedDate(p.reservedFrom)
      : p.since
        ? parseUpdatedDate(p.since)
        : null;
    const sinceTxt = fromDate ? i18n.ui('availability.since.reserved', { time: i18n.formatClubTime(fromDate) }) : '';
    return sinceTxt ? `PC ${num} (${sinceTxt})` : `PC ${num}`;
  });
  const suffix = reserved.length > 4 ? ` +${reserved.length - 4}` : '';
  return { count: reserved.length, labelText: `${parts.join(' · ')}${suffix}` };
}
