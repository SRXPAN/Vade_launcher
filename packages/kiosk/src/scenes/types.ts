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
  kioskCfg: ResolvedKioskConfig;
  siteCfg: VadeSiteConfig;
  i18n: KioskI18n;
  mapRenderer: MapRenderer;
  mapLabels: MapLabels;
  qrApi?: ExternalQrApi;
}

export interface KioskSceneModule {
  readonly type: TvSceneType;
  render(state: KioskRenderState): void;
  destroy?(): void;
}
