import type { TvSlidePayload } from '../config';
import { esc } from '../i18n';
import { filterActiveSlides, safeImgSrc, slideSignature } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createPromoFullScene(): KioskSceneModule {
  let lastSig = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeSlides: TvSlidePayload[] = [];
  let currentIdx = 0;

  const stopTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const showAt = (idx: number, defaultSec: number) => {
    stopTimer();
    const stage = document.getElementById('tvSceneStage');
    if (!stage || !activeSlides.length) return;
    currentIdx = ((idx % activeSlides.length) + activeSlides.length) % activeSlides.length;

    stage.querySelectorAll('.tv-slide').forEach((el, i) => el.classList.toggle('is-active', i === currentIdx));
    stage.querySelectorAll('.tv-slide__dot').forEach((el, i) => el.classList.toggle('is-active', i === currentIdx));

    const current = activeSlides[currentIdx];
    const sec = Math.min(30, Math.max(5, Number(current?.durationSec) || defaultSec));
    const bar = stage.querySelector('.tv-slide__bar') as HTMLElement | null;
    if (bar) {
      bar.style.transition = 'none';
      bar.style.width = '0%';
      void bar.offsetWidth;
      if (activeSlides.length > 1) {
        bar.style.transition = `width ${sec}s linear`;
        bar.style.width = '100%';
      } else {
        bar.style.width = '100%';
      }
    }
    if (activeSlides.length > 1) {
      timer = setTimeout(() => showAt(currentIdx + 1, defaultSec), sec * 1000);
    }
  };

  return {
    type: 'promo_full',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const showClock = state.scene.options?.showClock !== false;
      const clockEl = stage.querySelector('.tv-promofull__clock');
      const slides = filterActiveSlides(state.cfg.slides, state.kioskCfg);
      const sig = `${state.scene.id}:${showClock}:${state.cfg.defaultSlideDurationSec}:${state.cfg.lang}:${slideSignature(slides)}`;

      if (sig === lastSig) {
        if (clockEl && showClock) clockEl.textContent = state.i18n.formatClubTime(state.now);
        return;
      }
      lastSig = sig;
      stopTimer();
      activeSlides = slides;

      const site = state.siteCfg.site ?? {};
      const cornerHud = showClock
        ? `<div class="tv-promofull__hud">
             <span class="tv-promofull__brand">${esc(site.name || 'VADE')}</span>
             <span class="tv-promofull__clock">${esc(state.i18n.formatClubTime(state.now))}</span>
           </div>`
        : '';

      if (slides.length) {
        const slidesHtml = slides
          .map((s, i) => {
            const imgSrc = safeImgSrc(s.imageDataUrl, state.kioskCfg);
            const isVideo = /\.(?:mp4|webm)$/i.test(imgSrc);
            const withText = s.mode === 'with_text' && (s.title || s.subtitle);
            return `
              <div class="tv-slide${i === 0 ? ' is-active' : ''}">
                ${
                  isVideo
                    ? `<video class="tv-slide__img" src="${esc(imgSrc)}" autoplay loop muted playsinline></video>`
                    : `<img class="tv-slide__img" src="${esc(imgSrc)}" alt="${esc(s.title || 'VADE')}">`
                }
                ${
                  withText
                    ? `<div class="tv-slide__scrim">
                        ${s.title ? `<h2 class="tv-slide__title tv-slide__title--lg">${esc(s.title)}</h2>` : ''}
                        ${s.subtitle ? `<p class="tv-slide__sub tv-slide__sub--lg">${esc(s.subtitle)}</p>` : ''}
                      </div>`
                    : ''
                }
              </div>`;
          })
          .join('');
        const dotsHtml =
          slides.length > 1
            ? `<div class="tv-slide__dots">${slides.map((_, i) => `<span class="tv-slide__dot${i === 0 ? ' is-active' : ''}"></span>`).join('')}</div>`
            : '';

        stage.innerHTML = `
          <div class="tv-scene tv-scene--promo-full">
            <div class="tv-promofull__frame">
              ${slidesHtml}
              ${dotsHtml}
              <div class="tv-slide__bar-track"><div class="tv-slide__bar"></div></div>
              ${cornerHud}
            </div>
          </div>`;

        const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
        showAt(0, defaultSec);
      } else {
        stage.innerHTML = `
          <div class="tv-scene tv-scene--promo-full">
            <div class="tv-promofull__frame">
              <div class="tv-promo-fallback">
                <img src="${esc(site.logo || 'assets/logo.svg')}" alt="">
                <div class="tv-promo-fallback__name">${esc(site.name || 'VADE')}</div>
                <div class="tv-promo-fallback__tag">${esc(state.i18n.ui('availability.scenes.noPromoSlides'))}</div>
              </div>
              ${cornerHud}
            </div>
          </div>`;
      }
    },

    destroy() {
      stopTimer();
      lastSig = '';
      activeSlides = [];
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
