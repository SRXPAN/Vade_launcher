import { resolveStreamEmbedUrl, selectPriceItems, type SiteContent, type SiteContentPackage, type SiteContentZone, type TvScene, type TvSlide } from '@vade/protocol';
import { TvSlideMedia } from '../TvSlideMedia';
import { isVideoMediaRef, SCENE_TYPE_KEY, type TrFn } from './tvHelpers';

interface Props {
  scene: TvScene;
  /** Banners of this TV at this moment */
  slides: TvSlide[];
  qrCount: number;
  siteContent: SiteContent | null;
  resolveMediaUrl: (ref: string) => string;
  /** Clock and counters of the screen (resolveTvHud) */
  hud: { clock: boolean; free: boolean; busy: boolean };
  tr: TrFn;
}

export function localizedPreview(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    return String(rec.uk ?? rec.pl ?? rec.en ?? rec.ru ?? '');
  }
  return '';
}

function Banner({ slide, resolveMediaUrl, tr }: { slide: TvSlide | undefined; resolveMediaUrl: (ref: string) => string; tr: TrFn }) {
  if (!slide) return <span className="tv-draw-empty">{tr('tv.previewNoSlides')}</span>;
  return <TvSlideMedia slide={slide} src={resolveMediaUrl(slide.imageDataUrl)} isVideo={isVideoMediaRef(slide.imageDataUrl)} />;
}

function MapTiles({ count }: { count: number }) {
  return (
    <div className="tv-draw-map">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={i % 3 === 0 ? 'busy' : 'free'} />
      ))}
    </div>
  );
}

/** A drawing of a scene for places without the live TV page (server off, small thumbnails). */
export function TvSceneMiniPreview({ scene, slides, qrCount, siteContent, resolveMediaUrl, hud, tr }: Props) {
  const opts = scene.options ?? {};
  let body;
  switch (scene.type) {
    case 'map_promo':
      body = (
        <div className="tv-draw-split">
          <MapTiles count={18} />
          <div className="tv-draw-side">
            <div className="tv-draw-media">
              <Banner slide={slides[0]} resolveMediaUrl={resolveMediaUrl} tr={tr} />
            </div>
            <div className="tv-draw-qr">{qrCount > 0 ? `QR × ${qrCount}` : tr('tv.previewNoCards')}</div>
          </div>
        </div>
      );
      break;
    case 'map_only':
      body = <MapTiles count={24} />;
      break;
    case 'promo_full':
      body = (
        <div className="tv-draw-media is-full">
          <Banner slide={slides[0]} resolveMediaUrl={resolveMediaUrl} tr={tr} />
        </div>
      );
      break;
    case 'night':
      body = (
        <div className="tv-draw-media is-full is-night">
          {slides[0] && <Banner slide={slides[0]} resolveMediaUrl={resolveMediaUrl} tr={tr} />}
          <strong>{tr(SCENE_TYPE_KEY.night)}</strong>
        </div>
      );
      break;
    case 'prices': {
      const { zones, packages } = selectPriceItems<SiteContentZone, SiteContentPackage>(siteContent, opts);
      body =
        zones.length + packages.length === 0 ? (
          <span className="tv-draw-empty">{tr('tv.prices.emptyPreview')}</span>
        ) : (
          <div className="tv-draw-prices">
            {zones.slice(0, 4).map((z, i) => (
              <div key={`z${i}`} className="tv-draw-price">
                <strong>{localizedPreview(z.name)}</strong>
                <b>{z.rates?.[0]?.price ?? (z.price || '—')}</b>
              </div>
            ))}
            {packages.slice(0, 4).map((p, i) => (
              <div key={`p${i}`} className="tv-draw-price is-package">
                <strong>{localizedPreview(p.name)}</strong>
                <b>{p.price || '—'}</b>
              </div>
            ))}
          </div>
        );
      break;
    }
    case 'stream': {
      const live = siteContent?.liveStream;
      const raw = (opts.streamUrl || (live?.active ? live.url : '') || '').trim();
      const resolved = resolveStreamEmbedUrl(raw, 'localhost', opts.muted !== false);
      body = (
        <div className="tv-draw-center">
          <strong>{resolved ? resolved.label : tr(SCENE_TYPE_KEY.stream)}</strong>
          <span>{opts.streamUrl ? raw : tr('tv.sceneStreamFromSite')}</span>
        </div>
      );
      break;
    }
    case 'announcement':
      body = (
        <div className={`tv-draw-center is-notice sev-${opts.severity ?? 'info'}`}>
          <strong>{opts.title || scene.name || tr(SCENE_TYPE_KEY.announcement)}</strong>
          <span>{opts.body || ''}</span>
        </div>
      );
      break;
    default:
      body = (
        <div className="tv-draw-center">
          <strong>{tr(SCENE_TYPE_KEY.tournament)}</strong>
          <span>4 / 8 / 16</span>
        </div>
      );
  }
  return (
    <div className="tv-draw">
      {body}
      {(hud.clock || hud.free || hud.busy) && (
        <div className="tv-draw-hud">
          {hud.free && <span className="free">{tr('tv.kpiFree')}</span>}
          {hud.busy && <span className="busy">{tr('tv.kpiBusy')}</span>}
          {hud.clock && <span>{tr('tv.scenePreviewSampleClock')}</span>}
        </div>
      )}
    </div>
  );
}
