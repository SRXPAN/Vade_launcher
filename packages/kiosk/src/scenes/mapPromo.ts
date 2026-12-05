import type { TvQrCardPayload, TvSlidePayload } from '../config';
import { esc } from '../i18n';
import {
  computeZoneGroups,
  filterActiveSlides,
  HEX_COLOR_RE,
  isWifiQrText,
  parseUpdatedDate,
  resolveQrSrc,
  safeCardBgSrc,
  safeImgSrc,
  slideSignature,
} from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

function createCarouselController(
  containerSelector: () => HTMLElement | null,
  slides: TvSlidePayload[],
  defaultSec: number,
  timerRef: { current: ReturnType<typeof setTimeout> | null },
): (idx: number) => void {
  const showSlideAt = (idx: number) => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const bannersEl = containerSelector();
    if (!bannersEl || !slides.length) return;
    const activeIdx = ((idx % slides.length) + slides.length) % slides.length;

    bannersEl.querySelectorAll('.tv-slide').forEach((el, i) => el.classList.toggle('is-active', i === activeIdx));
    bannersEl.querySelectorAll('.tv-slide__dot').forEach((el, i) => el.classList.toggle('is-active', i === activeIdx));

    const current = slides[activeIdx];
    const sec = Math.min(30, Math.max(5, Number(current?.durationSec) || defaultSec));
    const bar = bannersEl.querySelector('.tv-slide__bar') as HTMLElement | null;
    if (bar) {
      bar.style.transition = 'none';
      bar.style.width = '0%';
      void bar.offsetWidth;
      if (slides.length > 1) {
        bar.style.transition = `width ${sec}s linear`;
        bar.style.width = '100%';
      } else {
        bar.style.width = '100%';
      }
    }
    if (slides.length > 1) {
      timerRef.current = setTimeout(() => showSlideAt(activeIdx + 1), sec * 1000);
    }
  };
  return showSlideAt;
}

