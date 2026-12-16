import { slideMediaStyle } from '../../../protocol/src/tv';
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
      // A smaller picture (zoom < 1) or "whole picture" (contain) leaves space around it: fill it with a blurred copy.
      const backdrop = !isVideo && imgSrc && slideMediaStyle(s).backdrop ? `<img class="tv-slide__bg" src="${esc(imgSrc)}" alt="" aria-hidden="true">` : '';
      return `
        <div class="tv-slide${i === 0 ? ' is-active' : ''}">
          ${backdrop}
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

/**
 * Applies banner framing (`focusX`, `focusY`, `zoom` 0.5–2, `fit` cover / contain) via CSSOM (never inline `style=`
 * HTML attributes). The same rule as the launcher previews: protocol slideMediaStyle.
 */
export function applySlideCrop(container: HTMLElement | null, slides: TvSlidePayload[]): void {
  if (!container || typeof container.querySelectorAll !== 'function') return;
  const mediaNodes = container.querySelectorAll('.tv-slide__img');
  if (!mediaNodes || !mediaNodes.length) return;
  for (let i = 0; i < mediaNodes.length && i < slides.length; i++) {
    const mediaEl = mediaNodes[i] as HTMLElement | null;
    const s = slides[i];
    if (!mediaEl || !mediaEl.style || !s) continue;
    const st = slideMediaStyle(s);
    mediaEl.style.objectFit = st.objectFit;
    mediaEl.style.objectPosition = st.objectPosition;
    mediaEl.style.transformOrigin = st.transformOrigin;
    mediaEl.style.transform = st.transform;
  }
}

export interface CarouselController {
  /** `onAllBroken`: not one slide could be loaded, so the frame would stay black. */
  start(slides: TvSlidePayload[], defaultSec: number, onAllBroken?: () => void): void;
  stop(): void;
}

/** Manages timed image slides and full-duration MP4/WebM video slides inside `getContainer()`. */
export function createSlideCarousel(getContainer: () => HTMLElement | null): CarouselController {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cleanupVideo: (() => void) | null = null;
  let activeSlides: TvSlidePayload[] = [];
  let defaultDuration = 8;
  /** Slides whose picture failed to load: skipped, so the frame never stays empty */
  const broken = new Set<number>();
  let currentIdx = 0;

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
    const n = activeSlides.length;
    let activeIdx = ((idx % n) + n) % n;
    for (let k = 0; k < n && broken.has(activeIdx); k++) activeIdx = (activeIdx + 1) % n;
    currentIdx = activeIdx;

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
    start(slides: TvSlidePayload[], defaultSec: number, onAllBroken?: () => void) {
      activeSlides = slides;
      defaultDuration = defaultSec;
      broken.clear();
      const container = getContainer();
      const markBroken = (el: Element, i: number) => {
        if (broken.has(i)) return;
        broken.add(i);
        el.classList?.add('is-broken');
        if (broken.size >= activeSlides.length) {
          stop();
          // After the current call stack: the owner re-renders and may replace this very carousel.
          if (onAllBroken) setTimeout(onAllBroken, 0);
          return;
        }
        // the shown slide failed: move on
        if (currentIdx === i) showAt(i + 1);
      };
      container?.querySelectorAll?.('.tv-slide').forEach((el, i) => {
        const video = (el as HTMLElement).querySelector?.('video') as HTMLVideoElement | null;
        if (video && typeof video.addEventListener === 'function') {
          // All videos preload at once: a broken one fails long before its turn, when nobody listened for it yet.
          if (video.error) markBroken(el, i);
          else video.addEventListener('error', () => markBroken(el, i), { once: true });
          return;
        }
        const img = (el as HTMLElement).querySelector?.('img.tv-slide__img') as HTMLImageElement | null;
        if (!img || typeof img.addEventListener !== 'function') return;
        if (img.complete && img.naturalWidth === 0 && img.getAttribute?.('src')) markBroken(el, i);
        else img.addEventListener('error', () => markBroken(el, i), { once: true });
      });
      if (broken.size < activeSlides.length) showAt(0);
    },
    stop,
  };
}
