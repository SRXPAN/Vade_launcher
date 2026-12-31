import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, ipcMain, Menu, nativeTheme, shell, Tray } from 'electron';
import {
  deriveSiteContentUrl,
  deriveTvConfigUrl,
  forceTvScene,
  sanitizeAnnouncementTemplates,
  sanitizeMapLayout,
  isValidTvScreenId,
  type AppSettings,
  type LanInterface,
  type AuditAction,
  type DiagNotifyArgs,
  type DisplayPowerState,
  type PcRecord,
  type PcReservation,
  type RestartLauncherApp,
  type RulesConfig,
  type SiteContent,
  type ThemeMode,
  type Tournament,
  type TvDisplayConfig,
  type UiPalette,
} from '@vade/protocol';
import { app, dialog } from 'electron';
import { requiresOwnerForAction, RoleController } from '../shared/access';
import {
  IPC,
  type ActionOptions,
  type AgentUpdateRequest,
  type DeployExecRequest,
  type DeployFileRequest,
  type PcAction,
  type PcServiceNoteInput,
  type QueueStartRequest,
  type RelocateResult,
  type ScanHost,
  type SteamLoginRequest,
  type TvAnnounceRequest,
  type TvForceSceneRequest,
  type TvPreviewOptions,
  type TvScreenCommand,
  type TvScreenCommandResult,
  type TvScreenStatus,
} from '../shared/api';
import { executeTvAnnouncement } from './announce';
import { ActionRegistry } from './actionRegistry';
import { agentPackageAvailable, agentPackageDir, exportAgentPackage, exportAgentZip } from './agentPackage';
import { AgentUpdater, fileSource, readBundledSource, sha256OfFile } from './agentUpdater';
import { AuditStore } from './audit';
import { AutoBackupScheduler, exportBackupDialog, importBackupDialog } from './backup';
import { DeployManager } from './deploy';
import { exportDiagnosticsZip } from './diagnostics';
import { AdminDiscoveryListener } from './discovery';
import { ClubEventBus } from './eventBus';
import { AgentHub } from './hub';
import { appIcon } from './icon';
import { MaintenanceQueue } from './maintenanceQueue';
import { localIpv4 } from './scanner';
import { NetworkWatch, scanForPcs } from './network';
import { RelayHub } from './relayHub';
import { RelayStrangers } from './relayStrangers';
import { MapPublisher, mapPublishAuditDetails } from './mapPublisher';
import { MediaClient } from './mediaClient';
import { fetchPublishedConfigTexts, MediaUsageGuard } from './mediaUsageGuard';
import { WolScheduler } from './scheduler';
import { registerSiteContentIpc, createSiteContentIpcHandlers } from './siteContentIpc';
import { RulesEngine } from './rulesEngine';
import { RulesStore } from './rulesStore';
import { SiteContentPublisher, siteContentAuditDetails } from './siteContentPublisher';
import { SiteContentStore } from './siteContentStore';
import { SitePublisher } from './sitePublisher';
import { AdminStore } from './store';
import { TournamentManager } from './tournamentManager';
import { TournamentStore } from './tournamentStore';
import { TvPublisher } from './tvPublisher';
import { fetchRemoteTvScreens, mergeTvScreens } from './tvScreens';
import { TvServer } from './tvServer';
import { TvAssetImportError, TvStore } from './tvStore';
import { AppUpdater } from './updater';
import { L, localizeMessage, setMessageLanguage } from '../shared/l10n';

const DEV_URL = process.env.VADE_DEV_URL;
const ACTIONS: PcAction[] = ['wake', 'test', 'run', 'cancel', 'sleep', 'hibernate', 'shutdown', 'restart', 'cancel-power', 'clean-logins', 'sync-time'];

app.setName('Vade Launcher'); // userData = %APPDATA%\Vade Launcher
app.setAppUserModelId('ua.vade.launcher');
// The window is a local file:// page that embeds the LAN TV kiosk (http://127.0.0.1:<port>) in an iframe and shows
// banner images from http://<LAN IP>:<port>. Chromium's Local Network Access checks (Electron 45 / Chromium 156)
// treat those as local-network requests that need a permission an Electron file:// page cannot be granted, so the
// TV live preview stayed blank. The renderer only ever loads the app's own local content, so the checks are off.
app.commandLine.appendSwitch('disable-features', 'LocalNetworkAccessChecks,LocalNetworkAccessForSubframeNavigations');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let updateTrayMenu: () => void = () => undefined;
let isQuitting = false;
let trayHintShown = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--quit') || argv.includes('--updated')) {
      isQuitting = true;
      app.quit();
      return;
    }
    showWindow();
  });
  void app.whenReady().then(() => {
    try {
      start();
    } catch (err) {
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      try {
        const userDataDir = app.getPath('userData');
        fs.mkdirSync(userDataDir, { recursive: true });
        fs.writeFileSync(path.join(userDataDir, 'startup-error.log'), `[${new Date().toISOString()}] ${detail}\n`, 'utf8');
      } catch {
        // ignore log write failure
      }
      dialog.showErrorBox(L`Vade Launcher — помилка запуску`, detail);
      isQuitting = true;
      app.quit();
    }
  });
}

function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function applyAutostart(enabled: boolean): void {
  if (!app.isPackaged) return; // never register the dev electron.exe
  app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] });
}

