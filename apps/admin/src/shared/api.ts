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
  GamesInstallResult,
  GamesMoveResult,
  GamesUninstallResult,
  InstalledSteamGame,
  IpMove,
  JobHistoryEntry,
  JobMode,
  LanInterface,
  LogLine,
  MapLayout,
  MediaItem,
  PcRecord,
  PcReservation,
  PcRuntime,
  RelayUsage,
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
  TvSceneType,
  UiPalette,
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

/** Is this admin PC still in the club subnet from the settings? */
export interface NetworkStatus {
  savedSubnet: string;
  savedBroadcast: string;
  /** This PC's LAN addresses now. */
  lans: LanInterface[];
  /** This PC has a LAN address and none of them is in savedSubnet (new router / provider). */
  changed: boolean;
  /** The network to switch to when `changed`. */
  suggestion: LanInterface | null;
  /** PCs whose saved IP is outside every network of this PC. */
  pcsOutside: number;
}

/** Cloud relay (backup link over the internet). */
export interface RelayStatus {
  /** Turned on and has an address */
  enabled: boolean;
  /** The admin app is connected to the relay now; normally it is not, while the LAN works. */
  connected: boolean;
  /** PCs of the list that are on the relay (0 while not connected) */
  agents: number;
  /** The daily budget is spent, the relay does not accept anything */
  limited: boolean;
  /** Today's (UTC) usage as of the last connection */
  usage: RelayUsage | null;
}

/** An agent on the relay whose MAC is not in the PC list. */
export interface RelayStranger {
  hostname: string;
  ip: string;
  mac: string;
  version: string;
}

export interface RelocateResult {
  ok: boolean;
  error?: string;
  /** Subnets that were scanned. */
  scanned: string[];
  /** Devices that answered. */
  devices: number;
  moves: IpMove[];
  /** Seen at their saved IP already. */
  unchanged: number[];
  /** Not seen: switched off, asleep, or in another network. */
  notFound: number[];
  blocked: Array<IpMove & { heldBy: number }>;
  pcs: PcRecord[];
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
  libraries?: string[];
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

/** Ring-buffer size of the local TV server log. */
export const TV_SERVER_MAX_LOGS = 200;

export const TV_SERVER_LOG_LEVELS = ['info', 'warn', 'error'] as const;
export type TvServerLogLevel = (typeof TV_SERVER_LOG_LEVELS)[number];

/** TV server log events; the renderer translates them as `tv.log.<event>`. */
export const TV_SERVER_LOG_EVENTS = [
  'start',
  'stop',
  'restart',
  'listen_error',
  'retry_scheduled',
  'client_connected',
  'client_disconnected',
  'client_kiosk_reload',
  'screen_hello',
  'screen_command',
  'screen_command_undelivered',
] as const;
export type TvServerLogEvent = (typeof TV_SERVER_LOG_EVENTS)[number];

/** Untranslated values for a log line or error: numbers and short codes (port, attempt, seconds, client address, OS code). */
export type TvServerParams = Record<string, string | number>;

export interface TvServerLogEntry {
  id: number;
  ts: string;
  level: TvServerLogLevel;
  event: TvServerLogEvent;
  params: TvServerParams;
}

/** Why the local TV server is not running: `EADDRINUSE` -> port_in_use, `EACCES` -> port_forbidden. */
export type TvServerErrorCode = 'port_in_use' | 'port_forbidden' | 'unknown';

export interface TvServerStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  urls: string[];
  clients: number;
  error: TvServerErrorCode | null;
  /** `{ port, code }` for `error` (code = raw OS error code). */
  errorParams: TvServerParams | null;
  retryAttempt: number;
  nextRetryAt: string | null;
  retryDelaySec: number | null;
}

/**
 * TV publish / remote check failure codes; the renderer translates them (tv.publishErr*).
 * Params: `timeout` -> { sec }, `http_error` -> { status }, `network` -> { code? } (raw OS code).
 */
export type TvPublishErrorCode =
  | 'stopped'
  | 'bad_response'
  | 'timeout'
  | 'invalid_url'
  | 'insecure_url'
  | 'http_error'
  | 'network';
export type TvPublishErrorParams = Record<string, string | number>;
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
  /** What the TV reports it shows right now (LAN TVs only) */
  shown?: { sceneId: string; type: TvSceneType; /** Scene that should be on but has nothing to show */ emptySceneId?: string };
}

/** "Show now" on one TV: `sceneId` null returns it to its schedule; `minutes` null = until it is cleared. */
export interface TvForceSceneRequest {
  screenId: string;
  sceneId: string | null;
  minutes: number | null;
}

export interface TvForceSceneResult {
  ok: boolean;
  config?: TvDisplayConfig;
}

