import type { ResolvedKioskConfig, TvSlidePayload } from '../config';
import { esc } from '../i18n';
import { safeImgSrc } from './mediaHelpers';

const VIDEO_EXT_RE = /\.(?:mp4|webm)$/i;

function isVideoSrc(src: string): boolean {
  return VIDEO_EXT_RE.test(src);
}

/** Renders `.tv-slide` elements for images and MP4/WebM videos without inline `style=`. */
export function buildSlidesHtml(
  slides: TvSlidePayload[],
  kioskCfg: ResolvedKioskConfig,
  opts: { singleLoopVideo?: boolean; largeText?: boolean; includeScrimText?: boolean } = {},
): string {
  const singleLoop = opts.singleLoopVideo !== false && slides.length <= 1;
  const includeScrim = opts.includeScrimText !== false;
  const titleCls = opts.largeText ? 'tv-slide__title tv-slide__title--lg' : 'tv-slide__title';
  const subCls = opts.largeText ? 'tv-slide__sub tv-slide__sub--lg' : 'tv-slide__sub';

  return slides
    .map((s, i) => {
      const imgSrc = safeImgSrc(s.imageDataUrl, kioskCfg);
      const isVideo = isVideoSrc(imgSrc);
      const withText = includeScrim && s.mode === 'with_text' && (s.title || s.subtitle);
      const videoAttrs = singleLoop ? 'autoplay loop muted playsinline preload="auto"' : 'muted playsinline preload="auto"';
      return `
        <div class="tv-slide${i === 0 ? ' is-active' : ''}">
          ${
            isVideo
              ? `<video class="tv-slide__img" src="${esc(imgSrc)}" ${videoAttrs}></video>`
              : `<img class="tv-slide__img" src="${esc(imgSrc)}" alt="${esc(s.title || 'VADE')}">`
          }
          ${
            withText
              ? `<div class="tv-slide__scrim">
                  ${s.title ? `<h2 class="${titleCls}">${esc(s.title)}</h2>` : ''}
                  ${s.subtitle ? `<p class="${subCls}">${esc(s.subtitle)}</p>` : ''}
                </div>`
              : ''
          }
        </div>`;
    })
    .join('');
}

/** Applies banner crop (`focusX`, `focusY`, `zoom`) via CSSOM (never inline `style=` HTML attributes). */
export function applySlideCrop(container: HTMLElement | null, slides: TvSlidePayload[]): void {
  if (!container || typeof container.querySelectorAll !== 'function') return;
  const mediaNodes = container.querySelectorAll('.tv-slide__img');
  if (!mediaNodes || !mediaNodes.length) return;
  for (let i = 0; i < mediaNodes.length && i < slides.length; i++) {
    const mediaEl = mediaNodes[i] as HTMLElement | null;
    const s = slides[i];
    if (!mediaEl || !mediaEl.style || !s) continue;
    const fx = typeof s.focusX === 'number' && Number.isFinite(s.focusX) ? Math.min(100, Math.max(0, s.focusX)) : 50;
    const fy = typeof s.focusY === 'number' && Number.isFinite(s.focusY) ? Math.min(100, Math.max(0, s.focusY)) : 50;
    const zoom = typeof s.zoom === 'number' && Number.isFinite(s.zoom) ? Math.min(2, Math.max(1, s.zoom)) : 1;
    mediaEl.style.objectPosition = `${fx}% ${fy}%`;
    mediaEl.style.transformOrigin = `${fx}% ${fy}%`;
    mediaEl.style.transform = zoom > 1 ? `scale(${zoom})` : '';
  }
}

export interface CarouselController {
  start(slides: TvSlidePayload[], defaultSec: number): void;
  stop(): void;
}

