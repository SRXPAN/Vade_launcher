import { esc } from '../i18n';
import { isWeekendTariffNow, resolveActiveTariffLabel } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';
import type { SiteContentPackagePayload, SiteContentZonePayload, SiteContentZoneRatePayload } from '../config';

function isObj<T>(v: unknown): v is T {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** A price as shown: a finite number, or a short plain string (site content is untrusted input). */
function priceText(v: unknown): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '';
  if (typeof v === 'string') return v.trim().slice(0, 16);
  return '';
}

/** Localized text clipped to `max` characters (escaped later by esc()). */
function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function createPricesScene(): KioskSceneModule {
  let lastSig = '';

  return {
    type: 'prices',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const site = state.siteCfg.site ?? {};
      const content = state.siteContent;
      const zones = (Array.isArray(content?.zones) ? content.zones : []).filter(isObj<SiteContentZonePayload>);
      const packages =
        state.scene.options?.showPackages === false
          ? []
          : (Array.isArray(content?.packages) ? content.packages : []).filter(isObj<SiteContentPackagePayload>);
      const tx = (v: unknown, max = 80) => clip(state.i18n.t(v), max);
      const weekendNow = isWeekendTariffNow(state.i18n);
      const activeTariffLabel = clip(resolveActiveTariffLabel(content, state.i18n), 40);
      const activeBadgeText = state.i18n.ui('availability.scenes.activeNow', { tariff: activeTariffLabel });
      const perHourLabel = state.i18n.ui('availability.scenes.perHour');

      const zonesHtml = zones
        .slice(0, 6)
        .map((z) => {
          const zName = tx(z.name, 40);
          const badge = z.badge ? tx(z.badge, 24) : '';
          const unit = z.unit ? tx(z.unit, 16) : perHourLabel;
          const rates = (Array.isArray(z.rates) ? z.rates : []).filter(isObj<SiteContentZoneRatePayload>).slice(0, 4);
          let ratesHtml = '';
          if (rates.length) {
            ratesHtml = rates
              .map((r, idx) => {
                const isActive = rates.length >= 2 ? (weekendNow ? idx === 1 : idx === 0) : true;
                return `
                  <div class="tv-price-rate${isActive ? ' is-active-rate' : ''}">
                    <div class="tv-price-rate__days">
                      <strong>${esc(tx(r.days, 40))}</strong>
                      ${r.hours ? `<span>${esc(tx(r.hours, 60))}</span>` : ''}
                    </div>
                    <div class="tv-price-rate__val">${esc(priceText(r.price))} <small>${esc(unit)}</small></div>
                  </div>`;
              })
              .join('');
          } else if (priceText(z.price)) {
            ratesHtml = `
              <div class="tv-price-rate is-active-rate">
                <div class="tv-price-rate__days"><strong>${esc(zName)}</strong></div>
                <div class="tv-price-rate__val">${esc(priceText(z.price))} <small>${esc(unit)}</small></div>
              </div>`;
          }
          const specsHtml = (Array.isArray(z.specs) ? z.specs : [])
            .slice(0, 4)
            .map((sp) => `<span class="tv-price-spec">${esc(tx(sp, 40))}</span>`)
            .join('');

          return `
            <article class="tv-price-card${z.featured ? ' is-featured' : ''}">
              <div class="tv-price-card__head">
                <h2 class="tv-price-card__title">${esc(zName)}</h2>
                ${badge ? `<span class="tv-price-badge">${esc(badge)}</span>` : ''}
              </div>
              <div class="tv-price-card__rates">${ratesHtml}</div>
              ${specsHtml ? `<div class="tv-price-card__specs">${specsHtml}</div>` : ''}
            </article>`;
        })
        .join('');

      const packagesHtml = packages.length
        ? `
          <section class="tv-packages-section">
            <h3 class="tv-packages-title">${esc(state.i18n.ui('availability.scenes.packagesTitle'))}</h3>
            <div class="tv-packages-grid">
              ${packages
                .slice(0, 4)
                .map((p) => {
                  const unit = p.unit ? tx(p.unit, 16) : 'zł';
                  const details = [tx(p.details), tx(p.hours), tx(p.bonus)]
                    .filter(Boolean)
                    .join(' · ');
                  return `
                    <div class="tv-package-card">
                      <div class="tv-package-card__top">
                        <strong>${esc(tx(p.name, 40))}</strong>
                        <span class="tv-package-card__price">${esc(priceText(p.price))} ${esc(unit)}</span>
                      </div>
                      ${details ? `<div class="tv-package-card__meta">${esc(details)}</div>` : ''}
                    </div>`;
                })
                .join('')}
            </div>
          </section>`
        : '';

      const titleText = state.i18n.ui('availability.scenes.pricesTitle');
      const sig = `${state.scene.id}|${site.logo || ''}|${site.name || ''}|${titleText}|${activeBadgeText}|${zonesHtml}|${packagesHtml}`;
      if (sig === lastSig && stage.querySelector('.tv-scene--prices')) {
        const clockEl = stage.querySelector('.tv-clock');
        if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
        return;
      }
      lastSig = sig;

      stage.innerHTML = `
        <div class="tv-scene tv-scene--prices">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || 'assets/logo.svg')}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || 'VADE')}</span>
                <h1 class="tv-brand__title">${esc(titleText)}</h1>
              </div>
            </div>
            <div class="tv-active-tariff-pill">${esc(activeBadgeText)}</div>
            <div class="tv-clock" aria-live="off">${esc(state.i18n.formatClubTime(state.now))}</div>
          </header>
          <main class="tv-prices-main">
            <div class="tv-prices-grid">${zonesHtml}</div>
            ${packagesHtml}
          </main>
        </div>`;
    },

    destroy() {
      lastSig = '';
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
