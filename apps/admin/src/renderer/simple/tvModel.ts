/** Pure logic of the simple "TV screens" tab: which pictures a TV can show, what decides its picture, and banner dates. */
import {
  forceTvScene,
  isForScreen,
  isSlideActiveAt,
  isSlideExpired,
  jsonEqual,
  resolveScreenState,
  sanitizeTimestampIso,
  scheduleForScreen,
  switchTvScene,
  TV_LIMITS,
  type PublicTvScene,
  type TvDisplayConfig,
  type TvScene,
  type TvSceneType,
  type TvSlide,
} from '@vade/protocol';
import { addScene, ensureScreen, nextUniqueId, toWarsawDatetimeLocal, warsawTime } from '../tv/tvHelpers';

/* ---------- pictures ---------- */

/** Pictures offered on every TV, the most used first. Notices and the night picture appear only if the owner made them. */
const ALWAYS_OFFERED: readonly TvSceneType[] = ['map_promo', 'map_only', 'prices', 'promo_full', 'stream', 'tournament'];
const WITH_BANNERS: readonly TvSceneType[] = ['map_promo', 'promo_full', 'night'];

export interface TvPicture {
  scene: TvScene;
  /** false: there is no such scene yet, it is made when the picture is chosen */
  exists: boolean;
  /** The owner made several scenes of this kind: the kind alone does not tell them apart */
  many: boolean;
}

export const showsBanners = (type: TvSceneType): boolean => WITH_BANNERS.includes(type);

export function picturesFor(cfg: TvDisplayConfig, screenId: string): TvPicture[] {
  const own = cfg.scenes.filter((s) => isForScreen(s, screenId));
  const extra = (['night', 'announcement'] as TvSceneType[]).filter((type) => own.some((s) => s.type === type));
  return [...ALWAYS_OFFERED, ...extra].flatMap((type): TvPicture[] => {
    const same = own.filter((s) => s.type === type);
    if (same.length > 0) return same.map((scene) => ({ scene, exists: true, many: same.length > 1 }));
    if (cfg.scenes.length >= TV_LIMITS.maxScenes) return [];
    return [{ scene: { id: `new:${type}`, name: '', type, ...(type === 'prices' ? { options: { pricesLayout: 'table' as const } } : {}) }, exists: false, many: false }];
  });
}

const screenOf = (cfg: TvDisplayConfig, id: string) => cfg.screens.find((s) => s.id === id);

/** The picture of this TV in the draft was chosen by hand and is not saved yet. */
export function isTvChanged(draft: TvDisplayConfig, saved: TvDisplayConfig, screenId: string): boolean {
  const key = (cfg: TvDisplayConfig) => {
    const s = screenOf(cfg, screenId);
    return s ? { sceneId: s.sceneId, override: s.override } : null;
  };
  return !jsonEqual(key(draft), key(saved));
}

function restoreScreen(d: TvDisplayConfig, saved: TvDisplayConfig, screenId: string): void {
  const was = screenOf(saved, screenId);
  const screen = screenOf(d, screenId);
  if (!was) d.screens = d.screens.filter((s) => s.id !== screenId);
  else if (screen) {
    screen.sceneId = was.sceneId;
    if (was.override) screen.override = { ...was.override };
    else delete screen.override;
  }
}

/** Scenes made while trying pictures out and not used in the end; saved scenes are never touched. */
function dropTrials(d: TvDisplayConfig, saved: TvDisplayConfig): void {
  const used = new Set([...d.screens.flatMap((s) => [s.sceneId, s.override?.sceneId, ...(s.schedule ?? []).map((r) => r.sceneId)]), ...(d.schedule ?? []).map((r) => r.sceneId)]);
  d.scenes = d.scenes.filter((s) => used.has(s.id) || saved.scenes.some((x) => x.id === s.id));
}

/** Undoes the unsaved choice of one TV. */
export function putBack(d: TvDisplayConfig, saved: TvDisplayConfig, screenId: string): void {
  restoreScreen(d, saved, screenId);
  dropTrials(d, saved);
}

/**
 * Chooses the picture of one TV: for `minutes` over its usual one, or (null) as its usual picture from now on. Always
 * counted from the saved state, so trying several pictures leaves no trace of the ones in between.
 */
export function showOnTv(d: TvDisplayConfig, saved: TvDisplayConfig, screenId: string, picture: TvPicture, newName: string, minutes: number | null, nowMs: number): void {
  restoreScreen(d, saved, screenId);
  const scene = picture.exists ? d.scenes.find((s) => s.id === picture.scene.id) : addScene(d, picture.scene.type, newName);
  if (scene && ensureScreen(d, screenId)) {
    if (minutes === null) switchTvScene(d, screenId, scene.id, nowMs);
    else forceTvScene(d, screenId, scene.id, minutes, nowMs);
  }
  dropTrials(d, saved);
}

/** Ends a temporary picture before its time: the TV goes back to its schedule or usual picture. */
export function endTemporary(d: TvDisplayConfig, screenId: string): void {
  const screen = screenOf(d, screenId);
  if (screen) delete screen.override;
}

/* ---------- why this picture, and what comes next ---------- */