/** Manages timed image slides and full-duration MP4/WebM video slides inside `getContainer()`. */
export function createSlideCarousel(getContainer: () => HTMLElement | null): CarouselController {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cleanupVideo: (() => void) | null = null;
  let activeSlides: TvSlidePayload[] = [];
  let defaultDuration = 8;

  const stop = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (cleanupVideo) {
      cleanupVideo();
      cleanupVideo = null;
    }
  };

  const setBarProgress = (container: HTMLElement, durationSec: number, animate: boolean) => {
    const bar = container.querySelector?.('.tv-slide__bar') as HTMLElement | null;
    if (!bar || !bar.style) return;
    bar.style.transition = 'none';
    bar.style.width = '0%';
    void (bar as unknown as { offsetWidth?: number }).offsetWidth;
    if (animate && durationSec > 0) {
      bar.style.transition = `width ${durationSec}s linear`;
      bar.style.width = '100%';
    } else {
      bar.style.width = '100%';
    }
  };

  const showAt = (idx: number) => {
    stop();
    const container = getContainer();
    if (!container || !activeSlides.length) return;
    const activeIdx = ((idx % activeSlides.length) + activeSlides.length) % activeSlides.length;

    container.querySelectorAll?.('.tv-slide').forEach((el, i) => el.classList?.toggle('is-active', i === activeIdx));
    container.querySelectorAll?.('.tv-slide__dot').forEach((el, i) => el.classList?.toggle('is-active', i === activeIdx));

    const slideNodes = container.querySelectorAll?.('.tv-slide') ?? [];
    for (let i = 0; i < slideNodes.length; i++) {
      if (i === activeIdx) continue;
      const otherVid = (slideNodes[i] as HTMLElement | undefined)?.querySelector?.('video') as HTMLVideoElement | null;
      if (otherVid && typeof otherVid.pause === 'function') {
        try {
          otherVid.pause();
        } catch {
          // ignore media pause errors
        }
      }
    }

    const activeSlideEl = slideNodes[activeIdx] as HTMLElement | undefined;
    const videoEl = activeSlideEl?.querySelector?.('video') as HTMLVideoElement | null;
    const current = activeSlides[activeIdx];
    const fallbackSec = Math.min(30, Math.max(5, Number(current?.durationSec) || defaultDuration));

    if (videoEl) {
      try {
        videoEl.loop = activeSlides.length <= 1;
        videoEl.muted = true;
        if (Number.isFinite(videoEl.currentTime)) videoEl.currentTime = 0;
      } catch {
        // ignore reset errors
      }

      if (activeSlides.length > 1) {
        let finished = false;
        const advanceOnce = () => {
          if (finished) return;
          finished = true;
          showAt(activeIdx + 1);
        };
        const applyVideoBar = () => {
          const d = Number(videoEl.duration);
          if (Number.isFinite(d) && d > 0) {
            setBarProgress(container, d, true);
            if (timer !== null) clearTimeout(timer);
            timer = setTimeout(advanceOnce, Math.ceil(d * 1000) + 1000);
          } else {
            setBarProgress(container, fallbackSec, true);
          }
        };

        const onEnded = () => advanceOnce();
        const onError = () => advanceOnce();
        const onMeta = () => applyVideoBar();

        videoEl.addEventListener?.('ended', onEnded);
        videoEl.addEventListener?.('error', onError);
        videoEl.addEventListener?.('loadedmetadata', onMeta);
        cleanupVideo = () => {
          videoEl.removeEventListener?.('ended', onEnded);
          videoEl.removeEventListener?.('error', onError);
          videoEl.removeEventListener?.('loadedmetadata', onMeta);
        };
        applyVideoBar();
        if (timer === null) {
          timer = setTimeout(advanceOnce, 120_000);
        }
      } else {
        setBarProgress(container, fallbackSec, false);
      }

      if (typeof videoEl.play === 'function') {
        try {
          const p = videoEl.play();
          if (p && typeof (p as Promise<unknown>).catch === 'function') {
            void (p as Promise<unknown>).catch(() => undefined);
          }
        } catch {
          // ignore autoplay rejection
        }
      }
      return;
    }

    setBarProgress(container, fallbackSec, activeSlides.length > 1);
    if (activeSlides.length > 1) {
      timer = setTimeout(() => showAt(activeIdx + 1), fallbackSec * 1000);
    }
  };

  return {
    start(slides: TvSlidePayload[], defaultSec: number) {
      activeSlides = slides;
      defaultDuration = defaultSec;
      showAt(0);
    },
    stop,
  };
}
