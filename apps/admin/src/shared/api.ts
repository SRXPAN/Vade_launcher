/** Contract between the renderer (window.vade) and the Electron main process. */
import type {
  AdminRole,
  AppSettings,
  AuditAction,
  AuditEntry,
  DeployExecResult,
  DeployFileResult,
  DeployShell,
  DiagActionResult,
  DiagNotifyArgs,
  DiagProcess,
  DiagScreenshotResult,
  DisplayActionResult,
  DisplayPowerState,
  DisplayStatusResult,
  GamesInstallResult,
  GamesUninstallResult,
  InstalledSteamGame,
  JobHistoryEntry,
  JobMode,
  LogLine,
  MapLayout,
  MediaItem,
  PcRecord,
  PcReservation,
  PcRuntime,
  RestartLauncherApp,
  RuleRunLogEntry,
  RulesConfig,
  RulesEngineStatus,
  SiteContent,
  SteamLoginResult,
  ThemeMode,
  Tournament,
  TvAnnouncementOverlay,
  TvAnnouncementSeverity,
  TvAnnouncementText,
  TvDisplayConfig,
} from '@vade/protocol';

export type PcAction =
  | 'wake'
  | 'test'
  | 'run'
  | 'cancel'
  | 'sleep'
  | 'hibernate'
  | 'shutdown'
  | 'restart'
  | 'cancel-power'
  | 'clean-logins'
  | 'sync-time';

export interface ActionResult {
  pcId: number;
  ok: boolean;
  message: string;
  /** e.g. "occupied": the agent refused because a player is on the PC */
  code?: string;
}

export interface ActionOptions {
  /** Start maintenance even if a player is on the PC */
  force?: boolean;
}

export type SiteEvent = 'change' | 'heartbeat' | 'test';

export interface SiteAttempt {
  at: string;
  event: SiteEvent;
  ok: boolean;
  status?: number;
  error?: string;
  ms: number;
}

export interface SiteStatus {
  enabled: boolean;
  /** UTC day the counter belongs to (Cloudflare limits reset at 00:00 UTC) */
  day: string;
  sentToday: number;
  dailyLimit: number;
  limitReached: boolean;
  lastAttempt: SiteAttempt | null;
  lastOkAt: string | null;
  history: SiteAttempt[];
}

export type QueueItemStateUi = 'queued' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled';

export interface QueueCountsUi {
  running: number;
  queued: number;
  done: number;
  failed: number;
  skipped: number;
  cancelled: number;
}

export interface QueueItemUi {
  pcId: number;
  state: QueueItemStateUi;
  message?: string;
}

/** Maintenance queue (bandwidth control) */
export interface QueueRunStatus {
  active: boolean;
  reason: string;
  mode: JobMode;
  concurrency: number;
  startedAt: string;
  finishedAt?: string;
  counts: QueueCountsUi;
  items: QueueItemUi[];
}

export interface QueueStartRequest {
  pcIds: number[];
  /** test = PCs stay on afterwards, manual = do the configured after-action */
  mode: 'test' | 'manual';
}

export interface AgentSource {
  path: string;
  version: string;
  sha256: string;
  size: number;
  /** Shipped with the admin app */
  bundled: boolean;
}

export interface AgentUpdateStatus {
  version: string;
  active: boolean;
  startedAt: string;
  finishedAt?: string;
  port: number;
  counts: QueueCountsUi;
  items: QueueItemUi[];
}

export interface AgentUpdateRequest {
  pcIds: number[];
  /** "bundled" or the path returned by pickAgentFile() */
  source: 'bundled' | string;
  includeSameVersion: boolean;
}

export interface SiteTestResult {
  ok: boolean;
  status?: number;
  statusText?: string;
  error?: string;
  ms: number;
}

export interface UiLogLine extends LogLine {
  /** Line produced by the admin app itself (WoL sent, link lost, ...) */
  admin?: boolean;
}

export interface LogBatch {
  pcId: number;
  lines: UiLogLine[];
}

