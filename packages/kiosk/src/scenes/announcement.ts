import type { TvAnnouncementText } from '../../../protocol/src/types';
import { esc } from '../i18n';
import { computeZoneGroups } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

function resolveAnnouncementText(raw: TvAnnouncementText, lang: string): string {
  if (typeof raw === 'string') return raw.trim();
  if (!raw || typeof raw !== 'object') return '';
  const mappedLang = lang === 'uk' ? 'ua' : lang;
  const candidate =
    (mappedLang === 'pl' ? raw.pl : mappedLang === 'ua' ? raw.ua : mappedLang === 'en' ? raw.en : undefined) ??
    raw.pl ??
    raw.ua ??
    raw.en ??
    '';
  return String(candidate).trim();
}

export function createAnnouncementScene(): KioskSceneModule {
  return {
    type: 'announcement',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const site = state.siteCfg.site ?? {};
      const opts = state.scene.options ?? {};
      const overlay = state.announcement;
      const sevRaw = overlay?.severity ?? opts.severity;
      const sev = sevRaw === 'urgent' || sevRaw === 'warn' ? sevRaw : 'info';

      const overlayBody = overlay ? resolveAnnouncementText(overlay.text, state.i18n.getLang()) : '';
      const untilMs = overlay?.until ? Date.parse(overlay.until) : NaN;
      const untilText = Number.isFinite(untilMs)
        ? state.i18n.ui('availability.scenes.untilTime', { time: state.i18n.formatClubTime(new Date(untilMs)) })
        : '';

      const title = overlay
        ? overlayBody || state.i18n.ui('availability.scenes.announcementTitle')
        : opts.title?.trim() || state.scene.name || state.i18n.ui('availability.scenes.announcementTitle');
      const body = overlay ? untilText : opts.body?.trim() || '';
      const badgeLabel = overlay
        ? state.i18n.ui('availability.scenes.emergencyBadge')
        : sev.toUpperCase();

      const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
      const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
      const pillsHtml = groups
        .map((g) => {
          const val = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `—/${esc(g.total)}`;
          return `<span class="tv-zpill${g.stream ? ' tv-zpill--stream' : ''}${hasPcs && g.free > 0 ? ' is-avail' : ''}"><b>${esc(g.label)}:</b> <span>${val}</span></span>`;
        })
        .join('');

      stage.innerHTML = `
        <div class="tv-scene tv-scene--announcement">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || 'assets/logo.svg')}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || 'VADE')}</span>
                <h1 class="tv-brand__title">${esc(state.i18n.ui('availability.scenes.announcementTitle'))}</h1>
              </div>
            </div>
            <div class="tv-clock" aria-live="off">${esc(state.i18n.formatClubTime(state.now))}</div>
          </header>

          <main class="tv-announce-stage">
            <div class="tv-announce-card tv-announce-card--${sev}">
              <span class="tv-announce-badge tv-announce-badge--${sev}">${esc(badgeLabel)}</span>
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
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
