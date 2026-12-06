import { esc } from '../i18n';
import { computeZoneGroups } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

export function createAnnouncementScene(): KioskSceneModule {
  let lastSig = '';

  return {
    type: 'announcement',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const site = state.siteCfg.site ?? {};
      const opts = state.scene.options ?? {};
      const sev = opts.severity === 'urgent' || opts.severity === 'warn' ? opts.severity : 'info';
      const title = opts.title?.trim() || state.scene.name || state.i18n.ui('availability.scenes.announcementTitle');
      const body = opts.body?.trim() || '';

      const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
      const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
      const pillsHtml = groups
        .map((g) => {
          const val = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `—/${esc(g.total)}`;
          return `<span class="tv-zpill${g.stream ? ' tv-zpill--stream' : ''}${hasPcs && g.free > 0 ? ' is-avail' : ''}"><b>${esc(g.label)}:</b> <span>${val}</span></span>`;
        })
        .join('');

      const heading = state.i18n.ui('availability.scenes.announcementTitle');
      const sevLabel = state.i18n.ui(`availability.scenes.severity.${sev}`);
      const sig = `${state.scene.id}|${site.logo || ''}|${site.name || ''}|${heading}|${sevLabel}|${sev}|${title}|${body}|${pillsHtml}`;
      if (sig === lastSig && stage.querySelector('.tv-scene--announcement')) {
        const clockEl = stage.querySelector('.tv-clock');
        if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
        return;
      }
      lastSig = sig;

      stage.innerHTML = `
        <div class="tv-scene tv-scene--announcement">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || 'assets/logo.svg')}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || 'VADE')}</span>
                <h1 class="tv-brand__title">${esc(heading)}</h1>
              </div>
            </div>
            <div class="tv-clock" aria-live="off">${esc(state.i18n.formatClubTime(state.now))}</div>
          </header>

          <main class="tv-announce-stage">
            <div class="tv-announce-card tv-announce-card--${sev}">
              <span class="tv-announce-badge tv-announce-badge--${sev}">${esc(sevLabel)}</span>
              <h2 class="tv-announce-title">${esc(title)}</h2>
              ${body ? `<p class="tv-announce-body">${esc(body)}</p>` : ''}
            </div>
          </main>

          <footer class="tv-bottom">
            <div class="tv-zones">${pillsHtml}</div>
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
