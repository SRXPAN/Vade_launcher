/** Per-TV routing: what exactly one TV gets, what it shows when its scene is empty, and "show this scene now". */
import { parseHHMM } from './schedule';
import {
  activeOverride,
  DEFAULT_TV_SCENE_ID,
  isForScreen,
  resolveActiveAnnouncement,
  resolvePricesView,
  resolveScreenState,
  sanitizeTvScreenId,
  scheduleForScreen,
  selectSceneSlides,
  TV_LIMITS,
  tvZoneKey,
  withSharedSchedule,
  type ResolvedScreenState,
  type TvScreenStateInput,
} from './tv';
import type {
  PublicTvScene,
  TvAnnouncementOverlay,
  TvDisplayConfig,
  TvScheduleRule,
  TvScreenConfig,
  TvScreenScheduleRule,
} from './types';
import { WARSAW_TIMEZONE } from './warsawTime';

/** Scene id of the built-in hall map shown when nothing else on the TV has content. */
export const TV_FALLBACK_SCENE_ID = '__fallback__' as const;

/** The config one LAN TV receives: only content meant for it, and only its own screen record (with the shared schedule). */
export function filterTvConfigForScreen(cfg: TvDisplayConfig, rawScreenId: string): TvDisplayConfig {
  const screenId = sanitizeTvScreenId(rawScreenId);
  const { schedule: shared, ...rest } = cfg;
  const own = (cfg.screens ?? []).find((s) => s.id === screenId);
  const scenes = (cfg.scenes ?? []).filter((s) => isForScreen(s, screenId));
  // A TV that is not registered yet still follows the rules made for every TV.
  const unregistered = scheduleForScreen(undefined, shared, screenId).length > 0;
  const record: TvScreenConfig | null =
    own ?? (unregistered ? { id: screenId, name: '', sceneId: scenes[0]?.id ?? DEFAULT_TV_SCENE_ID } : null);
  return {
    ...rest,
    slides: cfg.slides.filter((s) => isForScreen(s, screenId)),
    qrCards: cfg.qrCards.filter((c) => isForScreen(c, screenId)),
    scenes,
    screens: record ? [withSharedSchedule(record, shared)] : [],
    ...(cfg.ticker
      ? {
          ticker: {
            ...cfg.ticker,
            ...(isForScreen(cfg.ticker, screenId) ? {} : { text: {} }),
            ...(cfg.ticker.items ? { items: cfg.ticker.items.filter((it) => isForScreen(it, screenId)) } : {}),
          },
        }
      : {}),
    ...(cfg.announcement && !isForScreen(cfg.announcement, screenId) ? { announcement: null } : {}),
  };
}

/* ---------- Empty scenes ---------- */

/** What is known about the content behind the scenes; `undefined` = not known yet (never treated as empty). */
export interface TvSceneFacts {
  /** Site content (prices) once it has loaded */
  content?: { zones?: unknown; packages?: unknown } | null;
  /** The stream scene has something to play */
  hasStream?: boolean;
  hasTournament?: boolean;
}

interface PriceItem {
  name?: unknown;
}

const isItem = (v: unknown): v is PriceItem => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Zones and packages a prices scene shows. A filter that matches no zone any more (the zone was renamed on the site) is
 * ignored: the whole price list is better than an empty TV.
 */
export function selectPriceItems<Z = unknown, P = unknown>(
  content: { zones?: unknown; packages?: unknown } | null | undefined,
  options: { pricesView?: unknown; showPackages?: unknown; priceZones?: unknown } | null | undefined,
): { zones: Z[]; packages: P[] } {
  const view = resolvePricesView(options);
  const all = (Array.isArray(content?.zones) ? content.zones : []).filter(isItem);
  const wanted = Array.isArray(options?.priceZones) ? options.priceZones.filter((z): z is string => typeof z === 'string') : [];
  const picked = wanted.length > 0 ? all.filter((z) => wanted.includes(tvZoneKey(z.name))) : all;
  const packages = (Array.isArray(content?.packages) ? content.packages : []).filter(isItem);
  return {
    zones: (view === 'packages' ? [] : picked.length > 0 ? picked : all) as Z[],
    packages: (view === 'zones' ? [] : packages) as P[],
  };
}

/** True when the scene would leave the TV without its content. */
export function isTvSceneEmpty(scene: Pick<PublicTvScene, 'type' | 'options'>, slideCount: number, facts: TvSceneFacts = {}): boolean {
  switch (scene.type) {
    case 'promo_full':
      return slideCount === 0;
    case 'prices': {
      if (facts.content === undefined) return false;
      const { zones, packages } = selectPriceItems(facts.content, scene.options);
      return zones.length === 0 && packages.length === 0;
    }
    case 'stream':
      return facts.hasStream === false;
    case 'tournament':
      return facts.hasTournament === false;
    default:
      return false;
  }
}

export interface TvFallbackState extends ResolvedScreenState {
  /** The scene that should be on but has nothing to show; null = the planned scene is on. */
  emptyScene: PublicTvScene | null;
}

/** Order in which scenes stand in for an empty one; night, announcement, stream and tournament never do by themselves. */
function fallbackRank(type: PublicTvScene['type']): number {
  if (type === 'map_promo') return 1;
  if (type === 'map_only') return 2;
  if (type === 'promo_full') return 3;
  if (type === 'prices') return 4;
  return 9;
}

/**
 * Safe fallback: a scene with nothing to show is replaced by the TV's base scene, a map scene or another scene of this TV
 * that has content, and finally by the built-in hall map; never by a black screen.
 */
