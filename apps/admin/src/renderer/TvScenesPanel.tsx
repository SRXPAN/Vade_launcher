import { Eye, Layers, Plus, Trash2 } from 'lucide-react';
import {
  DEFAULT_TV_SCENE_ID,
  resolveStreamEmbedUrl,
  sanitizeTvStreamUrl,
  TV_LIMITS,
  TV_SCENE_TYPES,
  type SiteContent,
  type TvAnnouncementSeverity,
  type TvDisplayConfig,
  type TvScene,
  type TvSceneType,
  type TvSlide,
} from '@vade/protocol';
import { Segmented, Switch } from './ui';

type TrFn = (key: string, vars?: Record<string, string | number>) => string;

const SCENE_TYPE_KEY: Record<TvSceneType, string> = {
  map_promo: 'tv.sceneType.map_promo',
  map_only: 'tv.sceneType.map_only',
  promo_full: 'tv.sceneType.promo_full',
  prices: 'tv.sceneType.prices',
  stream: 'tv.sceneType.stream',
  announcement: 'tv.sceneType.announcement',
  night: 'tv.sceneType.night',
  tournament: 'tv.sceneType.tournament',
};

interface ScenesEditorProps {
  scenes: TvScene[];
  availableTags?: string[];
  tr: TrFn;
  mutateDraft: (fn: (next: TvDisplayConfig) => void) => void;
  onSelectPreview: (sceneId: string) => void;
  nextSceneId: (existing: string[]) => string;
  focusSceneId?: string;
}

