import {
  resolveActiveAnnouncement,
  resolveScreenState,
  resolveTvHud,
  selectSceneSlides,
  type TvScreenStateInput,
} from '../../protocol/src/tv';
import type { PublicTournament, TvAnnouncementOverlay, TvSceneOptions } from '../../protocol/src/types';
import {
  explicitScreenId,
  KIOSK_BUILD,
  KIOSK_VERSION,
  resolveKioskConfig,
  resolvePreviewAt,
  resolvePreviewSceneId,
  resolveScreenId,
  type KioskWindow,
  type SiteContentPayload,
  type StatusPayload,
  type TvConfigPayload,
  type TvScenePayload,
  type TvSceneType,
  type TvSlidePayload,
} from './config';
import { createSeasonalEffect } from './effects/seasonalCanvas';
import { createI18n } from './i18n';
import { createMapRenderer, type MapLabels } from './mapRenderer';
import { createSceneModules, resolveActiveScene } from './scenes';
import { renderTicker } from './ticker';

(() => {
  'use strict';

  const win = window as KioskWindow;
  const kioskCfg = resolveKioskConfig(win);
  const siteCfg = win.VADE_CONFIG ?? {};
  const QR = win.VADE_QR;

  const site = siteCfg.site ?? {};
  const screenId = resolveScreenId(location.search);
  const heartbeatScreenId = explicitScreenId(location.search);
  const previewSceneId = resolvePreviewSceneId(location.search);
  const previewAt = resolvePreviewAt(location.search);
  const clubTimeZone = (typeof siteCfg.site?.timeZone === 'string' && siteCfg.site.timeZone) || 'Europe/Warsaw';
  const i18n = createI18n(siteCfg, location.search);
  const mapRenderer = createMapRenderer(kioskCfg.layoutUrl, win.VADE_CLUB_MAP);
  const sceneModules = createSceneModules();

  const theme = siteCfg.theme ?? {};
  const rootStyle = document.documentElement.style;
  if (theme.accent) rootStyle.setProperty('--accent', theme.accent);
  if (theme.accentDeep) rootStyle.setProperty('--accent-deep', theme.accentDeep);
  if (theme.accent2) rootStyle.setProperty('--accent-2', theme.accent2);

  const rootEl = document.getElementById('tvRoot');
  const stageEl = document.getElementById('tvSceneStage');
  const tickerEl = document.getElementById('tvTicker');
  const seasonalCanvasEl = document.getElementById('tvSeasonalCanvas') as HTMLCanvasElement | null;
  const seasonalEffect = createSeasonalEffect(seasonalCanvasEl);
  const reconnectEl = document.getElementById('tvReconnect');
  const reconnectTextEl = document.getElementById('tvReconnectText');
  const identifyEl = document.getElementById('tvIdentify');
  const identifyIdEl = document.getElementById('tvIdentifyId');
  const identifyMetaEl = document.getElementById('tvIdentifyMeta');

  let mapLabels: MapLabels = {};
  let lastData: StatusPayload | null = null;
  let lastTvConfig: TvConfigPayload = {
    schemaVersion: 3,
    updatedAt: 0,
    slides: [],
    qrCards: [],
    scenes: [{ id: 'map_promo', name: 'Map + Promo', type: 'map_promo' }],
    screens: [],
  };
  let lastSiteContent: SiteContentPayload | null = null;
  let lastTournament: PublicTournament | null = null;
  let sseAnnouncement: TvAnnouncementOverlay | null | undefined = undefined;
  let announceExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  let activeSceneType: TvSceneType | null = null;
  let mapLayoutSettled = false;
  let identifyTimer: ReturnType<typeof setTimeout> | null = null;

  function applyStaticLocaleTexts(): void {
    document.documentElement.lang = i18n.getLang();
    if (reconnectTextEl) reconnectTextEl.textContent = i18n.ui('availability.tv.reconnecting');
    document.title = `${site.fullName || site.name || 'VADE'} — ${i18n.ui('availability.tv.title')}`;

    mapLabels = {
      entrance: i18n.ui('availability.map.entrance'),
      admin: i18n.ui('availability.map.admin'),
      wc: i18n.ui('availability.map.wc'),
      exit: i18n.ui('availability.map.exit'),
      bar: i18n.ui('availability.map.bar'),
      lounge: i18n.ui('availability.map.lounge'),
      console: i18n.ui('availability.map.console'),
      stairs: i18n.ui('availability.map.stairs'),
      playstation: i18n.ui('availability.map.playstation'),
      fridge: i18n.ui('availability.map.fridge'),
      regular: i18n.ui('availability.map.regular'),
      stream: i18n.ui('availability.map.stream'),
      mapAria: i18n.ui('availability.map.label'),
    };
  }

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
    const configuredName =
      explicitName.trim() ||
      (Array.isArray(lastTvConfig.screens)
        ? lastTvConfig.screens.find((s) => s && s.id === screenId)?.name || ''
        : '');
    // The name the launcher shows for this TV ("Телевізор 2" or the admin's own name) is the big caption, so the
    // admin finds the same label on the wall; the technical screen id goes to the small line under it.
    identifyIdEl.textContent = configuredName || screenId;
    if (identifyMetaEl) {
      const { width, height } = getScreenDimensions();
      const resLabel = width > 0 && height > 0 ? `${width}×${height}` : '';
      identifyMetaEl.textContent = [configuredName ? `ID: ${screenId}` : '', resLabel].filter(Boolean).join(' · ');
    }
    identifyEl.hidden = false;
    const ms = Math.min(30_000, Math.max(1_000, Number(durationMs) || 10_000));
    identifyTimer = setTimeout(() => {
      identifyTimer = null;
      if (identifyEl) identifyEl.hidden = true;
    }, ms);
  }

  function triggerEnterTransition(el: HTMLElement | null): void {
    if (!el || !el.classList) return;
    el.classList.remove('tv-scene-enter');
    void (el as unknown as { offsetWidth?: number }).offsetWidth;
    el.classList.add('tv-scene-enter');
  }

  function scheduleAnnouncementExpiry(ann: TvAnnouncementOverlay | null, nowMs: number): void {
    if (announceExpiryTimer !== null) {
      clearTimeout(announceExpiryTimer);
      announceExpiryTimer = null;
    }
    if (!ann || previewAt) return;
    const untilMs = Date.parse(ann.until);
    if (!Number.isFinite(untilMs) || untilMs <= nowMs) return;
    const delayMs = Math.min(2_147_483_647, Math.max(50, untilMs - nowMs + 50));
    announceExpiryTimer = setTimeout(() => {
      announceExpiryTimer = null;
      if (sseAnnouncement && Date.parse(sseAnnouncement.until) <= Date.now()) {
        sseAnnouncement = undefined;
      }
      renderCurrentScene();
    }, delayMs);
  }

  function renderCurrentScene(): void {
    // Scene schedule + banner timing (resolveScreenState, Europe/Warsaw) are re-evaluated on every render;
    // the 5 s tick below keeps a schedule rule or a banner window switching on time without a reload.
    const nowDate = previewAt ?? new Date();
    const resolved = resolveScreenState(lastTvConfig as TvScreenStateInput, screenId, nowDate, clubTimeZone);
    let activeScene: TvScenePayload = resolved.scene;
    let activeSlides: TvSlidePayload[] = resolved.slides;
    if (previewSceneId) {
      // ?scene= preview (launcher "open in browser"): forced scene, banners chosen for that scene.
      activeScene = resolveActiveScene(lastTvConfig, screenId, previewSceneId);
      activeSlides = selectSceneSlides(
        (lastTvConfig as TvScreenStateInput).slides,
        { type: activeScene.type, options: activeScene.options as TvSceneOptions | undefined },
        nowDate,
        clubTimeZone,
        screenId,
      );
    }

    const candidateAnn = sseAnnouncement !== undefined ? sseAnnouncement : (lastTvConfig.announcement ?? null);
    const activeAnnouncement = resolveActiveAnnouncement(candidateAnn, screenId, nowDate);
    if (!previewSceneId && activeAnnouncement) {
      activeScene = {
        id: '__emergency_announce__',
        name: '',
        type: 'announcement',
      };
      scheduleAnnouncementExpiry(activeAnnouncement, nowDate.getTime());
    } else if (announceExpiryTimer !== null && !activeAnnouncement) {
      clearTimeout(announceExpiryTimer);
      announceExpiryTimer = null;
    }

    const mod = sceneModules[activeScene.type] || sceneModules.map_promo;

    if (activeSceneType !== mod.type) {
      if (activeSceneType) {
        sceneModules[activeSceneType]?.destroy?.();
      }
      activeSceneType = mod.type;
      const isDefaultLayout = mod.type === 'map_promo';
      if (rootEl) rootEl.hidden = !isDefaultLayout;
      if (stageEl) stageEl.hidden = isDefaultLayout;
      triggerEnterTransition(isDefaultLayout ? rootEl : stageEl);
    }

    seasonalEffect.setTheme(resolved.seasonalTheme);
    renderTicker(tickerEl, lastTvConfig.ticker, i18n.getLang());

    mod.render({
      scene: activeScene,
      screenId,
      cfg: lastTvConfig,
      activeSlides,
      status: lastData,
      siteContent: lastSiteContent,
      announcement: activeAnnouncement,
      tournament: lastTournament ?? lastTvConfig.activeTournament ?? null,
      now: nowDate,
      hud: resolveTvHud(lastTvConfig, activeScene),
      timeZone: clubTimeZone,
      kioskCfg,
      siteCfg,
      i18n,
      mapRenderer,
      mapLabels,
      mapReady: mapLayoutSettled,
      qrApi: QR,
    });
    notifyEmbedderReady();
  }

  let embedderNotified = false;
  /**
   * Tells the launcher's live-preview iframe that the kiosk has rendered: the launcher shows its built-in preview
   * instead of a blank frame when this message never arrives (the frame failed to load or the script did not run).
   */
  function notifyEmbedderReady(): void {
    if (embedderNotified) return;
    embedderNotified = true;
    try {
      const parentWin = typeof window !== 'undefined' ? window.parent : null;
      if (parentWin && parentWin !== window && typeof parentWin.postMessage === 'function') {
        parentWin.postMessage({ type: 'vade-kiosk-ready', screen: screenId }, '*');
      }
    } catch {
      // no embedder to tell
    }
  }

  function applyTvConfig(cfg: TvConfigPayload): void {
    if (!cfg || typeof cfg !== 'object') return;
    lastTvConfig = cfg;
    sseAnnouncement = undefined;
    if (kioskCfg.mode === 'site') {
      lastTournament = cfg.activeTournament ?? null;
    } else if (cfg.activeTournament !== undefined) {
      lastTournament = cfg.activeTournament ?? null;
    }
    if (i18n.setLangFromConfig(cfg.lang)) {
      applyStaticLocaleTexts();
    }
    renderCurrentScene();
  }

  applyStaticLocaleTexts();
  renderCurrentScene();

  mapRenderer.onLayoutChange(() => renderCurrentScene());

  // The map is not drawn until the /api/map-layout layout is known (at most 1.5 s): no jump from the placeholder.
  mapRenderer
    .whenLayoutReady(1500)
    .catch(() => undefined)
    .then(() => {
      mapLayoutSettled = true;
      renderCurrentScene();
    });

  let inflight = false;

  async function pollStatus(): Promise<void> {
    if (inflight) return;
    inflight = true;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), Math.max(4000, kioskCfg.pollIntervalMs - 1000)) : null;
    try {
      const res = await fetch(kioskCfg.statusUrl, {
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as StatusPayload;
      if (!data || !Array.isArray(data.pcs)) throw new Error('bad payload');
      lastData = data;
      if (reconnectEl) reconnectEl.hidden = true;
      renderCurrentScene();
    } catch (err) {
      if (siteCfg.debug) console.warn('[VADE TV] status:', err);
      if (reconnectEl) reconnectEl.hidden = false;
    } finally {
      if (timer !== null) clearTimeout(timer);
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

  let contentInflight = false;

  async function pollSiteContent(): Promise<void> {
    if (contentInflight) return;
    contentInflight = true;
    const fetchJson = async (url: string): Promise<SiteContentPayload | null> => {
      try {
        const res = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } });
        if (!res.ok) return null;
        const parsed = (await res.json()) as Record<string, unknown> | null;
        if (!parsed || typeof parsed !== 'object') return null;
        return ((parsed.content && typeof parsed.content === 'object' ? parsed.content : parsed) as SiteContentPayload);
      } catch {
        return null;
      }
    };

    try {
      let next: SiteContentPayload | null = null;
      if (kioskCfg.mode === 'site') {
        const [defaults, overlay] = await Promise.all([
          fetchJson(kioskCfg.contentDefaultUrl),
          fetchJson(kioskCfg.contentUrl),
        ]);
        if (defaults || overlay) {
          next = {
            ...(defaults ?? {}),
            ...(overlay ?? {}),
          };
        }
      } else {
        next = await fetchJson(kioskCfg.contentUrl);
      }
      if (next) {
        lastSiteContent = next;
        renderCurrentScene();
      }
    } finally {
      contentInflight = false;
    }
  }

  let tournamentInflight = false;

  async function pollTournament(): Promise<void> {
    if (kioskCfg.mode !== 'lan' || tournamentInflight) return;
    tournamentInflight = true;
    try {
      const res = await fetch(kioskCfg.tournamentUrl, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const parsed = (await res.json()) as PublicTournament | null;
      lastTournament = parsed && typeof parsed === 'object' ? parsed : null;
      renderCurrentScene();
    } catch {
      // Ignore optional tournament fetch errors on offline startup.
    } finally {
      tournamentInflight = false;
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
      `b=${encodeURIComponent(KIOSK_BUILD)}`,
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
        renderCurrentScene();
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
    es.addEventListener('content', (ev) => {
      try {
        const content = JSON.parse((ev as MessageEvent<string>).data) as SiteContentPayload;
        if (content && typeof content === 'object') {
          lastSiteContent = content;
          renderCurrentScene();
        }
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
    es.addEventListener('announce', (ev) => {
      try {
        const raw = (ev as MessageEvent<string>).data;
        const payload = raw ? (JSON.parse(raw) as TvAnnouncementOverlay | null) : null;
        sseAnnouncement = payload && typeof payload === 'object' ? payload : null;
        if (reconnectEl) reconnectEl.hidden = true;
        renderCurrentScene();
      } catch {
        // Ignore malformed announce SSE payload
      }
    });
    es.addEventListener('tournament', (ev) => {
      try {
        const raw = (ev as MessageEvent<string>).data;
        const payload = raw ? (JSON.parse(raw) as PublicTournament | null) : null;
        lastTournament = payload && typeof payload === 'object' ? payload : null;
        if (reconnectEl) reconnectEl.hidden = true;
        renderCurrentScene();
      } catch {
        // Ignore malformed tournament SSE payload
      }
    });
  }

  void pollStatus();
  void pollTvConfig();
  void pollSiteContent();
  void pollTournament();

  if (kioskCfg.mode === 'lan') {
    connectLanEvents();
    setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
  } else {
    setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
    setInterval(() => void pollTvConfig(), kioskCfg.configPollIntervalMs);
    // prices / packages / stream URL change rarely: every 2 min (not 60 s, the heartbeat period)
    setInterval(() => void pollSiteContent(), 120_000);
    if (heartbeatScreenId) {
      void sendSiteHeartbeat();
      setInterval(() => void sendSiteHeartbeat(), kioskCfg.heartbeatIntervalMs);
    }
  }

  // Website TVs: a new tv.js on the site (a deploy) shows up as a new ETag; reload to run it instead of waiting for
  // 06:00. LAN TVs are told by the TV server over SSE (build id), so this runs in site mode only.
  let scriptTag: string | null = null;
  async function checkKioskScript(): Promise<void> {
    try {
      const r = await fetch(new URL('tv.js', location.href).toString(), { method: 'HEAD', cache: 'no-store' });
      const tag = (r?.ok && (r.headers?.get?.('etag') || r.headers?.get?.('last-modified'))) || '';
      if (!tag) return;
      if (scriptTag === null) scriptTag = tag;
      else if (tag !== scriptTag && !previewAt && !previewSceneId) location.reload();
    } catch {
      // offline / no HEAD support: the daily reload still applies
    }
  }
  if (kioskCfg.mode === 'site') {
    void checkKioskScript();
    setInterval(() => void checkKioskScript(), 10 * 60_000);
  }

  // Clock tick + re-check of slide date windows (scenes re-render only when what they show has changed).
  setInterval(renderCurrentScene, 5000);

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
      void pollSiteContent();
    }
  });
})();
