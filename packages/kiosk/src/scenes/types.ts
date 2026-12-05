import type {
  ExternalQrApi,
  ResolvedKioskConfig,
  SiteContentPayload,
  StatusPayload,
  TvConfigPayload,
  TvScenePayload,
  TvSceneType,
  VadeSiteConfig,
} from '../config';
import type { KioskI18n } from '../i18n';
import type { MapLabels, MapRenderer } from '../mapRenderer';

export interface KioskRenderState {
  scene: TvScenePayload;
  screenId: string;
  cfg: TvConfigPayload;
  status: StatusPayload | null;
  siteContent: SiteContentPayload | null;
  now: Date;
  kioskCfg: ResolvedKioskConfig;
  siteCfg: VadeSiteConfig;
  i18n: KioskI18n;
  mapRenderer: MapRenderer;
  mapLabels: MapLabels;
  /** False until the remote map layout is known (or 1.5 s passed): scenes keep the map placeholder until then. */
  mapReady: boolean;
  qrApi?: ExternalQrApi;
}

export interface KioskSceneModule {
  readonly type: TvSceneType;
  render(state: KioskRenderState): void;
  destroy?(): void;
}