export function applySceneFallback(
  config: TvScreenStateInput,
  state: ResolvedScreenState,
  facts: TvSceneFacts = {},
  now: Date | number | string = new Date(),
  tz = WARSAW_TIMEZONE,
): TvFallbackState {
  if (!isTvSceneEmpty(state.scene, state.slides.length, facts)) return { ...state, emptyScene: null };
  const baseId = (Array.isArray(config.screens) ? config.screens : []).find((s) => s?.id === state.screenId)?.sceneId;
  const rank = (s: PublicTvScene) => (fallbackRank(s.type) < 9 && s.id === baseId ? 0 : fallbackRank(s.type));
  const candidates = (Array.isArray(config.scenes) ? (config.scenes as PublicTvScene[]) : [])
    .filter((s) => s && s.id !== state.scene.id && isForScreen(s, state.screenId) && rank(s) < 9)
    .sort((a, b) => rank(a) - rank(b));
  for (const scene of [...candidates, { id: TV_FALLBACK_SCENE_ID, type: 'map_only' as const }]) {
    const slides = selectSceneSlides(config.slides, scene, now, tz, state.screenId);
    if (!isTvSceneEmpty(scene, slides.length, facts)) return { ...state, scene, slides, emptyScene: state.scene };
  }
  return { ...state, emptyScene: null };
}

/** Forced / scheduled / base scene, fallback and announcement of one TV in one call (launcher previews and monitors). */
export function resolveTvNow(
  config: TvScreenStateInput & { announcement?: TvAnnouncementOverlay | null },
  screenId: string,
  facts: TvSceneFacts = {},
  now: Date | number | string = new Date(),
): TvFallbackState & { announcement: TvAnnouncementOverlay | null } {
  const state = applySceneFallback(config, resolveScreenState(config, screenId, now), facts, now);
  return { ...state, announcement: resolveActiveAnnouncement(config.announcement, screenId, now) };
}

/* ---------- Schedule as one list ---------- */

/** All rules in the order they apply: the screens' own rules (as rules for that one TV), then the shared ones. */
export function listTvScheduleRules(cfg: Pick<TvDisplayConfig, 'screens' | 'schedule'>): TvScheduleRule[] {
  return [
    ...(cfg.screens ?? []).flatMap((s) => (s.schedule ?? []).map((r): TvScheduleRule => ({ ...r, screens: [s.id] }))),
    ...(cfg.schedule ?? []),
  ];
}

/** Stores the edited list as the shared schedule (own rules of the screens move there, so each rule exists once). */
export function setTvScheduleRules(cfg: TvDisplayConfig, rules: TvScheduleRule[]): void {
  for (const s of cfg.screens ?? []) delete s.schedule;
  if (rules.length > 0) cfg.schedule = rules.slice(0, TV_LIMITS.maxSharedScheduleRules);
  else delete cfg.schedule;
}

/* ---------- Forced scene ---------- */

/** When the rule's current window ends (club wall clock, at most 24 h ahead). */
function ruleEndsAt(rule: TvScreenScheduleRule, nowMs: number, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(
    new Date(nowMs),
  );
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value) || 0;
  const nowMin = get('hour') * 60 + get('minute');
  const toMin = parseHHMM(rule.to) ?? nowMin;
  const left = (toMin - nowMin + 1440) % 1440 || 1440;
  return new Date(Math.floor(nowMs / 60_000) * 60_000 + left * 60_000).toISOString();
}

/**
 * Switches one TV to `sceneId` so that it is visible now: the base scene changes and, when a schedule rule shows another
 * scene at the moment, the new one is forced until that rule's window ends. An older forced scene is dropped.
 * Returns false when the TV or the scene does not exist (or the scene is not meant for this TV).
 */
export function switchTvScene(
  cfg: TvDisplayConfig,
  screenId: string,
  sceneId: string,
  nowMs: number = Date.now(),
  tz = WARSAW_TIMEZONE,
): boolean {
  const screen = cfg.screens.find((s) => s.id === screenId);
  const scene = cfg.scenes.find((s) => s.id === sceneId);
  if (!screen || !scene || !isForScreen(scene, screenId)) return false;
  screen.sceneId = sceneId;
  delete screen.override;
  const { matchedRule } = resolveScreenState(cfg, screenId, nowMs, tz);
  if (matchedRule && matchedRule.sceneId !== sceneId) screen.override = { sceneId, until: ruleEndsAt(matchedRule, nowMs, tz) };
  return true;
}

/** Forces a scene on one TV for `minutes` (null = until cleared); `sceneId` null returns the TV to its schedule. */
export function forceTvScene(
  cfg: TvDisplayConfig,
  screenId: string,
  sceneId: string | null,
  minutes: number | null,
  nowMs: number = Date.now(),
): boolean {
  let screen = cfg.screens.find((s) => s.id === screenId);
  if (sceneId === null) {
    if (!screen?.override) return false;
    delete screen.override;
    return true;
  }
  const scene = cfg.scenes.find((s) => s.id === sceneId);
  if (!scene || !isForScreen(scene, screenId)) return false;
  if (!screen) {
    if (cfg.screens.length >= TV_LIMITS.maxScreens) return false;
    screen = { id: screenId, name: '', sceneId: cfg.scenes.find((s) => isForScreen(s, screenId))?.id ?? sceneId };
    cfg.screens.push(screen);
  }
  const min = minutes === null ? null : Math.min(7 * 1440, Math.max(1, Math.round(minutes)));
  screen.override = { sceneId, until: min === null ? null : new Date(nowMs + min * 60_000).toISOString() };
  return true;
}

/** Drops forced scenes whose time is over (called on save, so they do not pile up in the file). */
export function pruneExpiredOverrides(screens: TvScreenConfig[], nowMs: number = Date.now()): void {
  for (const s of screens) if (s.override && !activeOverride(s.override, nowMs)) delete s.override;
}
