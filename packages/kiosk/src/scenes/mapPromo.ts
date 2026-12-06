import type { TvQrCardPayload } from '../config';
import { esc } from '../i18n';
import { applySlideCrop, buildSlidesHtml, createSlideCarousel } from './carousel';
import {
  computeZoneGroups,
  filterActiveSlides,
  HEX_COLOR_RE,
  isCardForScreen,
  parseUpdatedDate,
  resolveQrSrc,
  safeCardBgSrc,
  slideSignature,
  summarizeReservedPcs,
} from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createMapPromoScene(): KioskSceneModule {
  let lastRightSig = '';
  let lastLegendHtml = '';
  let lastZonesHtml = '';
  let lastMapSvgHtml = '';
  const carousel = createSlideCarousel(() => document.getElementById('tvBanners'));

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

      const reservedSummary = summarizeReservedPcs(state.status, state.mapRenderer, state.i18n);

      if (legendEl) {
        const legendItems = [
          { cls: 'free', label: state.i18n.ui('availability.state.free') },
          { cls: 'busy', label: state.i18n.ui('availability.state.busy') },
          ...(reservedSummary.count > 0
            ? [{ cls: 'reserved', label: state.i18n.ui('availability.state.reserved') }]
            : []),
          { cls: 'maint', label: state.i18n.ui('availability.state.maintenance') },
          { cls: 'off', label: state.i18n.ui('availability.state.offline') },
        ];
        const keysHtml = legendItems
          .map(
            (item) =>
              `<span class="tv-key tv-key--${item.cls}"><i aria-hidden="true"></i><span>${esc(item.label)}</span></span>`,
          )
          .join('');
        const resNoteHtml = reservedSummary.labelText
          ? `<span class="tv-reserved-note">${esc(reservedSummary.labelText)}</span>`
          : '';
        const nextLegendHtml = `${keysHtml}${resNoteHtml}`;
        if (nextLegendHtml !== lastLegendHtml) {
          lastLegendHtml = nextLegendHtml;
          legendEl.innerHTML = nextLegendHtml;
        }
      }

      if (zonesEl) {
        const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
        const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
        const zonePillsHtml = groups
          .map((g) => {
            const countText = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `—/${esc(g.total)}`;
            const availCls = hasPcs && g.free > 0 ? ' is-avail' : '';
            return `<span class="tv-zpill${g.stream ? ' tv-zpill--stream' : ''}${availCls}"><b>${esc(g.label)}:</b> <span>${countText}</span></span>`;
          })
          .join('');

        let nextZonesHtml = zonePillsHtml;
        if (state.scene.options?.largeCounters) {
          let freeCount = 0;
          let busyCount = 0;
          if (hasPcs && state.status) {
            for (const pc of state.status.pcs) {
              const st = state.mapRenderer.normState(pc.state);
              if (st === 'free') freeCount++;
              else if (st === 'busy') busyCount++;
            }
          }
          const kpiHtml = `
            <div class="tv-kpi-row">
              <span class="tv-kpi tv-kpi--free"><b>${hasPcs ? esc(freeCount) : '—'}</b><small>${esc(state.i18n.ui('availability.state.free'))}</small></span>
              <span class="tv-kpi tv-kpi--busy"><b>${hasPcs ? esc(busyCount) : '—'}</b><small>${esc(state.i18n.ui('availability.state.busy'))}</small></span>
            </div>`;
          nextZonesHtml = `${kpiHtml}${zonePillsHtml}`;
        }
        if (nextZonesHtml !== lastZonesHtml) {
          lastZonesHtml = nextZonesHtml;
          zonesEl.innerHTML = nextZonesHtml;
        }
      }

      if (mapEl && state.mapReady) {
        const byNum = state.status ? state.mapRenderer.indexPcs(state.status.pcs) : new Map();
        const nextMapSvg = state.mapRenderer.renderSvg(byNum, {
          interactive: false,
          svgClass: 'tv-map__svg',
          labels: state.mapLabels,
        });
        if (nextMapSvg !== lastMapSvgHtml) {
          lastMapSvgHtml = nextMapSvg;
          mapEl.innerHTML = nextMapSvg;
        }
      }

      if (updatedEl) {
        const updatedDate = state.status ? parseUpdatedDate(state.status.updated) : null;
        updatedEl.textContent = updatedDate
          ? state.i18n.ui('availability.updated', { time: state.i18n.formatClubTime(updatedDate) })
          : state.i18n.ui('availability.tv.loading');
      }

      if (!rootEl || !rightEl || !bannersEl || !qrRowEl) return;

      const slides = filterActiveSlides(state.activeSlides, state.kioskCfg, undefined, state.now.getTime(), state.timeZone);
      const cardsWithQr: Array<{ card: TvQrCardPayload; qrSrc: string }> = [];
      for (const c of Array.isArray(state.cfg.qrCards) ? state.cfg.qrCards : []) {
        if (!isCardForScreen(c, state.kioskCfg.mode)) continue;
        const qrSrc = resolveQrSrc(c, state.kioskCfg, state.screenId, state.qrApi);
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
      const sig = `${state.scene.id}:${state.screenId}:${state.kioskCfg.siteUrl}:${state.cfg.lang}:${state.cfg.defaultSlideDurationSec}:${Boolean(state.scene.options?.largeCounters)}:${slideSignature(slides, cardsSig)}`;
      if (sig === lastRightSig) return;
      lastRightSig = sig;
      carousel.stop();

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
        const slidesHtml = buildSlidesHtml(slides, state.kioskCfg);
        const dotsHtml =
          slides.length > 1
            ? `<div class="tv-slide__dots">${slides.map((_, i) => `<span class="tv-slide__dot${i === 0 ? ' is-active' : ''}"></span>`).join('')}</div>`
            : '';
        bannersEl.innerHTML = `${slidesHtml}${dotsHtml}<div class="tv-slide__bar-track"><div class="tv-slide__bar"></div></div>`;
        applySlideCrop(bannersEl, slides);
        const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
        carousel.start(slides, defaultSec);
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
      carousel.stop();
      lastRightSig = '';
      lastLegendHtml = '';
      lastZonesHtml = '';
      lastMapSvgHtml = '';
    },
  };
}
