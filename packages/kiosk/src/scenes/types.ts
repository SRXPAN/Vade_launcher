import type { PublicTournament, TvAnnouncementOverlay } from '../../../protocol/src/types';
import type {
  ExternalQrApi,
  ResolvedKioskConfig,
  SiteContentPayload,
  StatusPayload,
  TvConfigPayload,
  TvScenePayload,
  TvSceneType,
  TvSlidePayload,
  VadeSiteConfig,
} from '../config';
import type { KioskI18n } from '../i18n';
import type { MapLabels, MapRenderer } from '../mapRenderer';

export interface KioskRenderState {
  scene: TvScenePayload;
  screenId: string;
  cfg: TvConfigPayload;
  activeSlides: TvSlidePayload[];
  status: StatusPayload | null;
  siteContent: SiteContentPayload | null;
  announcement?: TvAnnouncementOverlay | null;
  tournament?: PublicTournament | null;
  now: Date;
  /** Clock and free / busy counters for this screen (resolveTvHud: config.hud, legacy scene largeCounters). */
  hud: { clock: boolean; free: boolean; busy: boolean };
  /** Club time zone for slide timing windows (site.timeZone, default Europe/Warsaw). */
  timeZone: string;
  kioskCfg: ResolvedKioskConfig;
  siteCfg: VadeSiteConfig;
  i18n: KioskI18n;
  mapRenderer: MapRenderer;
  mapLabels: MapLabels;
  /** False until the remote map layout is known (or 1.5 s passed): scenes keep the map placeholder until then. */
  mapReady: boolean;
  qrApi?: ExternalQrApi;
  /** None of these banners could be loaded: they are left out for a while, so the fallback scene takes over. */
  onMediaBroken?: (slides: TvSlidePayload[]) => void;
  /** Re-render now (a scene turned its own page) */
  requestRender?: () => void;
}

export interface KioskSceneModule {
  readonly type: TvSceneType;
  render(state: KioskRenderState): void;
  destroy?(): void;
}