export interface TvScreenCommandResult {
  ok: boolean;
  delivered: number;
  /** `invalid_screen_id`: refused without sending anything. */
  code?: 'invalid_screen_id';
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
  errorCode?: TvPublishErrorCode;
  errorParams?: TvPublishErrorParams;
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
  errorCode?: TvPublishErrorCode;
  errorParams?: TvPublishErrorParams;
}

export interface TvPublishStatus {
  lastPublishAt: string | null;
  lastResult: TvPublishResult | null;
  pending: boolean;
  nextRetryAt: string | null;
  retryAttempt: number;
  remote: TvRemoteStatus;
}

/** Map publish failure codes; the renderer translates them (map.publishErr.*). */
export type MapPublishErrorCode = 'no_url' | 'insecure_url' | 'map_too_large' | 'payload_too_large' | 'timeout' | 'network' | `http_${number}`;
/** Non-blocking notes about a successful publish. */
export type MapPublishWarning = 'site_status_cap';
export type MapPublishTrigger = 'auto' | 'manual';

export interface TvPreviewOptions {
  sceneId?: string;
  screenId?: string;
  at?: string;
}

/** Video banner import failure codes; the renderer translates them (tv.videoErr.*). */
export type TvVideoImportErrorCode = 'unsupported_format' | 'too_large' | 'read_failed';

export interface TvPickVideoResult {
  canceled: boolean;
  ref?: string;
  errorCode?: TvVideoImportErrorCode;
}

export interface MapPublishResult {
  ok: boolean;
  trigger: MapPublishTrigger;
  url?: string;
  /** HTTP status when the site answered */
  status?: number;
  code?: MapPublishErrorCode;
  warnings?: MapPublishWarning[];
  ms: number;
  bytes?: number;
  /** Number of PCs in the published map */
  pcs?: number;
}

export interface MapPublishStatus {
  lastPublishAt: string | null;
  lastResult: MapPublishResult | null;
  pending: boolean;
  /** When the next automatic retry runs (ISO), null when none is scheduled */
  retryAt: string | null;
}

export interface SiteContentVersion {
  id: number;
  createdAt: number;
  note: string;
  bytes: number;
}

/**
 * Machine-readable failure reason of a site content operation (also written to the audit log).
 * `needs_pull`: publishing is refused until the content has been pulled from the site at least once,
 * so a fresh (default) store can never wipe the live website.
 */
export type SiteContentErrorCode =
  | 'needs_pull'
  | 'no_site_url'
  | 'insecure_url'
  | 'invalid_content'
  | 'too_large'
  | 'invalid_id'
  | 'bad_response'
  | 'save_failed'
  | 'timeout'
  | 'network'
  | `http_${number}`;

export interface SiteContentPublishResult {
  ok: boolean;
  code?: SiteContentErrorCode;
  url?: string;
  status?: number;
  updatedAt?: number;
  bytes?: number;
  error?: string;
  ms: number;
}

/** "We are live" / "End stream": the saved content and the result of the publish that followed. */
export interface SiteContentLiveResult extends SiteContentPublishResult {
  content?: SiteContent;
  /** autoOffAt computed in the main process right before publishing (null when the stream was ended). */
  autoOffAt?: string | null;
}

export interface SiteContentLiveOptions {
  active: boolean;
  /** Hours until the website hides the live button again (0.5..48, default 4). */
  autoOffHours?: number;
}

export interface SiteContentPullResult {
  ok: boolean;
  code?: SiteContentErrorCode;
  content?: SiteContent;
  updatedAt?: number | null;
  hasDefaults?: boolean;
  hasRemote?: boolean;
  error?: string;
  ms: number;
}

/**
 * What the website serves right now (`content.default.json` merged with `/api/site-content`), read-only:
 * the "now on the site" side of the publish preview. Never written to the local store.
 */
export interface SiteContentRemoteResult {
  ok: boolean;
  code?: SiteContentErrorCode;
  content?: SiteContent;
  updatedAt?: number | null;
  error?: string;
  ms: number;
}

export interface SiteContentVersionsResult {
  ok: boolean;
  code?: SiteContentErrorCode;
  versions: SiteContentVersion[];
  status?: number;
  error?: string;
  ms: number;
}

export interface SiteContentRollbackResult {
  ok: boolean;
  code?: SiteContentErrorCode;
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
  /** When the content was first pulled from the site (persisted); publishing is refused while null. */
  baselinePulledAt: string | null;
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
  code?: MediaErrorCode;
  ms: number;
}

export interface MediaListResult {
  ok: boolean;
  items: MediaItem[];
  /** More files exist on the site than were listed (page cap reached). */
  truncated?: boolean;
  status?: number;
  error?: string;
  code?: MediaErrorCode;
  ms: number;
}

