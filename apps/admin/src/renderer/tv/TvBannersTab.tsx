import { ArrowDown, ArrowUp, Calendar, ChevronDown, Crop, Film, FolderOpen, Image, LoaderCircle, Plus, QrCode, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { isForScreen, isSlideActiveAt, isSlideExpired, TV_LIMITS, type MediaItem, type TvSlide, type TvSlideMode } from '@vade/protocol';
import { api, errorText } from '../api';
import { optimizeSlideImage } from '../imageOpt';
import { TvSlideMedia } from '../TvSlideMedia';
import { Segmented, Switch } from '../ui';
import { ScreenTargetPicker } from './ScreenTargetPicker';
import { TvQrCards } from './TvQrCards';
import { clampInt, isVideoMediaRef, kbOf, moveItem, nextUniqueId, toWarsawDatetimeLocal, TV_VIDEO_ERR_KEY } from './tvHelpers';
import { DayChips, toggleDay } from './tvParts';
import type { TvStudio } from './useTvStudio';

type SlidePatch = (fn: (slide: TvSlide) => void) => void;

function CropPanel({ slide, patch, s }: { slide: TvSlide; patch: SlidePatch; s: TvStudio }) {
  const { tr } = s;
  const fx = slide.focusX ?? 50;
  const fy = slide.focusY ?? 50;
  const zoom = slide.zoom ?? 1;
  const slider = (label: string, value: number, min: number, max: number, step: number, set: (sl: TvSlide, v: number) => void) => (
    <label className="tv-crop-slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => patch((sl) => set(sl, Number(e.target.value)))} />
    </label>
  );
  return (
    <div className="tv-spoiler-panel">
      <label className="tv-check-row">
        <Switch
          on={slide.fit === 'contain'}
          label={tr('tv.slideFitContain')}
          onChange={(v) =>
            patch((sl) => {
              if (v) sl.fit = 'contain';
              else delete sl.fit;
            })
          }
        />
        <span>
          <strong>{tr('tv.slideFitContain')}</strong>
          <span className="hint">{tr('tv.slideFitHint')}</span>
        </span>
      </label>
      {slider(tr('tv.slideCropFocusX', { val: fx }), fx, TV_LIMITS.minFocus, TV_LIMITS.maxFocus, 1, (sl, v) => void (sl.focusX = v))}
      {slider(tr('tv.slideCropFocusY', { val: fy }), fy, TV_LIMITS.minFocus, TV_LIMITS.maxFocus, 1, (sl, v) => void (sl.focusY = v))}
      {slider(tr('tv.slideCropZoom', { val: zoom.toFixed(2) }), zoom, TV_LIMITS.minZoom, TV_LIMITS.maxZoom, 0.05, (sl, v) => void (sl.zoom = v))}
      <button
        type="button"
        className="btn small tv-self-start"
        onClick={() =>
          patch((sl) => {
            delete sl.focusX;
            delete sl.focusY;
            delete sl.zoom;
            delete sl.fit;
          })
        }
      >
        <RotateCcw size={11} /> {tr('tv.slideCropReset')}
      </button>
    </div>
  );
}

function TimingPanel({ slide, patch, s }: { slide: TvSlide; patch: SlidePatch; s: TvStudio }) {
  const { tr } = s;
  const isNight = (slide.tags ?? []).includes('night');
  return (
    <div className="tv-spoiler-panel">
      <div className="form-grid">
        <div className="field">
          <label>{tr('tv.slideStartAt')}</label>
          <input type="datetime-local" className="input mono" value={toWarsawDatetimeLocal(slide.startAt)} onChange={(e) => patch((sl) => void (sl.startAt = e.target.value || undefined))} />
        </div>
        <div className="field">
          <label>{tr('tv.slideEndAt')}</label>
          <input type="datetime-local" className="input mono" value={toWarsawDatetimeLocal(slide.endAt)} onChange={(e) => patch((sl) => void (sl.endAt = e.target.value || undefined))} />
        </div>
      </div>
      <div className="tv-inline">
        <DayChips
          s={s}
          days={slide.days ?? []}
          onToggle={(d) =>
            patch((sl) => {
              const next = toggleDay(sl.days, d);
              sl.days = next.length > 0 ? next : undefined;
            })
          }
        />
        <span className="tv-time-range">
          <input type="time" className="input mono" aria-label={tr('tv.scheduleFrom')} value={slide.timeFrom ?? ''} onChange={(e) => patch((sl) => void (sl.timeFrom = e.target.value || undefined))} />
          <span className="muted">–</span>
          <input type="time" className="input mono" aria-label={tr('tv.scheduleTo')} value={slide.timeTo ?? ''} onChange={(e) => patch((sl) => void (sl.timeTo = e.target.value || undefined))} />
        </span>
      </div>
      <button
        type="button"
        aria-pressed={isNight}
        className={`tv-tag-chip tv-self-start${isNight ? ' is-on' : ''}`}
        onClick={() =>
          patch((sl) => {
            const tags = new Set(sl.tags ?? []);
            if (tags.has('night')) tags.delete('night');
            else tags.add('night');
            sl.tags = tags.size ? [...tags] : undefined;
          })
        }
      >
        {tr('tv.slideTagNight')}
      </button>
    </div>
  );
}

function SlideCard({ s, slide, idx, onReplace, busy }: { s: TvStudio; slide: TvSlide; idx: number; onReplace: () => void; busy: boolean }) {
  const { tr, draft } = s;
  const [open, setOpen] = useState<'crop' | 'timing' | null>(null);
  const isVideo = isVideoMediaRef(slide.imageDataUrl);
  const expired = isSlideExpired(slide);
  const patch: SlidePatch = (fn) =>
    s.mutateDraft((d) => {
      const item = d.slides.find((x) => x.id === slide.id);
      if (item) fn(item);
    });
  const cropped = slide.focusX !== undefined || slide.focusY !== undefined || slide.zoom !== undefined || slide.fit === 'contain';
  const timed = Boolean(slide.startAt || slide.endAt || slide.days?.length || slide.timeFrom || slide.timeTo || slide.tags?.includes('night'));
  const onThisTv = slide.enabled && isForScreen(slide, s.tvId);
  const spoiler = (id: 'crop' | 'timing', icon: ReactNode, label: string, marked: boolean) => (
    <button type="button" aria-expanded={open === id} className={`tv-spoiler-btn${open === id ? ' open' : ''}`} onClick={() => setOpen((cur) => (cur === id ? null : id))}>
      {icon} <span>{label}</span>
      {marked && <span className="tv-spoiler-dot" />}
      <ChevronDown size={13} className="tv-spoiler-chev" />
    </button>
  );

  return (
    <article className={`tv-item${slide.enabled ? '' : ' is-disabled'}${expired ? ' is-expired' : ''}`}>
      <div className="tv-item-media">
        <div className="tv-slide-media-box">
          <TvSlideMedia slide={slide} src={s.mediaUrl(slide.imageDataUrl)} isVideo={isVideo} alt={slide.title || tr('tv.slideNum', { num: idx + 1 })} />
          {slide.mode === 'with_text' && (slide.title || slide.subtitle) && (
            <div className="tv-slide-caption">
              {slide.title && <strong>{slide.title}</strong>}
              {slide.subtitle && <span>{slide.subtitle}</span>}
            </div>
          )}
        </div>
        <button type="button" className="btn small" disabled={busy} onClick={onReplace}>
          <RefreshCw size={13} /> {tr('tv.slideReplaceImage')}
        </button>
        <span className="dim mono tv-item-size">{isVideo ? tr('tv.slideVideoShort') : tr('tv.imageSizeKb', { kb: kbOf(slide.imageDataUrl) })}</span>
      </div>

      <div className="tv-item-body">
        <div className="tv-card-head">
          <strong>{tr('tv.slideNum', { num: idx + 1 })}</strong>
          {expired && <span className="pill">{tr('tv.slideExpiredBadge', { date: toWarsawDatetimeLocal(slide.endAt).replace('T', ' ') })}</span>}
          {!expired && onThisTv && (
            <span className={`pill${isSlideActiveAt(slide) ? ' is-ok' : ''}`}>{tr(isSlideActiveAt(slide) ? 'tv.ban.onTvNow' : 'tv.ban.onTvLater', { name: s.labelOf(s.tvId) })}</span>
          )}
          <span className="spacer" />
          <Switch on={slide.enabled} label={tr('tv.slideEnabled')} onChange={(v) => patch((sl) => void (sl.enabled = v))} />
          <button type="button" className="icon-btn" disabled={idx === 0} title={tr('tv.slideMoveUp')} onClick={() => s.mutateDraft((d) => void (d.slides = moveItem(d.slides, idx, idx - 1)))}>
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={idx === draft.slides.length - 1}
            title={tr('tv.slideMoveDown')}
            onClick={() => s.mutateDraft((d) => void (d.slides = moveItem(d.slides, idx, idx + 1)))}
          >
            <ArrowDown size={14} />
          </button>
          <button type="button" className="icon-btn is-danger" title={tr('tv.slideDelete')} onClick={() => s.mutateDraft((d) => void (d.slides = d.slides.filter((x) => x.id !== slide.id)))}>
            <Trash2 size={14} />
          </button>
        </div>

        <ScreenTargetPicker
          screens={s.screens}
          value={slide.screens}
          tr={tr}
          onChange={(next) =>
            patch((sl) => {
              if (next) sl.screens = next;
              else delete sl.screens;
            })
          }
        />

        <div className="tv-inline">
          <Segmented<TvSlideMode>
            value={slide.mode}
            options={[
              { value: 'image_only', label: tr('tv.slideModeImageOnly') },
              { value: 'with_text', label: tr('tv.slideModeWithText') },
            ]}
            onChange={(v) => patch((sl) => void (sl.mode = v))}
          />
          {!isVideo && (
            <label className="tv-inline-field">
              <span className="muted">{tr('tv.slideDuration')}</span>
              <input
                className="input mono"
                type="number"
                min={TV_LIMITS.minDurationSec}
                max={TV_LIMITS.maxDurationSec}
                placeholder={String(draft.defaultSlideDurationSec)}
                value={slide.durationSec ?? ''}
                onChange={(e) =>
                  patch((sl) => {
                    if (e.target.value.trim()) sl.durationSec = Number(e.target.value);
                    else delete sl.durationSec;
                  })
                }
                onBlur={() =>
                  slide.durationSec !== undefined &&
                  patch((sl) => void (sl.durationSec = clampInt(sl.durationSec ?? NaN, TV_LIMITS.minDurationSec, TV_LIMITS.maxDurationSec, draft.defaultSlideDurationSec)))
                }
              />
              <span className="muted">{tr('tv.secondsUnit')}</span>
            </label>
          )}
        </div>

        {slide.mode === 'with_text' && (
          <div className="form-grid">
            <input className="input" maxLength={120} aria-label={tr('tv.slideTitle')} placeholder={tr('tv.slideTitlePlaceholder')} value={slide.title ?? ''} onChange={(e) => patch((sl) => void (sl.title = e.target.value))} />
            <input className="input" maxLength={220} aria-label={tr('tv.slideSubtitle')} placeholder={tr('tv.slideSubtitlePlaceholder')} value={slide.subtitle ?? ''} onChange={(e) => patch((sl) => void (sl.subtitle = e.target.value))} />
          </div>
        )}

        <div className="tv-spoiler-bar">
          {spoiler('timing', <Calendar size={13} />, tr('tv.slideSpoilerSchedule'), timed)}
          {spoiler('crop', <Crop size={13} />, tr('tv.slideSpoilerCrop'), cropped)}
        </div>
        {open === 'timing' && <TimingPanel slide={slide} patch={patch} s={s} />}
        {open === 'crop' && <CropPanel slide={slide} patch={patch} s={s} />}
      </div>
    </article>
  );
}

function MediaPicker({ s, onPick, onClose }: { s: TvStudio; onPick: (item: MediaItem) => void; onClose: () => void }) {
  const { tr } = s;
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  if (!started.current) {
    started.current = true;
    void api
      .mediaList()
      .then((res) => (res.ok ? setItems(res.items) : setError(res.error || tr('tv.mediaPickerNoSite'))))
      .catch((e) => setError(errorText(e)));
  }
  return (
    <div className="tv-media-picker">
      <div className="tv-card-head">
        <strong>{tr('tv.mediaPickerTitle')}</strong>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={onClose}>
          {tr('common.close')}
        </button>
      </div>
      {error ? (
        <div className="errors">{error}</div>
      ) : !items ? (
        <LoaderCircle size={16} className="spin" />
      ) : items.length === 0 ? (
        <div className="hint">{tr('tv.mediaPickerEmpty')}</div>
      ) : (
        <div className="tv-media-picker-grid">
          {items.map((item) => (
            <button key={item.key} type="button" className="tv-media-picker-item" title={item.key} onClick={() => onPick(item)}>
              <span className="media-thumb">{item.kind === 'video' ? <video src={s.mediaUrl(item.url)} muted playsInline /> : <img src={s.mediaUrl(item.url)} alt={item.key} />}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Banners of every TV in one list; each banner carries its own TV chips. */
function TvSlides({ s }: { s: TvStudio }) {
  const { tr, draft } = s;
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [picker, setPicker] = useState(false);
  const [onlyThisTv, setOnlyThisTv] = useState(false);
  const addRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const full = draft.slides.length >= TV_LIMITS.maxSlides;
  const expired = draft.slides.filter((x) => isSlideExpired(x)).length;

  const push = (refs: string[]) =>
    s.mutateDraft((d) => {
      for (const ref of refs) {
        if (d.slides.length >= TV_LIMITS.maxSlides) return;
        d.slides.push({ id: nextUniqueId('slide', d.slides.map((x) => x.id)), enabled: true, imageDataUrl: ref, mode: 'image_only' });
      }
    });

  const optimize = async (files: File[], apply: (dataUrls: string[]) => void) => {
    setBusy(true);
    try {
      const out: string[] = [];
      for (const file of files) out.push((await optimizeSlideImage(file)).dataUrl);
      apply(out);
    } catch (e) {
      s.toast('error', `${tr('tv.imageOptError')}: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const addFiles = (list: FileList | null) => {
    const files = Array.from(list ?? []).slice(0, TV_LIMITS.maxSlides - draft.slides.length);
    if (files.length > 0) void optimize(files, push);
  };
  const owner = (fn: () => void) => () => s.requireOwner(tr('tv.unlockHint'), fn);

  const pickVideo = async () => {
    try {
      const res = await api.pickTvVideoSlide();
      if (res.canceled) return;
      if (res.errorCode || !res.ref) s.toast('error', tr(TV_VIDEO_ERR_KEY[res.errorCode ?? 'read_failed']));
      else push([res.ref]);
    } catch (e) {
      s.toast('error', errorText(e));
    }
  };

  return (
    <>
      <input
        ref={addRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          const id = replaceId.current;
          e.target.value = '';
          if (file && id) void optimize([file], ([ref]) => s.mutateDraft((d) => void d.slides.filter((x) => x.id === id).forEach((x) => (x.imageDataUrl = ref))));
        }}
      />

      {!full && (
        <div
          className={`tv-dropzone${drag ? ' is-drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            const files = e.dataTransfer.files;
            owner(() => addFiles(files))();
          }}
        >
          <Upload size={20} />
          <div className="tv-dropzone-text">
            <strong>{tr('tv.dropzoneTitle')}</strong>
            <span className="hint">{tr('tv.dropzoneHint')}</span>
          </div>
          <div className="tv-dropzone-actions">
            <button type="button" className="btn small primary" disabled={busy} onClick={owner(() => addRef.current?.click())}>
              {busy ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />} {tr('tv.addSlide')}
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={owner(() => void pickVideo())}>
              <Film size={14} /> {tr('tv.addVideoSlide')}
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={() => setPicker((v) => !v)}>
              <FolderOpen size={14} /> {tr('tv.pickFromMedia')}
            </button>
          </div>
        </div>
      )}
      {picker && !full && (
        <MediaPicker
          s={s}
          onClose={() => setPicker(false)}
          onPick={(item) => {
            push([item.url]);
            setPicker(false);
          }}
        />
      )}

      <div className="tv-list-bar">
        <span className="dim">{tr('tv.slidesCounter', { count: draft.slides.length, max: TV_LIMITS.maxSlides })}</span>
        {s.screens.length > 1 && (
          <label className="tv-check-row is-inline">
            <Switch on={onlyThisTv} label={tr('tv.ban.onlyThis', { name: s.labelOf(s.tvId) })} onChange={setOnlyThisTv} />
            <span>{tr('tv.ban.onlyThis', { name: s.labelOf(s.tvId) })}</span>
          </label>
        )}
        <span className="spacer" />
        {expired > 0 && (
          <button type="button" className="btn small" onClick={() => s.mutateDraft((d) => void (d.slides = d.slides.filter((x) => !isSlideExpired(x))))}>
            <Trash2 size={13} /> {tr('tv.removeExpiredSlides', { count: expired })}
          </button>
        )}
      </div>

      {draft.slides.length === 0 ? (
        <div className="empty-state">
          <Image size={24} />
          <span>{tr('tv.slidesEmpty')}</span>
        </div>
      ) : (
        draft.slides.map((slide, idx) =>
          onlyThisTv && !isForScreen(slide, s.tvId) ? null : (
            <SlideCard
              key={slide.id}
              s={s}
              slide={slide}
              idx={idx}
              busy={busy}
              onReplace={owner(() => {
                replaceId.current = slide.id;
                replaceRef.current?.click();
              })}
            />
          ),
        )
      )}
    </>
  );
}

export function TvBannersTab({ s }: { s: TvStudio }) {
  const { tr, draft } = s;
  const [view, setView] = useState<'slides' | 'qr'>('slides');
  return (
    <>
      <div className="tv-tab-bar">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            {
              value: 'slides',
              label: (
                <span className="seg-icon">
                  <Image size={13} /> {tr('tv.zoneSlides', { count: draft.slides.length })}
                </span>
              ),
            },
            {
              value: 'qr',
              label: (
                <span className="seg-icon">
                  <QrCode size={13} /> {tr('tv.zoneQr', { count: draft.qrCards.length })}
                </span>
              ),
            },
          ]}
        />
        <span className="hint">{tr(view === 'slides' ? 'tv.slidesHint' : 'tv.qrHint')}</span>
      </div>
      {view === 'slides' ? <TvSlides s={s} /> : <TvQrCards s={s} />}
    </>
  );
}
