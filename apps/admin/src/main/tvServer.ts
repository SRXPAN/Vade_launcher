import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  extractMediaKey,
  filterTvConfigForScreen,
  isDisplayPc,
  publicPcStatus,
  qrToSvg,
  isValidTvScreenId,
  resolveActiveAnnouncement,
  resolvePcReservation,
  sanitizeTvScreenId,
  TV_SCENE_TYPES,
  type MapLayout,
  type PcRecord,
  type PcRuntime,
  type PublicTournament,
  type SiteContent,
  type TvAnnouncementOverlay,
  type TvDisplayConfig,
  type TvSceneType,
} from '@vade/protocol';
import {
  TV_SERVER_MAX_LOGS,
  type TvScreenCommand,
  type TvScreenCommandResult,
  type TvScreenStatus,
  type TvServerErrorCode,
  type TvServerLogEntry,
  type TvServerLogEvent,
  type TvServerLogLevel,
  type TvServerParams,
  type TvServerStatus,
} from '../shared/api';
import { L } from '../shared/l10n';

export const TV_SERVER_RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;
export { TV_SERVER_MAX_LOGS };

/** Maps a raw OS listen error code to the status error code shown (translated) in the UI. */
export function tvServerErrorCode(osCode: string | undefined): TvServerErrorCode {
  if (osCode === 'EADDRINUSE') return 'port_in_use';
  if (osCode === 'EACCES') return 'port_forbidden';
  return 'unknown';
}

/** Keeps only short identifier-like OS codes (e.g. EADDRINUSE) so no free text reaches logs. */
function osErrorCode(code: unknown): string {
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,31}$/.test(code) ? code : 'UNKNOWN';
}

export type TvServerSettings = Pick<TvDisplayConfig, 'localServerEnabled' | 'localServerPort'>;

export interface TvServerDeps {
  /** Config with embedded images: read from disk each time, so only for `/api/tv-config?inline=1`. */
  getConfig: () => TvDisplayConfig;
  /** Config with image URLs: everything else. */
  getServedConfig: () => TvDisplayConfig;
  /** On / off and port without loading images; `getConfig()` when omitted. */
  getServerSettings?: () => TvServerSettings;
  resolveAsset: (name: string) => { filePath: string; contentType: string } | null;
  /** Verified local copy of an R2 `/media/<key>` file (see MediaClient.resolveCachedMedia). */
  resolveRemoteMedia?: (key: string) => Promise<{ filePath: string; contentType: string; size: number } | null>;
  getPcs: () => PcRecord[];
  getRuntime: (id: number) => PcRuntime | undefined;
  getMapLayout: () => MapLayout;
  getSiteContent?: () => SiteContent;
  getActiveTournament?: () => PublicTournament | null;
  getSiteUrl?: () => string;
  getLocalIps: () => string[];
  /** Optional override directory containing built `@vade/kiosk` static assets. */
  kioskDistDir?: string;
  /** Optional port override (e.g. 0 for ephemeral test port). */
  portOverride?: number;
  /** Optional retry delay progression override in ms (used in tests). */
  retryDelaysMs?: readonly number[];
}

export type TvPublicPcState = 'free' | 'busy' | 'reserved' | 'maintenance' | 'offline';

export interface TvStatusResponse {
  updated: string;
  free: number;
  busy: number;
  reserved: number;
  maintenance: number;
  offline: number;
  total: number;
  pcs: Array<{
    id: number;
    name: string;
    zone: string;
    pos: { x: number; y: number } | null;
    state: TvPublicPcState;
    reservedFrom?: string;
  }>;
}

const SSE_PING_MS = 25_000;
/**
 * A TV that has reported at least once (kiosks do every 45 s) and then stays silent this long is gone: unplugged, or its
 * Wi-Fi is off. TCP alone notices that only after many minutes. Generous, because hidden tabs run timers once a minute.
 */
export const CLIENT_SILENCE_MS = 150_000;
const STATUS_DEBOUNCE_MS = 250;
const ASSET_PATH_PREFIX = '/tv-assets/';
const MAX_HELLO_BYTES = 4_096;
const MAX_SEEN_SCREENS = 100;

interface SseClientInfo {
  clientId: string;
  remote: string;
  screen: string;
  width: number;
  height: number;
  userAgent: string;
  kioskVersion: string;
  connectedAt: string;
  lastSeen: string;
  /** Last report of the kiosk itself (hello); null = an older kiosk that only said hello once */
  aliveAt: number | null;
  shown: TvScreenStatus['shown'];
  /** The launcher's live preview frame, not a TV */
  preview: boolean;
}

interface SeenScreenInfo {
  id: string;
  width: number;
  height: number;
  userAgent: string;
  kioskVersion: string;
  lastSeen: string;
}

/** A screen that keeps connecting with an old kiosk is told to reload at most this often. */
export const KIOSK_RELOAD_COOLDOWN_MS = 10 * 60 * 1000;

function clampDim(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(16_384, Math.round(n));
}

/**
 * Local HTTP + SSE server serving the self-contained 16:9 esports club TV kiosk display
 * and live PC availability / layout / QR / screen registry endpoints on the club LAN.
 */