function start(): void {
  Menu.setApplicationMenu(null);
  const store = new AdminStore(path.join(app.getPath('userData'), 'data'));
  setMessageLanguage(() => store.settings.ui.language ?? 'uk');
  nativeTheme.themeSource = store.settings.ui.theme;
  const audit = new AuditStore(path.join(store.dir, 'audit.json'));
  const operatorFile = path.join(store.dir, 'operator.json');
  const readOperatorName = (): string => {
    try {
      const parsed = JSON.parse(fs.readFileSync(operatorFile, 'utf8')) as { name?: unknown };
      return typeof parsed.name === 'string' ? parsed.name.trim().slice(0, 60) : '';
    } catch {
      return '';
    }
  };
  const saveOperatorName = (name: string) => {
    try {
      fs.writeFileSync(operatorFile, JSON.stringify({ name }, null, 2));
    } catch {
      // advisory
    }
  };
  const role = new RoleController({
    isPinEnabled: () => Boolean((store.settings.security.pinHash ?? '').trim()),
    verifyPin: (pin) => store.verifyPin(pin),
    getSessionMin: () => store.settings.security.ownerSessionMin,
    initialOperatorName: readOperatorName(),
    onOperatorNameSaved: saveOperatorName,
    onAudit: (action, details) => {
      audit.record({ role: 'owner', operatorName: role.state().operatorName, action, targets: [], details });
    },
  });
  const recordAudit = (action: AuditAction, targets: Array<string | number> = [], details?: string) => {
    const st = role.state();
    audit.record({ role: st.role, operatorName: st.operatorName, action, targets, details });
  };
  const tvStore = new TvStore(store.dir);
  let lastRemoteTvScreens: TvScreenStatus[] = [];
  const siteContentStore = new SiteContentStore(store.dir);
  const tournamentStore = new TournamentStore(store.dir);
  const rulesStore = new RulesStore(store.dir);
  const eventBus = new ClubEventBus();
  const mediaClient = new MediaClient({
    dataDir: store.dir,
    getSiteSettings: () => store.settings.site,
    userAgent: `VadeLauncher/${app.getVersion()}`,
  });
  const mediaGuard = new MediaUsageGuard({
    getLocalTvConfig: () => tvStore.getHydratedConfig(),
    getLocalSiteContent: () => siteContentStore.get(),
    fetchPublishedTexts: () =>
      fetchPublishedConfigTexts(store.settings.site.url, { userAgent: `VadeLauncher/${app.getVersion()}` }),
    cachedKeyForSha256: (sha) => mediaClient.cachedKeyForSha256(sha),
  });
  /** Backup link over the internet; connects only when some PC cannot be reached over the LAN. */
  const relayHub = new RelayHub({
    getConfig: () => ({ ...store.settings.relay, clubKey: store.settings.security.clubKey }),
    version: app.getVersion(),
    macs: () => store.pcs.map((p) => p.mac).filter(Boolean),
    hold: () => hub.relayHold(),
    absentTtlMs: (mac) => hub.relayAbsentTtlMs(mac),
  });
  const hub: AgentHub = new AgentHub(store, () => tournamentStore.getPublicActive(), { relay: relayHub });
  relayHub.on('join', (id) => hub.relayJoined(id));
  /** Agents on the relay must still get the new settings through the old connection. */
  const pushConfigThenRelay = (): void => {
    void Promise.race([hub.pushConfigAll(), new Promise((r) => setTimeout(r, 5000))]).then(() => relayHub.reconfigure());
  };
  /** Sends to the window while it exists: events keep coming from timers and sockets while the app is closing. */
  const sendToUi = (channel: string, payload: unknown): void => {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
  };
  /** A change of the TV config made by the program itself (not the TV editor): the editor rebases its draft on it. */
  const saveTvFromProgram = (cfg: TvDisplayConfig): TvDisplayConfig => {
    const saved = tvStore.save(cfg);
    sendToUi(IPC.tvConfigChanged, saved);
    return saved;
  };
  const pushTvScreens = (): void => {
    const merged = mergeTvScreens(tvServer.screens(), lastRemoteTvScreens, tvStore.getRefConfig().screens);
    sendToUi(IPC.tvScreensUpdate, merged);
    eventBus.observeTvScreens(merged);
  };
  const tvServer = new TvServer({
    getConfig: () => tvStore.getHydratedConfig(),
    getServedConfig: () => tvStore.getLocalServedConfig(),
    getServerSettings: () => tvStore.getRefConfig(),
    resolveAsset: (name) => tvStore.resolveAsset(name),
    resolveRemoteMedia: (key) => mediaClient.resolveCachedMedia(key),
    getPcs: () => store.pcs,
    getRuntime: (id) => hub.runtime(id),
    getMapLayout: () => store.mapLayout,
    getSiteContent: () => siteContentStore.get(),
    getActiveTournament: () => tournamentStore.getPublicActive(),
    getSiteUrl: () => store.settings.site.url,
    getLocalIps: () => localIpv4().map((x) => x.ip),
  });
  const backupStore = {
    get dir() {
      return store.dir;
    },
    get settings() {
      return store.settings;
    },
    get pcs() {
      return store.pcs;
    },
    get mapLayout() {
      return store.mapLayout;
    },
    settingsFile: store.settingsFile,
    pcsFile: store.pcsFile,
    mapFile: store.mapFile,
    reloadFromDisk: () => store.reloadFromDisk(),
    tvReloadFromDisk: () => {
      const cfg = tvStore.reloadFromDisk();
      void tvServer.reconfigure();
      sendToUi(IPC.tvConfigChanged, cfg);
    },
    siteContentReloadFromDisk: () => {
      siteContentStore.reloadFromDisk();
      tvServer.notifyContent();
    },
    tournamentsReloadFromDisk: () => {
      tournamentStore.reloadFromDisk();
      tvServer.notifyTournament();
      tvServer.notifyStatus();
      sendToUi(IPC.tournamentsChanged, tournamentStore.list());
    },
    rulesReloadFromDisk: () => {
      const cfg = rulesStore.reloadFromDisk();
      sendToUi(IPC.rulesConfigUpdate, cfg);
      sendToUi(IPC.rulesStatusUpdate, rulesEngine.status());
    },
  };
  const autoBackup = new AutoBackupScheduler(backupStore, app.getVersion(), (iso) => {
    store.setLastAutoBackupAt(iso);
  });
  const discovery = new AdminDiscoveryListener(store, hub);
  const netWatch = new NetworkWatch(store);
  netWatch.on('status', (s) => sendToUi(IPC.networkStatusUpdate, s));
  const strangers = new RelayStrangers({ relay: relayHub, macs: () => store.pcs.map((p) => p.mac).filter(Boolean), clubKey: () => store.settings.security.clubKey, clientName: `Vade Launcher ${app.getVersion()}` });
  strangers.on('change', (list) => sendToUi(IPC.relayStrangersUpdate, list));
  relayHub.on('status', (s) => {
    sendToUi(IPC.relayStatusUpdate, s);
    void strangers.refresh();
  });
  const queue = new MaintenanceQueue({
    pcs: () => store.pcs,
    runtime: (id) => hub.runtime(id),
    wake: (id, reason) => hub.wake(id, reason),
    startJob: (id, mode, force) => hub.startJob(id, mode, force),
    waitFor: (id, pred, ms, signal) => hub.waitFor(id, pred, ms, signal),
    log: (id, level, msg) => hub.adminLog(id, level, msg),
    isReserved: (id) => hub.isPcReserved(id),
  });
  const updater = new AgentUpdater({
    runtime: (id) => hub.runtime(id),
    localAddressOf: (id) => hub.localAddressOf(id),
    selfUpdate: (id, args) => hub.selfUpdate(id, args),
    waitFor: (id, pred, ms, signal) => hub.waitFor(id, pred, ms, signal),
    log: (id, level, msg) => hub.adminLog(id, level, msg),
  });
  const pickedSources = new Map<string, Awaited<ReturnType<typeof fileSource>>>();
  const deploy = new DeployManager({
    runtime: (id) => hub.runtime(id),
    localAddressOf: (id) => hub.localAddressOf(id),
    deployExec: (id, args) => hub.deployExec(id, args),
    deployFile: (id, args) => hub.deployFile(id, args),
    log: (id, level, msg) => hub.adminLog(id, level, msg),
  });
  const appUpdater = new AppUpdater(app.getVersion());
  const wol = new WolScheduler(store, hub, queue, path.join(store.dir, 'night-queue.json'));
  const site = new SitePublisher({
    getSettings: () => store.settings.site,
    getPcs: () => store.pcs,
    getRuntime: (id) => hub.runtime(id),
    getActiveTournament: () => tournamentStore.getPublicActive(),
    stateFile: path.join(store.dir, 'site-counter.json'),
    userAgent: `VadeLauncher/${app.getVersion()}`,
  });
  const tvPublisher = new TvPublisher({
    getSiteSettings: () => store.settings.site,
    getHydratedConfig: () => tvStore.getHydratedConfig(),
    getLocalMeta: () => ({ updatedAt: tvStore.getUpdatedAt(), autoPublish: tvStore.isAutoPublish() }),
    getActiveTournament: () => tournamentStore.getPublicActive(),
    uploadMedia: (bytes, hint) => mediaClient.uploadBuffer(bytes, hint),
    resolveLocalRefBytes: (ref) => tvStore.resolveLocalRefBytes(ref),
    userAgent: `VadeLauncher/${app.getVersion()}`,
    onPublish: (res, source) => {
      if (res.ok) mediaGuard.invalidate();
      const summary = res.ok
        ? `${source} · ${res.url ?? 'ok'}`
        : `${source} · ${res.errorCode ?? 'error'}${res.status ? ` ${res.status}` : ''}`;
      recordAudit('tv.publish', [], summary);
    },
  });
  const tournaments = new TournamentManager({
    store: tournamentStore,
    getTvConfig: () => tvStore.getRefConfig(),
    saveTvConfig: saveTvFromProgram,
    getPcs: () => store.pcs,
    getRuntime: (id) => hub.runtime(id),
    notifyPc: (pcId, args) => hub.diagNotify(pcId, args),
    onTvChanged: async () => {
      await tvServer.reconfigure();
      tvServer.notifyTournament();
      tvPublisher.notifyLocalChange();
      if (tvStore.isAutoPublish()) {
        tvPublisher.schedulePublish();
      }
    },
    onStatusChanged: () => {
      tvServer.notifyStatus();
      site.notifyChange();
    },
    onAudit: (action, targets, details) => recordAudit(action, targets, details),
  });
  tournaments.on('changed', (list) => {
    sendToUi(IPC.tournamentsChanged, list);
  });
  const mapPublisher = new MapPublisher({
    getSiteSettings: () => store.settings.site,
    getMapLayout: () => store.mapLayout,
    stateFile: path.join(store.dir, 'map-publish.json'),
    userAgent: `VadeLauncher/${app.getVersion()}`,
    // every attempt (auto and manual, success and failure) lands in the audit log
    onAttempt: (r) => recordAudit('map.publish', [], mapPublishAuditDetails(r)),
  });
  const siteContentPublisher = new SiteContentPublisher({
    getSiteSettings: () => store.settings.site,
    getContent: () => siteContentStore.get(),
    saveContent: (content) => siteContentStore.save(content),
    userAgent: `VadeLauncher/${app.getVersion()}`,
    getBaselinePulledAt: () => siteContentStore.getBaselinePulledAt(),
    setBaselinePulledAt: (iso) => siteContentStore.setBaselinePulledAt(iso),
    // every attempt (success and failure, with its error code) lands in the audit log
    onPublish: (res, note) => recordAudit('site.content_publish', [], siteContentAuditDetails(res, note)),
    onRollback: (res, id) => recordAudit('site.content_rollback', [], siteContentAuditDetails(res, `v${id}`)),
  });
  const actionRegistry = new ActionRegistry({
    getPcs: () => store.pcs,
    getRuntime: (id) => hub.runtime(id),
    getSettings: () => store.settings,
    wake: (id, reason) => hub.wake(id, reason),
    runAction: (act, ids) => hub.runAction(act, ids),
    startQueue: (req) => {
      if (queue.isRunning()) return { ok: false, error: L`Черга вже виконується` };
      const s = store.settings.schedule;
      const ok = queue.start({
        pcIds: req.pcIds,
        mode: req.mode === 'manual' ? 'manual' : 'test',
        concurrency: s.maxConcurrentUpdates,
        zoneOrder: s.zoneOrder,
        reason: 'правило автоматизації',
      });
      return ok ? { ok: true } : { ok: false, error: L`Черга вже виконується` };
    },
    setServiceNote: (pcId, note) => {
      const updated = store.setServiceNote(pcId, note);
      if (updated) {
        site.notifyChange();
        tvServer.notifyStatus();
        sendToUi(IPC.pcsChanged, store.pcs);
      }
    },
    diagScreenshot: (pcId) => hub.diagScreenshot(pcId),
    diagRestartLauncher: (pcId, appName) => hub.diagRestartLauncher(pcId, appName),
    displayPower: (pcId, state) => hub.displayPower(pcId, state),
    displayReload: (pcId) => hub.displayReload(pcId),
    getTvConfig: () => tvStore.getRefConfig(),
    saveTvConfig: (cfg) => {
      const saved = saveTvFromProgram(cfg);
      void tvServer.reconfigure();
      tvPublisher.notifyLocalChange();
      if (saved.autoPublish !== false) {
        tvPublisher.schedulePublish();
      }
      return saved;
    },
    ensureTvServer: async () => {
      const st = tvServer.status();
      if (st.running) return st;
      const cfg = tvStore.getRefConfig();
      if (!cfg.localServerEnabled) {
        cfg.localServerEnabled = true;
        saveTvFromProgram(cfg);
        await tvServer.reconfigure();
        return tvServer.status();
      }
      return tvServer.restart();
    },
    sendTvScreenCommand: (screenId, command) => tvServer.sendScreenCommand(screenId, command),
    publishTvConfig: () => tvPublisher.publish('auto'),
    emitAlert: (alert) => eventBus.emitAlert(alert),
    onAudit: (action, targets, details) => recordAudit(action, targets, details),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  });
  const rulesEngine = new RulesEngine({
    store: rulesStore,
    registry: actionRegistry,
    getPcs: () => store.pcs,
    getRuntime: (id) => hub.runtime(id),
    getClubHours: () => siteContentStore.get().hours,
    onAudit: (action, targets, details) => recordAudit(action, targets, details),
  });
  eventBus.on('event', (ev) => {
    void rulesEngine.handleEvent(ev);
  });
  eventBus.on('alert', (al) => sendToUi(IPC.rulesAlert, al));
  rulesEngine.on('config', (cfg) => sendToUi(IPC.rulesConfigUpdate, cfg));
  rulesEngine.on('status', (st) => sendToUi(IPC.rulesStatusUpdate, st));
  rulesEngine.on('logs', (logs) => sendToUi(IPC.rulesLogsUpdate, logs));
  const icon = appIcon(32);

  hub.on('runtimes', (r) => {
    sendToUi(IPC.runtimesUpdate, r);
    site.notifyChange();
    tvServer.notifyStatus();
    eventBus.observeRuntimes(store.pcs, (id) => hub.runtime(id), store.settings.alerts);
  });
  hub.on('logs', (b) => sendToUi(IPC.logsAppend, b));
  hub.on('pcsChanged', (pcs) => sendToUi(IPC.pcsChanged, pcs));
  hub.on('historyChanged', (h) => sendToUi(IPC.historyUpdate, h));
  audit.on('changed', (entries) => sendToUi(IPC.auditUpdate, entries));
  role.on('changed', (st) => sendToUi(IPC.roleChanged, st));
  site.on('status', (s) => sendToUi(IPC.siteUpdate, s));
  tvServer.on('status', (s) => sendToUi(IPC.tvServerUpdate, s));
  tvServer.on('logs', (logs) => sendToUi(IPC.tvServerLogsUpdate, logs));
  tvServer.on('screens', pushTvScreens);
  const tvOfflineWatchTimer = setInterval(() => {
    eventBus.observeTvScreens(mergeTvScreens(tvServer.screens(), lastRemoteTvScreens, tvStore.getRefConfig().screens));
  }, 60_000);
  tvOfflineWatchTimer.unref();
  tvPublisher.on('status', (s) => sendToUi(IPC.tvPublishUpdate, s));
  mapPublisher.on('status', (st) => sendToUi(IPC.mapPublishUpdate, st));
  siteContentPublisher.on('status', (s) => sendToUi(IPC.siteContentStatusUpdate, s));
  queue.on('status', (s) => sendToUi(IPC.queueUpdate, s));
  updater.on('status', (s) => sendToUi(IPC.agentUpdateUpdate, s));
  deploy.on('status', (s) => sendToUi(IPC.deployUpdate, s));
  appUpdater.on('state', (s) => sendToUi(IPC.appUpdateChanged, s));

  /* ---------------- IPC ---------------- */
  ipcMain.handle(IPC.appInfo, () => ({
    version: app.getVersion(),
    dataDir: store.dir,
    localIps: localIpv4().map((x) => x.ip),
    agentPackageAvailable: agentPackageAvailable(),
  }));
  let rendererHasDraft = false;
  ipcMain.handle(IPC.draftState, (_e, dirty: boolean) => {
    rendererHasDraft = dirty === true;
  });
  ipcMain.handle(IPC.settingsGet, () => store.settings);
  ipcMain.handle(IPC.settingsSave, (_e, next: AppSettings) => {
    role.requireOwner('settings.edit');
    const prev = store.settings;
    // The time of the last automatic backup is written by the scheduler, never by the settings editor.
    const saved = store.saveSettings({ ...next, backup: { ...next.backup, lastAutoBackupAt: prev.backup.lastAutoBackupAt } });
    if (prev.ui.autostart !== saved.ui.autostart) applyAutostart(saved.ui.autostart);
    if (prev.ui.language !== saved.ui.language) updateTrayMenu();
    if (prev.ui.theme !== saved.ui.theme) nativeTheme.themeSource = saved.ui.theme;
    hub.sync();
    pushConfigThenRelay();
    discovery.reconfigure();
    netWatch.check();
    // Only site settings changes force a new request; other edits must not spend the daily budget.
    if (JSON.stringify(prev.site) !== JSON.stringify(saved.site)) {
      site.reconfigure();
      tvPublisher.onSiteSettingsChanged(prev.site, saved.site);
      if (!deriveSiteContentUrl(saved.site.url)) siteContentPublisher.resetRemote();
      else void siteContentPublisher.checkRemote();
      if (!deriveTvConfigUrl(saved.site.url)) lastRemoteTvScreens = [];
    }
    if (prev.site.url !== saved.site.url || prev.site.token !== saved.site.token || prev.site.enabled !== saved.site.enabled) {
      mapPublisher.schedulePublish();
    }
    if (JSON.stringify(prev.backup) !== JSON.stringify(saved.backup)) autoBackup.reconfigure();
    if (prev.security.ownerSessionMin !== saved.security.ownerSessionMin) role.syncPinConfig();
    recordAudit('settings.save');
    return saved;
  });
  ipcMain.handle(IPC.uiSetTheme, (_e, theme: ThemeMode) => {
    const saved = store.setThemeOnly(theme);
    nativeTheme.themeSource = saved.ui.theme;
    return saved;
  });
  ipcMain.handle(IPC.uiSetPalette, (_e, palette: UiPalette | null) => store.setPaletteOnly(palette));
  ipcMain.handle(IPC.uiSetNavLabels, (_e, labels: Record<string, string> | null) => store.setNavLabelsOnly(labels));
  ipcMain.handle(IPC.uiSetSectionGuides, (_e, guides: Record<string, string> | null) => store.setSectionGuidesOnly(guides));
  ipcMain.handle(IPC.settingsRegenKey, () => {
    role.requireOwner('settings.edit');
    const saved = store.regenerateKey();
    hub.sync();
    relayHub.reconfigure();
    recordAudit('settings.regen_key');
    return saved;
  });
  ipcMain.handle(IPC.pinSet, (_e, currentPin: string | undefined, newPin: string | null) => {
    if (role.state().pinEnabled) role.requireOwner('settings.edit');
    const res = store.setPin(currentPin, newPin);
    if (res.ok) {
      role.syncPinConfig();
      recordAudit('settings.pin_change', [], newPin == null ? 'disabled' : 'updated');
    }
    return res;
  });
  ipcMain.handle(IPC.pinVerify, (_e, pin: string) => store.verifyPin(String(pin ?? '')));
  ipcMain.handle(IPC.roleGet, () => role.state());
  ipcMain.handle(IPC.roleUnlock, (_e, pin: string) => role.unlock(String(pin ?? '')));
  ipcMain.handle(IPC.roleLock, () => role.lock('manual'));
  ipcMain.handle(IPC.roleSetOperator, (_e, name: string) => role.setOperatorName(String(name ?? '')));
  ipcMain.handle(IPC.auditList, () => audit.list());
  ipcMain.handle(IPC.auditLog, (_e, action: AuditAction, targets: string[], details?: string) => {
    recordAudit(action, Array.isArray(targets) ? targets : [], details);
  });
  ipcMain.handle(IPC.pcsList, () => store.pcs);
  ipcMain.handle(IPC.pcsSave, (_e, pc: PcRecord, originalId: number | null) => {
    role.requireOwner('pc.edit');
    const r = store.savePc(pc, originalId);
    if (!r.ok) return r;
    hub.sync();
    void strangers.refresh();
    void hub.pushConfig(Number(pc.id)).catch(() => undefined);
    site.notifyChange();
    tvServer.notifyStatus();
    recordAudit('pc.save', [Number(pc.id)], originalId == null ? 'created' : 'updated');
    return { ok: true, pcs: store.pcs };
  });
  ipcMain.handle(IPC.pcsDelete, (_e, ids: number[]) => {
    role.requireOwner('pc.edit');
    const numIds = ids.map(Number);
    store.deletePcs(numIds);
    hub.sync();
    site.notifyChange();
    tvServer.notifyStatus();
    recordAudit('pc.delete', numIds);
    return store.pcs;
  });
  ipcMain.handle(IPC.pcSetReservation, (_e, pcId: number, reservation: PcReservation | null) => {
    const id = Number(pcId);
    const updated = store.setReservation(id, reservation);
    if (updated) {
      site.notifyChange();
      tvServer.notifyStatus();
      win?.webContents.send(IPC.pcsChanged, store.pcs);
      recordAudit('pc.save', [id], reservation ? `reserved ${reservation.from}` : 'reservation cleared');
    }
    return store.pcs;
  });
  ipcMain.handle(IPC.pcSetServiceNote, (_e, pcId: number, note: PcServiceNoteInput | null) => {
    const id = Number(pcId);
    const prev = store.pcs.find((p) => p.id === id);
    const prevOut = Boolean(prev?.serviceNote?.outOfService);
    const st = role.state();
    const normalizedInput =
      note == null
        ? null
        : {
            outOfService: Boolean(note.outOfService),
            text: String(note.text ?? ''),
            author: note.author?.trim() || st.operatorName || undefined,
          };
    const updated = store.setServiceNote(id, normalizedInput);
    if (updated) {
      site.notifyChange();
      tvServer.notifyStatus();
      win?.webContents.send(IPC.pcsChanged, store.pcs);
      if (normalizedInput == null) recordAudit('pc.note_set', [id], 'cleared');
      else if (!prevOut && normalizedInput.outOfService) recordAudit('pc.repair_set', [id], normalizedInput.text);
      else if (prevOut && !normalizedInput.outOfService) recordAudit('pc.repair_clear', [id], normalizedInput.text);
      else recordAudit('pc.note_set', [id], normalizedInput.text);
    }
    return store.pcs;
  });
  ipcMain.handle(IPC.mapGet, () => store.mapLayout);
  ipcMain.handle(IPC.mapSave, (_e, layout: unknown) => {
    role.requireOwner('map.edit');
    const saved = store.saveMapLayout(layout);
    tvServer.notifyLayout();
    recordAudit('map.save');
    mapPublisher.schedulePublish();
    return saved;
  });
  ipcMain.handle(IPC.mapPublish, () => {
    role.requireOwner('map.edit');
    // audited by mapPublisher.onAttempt
    return mapPublisher.publish();
  });
  ipcMain.handle(IPC.mapPublishStatus, () => mapPublisher.status());
  registerSiteContentIpc(
    ipcMain,
    createSiteContentIpcHandlers({
      requireOwner: (feature) => role.requireOwner(feature),
      recordAudit,
      store: siteContentStore,
      publisher: siteContentPublisher,
      onContentChanged: () => tvServer.notifyContent(),
    }),
  );
  ipcMain.handle(IPC.mapExport, async (_e, layout: unknown) => {
    if (!win) return { ok: false };
    try {
      const clean = sanitizeMapLayout(layout);
      const r = await dialog.showSaveDialog(win, {
        title: L`Експортувати карту клубу`,
        defaultPath: 'map_layout.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (r.canceled || !r.filePath) return { ok: false };
      fs.writeFileSync(r.filePath, JSON.stringify(clean, null, 2), 'utf8');
      return { ok: true, path: r.filePath };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.mapImport, async () => {
    if (!win) return { ok: false };
    try {
      const r = await dialog.showOpenDialog(win, {
        title: L`Імпортувати карту клубу`,
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (r.canceled || !r.filePaths[0]) return { ok: false };
      const raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8').replace(/^\uFEFF/, '')) as unknown;
      const layout = sanitizeMapLayout(raw);
      return { ok: true, layout };
    } catch (e) {
      return { ok: false, error: L`Некоректний файл карти: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
  ipcMain.handle(IPC.runtimesGet, () => hub.runtimes());
  ipcMain.handle(IPC.historyList, () => store.listHistory());
  ipcMain.handle(IPC.actionRun, async (_e, action: PcAction, ids: number[], opts?: ActionOptions) => {
    if (!ACTIONS.includes(action)) throw new Error(L`Невідома дія ${action}`);
    const numIds = (ids ?? []).map(Number);
    const st = role.state();
    const occupiedCount = numIds.filter((id) => hub.runtime(id).status?.occupancy === 'occupied').length;
    if (requiresOwnerForAction({ pinEnabled: st.pinEnabled, role: st.role, action, occupiedCount, force: opts?.force === true })) {
      role.requireOwner('power.occupied');
    }
    const res = await hub.runAction(action, numIds, { force: opts?.force === true });
    const actionMap: Partial<Record<PcAction, AuditAction>> = {
      wake: 'pc.wol',
      shutdown: 'pc.shutdown',
      restart: 'pc.restart',
      sleep: 'pc.sleep',
      hibernate: 'pc.hibernate',
      'cancel-power': 'pc.cancel_power',
      test: 'pc.maintenance',
      run: 'pc.maintenance',
      cancel: 'pc.maintenance_cancel',
      'clean-logins': 'pc.clean',
      'sync-time': 'pc.sync_time',
    };
    const auditAct = actionMap[action];
    if (auditAct) recordAudit(auditAct, numIds, opts?.force ? 'force' : undefined);
    return res;
  });
  ipcMain.handle(IPC.queueStatus, () => queue.status());
  ipcMain.handle(IPC.queueStart, (_e, req: QueueStartRequest) => {
    if (queue.isRunning()) return { ok: false, error: L`Черга вже виконується` };
    const s = store.settings.schedule;
    const pcIds = (req.pcIds ?? []).map(Number);
    const ok = queue.start({
      pcIds,
      mode: req.mode === 'manual' ? 'manual' : 'test',
      concurrency: s.maxConcurrentUpdates,
      zoneOrder: s.zoneOrder,
      reason: 'запуск адміністратора',
    });
    if (ok) recordAudit('queue.start', pcIds, req.mode);
    return ok ? { ok } : { ok, error: L`Черга вже виконується` };
  });
  ipcMain.handle(IPC.queueCancel, () => {
    queue.cancel();
    recordAudit('queue.cancel');
  });
  ipcMain.handle(IPC.agentBundled, () => readBundledSource(agentPackageDir()).catch(() => null));
  ipcMain.handle(IPC.agentPick, async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, {
      title: L`Виберіть VadeAgent.exe`,
      properties: ['openFile'],
      filters: [{ name: 'VadeAgent', extensions: ['exe'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const src = await fileSource(r.filePaths[0]);
    pickedSources.set(src.path, src);
    return src;
  });
  ipcMain.handle(IPC.agentUpdateStart, async (_e, req: AgentUpdateRequest) => {
    try {
      role.requireOwner('agent.update');
      const src = req.source === 'bundled' ? await readBundledSource(agentPackageDir()) : pickedSources.get(req.source);
      if (!src) return { ok: false, error: L`Файл агента не знайдено` };
      const ids = (req.pcIds ?? []).map(Number);
      await updater.start(ids, src, req.includeSameVersion === true);
      recordAudit('agent.update', ids, src.version);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.agentUpdateCancel, () => updater.cancel());
  ipcMain.handle(IPC.agentUpdateStatus, () => updater.status());
  ipcMain.handle(IPC.siteStatus, () => site.status());
  ipcMain.handle(IPC.siteTest, (_e, url: string, token: string) => site.test(String(url ?? ''), String(token ?? '')));
  ipcMain.handle(IPC.logsGet, (_e, id: number) => hub.getLogs(Number(id)));
  ipcMain.handle(IPC.steamLogin, async (_e, req: SteamLoginRequest) => {
    const res = await hub.steamLogin(req);
    recordAudit('pc.steam_login', req.pcIds, req.user);
    return res;
  });
  // The network this PC is in: the saved club subnet, or the new one after a router / provider change.
  ipcMain.handle(IPC.scan, async (e) => (await scanForPcs(store, { onProgress: (p) => e.sender.send(IPC.scanProgress, p) })).hosts);
  ipcMain.handle(IPC.networkStatus, () => netWatch.check());
  ipcMain.handle(IPC.relayStatus, () => relayHub.status());
  ipcMain.handle(IPC.relayStrangers, () => strangers.list());
  /** The club subnet + broadcast in the settings become the network this PC is in now. */
  const adoptNetwork = (lan: LanInterface): AppSettings => {
    const prev = store.settings.network;
    const saved = store.saveSettings({ ...store.settings, network: { ...prev, subnet: lan.cidr, broadcast: lan.broadcast } });
    hub.sync();
    void hub.pushConfigAll();
    discovery.reconfigure();
    recordAudit('settings.save', [], `network ${prev.subnet} -> ${lan.cidr}`);
    netWatch.check();
    return saved;
  };
  ipcMain.handle(IPC.networkAdopt, () => {
    try {
      role.requireOwner('settings.edit');
      const lan = netWatch.status().suggestion;
      if (!lan) return { ok: false, error: L`Цей ПК уже в мережі клубу з налаштувань` };
      return { ok: true, settings: adoptNetwork(lan) };
    } catch (e) {
      return { ok: false, error: localizeMessage(e instanceof Error ? e.message : String(e)) };
    }
  });
  ipcMain.handle(IPC.relocatePcs, async (e, hosts?: ScanHost[]): Promise<RelocateResult> => {
    const empty = { scanned: [], devices: 0, moves: [], unchanged: [], notFound: [], blocked: [], pcs: store.pcs };
    try {
      role.requireOwner('pc.edit');
      const before = netWatch.status();
      const found = await scanForPcs(store, {
        hosts: Array.isArray(hosts) ? hosts : undefined,
        lans: before.lans,
        onProgress: (p) => e.sender.send(IPC.scanProgress, p),
      });
      const { moves, blocked } = found.plan;
      if (moves.length > 0 && !store.setIps(moves)) return { ...empty, ok: false, error: L`IP не оновлено: дві адреси збіглися, перевірте список ПК` };
      // The PCs answer in this PC's new network: the settings follow it (WoL broadcast, scans, agents' config).
      if (before.changed && before.suggestion && found.plan.found.length > 0) adoptNetwork(before.suggestion);
      for (const m of moves) hub.adminLog(m.id, 'info', `IP оновлено за MAC ${m.mac}: ${m.from} → ${m.to}`);
      if (moves.length > 0) {
        hub.sync();
        sendToUi(IPC.pcsChanged, store.pcs);
        site.notifyChange();
        tvServer.notifyStatus();
        recordAudit('pc.save', moves.map((m) => m.id), `IP by MAC: ${moves.map((m) => `#${m.id} ${m.from}->${m.to}`).join(', ')}`);
      }
      const moved = new Set(moves.map((m) => m.id));
      const stuck = new Set(blocked.map((b) => b.id));
      const seen = new Set(found.plan.found);
      netWatch.check();
      return {
        ok: true,
        scanned: found.scanned,
        devices: found.hosts.filter((h) => !h.self).length,
        moves,
        unchanged: found.plan.found.filter((id) => !moved.has(id) && !stuck.has(id)),
        notFound: store.pcs.filter((p) => !seen.has(p.id)).map((p) => p.id),
        blocked,
        pcs: store.pcs,
      };
    } catch (err) {
      return { ...empty, ok: false, error: localizeMessage(err instanceof Error ? err.message : String(err)) };
    }
  });
  ipcMain.handle(IPC.exportAgent, () => (win ? exportAgentPackage(win, store) : { ok: false }));
  ipcMain.handle(IPC.exportAgentZip, () => (win ? exportAgentZip(win, store) : { ok: false }));
  ipcMain.handle(IPC.gamesList, (_e, pcIds: number[]) => hub.listGames((pcIds ?? []).map(Number)));
  ipcMain.handle(IPC.gamesUninstall, async (_e, pcId: number, appId: number, libraryPath: string) => {
    const r = await hub.uninstallGame(Number(pcId), Number(appId), String(libraryPath ?? ''));
    if (r.ok) recordAudit('games.uninstall', [Number(pcId)], String(appId));
    return r;
  });
  ipcMain.handle(IPC.gamesInstall, async (_e, pcId: number, appId: number, libraryPath?: string) => {
    const lib = typeof libraryPath === 'string' && libraryPath ? libraryPath : undefined;
    const r = await hub.installGame(Number(pcId), Number(appId), lib);
    if (r.ok) recordAudit('games.install', [Number(pcId)], lib ? `${appId} -> ${lib}` : String(appId));
    return r;
  });
  ipcMain.handle(IPC.gamesMove, async (_e, pcId: number, appId: number, fromLibrary: string, toLibrary: string, force?: boolean) => {
    const from = String(fromLibrary ?? '');
    const to = String(toLibrary ?? '');
    const r = await hub.moveGame(Number(pcId), Number(appId), from, to, force === true);
    if (r.ok) recordAudit('games.move', [Number(pcId)], `${appId}: ${from} -> ${to}`);
    return r;
  });
  ipcMain.handle(IPC.diagProcesses, (_e, pcId: number) => hub.diagProcesses(Number(pcId)));
  ipcMain.handle(IPC.diagKillProcess, async (_e, pcId: number, pid: number) => {
    const id = Number(pcId);
    const res = await hub.diagKillProcess(id, Number(pid));
    if (res.ok) recordAudit('diag.kill', [id], `PID ${pid}`);
    return res;
  });
  ipcMain.handle(IPC.diagRestartExplorer, async (_e, pcId: number) => {
    const id = Number(pcId);
    const res = await hub.diagRestartExplorer(id);
    if (res.ok) recordAudit('diag.restart_explorer', [id]);
    return res;
  });
  ipcMain.handle(IPC.diagScreenshot, async (_e, pcId: number) => {
    const id = Number(pcId);
    const res = await hub.diagScreenshot(id);
    recordAudit('diag.screenshot', [id]);
    return res;
  });
  ipcMain.handle(IPC.diagNotify, async (_e, pcId: number, args: DiagNotifyArgs) => {
    const id = Number(pcId);
    const res = await hub.diagNotify(id, args);
    if (res.ok) recordAudit('diag.notify', [id], String(args?.message ?? '').slice(0, 80));
    return res;
  });
  ipcMain.handle(IPC.diagRestoreRefreshRate, async (_e, pcId: number, targetHz: number) => {
    const id = Number(pcId);
    const hz = Number(targetHz);
    const res = await hub.diagRestoreRefreshRate(id, hz);
    if (res.ok) recordAudit('diag.restore_hz', [id], `${hz} Hz`);
    return res;
  });
  ipcMain.handle(IPC.diagRestartLauncher, async (_e, pcId: number, launcherApp: RestartLauncherApp) => {
    const id = Number(pcId);
    const res = await hub.diagRestartLauncher(id, launcherApp);
    if (res.ok) recordAudit('diag.restart_launcher', [id], launcherApp);
    return res;
  });
  ipcMain.handle(IPC.diagExportZip, (_e, pcId?: number) =>
    win
      ? exportDiagnosticsZip(
          win,
          {
            appVersion: app.getVersion(),
            settings: store.settings,
            pcs: store.pcs,
            history: store.listHistory(),
            runtimes: hub.runtimes(),
            localIps: localIpv4().map((x) => x.ip),
            getLogs: (id) => hub.getLogs(id),
            collectAgentBundle: (id) => hub.collectDiagBundle(id),
          },
          pcId != null ? Number(pcId) : undefined,
        )
      : { ok: false },
  );
  ipcMain.handle(IPC.backupExport, async () => {
    if (!win) return { ok: false };
    try {
      role.requireOwner('backup');
      const r = await exportBackupDialog(win, backupStore, app.getVersion());
      if (r.ok) recordAudit('backup.export', [], r.path);
      return r;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.backupImport, async () => {
    if (!win) return { ok: false };
    try {
      role.requireOwner('backup');
      const r = await importBackupDialog(win, backupStore);
      if (r.ok) {
        hub.sync();
        pushConfigThenRelay();
        discovery.reconfigure();
        netWatch.check();
        site.reconfigure();
        autoBackup.reconfigure();
        role.syncPinConfig();
        nativeTheme.themeSource = store.settings.ui.theme;
        tvServer.notifyStatus();
        tvServer.notifyLayout();
        tvPublisher.notifyLocalChange();
        if (!deriveTvConfigUrl(store.settings.site.url)) {
          tvPublisher.cancelPending();
          tvPublisher.resetRemote();
        } else {
          if (!tvStore.isAutoPublish()) {
            tvPublisher.cancelPending();
          } else {
            tvPublisher.schedulePublish();
          }
          void tvPublisher.checkRemote();
        }
        mapPublisher.schedulePublish();
        sendToUi(IPC.pcsChanged, store.pcs);
        recordAudit('backup.import', [], r.path);
        return { ...r, settings: store.settings, pcs: store.pcs };
      }
      return r;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.backupPickDir, async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, {
      title: L`Папка для автобекапів`,
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle(IPC.backupRunNow, async () => {
    try {
      role.requireOwner('backup');
      const r = await autoBackup.runNow();
      if (r.ok && r.path) recordAudit('backup.export', [], r.path);
      return r;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.backupStatus, () => autoBackup.status());
  ipcMain.handle(IPC.tvConfigGet, () => tvStore.getHydratedConfig());
  ipcMain.handle(IPC.tvConfigSave, async (_e, cfg: TvDisplayConfig) => {
    role.requireOwner('tv.edit');
    const prevCfg = tvStore.getRefConfig();
    const prevEnabled = prevCfg.localServerEnabled;
    const saved = tvStore.saveDraft(cfg);
    await tvServer.reconfigure();
    tvPublisher.notifyLocalChange();
    if (saved.autoPublish !== false) {
      tvPublisher.schedulePublish();
    } else {
      tvPublisher.cancelPending();
    }
    const prevAssigns = new Map(prevCfg.screens.map((s) => [s.id, s.sceneId]));
    let changedAssigns = 0;
    for (const s of saved.screens) {
      if (prevAssigns.get(s.id) !== s.sceneId) changedAssigns++;
    }
    for (const [id] of prevAssigns) {
      if (!saved.screens.some((s) => s.id === id)) changedAssigns++;
    }
    recordAudit(
      'tv.save',
      [],
      `${saved.slides.filter((s) => s.enabled).length} slides, ${saved.qrCards.filter((c) => c.enabled).length} QR, ${saved.scenes.length} scenes, ${changedAssigns} screen assigns changed`,
    );
    if (prevEnabled !== saved.localServerEnabled) {
      recordAudit('tv.server_toggle', [], saved.localServerEnabled ? 'enabled' : 'disabled');
    }
    pushTvScreens();
    return saved;
  });
  ipcMain.handle(IPC.tvServerStatus, () => tvServer.status());
  ipcMain.handle(IPC.tvServerRestart, async () => {
    role.requireOwner('tv.edit');
    const st = await tvServer.restart();
    recordAudit('tv.server_restart', [], st.running ? `port ${st.port}` : (st.error ?? 'stopped'));
    return st;
  });
  ipcMain.handle(IPC.tvServerLogs, () => tvServer.logs());
  ipcMain.handle(IPC.tvScreensList, async (_e, includeRemote = true) => {
    const cfgScreens = tvStore.getRefConfig().screens;
    const lanScreens = tvServer.screens();
    const remoteRes = includeRemote
      ? await fetchRemoteTvScreens(store.settings.site, `VadeLauncher/${app.getVersion()}`)
      : { screens: lastRemoteTvScreens };
    if (includeRemote && !remoteRes.error) {
      lastRemoteTvScreens = remoteRes.screens;
    }
    return {
      screens: mergeTvScreens(lanScreens, remoteRes.screens, cfgScreens),
      ...(remoteRes.error ? { remoteError: remoteRes.error } : {}),
    };
  });
  ipcMain.handle(IPC.tvScreenCommand, (_e, screenId: string, command: TvScreenCommand, opts?: { durationMs?: number; name?: string }) => {
    role.requireOwner('tv.edit');
    const cmd: TvScreenCommand = command === 'identify' ? 'identify' : 'reload';
    if (!isValidTvScreenId(screenId)) {
      return { ok: false, delivered: 0, code: 'invalid_screen_id', error: 'invalid_screen_id' } satisfies TvScreenCommandResult;
    }
    const cleanId = screenId.trim();
    const configured = tvStore.getRefConfig().screens.find((s) => s.id === cleanId);
    // The launcher sends the label it shows for this TV ("Телевізор 2" when it has no name yet), so the TV shows
    // the same caption; the saved name wins when the renderer sends none.
    const label = typeof opts?.name === 'string' ? opts.name.trim().slice(0, 60) : '';
    const res = tvServer.sendScreenCommand(cleanId, cmd, {
      durationMs: opts?.durationMs,
      name: label || configured?.name,
    });
    recordAudit('tv.screen_command', [cleanId], `${cmd}${res.ok ? ` (${res.delivered} tab)` : ' (offline)'}`);
    return res;
  });
  ipcMain.handle(IPC.tvForceScene, async (_e, req: TvForceSceneRequest) => {
    role.requireOwner('tv.edit');
    const screenId = String(req?.screenId ?? '').trim();
    const sceneId = typeof req?.sceneId === 'string' ? req.sceneId : null;
    if (!isValidTvScreenId(screenId)) return { ok: false };
    const minutes = req?.minutes == null || !Number.isFinite(Number(req.minutes)) ? null : Number(req.minutes);
    const cfg = tvStore.getRefConfig();
    if (!forceTvScene(cfg, screenId, sceneId, minutes)) return { ok: false };
    const saved = saveTvFromProgram(cfg);
    await tvServer.reconfigure();
    tvPublisher.notifyLocalChange();
    if (tvStore.isAutoPublish()) tvPublisher.schedulePublish();
    pushTvScreens();
    recordAudit('tv.force_scene', [screenId], sceneId === null ? 'cleared' : `${sceneId}${minutes === null ? '' : ` ${minutes} min`}`);
    return { ok: true, config: saved };
  });
  ipcMain.handle(IPC.tvPublish, async () => {
    role.requireOwner('tv.edit');
    return tvPublisher.publish('manual');
  });
  ipcMain.handle(IPC.tvPublishStatus, () => tvPublisher.status());
  ipcMain.handle(IPC.tvCheckRemote, () => tvPublisher.checkRemote());
  ipcMain.handle(IPC.tvOpenPreview, async (_e, opts?: string | TvPreviewOptions) => {
    const st = tvServer.status();
    if (!st.running) {
      // error is a code; the renderer shows the translated server status
      return { ok: false, error: st.error ?? 'not_running' };
    }
    const base = st.urls[0] ?? `http://127.0.0.1:${st.port}/`;
    const parsedOpts: TvPreviewOptions = typeof opts === 'string' ? { sceneId: opts } : (opts ?? {});
    const params = new URLSearchParams();
    if (parsedOpts.screenId && /^[a-zA-Z0-9-]{1,32}$/.test(parsedOpts.screenId.trim())) {
      params.set('screen', parsedOpts.screenId.trim());
    }
    if (parsedOpts.sceneId && /^[a-zA-Z0-9_-]{1,32}$/.test(parsedOpts.sceneId.trim())) {
      params.set('scene', parsedOpts.sceneId.trim());
    }
    if (parsedOpts.at && Number.isFinite(Date.parse(parsedOpts.at))) {
      params.set('at', new Date(Date.parse(parsedOpts.at)).toISOString());
    }
    const qs = params.toString();
    const url = qs ? `${base}${base.endsWith('/') ? '' : '/'}?${qs}` : base;
    await shell.openExternal(url);
    return { ok: true, url };
  });
  ipcMain.handle(IPC.tvPickVideo, async () => {
    role.requireOwner('tv.edit');
    if (!win) return { canceled: true };
    const r = await dialog.showOpenDialog(win, {
      title: L`Виберіть відео-банер (MP4 / WebM)`,
      properties: ['openFile'],
      filters: [{ name: 'Video (MP4, WebM)', extensions: ['mp4', 'webm'] }],
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    try {
      const imported = tvStore.importLocalVideoFile(r.filePaths[0]);
      recordAudit('tv.video_import', [imported.ref.slice('/tv-assets/'.length)], `${imported.size} B`);
      return { canceled: false, ref: imported.ref };
    } catch (e) {
      // Stable codes only (translated in the renderer as tv.videoErr.*); no raw paths or messages.
      return { canceled: false, errorCode: e instanceof TvAssetImportError ? e.code : 'read_failed' };
    }
  });
  ipcMain.handle(IPC.tvAnnounce, async (_e, req: TvAnnounceRequest) => {
    const res = await executeTvAnnouncement(req, {
      getConfig: () => tvStore.getRefConfig(),
      saveConfig: saveTvFromProgram,
      getPcs: () => store.pcs,
      getRuntime: (id) => hub.runtime(id),
      notifyPc: (pcId, args) => hub.diagNotify(pcId, args),
      pushSseAnnouncement: (ann) => tvServer.notifyAnnouncement(ann),
      scheduleSitePublish: () => {
        tvPublisher.notifyLocalChange();
        if (deriveTvConfigUrl(store.settings.site.url)) {
          void tvPublisher.publish('auto');
        }
      },
      onAudit: (action, targets, details) => recordAudit(action, targets, details),
    });
    return res;
  });
  ipcMain.handle(IPC.tvAnnounceClear, () => {
    const saved = saveTvFromProgram({ ...tvStore.getRefConfig(), announcement: null });
    tvServer.notifyAnnouncement(null);
    tvPublisher.notifyLocalChange();
    if (deriveTvConfigUrl(store.settings.site.url)) {
      void tvPublisher.publish('auto');
    }
    recordAudit('tv.announce', ['*'], 'cleared');
    return { ok: true, config: saved };
  });
  ipcMain.handle(IPC.tvSaveAnnounceTemplates, (_e, templates: string[]) => {
    return saveTvFromProgram({ ...tvStore.getRefConfig(), announcementTemplates: sanitizeAnnouncementTemplates(templates) });
  });
  ipcMain.handle(IPC.displayOpen, async (_e, pcId: number, url: string) => {
    const id = Number(pcId);
    const cleanUrl = String(url ?? '').trim();
    const res = await hub.displayOpen(id, cleanUrl);
    if (res.ok) recordAudit('display.open', [id], cleanUrl);
    return res;
  });
  ipcMain.handle(IPC.displayReload, async (_e, pcId: number) => {
    const id = Number(pcId);
    const res = await hub.displayReload(id);
    if (res.ok) recordAudit('display.reload', [id]);
    return res;
  });
  ipcMain.handle(IPC.displayPower, async (_e, pcId: number, state: DisplayPowerState) => {
    const id = Number(pcId);
    const powerState: DisplayPowerState = state === 'off' ? 'off' : 'on';
    const res = await hub.displayPower(id, powerState);
    if (res.ok) recordAudit('display.power', [id], `${powerState} (${res.method ?? 'unknown'})`);
    return res;
  });
  ipcMain.handle(IPC.rulesGet, () => rulesEngine.getConfig());
  ipcMain.handle(IPC.rulesSave, (_e, cfg: RulesConfig) => {
    role.requireOwner('rules.edit');
    return rulesEngine.saveConfig(cfg);
  });
  ipcMain.handle(IPC.rulesSetStopped, (_e, stopped: boolean) => {
    const nextStopped = Boolean(stopped);
    if (!nextStopped) role.requireOwner('rules.edit');
    return rulesEngine.setStopped(nextStopped);
  });
  ipcMain.handle(IPC.rulesSetDryRun, (_e, dryRun: boolean) => {
    role.requireOwner('rules.edit');
    return rulesEngine.setDryRun(Boolean(dryRun));
  });
  ipcMain.handle(IPC.rulesRunNow, (_e, ruleId: string, dryRun?: boolean) => {
    role.requireOwner('rules.edit');
    return rulesEngine.runRuleNow(String(ruleId ?? ''), { dryRun: dryRun === true });
  });
  ipcMain.handle(IPC.rulesLogs, () => rulesEngine.getLogs());
  ipcMain.handle(IPC.rulesClearLogs, () => {
    role.requireOwner('rules.edit');
    return rulesEngine.clearLogs();
  });
  ipcMain.handle(IPC.rulesStatus, () => rulesEngine.status());
  ipcMain.handle(IPC.tournamentsList, () => tournaments.list());
  ipcMain.handle(IPC.tournamentsSave, (_e, t: Tournament) => tournaments.save(t));
  ipcMain.handle(IPC.tournamentsDelete, (_e, id: string) => tournaments.remove(String(id ?? '')));
  ipcMain.handle(IPC.tournamentsStart, (_e, id: string) => tournaments.start(String(id ?? '')));
  ipcMain.handle(IPC.tournamentsFinish, (_e, id: string) => tournaments.finish(String(id ?? '')));
  ipcMain.handle(IPC.mediaList, () => mediaClient.list());
  ipcMain.handle(IPC.mediaUploadPick, async () => {
    role.requireOwner('media.manage');
    if (!win) return { canceled: true, results: [] };
    const r = await dialog.showOpenDialog(win, {
      title: L`Завантажити медіа в R2`,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Media (WebP, JPEG, PNG, MP4, WebM)', extensions: ['webp', 'jpg', 'jpeg', 'png', 'mp4', 'webm'] }],
    });
    if (r.canceled || r.filePaths.length === 0) {
      return { canceled: true, results: [] };
    }
    const results = [];
    for (const fp of r.filePaths) {
      const up = await mediaClient.uploadFile(fp);
      results.push(up);
      if (up.ok && up.item) {
        recordAudit('media.upload', [up.item.key], up.deduplicated ? 'deduplicated' : `${up.item.size} B`);
      }
    }
    return { canceled: false, results };
  });
  ipcMain.handle(IPC.mediaDelete, async (_e, key: string) => {
    role.requireOwner('media.manage');
    // Usage is checked here, not only in the renderer: local + published configs + hash cache.
    const res = await mediaGuard.guardedDelete(String(key ?? ''), (k) => mediaClient.delete(k));
    if (res.ok && res.deleted) {
      recordAudit('media.delete', [res.deleted]);
    }
    return res;
  });
  ipcMain.handle(IPC.mediaUsedKeys, async () => {
    const usage = await mediaGuard.usedKeys();
    return usage.ok ? { ok: true, keys: [...usage.keys] } : usage;
  });
  ipcMain.handle(IPC.deployPickFile, async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, {
      title: L`Виберіть файл для роздачі на ПК`,
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const filePath = r.filePaths[0];
    return {
      path: filePath,
      name: path.basename(filePath),
      size: fs.statSync(filePath).size,
      sha256: await sha256OfFile(filePath),
    };
  });
  ipcMain.handle(IPC.deployExecStart, async (_e, req: DeployExecRequest) => {
    try {
      if (role.state().pinEnabled && role.state().role !== 'owner') {
        if (req.pin?.trim()) {
          const u = role.unlock(req.pin);
          if (!u.ok) return { ok: false, error: u.error ?? L`Невірний PIN-код адміністратора` };
        } else {
          role.requireOwner('deploy');
        }
      }
      const ids = (req.pcIds ?? []).map(Number);
      await deploy.startExec(ids, {
        shell: req.shell === 'cmd' ? 'cmd' : 'powershell',
        script: String(req.script ?? ''),
        timeoutSec: Number(req.timeoutSec) || 60,
      });
      recordAudit('deploy.exec', ids, req.shell);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.deployFileStart, async (_e, req: DeployFileRequest) => {
    try {
      if (role.state().pinEnabled && role.state().role !== 'owner') {
        if (req.pin?.trim()) {
          const u = role.unlock(req.pin);
          if (!u.ok) return { ok: false, error: u.error ?? L`Невірний PIN-код адміністратора` };
        } else {
          role.requireOwner('deploy');
        }
      }
      const ids = (req.pcIds ?? []).map(Number);
      await deploy.startFile(ids, String(req.localPath ?? ''), String(req.targetPath ?? ''));
      recordAudit('deploy.file', ids, req.targetPath);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.deployCancel, () => deploy.cancel());
  ipcMain.handle(IPC.deployStatus, () => deploy.status());
  ipcMain.handle(IPC.appUpdateStatus, () => appUpdater.state);
  ipcMain.handle(IPC.appUpdateCheck, () => appUpdater.checkForUpdates());
  ipcMain.handle(IPC.openData, async () => {
    await shell.openPath(store.dir);
  });

  /* ---------------- window ---------------- */
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'Vade Launcher',
    icon,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#313338' : '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!DEV_URL || !url.startsWith(DEV_URL)) e.preventDefault();
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win?.webContents.toggleDevTools();
    if (input.type === 'keyDown' && input.key === 'F5' && win) {
      if (rendererHasDraft) {
        const pick = dialog.showMessageBoxSync(win, {
          type: 'warning',
          message: L`Є незбережені зміни. Перезавантажити вікно і втратити їх?`,
          buttons: [L`Залишитися`, L`Перезавантажити`],
          defaultId: 0,
          cancelId: 0,
        });
        if (pick !== 1) return;
      }
      rendererHasDraft = false;
      win.webContents.reload();
    }
  });
  win.on('close', (e) => {
    if (isQuitting || !store.settings.ui.closeToTray) return;
    e.preventDefault();
    win?.hide();
    if (!trayHintShown && tray) {
      trayHintShown = true;
      tray.displayBalloon({
        title: L`Vade Launcher працює у фоні`,
        content: L`Нічний Wake-on-LAN і моніторинг активні. Вихід — через меню значка в треї.`,
        iconType: 'info',
      });
    }
  });
  win.on('session-end', () => {
    isQuitting = true;
  });
  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win?.show();
  });
  if (DEV_URL) void win.loadURL(DEV_URL);
  else void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  let cleanedUp = false;
  const cleanupAll = () => {
    isQuitting = true;
    if (cleanedUp) return;
    cleanedUp = true;
    if (tray) {
      try {
        tray.destroy();
      } catch {
        // ignore
      }
      tray = null;
    }
    discovery.stop();
    netWatch.stop();
    wol.stop();
    rulesEngine.stop();
    clearInterval(tvOfflineWatchTimer);
    site.stop();
    tvPublisher.stop();
    mapPublisher.stop();
    tournaments.dispose();
    void tvServer.stop();
    autoBackup.stop();
    role.stop();
    queue.cancel();
    updater.cancel();
    void updater.server.stop();
    deploy.stop();
    appUpdater.stop();
    hub.stopAll();
    relayHub.stop();
  };

  ipcMain.handle(IPC.appUpdateInstall, () => appUpdater.quitAndInstall(cleanupAll));

  /* ---------------- tray ---------------- */
  tray = new Tray(appIcon(16));
  tray.setToolTip('Vade Launcher');
  updateTrayMenu = () =>
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: L`Відкрити Vade Launcher`, click: showWindow },
        { type: 'separator' },
        {
          label: L`Вийти (нічний WoL зупиниться)`,
          click: () => {
            cleanupAll();
            app.quit();
          },
        },
      ]),
    );
  updateTrayMenu();
  tray.on('click', showWindow);

  hub.sync();
  discovery.start();
  netWatch.start();
  wol.start();
  rulesEngine.start();
  site.start();
  tvPublisher.startRemotePolling();
  autoBackup.start();
  void tvServer.start();
  applyAutostart(store.settings.ui.autostart);
  appUpdater.startAutoCheck();

  app.on('before-quit', () => {
    cleanupAll();
  });
  app.on('will-quit', () => {
    cleanupAll();
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
    process.on(sig, () => {
      cleanupAll();
      app.quit();
    });
  }
  app.on('window-all-closed', () => {
    if (isQuitting || !store.settings.ui.closeToTray) app.quit();
  });
}
