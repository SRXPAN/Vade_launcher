import { CircleCheck, Coins, LoaderCircle, Pencil, Plus, Send, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { hasPriceBlocks, resolvePricesView, TV_LIMITS, tvZoneKey, type SiteContentZone, type TvPricesLayout, type TvPricesView, type TvScene } from '@vade/protocol';
import { api, errorText } from '../api';
import { Segmented } from '../ui';
import { ScreenTargetPicker } from './ScreenTargetPicker';
import { localizedPreview } from './TvMiniPreview';
import { addScene, removeScene, SCENE_TYPE_KEY } from './tvHelpers';
import { patchScene } from './TvScenesTab';
import type { TvStudio } from './useTvStudio';

const hasPrice = (z: SiteContentZone): boolean => Boolean(z.rates?.some((r) => Number.isFinite(r.price)) || (z.price !== undefined && z.price !== ''));

/** What a price list shows: zones, packages or both, and which zones. */
export function PriceSceneOptions({ s, scene }: { s: TvStudio; scene: TvScene }) {
  const { tr } = s;
  const zones = s.siteContent?.zones ?? [];
  const view = resolvePricesView(scene.options);
  const picked = scene.options?.priceZones ?? [];
  const known = zones.map((z) => tvZoneKey(z.name));
  const gone = picked.filter((k) => !known.includes(k));
  const setZones = (next: string[]) =>
    patchScene(s, scene.id, (x) => {
      const { priceZones: _old, ...rest } = x.options ?? {};
      x.options = next.length > 0 ? { ...rest, priceZones: next } : rest;
    });

  return (
    <>
      <Segmented<TvPricesLayout>
        value={scene.options?.pricesLayout === 'table' ? 'table' : 'cards'}
        options={[
          { value: 'table', label: tr('tv.prices.layoutTable') },
          { value: 'cards', label: tr('tv.prices.layoutCards') },
        ]}
        onChange={(next) =>
          patchScene(s, scene.id, (x) => {
            const { pricesLayout: _layout, ...rest } = x.options ?? {};
            x.options = next === 'table' ? { ...rest, pricesLayout: next } : rest;
          })
        }
      />
      <Segmented<TvPricesView>
        value={view}
        options={[
          { value: 'all', label: tr('tv.prices.viewAll') },
          { value: 'zones', label: tr('tv.prices.viewZones') },
          { value: 'packages', label: tr('tv.prices.viewPackages') },
        ]}
        onChange={(next) =>
          patchScene(s, scene.id, (x) => {
            const { showPackages: _old, pricesView: _view, ...rest } = x.options ?? {};
            x.options = next === 'all' ? rest : { ...rest, pricesView: next };
          })
        }
      />
      {view !== 'packages' && zones.length > 0 && (
        <div className="tv-target" role="group" aria-label={tr('tv.prices.zones')}>
          <button type="button" aria-pressed={picked.length === 0} className={`tv-target-chip${picked.length === 0 ? ' is-on' : ''}`} onClick={() => setZones([])}>
            {tr('tv.prices.allZones')}
          </button>
          {zones.map((z, i) => {
            const on = picked.includes(known[i]);
            return (
              <button
                key={`${known[i]}-${i}`}
                type="button"
                aria-pressed={on}
                className={`tv-target-chip${on ? ' is-on' : ''}`}
                onClick={() => setZones(on ? picked.filter((k) => k !== known[i]) : [...picked, known[i]])}
              >
                {localizedPreview(z.name)}
              </button>
            );
          })}
        </div>
      )}
      {scene.options?.pricesLayout === 'table' && view !== 'packages' && !hasPriceBlocks(s.siteContent) && <span className="hint">{tr('tv.prices.noBlocks')}</span>}
      {gone.length > 0 && <span className="hint is-warn">{tr('tv.prices.zonesGone', { names: gone.join(', ') })}</span>}
    </>
  );
}

/** Price lists on the TVs. The prices themselves have one source: the club website content. */
export function TvPricesTab({ s, previewScene, onPreview }: { s: TvStudio; previewScene: string | undefined; onPreview: (id: string | undefined) => void }) {
  const { tr, draft, siteContent, siteStatus } = s;
  const [publishing, setPublishing] = useState(false);
  const lists = draft.scenes.filter((x) => x.type === 'prices');
  const zones = siteContent?.zones ?? [];
  const packages = siteContent?.packages ?? [];
  const noPrice = zones.filter((z) => !hasPrice(z)).map((z) => localizedPreview(z.name));
  const differs = siteStatus?.syncState === 'outdated';

  const publishPrices = () =>
    s.requireOwner(tr('siteContent.unlockHint'), () => {
      setPublishing(true);
      void api
        .siteContentPublish()
        .then((res) => (res.ok ? s.toast('ok', tr('tv.prices.publishedToast')) : s.toast('error', res.error || tr('siteContent.publishFailed'))))
        .catch((e) => s.toast('error', errorText(e)))
        .finally(() => setPublishing(false));
    });

  return (
    <>
      <section className="tv-block tv-source">
        <Coins size={18} />
        <div className="tv-grow">
          <strong>{tr('tv.prices.sourceTitle')}</strong>
          <span className="hint">{tr('tv.prices.sourceHint', { zones: zones.length, packages: packages.length })}</span>
          {siteStatus && siteStatus.syncState !== 'unknown' && (
            <span className={`tv-sync${differs ? ' is-warn' : ''}`}>
              {siteStatus.syncState === 'synced' ? <CircleCheck size={13} /> : <TriangleAlert size={13} />}{' '}
              {tr(differs ? 'tv.prices.differs' : siteStatus.syncState === 'synced' ? 'tv.prices.synced' : 'tv.prices.syncUnknown')}
            </span>
          )}
          {noPrice.length > 0 && <span className="hint">{tr('tv.prices.noPrice', { names: noPrice.join(', ') })}</span>}
        </div>
        {differs && (
          <button type="button" className="btn small" disabled={publishing} onClick={publishPrices}>
            {publishing ? <LoaderCircle size={13} className="spin" /> : <Send size={13} />} {tr('tv.prices.publish')}
          </button>
        )}
        {s.onOpenPricesEditor && (
          <button type="button" className="btn small" onClick={s.onOpenPricesEditor}>
            <Pencil size={13} /> {tr('tv.prices.edit')}
          </button>
        )}
      </section>

      <div className="tv-tab-bar">
        <span className="hint">{tr('tv.prices.hint')}</span>
        <span className="spacer" />
        <button
          type="button"
          className="btn small primary"
          disabled={draft.scenes.length >= TV_LIMITS.maxScenes}
          onClick={() => s.mutateDraft((d) => void addScene(d, 'prices', tr(SCENE_TYPE_KEY.prices)))}
        >
          <Plus size={13} /> {tr('tv.prices.add')}
        </button>
      </div>

      {lists.length === 0 && (
        <div className="empty-state">
          <Coins size={24} />
          <span>{tr('tv.prices.empty')}</span>
        </div>
      )}
      {lists.map((scene) => {
        const base = s.screens.filter((x) => x.sceneId === scene.id).map((x) => x.label);
        const inRules = s.rules.some((r) => r.sceneId === scene.id);
        const previewing = previewScene === scene.id;
        return (
          <article key={scene.id} className={`tv-item is-scene${previewing ? ' is-now' : ''}`}>
            <div className="tv-item-body">
              <div className="tv-card-head">
                <input className="input tv-grow" maxLength={60} aria-label={tr('tv.sceneNameLabel')} value={scene.name} onChange={(e) => patchScene(s, scene.id, (x) => void (x.name = e.target.value))} />
                <button type="button" aria-pressed={previewing} className={`btn small${previewing ? ' is-active' : ''}`} onClick={() => onPreview(previewing ? undefined : scene.id)}>
                  {tr('tv.scenesPreviewBtn')}
                </button>
                <button type="button" className="icon-btn is-danger" disabled={draft.scenes.length <= 1} title={tr('tv.sceneDeleteBtn')} onClick={() => s.mutateDraft((d) => removeScene(d, scene.id))}>
                  <Trash2 size={14} />
                </button>
              </div>
              <PriceSceneOptions s={s} scene={scene} />
              <ScreenTargetPicker
                screens={s.screens}
                value={scene.screens}
                tr={tr}
                onChange={(next) =>
                  patchScene(s, scene.id, (x) => {
                    if (next) x.screens = next;
                    else delete x.screens;
                  })
                }
              />
              <span className="dim">{base.length > 0 ? tr('tv.scn.usedBase', { names: base.join(', ') }) : inRules ? tr('tv.prices.inSchedule') : tr('tv.prices.notShown')}</span>
            </div>
          </article>
        );
      })}
    </>
  );
}
