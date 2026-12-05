import type { TvSlidePayload } from '../config';
import { esc } from '../i18n';
import { computeZoneGroups, filterActiveSlides, safeImgSrc, slideSignature } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createNightScene(): KioskSceneModule {
  let lastSlidesSig = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let nightSlides: TvSlidePayload[] = [];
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
    if (!stage || !nightSlides.length) return;
    currentIdx = ((idx % nightSlides.length) + nightSlides.length) % nightSlides.length;
    stage.querySelectorAll('.tv-slide').forEach((el, i) => el.classList.toggle('is-active', i === currentIdx));
    const current = nightSlides[currentIdx];
    const sec = Math.min(30, Math.max(5, Number(current?.durationSec) || defaultSec));
    if (nightSlides.length > 1) {
      timer = setTimeout(() => showAt(currentIdx + 1, defaultSec), sec * 1000);
    }
  };

  return {
    type: 'night',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const tag = state.scene.options?.slideTag?.trim() || 'night';
      const rawDim = Number(state.scene.options?.dimOpacity);
      const dimOpacity = Number.isFinite(rawDim) ? Math.min(0.9, Math.max(0, rawDim)) : 0.58;
      const slides = filterActiveSlides(state.cfg.slides, state.kioskCfg, tag);
      const sig = `${state.scene.id}:${tag}:${state.cfg.defaultSlideDurationSec}:${slideSignature(slides)}`;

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
        return;
      }

      lastSlidesSig = sig;
      stopTimer();
      nightSlides = slides;

      const slidesHtml = slides
        .map((s, i) => {
          const imgSrc = safeImgSrc(s.imageDataUrl, state.kioskCfg);
          const isVideo = /\.(?:mp4|webm)$/i.test(imgSrc);
          return `
            <div class="tv-slide${i === 0 ? ' is-active' : ''}">
              ${
                isVideo
                  ? `<video class="tv-slide__img" src="${esc(imgSrc)}" autoplay loop muted playsinline></video>`
                  : `<img class="tv-slide__img" src="${esc(imgSrc)}" alt="${esc(s.title || 'Night')}">`
              }
            </div>`;
        })
        .join('');

      const site = state.siteCfg.site ?? {};
      stage.innerHTML = `
        <div class="tv-scene tv-scene--night">
          ${slides.length ? `<div class="tv-night__bg">${slidesHtml}</div>` : ''}
          <div class="tv-night__veil" aria-hidden="true"></div>
          <div class="tv-night__content">
            <div class="tv-night__card">
              <div class="tv-night__eyebrow">${esc(site.name || 'VADE')} · ${esc(state.i18n.ui('availability.scenes.nightMode'))}</div>
              <div class="tv-night__clock">${esc(state.i18n.formatClubTime(state.now))}</div>
              <div class="tv-night__zones">${zonesHtml}</div>
            </div>
          </div>
        </div>`;

      const sceneEl = stage.querySelector('.tv-scene--night') as HTMLElement | null;
      if (sceneEl) sceneEl.style.setProperty('--night-dim', String(dimOpacity));

      if (slides.length) {
        const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
        showAt(0, defaultSec);
      }
    },

    destroy() {
      stopTimer();
      lastSlidesSig = '';
      nightSlides = [];
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