export function createMapPromoScene(): KioskSceneModule {
  let lastRightSig = '';
  const slideTimer: { current: ReturnType<typeof setTimeout> | null } = { current: null };

  const stopTimer = () => {
    if (slideTimer.current !== null) {
      clearTimeout(slideTimer.current);
      slideTimer.current = null;
    }
  };

  return {
    type: 'map_promo',

    render(state: KioskRenderState) {
      const rootEl = document.getElementById('tvRoot');
      const logoEl = document.getElementById('tvLogo') as HTMLImageElement | null;
      const brandEl = document.getElementById('tvBrand');
      const titleEl = document.getElementById('tvTitle');
      const zonesEl = document.getElementById('tvZones');
      const mapEl = document.getElementById('tvMap');
      const legendEl = document.getElementById('tvLegend');
      const clockEl = document.getElementById('tvClock');
      const updatedEl = document.getElementById('tvUpdated');
      const rightEl = document.getElementById('tvRight');
      const bannersEl = document.getElementById('tvBanners');
      const qrRowEl = document.getElementById('tvQrRow');

      const site = state.siteCfg.site ?? {};
      if (logoEl && site.logo) logoEl.src = site.logo;
      if (brandEl) brandEl.textContent = site.name || 'VADE';
      if (titleEl) titleEl.textContent = state.i18n.ui('availability.tv.title');
      if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);

      if (legendEl) {
        legendEl.innerHTML = [
          { cls: 'free', label: state.i18n.ui('availability.state.free') },
          { cls: 'busy', label: state.i18n.ui('availability.state.busy') },
          { cls: 'maint', label: state.i18n.ui('availability.state.maintenance') },
          { cls: 'off', label: state.i18n.ui('availability.state.offline') },
        ]
          .map(
            (item) =>
              `<span class="tv-key tv-key--${item.cls}"><i aria-hidden="true"></i><span>${esc(item.label)}</span></span>`,
          )
          .join('');
      }

      if (zonesEl) {
        const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
        const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
        zonesEl.innerHTML = groups
          .map((g) => {
            const countText = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `—/${esc(g.total)}`;
            const availCls = hasPcs && g.free > 0 ? ' is-avail' : '';
            return `<span class="tv-zpill${g.stream ? ' tv-zpill--stream' : ''}${availCls}"><b>${esc(g.label)}:</b> <span>${countText}</span></span>`;
          })
          .join('');
      }

      if (mapEl) {
        const byNum = state.status ? state.mapRenderer.indexPcs(state.status.pcs) : new Map();
        mapEl.innerHTML = state.mapRenderer.renderSvg(byNum, {
          interactive: false,
          svgClass: 'tv-map__svg',
          labels: state.mapLabels,
        });
      }

      if (updatedEl) {
        const updatedDate = state.status ? parseUpdatedDate(state.status.updated) : null;
        updatedEl.textContent = updatedDate
          ? state.i18n.ui('availability.updated', { time: state.i18n.formatClubTime(updatedDate) })
          : state.i18n.ui('availability.tv.loading');
      }

      if (!rootEl || !rightEl || !bannersEl || !qrRowEl) return;

      const slides = filterActiveSlides(state.cfg.slides, state.kioskCfg);
      const cardsWithQr: Array<{ card: TvQrCardPayload; qrSrc: string }> = [];
      for (const c of Array.isArray(state.cfg.qrCards) ? state.cfg.qrCards : []) {
        if (!c || c.enabled === false) continue;
        const scope = c.scope || 'both';
        if (state.kioskCfg.mode === 'lan' ? scope === 'public' : scope === 'lan' || isWifiQrText(c.qrText)) continue;
        const qrSrc = resolveQrSrc(c, state.kioskCfg, state.qrApi);
        if (!qrSrc) continue;
        cardsWithQr.push({ card: c, qrSrc });
        if (cardsWithQr.length >= 4) break;
      }

      const refSig = (v: unknown): string => {
        const s = typeof v === 'string' ? v : '';
        return s.length <= 48 ? s : `${s.length}:${s.slice(0, 24)}:${s.slice(-16)}`;
      };
      const cardsSig = cardsWithQr
        .map(
          ({ card: c }) =>
            `${c.id}:${c.enabled}:${c.scope || 'both'}:${c.label}:${c.sublabel}:${c.qrSource}:${c.qrText}:${c.bgType}:${c.bgColor}:${c.accentColor || ''}:${refSig(c.qrImageDataUrl)}:${refSig(c.bgImageDataUrl)}`,
        )
        .join('|');
      const sig = `${state.scene.id}:${state.cfg.lang}:${state.cfg.defaultSlideDurationSec}:${slideSignature(slides, cardsSig)}`;
      if (sig === lastRightSig) return;
      lastRightSig = sig;
      stopTimer();

      if (!slides.length && !cardsWithQr.length) {
        rightEl.hidden = true;
        rootEl.classList.add('tv--map-only');
        bannersEl.innerHTML = '';
        qrRowEl.innerHTML = '';
        return;
      }

      rootEl.classList.remove('tv--map-only');
      rightEl.hidden = false;

      if (slides.length) {
        const slidesHtml = slides
          .map((s, i) => {
            const imgSrc = safeImgSrc(s.imageDataUrl, state.kioskCfg);
            const isVideoSlide = /\.(?:mp4|webm)$/i.test(imgSrc);
            const withText = s.mode === 'with_text' && (s.title || s.subtitle);
            return `
              <div class="tv-slide${i === 0 ? ' is-active' : ''}">
                ${
                  isVideoSlide
                    ? `<video class="tv-slide__img" src="${esc(imgSrc)}" autoplay loop muted playsinline></video>`
                    : `<img class="tv-slide__img" src="${esc(imgSrc)}" alt="${esc(s.title || 'VADE')}">`
                }
                ${
                  withText
                    ? `<div class="tv-slide__scrim">
                        ${s.title ? `<h2 class="tv-slide__title">${esc(s.title)}</h2>` : ''}
                        ${s.subtitle ? `<p class="tv-slide__sub">${esc(s.subtitle)}</p>` : ''}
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
        bannersEl.innerHTML = `${slidesHtml}${dotsHtml}<div class="tv-slide__bar-track"><div class="tv-slide__bar"></div></div>`;
        const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
        const showSlide = createCarouselController(() => document.getElementById('tvBanners'), slides, defaultSec, slideTimer);
        showSlide(0);
      } else {
        bannersEl.innerHTML = `
          <div class="tv-promo-fallback">
            <img src="${esc(site.logo || 'assets/logo.svg')}" alt="">
            <div class="tv-promo-fallback__name">${esc(site.name || 'VADE')}</div>
            <div class="tv-promo-fallback__tag">${esc(state.i18n.t(site.tagline))}</div>
          </div>`;
      }

      if (cardsWithQr.length) {
        qrRowEl.hidden = false;
        qrRowEl.style.setProperty('--qr-cols', String(cardsWithQr.length));
        const cardMeta = cardsWithQr.map(({ card, qrSrc }) => {
          const bgImg = card.bgType === 'image' ? safeCardBgSrc(card.bgImageDataUrl) : '';
          const rawBg = String(card.bgColor || '').trim();
          const bgColor = HEX_COLOR_RE.test(rawBg) ? rawBg : '#161b26';
          const rawAccent = String(card.accentColor || '').trim();
          const accentColor = HEX_COLOR_RE.test(rawAccent) ? rawAccent : bgColor;
          return { card, qrSrc, bgImg, bgColor, accentColor };
        });
        qrRowEl.innerHTML = cardMeta
          .map(
            ({ card, qrSrc, bgImg }) => `
              <div class="tv-qr-card${bgImg ? ' tv-qr-card--has-bg' : ''}">
                <div class="tv-qr-card__box">
                  ${qrSrc ? `<img src="${esc(qrSrc)}" alt="${esc(card.label || 'QR')}">` : ''}
                </div>
                <div class="tv-qr-card__text">
                  <div class="tv-qr-card__label">${esc(card.label || '')}</div>
                  ${card.sublabel ? `<div class="tv-qr-card__sub">${esc(card.sublabel)}</div>` : ''}
                </div>
              </div>`,
          )
          .join('');
        qrRowEl.querySelectorAll('.tv-qr-card').forEach((node, idx) => {
          const meta = cardMeta[idx];
          const el = node as HTMLElement;
          if (!meta) return;
          el.style.setProperty('--tv-accent', meta.accentColor);
          el.style.backgroundColor = meta.bgColor;
          if (meta.accentColor !== '#161b26') el.style.borderColor = meta.accentColor;
          if (meta.bgImg) el.style.backgroundImage = `url("${meta.bgImg}")`;
        });
      } else {
        qrRowEl.hidden = true;
        qrRowEl.innerHTML = '';
      }
    },

    destroy() {
      stopTimer();
      lastRightSig = '';
    },
  };
}