export class TvServer extends EventEmitter<{
  status: [TvServerStatus];
  logs: [TvServerLogEntry[]];
  screens: [TvScreenStatus[]];
}> {
  private server: http.Server | null = null;
  private running = false;
  private stopped = false;
  private boundPort = 0;
  private lastError: { code: TvServerErrorCode; params: TvServerParams } | null = null;
  private retryAttempt = 0;
  private nextRetryAt: string | null = null;
  private retryDelaySec: number | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private readonly sseClients = new Map<http.ServerResponse, SseClientInfo>();
  private readonly seenScreens = new Map<string, SeenScreenInfo>();
  private readonly logEntries: TvServerLogEntry[] = [];
  private nextLogId = 1;
  private pingTimer: NodeJS.Timeout | null = null;
  private statusDebounceTimer: NodeJS.Timeout | null = null;
  private lifecycleChain: Promise<void> = Promise.resolve();
  private kioskBuildCache: { file: string; mtimeMs: number; id: string | null } | null = null;
  /** `remote|screen` -> when it was last told to reload for a newer kiosk */
  private readonly kioskReloadSentAt = new Map<string, number>();

  constructor(private readonly d: TvServerDeps) {
    super();
  }

  /** Starts the HTTP server if `localServerEnabled` is true; binds `0.0.0.0:<port>`. */
  start(): Promise<void> {
    this.stopped = false;
    this.clearRetryTimer(true);
    return this.enqueueLifecycle(() => this.startInner());
  }

  /** Stops the HTTP server, cancels any pending retry, and closes all active SSE client connections. */
  stop(): Promise<void> {
    this.stopped = true;
    const hadRetry = this.retryTimer !== null || this.retryAttempt > 0 || this.nextRetryAt !== null;
    this.clearRetryTimer(true);
    return this.enqueueLifecycle(() => this.stopInner(true, true, hadRetry));
  }

  /** Restarts the HTTP server, clearing retry state and any previous error. */
  restart(): Promise<TvServerStatus> {
    this.stopped = false;
    return this.enqueueLifecycle(async () => {
      if (this.stopped) return this.status();
      this.clearRetryTimer(true);
      this.lastError = null;
      this.appendLog('info', 'restart', {});
      await this.stopInner(false, false, false);
      await this.startInner();
      return this.status();
    });
  }

  /** Applies config changes: stops/starts/restarts port if needed, or pushes `config` SSE event. */
  reconfigure(): Promise<void> {
    return this.enqueueLifecycle(async () => {
      if (this.stopped) return;
      const cfg = this.serverSettings();
      const desiredPort = this.desiredPort(cfg);

      if (!cfg.localServerEnabled) {
        const hadRetry = this.retryTimer !== null || this.retryAttempt > 0 || this.nextRetryAt !== null;
        const hadError = this.lastError !== null;
        const shouldLogStop = this.running || Boolean(this.server) || hadRetry;
        this.clearRetryTimer(true);
        if (this.running || this.server || hadError || hadRetry) {
          await this.stopInner(false, shouldLogStop, hadRetry);
          this.lastError = null;
          this.emitStatus();
        } else {
          this.emitStatus();
        }
        return;
      }

      if (
        this.running &&
        this.server &&
        !this.lastError &&
        (this.d.portOverride !== undefined || this.boundPort === desiredPort)
      ) {
        const served = this.d.getServedConfig();
        this.broadcastPerScreen('config', (screen) => filterTvConfigForScreen(served, screen));
        return;
      }

      this.clearRetryTimer(true);
      this.lastError = null;
      await this.stopInner(false, false, false);
      await this.startInner();
    });
  }

  /** Schedules a debounced (250 ms) SSE `status` broadcast to connected TV displays. */
  notifyStatus(): void {
    if (!this.running || this.sseClients.size === 0) return;
    if (this.statusDebounceTimer) clearTimeout(this.statusDebounceTimer);
    this.statusDebounceTimer = setTimeout(() => {
      this.statusDebounceTimer = null;
      this.broadcastSse('status', this.buildStatusPayload());
    }, STATUS_DEBOUNCE_MS);
  }

  /** Immediately pushes the updated club floor map layout to connected TV displays. */
  notifyLayout(): void {
    if (!this.running || this.sseClients.size === 0) return;
    this.broadcastSse('layout', this.d.getMapLayout());
  }

  /** Immediately pushes the updated SiteContent (prices, packages, stream URL) to connected TV displays. */
  notifyContent(): void {
    if (!this.running || this.sseClients.size === 0 || !this.d.getSiteContent) return;
    this.broadcastSse('content', this.d.getSiteContent());
  }

  /** Immediately pushes or clears an emergency announcement overlay across connected LAN displays. */
  notifyAnnouncement(announcement: TvAnnouncementOverlay | null): void {
    if (!this.running || this.sseClients.size === 0) return;
    // Cleared everywhere else: an older announcement for other TVs is replaced by this one.
    this.broadcastPerScreen('announce', (screen) => resolveActiveAnnouncement(announcement, screen));
  }

  /** Immediately pushes the updated active tournament (bracket/scores/seats) to connected LAN displays. */
  notifyTournament(): void {
    if (!this.running || this.sseClients.size === 0 || !this.d.getActiveTournament) return;
    this.broadcastSse('tournament', this.d.getActiveTournament());
  }

  /** Returns a snapshot of recent server log entries (oldest first, capped at `TV_SERVER_MAX_LOGS`). */
  logs(): TvServerLogEntry[] {
    return this.logEntries.map((entry) => ({ ...entry, params: { ...entry.params } }));
  }

  /** Returns live LAN screen states merged with recently disconnected screens seen by this server. */
  screens(): TvScreenStatus[] {
    const active = new Map<
      string,
      {
        tabCount: number;
        width: number;
        height: number;
        userAgent: string;
        kioskVersion: string;
        lastSeen: string;
        shown: TvScreenStatus['shown'];
      }
    >();

    for (const info of this.sseClients.values()) {
      if (info.preview) continue;
      const prev = active.get(info.screen);
      if (!prev) {
        active.set(info.screen, {
          tabCount: 1,
          width: info.width,
          height: info.height,
          userAgent: info.userAgent,
          kioskVersion: info.kioskVersion,
          lastSeen: info.lastSeen,
          shown: info.shown,
        });
      } else {
        prev.tabCount += 1;
        if (info.width > 0 && info.height > 0) {
          prev.width = info.width;
          prev.height = info.height;
        }
        if (info.userAgent) prev.userAgent = info.userAgent;
        if (info.kioskVersion) prev.kioskVersion = info.kioskVersion;
        if (info.lastSeen > prev.lastSeen) prev.lastSeen = info.lastSeen;
        if (info.shown) prev.shown = info.shown;
      }
    }

    const out: TvScreenStatus[] = [];
    for (const [id, info] of active.entries()) {
      out.push({
        id,
        sceneId: DEFAULT_TV_SCENE_ID,
        source: 'lan',
        online: true,
        tabCount: info.tabCount,
        width: info.width,
        height: info.height,
        ...(info.userAgent ? { userAgent: info.userAgent } : {}),
        ...(info.kioskVersion ? { kioskVersion: info.kioskVersion } : {}),
        ...(info.shown ? { shown: info.shown } : {}),
        lastSeen: info.lastSeen,
      });
    }

    for (const seen of this.seenScreens.values()) {
      if (active.has(seen.id)) continue;
      out.push({
        id: seen.id,
        sceneId: DEFAULT_TV_SCENE_ID,
        source: 'lan',
        online: false,
        tabCount: 0,
        width: seen.width,
        height: seen.height,
        ...(seen.userAgent ? { userAgent: seen.userAgent } : {}),
        ...(seen.kioskVersion ? { kioskVersion: seen.kioskVersion } : {}),
        lastSeen: seen.lastSeen,
      });
    }

    return out.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.id === DEFAULT_TV_SCREEN_ID && b.id !== DEFAULT_TV_SCREEN_ID) return -1;
      if (b.id === DEFAULT_TV_SCREEN_ID && a.id !== DEFAULT_TV_SCREEN_ID) return 1;
      return a.id.localeCompare(b.id);
    });
  }

  /** Sends a targeted SSE control command (`reload` or `identify`) to all LAN tabs registered under `screenId`. */
  sendScreenCommand(
    screenId: string,
    command: TvScreenCommand,
    opts?: { durationMs?: number; name?: string },
  ): TvScreenCommandResult {
    // An invalid id is refused — never mapped to 'default' (that would hit every un-named screen).
    if (!isValidTvScreenId(screenId)) {
      this.appendLog('warn', 'screen_command_undelivered', { command, screen: '—' });
      return { ok: false, delivered: 0, code: 'invalid_screen_id', error: 'invalid_screen_id' };
    }
    const targetScreen = screenId.trim();
    const payload =
      command === 'identify'
        ? {
            screen: targetScreen,
            durationMs: Math.min(30_000, Math.max(1_000, Math.round(Number(opts?.durationMs) || 10_000))),
            ...(opts?.name?.trim() ? { name: opts.name.trim().slice(0, 60) } : {}),
          }
        : { screen: targetScreen };

    const frame = `event: ${command}\ndata: ${JSON.stringify(payload)}\n\n`;
    let delivered = 0;
    let dropped = false;
    for (const [res, info] of [...this.sseClients.entries()]) {
      if (info.screen !== targetScreen) continue;
      try {
        res.write(frame);
        if (!info.preview) delivered += 1;
      } catch {
        if (this.removeSseClient(res, false)) dropped = true;
      }
    }
    if (dropped) {
      this.emitStatus();
      this.emitScreens();
    }

    if (delivered > 0) {
      this.appendLog('info', 'screen_command', { command, screen: targetScreen, delivered });
      return { ok: true, delivered };
    }
    this.appendLog('warn', 'screen_command_undelivered', { command, screen: targetScreen });
    return { ok: false, delivered: 0, error: L`Екран зараз не підключений по LAN` };
  }

  /** Returns current server runtime status, retry state, and reachable LAN URLs. */
  status(): TvServerStatus {
    const cfg = this.serverSettings();
    const port = this.running && this.boundPort > 0 ? this.boundPort : this.desiredPort(cfg);
    const ips = this.running ? [...new Set(this.d.getLocalIps().map((x) => x.trim()).filter(Boolean))] : [];
    return {
      enabled: cfg.localServerEnabled,
      running: this.running,
      port,
      urls: this.running ? ips.map((ip) => `http://${ip}:${port}`) : [],
      clients: [...this.sseClients.values()].filter((c) => !c.preview).length,
      error: this.lastError?.code ?? null,
      errorParams: this.lastError ? { ...this.lastError.params } : null,
      retryAttempt: this.retryAttempt,
      nextRetryAt: this.nextRetryAt,
      retryDelaySec: this.retryDelaySec,
    };
  }

  private serverSettings(): TvServerSettings {
    return this.d.getServerSettings ? this.d.getServerSettings() : this.d.getConfig();
  }

  private desiredPort(cfg: TvServerSettings): number {
    return this.d.portOverride !== undefined ? this.d.portOverride : cfg.localServerPort;
  }

  private enqueueLifecycle<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lifecycleChain.then(fn, fn);
    this.lifecycleChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private clearRetryTimer(resetAttempt: boolean): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.nextRetryAt = null;
    this.retryDelaySec = null;
    if (resetAttempt) {
      this.retryAttempt = 0;
    }
  }

  private scheduleRetry(): void {
    if (this.stopped || !this.serverSettings().localServerEnabled) {
      return;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const delays =
      this.d.retryDelaysMs && this.d.retryDelaysMs.length > 0 ? this.d.retryDelaysMs : TV_SERVER_RETRY_DELAYS_MS;
    const delayMs = Math.max(10, delays[Math.min(this.retryAttempt, delays.length - 1)] ?? 120_000);
    this.retryAttempt += 1;
    this.retryDelaySec = Math.max(1, Math.ceil(delayMs / 1000));
    this.nextRetryAt = new Date(Date.now() + delayMs).toISOString();

    this.appendLog('warn', 'retry_scheduled', { attempt: this.retryAttempt, sec: this.retryDelaySec });

    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.nextRetryAt = null;
      this.retryDelaySec = null;
      if (this.stopped) return;
      if (!this.serverSettings().localServerEnabled) {
        this.clearRetryTimer(true);
        this.lastError = null;
        this.emitStatus();
        return;
      }
      void this.enqueueLifecycle(() => this.startInner());
    }, delayMs);
    this.retryTimer.unref?.();
  }

  private appendLog(level: TvServerLogLevel, event: TvServerLogEvent, params: TvServerParams): void {
    const entry: TvServerLogEntry = {
      id: this.nextLogId++,
      ts: new Date().toISOString(),
      level,
      event,
      params,
    };
    this.logEntries.push(entry);
    if (this.logEntries.length > TV_SERVER_MAX_LOGS) {
      this.logEntries.splice(0, this.logEntries.length - TV_SERVER_MAX_LOGS);
    }
    this.emit('logs', this.logs());
  }

  private async startInner(): Promise<void> {
    if (this.stopped) return;
    const cfg = this.serverSettings();
    if (!cfg.localServerEnabled) {
      this.clearRetryTimer(true);
      this.lastError = null;
      this.emitStatus();
      return;
    }

    const desiredPort = this.desiredPort(cfg);
    if (this.running && this.server && (this.d.portOverride !== undefined || this.boundPort === desiredPort)) {
      return;
    }

    await this.stopInner(false, false, false);
    if (this.stopped) return;

    const srv = http.createServer((req, res) => {
      this.handleRequest(req, res);
    });

    await new Promise<void>((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      srv.on('error', (err: NodeJS.ErrnoException) => {
        if (settled && this.server !== srv) {
          return;
        }
        const wasActive = settled && this.server === srv;
        const params = { port: desiredPort, code: osErrorCode(err.code) };
        if (this.server === srv) this.server = null;
        this.stopTimers();
        this.closeAllSse(false);
        this.running = false;
        this.boundPort = 0;
        this.lastError = { code: tvServerErrorCode(err.code), params };
        this.appendLog('error', 'listen_error', params);

        if (wasActive) {
          this.emitStatus();
          const afterRuntimeClose = () => {
            if (!this.stopped && this.serverSettings().localServerEnabled && !this.running && !this.server && !this.retryTimer) {
              this.scheduleRetry();
              this.emitStatus();
            }
          };
          try {
            srv.closeAllConnections?.();
            srv.close(() => afterRuntimeClose());
          } catch {
            afterRuntimeClose();
          }
          return;
        }

        try {
          srv.closeAllConnections?.();
          srv.close();
        } catch {
          // ignore cleanup close error
        }
        if (!this.stopped && this.serverSettings().localServerEnabled) {
          this.scheduleRetry();
        }
        this.emitStatus();
        settle();
      });

      srv.listen(desiredPort, '0.0.0.0', () => {
        if (this.stopped) {
          try {
            srv.closeAllConnections?.();
            srv.close();
          } catch {
            // ignore cleanup close error
          }
          if (this.server === srv) this.server = null;
          this.running = false;
          this.boundPort = 0;
          settle();
          return;
        }
        const addr = srv.address();
        this.server = srv;
        this.running = true;
        this.boundPort = addr && typeof addr === 'object' ? addr.port : desiredPort;
        this.lastError = null;
        this.clearRetryTimer(true);
        this.startPingTimer();
        this.appendLog('info', 'start', { port: this.boundPort });
        this.emitStatus();
        settle();
      });
    });
  }

  private async stopInner(emitAfter = true, logStop = true, hadRetry = false): Promise<void> {
    this.stopTimers();
    this.closeAllSse(false);

    const srv = this.server;
    this.server = null;
    const wasRunning = this.running;
    const hadError = this.lastError !== null;
    this.running = false;
    this.boundPort = 0;

    if (srv) {
      await new Promise<void>((resolve) => {
        try {
          srv.closeAllConnections?.();
          srv.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }

    if (logStop) {
      this.lastError = null;
      if (wasRunning || srv || hadRetry) {
        this.appendLog('info', 'stop', {});
      }
    }

    if (emitAfter && (wasRunning || srv || hadRetry || (logStop && hadError))) {
      this.emitStatus();
    }
  }

  private startPingTimer(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      let dropped = false;
      const nowIso = new Date().toISOString();
      for (const [res, info] of [...this.sseClients.entries()]) {
        if (info.aliveAt !== null && Date.now() - info.aliveAt > CLIENT_SILENCE_MS) {
          if (this.removeSseClient(res, false, info.lastSeen)) dropped = true;
          res.destroy();
          continue;
        }
        try {
          // An event, not a comment: the kiosk sees it and reconnects by itself when the pings stop.
          res.write('event: ping\ndata: {}\n\n');
          // Kiosks that report themselves are seen when they do; a write to a dead socket proves nothing.
          if (info.aliveAt === null) info.lastSeen = nowIso;
          this.recordSeenScreen(info);
        } catch {
          if (this.removeSseClient(res, false)) dropped = true;
        }
      }
      if (dropped) {
        this.emitStatus();
        this.emitScreens();
      }
    }, SSE_PING_MS);
    this.pingTimer.unref?.();
  }

  private stopTimers(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.statusDebounceTimer) {
      clearTimeout(this.statusDebounceTimer);
      this.statusDebounceTimer = null;
    }
  }

  private closeAllSse(emitAfter = false): void {
    for (const res of [...this.sseClients.keys()]) {
      this.removeSseClient(res, false);
      try {
        res.end();
      } catch {
        // ignore closed socket
      }
    }
    if (emitAfter) {
      this.emitStatus();
      this.emitScreens();
    }
  }

  private removeSseClient(res: http.ServerResponse, emitStatusAfter = true, lastSeen = new Date().toISOString()): boolean {
    const info = this.sseClients.get(res);
    if (!info) return false;
    info.lastSeen = lastSeen;
    this.recordSeenScreen(info);
    this.sseClients.delete(res);
    if (!info.preview) this.appendLog('info', 'client_disconnected', { remote: info.remote, screen: info.screen });
    if (emitStatusAfter) {
      this.emitStatus();
      this.emitScreens();
    }
    return true;
  }

  private recordSeenScreen(info: {
    screen: string;
    width: number;
    height: number;
    userAgent: string;
    kioskVersion: string;
    lastSeen: string;
    preview?: boolean;
  }): void {
    if (info.preview) return;
    this.seenScreens.delete(info.screen);
    this.seenScreens.set(info.screen, {
      id: info.screen,
      width: info.width,
      height: info.height,
      userAgent: info.userAgent,
      kioskVersion: info.kioskVersion,
      lastSeen: info.lastSeen,
    });
    while (this.seenScreens.size > MAX_SEEN_SCREENS) {
      const oldest = this.seenScreens.keys().next().value;
      if (!oldest) break;
      this.seenScreens.delete(oldest);
    }
  }

  private emitStatus(): void {
    this.emit('status', this.status());
  }

  private emitScreens(): void {
    this.emit('screens', this.screens());
  }

  private buildStatusPayload(): TvStatusResponse {
    const layout = this.d.getMapLayout();
    const posMap = new Map<number, { x: number; y: number }>();
    for (const slot of layout.pcs) {
      posMap.set(slot.id, { x: slot.x, y: slot.y });
    }

    let free = 0;
    let busy = 0;
    let reserved = 0;
    let maintenance = 0;
    let offline = 0;
    const activeTournament = this.d.getActiveTournament?.() ?? null;
    const nowMs = Date.now();

    const pcs = [...this.d.getPcs()]
      .filter((pc) => !isDisplayPc(pc, this.d.getRuntime(pc.id)))
      .sort((a, b) => a.id - b.id)
      .map((pc) => {
        const pub = publicPcStatus(this.d.getRuntime(pc.id), pc, { nowMs, activeTournament });
        const state: TvPublicPcState = pub === 'occupied' ? 'busy' : pub;
        if (state === 'free') free++;
        else if (state === 'busy') busy++;
        else if (state === 'reserved') reserved++;
        else if (state === 'maintenance') maintenance++;
        else offline++;

        const resInfo = state === 'reserved' ? resolvePcReservation(pc, { nowMs, activeTournament }) : null;
        return {
          id: pc.id,
          name: pc.name ?? `PC-${pc.id}`,
          zone: pc.zone,
          pos: posMap.get(pc.id) ?? null,
          state,
          ...(resInfo?.from ? { reservedFrom: resInfo.from } : {}),
        };
      });

    return {
      updated: new Date().toISOString(),
      free,
      busy,
      reserved,
      maintenance,
      offline,
      total: pcs.length,
      pcs,
    };
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const { pathname, searchParams } = url;

    if (req.method === 'POST' && pathname === '/api/tv-hello') {
      void this.handleHello(req, res);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    if (pathname === '/' || pathname === '/tv' || pathname === '/tv.html') {
      this.sendKioskAsset(res, req.method, 'tv.html', 'text/html; charset=utf-8', 'no-store');
      return;
    }

    if (pathname === '/tv.js') {
      this.sendKioskAsset(res, req.method, 'tv.js', 'application/javascript; charset=utf-8', 'no-store');
      return;
    }

    if (pathname === '/tv.css') {
      this.sendKioskAsset(res, req.method, 'tv.css', 'text/css; charset=utf-8', 'no-store');
      return;
    }

    if (pathname === '/config.js') {
      let siteUrl = '';
      const rawSiteUrl = this.d.getSiteUrl?.() ?? '';
      if (rawSiteUrl.trim()) {
        try {
          const parsed = new URL(rawSiteUrl.trim());
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            siteUrl = parsed.origin;
          }
        } catch {
          // Ignore malformed site URL
        }
      }
      const payload = siteUrl ? `window.VADE_KIOSK_CONFIG = ${JSON.stringify({ mode: 'lan', siteUrl })};\n` : 'window.VADE_KIOSK_CONFIG = { mode: "lan" };\n';
      this.sendText(
        res,
        req.method,
        payload,
        'application/javascript; charset=utf-8',
        'no-store',
      );
      return;
    }

    if (pathname === '/qr.js' || pathname === '/club-map.js') {
      this.sendText(res, req.method, '/* LAN kiosk stub */\n', 'application/javascript; charset=utf-8', 'no-store');
      return;
    }

    if (pathname === '/assets/logo.svg' || pathname === '/assets/favicon.svg') {
      this.sendKioskAsset(res, req.method, 'logo.svg', 'image/svg+xml; charset=utf-8', 'public, max-age=3600');
      return;
    }

    if (pathname === '/api/status') {
      this.sendJson(res, req.method, this.buildStatusPayload());
      return;
    }

    if (pathname === '/api/tv-config') {
      const inline = searchParams.get('inline') === '1';
      const payload = inline ? this.d.getConfig() : this.d.getServedConfig();
      // Kiosks name their screen and get only its content; without it (older kiosks, tools) the whole config.
      const screen = searchParams.get('screen');
      this.sendJson(res, req.method, screen !== null ? filterTvConfigForScreen(payload, screen) : payload);
      return;
    }

    if (pathname === '/api/map-layout') {
      this.sendJson(res, req.method, this.d.getMapLayout());
      return;
    }

    if (pathname === '/api/site-content') {
      this.sendJson(res, req.method, this.d.getSiteContent ? this.d.getSiteContent() : {});
      return;
    }

    if (pathname === '/api/tournament') {
      this.sendJson(res, req.method, this.d.getActiveTournament ? this.d.getActiveTournament() : null);
      return;
    }

    if (pathname === '/api/qr') {
      const text = (searchParams.get('text') ?? '').trim();
      if (!text || text.length > 500) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid QR text');
        return;
      }
      try {
        const svg = qrToSvg(text, { fg: '#0b0e14', bg: '#ffffff', margin: 2 });
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(req.method === 'HEAD' ? undefined : svg);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('QR payload too long');
      }
      return;
    }

    if (pathname === '/api/events') {
      if (req.method === 'HEAD') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.end();
        return;
      }
      this.handleSse(req, res, url);
      return;
    }

    if (pathname.startsWith('/media/')) {
      const key = extractMediaKey(pathname);
      if (!key || !this.d.resolveRemoteMedia) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      void this.d
        .resolveRemoteMedia(key)
        .then((media) => {
          if (res.writableEnded) return;
          if (!media) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }
          sendMediaFile(req, res, media);
        })
        .catch(() => {
          if (res.writableEnded) return;
          res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Bad Gateway');
        });
      return;
    }

    if (pathname.startsWith(ASSET_PATH_PREFIX)) {
      const rawName = pathname.slice(ASSET_PATH_PREFIX.length);
      let decoded = rawName;
      try {
        decoded = decodeURIComponent(rawName);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const asset = this.d.resolveAsset(decoded);
      if (!asset) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      try {
        // Video banners (mp4/webm) need single-range requests for seeking: streamed, never buffered whole.
        const size = fs.statSync(asset.filePath).size;
        sendMediaFile(req, res, { filePath: asset.filePath, contentType: asset.contentType, size });
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }

  private sendJson(res: http.ServerResponse, method: string, data: unknown): void {
    const body = JSON.stringify(data);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Private-Network': 'true',
    });
    res.end(method === 'HEAD' ? undefined : body);
  }

  private sendText(
    res: http.ServerResponse,
    method: string,
    body: string,
    contentType: string,
    cacheControl: string,
  ): void {
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Private-Network': 'true',
    });
    res.end(method === 'HEAD' ? undefined : body);
  }

  private sendKioskAsset(
    res: http.ServerResponse,
    method: string,
    fileName: string,
    contentType: string,
    cacheControl: string,
  ): void {
    const distDir = this.d.kioskDistDir !== undefined ? this.d.kioskDistDir : resolveKioskDistDir();
    const filePath = distDir ? path.join(distDir, fileName) : null;
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(503, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : 'Kiosk assets missing');
      return;
    }
    try {
      const bytes = fs.readFileSync(filePath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': String(bytes.length),
        'Cache-Control': cacheControl,
        'Access-Control-Allow-Private-Network': 'true',
      });
      res.end(method === 'HEAD' ? undefined : bytes);
    } catch {
      res.writeHead(503, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : 'Kiosk assets missing');
    }
  }

  private async handleHello(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // JSON only: a cross-site <form> (text/plain, urlencoded, multipart) cannot register screens.
    const ctype = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (ctype !== 'application/json') {
      res.writeHead(415, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
      return;
    }
    const contentLen = Number(req.headers['content-length']);
    if (Number.isFinite(contentLen) && contentLen > MAX_HELLO_BYTES) {
      res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
      return;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;

    await new Promise<void>((resolve) => {
      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        total += chunk.length;
        if (total > MAX_HELLO_BYTES) {
          aborted = true;
          resolve();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve());
      req.on('error', () => {
        aborted = true;
        resolve();
      });
    });

    if (aborted) {
      if (!res.writableEnded) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
      }
      return;
    }

    let raw: Record<string, unknown>;
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
      raw = parsed as Record<string, unknown>;
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
      return;
    }

    const screen = sanitizeTvScreenId(raw.screen);
    const clientId = typeof raw.clientId === 'string' ? raw.clientId.trim().slice(0, 64) : '';
    const width = clampDim(raw.width);
    const height = clampDim(raw.height);
    const headerUa = String(req.headers['user-agent'] ?? '').trim().slice(0, 200);
    const userAgent = typeof raw.userAgent === 'string' && raw.userAgent.trim() ? raw.userAgent.trim().slice(0, 200) : headerUa;
    const kioskVersion = typeof raw.kioskVersion === 'string' ? raw.kioskVersion.trim().slice(0, 32) : '';
    const nowIso = new Date().toISOString();
    const preview = raw.preview === true;
    const shown = parseShownScene(raw);

    // Kiosks say hello again every 45 s: only news is worth a log line and an update of the launcher.
    let changed = true;
    if (clientId) {
      for (const [sseRes, info] of this.sseClients.entries()) {
        if (info.clientId !== clientId) continue;
        const movedScreen = info.screen !== screen;
        changed =
          info.aliveAt === null ||
          movedScreen ||
          JSON.stringify(info.shown) !== JSON.stringify(shown) ||
          (width > 0 && info.width !== width) ||
          (height > 0 && info.height !== height);
        // Only kiosks that report their scene keep reporting; an older one says hello once and must not be dropped later.
        if (shown) info.aliveAt = Date.now();
        info.shown = shown;
        info.preview = info.preview || preview;
        info.screen = screen;
        if (width > 0) info.width = width;
        if (height > 0) info.height = height;
        if (userAgent) info.userAgent = userAgent;
        if (kioskVersion) info.kioskVersion = kioskVersion;
        info.lastSeen = nowIso;
        if (movedScreen) {
          try {
            sseRes.write(`event: config\ndata: ${JSON.stringify(filterTvConfigForScreen(this.d.getServedConfig(), screen))}\n\n`);
          } catch {
            // the close handler removes it
          }
        }
      }
    }

    this.recordSeenScreen({ screen, width, height, userAgent, kioskVersion, lastSeen: nowIso, preview });
    if (changed && !preview) {
      this.appendLog('info', 'screen_hello', {
        screen,
        size: width > 0 && height > 0 ? `${width}×${height}` : '—',
        version: kioskVersion || '—',
      });
      this.emitScreens();
    }
    this.sendJson(res, 'POST', { ok: true, screen, width, height });
  }

  private handleSse(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    const remote = (req.socket?.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
    const nowIso = new Date().toISOString();
    const screen = sanitizeTvScreenId(url.searchParams.get('screen'));
    const width = clampDim(url.searchParams.get('w') ?? url.searchParams.get('width'));
    const height = clampDim(url.searchParams.get('h') ?? url.searchParams.get('height'));
    const kioskVersion = String(url.searchParams.get('v') ?? url.searchParams.get('kioskVersion') ?? '')
      .trim()
      .slice(0, 32);
    const userAgent = String(req.headers['user-agent'] ?? '').trim().slice(0, 200);
    // Unguessable: a LAN page can only update the tab it owns via /api/tv-hello.
    const clientId = crypto.randomUUID();

    const info: SseClientInfo = {
      clientId,
      remote,
      screen,
      width,
      height,
      userAgent,
      kioskVersion,
      connectedAt: nowIso,
      lastSeen: nowIso,
      aliveAt: null,
      shown: undefined,
      preview: url.searchParams.get('p') === '1',
    };
    this.sseClients.set(res, info);
    this.recordSeenScreen(info);
    if (!info.preview) this.appendLog('info', 'client_connected', { remote, screen });
    this.emitStatus();
    this.emitScreens();

    const writeEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      writeEvent('welcome', { clientId, screen });
      // A screen still running an older kiosk (loaded before an app update; older kiosks send no build id at all)
      // reloads now instead of at 06:00, so new scenes, animations and switches reach it. Once per 10 min per screen.
      const clientBuild = String(url.searchParams.get('b') ?? '').trim().slice(0, 64);
      const serverBuild = this.kioskBuildId();
      if (serverBuild && clientBuild !== serverBuild) {
        const key = `${remote}|${screen}`;
        const last = this.kioskReloadSentAt.get(key) ?? 0;
        if (Date.now() - last > KIOSK_RELOAD_COOLDOWN_MS) {
          this.kioskReloadSentAt.set(key, Date.now());
          writeEvent('reload', { screen: '*' });
          this.appendLog('info', 'client_kiosk_reload', { remote, screen });
        }
      }
      writeEvent('status', this.buildStatusPayload());
      writeEvent('ping', {});
      const served = this.d.getServedConfig();
      writeEvent('config', filterTvConfigForScreen(served, screen));
      writeEvent('layout', this.d.getMapLayout());
      if (this.d.getSiteContent) {
        writeEvent('content', this.d.getSiteContent());
      }
      if (this.d.getActiveTournament) {
        writeEvent('tournament', this.d.getActiveTournament());
      }
      const activeAnn = resolveActiveAnnouncement(served.announcement, screen);
      if (activeAnn) {
        writeEvent('announce', activeAnn);
      }
    } catch {
      this.removeSseClient(res, true);
      return;
    }

    const cleanup = () => {
      this.removeSseClient(res, true);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  /** Build id of the served kiosk (KIOSK_BUILD inside dist/tv.js, see packages/kiosk/scripts/build.mjs); null = unknown. */
  kioskBuildId(): string | null {
    const distDir = this.d.kioskDistDir !== undefined ? this.d.kioskDistDir : resolveKioskDistDir();
    if (!distDir) return null;
    const file = path.join(distDir, 'tv.js');
    try {
      const st = fs.statSync(file);
      if (this.kioskBuildCache && this.kioskBuildCache.mtimeMs === st.mtimeMs && this.kioskBuildCache.file === file) {
        return this.kioskBuildCache.id;
      }
      const m = /KIOSK_BUILD\s*=\s*"([0-9a-f]{8,64})"/.exec(fs.readFileSync(file, 'utf8'));
      this.kioskBuildCache = { file, mtimeMs: st.mtimeMs, id: m ? m[1] : null };
      return this.kioskBuildCache.id;
    } catch {
      return null;
    }
  }

  private broadcastSse(event: string, data: unknown): void {
    this.broadcastPerScreen(event, () => data);
  }

  /** Sends each TV its own version of the data (built once per screen id). */
  private broadcastPerScreen(event: string, dataFor: (screen: string) => unknown): void {
    if (this.sseClients.size === 0) return;
    const frames = new Map<string, string>();
    let dropped = false;
    for (const [res, info] of [...this.sseClients.entries()]) {
      let frame = frames.get(info.screen);
      if (frame === undefined) {
        frame = `event: ${event}\ndata: ${JSON.stringify(dataFor(info.screen))}\n\n`;
        frames.set(info.screen, frame);
      }
      try {
        res.write(frame);
      } catch {
        if (this.removeSseClient(res, false)) dropped = true;
      }
    }
    if (dropped) {
      this.emitStatus();
      this.emitScreens();
    }
  }
}


const SCENE_ID_RE = /^[a-zA-Z0-9_-]{1,32}$/;

/** The scene a kiosk says it shows (ids and a known type only; it is shown in the launcher). */
function parseShownScene(raw: Record<string, unknown>): TvScreenStatus['shown'] {
  const sceneId = typeof raw.scene === 'string' && SCENE_ID_RE.test(raw.scene) ? raw.scene : '';
  const type = TV_SCENE_TYPES.find((t) => t === raw.sceneType) as TvSceneType | undefined;
  if (!sceneId || !type) return undefined;
  const emptySceneId = typeof raw.emptyScene === 'string' && SCENE_ID_RE.test(raw.emptyScene) ? raw.emptyScene : '';
  return { sceneId, type, ...(emptySceneId ? { emptySceneId } : {}) };
}

/** Resolves the directory containing built @vade/kiosk assets. */
export function resolveKioskDistDir(override?: string): string | null {
  const candidates = [
    ...(override ? [path.resolve(override)] : []),
    path.resolve(__dirname, 'kiosk'),
    path.resolve(__dirname, '../../packages/kiosk/dist'),
    path.resolve(__dirname, '../../out/kiosk'),
    path.resolve(__dirname, '../../../../packages/kiosk/dist'),
    path.resolve(process.cwd(), 'packages/kiosk/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'tv.html'))) {
      return dir;
    }
  }
  return null;
}

/**
 * Parses a single `Range: bytes=a-b` header against `size`. Returns `null` for no/unsupported
 * range (serve the whole file) and `'invalid'` for an unsatisfiable one (416).
 */
export function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return 'invalid';
  return { start, end };
}

/** Streams a verified media file with `nosniff`, immutable caching and single-range (video seek) support. */
function sendMediaFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  media: { filePath: string; contentType: string; size: number },
): void {
  const base = {
    'Content-Type': media.contentType,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
  };
  const range = parseByteRange(typeof req.headers.range === 'string' ? req.headers.range : undefined, media.size);
  if (range === 'invalid') {
    res.writeHead(416, { ...base, 'Content-Range': `bytes */${media.size}` });
    res.end();
    return;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : media.size - 1;
  res.writeHead(range ? 206 : 200, {
    ...base,
    'Content-Length': String(end - start + 1),
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${media.size}` } : {}),
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(media.filePath, { start, end });
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
