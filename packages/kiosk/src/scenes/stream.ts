import { esc } from '../i18n';
import { clockHtml, countersHtml } from './hud';
import { computeZoneGroups, resolveClubStreamEmbedUrl } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

/** The player URL of a stream scene on this TV, or '' when there is nothing it can play. */
export function playableStreamUrl(
  state: Pick<KioskRenderState, 'siteContent' | 'now' | 'kioskCfg' | 'scene'>,
): { embedUrl: string; twitchBlockedInLan: boolean } {
  // Own scene URL first; otherwise the club stream from SiteContent, only while it is switched on.
  const rawUrl = (state.scene.options?.streamUrl || activeSiteStreamUrl(state) || '').trim();
  const parentHost = (typeof location !== 'undefined' && location.hostname) ? location.hostname : 'localhost';
  const embed = resolveClubStreamEmbedUrl(rawUrl, parentHost, state.scene.options?.muted !== false);
  // Twitch embed requires an https:// domain parent (fails in LAN http://<IP>:7425).
  const twitchBlockedInLan = Boolean(embed && embed.provider === 'twitch' && state.kioskCfg.mode === 'lan');
  return { embedUrl: embed && !twitchBlockedInLan ? embed.embedUrl : '', twitchBlockedInLan };
}

/** SiteContent.liveStream.url while the stream is on (`active` and `autoOffAt` not passed), else ''. */
export function activeSiteStreamUrl(state: Pick<KioskRenderState, 'siteContent' | 'now'>): string {
  const live = state.siteContent?.liveStream;
  if (!live || typeof live !== 'object' || live.active !== true || typeof live.url !== 'string') return '';
  if (live.autoOffAt != null && live.autoOffAt !== '') {
    const off = typeof live.autoOffAt === 'number' ? live.autoOffAt : Date.parse(String(live.autoOffAt));
    if (Number.isFinite(off) && off <= state.now.getTime()) return '';
  }
  return live.url;
}

export function createStreamScene(): KioskSceneModule {
  let renderedEmbedUrl = '';
  let renderedEmptyMsg = '';

  const buildHudHtml = (state: KioskRenderState) => {
    const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
    const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
    const pills = groups
      .map((g) => {
        const val = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `—/${esc(g.total)}`;
        return `<span class="tv-zpill${g.stream ? ' tv-zpill--stream' : ''}${hasPcs && g.free > 0 ? ' is-avail' : ''}"><b>${esc(g.label)}:</b> <span>${val}</span></span>`;
      })
      .join('');
    return `
      <div class="tv-stream__hud-left">
        <span class="tv-stream__live-badge">${esc(state.i18n.ui('availability.scenes.live'))}</span>
        <span class="tv-stream__hud-title">${esc(state.scene.name || state.i18n.ui('availability.scenes.liveStreamTitle'))}</span>
      </div>
      <div class="tv-stream__hud-zones">${countersHtml(state, 'tv-kpi-row tv-kpi-row--sm')}${pills}</div>
      ${clockHtml(state, 'tv-clock tv-clock--sm')}`;
  };

  return {
    type: 'stream',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const { embedUrl: nextUrl, twitchBlockedInLan } = playableStreamUrl(state);
      const emptyMsg = nextUrl
        ? ''
        : twitchBlockedInLan
          ? state.i18n.ui('availability.scenes.twitchSiteOnly')
          : state.i18n.ui('availability.scenes.noActiveStream');

      // Avoid tearing down a live stream iframe (or the notice) when only status/clock updates
      const shown = nextUrl ? stage.querySelector('iframe.tv-stream__frame') : stage.querySelector('.tv-stream__empty');
      if (shown && nextUrl === renderedEmbedUrl && emptyMsg === renderedEmptyMsg) {
        const hudEl = stage.querySelector('#tvStreamHud');
        if (hudEl) hudEl.innerHTML = buildHudHtml(state);
        return;
      }

      renderedEmbedUrl = nextUrl;
      renderedEmptyMsg = emptyMsg;
      const site = state.siteCfg.site ?? {};

      if (nextUrl) {
        stage.innerHTML = `
          <div class="tv-scene tv-scene--stream">
            <div class="tv-stream__viewport">
              <iframe
                class="tv-stream__frame"
                src="${esc(nextUrl)}"
                title="${esc(state.scene.name || state.i18n.ui('availability.scenes.liveStreamTitle'))}"
                allow="autoplay; fullscreen; picture-in-picture"
                sandbox="allow-scripts allow-same-origin allow-presentation"
                allowfullscreen
                referrerpolicy="strict-origin-when-cross-origin"
              ></iframe>
              <div class="tv-stream__hud" id="tvStreamHud">${buildHudHtml(state)}</div>
            </div>
          </div>`;
      } else {
        stage.innerHTML = `
          <div class="tv-scene tv-scene--stream">
            <div class="tv-stream__empty">
              <img class="tv-brand__logo" src="${esc(site.logo || 'assets/logo.svg')}" alt="" width="72" height="72">
              <h2 class="tv-stream__empty-title">${esc(state.i18n.ui('availability.scenes.liveStreamTitle'))}</h2>
              <p class="tv-stream__empty-desc">${esc(emptyMsg)}</p>
            </div>
            <div class="tv-stream__hud" id="tvStreamHud">${buildHudHtml(state)}</div>
          </div>`;
      }
    },

    destroy() {
      renderedEmbedUrl = '';
      renderedEmptyMsg = '';
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