export interface ScanHost {
  ip: string;
  mac: string | null;
  alive: boolean;
  agent: boolean;
  self: boolean;
}

export interface ScanProgress {
  done: number;
  total: number;
}

export interface SteamLoginRequest {
  pcIds: number[];
  user: string;
  password: string;
  guardCode?: string;
}

export interface SteamLoginReply {
  pcId: number;
  ok: boolean;
  result?: SteamLoginResult;
  error?: string;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  localIps: string[];
  agentPackageAvailable: boolean;
}

export type SavePcResult = { ok: true; pcs: PcRecord[] } | { ok: false; errors: string[] };

export interface PcGamesResult {
  pcId: number;
  ok: boolean;
  games: InstalledSteamGame[];
  error?: string;
}

export interface PickedDeployFile {
  path: string;
  name: string;
  size: number;
  sha256: string;
}

export interface DeployExecRequest {
  pcIds: number[];
  shell: DeployShell;
  script: string;
  timeoutSec: number;
  pin?: string;
}

export interface DeployFileRequest {
  pcIds: number[];
  localPath: string;
  targetPath: string;
  pin?: string;
}

export interface DeployItemStatus {
  pcId: number;
  state: QueueItemStateUi;
  message?: string;
  exec?: DeployExecResult;
  file?: DeployFileResult;
}

export interface DeployRunStatus {
  kind: 'exec' | 'file';
  title: string;
  active: boolean;
  startedAt: string;
  finishedAt?: string;
  counts: QueueCountsUi;
  items: DeployItemStatus[];
}

export type AppUpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'not-available' | 'error';

export interface AppUpdateState {
  phase: AppUpdatePhase;
  currentVersion: string;
  availableVersion?: string;
  percent?: number;
  message?: string;
}

export interface RoleState {
  pinEnabled: boolean;
  role: AdminRole;
  unlockedUntil: number | null;
  ownerSessionMin: number;
  operatorName: string;
}

export interface PcServiceNoteInput {
  outOfService: boolean;
  text: string;
  author?: string;
}

export interface TvAnnounceRequest {
  text: TvAnnouncementText;
  durationMin: number;
  screens?: string[];
  severity?: TvAnnouncementSeverity;
  notifyPcs?: boolean;
  confirmOccupied?: boolean;
}

export interface TvAnnounceResult {
  ok: boolean;
  needsConfirmOccupied?: boolean;
  occupiedPcIds?: number[];
  announcement?: TvAnnouncementOverlay | null;
  notifiedCount?: number;
  config?: TvDisplayConfig;
  error?: string;
}

export interface BackupImportResult {
  ok: boolean;
  path?: string;
  preBackupDir?: string;
  settings?: AppSettings;
  pcs?: PcRecord[];
  error?: string;
}

export interface BackupStatus {
  autoEnabled: boolean;
  dir: string;
  keepCount: number;
  lastAutoBackupAt: string | null;
  lastError: string | null;
}

export type TvServerLogLevel = 'info' | 'warn' | 'error';

export type TvServerLogEvent =
  | 'start'
  | 'stop'
  | 'restart'
  | 'error'
  | 'retry'
  | 'client_connect'
  | 'client_disconnect'
  | 'screen_hello'
  | 'screen_command';

export interface TvServerLogEntry {
  id: number;
  ts: string;
  level: TvServerLogLevel;
  event: TvServerLogEvent;
  message: string;
}

export interface TvServerStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  urls: string[];
  clients: number;
  error: string | null;
  retryAttempt: number;
  nextRetryAt: string | null;
  retryDelaySec: number | null;
}

export type TvScreenCommand = 'reload' | 'identify';

export interface TvScreenStatus {
  id: string;
  name?: string;
  sceneId: string;
  source: 'lan' | 'site' | 'both' | 'config';
  online: boolean;
  tabCount: number;
  width: number;
  height: number;
  userAgent?: string;
  kioskVersion?: string;
  lastSeen: string | null;
}

export interface TvScreenCommandResult {
  ok: boolean;
  delivered: number;
  error?: string;
}

