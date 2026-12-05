import { esc } from '../i18n';
import { isWeekendTariffNow, resolveActiveTariffLabel } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createPricesScene(): KioskSceneModule {
  return {
    type: 'prices',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const site = state.siteCfg.site ?? {};
      const content = state.siteContent;
      const zones = Array.isArray(content?.zones) ? content.zones : [];
      const packages = state.scene.options?.showPackages === false ? [] : (Array.isArray(content?.packages) ? content.packages : []);
      const weekendNow = isWeekendTariffNow(state.i18n);
      const activeTariffLabel = resolveActiveTariffLabel(content, state.i18n);
      const activeBadgeText = state.i18n.ui('availability.scenes.activeNow', { tariff: activeTariffLabel });
      const perHourLabel = state.i18n.ui('availability.scenes.perHour');

      const zonesHtml = zones
        .slice(0, 6)
        .map((z) => {
          const zName = state.i18n.t(z.name);
          const badge = z.badge ? state.i18n.t(z.badge) : '';
          const unit = z.unit ? state.i18n.t(z.unit) : perHourLabel;
          const rates = Array.isArray(z.rates) ? z.rates : [];
          let ratesHtml = '';
          if (rates.length) {
            ratesHtml = rates
              .map((r, idx) => {
                const isActive = rates.length >= 2 ? (weekendNow ? idx === 1 : idx === 0) : true;
                return `
                  <div class="tv-price-rate${isActive ? ' is-active-rate' : ''}">
                    <div class="tv-price-rate__days">
                      <strong>${esc(state.i18n.t(r.days))}</strong>
                      ${r.hours ? `<span>${esc(state.i18n.t(r.hours))}</span>` : ''}
                    </div>
                    <div class="tv-price-rate__val">${esc(r.price)} <small>${esc(unit)}</small></div>
                  </div>`;
              })
              .join('');
          } else if (typeof z.price === 'number') {
            ratesHtml = `
              <div class="tv-price-rate is-active-rate">
                <div class="tv-price-rate__days"><strong>${esc(zName)}</strong></div>
                <div class="tv-price-rate__val">${esc(z.price)} <small>${esc(unit)}</small></div>
              </div>`;
          }
          const specsHtml = (Array.isArray(z.specs) ? z.specs : [])
            .slice(0, 4)
            .map((sp) => `<span class="tv-price-spec">${esc(state.i18n.t(sp))}</span>`)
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
                  const unit = p.unit ? state.i18n.t(p.unit) : 'zł';
                  const details = [state.i18n.t(p.details), state.i18n.t(p.hours), state.i18n.t(p.bonus)]
                    .filter(Boolean)
                    .join(' · ');
                  return `
                    <div class="tv-package-card">
                      <div class="tv-package-card__top">
                        <strong>${esc(state.i18n.t(p.name))}</strong>
                        <span class="tv-package-card__price">${esc(p.price)} ${esc(unit)}</span>
                      </div>
                      ${details ? `<div class="tv-package-card__meta">${esc(details)}</div>` : ''}
                    </div>`;
                })
                .join('')}
            </div>
          </section>`
        : '';

      stage.innerHTML = `
        <div class="tv-scene tv-scene--prices">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || 'assets/logo.svg')}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || 'VADE')}</span>
                <h1 class="tv-brand__title">${esc(state.i18n.ui('availability.scenes.pricesTitle'))}</h1>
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
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
