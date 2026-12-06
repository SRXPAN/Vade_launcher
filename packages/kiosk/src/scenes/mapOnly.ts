import { esc } from '../i18n';
import { computeZoneGroups, parseUpdatedDate, summarizeReservedPcs } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createMapOnlyScene(): KioskSceneModule {
  let lastSig = '';

  return {
    type: 'map_only',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const site = state.siteCfg.site ?? {};
      const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
      const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
      const byNum = state.status ? state.mapRenderer.indexPcs(state.status.pcs) : new Map();
      const updatedDate = state.status ? parseUpdatedDate(state.status.updated) : null;
      const updatedText = updatedDate
        ? state.i18n.ui('availability.updated', { time: state.i18n.formatClubTime(updatedDate) })
        : state.i18n.ui('availability.tv.loading');

      let kpiHtml = '';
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
        kpiHtml = `
          <div class="tv-kpi-row">
            <span class="tv-kpi tv-kpi--free"><b>${hasPcs ? esc(freeCount) : '—'}</b><small>${esc(state.i18n.ui('availability.state.free'))}</small></span>
            <span class="tv-kpi tv-kpi--busy"><b>${hasPcs ? esc(busyCount) : '—'}</b><small>${esc(state.i18n.ui('availability.state.busy'))}</small></span>
          </div>`;
      }

      const zoneCardsHtml = groups
        .map((g) => {
          const val = hasPcs ? `${esc(g.free)}` : '—';
          const tot = `/ ${esc(g.total)}`;
          const cls = `tv-maponly-card${g.stream ? ' tv-maponly-card--stream' : ''}${hasPcs && g.free > 0 ? ' is-avail' : ''}`;
          return `
            <div class="${cls}">
              <div class="tv-maponly-card__name">${esc(g.label)}</div>
              <div class="tv-maponly-card__nums"><strong>${val}</strong><span>${tot}</span></div>
            </div>`;
        })
        .join('');

      // No map until the remote layout is known (at most 1.5 s): no jump from the placeholder.
      const svgHtml = state.mapReady
        ? state.mapRenderer.renderSvg(byNum, {
            interactive: false,
            svgClass: 'tv-map__svg',
            labels: state.mapLabels,
          })
        : '';

      const reservedSummary = summarizeReservedPcs(state.status, state.mapRenderer, state.i18n);
      const legendItems = [
        { cls: 'free', label: state.i18n.ui('availability.state.free') },
        { cls: 'busy', label: state.i18n.ui('availability.state.busy') },
        ...(reservedSummary.count > 0
          ? [{ cls: 'reserved', label: state.i18n.ui('availability.state.reserved') }]
          : []),
        { cls: 'maint', label: state.i18n.ui('availability.state.maintenance') },
        { cls: 'off', label: state.i18n.ui('availability.state.offline') },
      ];
      const legendHtml = `${legendItems
        .map(
          (item) =>
            `<span class="tv-key tv-key--${item.cls}"><i aria-hidden="true"></i><span>${esc(item.label)}</span></span>`,
        )
        .join('')}${reservedSummary.labelText ? `<span class="tv-reserved-note">${esc(reservedSummary.labelText)}</span>` : ''}`;

      const titleText = state.i18n.ui('availability.tv.title');
      const sig = `${state.scene.id}|${site.logo || ''}|${site.name || ''}|${titleText}|${kpiHtml}|${zoneCardsHtml}|${svgHtml}|${legendHtml}`;
      if (sig === lastSig && stage.querySelector('.tv-scene--map-only')) {
        const clockEl = stage.querySelector('.tv-clock');
        if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
        const updEl = stage.querySelector('.tv-updated');
        if (updEl) updEl.textContent = updatedText;
        return;
      }
      lastSig = sig;

      stage.innerHTML = `
        <div class="tv-scene tv-scene--map-only">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || 'assets/logo.svg')}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || 'VADE')}</span>
                <h1 class="tv-brand__title">${esc(titleText)}</h1>
              </div>
            </div>
            <div class="tv-maponly-cards">${kpiHtml}${zoneCardsHtml}</div>
            <div class="tv-clock" aria-live="off">${esc(state.i18n.formatClubTime(state.now))}</div>
          </header>
          <main class="tv-stage tv-stage--full" aria-live="polite">${svgHtml}</main>
          <footer class="tv-bottom">
            <div class="tv-legend">${legendHtml}</div>
            <div class="tv-meta"><span class="tv-updated">${esc(updatedText)}</span></div>
          </footer>
        </div>`;
    },

    destroy() {
      lastSig = '';
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
