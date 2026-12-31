import {
  DEFAULT_TV_SCENE_ID,
  isValidTvScreenId,
  qrToSvgDataUrl,
  TV_LIMITS,
  WARSAW_TIMEZONE,
  type DisplayPowerMethod,
  type TvDisplayConfig,
  type TvScene,
  type TvSceneType,
  type TvScreenConfig,
} from '@vade/protocol';
import type { TvVideoImportErrorCode } from '../../shared/api';
import { estimateDataUrlBytes } from '../imageOpt';

export type TrFn = (key: string, vars?: Record<string, string | number>) => string;
export type MutateDraft = (fn: (next: TvDisplayConfig) => void) => void;

export const SCENE_TYPE_KEY: Record<TvSceneType, string> = {
  map_promo: 'tv.sceneType.map_promo',
  map_only: 'tv.sceneType.map_only',
  promo_full: 'tv.sceneType.promo_full',
  prices: 'tv.sceneType.prices',
  stream: 'tv.sceneType.stream',
  announcement: 'tv.sceneType.announcement',
  night: 'tv.sceneType.night',
  tournament: 'tv.sceneType.tournament',
};

export const SCENE_DESC_KEY: Record<TvSceneType, string> = {
  map_promo: 'tv.layoutDesc.map_promo',
  map_only: 'tv.layoutDesc.map_only',
  promo_full: 'tv.layoutDesc.promo_full',
  prices: 'tv.layoutDesc.prices',
  stream: 'tv.layoutDesc.stream',
  announcement: 'tv.layoutDesc.announcement',
  night: 'tv.layoutDesc.night',
  tournament: 'tv.layoutDesc.tournament',
};

export const DISPLAY_METHOD_KEY: Partial<Record<DisplayPowerMethod, string>> = {
  cec: 'tv.displayMethodCec',
  monitor: 'tv.displayMethodMonitor',
  'dry-run': 'tv.displayMethodDryRun',
};

export const TV_VIDEO_ERR_KEY: Record<TvVideoImportErrorCode, string> = {
  unsupported_format: 'tv.videoErr.unsupported_format',
  too_large: 'tv.videoErr.too_large',
  read_failed: 'tv.videoErr.read_failed',
};

export const QR_BG_PRESETS = ['#161b26', '#0f172a', '#142622', '#251636', '#241717'] as const;

export function nextUniqueId(prefix: string, existingIds: string[], maxLen = 48): string {
  const used = new Set(existingIds);
  const stamp = Date.now().toString(36);
  let candidate = `${prefix}-${stamp}`.slice(0, maxLen);
  let idx = 1;
  while (used.has(candidate)) candidate = `${prefix}-${stamp}-${idx++}`.slice(0, maxLen);
  return candidate;
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function clampInt(raw: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

export function safeQrDataUrl(text: string): { dataUrl: string | null; tooLong: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { dataUrl: null, tooLong: false };
  try {
    return { dataUrl: qrToSvgDataUrl(trimmed), tooLong: false };
  } catch {
    return { dataUrl: null, tooLong: true };
  }
}

export function fmtLogTime(iso: string, locale: string): string {
  try {
    return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function kbOf(dataUrl: string | undefined): number {
  if (!dataUrl) return 0;
  return Math.max(1, Math.round(estimateDataUrlBytes(dataUrl) / 1024));
}

export function isVideoMediaRef(ref: string | undefined): boolean {
  return typeof ref === 'string' && /\.(?:mp4|webm)$/i.test(ref.trim());
}

export function resolvePreviewMediaUrl(ref: string | undefined, lanBaseUrl: string, siteUrl: string): string {
  const trimmed = (ref ?? '').trim();
  if (!trimmed) return '';
  const lan = lanBaseUrl.replace(/\/$/, '');
  if (/^\/tv-assets\//i.test(trimmed)) return `${lan}${trimmed}`;
  if (/^\/media\//i.test(trimmed)) {
    if (lan) return `${lan}${trimmed}`;
    try {
      return `${new URL(siteUrl.trim()).origin}${trimmed}`;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

/** Value of a `datetime-local` input in club time (Europe/Warsaw) for a stored timestamp. */
export function toWarsawDatetimeLocal(raw: string | null | undefined): string {
  if (!raw) return '';
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: WARSAW_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00';
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
  } catch {
    return '';
  }
}

/** HH:MM of a timestamp in club time. */
export function warsawTime(iso: string | null | undefined): string {
  return toWarsawDatetimeLocal(iso).slice(11);
}

export function isClubWebsiteHttpUrl(qrText: string | undefined, siteUrl: string): boolean {
  const raw = (qrText ?? '').trim();
  if (!/^https?:\/\//i.test(raw)) return false;
  // Same rule as appendTvQrUtm: without a configured website URL no link gets UTM tags.
  if (!siteUrl.trim()) return false;
  try {
    const host = (u: string) => new URL(u).hostname.replace(/^www\./i, '').toLowerCase();
    return host(raw) === host(siteUrl.trim());
  } catch {
    return false;
  }
}

/** The TV's saved record, created on first use: a TV that only connected so far gets one with its first setting. */
export function ensureScreen(d: TvDisplayConfig, screenId: string): TvScreenConfig | null {
  const found = d.screens.find((s) => s.id === screenId);
  if (found) return found;
  if (!isValidTvScreenId(screenId) || d.screens.length >= TV_LIMITS.maxScreens) return null;
  const created: TvScreenConfig = { id: screenId, name: '', sceneId: d.scenes[0]?.id ?? DEFAULT_TV_SCENE_ID };
  d.screens.push(created);
  return created;
}

/** Adds a scene of `type` with sensible options and returns it (null when the limit is reached). */
export function addScene(d: TvDisplayConfig, type: TvSceneType, name: string): TvScene | null {
  if (d.scenes.length >= TV_LIMITS.maxScenes) return null;
  const same = d.scenes.filter((s) => s.type === type).length;
  const scene: TvScene = {
    id: nextUniqueId('scene', d.scenes.map((s) => s.id), 32),
    name: same > 0 ? `${name} ${same + 1}` : name,
    type,
    ...(type === 'night' ? { options: { dimOpacity: 0.58, slideTag: 'night' } } : {}),
    ...(type === 'prices' ? { options: { pricesLayout: 'table' as const } } : {}),
  };
  d.scenes.push(scene);
  return scene;
}

/** Removes a scene together with everything that points at it. */
export function removeScene(d: TvDisplayConfig, sceneId: string): void {
  if (d.scenes.length <= 1) return;
  d.scenes = d.scenes.filter((s) => s.id !== sceneId);
  const fallbackId = d.scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  for (const scr of d.screens) {
    if (scr.sceneId === sceneId) scr.sceneId = fallbackId;
    if (scr.override?.sceneId === sceneId) delete scr.override;
    if (scr.schedule) scr.schedule = scr.schedule.filter((r) => r.sceneId !== sceneId);
  }
  if (d.schedule) d.schedule = d.schedule.filter((r) => r.sceneId !== sceneId);
}