export interface TvScreensListResult {
  screens: TvScreenStatus[];
  remoteError?: string;
}

export interface TvPublishResult {
  ok: boolean;
  url?: string;
  status?: number;
  error?: string;
  ms: number;
  bytes?: number;
}

export type TvRemoteSyncState = 'unknown' | 'synced' | 'outdated' | 'unreachable';

export interface TvRemoteStatus {
  state: TvRemoteSyncState;
  checkedAt: string | null;
  localUpdatedAt: number;
  remoteUpdatedAt: number | null;
  status?: number;
  error?: string;
}

export interface TvPublishStatus {
  lastPublishAt: string | null;
  lastResult: TvPublishResult | null;
  pending: boolean;
  nextRetryAt: string | null;
  retryAttempt: number;
  remote: TvRemoteStatus;
}

export interface TvPreviewOptions {
  sceneId?: string;
  screenId?: string;
  at?: string;
}

export interface TvPickVideoResult {
  canceled: boolean;
  ref?: string;
  error?: string;
}

export interface MapPublishResult {
  ok: boolean;
  url?: string;
  status?: number;
  error?: string;
  ms: number;
  bytes?: number;
}

export interface MapPublishStatus {
  lastPublishAt: string | null;
  lastResult: MapPublishResult | null;
  pending: boolean;
}

export interface SiteContentVersion {
  id: number;
  createdAt: number;
  note: string;
  bytes: number;
}

export interface SiteContentPublishResult {
  ok: boolean;
  url?: string;
  status?: number;
  updatedAt?: number;
  bytes?: number;
  error?: string;
  ms: number;
}

export interface SiteContentPullResult {
  ok: boolean;
  content?: SiteContent;
  updatedAt?: number | null;
  hasDefaults?: boolean;
  hasRemote?: boolean;
  error?: string;
  ms: number;
}

export interface SiteContentVersionsResult {
  ok: boolean;
  versions: SiteContentVersion[];
  status?: number;
  error?: string;
  ms: number;
}

export interface SiteContentRollbackResult {
  ok: boolean;
  rolledBackTo?: number;
  updatedAt?: number;
  bytes?: number;
  status?: number;
  error?: string;
  ms: number;
}

export type SiteContentSyncState = 'unknown' | 'synced' | 'outdated' | 'unreachable';

export interface SiteContentStatus {
  busy: boolean;
  syncState: SiteContentSyncState;
  checkedAt: string | null;
  lastPullAt: string | null;
  lastPublishAt: string | null;
  lastResult: SiteContentPublishResult | null;
  remoteUpdatedAt: number | null;
  lastError: string | null;
}

export interface MediaUploadResult {
  ok: boolean;
  deduplicated?: boolean;
  item?: MediaItem;
  status?: number;
  error?: string;
  ms: number;
}

export interface MediaListResult {
  ok: boolean;
  items: MediaItem[];
  status?: number;
  error?: string;
  ms: number;
}

export interface MediaDeleteResult {
  ok: boolean;
  deleted?: string;
  status?: number;
  error?: string;
  ms: number;
}

export interface MediaPickUploadSummary {
  canceled: boolean;
  results: MediaUploadResult[];
}

export interface RuleAlertUi {
  id: string;
  ts: string;
  level: 'info' | 'warn' | 'crit';
  title: string;
  message: string;
  ruleId?: string;
}