/** The next moment (within a day, or the end of the temporary picture) when this TV changes its picture by itself. */
export function nextChange(cfg: TvDisplayConfig, screenId: string, nowMs: number): { at: number; scene: PublicTvScene } | null {
  const rec = screenOf(cfg, screenId);
  const now = resolveScreenState(cfg, screenId, nowMs).scene.id;
  const minutes = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };
  const start = Math.floor(nowMs / 60_000) * 60_000;
  const nowMin = minutes(warsawTime(new Date(nowMs).toISOString()));
  const moments = new Set<number>();
  for (const rule of scheduleForScreen(rec?.schedule, cfg.schedule, screenId)) {
    for (const edge of [rule.from, rule.to]) {
      const left = (minutes(edge) - nowMin + 1440) % 1440 || 1440;
      if (Number.isFinite(left)) moments.add(start + left * 60_000);
    }
  }
  const until = rec?.override?.until ? Date.parse(rec.override.until) : NaN;
  if (until > nowMs) moments.add(until);
  for (const at of [...moments].sort((a, b) => a - b)) {
    const { scene } = resolveScreenState(cfg, screenId, at);
    if (scene.id !== now) return { at, scene };
  }
  return null;
}

/**
 * - stay: until somebody changes it; held: the same, but a schedule is waiting behind it
 * - later: usual picture, the schedule changes it at `at`
 * - timed: temporary, ends at `at`
 * - rule: the schedule put it here, until `at`; ruled: the schedule, with no change within a day
 */
export type TvWhy = { kind: 'stay' | 'held' | 'ruled' } | { kind: 'later' | 'timed' | 'rule'; at: number; scene: PublicTvScene };

export function whyThis(cfg: TvDisplayConfig, screenId: string, nowMs: number): TvWhy {
  const state = resolveScreenState(cfg, screenId, nowMs);
  const next = nextChange(cfg, screenId, nowMs);
  if (state.override) {
    if (next) return { kind: state.override.until && Date.parse(state.override.until) === next.at ? 'timed' : 'later', ...next };
    const waiting = !state.override.until && (state.matchedRule !== null || scheduleForScreen(screenOf(cfg, screenId)?.schedule, cfg.schedule, screenId).length > 0);
    return { kind: waiting ? 'held' : 'stay' };
  }
  if (state.matchedRule) return next ? { kind: 'rule', ...next } : { kind: 'ruled' };
  return next ? { kind: 'later', ...next } : { kind: 'stay' };
}

/* ---------- new TV ---------- */

/** Address name for one more TV: each needs its own, two TVs with the same one are treated as a single TV. */
export function freeScreenId(ids: string[]): string {
  if (ids.length === 0) return 'default';
  let n = ids.length + 1;
  while (ids.includes(`tv-${n}`)) n++;
  return `tv-${n}`;
}

/* ---------- days ---------- */

export const dayOf = (ms: number): string => toWarsawDatetimeLocal(new Date(ms).toISOString()).slice(0, 10);

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** End of a banner whose last day is `day`: midnight after it, club time. */
export function endAfter(day: string): string | undefined {
  return sanitizeTimestampIso(`${addDays(day, 1)}T00:00`) ?? undefined;
}

/** Last day of a banner; `time` only when it ends in the middle of the day. */
export function lastDay(slide: Pick<TvSlide, 'endAt'>): { day: string; time: string } | null {
  const ms = Date.parse(sanitizeTimestampIso(slide.endAt) ?? '');
  if (!Number.isFinite(ms)) return null;
  const time = warsawTime(new Date(ms).toISOString());
  return time === '00:00' ? { day: dayOf(ms - 60_000), time: '' } : { day: dayOf(ms), time };
}

/** The first day the banner can be seen: "a week" counts from here. */
export function firstDay(slide: Pick<TvSlide, 'startAt'>, nowMs: number): string {
  const start = Date.parse(sanitizeTimestampIso(slide.startAt) ?? '');
  return dayOf(Number.isFinite(start) ? Math.max(start, nowMs) : nowMs);
}

export function isDay(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(`${text}T00:00:00Z`)) && addDays(text, 0) === text;
}

export type DayProblem = 'bad' | 'past' | 'far';

/** What is wrong with a typed last day; far: a slip in the year. */
export function dayProblem(day: string, first: string): DayProblem | null {
  if (!isDay(day)) return 'bad';
  if (day < first) return 'past';
  return day > addDays(first, 730) ? 'far' : null;
}

/* ---------- banners ---------- */

/** A picture narrower than this looks blurred on a TV. */
export const SMALL_PICTURE = 800;

/** A new banner. A picture of another shape than a TV is shown whole: cropping would cut its text off. */
export function newBanner(existing: string[], picture: { dataUrl: string; width: number; height: number }): TvSlide {
  const ratio = picture.width / picture.height;
  return {
    id: nextUniqueId('slide', existing),
    enabled: true,
    imageDataUrl: picture.dataUrl,
    mode: 'image_only',
    ...(ratio < 1.5 || ratio > 2.1 ? { fit: 'contain' as const } : {}),
  };
}

export type BannerState = 'off' | 'ended' | 'waiting' | 'nowhere' | 'hidden' | 'asleep' | 'seen';

/** Is the banner on any TV now, and if not, why. `withBanners`: the TV's picture has a place for this banner. */
export function bannerState(slide: TvSlide, tvs: Array<{ id: string; online: boolean; withBanners: boolean }>, nowMs: number): { state: BannerState; ids: string[] } {
  if (!slide.enabled) return { state: 'off', ids: [] };
  if (isSlideExpired(slide, nowMs)) return { state: 'ended', ids: [] };
  const mine = tvs.filter((x) => isForScreen(slide, x.id));
  if (mine.length === 0) return { state: 'nowhere', ids: [] };
  if (!isSlideActiveAt(slide, nowMs)) return { state: 'waiting', ids: [] };
  const seen = mine.filter((x) => x.withBanners);
  if (seen.length === 0) return { state: 'hidden', ids: mine.map((x) => x.id) };
  const on = seen.filter((x) => x.online);
  return on.length > 0 ? { state: 'seen', ids: on.map((x) => x.id) } : { state: 'asleep', ids: seen.map((x) => x.id) };
}