export function TvScenesEditor({
  scenes,
  availableTags = [],
  tr,
  mutateDraft,
  onSelectPreview,
  nextSceneId,
  focusSceneId,
}: ScenesEditorProps) {
  const canAdd = scenes.length < TV_LIMITS.maxScenes;
  const tagChoices = Array.from(new Set(['night', ...availableTags.map((t) => t.trim().toLowerCase()).filter(Boolean)]));
  const renderedScenes = focusSceneId
    ? (() => {
        const match = scenes.find((s) => s.id === focusSceneId);
        return match ? [match] : scenes.slice(0, 1);
      })()
    : scenes;

  const updateScene = (id: string, fn: (scene: TvScene) => void) => {
    mutateDraft((d) => {
      const target = d.scenes.find((s) => s.id === id);
      if (target) fn(target);
    });
  };

  const handleAddScene = () => {
    if (!canAdd) return;
    let addedId = '';
    mutateDraft((d) => {
      const ids = d.scenes.map((s) => s.id);
      addedId = nextSceneId(ids);
      d.scenes.push({
        id: addedId,
        name: `${tr('tv.sceneType.promo_full')} ${d.scenes.length + 1}`,
        type: 'promo_full',
        options: { showClock: true },
      });
    });
    if (addedId) onSelectPreview(addedId);
  };

  const handleDeleteScene = (id: string) => {
    if (scenes.length <= 1) return;
    mutateDraft((d) => {
      const next = d.scenes.filter((s) => s.id !== id);
      d.scenes = next;
      const fallbackId = next[0]?.id ?? DEFAULT_TV_SCENE_ID;
      for (const scr of d.screens) {
        if (scr.sceneId === id) scr.sceneId = fallbackId;
      }
    });
  };

  return (
    <section className="section">
      {!focusSceneId && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
            <h2 style={{ margin: 0 }}>
              <Layers size={17} /> {tr('tv.scenesTitle')}
            </h2>
            <span className="pill">
              {scenes.length} / {TV_LIMITS.maxScenes}
            </span>
            <span className="spacer" />
            <button type="button" className="btn small primary" disabled={!canAdd} onClick={handleAddScene}>
              <Plus size={14} /> {tr('tv.scenesAddBtn')}
            </button>
          </div>
          <div className="hint">{tr('tv.scenesDesc')}</div>
        </>
      )}

      <div className="tv-scenes-list">
        {renderedScenes.map((sc) => {
          const opts = sc.options ?? {};
          const rawStreamUrl = opts.streamUrl ?? '';
          const badStreamUrl = Boolean(rawStreamUrl.trim() && !sanitizeTvStreamUrl(rawStreamUrl));
          return (
            <div key={sc.id} className="tv-scene-card">
              <div className="tv-scene-card-head">
                <code className="mono dim" style={{ fontSize: 11.5 }}>
                  {sc.id}
                </code>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 160 }}
                  maxLength={60}
                  aria-label={tr('tv.sceneNameLabel')}
                  value={sc.name}
                  onChange={(e) => updateScene(sc.id, (s) => void (s.name = e.target.value))}
                />
                <select
                  className="input"
                  style={{ width: 200 }}
                  aria-label={tr('tv.sceneTypeLabel')}
                  value={sc.type}
                  onChange={(e) => {
                    const nextType = e.target.value as TvSceneType;
                    updateScene(sc.id, (s) => {
                      s.type = nextType;
                      if (nextType === 'night' && !s.options?.slideTag) {
                        s.options = { ...(s.options ?? {}), dimOpacity: s.options?.dimOpacity ?? 0.58, slideTag: 'night' };
                      }
                    });
                  }}
                >
                  {TV_SCENE_TYPES.map((tKey) => (
                    <option key={tKey} value={tKey}>
                      {tr(SCENE_TYPE_KEY[tKey])}
                    </option>
                  ))}
                </select>
                {!focusSceneId && (
                  <>
                    <button type="button" className="btn small" onClick={() => onSelectPreview(sc.id)}>
                      <Eye size={13} /> {tr('tv.scenesPreviewBtn')}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: 'var(--err)' }}
                      disabled={scenes.length <= 1}
                      title={tr('tv.sceneDeleteBtn')}
                      onClick={() => handleDeleteScene(sc.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>

              {sc.type === 'stream' && (
                <div className="form-grid" style={{ marginTop: 8 }}>
                  <div className="field">
                    <label>{tr('tv.sceneOptStreamUrl')}</label>
                    <input
                      className="input mono"
                      maxLength={300}
                      value={rawStreamUrl}
                      placeholder={tr('tv.sceneOptStreamUrlPlaceholder')}
                      onChange={(e) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), streamUrl: e.target.value };
                        })
                      }
                    />
                    {badStreamUrl && (
                      <span className="hint" style={{ color: 'var(--err)', marginTop: 4 }}>
                        {tr('tv.sceneOptStreamUrlInvalid')}
                      </span>
                    )}
                    <span className="hint" style={{ marginTop: 4 }}>
                      {tr('tv.sceneOptStreamTwitchLanHint')}
                    </span>
                  </div>
                  <div className="field" style={{ justifyContent: 'flex-end' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Switch
                        on={opts.muted !== false}
                        label={tr('tv.sceneOptStreamMuted')}
                        onChange={(v) =>
                          updateScene(sc.id, (s) => {
                            s.options = { ...(s.options ?? {}), muted: v };
                          })
                        }
                      />
                      <span>{tr('tv.sceneOptStreamMuted')}</span>
                    </label>
                  </div>
                </div>
              )}

              {sc.type === 'announcement' && (
                <div className="form-grid" style={{ marginTop: 8 }}>
                  <div className="field">
                    <label>{tr('tv.sceneOptTitle')}</label>
                    <input
                      className="input"
                      maxLength={120}
                      value={opts.title ?? ''}
                      onChange={(e) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), title: e.target.value };
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>{tr('tv.sceneOptSeverity')}</label>
                    <div>
                      <Segmented<TvAnnouncementSeverity>
                        value={opts.severity ?? 'info'}
                        options={[
                          { value: 'info', label: tr('tv.sceneSeverity.info') },
                          { value: 'warn', label: tr('tv.sceneSeverity.warn') },
                          { value: 'urgent', label: tr('tv.sceneSeverity.urgent') },
                        ]}
                        onChange={(sev) =>
                          updateScene(sc.id, (s) => {
                            s.options = { ...(s.options ?? {}), severity: sev };
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label>{tr('tv.sceneOptBody')}</label>
                    <textarea
                      className="input"
                      rows={2}
                      maxLength={600}
                      value={opts.body ?? ''}
                      onChange={(e) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), body: e.target.value };
                        })
                      }
                    />
                  </div>
                </div>
              )}

              {sc.type === 'night' && (
                <div className="form-grid" style={{ marginTop: 8 }}>
                  <div className="field">
                    <label>{tr('tv.sceneOptDim', { pct: Math.round((opts.dimOpacity ?? 0.58) * 100) })}</label>
                    <input
                      type="range"
                      min={0.15}
                      max={0.85}
                      step={0.05}
                      value={opts.dimOpacity ?? 0.58}
                      onChange={(e) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), dimOpacity: Number(e.target.value) };
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>{tr('tv.sceneOptSlideTag')}</label>
                    <input
                      className="input mono"
                      maxLength={24}
                      list={`tv-tags-${sc.id}`}
                      placeholder="night"
                      value={opts.slideTag ?? 'night'}
                      onChange={(e) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), slideTag: e.target.value.toLowerCase() };
                        })
                      }
                    />
                    <datalist id={`tv-tags-${sc.id}`}>
                      {tagChoices.map((tag) => (
                        <option key={tag} value={tag} />
                      ))}
                    </datalist>
                    {tagChoices.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                        {tagChoices.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            className={`btn small ${(opts.slideTag ?? 'night') === tag ? 'primary' : ''}`}
                            onClick={() =>
                              updateScene(sc.id, (s) => {
                                s.options = { ...(s.options ?? {}), slideTag: tag };
                              })
                            }
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {sc.type === 'prices' && (
                <div style={{ marginTop: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <Switch
                      on={opts.showPackages !== false}
                      label={tr('tv.sceneOptShowPackages')}
                      onChange={(v) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), showPackages: v };
                        })
                      }
                    />
                    <span>{tr('tv.sceneOptShowPackages')}</span>
                  </label>
                </div>
              )}

              {sc.type === 'promo_full' && (
                <div style={{ marginTop: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <Switch
                      on={opts.showClock !== false}
                      label={tr('tv.sceneOptShowClock')}
                      onChange={(v) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), showClock: v };
                        })
                      }
                    />
                    <span>{tr('tv.sceneOptShowClock')}</span>
                  </label>
                </div>
              )}

              {(sc.type === 'map_promo' || sc.type === 'map_only') && (
                <div style={{ marginTop: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <Switch
                      on={Boolean(opts.largeCounters)}
                      label={tr('tv.sceneOptLargeCounters')}
                      onChange={(v) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), largeCounters: v };
                        })
                      }
                    />
                    <span>{tr('tv.sceneOptLargeCounters')}</span>
                  </label>
                </div>
              )}

              {sc.type === 'tournament' && (
                <div className="form-grid" style={{ marginTop: 8 }}>
                  <div className="field">
                    <label>{tr('tv.sceneOptTournamentId')}</label>
                    <input
                      className="input mono"
                      maxLength={48}
                      value={opts.tournamentId ?? ''}
                      onChange={(e) =>
                        updateScene(sc.id, (s) => {
                          s.options = { ...(s.options ?? {}), tournamentId: e.target.value };
                        })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface SceneMiniPreviewProps {
  scene: TvScene;
  slides: TvSlide[];
  activeSlide?: TvSlide;
  siteContent: SiteContent | null;
  resolveMediaUrl?: (ref: string) => string;
  tr: TrFn;
}

function localizedPreview(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    return String(rec.uk ?? rec.pl ?? rec.en ?? rec.ru ?? '');
  }
  return '';
}

function slideCropStyle(slide: TvSlide) {
  const fx = slide.focusX ?? 50;
  const fy = slide.focusY ?? 50;
  const z = slide.zoom ?? 1;
  return {
    width: '100%',
    height: '100%',
    objectFit: 'cover' as const,
    objectPosition: `${fx}% ${fy}%`,
    transformOrigin: `${fx}% ${fy}%`,
    transform: z > 1 ? `scale(${z})` : undefined,
    borderRadius: 8,
  };
}

export function TvSceneMiniPreview({ scene, slides, activeSlide, siteContent, resolveMediaUrl, tr }: SceneMiniPreviewProps) {
  const opts = scene.options ?? {};
  const mapUrl = (ref: string) => (resolveMediaUrl ? resolveMediaUrl(ref) : ref);

  if (scene.type === 'map_only') {
    return (
      <div className="tv-mini-viewport">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <strong style={{ fontSize: 12 }}>{tr('tv.sceneType.map_only')}</strong>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {opts.largeCounters && (
              <>
                <span className="pill" style={{ background: 'rgba(46,242,196,0.16)', borderColor: '#2ef2c4', color: '#2ef2c4', fontWeight: 800 }}>
                  {tr('tv.kpiFree')}: 14
                </span>
                <span className="pill" style={{ background: 'rgba(255,77,133,0.14)', borderColor: '#ff4d85', color: '#ff85ad', fontWeight: 800 }}>
                  {tr('tv.kpiBusy')}: 8
                </span>
              </>
            )}
            <span className="pill" style={{ color: '#2ef2c4' }}>{tr('tv.scenePreviewSampleStdCount')}</span>
            <span className="pill" style={{ color: '#e040fb' }}>{tr('tv.scenePreviewSampleStreamCount')}</span>
          </div>
        </div>
        <div
          style={{
            flex: 1,
            background: '#131722',
            borderRadius: 8,
            border: '1px solid #222a3a',
            display: 'grid',
            gridTemplateColumns: 'repeat(8, minmax(0, 1fr))',
            gap: 6,
            padding: 12,
            placeItems: 'center',
          }}
        >
          {Array.from({ length: 16 }, (_, i) => (
            <div
              key={i}
              style={{
                width: '100%',
                height: 26,
                borderRadius: 5,
                border: `1px solid ${i % 3 === 0 ? '#2ef2c4' : '#ff4d85'}`,
                background: i % 3 === 0 ? 'rgba(46,242,196,0.16)' : 'rgba(255,77,133,0.14)',
                display: 'grid',
                placeItems: 'center',
                fontSize: 10,
                fontWeight: 700,
              }}
            >
              {i + 1}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (scene.type === 'promo_full') {
    const src = activeSlide ? mapUrl(activeSlide.imageDataUrl) : '';
    const isVid = /\.(?:mp4|webm)$/i.test(src);
    return (
      <div className="tv-mini-viewport" style={{ padding: 0, position: 'relative' }}>
        {activeSlide ? (
          isVid ? (
            <video src={src} muted playsInline loop autoPlay style={slideCropStyle(activeSlide)} />
          ) : (
            <img
              src={src}
              alt={activeSlide.title ?? ''}
              style={slideCropStyle(activeSlide)}
            />
          )
        ) : (
          <div style={{ margin: 'auto', fontSize: 12, color: '#6d778b' }}>{tr('tv.previewNoSlides')}</div>
        )}
        {opts.showClock !== false && (
          <div
            style={{
              position: 'absolute',
              top: 10,
              left: 10,
              padding: '4px 10px',
              borderRadius: 99,
              background: 'rgba(7,9,14,0.8)',
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            {tr('tv.scenePreviewSampleClock')}
          </div>
        )}
      </div>
    );
  }

  if (scene.type === 'prices') {
    const zones = siteContent?.zones ?? [];
    return (
      <div className="tv-mini-viewport">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 12.5 }}>{tr('tv.sceneType.prices')}</strong>
        </div>
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
          {zones.length > 0 ? (
            zones.slice(0, 4).map((z, idx) => (
              <div
                key={idx}
                style={{
                  background: '#131722',
                  border: '1px solid #222a3a',
                  borderRadius: 8,
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <strong style={{ fontSize: 11.5 }}>{localizedPreview(z.name)}</strong>
                {(z.rates ?? []).slice(0, 2).map((r, rIdx) => (
                  <div key={rIdx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#a4aab3' }}>
                    <span>{localizedPreview(r.days)}</span>
                    <strong style={{ color: '#2ef2c4' }}>{r.price} zł</strong>
                  </div>
                ))}
              </div>
            ))
          ) : (
            <div style={{ margin: 'auto', fontSize: 12, color: '#6d778b' }}>{tr('tv.sceneType.prices')}</div>
          )}
        </div>
      </div>
    );
  }

  if (scene.type === 'stream') {
    const siteStream = siteContent?.liveStream;
    const raw = (opts.streamUrl || (siteStream?.active ? siteStream.url : '') || '').trim();
    const resolved = resolveStreamEmbedUrl(raw, 'localhost', opts.muted !== false);
    return (
      <div className="tv-mini-viewport" style={{ justifyContent: 'space-between', background: '#05070b' }}>
        <span className="pill" style={{ alignSelf: 'flex-start', background: '#ef4444', color: '#fff', border: 0 }}>
          {tr('tv.scenePreviewLive')}
        </span>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{resolved ? resolved.label : tr('tv.sceneType.stream')}</div>
          <div style={{ fontSize: 11, color: '#a4aab3', marginTop: 4 }}>{opts.streamUrl ? raw : tr('tv.sceneStreamFromSite')}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
          <span className="pill">{tr('tv.scenePreviewSampleStdCount')}</span>
          <span className="pill">{tr('tv.scenePreviewSampleStreamCount')}</span>
        </div>
      </div>
    );
  }

  if (scene.type === 'announcement') {
    const sev = opts.severity ?? 'info';
    const borderCol = sev === 'urgent' ? '#ff4d85' : sev === 'warn' ? '#ffb547' : '#2ef2c4';
    return (
      <div className="tv-mini-viewport" style={{ display: 'grid', placeItems: 'center' }}>
        <div
          style={{
            width: '82%',
            padding: 14,
            borderRadius: 10,
            border: `1.5px solid ${borderCol}`,
            background: '#131722',
          }}
        >
          <div style={{ fontSize: 10, fontWeight: 800, color: borderCol }}>{tr(`tv.sceneSeverity.${sev}`)}</div>
          <div style={{ fontSize: 15, fontWeight: 800, marginTop: 4 }}>{opts.title || (scene.name === 'Map + Promo' ? tr('tv.sceneDefaultName') : scene.name)}</div>
          <div style={{ fontSize: 11.5, color: '#cbd5e1', marginTop: 4 }}>{opts.body || '—'}</div>
        </div>
      </div>
    );
  }

  if (scene.type === 'tournament') {
    return (
      <div className="tv-mini-viewport">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 12.5 }}>{tr('tv.sceneType.tournament')}</strong>
          <span className="pill" style={{ color: '#38bdf8', borderColor: 'rgba(56,189,248,0.45)' }}>
            4 / 8 / 16
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, flex: 1 }}>
          {[1, 2, 3].map((r) => (
            <div key={r} style={{ background: '#131722', borderRadius: 8, padding: 8, border: '1px solid #222a3a', fontSize: 11 }}>
              Round {r}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Night scene
  const tag = (opts.slideTag || 'night').trim().toLowerCase();
  const nightSlide = slides.find((s) => s.enabled && s.imageDataUrl && (s.tags ?? []).includes(tag));
  const nightSrc = nightSlide ? mapUrl(nightSlide.imageDataUrl) : '';
  const nightIsVid = /\.(?:mp4|webm)$/i.test(nightSrc);
  return (
    <div className="tv-mini-viewport" style={{ position: 'relative', justifyContent: 'center', alignItems: 'center', background: '#030407' }}>
      {nightSlide && (
        nightIsVid ? (
          <video
            src={nightSrc}
            muted
            playsInline
            loop
            autoPlay
            style={{
              position: 'absolute',
              inset: 0,
              ...slideCropStyle(nightSlide),
              opacity: Math.max(0.1, 1 - (opts.dimOpacity ?? 0.58)),
            }}
          />
        ) : (
          <img
            src={nightSrc}
            alt=""
            style={{
              position: 'absolute',
              inset: 0,
              ...slideCropStyle(nightSlide),
              opacity: Math.max(0.1, 1 - (opts.dimOpacity ?? 0.58)),
            }}
          />
        )
      )}
      <div style={{ position: 'relative', zIndex: 1, textAlign: 'center' }}>
        <div style={{ fontSize: 10, letterSpacing: 2, color: '#2ef2c4' }}>{tr('tv.sceneType.night')}</div>
        <div style={{ fontSize: 32, fontWeight: 800 }}>{tr('tv.scenePreviewSampleNightClock')}</div>
      </div>
    </div>
  );
}
