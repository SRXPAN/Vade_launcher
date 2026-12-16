import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  isForScreen,
  isTvSceneEmpty,
  sanitizeTvStreamUrl,
  selectSceneSlides,
  TV_LIMITS,
  TV_SCENE_TYPES,
  type TvAnnouncementSeverity,
  type TvScene,
  type TvSceneOptions,
  type TvSceneType,
} from '@vade/protocol';
import { ConfirmDialog, Segmented, Switch } from '../ui';
import { ScreenTargetPicker } from './ScreenTargetPicker';
import { PriceSceneOptions } from './TvPricesTab';
import { SceneWire } from './TvPreview';
import { addScene, removeScene, SCENE_DESC_KEY, SCENE_TYPE_KEY } from './tvHelpers';
import type { TvStudio } from './useTvStudio';

/** Changes one scene of the draft by id. */
export function patchScene(s: TvStudio, id: string, fn: (scene: TvScene) => void): void {
  s.mutateDraft((d) => {
    const scene = d.scenes.find((x) => x.id === id);
    if (scene) fn(scene);
  });
}

function SceneOptions({ s, scene }: { s: TvStudio; scene: TvScene }) {
  const { tr } = s;
  const opts = scene.options ?? {};
  const set = (patch: Partial<TvSceneOptions>) => patchScene(s, scene.id, (x) => void (x.options = { ...(x.options ?? {}), ...patch }));
  const row = (on: boolean, label: string, onChange: (v: boolean) => void) => (
    <label className="tv-check-row is-inline">
      <Switch on={on} label={label} onChange={onChange} /> <span>{label}</span>
    </label>
  );

  switch (scene.type) {
    case 'stream': {
      const url = opts.streamUrl ?? '';
      return (
        <div className="field">
          <label>{tr('tv.sceneOptStreamUrl')}</label>
          <input className="input mono" maxLength={300} value={url} placeholder={tr('tv.sceneOptStreamUrlPlaceholder')} onChange={(e) => set({ streamUrl: e.target.value })} />
          {url.trim() && !sanitizeTvStreamUrl(url) && <span className="hint is-err">{tr('tv.sceneOptStreamUrlInvalid')}</span>}
          <span className="hint">{tr('tv.sceneOptStreamTwitchLanHint')}</span>
          {row(opts.muted !== false, tr('tv.sceneOptStreamMuted'), (muted) => set({ muted }))}
        </div>
      );
    }
    case 'announcement':
      return (
        <>
          <div className="form-grid">
            <div className="field">
              <label>{tr('tv.sceneOptTitle')}</label>
              <input className="input" maxLength={120} value={opts.title ?? ''} onChange={(e) => set({ title: e.target.value })} />
            </div>
            <div className="field">
              <label>{tr('tv.sceneOptSeverity')}</label>
              <Segmented<TvAnnouncementSeverity>
                value={opts.severity ?? 'info'}
                options={[
                  { value: 'info', label: tr('tv.sceneSeverity.info') },
                  { value: 'warn', label: tr('tv.sceneSeverity.warn') },
                  { value: 'urgent', label: tr('tv.sceneSeverity.urgent') },
                ]}
                onChange={(severity) => set({ severity })}
              />
            </div>
          </div>
          <div className="field">
            <label>{tr('tv.sceneOptBody')}</label>
            <textarea className="input" rows={2} maxLength={600} value={opts.body ?? ''} onChange={(e) => set({ body: e.target.value })} />
          </div>
        </>
      );
    case 'night': {
      const dim = opts.dimOpacity ?? 0.58;
      const tags = [...new Set(['night', ...s.draft.slides.flatMap((x) => x.tags ?? [])])];
      return (
        <div className="form-grid">
          <div className="field">
            <label>{tr('tv.sceneOptDim', { pct: Math.round(dim * 100) })}</label>
            <input type="range" min={0.15} max={0.85} step={0.05} value={dim} onChange={(e) => set({ dimOpacity: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>{tr('tv.sceneOptSlideTag')}</label>
            <input className="input mono" maxLength={24} list={`tv-tags-${scene.id}`} value={opts.slideTag ?? 'night'} onChange={(e) => set({ slideTag: e.target.value.toLowerCase() })} />
            <datalist id={`tv-tags-${scene.id}`}>
              {tags.map((tag) => (
                <option key={tag} value={tag} />
              ))}
            </datalist>
          </div>
        </div>
      );
    }
    case 'prices':
      return <PriceSceneOptions s={s} scene={scene} />;
    case 'promo_full':
      return row(opts.showClock !== false, tr('tv.sceneOptShowClock'), (showClock) => set({ showClock }));
    case 'tournament':
      return <div className="hint">{tr('tv.scn.tournamentHint')}</div>;
    default:
      return null;
  }
}

/** Where the scene is used: base scene of TVs and schedule rules. */
function usageText(s: TvStudio, scene: TvScene): string {
  const base = s.screens.filter((x) => x.sceneId === scene.id).map((x) => x.label);
  const rules = s.rules.filter((r) => r.sceneId === scene.id).length;
  const parts = [
    ...(base.length > 0 ? [s.tr('tv.scn.usedBase', { names: base.join(', ') })] : []),
    ...(rules > 0 ? [s.tr('tv.scn.usedRules', { count: rules })] : []),
  ];
  return parts.length > 0 ? parts.join(' · ') : s.tr('tv.scn.unused');
}

/** The library of scenes; which TV runs which scene is set on the TVs, in the schedule, or with the chips here. */
export function TvScenesTab({ s, previewScene, onPreview }: { s: TvStudio; previewScene: string | undefined; onPreview: (id: string | undefined) => void }) {
  const { tr, draft } = s;
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<TvScene | null>(null);
  const full = draft.scenes.length >= TV_LIMITS.maxScenes;

  return (
    <>
      <div className="tv-tab-bar">
        <span className="hint">{tr('tv.scenesDesc')}</span>
        <span className="spacer" />
        <button type="button" className="btn small primary" disabled={full} onClick={() => setAdding((v) => !v)}>
          <Plus size={13} /> {tr('tv.scenesAddBtn')}
        </button>
      </div>

      {adding && !full && (
        <div className="tv-layout-showcase">
          {TV_SCENE_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className="tv-layout-card"
              onClick={() => {
                s.mutateDraft((d) => void addScene(d, type, tr(SCENE_TYPE_KEY[type])));
                setAdding(false);
              }}
            >
              <SceneWire type={type} />
              <strong>{tr(SCENE_TYPE_KEY[type])}</strong>
              <span>{tr(SCENE_DESC_KEY[type])}</span>
            </button>
          ))}
        </div>
      )}

      {draft.scenes.map((scene) => {
        const onTv = isForScreen(scene, s.tvId);
        const empty = onTv && isTvSceneEmpty(scene, selectSceneSlides(draft.slides, scene, new Date(), undefined, s.tvId).length, s.factsFor(scene));
        // A TV whose base scene is no longer meant for it falls back to another one: say so next to the chips.
        const lost = s.screens.filter((x) => x.registered && x.sceneId === scene.id && !isForScreen(scene, x.id));
        const previewing = previewScene === scene.id;
        return (
          <article key={scene.id} className={`tv-item is-scene${previewing ? ' is-now' : ''}`}>
            <div className="tv-item-media is-narrow">
              <SceneWire type={scene.type} />
            </div>
            <div className="tv-item-body">
              <div className="tv-card-head">
                <input className="input tv-grow" maxLength={60} aria-label={tr('tv.sceneNameLabel')} value={scene.name} onChange={(e) => patchScene(s, scene.id, (x) => void (x.name = e.target.value))} />
                <select
                  className="input"
                  aria-label={tr('tv.sceneTypeLabel')}
                  value={scene.type}
                  onChange={(e) =>
                    patchScene(s, scene.id, (x) => {
                      x.type = e.target.value as TvSceneType;
                      if (x.type === 'night') x.options = { dimOpacity: 0.58, slideTag: 'night', ...(x.options ?? {}) };
                    })
                  }
                >
                  {TV_SCENE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {tr(SCENE_TYPE_KEY[type])}
                    </option>
                  ))}
                </select>
                <button type="button" aria-pressed={previewing} className={`btn small${previewing ? ' is-active' : ''}`} onClick={() => onPreview(previewing ? undefined : scene.id)}>
                  {previewing ? <EyeOff size={13} /> : <Eye size={13} />} {tr('tv.scenesPreviewBtn')}
                </button>
                <button type="button" className="icon-btn is-danger" disabled={draft.scenes.length <= 1} title={tr('tv.sceneDeleteBtn')} onClick={() => setDeleting(scene)}>
                  <Trash2 size={14} />
                </button>
              </div>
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
              <SceneOptions s={s} scene={scene} />
              <span className="dim">{usageText(s, scene)}</span>
              {empty && <span className="hint is-warn">{tr('tv.scn.emptyHere', { name: s.labelOf(s.tvId) })}</span>}
              {lost.length > 0 && <span className="hint is-warn">{tr('tv.scn.baseLost', { names: lost.map((x) => x.label).join(', ') })}</span>}
            </div>
          </article>
        );
      })}

      {deleting && (
        <ConfirmDialog
          danger
          title={tr('tv.scn.deleteTitle', { name: s.sceneName(deleting) })}
          text={`${usageText(s, deleting)}. ${tr('tv.scn.deleteText')}`}
          confirmLabel={tr('tv.sceneDeleteBtn')}
          onConfirm={() => {
            if (previewScene === deleting.id) onPreview(undefined);
            s.mutateDraft((d) => removeScene(d, deleting.id));
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
