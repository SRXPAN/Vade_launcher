/**
 * Media library, visual v2: pure logic behind "where is this file shown and what disappears without it".
 * Everything here works on the data MediaView already has (R2 list, local TV config, local site content and the
 * main process's set of keys in use), so the panel never shows invented numbers.
 */
import {
  DEFAULT_TV_SCREEN_ID,
  extractMediaKey,
  resolveScreenState,
  type MediaItem,
  type SiteContent,
  type TvDisplayConfig,
  type TvSceneType,
} from '@vade/protocol';
import type { MediaUsageRef } from '../../shared/mediaUsage';

/**
 * - `shown`: referenced by the local TV config or site content (we can say where);
 * - `published`: not in the local configs, but the main process found it in a published config or as a local TV image;
 * - `unknown`: the published configs could not be checked, so nobody knows;
 * - `unused`: shown nowhere: safe to delete.
 */
export type MediaUseStatus = 'shown' | 'published' | 'unknown' | 'unused';

export type MediaVizFilter = 'all' | 'shown' | 'unused' | 'image' | 'video';

/** Same rule as MediaView's `isUsed` (and the main-process guard): anything not provably unused counts as used. */
export function mediaUseStatus(
  key: string,
  usageMap: Readonly<Record<string, MediaUsageRef[] | undefined>>,
  usedKeys: ReadonlySet<string> | null,
): MediaUseStatus {
  if ((usageMap[key]?.length ?? 0) > 0) return 'shown';
  if (usedKeys === null) return 'unknown';
  return usedKeys.has(key) ? 'published' : 'unused';
}

export function matchesMediaFilter(item: Pick<MediaItem, 'kind'>, status: MediaUseStatus, filter: MediaVizFilter): boolean {
  if (filter === 'image') return item.kind === 'image';
  if (filter === 'video') return item.kind === 'video';
  if (filter === 'shown') return status === 'shown' || status === 'published';
  if (filter === 'unused') return status === 'unused';
  return true;
}

export type MediaFilterCounts = Record<MediaVizFilter, number>;

export function mediaFilterCounts(items: ReadonlyArray<MediaItem>, statusOf: (key: string) => MediaUseStatus): MediaFilterCounts {
  const counts: MediaFilterCounts = { all: 0, shown: 0, unused: 0, image: 0, video: 0 };
  for (const item of items) {
    const status = statusOf(item.key);
    for (const f of ['all', 'shown', 'unused', 'image', 'video'] as const) {
      if (matchesMediaFilter(item, status, f)) counts[f]++;
    }
  }
  return counts;
}

export interface MediaStorageSplit {
  totalBytes: number;
  /** Files guests can see (local or published use). */
  shownBytes: number;
  /** Files shown nowhere: deleting them changes nothing. */
  unusedBytes: number;
  unusedCount: number;
  /** Files whose use could not be checked. */
  unknownBytes: number;
}

export function mediaStorageSplit(items: ReadonlyArray<MediaItem>, statusOf: (key: string) => MediaUseStatus): MediaStorageSplit {
  const out: MediaStorageSplit = { totalBytes: 0, shownBytes: 0, unusedBytes: 0, unusedCount: 0, unknownBytes: 0 };
  for (const item of items) {
    const size = Number.isFinite(item.size) && item.size > 0 ? item.size : 0;
    out.totalBytes += size;
    const status = statusOf(item.key);
    if (status === 'unused') {
      out.unusedBytes += size;
      out.unusedCount++;
    } else if (status === 'unknown') {
      out.unknownBytes += size;
    } else {
      out.shownBytes += size;
    }
  }
  return out;
}

/** A TV screen as the panel names it: its own name, else "TV <number>" (same order as the TV studio). */
export interface MediaScreenRef {
  id: string;
  name: string;
  number: number;
}

export function mediaScreens(cfg: Pick<TvDisplayConfig, 'screens'>): MediaScreenRef[] {
  const list = (Array.isArray(cfg.screens) ? cfg.screens : []).filter((s) => s && typeof s.id === 'string' && s.id);
  const src = list.length > 0 ? list : [{ id: DEFAULT_TV_SCREEN_ID, name: '' }];
  return src.map((s, i) => ({ id: s.id, name: (s.name ?? '').trim(), number: i + 1 }));
}

export type MediaUseRowKind = 'slide' | 'qr' | 'qr-bg' | 'gallery';

/** Why a TV item that uses the file is not on any screen right now. */
export type MediaIdleReason = 'off' | 'not-now' | 'unused-part';

export interface MediaUseRow {
  kind: MediaUseRowKind;
  /** 1-based number in its editor list (TV studio banner / QR card, site gallery item). */
  index: number;
  label?: string;
  /** TV screen that shows it right now; null for the website and for TV items no screen shows now. */
  screen: MediaScreenRef | null;
  /** Guests see it right now (on this screen / in the site gallery). */
  live: boolean;
  idle?: MediaIdleReason;
  /** 1-based position among what guests see there; 0 when not live. */
  position: number;
  /** How many such items guests see there now (banners on this screen, QR cards, gallery items); 0 when not live. */
  total: number;
}

