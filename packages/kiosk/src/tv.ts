import {
  explicitScreenId,
  KIOSK_VERSION,
  resolveKioskConfig,
  resolveScreenId,
  type KioskWindow,
  type StatusPayload,
  type TvConfigPayload,
  type TvQrCardPayload,
  type TvSlidePayload,
} from './config';
import { createI18n, esc } from './i18n';
import { createMapRenderer, type MapLabels } from './mapRenderer';
import { isSlideInWindow } from './slideWindow';

(() => {
  'use strict';

  const win = window as KioskWindow;
  const kioskCfg = resolveKioskConfig(win);
  const siteCfg = win.VADE_CONFIG ?? {};
  const QR = win.VADE_QR;

  const site = siteCfg.site ?? {};
  const screenId = resolveScreenId(location.search);
  const heartbeatScreenId = explicitScreenId(location.search);
  const i18n = createI18n(siteCfg, location.search);
  const mapRenderer = createMapRenderer(kioskCfg.layoutUrl, win.VADE_CLUB_MAP);

  const SAFE_RASTER_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
  const SAFE_LAN_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
  const SAFE_RASTER_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
  const SAFE_LAN_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg)$/i;
  const SAFE_MEDIA_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm)$/i;
  const SAFE_MEDIA_IMG_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png)$/i;
  const SAFE_BG_LOCAL_ASSET_RE =
    /^(?:\/tv-assets\/[a-f0-9]{16}|\/media\/[a-f0-9]{16,64}|(?:\.?\/)?assets\/[a-zA-Z0-9._/-]+)\.(?:webp|jpg|jpeg|png)$/i;
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
  const WIFI_LABEL_RE = /wi-?fi|wlan|has[lł]o|пароль|password/i;
  const INVISIBLE_OR_SPACE_RE =
    /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

  const theme = siteCfg.theme ?? {};
  const rootStyle = document.documentElement.style;
  if (theme.accent) rootStyle.setProperty('--accent', theme.accent);
  if (theme.accentDeep) rootStyle.setProperty('--accent-deep', theme.accentDeep);
  if (theme.accent2) rootStyle.setProperty('--accent-2', theme.accent2);

  const rootEl = document.getElementById('tvRoot');
  const logoEl = document.getElementById('tvLogo') as HTMLImageElement | null;
  const brandEl = document.getElementById('tvBrand');
  const titleEl = document.getElementById('tvTitle');
  const zonesEl = document.getElementById('tvZones');
  const mapEl = document.getElementById('tvMap');
  const legendEl = document.getElementById('tvLegend');
  const clockEl = document.getElementById('tvClock');
  const reconnectEl = document.getElementById('tvReconnect');
  const reconnectTextEl = document.getElementById('tvReconnectText');
  const updatedEl = document.getElementById('tvUpdated');
  const rightEl = document.getElementById('tvRight');
  const bannersEl = document.getElementById('tvBanners');
  const qrRowEl = document.getElementById('tvQrRow');
  const identifyEl = document.getElementById('tvIdentify');
  const identifyIdEl = document.getElementById('tvIdentifyId');
  const identifyMetaEl = document.getElementById('tvIdentifyMeta');

  let mapLabels: MapLabels = {};
  let lastData: StatusPayload | null = null;
  let lastTvConfig: TvConfigPayload | null = null;
  let identifyTimer: ReturnType<typeof setTimeout> | null = null;

  function getScreenDimensions(): { width: number; height: number } {
    const scr = (win as unknown as { screen?: { width?: number; height?: number } }).screen;
    const rawW = Number((win as unknown as { innerWidth?: number }).innerWidth || scr?.width || 0);
    const rawH = Number((win as unknown as { innerHeight?: number }).innerHeight || scr?.height || 0);
    const clampDim = (n: number) => (Number.isFinite(n) && n > 0 ? Math.min(16_384, Math.round(n)) : 0);
    return { width: clampDim(rawW), height: clampDim(rawH) };
  }

  function showIdentifyOverlay(durationMs = 10_000, explicitName = ''): void {
    if (!identifyEl || !identifyIdEl) return;
    if (identifyTimer !== null) {
      clearTimeout(identifyTimer);
      identifyTimer = null;
    }
    identifyIdEl.textContent = screenId;
    if (identifyMetaEl) {
      const configuredName =
        explicitName.trim() ||
        (Array.isArray(lastTvConfig?.screens)
          ? lastTvConfig.screens.find((s) => s && s.id === screenId)?.name || ''
          : '');
      const { width, height } = getScreenDimensions();
      const resLabel = width > 0 && height > 0 ? `${width}×${height}` : '';
      identifyMetaEl.textContent = [configuredName, resLabel].filter(Boolean).join(' · ');
    }
    identifyEl.hidden = false;
    const ms = Math.min(30_000, Math.max(1_000, Number(durationMs) || 10_000));
    identifyTimer = setTimeout(() => {
      identifyTimer = null;
      if (identifyEl) identifyEl.hidden = true;
    }, ms);
  }

  function applyStaticLocaleTexts(): void {
    document.documentElement.lang = i18n.getLang();
    if (logoEl && site.logo) logoEl.src = site.logo;
    if (brandEl) brandEl.textContent = site.name || 'VADE';
    if (titleEl) titleEl.textContent = i18n.ui('availability.tv.title');
    if (reconnectTextEl) reconnectTextEl.textContent = i18n.ui('availability.tv.reconnecting');
    document.title = `${site.fullName || site.name || 'VADE'} — ${i18n.ui('availability.tv.title')}`;

    if (legendEl) {
      legendEl.innerHTML = [
        { cls: 'free', label: i18n.ui('availability.state.free') },
        { cls: 'busy', label: i18n.ui('availability.state.busy') },
        { cls: 'maint', label: i18n.ui('availability.state.maintenance') },
        { cls: 'off', label: i18n.ui('availability.state.offline') },
      ]
        .map(
          (item) =>
            `<span class="tv-key tv-key--${item.cls}"><i aria-hidden="true"></i><span>${esc(item.label)}</span></span>`,
        )
        .join('');
    }

    mapLabels = {
      entrance: i18n.ui('availability.map.entrance'),
      admin: i18n.ui('availability.map.admin'),
      wc: i18n.ui('availability.map.wc'),
      exit: i18n.ui('availability.map.exit'),
      bar: i18n.ui('availability.map.bar'),
      lounge: i18n.ui('availability.map.lounge'),
      console: i18n.ui('availability.map.console'),
      regular: i18n.ui('availability.map.regular'),
      stream: i18n.ui('availability.map.stream'),
      mapAria: i18n.ui('availability.map.label'),
    };
  }

  function updateClock(): void {
    if (clockEl) clockEl.textContent = i18n.formatClubTime(new Date());
  }

  function parseUpdatedDate(updated: unknown): Date | null {
    if (typeof updated === 'number' && Number.isFinite(updated) && updated > 0) {
      return new Date(updated > 1e11 ? updated : updated * 1000);
    }
    if (typeof updated === 'string' && updated.trim()) {
      const ms = Date.parse(updated);
      if (!Number.isNaN(ms)) return new Date(ms);
    }
    return null;
  }

  function renderZones(data: StatusPayload | null): void {
    if (!zonesEl) return;
    if (!data || !Array.isArray(data.pcs) || !data.pcs.length) {
      zonesEl.innerHTML = [
        { key: 'Standard', total: 20, stream: false },
        { key: 'Streamer', total: 2, stream: true },
      ]
        .map(
          (z) =>
            `<span class="tv-zpill${z.stream ? ' tv-zpill--stream' : ''}"><b>${esc(i18n.zoneTitle(z.key))}:</b> <span>—/${z.total}</span></span>`,
        )
        .join('');
      return;
    }

    const groups: Array<{ key: string; free: number; total: number }> = [];
    for (const raw of data.pcs) {
      const state = mapRenderer.normState(raw.state);
      const key = raw.zone || '';
      let group = groups.find((g) => g.key === key);
      if (!group) {
        group = { key, free: 0, total: 0 };
        groups.push(group);
      }
      group.total += 1;
      if (state === 'free') group.free += 1;
    }

    zonesEl.innerHTML = groups
      .map((g) => {
        const isStream = /stream/i.test(g.key);
        const label = i18n.zoneTitle(g.key) || i18n.ui('availability.otherZone');
        return `<span class="tv-zpill${isStream ? ' tv-zpill--stream' : ''}${g.free > 0 ? ' is-avail' : ''}"><b>${esc(label)}:</b> <span>${esc(g.free)}/${esc(g.total)}</span></span>`;
      })
      .join('');
  }

  // The map is not drawn until the /api/map-layout layout is known (at most 1.5 s): no jump from the placeholder.
  let mapLayoutSettled = false;
  function renderMap(data: StatusPayload | null): void {
    if (!mapEl || !mapLayoutSettled) return;
    const byNum = data ? mapRenderer.indexPcs(data.pcs) : new Map();
    mapEl.innerHTML = mapRenderer.renderSvg(byNum, {
      interactive: false,
      svgClass: 'tv-map__svg',
      labels: mapLabels,
    });
  }

  function renderUpdated(data: StatusPayload | null): void {
    if (!updatedEl) return;
    const updatedDate = data ? parseUpdatedDate(data.updated) : null;
    if (!updatedDate) {
      updatedEl.textContent = i18n.ui('availability.tv.loading');
      return;
    }
    updatedEl.textContent = i18n.ui('availability.updated', { time: i18n.formatClubTime(updatedDate) });
  }

  function renderLeftAll(data: StatusPayload | null): void {
    renderZones(data);
    renderMap(data);
    renderUpdated(data);
  }

  mapRenderer.onLayoutChange(() => renderMap(lastData));

  mapRenderer
    .whenLayoutReady(1500)
    .catch(() => undefined)
    .then(() => {
      mapLayoutSettled = true;
      renderMap(lastData);
    });

  let lastConfigSig = '';
  let slideTimer: ReturnType<typeof setTimeout> | null = null;
  let activeSlides: TvSlidePayload[] = [];
  let activeDefaultSec = 8;
  let currentSlideIdx = 0;

  function safeImgSrc(src: unknown): string {
    if (typeof src !== 'string') return '';
    const trimmed = src.trim();
    if (kioskCfg.mode === 'lan') {
      return SAFE_LAN_DATA_RE.test(trimmed) || SAFE_LAN_LOCAL_RE.test(trimmed) || SAFE_MEDIA_RE.test(trimmed)
        ? trimmed
        : '';
    }
    return SAFE_RASTER_DATA_RE.test(trimmed) || SAFE_RASTER_LOCAL_RE.test(trimmed) || SAFE_MEDIA_RE.test(trimmed)
      ? trimmed
      : '';
  }

  // Card backgrounds only accept raster PNG/JPEG/WebP data URIs or local/R2 raster assets (never SVG or video)
  function safeCardBgSrc(src: unknown): string {
    if (typeof src !== 'string') return '';
    const trimmed = src.trim();
    if (!trimmed || trimmed.includes('..')) return '';
    return SAFE_RASTER_DATA_RE.test(trimmed) || SAFE_BG_LOCAL_ASSET_RE.test(trimmed) || SAFE_MEDIA_IMG_RE.test(trimmed)
      ? trimmed
      : '';
  }

  // Same rules as /api/tv-config and @vade/protocol: "WIFI:" anywhere (ignoring case, spaces, invisible characters).
  function isWifiQrText(v: unknown): boolean {
    return typeof v === 'string' && /WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ''));
  }

  function looksLikeWifiLabel(...texts: unknown[]): boolean {
    return texts.some((v) => typeof v === 'string' && WIFI_LABEL_RE.test(v.replace(INVISIBLE_FORMAT_RE, '')));
  }

  function qrCardScope(c: TvQrCardPayload): 'lan' | 'public' | 'both' {
    const raw = typeof c.scope === 'string' ? c.scope.trim().toLowerCase() : '';
    if (raw === 'lan' || raw === 'public' || raw === 'both') return raw;
    return isWifiQrText(c.qrText) || looksLikeWifiLabel(c.label, c.sublabel) ? 'lan' : 'both';
  }

  /** Wi-Fi and hall-only cards never show on the public screen; public-only cards never show in the hall. */
  function isCardForThisScreen(c: TvQrCardPayload): boolean {
    const scope = qrCardScope(c);
    if (kioskCfg.mode === 'lan') return scope !== 'public';
    return scope !== 'lan' && !isWifiQrText(c.qrText) && !isWifiQrText(c.label) && !isWifiQrText(c.sublabel);
  }

  function showSlideAt(idx: number): void {
    if (slideTimer !== null) {
      clearTimeout(slideTimer);
      slideTimer = null;
    }
    if (!bannersEl || !activeSlides.length) return;
    currentSlideIdx = ((idx % activeSlides.length) + activeSlides.length) % activeSlides.length;

    const slideNodes = bannersEl.querySelectorAll('.tv-slide');
    slideNodes.forEach((el, i) => el.classList.toggle('is-active', i === currentSlideIdx));
    const dotNodes = bannersEl.querySelectorAll('.tv-slide__dot');
    dotNodes.forEach((el, i) => el.classList.toggle('is-active', i === currentSlideIdx));

    const current = activeSlides[currentSlideIdx];
    const sec = Math.min(30, Math.max(5, Number(current?.durationSec) || activeDefaultSec));
    const bar = bannersEl.querySelector('.tv-slide__bar') as HTMLElement | null;
    if (bar) {
      bar.style.transition = 'none';
      bar.style.width = '0%';
      void bar.offsetWidth;
      if (activeSlides.length > 1) {
        bar.style.transition = `width ${sec}s linear`;
        bar.style.width = '100%';
      } else {
        bar.style.width = '100%';
      }
    }
    if (activeSlides.length > 1) {
      slideTimer = setTimeout(() => showSlideAt(currentSlideIdx + 1), sec * 1000);
    }
  }

  function resolveQrSrc(card: TvQrCardPayload): string {
    if (card.qrSource === 'upload') {
      return safeImgSrc(card.qrImageDataUrl);
    }
    if (card.qrText) {
      if (QR && typeof QR.toDataUrl === 'function') {
        try {
          return QR.toDataUrl(String(card.qrText));
        } catch {
          return '';
        }
      }
      if (kioskCfg.mode === 'lan') {
        return `${kioskCfg.qrUrl}?text=${encodeURIComponent(String(card.qrText))}`;
      }
    }
    return '';
  }

  function renderTvRight(cfg: TvConfigPayload): void {
    if (!rootEl || !rightEl || !bannersEl || !qrRowEl) return;
    if (slideTimer !== null) {
      clearTimeout(slideTimer);
      slideTimer = null;
    }

    const nowMs = Date.now();
    const slides = (Array.isArray(cfg.slides) ? cfg.slides : []).filter(
      (s): s is TvSlidePayload =>
        Boolean(s && s.enabled !== false && safeImgSrc(s.imageDataUrl) && isSlideInWindow(s, nowMs)),
    );
    const rawCards = Array.isArray(cfg.qrCards) ? cfg.qrCards : [];
    const cardsWithQr: Array<{ card: TvQrCardPayload; qrSrc: string }> = [];
    for (const c of rawCards) {
      if (!c || c.enabled === false) continue;
      if (!isCardForThisScreen(c)) continue;
      const qrSrc = resolveQrSrc(c);
      if (!qrSrc) continue;
      cardsWithQr.push({ card: c, qrSrc });
      if (cardsWithQr.length >= 4) break;
    }

    if (!slides.length && !cardsWithQr.length) {
      rightEl.hidden = true;
      rootEl.classList.add('tv--map-only');
      bannersEl.innerHTML = '';
      qrRowEl.innerHTML = '';
      return;
    }

    rootEl.classList.remove('tv--map-only');
    rightEl.hidden = false;

    activeSlides = slides;
    activeDefaultSec = Math.min(30, Math.max(5, Number(cfg.defaultSlideDurationSec) || 8));

    if (slides.length) {
      const slidesHtml = slides
        .map((s, i) => {
          const imgSrc = safeImgSrc(s.imageDataUrl);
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
      showSlideAt(0);
    } else {
      bannersEl.innerHTML = `
        <div class="tv-promo-fallback">
          <img src="${esc(site.logo || 'assets/logo.svg')}" alt="">
          <div class="tv-promo-fallback__name">${esc(site.name || 'VADE')}</div>
          <div class="tv-promo-fallback__tag">${esc(i18n.t(site.tagline))}</div>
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
        .map(({ card, qrSrc, bgImg }) => {
          return `
            <div class="tv-qr-card${bgImg ? ' tv-qr-card--has-bg' : ''}">
              <div class="tv-qr-card__box">
                ${qrSrc ? `<img src="${esc(qrSrc)}" alt="${esc(card.label || 'QR')}">` : ''}
              </div>
              <div class="tv-qr-card__text">
                <div class="tv-qr-card__label">${esc(card.label || '')}</div>
                ${card.sublabel ? `<div class="tv-qr-card__sub">${esc(card.sublabel)}</div>` : ''}
              </div>
            </div>`;
        })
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
  }

  let lastCfg: TvConfigPayload | null = null;

  function applyTvConfig(cfg: TvConfigPayload): void {
    if (!cfg || typeof cfg !== 'object') return;
    lastCfg = cfg;
    lastTvConfig = cfg;
    if (i18n.setLangFromConfig(cfg.lang)) {
      applyStaticLocaleTexts();
      updateClock();
      renderLeftAll(lastData);
    }
    const refSig = (v: unknown): string => {
      const s = typeof v === 'string' ? v : '';
      return s.length <= 48 ? s : `${s.length}:${s.slice(0, 24)}:${s.slice(-16)}`;
    };
    const sig = JSON.stringify({
      schemaVersion: cfg.schemaVersion,
      updatedAt: cfg.updatedAt,
      lang: cfg.lang,
      dur: cfg.defaultSlideDurationSec,
      slides: (cfg.slides || []).map(
        (s) =>
          `${s.id}:${s.enabled}:${s.mode}:${s.title}:${s.subtitle}:${s.durationSec}:${refSig(s.imageDataUrl)}:${s.startAt ?? ''}:${s.endAt ?? ''}`,
      ),
      // which slides are inside their date window right now: a slide appears / disappears without a config change
      inWindow: (cfg.slides || []).map((s) => (s && isSlideInWindow(s, Date.now()) ? 1 : 0)).join(''),
      cards: (cfg.qrCards || []).map(
        (c) =>
          `${c.id}:${c.enabled}:${c.scope || 'both'}:${c.label}:${c.sublabel}:${c.qrSource}:${c.qrText}:${c.bgType}:${c.bgColor}:${c.accentColor || ''}:${refSig(c.qrImageDataUrl)}:${refSig(c.bgImageDataUrl)}`,
      ),
    });
    if (sig === lastConfigSig) return;
    lastConfigSig = sig;
    renderTvRight(cfg);
  }

  applyStaticLocaleTexts();
  updateClock();
  renderLeftAll(null);

  let inflight = false;

  async function pollStatus(): Promise<void> {
    if (inflight) return;
    inflight = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(4000, kioskCfg.pollIntervalMs - 1000));
    try {
      const res = await fetch(kioskCfg.statusUrl, {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as StatusPayload;
      if (!data || !Array.isArray(data.pcs)) throw new Error('bad payload');
      lastData = data;
      if (reconnectEl) reconnectEl.hidden = true;
      renderLeftAll(lastData);
    } catch (err) {
      if (siteCfg.debug) console.warn('[VADE TV] status:', err);
      if (reconnectEl) reconnectEl.hidden = false;
    } finally {
      clearTimeout(timer);
      inflight = false;
    }
  }

  let configInflight = false;

  async function pollTvConfig(): Promise<void> {
    void mapRenderer.loadRemoteLayout(true);
    if (configInflight) return;
    configInflight = true;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 10_000) : null;
    try {
      const res = await fetch(kioskCfg.configUrl, {
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const cfg = (await res.json()) as TvConfigPayload;
      applyTvConfig(cfg);
    } catch (err) {
      if (siteCfg.debug) console.warn('[VADE TV] tv-config:', err);
    } finally {
      if (timer !== null) clearTimeout(timer);
      configInflight = false;
    }
  }

  let activeEventSource: EventSource | null = null;
  let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleSseReconnect(): void {
    if (sseReconnectTimer !== null) return;
    sseReconnectTimer = setTimeout(() => {
      sseReconnectTimer = null;
      connectLanEvents();
    }, 5000);
  }

  function buildLanEventsUrl(): string {
    const { width, height } = getScreenDimensions();
    const params = [
      `screen=${encodeURIComponent(screenId)}`,
      `w=${encodeURIComponent(String(width))}`,
      `h=${encodeURIComponent(String(height))}`,
      `v=${encodeURIComponent(KIOSK_VERSION)}`,
    ].join('&');
    return `${kioskCfg.eventsUrl}${kioskCfg.eventsUrl.includes('?') ? '&' : '?'}${params}`;
  }

  async function sendLanHello(clientId?: string): Promise<void> {
    const { width, height } = getScreenDimensions();
    const userAgent =
      typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
        ? navigator.userAgent.slice(0, 200)
        : '';
    try {
      await fetch(kioskCfg.helloUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(clientId ? { clientId } : {}),
          screen: screenId,
          width,
          height,
          userAgent,
          kioskVersion: KIOSK_VERSION,
        }),
      });
    } catch {
      // Best-effort screen registration; SSE query params still provide identity.
    }
  }

  async function sendSiteHeartbeat(): Promise<void> {
    if (kioskCfg.mode !== 'site' || !heartbeatScreenId) return;
    const { width, height } = getScreenDimensions();
    try {
      await fetch(kioskCfg.heartbeatUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          screen: heartbeatScreenId,
          width,
          height,
        }),
      });
    } catch {
      // Ignore heartbeat transport errors; will retry on next 60s tick.
    }
  }

  function connectLanEvents(): void {
    if (typeof EventSource === 'undefined') return;
    if (activeEventSource) {
      try {
        activeEventSource.close();
      } catch {
        // ignore close errors
      }
      activeEventSource = null;
    }
    const es = new EventSource(buildLanEventsUrl());
    activeEventSource = es;
    let helloSent = false;
    let fallbackHelloTimer: ReturnType<typeof setTimeout> | null = null;
    const clearFallbackHello = () => {
      if (fallbackHelloTimer !== null) {
        clearTimeout(fallbackHelloTimer);
        fallbackHelloTimer = null;
      }
    };
    es.onopen = () => {
      if (reconnectEl) reconnectEl.hidden = true;
      if (!helloSent && fallbackHelloTimer === null) {
        fallbackHelloTimer = setTimeout(() => {
          fallbackHelloTimer = null;
          if (!helloSent && activeEventSource === es) {
            helloSent = true;
            void sendLanHello();
          }
        }, 150);
      }
    };
    es.onerror = () => {
      if (reconnectEl) reconnectEl.hidden = false;
      if (es.readyState === EventSource.CLOSED && activeEventSource === es) {
        clearFallbackHello();
        try {
          es.close();
        } catch {
          // ignore close errors
        }
        activeEventSource = null;
        scheduleSseReconnect();
      }
    };
    es.addEventListener('welcome', (ev) => {
      try {
        const d = JSON.parse((ev as MessageEvent<string>).data || '{}') as { clientId?: string };
        helloSent = true;
        clearFallbackHello();
        void sendLanHello(typeof d?.clientId === 'string' ? d.clientId : undefined);
      } catch {
        // Ignore malformed welcome payload
      }
    });
    es.addEventListener('status', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as StatusPayload;
        if (!data || !Array.isArray(data.pcs)) return;
        lastData = data;
        if (reconnectEl) reconnectEl.hidden = true;
        renderLeftAll(lastData);
      } catch {
        // Ignore malformed SSE payload
      }
    });
    es.addEventListener('config', (ev) => {
      try {
        const cfg = JSON.parse((ev as MessageEvent<string>).data) as TvConfigPayload;
        if (reconnectEl) reconnectEl.hidden = true;
        applyTvConfig(cfg);
      } catch {
        // Ignore malformed SSE payload
      }
    });
    es.addEventListener('layout', (ev) => {
      try {
        const layout = JSON.parse((ev as MessageEvent<string>).data) as unknown;
        if (reconnectEl) reconnectEl.hidden = true;
        mapRenderer.setLayout(layout);
      } catch {
        // Ignore malformed SSE payload
      }
    });
    es.addEventListener('reload', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data || '{}') as { screen?: string };
        if (!payload?.screen || payload.screen === '*' || payload.screen === screenId) {
          if (typeof location?.reload === 'function') location.reload();
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });
    es.addEventListener('identify', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data || '{}') as {
          screen?: string;
          durationMs?: number;
          name?: string;
        };
        if (!payload?.screen || payload.screen === '*' || payload.screen === screenId) {
          showIdentifyOverlay(payload?.durationMs, typeof payload?.name === 'string' ? payload.name : '');
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });
  }

  void pollStatus();
  void pollTvConfig();

  if (kioskCfg.mode === 'lan') {
    connectLanEvents();
    setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
  } else {
    setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
    setInterval(() => void pollTvConfig(), kioskCfg.configPollIntervalMs);
    if (heartbeatScreenId) {
      void sendSiteHeartbeat();
      setInterval(() => void sendSiteHeartbeat(), kioskCfg.heartbeatIntervalMs);
    }
  }

  setInterval(() => {
    updateClock();
    // re-check slide date windows (applyTvConfig re-renders only when the set of visible slides changed)
    if (lastCfg) applyTvConfig(lastCfg);
  }, 5000);

  // Silent daily reload at 06:00 club time
  const bootMs = Date.now();
  setInterval(() => {
    if (Date.now() - bootMs < 120_000) return;
    const { hour, minute } = i18n.clubHourMinute();
    if (hour === 6 && minute === 0) location.reload();
  }, 20_000);

  let wakeLock: WakeLockSentinel | null = null;
  async function acquireWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator) || document.hidden || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    } catch {
      wakeLock = null;
    }
  }

  void acquireWakeLock();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void acquireWakeLock();
      void pollStatus();
      void pollTvConfig();
    }
  });
})();
