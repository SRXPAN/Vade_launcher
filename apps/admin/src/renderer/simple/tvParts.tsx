/** Parts of the simple "TV screens" tab: a TV drawn as a TV, the picture chooser and the banners. */
import { CalendarCheck, CalendarDays, CalendarRange, Check, Clock, Copy, Image, LoaderCircle, Lock, Map as MapIcon, Megaphone, Moon, Pencil, Pin, Plus, RefreshCw, Search, Swords, Tag, Trash2, Tv, Undo2, Video, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { isTvSceneEmpty, resolveScreenState, selectSceneSlides, TV_LIMITS, type PublicTvScene, type TvScene, type TvSceneType, type TvSlide } from '@vade/protocol';
import type { I18nKey } from '../i18n';
import { optimizeSlideImage } from '../imageOpt';
import { TvSlideMedia } from '../TvSlideMedia';
import { ScreenTargetPicker, targetSummary } from '../tv/ScreenTargetPicker';
import { TvSceneMiniPreview } from '../tv/TvMiniPreview';
import { TvScreenView } from '../tv/TvPreview';
import { isVideoMediaRef, SCENE_TYPE_KEY, warsawTime, type TrFn } from '../tv/tvHelpers';
import type { TvListItem, TvStudio } from '../tv/useTvStudio';
import { ConfirmDialog } from '../ui';
import { EasyCard, EasyChoice, EasyNote } from './kit';
import {
  addDays,
  bannerState,
  dayOf,
  dayProblem,
  endAfter,
  endTemporary,
  firstDay,
  isTvChanged,
  lastDay,
  newBanner,
  picturesFor,
  putBack,
  showOnTv,
  showsBanners,
  SMALL_PICTURE,
  whyThis,
  type BannerState,
  type DayProblem,
  type TvPicture,
} from './tvModel';

const PICTURE_NAME: Record<TvSceneType, I18nKey> = {
  map_promo: 'ez.tv.picMapPromo',
  map_only: 'ez.tv.picMap',
  prices: 'ez.tv.picPrices',
  promo_full: 'ez.tv.picBanners',
  stream: 'tv.sceneType.stream',
  tournament: 'tv.sceneType.tournament',
  announcement: 'tv.sceneType.announcement',
  night: 'tv.sceneType.night',
};
const PICTURE_HELP: Partial<Record<TvSceneType, I18nKey>> = {
  map_promo: 'ez.tv.helpMapPromo',
  map_only: 'ez.tv.helpMap',
  prices: 'ez.tv.helpPrices',
  promo_full: 'ez.tv.helpBanners',
  stream: 'ez.tv.helpStream',
  tournament: 'ez.tv.helpTournament',
};
const PICTURE_EMPTY: Partial<Record<TvSceneType, I18nKey>> = {
  prices: 'ez.tv.noPrices',
  promo_full: 'ez.tv.noBanners',
  stream: 'ez.tv.noStream',
  tournament: 'ez.tv.noTournament',
};
const PICTURE_ICON: Record<TvSceneType, LucideIcon> = { map_promo: MapIcon, map_only: MapIcon, prices: Tag, promo_full: Image, stream: Video, tournament: Swords, announcement: Megaphone, night: Moon };
const NO_HUD = { clock: false, free: false, busy: false };

/** The drawings of the old tab with its technical "add this first" texts replaced by plain ones. */
function plain(s: TvStudio): TvStudio {
  const tr: TrFn = (key, params) => (key === 'tv.previewNoSlides' ? s.t('ez.tv.picBanners') : key === 'tv.previewNoCards' ? 'QR' : s.tr(key, params));
  return { ...s, tr };
}

/** What a worker calls this picture; the owner's own name is added only when there are several of the kind. */
function pictureName(s: TvStudio, screenId: string, scene: PublicTvScene): string {
  const kind = s.t(PICTURE_NAME[scene.type]);
  const same = s.draft.scenes.filter((x) => x.type === scene.type && (!x.screens?.length || x.screens.includes(screenId)));
  const own = same.length > 1 ? same.find((x) => x.id === scene.id)?.name.trim() : '';
  return own ? `${kind}: ${own}` : kind;
}

/** "20:00", "02:00 (tomorrow)" or "20:00 (05.01)". */
function clockText(s: TvStudio, at: number, now: number): string {
  const time = warsawTime(new Date(at).toISOString());
  const day = dayOf(at);
  if (day === dayOf(now)) return time;
  if (day === addDays(dayOf(now), 1)) return s.t('ez.tv.tomorrow', { time });
  return `${time} (${day.slice(8)}.${day.slice(5, 7)})`;
}

const dayText = (s: TvStudio, day: string) => new Intl.DateTimeFormat(s.locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** Screen, bezel and stand around any picture. */
function TvSet({ off, children }: { off?: boolean; children: ReactNode }) {
  return (
    <span className={`ez-tv-set${off ? ' is-off' : ''}`}>
      <span className="ez-tv-glass">{children}</span>
      <span className="ez-tv-stand" aria-hidden="true" />
    </span>
  );
}

function Drawing({ s, screenId, scene, now, hud = NO_HUD }: { s: TvStudio; screenId: string; scene: TvScene | PublicTvScene; now: number; hud?: typeof NO_HUD }) {
  const { tr } = plain(s);
  const slides = selectSceneSlides(s.draft.slides, scene, now, undefined, screenId);
  return <TvSceneMiniPreview scene={{ name: '', ...scene }} slides={slides} qrCount={0} siteContent={s.siteContent} resolveMediaUrl={s.mediaUrl} hud={hud} tr={tr} />;
}

/** The address to type on a TV, big enough to read from across the hall. */
export function TvAddress({ s, url }: { s: TvStudio; url: string }) {
  const done = s.copiedUrl === url;
  return (
    <span className="ez-tv-address">
      <code>{url}</code>
      <button type="button" className="btn" onClick={() => s.copyUrl(url)}>
        {done ? <Check size={16} /> : <Copy size={16} />} {s.t(done ? 'ez.tv.copied' : 'ez.tv.copy')}
      </button>
    </span>
  );
}

function useTvWords(s: TvStudio, tv: TvListItem, now: Date) {
  const { t, draft, config } = s;
  const nowMs = now.getTime();
  const why = useMemo(() => whyThis(draft, tv.id, nowMs), [draft, tv.id, nowMs]);
  const state = s.nowOn(tv.id, draft, now);
  const wanted = state.emptyScene ?? state.scene;
  const changed = isTvChanged(draft, config, tv.id);
  const next = 'scene' in why ? { time: clockText(s, why.at, nowMs), next: pictureName(s, tv.id, why.scene) } : { time: '', next: '' };
  const reason = {
    stay: () => t('ez.tv.whyStay'),
    held: () => t('ez.tv.whyHeld'),
    ruled: () => t('ez.tv.whyRuled'),
    rule: () => t('ez.tv.whyRule', next),
    later: () => t('ez.tv.whyLater', next),
    timed: () => t('ez.tv.whyTimed', next),
  }[why.kind]();
  return { state, wanted, changed, reason, name: pictureName(s, tv.id, state.scene) };
}

/** One TV: what is on it, for how long, and what to do when it is not right. */
export function TvCard({ s, tv, now, open, onToggle }: { s: TvStudio; tv: TvListItem; now: Date; open: boolean; onToggle: () => void }) {
  const { t } = s;
  const { state, wanted, changed, reason, name } = useTvWords(s, tv, now);
  const saved = s.nowOn(tv.id, s.config, now);
  const checking = !tv.online && s.screensLoading;
  // Only TVs on the club network take commands; one opened over the internet cannot be reloaded from here.
  const reachable = tv.online && tv.source !== 'site';
  const stale = tv.online && tv.shown && !changed && !saved.announcement && !tv.shown.emptySceneId && tv.shown.sceneId !== saved.scene.id;
  const url = s.tvUrl(tv.id);
  return (
    <article className={`ez-tv-card${open ? ' is-open' : ''}`}>
      <header>
        <strong>{tv.label}</strong>
        <span className={`ez-tv-state ${tv.online ? 'is-on' : 'is-off'}`}>{t(tv.online ? 'ez.tv.on' : checking ? 'ez.tv.checking' : 'ez.tv.off')}</span>
      </header>
      <button type="button" className="ez-tv-screen" tabIndex={-1} aria-label={`${tv.label}: ${t('ez.tv.change')}`} onClick={onToggle}>
        <TvSet off={!tv.online && !changed}>
          <Drawing s={s} screenId={tv.id} scene={s.sceneOf(state.scene.id) ?? state.scene} now={now.getTime()} />
        </TvSet>
      </button>
      <p className="ez-tv-words">
        <span className="ez-small">{t(changed ? 'ez.tv.afterSave' : stale ? 'ez.tv.should' : tv.online ? 'ez.tv.shows' : 'ez.tv.willShow')}</span>
        <strong>{name}</strong>
        <span>{reason}</span>
        {changed && <em>{t('ez.tv.unsaved')}</em>}
      </p>
      {state.emptyScene && <EasyNote tone="warn">{t('ez.tv.empty', { wanted: pictureName(s, tv.id, wanted), shown: name })}</EasyNote>}
      {tv.online && state.announcement && <EasyNote>{t('ez.tv.notice', { time: warsawTime(state.announcement.until) })}</EasyNote>}
      {stale && <EasyNote tone="warn">{t('ez.tv.stale', { button: t('ez.tv.reload') })}</EasyNote>}
      {!tv.online && !checking && !s.serverStatus?.error && (
        <div className="ez-tv-wake">
          <span>{t(url ? 'ez.tv.wakeUp' : 'ez.tv.wakeUpShort')}</span>
          {url && <TvAddress s={s} url={url} />}
        </div>
      )}
      <footer>
        <button type="button" className={`btn${open ? '' : ' primary'}`} aria-expanded={open} onClick={onToggle}>
          <Pencil size={16} /> {t(open ? 'common.close' : 'ez.tv.change')}
        </button>
        {reachable && (
          <>
            <button type="button" className="btn" disabled={s.busyKey === `${tv.id}:reload`} onClick={() => s.sendCommand(tv.id, 'reload')}>
              <RefreshCw size={16} className={s.busyKey === `${tv.id}:reload` ? 'spin' : undefined} /> {t('ez.tv.reload')}
            </button>
            <button type="button" className="btn" title={t('ez.tv.whichHelp')} disabled={s.busyKey === `${tv.id}:identify`} onClick={() => s.sendCommand(tv.id, 'identify')}>
              <Search size={16} /> {t('ez.tv.which')}
            </button>
          </>
        )}
      </footer>
    </article>
  );
}

const TIMES = [
  { min: 30, title: 'tv.force.d30' },
  { min: 120, title: 'tv.force.d120' },
  { min: 480, title: 'tv.force.d480' },
] as const;

/** Click a picture, then say for how long. Everything stays in the draft until "Save". */
export function PicturePanel({ s, tv, now }: { s: TvStudio; tv: TvListItem; now: Date }) {
  const { t, tr, draft, config } = s;
  const ref = useRef<HTMLDivElement>(null);
  /** The end time set by a button here: tells which button is on */
  const [timed, setTimed] = useState<{ until: string; min: number } | null>(null);
  const { state, wanted, changed, reason, name } = useTvWords(s, tv, now);
  useEffect(() => ref.current?.scrollIntoView({ block: 'nearest' }), []);

  const pictures = picturesFor(draft, tv.id);
  const saved = resolveScreenState(config, tv.id, now);
  const until = state.override?.until ?? null;
  const usual = draft.screens.find((x) => x.id === tv.id)?.sceneId === wanted.id;
  const howLong = until && timed?.until === until ? String(timed.min) : usual ? 'keep' : '';

  const put = (picture: TvPicture, min: number | null) => {
    const nowMs = Date.now();
    setTimed(min === null ? null : { min, until: new Date(nowMs + min * 60_000).toISOString() });
    s.mutateDraft((d) => showOnTv(d, config, tv.id, picture, tr(SCENE_TYPE_KEY[picture.scene.type]), min, nowMs));
  };
  const undo = () => s.mutateDraft((d) => putBack(d, config, tv.id));
  const pick = (picture: TvPicture) => {
    if (picture.scene.id === wanted.id) return;
    if (picture.scene.id === saved.scene.id) undo();
    else put(picture, howLong && howLong !== 'keep' ? Number(howLong) : null);
  };
  const isEmpty = (scene: TvScene) => isTvSceneEmpty(scene, selectSceneSlides(draft.slides, scene, now, undefined, tv.id).length, s.factsFor(scene, now));
  const chosen = pictures.find((p) => p.scene.id === wanted.id);
  // A picture put over the usual one: what comes back when it is taken off at once.
  const under = state.override && !changed ? resolveScreenState({ ...draft, screens: draft.screens.map((x) => (x.id === tv.id ? { ...x, override: undefined } : x)) }, tv.id, now).scene : null;

  return (
    <div ref={ref} className="ez-tv-panel">
      <EasyCard icon={Tv} tone="accent" title={t('ez.tv.pickTitle', { name: tv.label })} help={t('ez.tv.pickHelp')}>
        <div className="ez-tv-choose">
          <div className="ez-tv-live">
            <TvSet>
              <TvScreenView s={plain(s)} screenId={tv.id} source="draft" />
            </TvSet>
            <p className="ez-tv-words" aria-live="polite">
              <strong>{name}</strong>
              <span>{reason}</span>
            </p>
            {changed && (
              <button type="button" className="btn" onClick={undo}>
                <Undo2 size={16} /> {t('ez.tv.undo')}
              </button>
            )}
            {under && under.id !== state.scene.id && (
              <button type="button" className="btn" onClick={() => s.mutateDraft((d) => endTemporary(d, tv.id))}>
                <Undo2 size={16} /> {t('ez.tv.back', { name: pictureName(s, tv.id, under) })}
              </button>
            )}
            {wanted.type === 'prices' && s.onOpenPricesEditor && (
              <button type="button" className="btn" onClick={s.onOpenPricesEditor}>
                <Tag size={16} /> {t('tv.prices.edit')}
              </button>
            )}
          </div>
          <div className="ez-tv-options">
            <div className="ez-tv-pics" role="radiogroup" aria-label={t('ez.tv.pickTitle', { name: tv.label })}>
              {pictures.map((p) => {
                const { type } = p.scene;
                const on = p.scene.id === wanted.id;
                const why = !on && isEmpty(p.scene) ? PICTURE_EMPTY[type] : undefined;
                const help = why ?? PICTURE_HELP[type];
                const Icon = PICTURE_ICON[type];
                return (
                  <button key={p.scene.id} type="button" role="radio" aria-checked={on} disabled={Boolean(why)} className={`ez-tv-pic${on ? ' is-on' : ''}`} onClick={() => pick(p)}>
                    <span className="ez-tv-pic-draw" aria-hidden="true">
                      {why ? <Icon size={30} /> : <Drawing s={s} screenId={tv.id} scene={p.scene} now={now.getTime()} />}
                    </span>
                    <strong>
                      {on && <Check size={16} aria-hidden="true" />}
                      {why && <Lock size={14} aria-hidden="true" />}
                      {p.many && p.scene.name.trim() ? `${t(PICTURE_NAME[type])}: ${p.scene.name.trim()}` : t(PICTURE_NAME[type])}
                    </strong>
                    {help && <span>{t(help)}</span>}
                  </button>
                );
              })}
            </div>
            {chosen && (changed || until) && (
              <div className="ez-tv-long">
                <h4>{t('ez.tv.howLong')}</h4>
                <EasyChoice
                  label={t('ez.tv.howLong')}
                  value={howLong}
                  onChange={(v) => put(chosen, v === 'keep' ? null : Number(v))}
                  options={[
                    { value: 'keep', icon: Pin, title: t('ez.tv.keep') },
                    ...TIMES.map(({ min, title }) => ({ value: String(min), icon: Clock, title: t(title), help: t('ez.tv.until', { time: clockText(s, now.getTime() + min * 60_000, now.getTime()) }) })),
                  ]}
                />
              </div>
            )}
          </div>
        </div>
      </EasyCard>
    </div>
  );
}

/* ---------- banners ---------- */

const DAY_PROBLEM: Record<DayProblem, I18nKey> = { bad: 'ez.tv.dayBad', past: 'ez.tv.dayPast', far: 'ez.tv.dayFar' };
const PERIODS = [
  { id: 'today', days: 0, icon: CalendarCheck, title: 'ez.tv.today' },
  { id: 'week', days: 7, icon: CalendarDays, title: 'ez.tv.week' },
  { id: 'month', days: 30, icon: CalendarRange, title: 'ez.tv.month' },
] as const;

function untilText(s: TvStudio, slide: TvSlide): string {
  const last = lastDay(slide);
  if (!last) return s.t('ez.tv.always');
  return last.time ? s.t('ez.tv.lastDayTime', { day: dayText(s, last.day), time: last.time }) : s.t('ez.tv.lastDay', { day: dayText(s, last.day) });
}

function BannerPicture({ s, slide, alt }: { s: TvStudio; slide: TvSlide; alt: string }) {
  return (
    <span className="ez-tv-banner-pic">
      <TvSlideMedia slide={slide} src={s.mediaUrl(slide.imageDataUrl)} isVideo={isVideoMediaRef(slide.imageDataUrl)} alt={alt} />
    </span>
  );
}

/** Where one banner is shown and until which day. */
function BannerPanel({ s, slide, title, now }: { s: TvStudio; slide: TvSlide; title: string; now: Date }) {
  const { t } = s;
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.scrollIntoView({ block: 'nearest' }), []);
  const first = firstDay(slide, now.getTime());
  const last = lastDay(slide);
  const [typed, setTyped] = useState<string | null>(null);
  const patch = (fn: (x: TvSlide) => void) =>
    s.mutateDraft((d) => {
      const item = d.slides.find((x) => x.id === slide.id);
      if (item) fn(item);
    });
  const setLast = (day: string | null) =>
    patch((x) => {
      const end = day ? endAfter(day) : undefined;
      if (end) x.endAt = end;
      else delete x.endAt;
    });
  const period = !last ? 'always' : last.time ? '' : (PERIODS.find((p) => addDays(first, p.days) === last.day)?.id ?? '');
  const problem = typed === null ? null : dayProblem(typed, first);
  return (
    <div ref={ref} className="ez-tv-panel">
      <EasyCard icon={Image} tone="accent" title={title} help={untilText(s, slide)}>
        {(s.screens.length > 1 || slide.screens) && (
          <div className="ez-tv-where">
            <h4>{t('ez.tv.where')}</h4>
            <ScreenTargetPicker
              screens={s.screens}
              value={slide.screens}
              tr={s.tr}
              onChange={(next) =>
                patch((x) => {
                  if (next) x.screens = next;
                  else delete x.screens;
                })
              }
            />
          </div>
        )}
        <div className="ez-tv-long">
          <h4>{t('ez.tv.untilWhen')}</h4>
          <EasyChoice<string>
            label={t('ez.tv.untilWhen')}
            value={period}
            onChange={(v) => {
              setTyped(null);
              const p = PERIODS.find((x) => x.id === v);
              setLast(p ? addDays(first, p.days) : null);
            }}
            options={[{ value: 'always', icon: Pin, title: t('ez.tv.always') }, ...PERIODS.map((p) => ({ value: p.id as string, icon: p.icon, title: t(p.title), help: t('ez.tv.until', { time: dayText(s, addDays(first, p.days)) }) }))]}
          />
          <label className="ez-tv-day" htmlFor={id}>
            <span>{t('ez.tv.ownDay')}</span>
            <input
              id={id}
              type="date"
              className="input ez-input"
              min={first}
              value={typed ?? last?.day ?? ''}
              aria-invalid={problem !== null}
              onChange={(e) => {
                const day = e.target.value;
                // Clearing the field must not turn "until Friday" into "forever": that is what the "Always" button is for.
                setTyped(day && dayProblem(day, first) ? day : null);
                if (day && !dayProblem(day, first)) setLast(day);
              }}
            />
          </label>
          {problem && <EasyNote tone="warn">{t(DAY_PROBLEM[problem])}</EasyNote>}
        </div>
        {(slide.days?.length || slide.timeFrom || slide.timeTo) && <EasyNote>{t('ez.tv.ownTimes')}</EasyNote>}
      </EasyCard>
    </div>
  );
}

export function BannersCard({ s, now }: { s: TvStudio; now: Date }) {
  const { t, draft } = s;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TvSlide | null>(null);
  const [warning, setWarning] = useState<I18nKey | null>(null);
  const free = TV_LIMITS.maxSlides - draft.slides.length;
  const owner = (fn: () => void) => s.requireOwner(s.tr('tv.unlockHint'), fn);

  const screens = s.screens.map((tv) => ({ tv, state: s.nowOn(tv.id, draft, now) }));
  // The slides of the state are asked too: the night picture takes only its own banners.
  const tvsFor = (slide: TvSlide) => screens.map(({ tv, state }) => ({ id: tv.id, online: tv.online, withBanners: showsBanners(state.scene.type) && state.slides.some((x) => x.id === slide.id) }));
  const names = (ids: string[]) => ids.map(s.labelOf).join(', ');
  const stateText: Record<BannerState, (ids: string[]) => string> = {
    off: () => t('ez.tv.bannerOff'),
    ended: () => t('ez.tv.ended'),
    waiting: () => t('ez.tv.waiting'),
    nowhere: () => t('ez.tv.nowhere'),
    hidden: () => t('ez.tv.hidden', { full: t('ez.tv.picBanners'), map: t('ez.tv.picMapPromo') }),
    asleep: (ids) => t('ez.tv.asleep', { names: names(ids) }),
    seen: (ids) => t('ez.tv.seen', { names: names(ids) }),
  };

  const add = async (files: File[]) => {
    if (busy || files.length === 0) return;
    setBusy(true);
    setWarning(null);
    const ids = draft.slides.map((x) => x.id);
    const added: TvSlide[] = [];
    for (const file of files.slice(0, free)) {
      try {
        const picture = await optimizeSlideImage(file);
        const slide = newBanner([...ids, ...added.map((x) => x.id)], picture);
        added.push(slide);
        if (picture.width < SMALL_PICTURE) setWarning('ez.tv.small');
      } catch {
        setWarning('ez.tv.badPicture');
      }
    }
    setBusy(false);
    if (added.length === 0) return;
    s.mutateDraft((d) => {
      for (const slide of added) if (d.slides.length < TV_LIMITS.maxSlides) d.slides.push(slide);
    });
    setOpen(added[added.length - 1].id);
  };

  return (
    <EasyCard icon={Image} title={t('ez.tv.bannersTitle')} help={t('ez.tv.bannersHelp')}>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void add(files);
        }}
      />
      {free <= 0 && <EasyNote tone="warn">{t('ez.tv.full', { max: TV_LIMITS.maxSlides })}</EasyNote>}
      {warning && <EasyNote tone="warn">{t(warning)}</EasyNote>}
      <div className="ez-tv-banners">
        {free > 0 && (
          <button
            type="button"
            className={`ez-tv-add${drag ? ' is-drag' : ''}`}
            disabled={busy}
            onClick={() => owner(() => input.current?.click())}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const files = Array.from(e.dataTransfer.files);
              owner(() => void add(files));
            }}
          >
            {busy ? <LoaderCircle size={34} className="spin" aria-hidden="true" /> : <Plus size={34} aria-hidden="true" />}
            <strong>{t(busy ? 'ez.tv.adding' : 'ez.tv.add')}</strong>
            {!busy && <span>{t('ez.tv.addHelp')}</span>}
          </button>
        )}
        {draft.slides.flatMap((slide, i) => {
          const title = slide.title?.trim() || t('ez.tv.bannerNum', { n: i + 1 });
          const { state, ids } = bannerState(slide, tvsFor(slide), now.getTime());
          const isOpen = open === slide.id;
          const card = (
            <article key={slide.id} className={`ez-tv-banner is-${state}${isOpen ? ' is-open' : ''}`}>
              <BannerPicture s={s} slide={slide} alt={title} />
              <strong>{title}</strong>
              <span className="ez-tv-banner-state">{stateText[state](ids)}</span>
              <span className="ez-small">
                {targetSummary(s.screens, slide.screens, s.tr)} · {untilText(s, slide)}
              </span>
              <footer>
                {state === 'off' ? (
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() =>
                      s.mutateDraft((d) => {
                        const item = d.slides.find((x) => x.id === slide.id);
                        if (item) item.enabled = true;
                      })
                    }
                  >
                    {t('ez.tv.turnOn')}
                  </button>
                ) : (
                  <button type="button" className="btn" aria-expanded={isOpen} aria-label={`${title}: ${t('ez.tv.edit')}`} onClick={() => setOpen(isOpen ? null : slide.id)}>
                    <Pencil size={16} /> {t(isOpen ? 'common.close' : 'ez.tv.edit')}
                  </button>
                )}
                <button type="button" className="btn" aria-label={`${title}: ${t('common.remove')}`} onClick={() => owner(() => setRemoving(slide))}>
                  <Trash2 size={16} /> {t('common.remove')}
                </button>
              </footer>
            </article>
          );
          return isOpen ? [card, <BannerPanel key={`${slide.id}:panel`} s={s} slide={slide} title={title} now={now} />] : [card];
        })}
      </div>
      {removing && (
        <ConfirmDialog
          danger
          title={t('ez.tv.removeTitle')}
          confirmLabel={t('common.remove')}
          text={
            <>
              <BannerPicture s={s} slide={removing} alt="" />
              {t('ez.tv.removeText')}
            </>
          }
          onConfirm={() => s.mutateDraft((d) => void (d.slides = d.slides.filter((x) => x.id !== removing.id)))}
          onClose={() => setRemoving(null)}
        />
      )}
    </EasyCard>
  );
}
