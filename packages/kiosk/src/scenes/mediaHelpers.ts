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
import {
  appendTvQrUtm,
  isSlideActiveAt,
  isWifiQrText,
  looksLikeWifiLabel,
  resolveStreamEmbedUrl,
} from '../../../protocol/src/tv';

export { isWifiQrText };

const SAFE_RASTER_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_LAN_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_RASTER_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
const SAFE_LAN_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg|mp4|webm)$/i;
const SAFE_MEDIA_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm)$/i;
const SAFE_MEDIA_IMG_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png)$/i;
const SAFE_BG_LOCAL_ASSET_RE =
  /^(?:\/tv-assets\/[a-f0-9]{16}|\/media\/[a-f0-9]{16,64}|(?:\.?\/)?assets\/[a-zA-Z0-9._/-]+)\.(?:webp|jpg|jpeg|png)$/i;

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

function qrCardScope(c: TvQrCardPayload): 'lan' | 'public' | 'both' {
  const raw = typeof c.scope === 'string' ? c.scope.trim().toLowerCase() : '';
  if (raw === 'lan' || raw === 'public' || raw === 'both') return raw;
  return isWifiQrText(c.qrText) || looksLikeWifiLabel(c.label, c.sublabel) ? 'lan' : 'both';
}

/**
 * Same rules as /api/tv-config and @vade/protocol: Wi-Fi and hall-only cards never show on the public screen
 * ("WIFI:" anywhere in the text, label or sublabel; a card without a valid scope that looks like Wi-Fi is hall-only);
 * public-only cards never show in the hall.
 */
export function isCardForScreen(c: TvQrCardPayload | null | undefined, mode: ResolvedKioskConfig['mode']): boolean {
  if (!c || typeof c !== 'object' || c.enabled === false) return false;
  const scope = qrCardScope(c);
  if (mode === 'lan') return scope !== 'public';
  return scope !== 'lan' && !isWifiQrText(c.qrText) && !isWifiQrText(c.label) && !isWifiQrText(c.sublabel);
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
  nowMs: number = Date.now(),
  tz = 'Europe/Warsaw',
): TvSlidePayload[] {
  const tag = filterTag ? filterTag.trim().toLowerCase() : '';
  return (Array.isArray(rawSlides) ? rawSlides : []).filter((s): s is TvSlidePayload => {
    if (!s || s.enabled === false || !safeImgSrc(s.imageDataUrl, kioskCfg)) return false;
    // startAt / endAt window, weekdays and daily hours (Europe/Warsaw) — the same rule as resolveScreenState;
    // the 5 s tick re-renders when a slide enters or leaves it.
    if (!isSlideActiveAt(s, nowMs, tz)) return false;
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
        `${s.id}:${s.enabled}:${s.mode}:${s.title}:${s.subtitle}:${s.durationSec}:${s.focusX ?? 50}:${s.focusY ?? 50}:${s.zoom ?? 1}:${s.fit ?? 'cover'}:${(s.screens || []).join(',')}:${(s.tags || []).join(',')}:${refSig(s.imageDataUrl)}:${s.startAt ?? ''}:${s.endAt ?? ''}:${(s.days || []).join(',')}:${s.timeFrom ?? ''}:${s.timeTo ?? ''}`,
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
    if (!raw || typeof raw !== 'object') continue;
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

/**
 * Twitch / YouTube player URL for a stream link: https only, known hosts and a valid channel / video id only
 * (the same resolver as @vade/protocol), so the iframe never gets an arbitrary src.
 */
export function resolveClubStreamEmbedUrl(
  rawUrl: unknown,
  parentHost: string,
  muted: boolean,
): { provider: 'twitch' | 'youtube'; embedUrl: string } | null {
  const resolved = resolveStreamEmbedUrl(rawUrl, parentHost, muted);
  return resolved ? { provider: resolved.provider, embedUrl: resolved.embedUrl } : null;
}

/**
 * Determines whether the club's weekend tariff (Fri 00:00 -> Mon 06:00 Warsaw time) is currently active.
 */
export function isWeekendTariffNow(i18n: KioskI18n, now: Date = new Date()): boolean {
  const { day, hour } = i18n.clubDayAndMinute(now);
  if (day === 5 || day === 6 || day === 0) return true;
  if (day === 1 && hour < 6) return true;
  return false;
}

export function resolveActiveTariffLabel(content: SiteContentPayload | null, i18n: KioskI18n, now: Date = new Date()): string {
  const weekend = isWeekendTariffNow(i18n, now);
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