export interface VadeApi {
  getAppInfo(): Promise<AppInfo>;
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
  setTheme(theme: ThemeMode): Promise<AppSettings>;
  regenerateClubKey(): Promise<AppSettings>;
  setPin(currentPin: string | undefined, newPin: string | null): Promise<{ ok: boolean; settings?: AppSettings; error?: string }>;
  verifyPin(pin: string): Promise<boolean>;
  getRoleState(): Promise<RoleState>;
  unlockOwner(pin: string): Promise<{ ok: boolean; state: RoleState; error?: string }>;
  lockOwner(): Promise<RoleState>;
  setOperatorName(name: string): Promise<RoleState>;
  onRoleChanged(cb: (s: RoleState) => void): () => void;
  listAudit(): Promise<AuditEntry[]>;
  recordAudit(action: AuditAction, targets: string[], details?: string): Promise<void>;
  onAuditChanged(cb: (entries: AuditEntry[]) => void): () => void;
  listPcs(): Promise<PcRecord[]>;
  savePc(pc: PcRecord, originalId: number | null): Promise<SavePcResult>;
  deletePcs(ids: number[]): Promise<PcRecord[]>;
  setPcServiceNote(pcId: number, note: PcServiceNoteInput | null): Promise<PcRecord[]>;
  setPcReservation(pcId: number, reservation: PcReservation | null): Promise<PcRecord[]>;
  /** Club floor map (map_layout.json) */
  getMapLayout(): Promise<MapLayout>;
  /** Normalises and saves the map; returns what was written */
  saveMapLayout(layout: MapLayout): Promise<MapLayout>;
  exportMapLayout(layout: MapLayout): Promise<{ ok: boolean; path?: string; error?: string }>;
  importMapLayout(): Promise<{ ok: boolean; layout?: MapLayout; error?: string }>;
  publishMapLayout(): Promise<MapPublishResult>;
  getMapPublishStatus(): Promise<MapPublishStatus>;
  onMapPublishStatus(cb: (s: MapPublishStatus) => void): () => void;
  siteContentGet(): Promise<SiteContent>;
  siteContentSave(content: SiteContent): Promise<SiteContent>;
  siteContentPull(): Promise<SiteContentPullResult>;
  siteContentPublish(note?: string): Promise<SiteContentPublishResult>;
  siteContentVersions(): Promise<SiteContentVersionsResult>;
  siteContentRollback(id: number): Promise<SiteContentRollbackResult>;
  siteContentCheckRemote(): Promise<SiteContentStatus>;
  siteContentStatus(): Promise<SiteContentStatus>;
  onSiteContentStatus(cb: (s: SiteContentStatus) => void): () => void;
  mediaList(): Promise<MediaListResult>;
  mediaUploadPick(): Promise<MediaPickUploadSummary>;
  mediaDelete(key: string): Promise<MediaDeleteResult>;
  getRuntimes(): Promise<PcRuntime[]>;
  runAction(action: PcAction, pcIds: number[], opts?: ActionOptions): Promise<ActionResult[]>;
  getLogs(pcId: number): Promise<UiLogLine[]>;
  steamLogin(req: SteamLoginRequest): Promise<SteamLoginReply[]>;
  scan(): Promise<ScanHost[]>;
  exportAgentPackage(): Promise<{ ok: boolean; path?: string; error?: string }>;
  exportAgentZip(): Promise<{ ok: boolean; path?: string; error?: string }>;
  openDataDir(): Promise<void>;
  getSiteStatus(): Promise<SiteStatus>;
  /** Sends the current payload to url/token (may be unsaved values) and reports the HTTP result */
  testSite(url: string, token: string): Promise<SiteTestResult>;
  onSiteStatus(cb: (s: SiteStatus) => void): () => void;
  getQueueStatus(): Promise<QueueRunStatus | null>;
  startQueue(req: QueueStartRequest): Promise<{ ok: boolean; error?: string }>;
  cancelQueue(): Promise<void>;
  onQueueStatus(cb: (s: QueueRunStatus | null) => void): () => void;
  getBundledAgent(): Promise<AgentSource | null>;
  pickAgentFile(): Promise<AgentSource | null>;
  startAgentUpdate(req: AgentUpdateRequest): Promise<{ ok: boolean; error?: string }>;
  cancelAgentUpdate(): Promise<void>;
  getAgentUpdateStatus(): Promise<AgentUpdateStatus | null>;
  onAgentUpdateStatus(cb: (s: AgentUpdateStatus | null) => void): () => void;
  listGames(pcIds: number[]): Promise<PcGamesResult[]>;
  uninstallGame(pcId: number, appId: number, libraryPath: string): Promise<GamesUninstallResult>;
  installGame(pcId: number, appId: number, libraryPath?: string): Promise<GamesInstallResult>;
  diagProcesses(pcId: number): Promise<DiagProcess[]>;
  diagKillProcess(pcId: number, pid: number): Promise<DiagActionResult>;
  diagRestartExplorer(pcId: number): Promise<DiagActionResult>;
  diagScreenshot(pcId: number): Promise<DiagScreenshotResult>;
  diagNotify(pcId: number, args: DiagNotifyArgs): Promise<DiagActionResult>;
  diagRestoreRefreshRate(pcId: number, targetHz: number): Promise<DiagActionResult>;
  diagRestartLauncher(pcId: number, app: RestartLauncherApp): Promise<DiagActionResult>;
  exportDiagnosticsZip(pcId?: number): Promise<{ ok: boolean; path?: string; error?: string }>;
  exportBackup(): Promise<{ ok: boolean; path?: string; error?: string }>;
  importBackup(): Promise<BackupImportResult>;
  pickBackupDir(): Promise<string | null>;
  runAutoBackupNow(): Promise<{ ok: boolean; path?: string; error?: string }>;
  getBackupStatus(): Promise<BackupStatus>;
  getTvConfig(): Promise<TvDisplayConfig>;
  saveTvConfig(cfg: TvDisplayConfig): Promise<TvDisplayConfig>;
  getTvServerStatus(): Promise<TvServerStatus>;
  restartTvServer(): Promise<TvServerStatus>;
  getTvServerLogs(): Promise<TvServerLogEntry[]>;
  listTvScreens(includeRemote?: boolean): Promise<TvScreensListResult>;
  sendTvScreenCommand(screenId: string, command: TvScreenCommand, opts?: { durationMs?: number }): Promise<TvScreenCommandResult>;
  onTvServerStatus(cb: (s: TvServerStatus) => void): () => void;
  onTvServerLogs(cb: (logs: TvServerLogEntry[]) => void): () => void;
  onTvScreens(cb: (screens: TvScreenStatus[]) => void): () => void;
  publishTvConfig(): Promise<TvPublishResult>;
  getTvPublishStatus(): Promise<TvPublishStatus>;
  onTvPublishStatus(cb: (s: TvPublishStatus) => void): () => void;
  checkTvRemote(): Promise<TvRemoteStatus>;
  openTvPreview(opts?: string | TvPreviewOptions): Promise<{ ok: boolean; url?: string; error?: string }>;
  pickTvVideoSlide(): Promise<TvPickVideoResult>;
  tvAnnounce(req: TvAnnounceRequest): Promise<TvAnnounceResult>;
  tvAnnounceClear(): Promise<{ ok: boolean; config?: TvDisplayConfig }>;
  tvSaveAnnouncementTemplates(templates: string[]): Promise<TvDisplayConfig>;
  onTvConfigChanged(cb: (cfg: TvDisplayConfig) => void): () => void;
  displayOpen(pcId: number, url: string): Promise<DisplayActionResult>;
  displayReload(pcId: number): Promise<DisplayActionResult>;
  displayPower(pcId: number, state: DisplayPowerState): Promise<DisplayActionResult>;
  displayStatus(pcId: number): Promise<DisplayStatusResult>;
  getRulesConfig(): Promise<RulesConfig>;
  saveRulesConfig(cfg: RulesConfig): Promise<RulesConfig>;
  setRulesStopped(stopped: boolean): Promise<RulesConfig>;
  setRulesDryRun(dryRun: boolean): Promise<RulesConfig>;
  runRuleNow(ruleId: string, dryRun?: boolean): Promise<RuleRunLogEntry>;
  getRulesLogs(): Promise<RuleRunLogEntry[]>;
  clearRulesLogs(): Promise<RuleRunLogEntry[]>;
  getRulesStatus(): Promise<RulesEngineStatus>;
  onRulesConfigChanged(cb: (cfg: RulesConfig) => void): () => void;
  onRulesStatusChanged(cb: (st: RulesEngineStatus) => void): () => void;
  onRulesLogsChanged(cb: (logs: RuleRunLogEntry[]) => void): () => void;
  onRulesAlert(cb: (alert: RuleAlertUi) => void): () => void;
  listTournaments(): Promise<Tournament[]>;
  saveTournament(t: Tournament): Promise<{ ok: boolean; tournaments: Tournament[]; tournament?: Tournament; error?: string }>;
  deleteTournament(id: string): Promise<Tournament[]>;
  startTournament(id: string): Promise<{ ok: boolean; tournaments: Tournament[]; error?: string }>;
  finishTournament(id: string): Promise<{ ok: boolean; tournaments: Tournament[]; error?: string }>;
  onTournamentsChanged(cb: (tournaments: Tournament[]) => void): () => void;
  pickDeployFile(): Promise<PickedDeployFile | null>;
  startDeployExec(req: DeployExecRequest): Promise<{ ok: boolean; error?: string }>;
  startDeployFile(req: DeployFileRequest): Promise<{ ok: boolean; error?: string }>;
  cancelDeploy(): Promise<void>;
  getDeployStatus(): Promise<DeployRunStatus | null>;
  onDeployStatus(cb: (s: DeployRunStatus | null) => void): () => void;
  getAppUpdateStatus(): Promise<AppUpdateState>;
  checkAppUpdates(): Promise<AppUpdateState>;
  installAppUpdate(): Promise<{ ok: boolean; error?: string }>;
  onAppUpdateStatus(cb: (s: AppUpdateState) => void): () => void;
  onRuntimes(cb: (runtimes: PcRuntime[]) => void): () => void;
  onLogs(cb: (batches: LogBatch[]) => void): () => void;
  onScanProgress(cb: (p: ScanProgress) => void): () => void;
  onPcsChanged(cb: (pcs: PcRecord[]) => void): () => void;
  listHistory(): Promise<JobHistoryEntry[]>;
  onHistoryChanged(cb: (entries: JobHistoryEntry[]) => void): () => void;
}