/** Machine-readable media error codes (translated in the renderer). */
export type MediaErrorCode = 'in_use' | 'usage_unknown' | 'insecure_url';

export interface MediaDeleteResult {
  ok: boolean;
  deleted?: string;
  status?: number;
  error?: string;
  code?: MediaErrorCode;
  ms: number;
}

/** Keys of R2 files in use (local + published configs + hash cache of current TV images). */
export type MediaUsageKeysResult = { ok: true; keys: string[] } | { ok: false; code: 'usage_unknown' };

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
  setPalette(palette: UiPalette | null): Promise<AppSettings>;
  setNavLabels(labels: Record<string, string> | null): Promise<AppSettings>;
  setSectionGuides(guides: Record<string, string> | null): Promise<AppSettings>;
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
  /** Read-only GET of the live website content for the publish preview (no disk write, no sync-state change). */
  siteContentRemote(): Promise<SiteContentRemoteResult>;
  siteContentSetLive(content: SiteContent, opts: SiteContentLiveOptions): Promise<SiteContentLiveResult>;
  siteContentStatus(): Promise<SiteContentStatus>;
  onSiteContentStatus(cb: (s: SiteContentStatus) => void): () => void;
  mediaList(): Promise<MediaListResult>;
  mediaUploadPick(): Promise<MediaPickUploadSummary>;
  mediaDelete(key: string): Promise<MediaDeleteResult>;
  mediaUsedKeys(): Promise<MediaUsageKeysResult>;
  getRuntimes(): Promise<PcRuntime[]>;
  runAction(action: PcAction, pcIds: number[], opts?: ActionOptions): Promise<ActionResult[]>;
  getLogs(pcId: number): Promise<UiLogLine[]>;
  steamLogin(req: SteamLoginRequest): Promise<SteamLoginReply[]>;
  scan(): Promise<ScanHost[]>;
  networkStatus(): Promise<NetworkStatus>;
  /** Switches the club subnet / broadcast in the settings to the network this PC is in now. */
  networkAdopt(): Promise<{ ok: boolean; error?: string; settings?: AppSettings }>;
  /** Finds PCs by MAC (scan + ARP, or the given scan result) and updates their IPs. */
  relocatePcs(hosts?: ScanHost[]): Promise<RelocateResult>;
  onNetworkStatus(cb: (s: NetworkStatus) => void): () => void;
  relayStatus(): Promise<RelayStatus>;
  relayStrangers(): Promise<RelayStranger[]>;
  onRelayStrangers(cb: (list: RelayStranger[]) => void): () => void;
  onRelayStatus(cb: (s: RelayStatus) => void): () => void;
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
  /** Move a game to another Steam library (drive) of the same PC. */
  moveGame(pcId: number, appId: number, fromLibrary: string, toLibrary: string, force?: boolean): Promise<GamesMoveResult>;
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
  sendTvScreenCommand(screenId: string, command: TvScreenCommand, opts?: { durationMs?: number; name?: string }): Promise<TvScreenCommandResult>;
  /** Forces a scene on one TV (over its schedule) or clears it; takes effect at once, without the editor's draft. */
  forceTvScene(req: TvForceSceneRequest): Promise<TvForceSceneResult>;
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
  /** The main process asks before F5 reloads a window with unsaved changes. */
  setDraftState(dirty: boolean): Promise<void>;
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
  draftState: 'app:draft-state',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  uiSetTheme: 'ui:set-theme',
  uiSetPalette: 'ui:set-palette',
  uiSetNavLabels: 'ui:set-nav-labels',
  uiSetSectionGuides: 'ui:set-section-guides',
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
  siteContentRemote: 'site:content-remote',
  siteContentSetLive: 'site:content-set-live',
  siteContentStatus: 'site:content-status',
  mediaList: 'media:list',
  mediaUploadPick: 'media:upload-pick',
  mediaDelete: 'media:delete',
  mediaUsedKeys: 'media:used-keys',
  runtimesGet: 'rt:get',
  actionRun: 'action:run',
  logsGet: 'logs:get',
  steamLogin: 'steam:login',
  scan: 'net:scan',
  networkStatus: 'net:status',
  networkAdopt: 'net:adopt',
  relayStatus: 'relay:status',
  relayStrangers: 'relay:strangers',
  relocatePcs: 'net:relocate',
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
  gamesMove: 'games:move',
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
  tvForceScene: 'tv:force-scene',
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
  networkStatusUpdate: 'net:status-update',
  relayStatusUpdate: 'relay:status-update',
  relayStrangersUpdate: 'relay:strangers-update',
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