/** Scene types that show the banner rotation / the QR cards row (as in the kiosk and the TV studio preview). */
const SLIDE_SCENES: ReadonlySet<TvSceneType> = new Set<TvSceneType>(['map_promo', 'promo_full', 'night']);
const QR_SCENES: ReadonlySet<TvSceneType> = new Set<TvSceneType>(['map_promo']);

function galleryCaption(caption: unknown): string | undefined {
  if (typeof caption === 'string') return caption.trim() || undefined;
  if (caption && typeof caption === 'object') {
    const c = caption as Record<string, unknown>;
    for (const lang of ['pl', 'uk', 'en', 'ru']) {
      const v = c[lang];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return undefined;
}

/**
 * Every place the file is used, one row per place guests can see: a banner on each TV that shows it right now
 * (with its position in that TV's rotation), a QR card (or its background) on each TV with the QR row, a site
 * gallery item. TV items that use the file but are not on a screen now (switched off, outside their time window,
 * no TV on a layout that shows them) get one "idle" row, so nothing referenced is hidden from the admin.
 */
export function mediaUseRows(
  key: string,
  cfg: TvDisplayConfig,
  site: Pick<SiteContent, 'gallery'>,
  now: Date | number = Date.now(),
): MediaUseRow[] {
  const clean = extractMediaKey(key);
  if (!clean) return [];
  const matches = (url: string | undefined) => typeof url === 'string' && extractMediaKey(url) === clean;
  const states = mediaScreens(cfg).map((screen) => ({ screen, state: resolveScreenState(cfg, screen.id, now) }));
  const rows: MediaUseRow[] = [];
  const idle = (base: Pick<MediaUseRow, 'kind' | 'index' | 'label'>, reason: MediaIdleReason): MediaUseRow => ({
    ...base,
    screen: null,
    live: false,
    idle: reason,
    position: 0,
    total: 0,
  });

  (Array.isArray(cfg.slides) ? cfg.slides : []).forEach((slide, i) => {
    if (!slide || !matches(slide.imageDataUrl)) return;
    const label = slide.title?.trim() || undefined;
    const base = { kind: 'slide' as const, index: i + 1, ...(label ? { label } : {}) };
    if (slide.enabled === false) {
      rows.push(idle(base, 'off'));
      return;
    }
    let onScreen = false;
    for (const { screen, state } of states) {
      if (!SLIDE_SCENES.has(state.scene.type)) continue;
      const pos = state.slides.indexOf(slide);
      if (pos < 0) continue;
      onScreen = true;
      rows.push({ ...base, screen, live: true, position: pos + 1, total: state.slides.length });
    }
    if (!onScreen) rows.push(idle(base, 'not-now'));
  });

  const cards = Array.isArray(cfg.qrCards) ? cfg.qrCards : [];
  const enabledCards = cards.filter((c) => c && c.enabled !== false);
  const qrScreens = states.filter((x) => QR_SCENES.has(x.state.scene.type)).map((x) => x.screen);
  cards.forEach((card, i) => {
    if (!card) return;
    const label = card.label?.trim() || undefined;
    const roles: Array<{ kind: 'qr' | 'qr-bg'; inUse: boolean }> = [];
    if (matches(card.qrImageDataUrl)) roles.push({ kind: 'qr', inUse: card.qrSource === 'upload' });
    if (matches(card.bgImageDataUrl)) roles.push({ kind: 'qr-bg', inUse: card.bgType === 'image' });
    for (const role of roles) {
      const base = { kind: role.kind, index: i + 1, ...(label ? { label } : {}) };
      if (card.enabled === false) rows.push(idle(base, 'off'));
      else if (!role.inUse) rows.push(idle(base, 'unused-part'));
      else if (qrScreens.length === 0) rows.push(idle(base, 'not-now'));
      else {
        const position = enabledCards.indexOf(card) + 1;
        for (const screen of qrScreens) rows.push({ ...base, screen, live: true, position, total: enabledCards.length });
      }
    }
  });

  const gallery = Array.isArray(site.gallery) ? site.gallery : [];
  gallery.forEach((item, i) => {
    if (!item || !matches(item.src)) return;
    const label = galleryCaption(item.caption);
    rows.push({
      kind: 'gallery',
      index: i + 1,
      ...(label ? { label } : {}),
      screen: null,
      live: true,
      position: i + 1,
      total: gallery.length,
    });
  });

  return rows;
}

export interface MediaUseSummary {
  /** Places guests see the file right now. */
  live: number;
  /** References that guests do not see right now. */
  idle: number;
  /** The file is used by the TV config (any row) / by the site content. */
  tv: boolean;
  site: boolean;
}

export function summarizeMediaUse(rows: ReadonlyArray<MediaUseRow>): MediaUseSummary {
  return {
    live: rows.filter((r) => r.live).length,
    idle: rows.filter((r) => !r.live).length,
    tv: rows.some((r) => r.kind !== 'gallery'),
    site: rows.some((r) => r.kind === 'gallery'),
  };
}

/** Library size before → after deleting one file / all files shown nowhere. */
export function mediaBytesAfterDelete(totalBytes: number, removedBytes: number): number {
  return Math.max(0, totalBytes - Math.max(0, removedBytes));
}
