import { esc } from '../i18n';
import { applySlideCrop, buildSlidesHtml, createSlideCarousel } from './carousel';
import { clockHtml, countersHtml, hudSig } from './hud';
import { computeZoneGroups, filterActiveSlides, slideSignature } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createNightScene(): KioskSceneModule {
  let lastSlidesSig = '';
  const carousel = createSlideCarousel(() => document.getElementById('tvSceneStage'));

  return {
    type: 'night',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const tag = state.scene.options?.slideTag?.trim() || 'night';
      const rawDim = Number(state.scene.options?.dimOpacity);
      const dimOpacity = Number.isFinite(rawDim) ? Math.min(0.9, Math.max(0, rawDim)) : 0.58;
      const slides = filterActiveSlides(state.activeSlides, state.kioskCfg, tag, state.now.getTime(), state.timeZone);
      const sig = `${state.scene.id}:${tag}:${hudSig(state)}:${state.cfg.defaultSlideDurationSec}:${slideSignature(slides)}`;

      const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
      const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
      const zonesHtml = groups
        .map((g) => {
          const count = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `—/${esc(g.total)}`;
          return `<span class="tv-night__pill"><b>${esc(g.label)}:</b> ${count}</span>`;
        })
        .join('');

      if (sig === lastSlidesSig && stage.querySelector('.tv-scene--night')) {
        const sceneEl = stage.querySelector('.tv-scene--night') as HTMLElement | null;
        if (sceneEl) sceneEl.style.setProperty('--night-dim', String(dimOpacity));
        const clockEl = stage.querySelector('.tv-night__clock');
        if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
        const zonesBox = stage.querySelector('.tv-night__zones');
        if (zonesBox) zonesBox.innerHTML = zonesHtml;
        const kpisBox = stage.querySelector('.tv-night__kpis');
        if (kpisBox) kpisBox.innerHTML = countersHtml(state);
        return;
      }

      lastSlidesSig = sig;
      carousel.stop();

      const slidesHtml = slides.length ? buildSlidesHtml(slides, state.kioskCfg, { includeScrimText: false }) : '';

      const site = state.siteCfg.site ?? {};
      stage.innerHTML = `
        <div class="tv-scene tv-scene--night">
          ${slides.length ? `<div class="tv-night__bg">${slidesHtml}</div>` : ''}
          <div class="tv-night__veil" aria-hidden="true"></div>
          <div class="tv-night__content">
            <div class="tv-night__card">
              <div class="tv-night__eyebrow">${esc(site.name || 'VADE')} · ${esc(state.i18n.ui('availability.scenes.nightMode'))}</div>
              ${clockHtml(state, 'tv-night__clock')}
              <div class="tv-night__kpis">${countersHtml(state)}</div>
              <div class="tv-night__zones">${zonesHtml}</div>
            </div>
          </div>
        </div>`;

      applySlideCrop(stage, slides);
      const sceneEl = stage.querySelector('.tv-scene--night') as HTMLElement | null;
      if (sceneEl) sceneEl.style.setProperty('--night-dim', String(dimOpacity));

      if (slides.length) {
        const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
        carousel.start(slides, defaultSec, () => state.onMediaBroken?.(slides));
      }
    },

    destroy() {
      carousel.stop();
      lastSlidesSig = '';
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
