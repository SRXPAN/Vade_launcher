import type { TvConfigPayload, TvScenePayload, TvSceneType } from '../config';
import { createAnnouncementScene } from './announcement';
import { createMapOnlyScene } from './mapOnly';
import { createMapPromoScene } from './mapPromo';
import { createNightScene } from './night';
import { createPricesScene } from './prices';
import { createPromoFullScene } from './promoFull';
import { createStreamScene } from './stream';
import { createTournamentScene } from './tournament';
import type { KioskSceneModule } from './types';

export type { KioskRenderState, KioskSceneModule } from './types';

const VALID_TYPES = new Set<TvSceneType>([
  'map_promo',
  'map_only',
  'promo_full',
  'prices',
  'stream',
  'announcement',
  'night',
  'tournament',
]);

export function createSceneModules(): Record<TvSceneType, KioskSceneModule> {
  return {
    map_promo: createMapPromoScene(),
    map_only: createMapOnlyScene(),
    promo_full: createPromoFullScene(),
    prices: createPricesScene(),
    stream: createStreamScene(),
    announcement: createAnnouncementScene(),
    night: createNightScene(),
    tournament: createTournamentScene(),
  };
}

/** Resolves the active scene definition for the current kiosk screen ID (or `?scene=` preview override). */
export function resolveActiveScene(
  cfg: TvConfigPayload,
  screenId: string,
  previewSceneId: string | null = null,
): TvScenePayload {
  const rawScenes = Array.isArray(cfg.scenes) ? cfg.scenes : [];
  const validScenes = rawScenes.filter(
    (sc): sc is TvScenePayload => Boolean(sc && typeof sc.id === 'string' && VALID_TYPES.has(sc.type)),
  );
  const scenes = validScenes.length ? validScenes : [{ id: 'map_promo', name: 'Map + Promo', type: 'map_promo' as const }];

  if (previewSceneId) {
    const byId = scenes.find((s) => s.id === previewSceneId);
    if (byId) return byId;
    if (VALID_TYPES.has(previewSceneId as TvSceneType)) {
      const byType = scenes.find((s) => s.type === previewSceneId);
      if (byType) return byType;
      return { id: previewSceneId, name: previewSceneId, type: previewSceneId as TvSceneType };
    }
  }

  const screens = Array.isArray(cfg.screens) ? cfg.screens : [];
  const screenRec = screens.find((scr) => scr && scr.id === screenId);
  if (screenRec?.sceneId) {
    const matched = scenes.find((s) => s.id === screenRec.sceneId);
    if (matched) return matched;
  }

  return scenes[0];
}
