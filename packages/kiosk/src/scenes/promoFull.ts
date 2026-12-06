import { esc } from '../i18n';
import { applySlideCrop, buildSlidesHtml, createSlideCarousel } from './carousel';
import { filterActiveSlides, slideSignature } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createPromoFullScene(): KioskSceneModule {
  let lastSig = '';
  const carousel = createSlideCarousel(() => document.getElementById('tvSceneStage'));

  return {
    type: 'promo_full',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const showClock = state.scene.options?.showClock !== false;
      const clockEl = stage.querySelector('.tv-promofull__clock');
      const slides = filterActiveSlides(state.activeSlides, state.kioskCfg, undefined, state.now.getTime(), state.timeZone);
      const sig = `${state.scene.id}:${showClock}:${state.cfg.defaultSlideDurationSec}:${state.cfg.lang}:${slideSignature(slides)}`;

      if (sig === lastSig) {
        if (clockEl && showClock) clockEl.textContent = state.i18n.formatClubTime(state.now);
        return;
      }
      lastSig = sig;
      carousel.stop();

      const site = state.siteCfg.site ?? {};
      const cornerHud = showClock
        ? `<div class="tv-promofull__hud">
             <span class="tv-promofull__brand">${esc(site.name || 'VADE')}</span>
             <span class="tv-promofull__clock">${esc(state.i18n.formatClubTime(state.now))}</span>
           </div>`
        : '';

      if (slides.length) {
        const slidesHtml = buildSlidesHtml(slides, state.kioskCfg, { largeText: true });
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

        applySlideCrop(stage, slides);
        const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
        carousel.start(slides, defaultSec);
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
      carousel.stop();
      lastSig = '';
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