export const IPC = {
  appInfo: 'app:info',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  uiSetTheme: 'ui:set-theme',
  settingsRegenKey: 'settings:regen-key',
  pinSet: 'security:pin-set',
  pinVerify: 'security:pin-verify',
  roleGet: 'role:get',
  roleUnlock: 'role:unlock',
  roleLock: 'role:lock',
  roleSetOperator: 'role:set-operator',
  auditList: 'audit:list',
  auditLog: 'audit:log',
  pcsList: 'pcs:list',
  pcsSave: 'pcs:save',
  pcsDelete: 'pcs:delete',
  pcSetServiceNote: 'pcs:set-service-note',
  pcSetReservation: 'pcs:set-reservation',
  mapGet: 'map:get',
  mapSave: 'map:save',
  mapExport: 'map:export',
  mapImport: 'map:import',
  mapPublish: 'map:publish',
  mapPublishStatus: 'map:publish-status',
  siteContentGet: 'site:content-get',
  siteContentSave: 'site:content-save',
  siteContentPull: 'site:content-pull',
  siteContentPublish: 'site:content-publish',
  siteContentVersions: 'site:content-versions',
  siteContentRollback: 'site:content-rollback',
  siteContentCheckRemote: 'site:content-check-remote',
  siteContentStatus: 'site:content-status',
  mediaList: 'media:list',
  mediaUploadPick: 'media:upload-pick',
  mediaDelete: 'media:delete',
  runtimesGet: 'rt:get',
  actionRun: 'action:run',
  logsGet: 'logs:get',
  steamLogin: 'steam:login',
  scan: 'net:scan',
  exportAgent: 'agent:export',
  exportAgentZip: 'agent:export-zip',
  openData: 'app:open-data',
  siteStatus: 'site:status',
  siteTest: 'site:test',
  queueStatus: 'queue:status',
  queueStart: 'queue:start',
  queueCancel: 'queue:cancel',
  agentBundled: 'agent-update:bundled',
  agentPick: 'agent-update:pick',
  agentUpdateStart: 'agent-update:start',
  agentUpdateCancel: 'agent-update:cancel',
  agentUpdateStatus: 'agent-update:status',
  gamesList: 'games:list',
  gamesUninstall: 'games:uninstall',
  gamesInstall: 'games:install',
  diagProcesses: 'diag:processes',
  diagKillProcess: 'diag:kill-process',
  diagRestartExplorer: 'diag:restart-explorer',
  diagScreenshot: 'diag:screenshot',
  diagNotify: 'diag:notify',
  diagRestoreRefreshRate: 'diag:restore-hz',
  diagRestartLauncher: 'diag:restart-launcher',
  diagExportZip: 'diag:export-zip',
  backupExport: 'backup:export',
  backupImport: 'backup:import',
  backupPickDir: 'backup:pick-dir',
  backupRunNow: 'backup:run-now',
  backupStatus: 'backup:status',
  tvConfigGet: 'tv:config-get',
  tvConfigSave: 'tv:config-save',
  tvServerStatus: 'tv:server-status',
  tvServerRestart: 'tv:server-restart',
  tvServerLogs: 'tv:server-logs',
  tvScreensList: 'tv:screens-list',
  tvScreenCommand: 'tv:screen-command',
  tvPublish: 'tv:publish',
  tvPublishStatus: 'tv:publish-status',
  tvCheckRemote: 'tv:check-remote',
  tvOpenPreview: 'tv:open-preview',
  tvPickVideo: 'tv:pick-video',
  tvAnnounce: 'tv:announce',
  tvAnnounceClear: 'tv:announce-clear',
  tvSaveAnnounceTemplates: 'tv:announce-templates-save',
  tvConfigChanged: 'tv:config-changed',
  displayOpen: 'display:open',
  displayReload: 'display:reload',
  displayPower: 'display:power',
  displayStatus: 'display:status',
  rulesGet: 'rules:get',
  rulesSave: 'rules:save',
  rulesSetStopped: 'rules:set-stopped',
  rulesSetDryRun: 'rules:set-dry-run',
  rulesRunNow: 'rules:run-now',
  rulesLogs: 'rules:logs',
  rulesClearLogs: 'rules:clear-logs',
  rulesStatus: 'rules:status',
  tournamentsList: 'tournaments:list',
  tournamentsSave: 'tournaments:save',
  tournamentsDelete: 'tournaments:delete',
  tournamentsStart: 'tournaments:start',
  tournamentsFinish: 'tournaments:finish',
  tournamentsChanged: 'tournaments:changed',
  deployPickFile: 'deploy:pick-file',
  deployExecStart: 'deploy:exec-start',
  deployFileStart: 'deploy:file-start',
  deployCancel: 'deploy:cancel',
  deployStatus: 'deploy:status',
  appUpdateStatus: 'app-update:status',
  appUpdateCheck: 'app-update:check',
  appUpdateInstall: 'app-update:install',
  // main -> renderer
  siteUpdate: 'site:update',
  queueUpdate: 'queue:update',
  agentUpdateUpdate: 'agent-update:update',
  deployUpdate: 'deploy:update',
  appUpdateChanged: 'app-update:changed',
  runtimesUpdate: 'rt:update',
  logsAppend: 'logs:append',
  scanProgress: 'scan:progress',
  pcsChanged: 'pcs:changed',
  historyList: 'history:list',
  historyUpdate: 'history:update',
  roleChanged: 'role:changed',
  auditUpdate: 'audit:update',
  tvServerUpdate: 'tv:server-update',
  tvServerLogsUpdate: 'tv:server-logs-update',
  tvScreensUpdate: 'tv:screens-update',
  tvPublishUpdate: 'tv:publish-update',
  mapPublishUpdate: 'map:publish-update',
  siteContentStatusUpdate: 'site:content-status-update',
  rulesConfigUpdate: 'rules:config-update',
  rulesStatusUpdate: 'rules:status-update',
  rulesLogsUpdate: 'rules:logs-update',
  rulesAlert: 'rules:alert',
} as const;
