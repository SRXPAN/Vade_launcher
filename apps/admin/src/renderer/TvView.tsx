import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Clock,
  Copy,
  Crop,
  Crosshair,
  ExternalLink,
  Film,
  FolderOpen,
  Globe,
  ImagePlus,
  Layers,
  LayoutGrid,
  LoaderCircle,
  Lock,
  Monitor,
  MonitorPlay,
  Palette,
  Pencil,
  Plus,
  Power,
  PowerOff,
  QrCode,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  Share2,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  Wifi,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  deriveTvConfigUrl,
  isDisplayPc,
  isSlideExpired,
  isValidTvScreenId,
  isWifiQrText,
  qrToSvgDataUrl,
  resolveScreenState,
  resolveTvHud,
  sanitizeTimestampIso,
  TV_LIMITS,
  TV_SCENE_TYPES,
  WARSAW_TIMEZONE,
  type AppSettings,
  type DiagScreenshotResult,
  type DisplayPowerMethod,
  type DisplayPowerState,
  type MediaItem,
  type PcRecord,
  type PcRuntime,
  type SiteContent,
  type TvDisplayConfig,
  type TvScene,
  type TvLang,
  type TvQrBgType,
  type TvQrCard,
  type TvQrScope,
  type TvQrSource,
  type TvSceneType,
  type TvScreenConfig,
  type TvSlide,
  type TvSlideMode,
} from '@vade/protocol';
import {
  TV_SERVER_MAX_LOGS,
  type TvScreenCommand,
  type TvScreenStatus,
  type TvServerLogEntry,
  type TvServerStatus,
  type TvVideoImportErrorCode,
} from '../shared/api';
import { PcEditor } from './PcEditor';
import { GuideCard } from './GuideCard';
import { TvSceneMiniPreview, TvScenesEditor } from './TvScenesPanel';
import { TvActionPreview, TvMapPromoMini, TvNumberBadge, type TvActionRequest, type TvLayoutFacts } from './TvActionPreview';
import { TV_DAY_KEY, TV_DAY_ORDER, TvScheduleEditor } from './TvScheduleEditor';
import { TvSlideMedia } from './TvSlideMedia';
import { TvVisualsPanel } from './TvVisualsPanel';
import { api, errorText } from './api';
import { fmtDateTime, nextFreeId, zonesOf } from './format';
import { useI18n } from './i18n';
import { tvLogLevelText, tvLogText, tvPublishErrorText, tvServerErrorText } from './tvText';
import {
  buildWifiQrString,
  estimateDataUrlBytes,
  optimizeQrBgImage,
  optimizeQrCodeImage,
  optimizeSlideImage,
  type WifiSecurity,
} from './imageOpt';
import { useRole } from './role';
import { SaveBar } from './SaveBar';
import { TvRemoteStatusBox, useTvRemoteStatus } from './TvRemoteStatus';
import { Modal, Option, Segmented, Switch, useToast } from './ui';

interface Props {
  settings: AppSettings;
  onSettingsSaved?: (s: AppSettings) => void;
  pcs?: PcRecord[];
  setPcs?: (pcs: PcRecord[]) => void;
  runtimes?: Record<number, PcRuntime>;
  onOpenSiteTab?: () => void;
}

type TvMode = 'studio' | 'setup';
type InspectorTab = 'slides' | 'qr' | 'visuals' | 'schedule';
type SetupTab = 'lan' | 'site' | 'displays' | 'scenes';

const SETUP_GUIDE_KEYS: Record<
  SetupTab,
  'tv.setup.guide.lan' | 'tv.setup.guide.site' | 'tv.setup.guide.displays' | 'tv.setup.guide.scenes'
> = {
  lan: 'tv.setup.guide.lan',
  site: 'tv.setup.guide.site',
  displays: 'tv.setup.guide.displays',
  scenes: 'tv.setup.guide.scenes',
};

const DISPLAY_METHOD_KEY: Partial<Record<DisplayPowerMethod, string>> = {
  cec: 'tv.displayMethodCec',
  monitor: 'tv.displayMethodMonitor',
  'dry-run': 'tv.displayMethodDryRun',
};

const STUDIO_SCENE_TYPE_KEY: Record<TvSceneType, string> = {
  map_promo: 'tv.sceneType.map_promo',
  map_only: 'tv.sceneType.map_only',
  promo_full: 'tv.sceneType.promo_full',
  prices: 'tv.sceneType.prices',
  stream: 'tv.sceneType.stream',
  announcement: 'tv.sceneType.announcement',
  night: 'tv.sceneType.night',
  tournament: 'tv.sceneType.tournament',
};

const STUDIO_SCENE_DESC_KEY: Record<TvSceneType, string> = {
  map_promo: 'tv.layoutDesc.map_promo',
  map_only: 'tv.layoutDesc.map_only',
  promo_full: 'tv.layoutDesc.promo_full',
  prices: 'tv.layoutDesc.prices',
  stream: 'tv.layoutDesc.stream',
  announcement: 'tv.layoutDesc.announcement',
  night: 'tv.layoutDesc.night',
  tournament: 'tv.layoutDesc.tournament',
};

function LayoutMiniWireframe({ type, large }: { type: TvSceneType; large?: boolean }) {
  const cls = large ? 'tv-mini-wire tv-mini-wire-lg' : 'tv-mini-wire';
  if (type === 'map_promo') {
    return (
      <div className={`${cls} wire-map-promo`} aria-hidden="true">
        <span className="wire-box wire-map" />
        <span className="wire-side">
          <span className="wire-box wire-slide" />
          <span className="wire-box wire-qr" />
        </span>
      </div>
    );
  }
  if (type === 'map_only') {
    return (
      <div className={`${cls} wire-single`} aria-hidden="true">
        <span className="wire-box wire-map" />
      </div>
    );
  }
  if (type === 'promo_full') {
    return (
      <div className={`${cls} wire-single`} aria-hidden="true">
        <span className="wire-box wire-slide" />
      </div>
    );
  }
  if (type === 'night') {
    return (
      <div className={`${cls} wire-single`} aria-hidden="true">
        <span className="wire-box wire-night" />
      </div>
    );
  }
  if (type === 'prices') {
    return (
      <div className={`${cls} wire-cols-3`} aria-hidden="true">
        <span className="wire-box" />
        <span className="wire-box" />
        <span className="wire-box" />
      </div>
    );
  }
  if (type === 'tournament') {
    return (
      <div className={`${cls} wire-rows-2`} aria-hidden="true">
        <span className="wire-box wire-accent" />
        <span className="wire-box" />
      </div>
    );
  }
  return (
    <div className={`${cls} wire-single`} aria-hidden="true">
      <span className={`wire-box ${type === 'announcement' ? 'wire-warn' : 'wire-accent'}`} />
    </div>
  );
}

interface WifiDraft {
  open: boolean;
  ssid: string;
  password: string;
  security: WifiSecurity;
}

const QR_BG_PRESETS = ['#161b26', '#0f172a', '#142622', '#251636', '#241717'] as const;

const PREVIEW_PC_TILES = [
  { id: 1, occ: false },
  { id: 2, occ: true },
  { id: 3, occ: true },
  { id: 4, occ: false },
  { id: 5, occ: true },
  { id: 6, occ: false },
  { id: 7, occ: true },
  { id: 8, occ: false },
  { id: 18, occ: true, stream: true },
  { id: 19, occ: false, stream: true },
] as const;

function nextUniqueId(prefix: string, existingIds: string[]): string {
  const used = new Set(existingIds);
  const stamp = Date.now().toString(36);
  let candidate = `${prefix}-${stamp}`;
  let idx = 1;
  while (used.has(candidate)) {
    candidate = `${prefix}-${stamp}-${idx++}`;
  }
  return candidate;
}

function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function cloneConfig(cfg: TvDisplayConfig): TvDisplayConfig {
  return structuredClone(cfg);
}

function clampInt(raw: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function safeQrDataUrl(text: string): { dataUrl: string | null; tooLong: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { dataUrl: null, tooLong: false };
  try {
    return { dataUrl: qrToSvgDataUrl(trimmed), tooLong: false };
  } catch {
    return { dataUrl: null, tooLong: true };
  }
}

function fmtLogTime(iso: string, locale: string): string {
  try {
    return new Date(iso).toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function kbOf(dataUrl: string | undefined): number {
  if (!dataUrl) return 0;
  return Math.max(1, Math.round(estimateDataUrlBytes(dataUrl) / 1024));
}

const TV_VIDEO_ERR_KEY: Record<TvVideoImportErrorCode, string> = {
  unsupported_format: 'tv.videoErr.unsupported_format',
  too_large: 'tv.videoErr.too_large',
  read_failed: 'tv.videoErr.read_failed',
};

function isVideoMediaRef(ref: string | undefined): boolean {
  return typeof ref === 'string' && /\.(?:mp4|webm)$/i.test(ref.trim());
}

function resolvePreviewMediaUrl(ref: string | undefined, lanBaseUrl: string, siteUrl: string): string {
  const trimmed = (ref ?? '').trim();
  if (!trimmed) return '';
  if (/^\/tv-assets\//i.test(trimmed)) {
    return lanBaseUrl ? `${lanBaseUrl.replace(/\/$/, '')}${trimmed}` : trimmed;
  }
  if (/^\/media\//i.test(trimmed)) {
    if (lanBaseUrl) return `${lanBaseUrl.replace(/\/$/, '')}${trimmed}`;
    try {
      const origin = new URL(siteUrl.trim()).origin;
      return `${origin}${trimmed}`;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function toWarsawDatetimeLocal(raw: string | null | undefined): string {
  if (!raw) return '';
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: WARSAW_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00';
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
  } catch {
    return '';
  }
}

function isClubWebsiteHttpUrl(qrText: string | undefined, siteUrl: string): boolean {
  const raw = (qrText ?? '').trim();
  if (!/^https?:\/\//i.test(raw)) return false;
  // Same rule as appendTvQrUtm: without a configured website URL no link gets UTM tags.
  if (!siteUrl.trim()) return false;
  try {
    const qHost = new URL(raw).hostname.replace(/^www\./i, '').toLowerCase();
    const sHost = new URL(siteUrl.trim()).hostname.replace(/^www\./i, '').toLowerCase();
    return qHost === sHost;
  } catch {
    return false;
  }
}

function QrCardPreview({ card, emptyText, compact }: { card: TvQrCard; emptyText: string; compact?: boolean }) {
  const qr = useMemo(() => {
    if (card.qrSource === 'upload') {
      return { dataUrl: card.qrImageDataUrl ?? null, tooLong: false };
    }
    return safeQrDataUrl(card.qrText ?? '');
  }, [card.qrSource, card.qrImageDataUrl, card.qrText]);

  const bgStyle: CSSProperties =
    card.bgType === 'image' && card.bgImageDataUrl
      ? {
          backgroundImage: `linear-gradient(180deg, rgba(11,14,20,0.25) 0%, rgba(11,14,20,0.82) 100%), url(${card.bgImageDataUrl})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }
      : {
          background: card.bgColor || '#161b26',
        };

  return (
    <div
      style={{
        ...bgStyle,
        aspectRatio: '3 / 4',
        width: '100%',
        borderRadius: compact ? 6 : 10,
        border: '1px solid rgba(255,255,255,0.14)',
        padding: compact ? '6px 5px' : '10px 9px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        overflow: 'hidden',
        color: '#eef1f6',
        textAlign: 'center',
        position: 'relative',
      }}
    >
      <div
        style={{
          width: compact ? '74%' : '76%',
          aspectRatio: '1 / 1',
          background: '#ffffff',
          borderRadius: compact ? 4 : 7,
          padding: compact ? 3 : 5,
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
        }}
      >
        {qr.dataUrl ? (
          <img
            src={qr.dataUrl}
            alt={card.label || 'QR'}
            style={{ width: '100%', height: '100%', objectFit: 'contain', imageRendering: 'pixelated' }}
          />
        ) : (
          <div style={{ color: '#64748b', display: 'grid', placeItems: 'center', gap: 2 }}>
            <QrCode size={compact ? 14 : 26} />
            {!compact && <span style={{ fontSize: 10 }}>{emptyText}</span>}
          </div>
        )}
      </div>
      <div style={{ width: '100%', minWidth: 0 }}>
        <div
          style={{
            fontSize: compact ? 8 : 11.5,
            fontWeight: 700,
            lineHeight: 1.15,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {card.label || '—'}
        </div>
        {card.sublabel && (
          <div
            style={{
              fontSize: compact ? 6.5 : 9.5,
              color: 'rgba(238,241,246,0.76)',
              lineHeight: 1.15,
              marginTop: compact ? 1 : 2,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {card.sublabel}
          </div>
        )}
      </div>
    </div>
  );
}

/** How long the live preview waits for the kiosk's `vade-kiosk-ready` message before falling back to the built-in preview. */
const LIVE_PREVIEW_READY_TIMEOUT_MS = 10_000;

function LiveTvPreviewFrame({
  url,
  title,
  reloadKey,
  onFailed,
}: {
  url: string;
  title: string;
  reloadKey: string;
  /** Called when the kiosk never reports that it rendered: the frame failed to load (a blank page) or its script did not run. */
  onFailed: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;
  const [scale, setScale] = useState(0.5);

  useEffect(() => {
    let ready = false;
    const onMessage = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const data = e.data as { type?: unknown } | null;
      if (data && typeof data === 'object' && data.type === 'vade-kiosk-ready') ready = true;
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => {
      if (!ready) onFailedRef.current();
    }, LIVE_PREVIEW_READY_TIMEOUT_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
    };
  }, [reloadKey]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const updateScale = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(w / 1920);
    };
    updateScale();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={wrapRef} className="tv-live-frame-wrap">
      <iframe
        ref={frameRef}
        key={reloadKey}
        src={url}
        allow="local-network; loopback-network"
        title={title}
        className="tv-live-frame"
        style={{ transform: `scale(${scale})` }}
      />
    </div>
  );
}

/** TV Kiosk display configuration editor: LAN server, website sync, 16:9 preview, promo banners, and 3:4 QR cards. */
export function TvView({ settings, onSettingsSaved, pcs = [], setPcs, runtimes = {}, onOpenSiteTab }: Props) {
  const { t, locale } = useI18n();
  const tr = useCallback((k: string, p?: Record<string, string | number>) => t(k as never, p), [t]);
  const toast = useToast();
  const { isOwner, requireOwner, openUnlock } = useRole();

  const [mode, setMode] = useState<TvMode>('studio');
  const [inspector, setInspector] = useState<InspectorTab>('slides');
  const [setupTab, setSetupTab] = useState<SetupTab>('lan');
  const [addScreenOpen, setAddScreenOpen] = useState(false);
  const [layoutPickerOpen, setLayoutPickerOpen] = useState(false);
  const [renamingScreen, setRenamingScreen] = useState(false);
  /** Open "before → after" panel for the selected TV, with the action it starts on. */
  const [actionPreview, setActionPreview] = useState<TvActionRequest | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [previewTimeOpen, setPreviewTimeOpen] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [slideSpoiler, setSlideSpoiler] = useState<Record<string, 'crop' | 'schedule' | 'screens' | null>>({});
  const [qrStyleOpen, setQrStyleOpen] = useState<Record<string, boolean>>({});

  const [saved, setSaved] = useState<TvDisplayConfig | null>(null);
  const [draft, setDraft] = useState<TvDisplayConfig | null>(null);
  const [serverStatus, setServerStatus] = useState<TvServerStatus | null>(null);
  const [serverLogs, setServerLogs] = useState<TvServerLogEntry[]>([]);
  const [restartingServer, setRestartingServer] = useState(false);
  const [retryNowMs, setRetryNowMs] = useState(() => Date.now());
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [previewSlideIdx, setPreviewSlideIdx] = useState(0);
  const [wifiDrafts, setWifiDrafts] = useState<Record<string, WifiDraft>>({});
  const [liveScreens, setLiveScreens] = useState<TvScreenStatus[]>([]);
  const [screensLoading, setScreensLoading] = useState(false);
  const [screensRemoteError, setScreensRemoteError] = useState<string | null>(null);
  const [newScreenId, setNewScreenId] = useState('');
  const [newScreenName, setNewScreenName] = useState('');
  const [screenCmdBusy, setScreenCmdBusy] = useState<string | null>(null);
  const [previewSceneId, setPreviewSceneId] = useState<string>(DEFAULT_TV_SCENE_ID);
  const [previewScreenId, setPreviewScreenId] = useState<string>(DEFAULT_TV_SCREEN_ID);
  const [previewAtInput, setPreviewAtInput] = useState<string>('');
  const [previewManualScene, setPreviewManualScene] = useState(false);
  const [previewSeq, setPreviewSeq] = useState(0);
  /** reloadKey of the live preview frame that never reported ready (then the built-in preview is shown). */
  const [livePreviewFailedKey, setLivePreviewFailedKey] = useState<string | null>(null);
  const [expandedScheduleScreenId, setExpandedScheduleScreenId] = useState<string | null>(null);
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [mediaPickerItems, setMediaPickerItems] = useState<MediaItem[]>([]);
  const [mediaPickerLoading, setMediaPickerLoading] = useState(false);
  const [siteContent, setSiteContent] = useState<SiteContent | null>(null);
  const [displayBusyKey, setDisplayBusyKey] = useState<string | null>(null);
  const [displayShot, setDisplayShot] = useState<{
    pc: PcRecord;
    loading: boolean;
    data: DiagScreenshotResult | null;
    error: string | null;
  } | null>(null);
  const [displayEditor, setDisplayEditor] = useState<{ pc: PcRecord; originalId: number | null } | null>(null);
  const previewCardRef = useRef<HTMLDivElement>(null);

  const displayPcs = useMemo(
    () => pcs.filter((p) => isDisplayPc(p, runtimes[p.id])).sort((a, b) => a.id - b.id),
    [pcs, runtimes],
  );
  const allZones = useMemo(() => zonesOf(pcs), [pcs]);

  const tvEndpointUrl = deriveTvConfigUrl(settings.site.url);
  const { publishStatus, setPublishStatus, checkingRemote, checkRemote } = useTvRemoteStatus(tvEndpointUrl);

  const addSlideInputRef = useRef<HTMLInputElement>(null);
  const replaceSlideInputRef = useRef<HTMLInputElement>(null);
  const replaceSlideIdRef = useRef<string | null>(null);
  const qrCodeInputRef = useRef<HTMLInputElement>(null);
  const qrCodeCardIdRef = useRef<string | null>(null);
  const qrBgInputRef = useRef<HTMLInputElement>(null);
  const qrBgCardIdRef = useRef<string | null>(null);

  const refreshScreens = useCallback(async (includeRemote = true) => {
    setScreensLoading(true);
    try {
      const res = await api.listTvScreens(includeRemote);
      setLiveScreens(res.screens);
      setScreensRemoteError(res.remoteError ?? null);
    } catch (e) {
      setScreensRemoteError(errorText(e));
    } finally {
      setScreensLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void api
      .getTvConfig()
      .then((cfg) => {
        if (!alive) return;
        setSaved(cfg);
        setDraft(cloneConfig(cfg));
      })
      .catch((e) => {
        if (alive) toast('error', errorText(e));
      });
    void api
      .getTvServerStatus()
      .then((st) => {
        if (alive) setServerStatus(st);
      })
      .catch(() => undefined);
    void api
      .getTvServerLogs()
      .then((logs) => {
        if (alive) setServerLogs(logs);
      })
      .catch(() => undefined);
    void api
      .siteContentGet()
      .then((sc) => {
        if (alive) setSiteContent(sc);
      })
      .catch(() => undefined);
    void refreshScreens(true);

    const offServer = api.onTvServerStatus((st) => setServerStatus(st));
    const offLogs = api.onTvServerLogs((logs) => setServerLogs(logs));
    const offScreens = api.onTvScreens((list) => {
      if (alive) setLiveScreens(list);
    });
    return () => {
      alive = false;
      offServer();
      offLogs();
      offScreens();
    };
  }, [toast, refreshScreens]);

  useEffect(() => {
    if (serverStatus?.running || !serverStatus?.nextRetryAt) return;
    setRetryNowMs(Date.now());
    const timer = window.setInterval(() => {
      setRetryNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [serverStatus?.running, serverStatus?.nextRetryAt]);

  const retryRemainingSec = useMemo(() => {
    if (serverStatus?.running || !serverStatus?.nextRetryAt) return null;
    const target = Date.parse(serverStatus.nextRetryAt);
    if (!Number.isFinite(target)) return serverStatus.retryDelaySec ?? null;
    return Math.max(0, Math.ceil((target - retryNowMs) / 1000));
  }, [serverStatus?.running, serverStatus?.nextRetryAt, serverStatus?.retryDelaySec, retryNowMs]);

  const orderedServerLogs = useMemo(() => [...serverLogs].reverse(), [serverLogs]);

  const displayedScreens = useMemo(() => {
    const byId = new Map<string, TvScreenStatus>();
    for (const row of liveScreens) {
      if (row.source === 'config') continue;
      byId.set(row.id, { ...row, name: '' });
    }
    const cfgList: TvScreenConfig[] = draft?.screens ?? [];
    const fallbackSceneId = draft?.scenes?.[0]?.id ?? DEFAULT_TV_SCENE_ID;
    for (const sc of cfgList) {
      const existing = byId.get(sc.id);
      if (existing) {
        existing.name = sc.name;
        existing.sceneId = sc.sceneId || fallbackSceneId;
      } else {
        byId.set(sc.id, {
          id: sc.id,
          name: sc.name,
          sceneId: sc.sceneId || fallbackSceneId,
          source: 'config',
          online: false,
          tabCount: 0,
          width: 0,
          height: 0,
          lastSeen: null,
        });
      }
    }
    return [...byId.values()].sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.id === DEFAULT_TV_SCREEN_ID && b.id !== DEFAULT_TV_SCREEN_ID) return -1;
      if (b.id === DEFAULT_TV_SCREEN_ID && a.id !== DEFAULT_TV_SCREEN_ID) return 1;
      return a.id.localeCompare(b.id);
    });
  }, [liveScreens, draft?.screens]);

  /**
   * Stable TV numbers ("Телевізор 1, 2, 3…"): configured screens in their saved order, then screens only seen on
   * the network, by id. Unlike the list above they never move when a TV goes online or offline.
   */
  const screenNumbers = useMemo(() => {
    const order: string[] = [];
    for (const s of draft?.screens ?? []) if (!order.includes(s.id)) order.push(s.id);
    for (const s of [...displayedScreens].sort((a, b) => a.id.localeCompare(b.id))) if (!order.includes(s.id)) order.push(s.id);
    if (order.length === 0) order.push(DEFAULT_TV_SCREEN_ID);
    return new Map(order.map((id, i) => [id, i + 1]));
  }, [draft?.screens, displayedScreens]);
  const screenNumberOf = (id: string) => screenNumbers.get(id) ?? screenNumbers.size + 1;

  const dirty = useMemo(() => {
    if (!draft || !saved) return false;
    return JSON.stringify(draft) !== JSON.stringify(saved);
  }, [draft, saved]);

  const enabledSlides = useMemo(() => (draft ? draft.slides.filter((s) => s.enabled && s.imageDataUrl) : []), [draft]);
  const enabledCards = useMemo(() => (draft ? draft.qrCards.filter((c) => c.enabled && (c.scope ?? 'both') !== 'public') : []), [draft]);

  useEffect(() => {
    if (enabledSlides.length === 0) {
      setPreviewSlideIdx(0);
      return;
    }
    if (previewSlideIdx >= enabledSlides.length) {
      setPreviewSlideIdx(0);
    }
  }, [enabledSlides.length, previewSlideIdx]);

  useEffect(() => {
    if (enabledSlides.length <= 1 || !draft) return;
    const current = enabledSlides[previewSlideIdx] ?? enabledSlides[0];
    const sec = clampInt(current?.durationSec ?? draft.defaultSlideDurationSec, TV_LIMITS.minDurationSec, TV_LIMITS.maxDurationSec, TV_LIMITS.defaultDurationSec);
    const timer = window.setTimeout(() => {
      setPreviewSlideIdx((idx) => (idx + 1) % enabledSlides.length);
    }, sec * 1000);
    return () => window.clearTimeout(timer);
  }, [enabledSlides, previewSlideIdx, draft]);

  const mutateDraft = useCallback(
    (fn: (next: TvDisplayConfig) => void) => {
      requireOwner(tr('tv.unlockHint'), () => {
        setDraft((prev) => {
          if (!prev) return prev;
          const next = cloneConfig(prev);
          fn(next);
          return next;
        });
      });
    },
    [requireOwner, tr],
  );

  const persistDraft = useCallback(
    async (cfg: TvDisplayConfig): Promise<TvDisplayConfig> => {
      setSaving(true);
      try {
        const res = await api.saveTvConfig(cfg);
        setSaved(res);
        setDraft(cloneConfig(res));
      setPreviewSeq((n) => n + 1);
      return res;
    } finally {
      setSaving(false);
    }
  }, []);

  const handleSave = () => {
    if (!draft) return;
    requireOwner(tr('tv.unlockHint'), () => {
      void (async () => {
        try {
          await persistDraft(draft);
          toast('ok', tr('tv.savedToast'));
        } catch (e) {
          toast('error', errorText(e));
        }
      })();
    });
  };

  const handleReset = () => {
    if (!saved) return;
    setDraft(cloneConfig(saved));
    setWifiDrafts({});
  };

  const handlePublish = () => {
    if (!draft) return;
    requireOwner(tr('tv.unlockHint'), () => {
      void (async () => {
        setPublishing(true);
        try {
          if (dirty) {
            await persistDraft(draft);
          }
          const res = await api.publishTvConfig();
          if (res.ok) {
            toast('ok', tr('tv.publishOkToast'));
          } else {
            toast('error', tvPublishErrorText(t, res));
          }
          void api.getTvPublishStatus().then(setPublishStatus).catch(() => undefined);
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setPublishing(false);
        }
      })();
    });
  };

  const handleCopyUrl = (url: string) => {
    void navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopiedUrl(url);
        toast('ok', tr('tv.urlCopied'));
        window.setTimeout(() => setCopiedUrl((cur) => (cur === url ? null : cur)), 1800);
      })
      .catch((e) => toast('error', errorText(e)));
  };

  const handleOpenPreview = (opts?: { sceneId?: string; screenId?: string; at?: string }) => {
    void api
      .openTvPreview(opts)
      .then((res) => {
        if (!res.ok) toast('error', tvServerErrorText(t, serverStatus) ?? tr('tv.previewNotRunning'));
      })
      .catch((e) => toast('error', errorText(e)));
  };

  const handlePickVideoSlide = () => {
    if (!draft || draft.slides.length >= TV_LIMITS.maxSlides) return;
    requireOwner(tr('tv.unlockHint'), () => {
      void (async () => {
        try {
          const res = await api.pickTvVideoSlide();
          if (res.canceled) return;
          if (res.errorCode || !res.ref) {
            toast('error', tr(TV_VIDEO_ERR_KEY[res.errorCode ?? 'read_failed'] ?? TV_VIDEO_ERR_KEY.read_failed));
            return;
          }
          mutateDraft((d) => {
            if (d.slides.length >= TV_LIMITS.maxSlides) return;
            const id = nextUniqueId('slide', d.slides.map((s) => s.id));
            d.slides.push({
              id,
              enabled: true,
              imageDataUrl: res.ref!,
              mode: 'image_only',
            });
          });
        } catch (e) {
          toast('error', errorText(e));
        }
      })();
    });
  };

  const handleOpenMediaPicker = () => {
    if (!draft || draft.slides.length >= TV_LIMITS.maxSlides) return;
    if (mediaPickerOpen) {
      setMediaPickerOpen(false);
      return;
    }
    setMediaPickerOpen(true);
    setMediaPickerLoading(true);
    void api
      .mediaList()
      .then((res) => {
        if (!res.ok) {
          toast('error', res.error || tr('tv.mediaPickerNoSite'));
          setMediaPickerItems([]);
        } else {
          setMediaPickerItems(res.items);
        }
      })
      .catch((e) => toast('error', errorText(e)))
      .finally(() => setMediaPickerLoading(false));
  };

  const handleAddMediaSlide = (item: MediaItem) => {
    mutateDraft((d) => {
      if (d.slides.length >= TV_LIMITS.maxSlides) return;
      const id = nextUniqueId('slide', d.slides.map((s) => s.id));
      d.slides.push({
        id,
        enabled: true,
        imageDataUrl: item.url,
        mode: 'image_only',
      });
    });
    setMediaPickerOpen(false);
  };

  const handleRemoveExpiredSlides = () => {
    const now = new Date();
    mutateDraft((d) => {
      d.slides = d.slides.filter((s) => !isSlideExpired(s, now));
    });
  };

  const handleRestartServer = () => {
    requireOwner(tr('tv.unlockHint'), () => {
      void (async () => {
        setRestartingServer(true);
        try {
          const st = await api.restartTvServer();
          setServerStatus(st);
          if (st.running) {
            toast('ok', tr('tv.serverRestartOk'));
          } else if (st.error) {
            toast('error', tvServerErrorText(t, st) ?? st.error);
          }
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setRestartingServer(false);
        }
      })();
    });
  };

  const handleScreenNameChange = (id: string, name: string) => {
    mutateDraft((d) => {
      const list = Array.isArray(d.screens) ? d.screens : [];
      const fallbackSceneId = d.scenes?.[0]?.id ?? DEFAULT_TV_SCENE_ID;
      const idx = list.findIndex((s) => s.id === id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], name, sceneId: list[idx].sceneId || fallbackSceneId };
      } else {
        if (list.length >= TV_LIMITS.maxScreens) return;
        list.push({ id, name, sceneId: fallbackSceneId });
      }
      d.screens = list;
    });
  };

  const handleScreenSceneChange = (id: string, sceneId: string) => {
    mutateDraft((d) => {
      const list = Array.isArray(d.screens) ? d.screens : [];
      const idx = list.findIndex((s) => s.id === id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], sceneId };
      } else {
        if (list.length >= TV_LIMITS.maxScreens) return;
        list.push({ id, name: '', sceneId });
      }
      d.screens = list;
    });
  };

  /**
   * Gives one screen a new layout inside `d` (a config copy). A scene used only by this screen changes in place;
   * a shared one is left to the other screens and this screen gets a free scene of that type or a new one.
   */
  const applyLayoutInto = (d: TvDisplayConfig, screenId: string, nextType: TvSceneType) => {
      if (!Array.isArray(d.screens)) d.screens = [];
      if (!Array.isArray(d.scenes) || d.scenes.length === 0) {
        d.scenes = [{ id: DEFAULT_TV_SCENE_ID, name: tr('tv.sceneType.map_promo'), type: 'map_promo' }];
      }
      const previewScreenId = screenId;
      let scr = d.screens.find((s) => s.id === previewScreenId);
      if (!scr && d.screens.length < TV_LIMITS.maxScreens) {
        scr = { id: previewScreenId, name: '', sceneId: d.scenes[0].id };
        d.screens.push(scr);
      }
      const curSceneId = scr?.sceneId || d.scenes[0].id;
      const curScene = d.scenes.find((s) => s.id === curSceneId) ?? d.scenes[0];
      const othersUsing = d.screens.filter((s) => s.id !== previewScreenId && (s.sceneId || d.scenes[0].id) === curScene.id).length;

      if (othersUsing === 0) {
        const wasAutoName =
          !curScene.name.trim() ||
          curScene.name === 'Map + Promo' ||
          TV_SCENE_TYPES.some((k) => curScene.name === tr(STUDIO_SCENE_TYPE_KEY[k]));
        curScene.type = nextType;
        if (wasAutoName) curScene.name = tr(STUDIO_SCENE_TYPE_KEY[nextType]);
        if (nextType === 'night' && !curScene.options?.slideTag) {
          curScene.options = { ...(curScene.options ?? {}), dimOpacity: curScene.options?.dimOpacity ?? 0.58, slideTag: 'night' };
        }
        if (scr) scr.sceneId = curScene.id;
      } else {
        const unusedMatch = d.scenes.find(
          (s) => s.type === nextType && !d.screens.some((other) => other.id !== previewScreenId && other.sceneId === s.id),
        );
        if (unusedMatch && scr) {
          scr.sceneId = unusedMatch.id;
        } else if (d.scenes.length < TV_LIMITS.maxScenes && scr) {
          const newId = nextUniqueId('scene', d.scenes.map((s) => s.id)).slice(0, 32);
          d.scenes.push({
            id: newId,
            name: tr(STUDIO_SCENE_TYPE_KEY[nextType]),
            type: nextType,
            options: nextType === 'night' ? { showClock: true, dimOpacity: 0.58, slideTag: 'night' } : { showClock: true },
          });
          scr.sceneId = newId;
        } else {
          curScene.type = nextType;
        }
      }
  };

  /** Opens the inspector tab that edits what the new layout shows. */
  const afterLayoutChange = (nextType: TvSceneType) => {
    setPreviewManualScene(false);
    if (nextType === 'promo_full') setInspector('slides');
    else if (nextType === 'stream' || nextType === 'announcement' || nextType === 'night' || nextType === 'prices' || nextType === 'tournament') {
      setInspector('visuals');
    }
  };

  const applyLayoutToActiveScreen = (nextType: TvSceneType) => {
    mutateDraft((d) => applyLayoutInto(d, previewScreenId, nextType));
    afterLayoutChange(nextType);
  };

  const handleAddScreen = () => {
    const cleanId = newScreenId.trim();
    if (!isValidTvScreenId(cleanId)) {
      toast('error', tr('tv.screensInvalidId'));
      return;
    }
    if ((draft?.screens ?? []).some((s) => s.id === cleanId)) {
      toast('error', tr('tv.screensDuplicateId'));
      return;
    }
    const cleanName = newScreenName.trim().slice(0, 60);
    mutateDraft((d) => {
      const list = Array.isArray(d.screens) ? [...d.screens] : [];
      if (list.length >= TV_LIMITS.maxScreens) return;
      list.push({ id: cleanId, name: cleanName, sceneId: DEFAULT_TV_SCENE_ID });
      d.screens = list;
    });
    setNewScreenId('');
    setNewScreenName('');
  };

  const handleRemoveConfigScreen = (id: string) => {
    mutateDraft((d) => {
      d.screens = (d.screens ?? []).filter((s) => s.id !== id);
    });
  };

  /** `label` is the TV's caption in the launcher ("Телевізор 2"): identify shows the same caption on the TV. */
  const handleScreenCommand = (screenId: string, command: TvScreenCommand, label?: string) => {
    requireOwner(tr('tv.unlockHint'), () => {
      const busyKey = `${screenId}:${command}`;
      setScreenCmdBusy(busyKey);
      void api
        .sendTvScreenCommand(screenId, command, command === 'identify' ? { durationMs: 10_000, ...(label ? { name: label } : {}) } : undefined)
        .then((res) => {
          if (res.ok) {
            toast('ok', tr('tv.screenCmdOk', { id: screenId, count: res.delivered }));
          } else {
            toast('error', res.code === 'invalid_screen_id' ? tr('tv.screensInvalidId') : tr('tv.screenCmdFail', { id: screenId }));
          }
        })
        .catch((e) => toast('error', errorText(e)))
        .finally(() => setScreenCmdBusy((cur) => (cur === busyKey ? null : cur)));
    });
  };

  const handleAddSlidesFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !draft) return;
    const remaining = TV_LIMITS.maxSlides - draft.slides.length;
    if (remaining <= 0) return;
    const picked = Array.from(files).slice(0, remaining);

    setOptimizing(true);
    try {
      const added: TvSlide[] = [];
      const existingIds = draft.slides.map((s) => s.id);
      for (const file of picked) {
        const opt = await optimizeSlideImage(file);
        const id = nextUniqueId('slide', existingIds);
        existingIds.push(id);
        added.push({
          id,
          enabled: true,
          imageDataUrl: opt.dataUrl,
          mode: 'image_only',
        });
      }
      setDraft((prev) => {
        if (!prev) return prev;
        const next = cloneConfig(prev);
        next.slides = [...next.slides, ...added].slice(0, TV_LIMITS.maxSlides);
        return next;
      });
    } catch (e) {
      toast('error', `${tr('tv.imageOptError')}: ${errorText(e)}`);
    } finally {
      setOptimizing(false);
    }
  };

  const handleReplaceSlideFile = async (files: FileList | null) => {
    const slideId = replaceSlideIdRef.current;
    replaceSlideIdRef.current = null;
    const file = files?.[0];
    if (!file || !slideId) return;

    setOptimizing(true);
    try {
      const opt = await optimizeSlideImage(file);
      setDraft((prev) => {
        if (!prev) return prev;
        const next = cloneConfig(prev);
        const target = next.slides.find((s) => s.id === slideId);
        if (target) target.imageDataUrl = opt.dataUrl;
        return next;
      });
    } catch (e) {
      toast('error', `${tr('tv.imageOptError')}: ${errorText(e)}`);
    } finally {
      setOptimizing(false);
    }
  };

  const handleAddQrCard = () => {
    if (!draft || draft.qrCards.length >= TV_LIMITS.maxQrCards) return;
    mutateDraft((next) => {
      if (next.qrCards.length >= TV_LIMITS.maxQrCards) return;
      const id = nextUniqueId(
        'qr',
        next.qrCards.map((c) => c.id),
      );
      next.qrCards.push({
        id,
        enabled: true,
        label: '',
        qrSource: 'generate',
        qrText: '',
        bgType: 'color',
        bgColor: '#161b26',
        scope: 'both',
      });
    });
  };

  const handleQrCodeUpload = async (files: FileList | null) => {
    const cardId = qrCodeCardIdRef.current;
    qrCodeCardIdRef.current = null;
    const file = files?.[0];
    if (!file || !cardId) return;

    setOptimizing(true);
    try {
      const opt = await optimizeQrCodeImage(file);
      setDraft((prev) => {
        if (!prev) return prev;
        const next = cloneConfig(prev);
        const card = next.qrCards.find((c) => c.id === cardId);
        if (card) {
          card.qrSource = 'upload';
          card.qrImageDataUrl = opt.dataUrl;
        }
        return next;
      });
    } catch (e) {
      toast('error', `${tr('tv.imageOptError')}: ${errorText(e)}`);
    } finally {
      setOptimizing(false);
    }
  };

  const handleQrBgUpload = async (files: FileList | null) => {
    const cardId = qrBgCardIdRef.current;
    qrBgCardIdRef.current = null;
    const file = files?.[0];
    if (!file || !cardId) return;

    setOptimizing(true);
    try {
      const opt = await optimizeQrBgImage(file);
      setDraft((prev) => {
        if (!prev) return prev;
        const next = cloneConfig(prev);
        const card = next.qrCards.find((c) => c.id === cardId);
        if (card) {
          card.bgType = 'image';
          card.bgImageDataUrl = opt.dataUrl;
        }
        return next;
      });
    } catch (e) {
      toast('error', `${tr('tv.imageOptError')}: ${errorText(e)}`);
    } finally {
      setOptimizing(false);
    }
  };

  const resolveDisplayKioskUrl = (screenId: string): string | null => {
    const cleanScreen = screenId.trim() || DEFAULT_TV_SCREEN_ID;
    const lanBase = serverUrls.find((u) => !u.includes('127.0.0.1')) ?? serverUrls[0] ?? '';
    if (lanBase) {
      const base = lanBase.replace(/\/$/, '');
      return cleanScreen === DEFAULT_TV_SCREEN_ID ? `${base}/` : `${base}/?screen=${encodeURIComponent(cleanScreen)}`;
    }
    const rawSite = settings.site.url.trim();
    if (rawSite) {
      try {
        const origin = new URL(rawSite).origin;
        return cleanScreen === DEFAULT_TV_SCREEN_ID
          ? `${origin}/tv`
          : `${origin}/tv?screen=${encodeURIComponent(cleanScreen)}`;
      } catch {
        // ignore invalid URL
      }
    }
    return null;
  };

  const handleDisplayOpen = async (pc: PcRecord) => {
    const screenId = pc.screenId || runtimes[pc.id]?.info?.screenId || DEFAULT_TV_SCREEN_ID;
    const url = resolveDisplayKioskUrl(screenId);
    if (!url) {
      toast('warn', tr('tv.displayNoKioskUrl'));
      return;
    }
    const busyId = `${pc.id}:open`;
    setDisplayBusyKey(busyId);
    try {
      const res = await api.displayOpen(pc.id, url);
      toast(res.ok ? 'ok' : 'error', res.message);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setDisplayBusyKey(null);
    }
  };

  const handleDisplayReload = async (pc: PcRecord) => {
    const busyId = `${pc.id}:reload`;
    setDisplayBusyKey(busyId);
    try {
      const res = await api.displayReload(pc.id);
      toast(res.ok ? 'ok' : 'error', res.message);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setDisplayBusyKey(null);
    }
  };

  const handleDisplayPower = async (pc: PcRecord, state: DisplayPowerState) => {
    const busyId = `${pc.id}:power:${state}`;
    setDisplayBusyKey(busyId);
    try {
      const res = await api.displayPower(pc.id, state);
      const methodKey = res.method ? DISPLAY_METHOD_KEY[res.method] : undefined;
      const suffix = methodKey ? ` (${tr(methodKey)})` : '';
      toast(res.ok ? 'ok' : 'error', `${res.message}${suffix}`);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setDisplayBusyKey(null);
    }
  };

  const handleDisplayWake = async (pc: PcRecord) => {
    const busyId = `${pc.id}:wake`;
    setDisplayBusyKey(busyId);
    try {
      const res = await api.runAction('wake', [pc.id]);
      const first = res[0];
      toast(first?.ok ? 'ok' : 'error', first?.message ?? 'WoL');
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setDisplayBusyKey(null);
    }
  };

  const handleDisplayScreenshot = async (pc: PcRecord) => {
    setDisplayShot({ pc, loading: true, data: null, error: null });
    try {
      const data = await api.diagScreenshot(pc.id);
      setDisplayShot({ pc, loading: false, data, error: null });
    } catch (e) {
      setDisplayShot({ pc, loading: false, data: null, error: errorText(e) });
    }
  };

  const getWifiDraft = (cardId: string): WifiDraft =>
    wifiDrafts[cardId] ?? { open: false, ssid: '', password: '', security: 'WPA' };

  const patchWifiDraft = (cardId: string, patch: Partial<WifiDraft>) => {
    setWifiDrafts((prev) => ({
      ...prev,
      [cardId]: { ...(prev[cardId] ?? { open: false, ssid: '', password: '', security: 'WPA' }), ...patch },
    }));
  };

  const handleAddQrPreset = (preset: 'wifi' | 'site' | 'social' | 'upload') => {
    requireOwner(tr('tv.unlockHint'), () => {
      if (!draft || draft.qrCards.length >= TV_LIMITS.maxQrCards) return;
      const id = nextUniqueId(
        'qr',
        draft.qrCards.map((c) => c.id),
      );
      const isWifi = preset === 'wifi';
      const isSite = preset === 'site';
      const isSocial = preset === 'social';
      const isUpload = preset === 'upload';
      const label =
        isWifi
          ? tr('tv.qrPresetWifi')
          : isSite
            ? tr('tv.qrPresetSite')
            : isSocial
              ? tr('tv.qrPresetSocial')
              : tr('tv.qrPresetUpload');
      const bgColor = isWifi ? '#132238' : isSite ? '#0f242c' : isSocial ? '#221536' : '#161b26';
      mutateDraft((next) => {
        if (next.qrCards.length >= TV_LIMITS.maxQrCards) return;
        next.qrCards.push({
          id,
          enabled: true,
          label,
          sublabel: '',
          qrSource: isUpload ? 'upload' : 'generate',
          qrText: isSite ? settings.site.url.trim() : '',
          bgType: 'color',
          bgColor,
          scope: isWifi || isUpload ? 'lan' : 'both',
        });
      });
      if (isWifi) {
        patchWifiDraft(id, { open: true });
      }
    });
  };

  /** The admin's own name, else "Телевізор N" by the TV's stable number. */
  const screenDisplayName = (scr: { id: string; name?: string }) =>
    scr.name?.trim() || tr('tv.tvNumber', { n: screenNumberOf(scr.id) });

  /** Display agent (TV stick / mini PC) that opens this screen, if any: it can switch the TV itself on and off. */
  const displayPcFor = (screenId: string) => displayPcs.find((dp) => (dp.screenId || DEFAULT_TV_SCREEN_ID) === screenId) ?? null;

  /** Runs the action confirmed in the "before → after" panel on the selected TV. */
  const handleActionConfirm = (req: TvActionRequest) => {
    const screenId = previewScreenId;
    const label = screenDisplayName(displayedScreens.find((s) => s.id === screenId) ?? { id: screenId });
    if (req.kind === 'identify' || req.kind === 'reload') {
      handleScreenCommand(screenId, req.kind, label);
      setActionPreview(null);
      return;
    }
    if (req.kind === 'power-off' || req.kind === 'power-on') {
      const pc = displayPcFor(screenId);
      if (pc) void handleDisplayPower(pc, req.kind === 'power-off' ? 'off' : 'on');
      setActionPreview(null);
      return;
    }
    const nextType = req.layout;
    if (!draft || !nextType) return;
    requireOwner(tr('tv.unlockHint'), () => {
      // The layout change is saved at once (with any other unsaved TV edits, which the panel warned about),
      // so what the panel promised as "after" is what the TV shows.
      const next = cloneConfig(draft);
      applyLayoutInto(next, screenId, nextType);
      setActionBusy(true);
      void persistDraft(next)
        .then(() => {
          toast('ok', tr('tv.act.layoutDone', { name: label, layout: tr(STUDIO_SCENE_TYPE_KEY[nextType]) }));
          afterLayoutChange(nextType);
          setActionPreview(null);
        })
        .catch((e) => toast('error', errorText(e)))
        .finally(() => setActionBusy(false));
    });
  };

  if (!draft) {
    return <div className="loading">...</div>;
  }

  const serverRunning = Boolean(serverStatus?.running);
  const serverClients = serverStatus?.clients ?? 0;
  const serverUrls = serverStatus?.urls ?? [];
  const serverErrorText = tvServerErrorText(t, serverStatus);
  const serverBaseUrl = serverUrls[0] ?? '';

  const draftScenes = draft.scenes?.length ? draft.scenes : [{ id: DEFAULT_TV_SCENE_ID, name: 'Map + Promo', type: 'map_promo' as const }];
  // "What will be shown at …": the datetime-local value is club wall time (Europe/Warsaw), not the PC's zone.
  // Plain computations (no hooks): this code runs after the early return above.
  const previewAtIso = previewAtInput.trim() ? sanitizeTimestampIso(previewAtInput.trim()) : null;
  const previewNowDate = previewAtIso ? new Date(previewAtIso) : new Date();
  const resolvedPreview = resolveScreenState(draft, previewScreenId, previewNowDate, WARSAW_TIMEZONE);
  const resolvedPreviewSceneName =
    draftScenes.find((s) => s.id === resolvedPreview.scene.id)?.name || resolvedPreview.scene.id;

  const activePreviewScene = previewManualScene
    ? (draftScenes.find((s) => s.id === previewSceneId) ?? draftScenes[0])
    : (draftScenes.find((s) => s.id === resolvedPreview.scene.id) ?? draftScenes[0]);
  const effectivePreviewSlides = previewManualScene ? enabledSlides : resolvedPreview.slides;
  const activePreviewSlide = effectivePreviewSlides[previewSlideIdx] ?? effectivePreviewSlides[0] ?? null;
  const expiredSlidesCount = draft.slides.filter((s) => isSlideExpired(s)).length;
  const lastPub = publishStatus?.lastResult ?? null;
  const lastPubAt = publishStatus?.lastPublishAt ?? null;
  const onlineScreensCount = displayedScreens.filter((s) => s.online).length;
  const livePreviewUrl = (() => {
    if (!serverRunning || !serverStatus?.port) return '';
    const params = new URLSearchParams();
    if (previewScreenId && isValidTvScreenId(previewScreenId)) {
      params.set('screen', previewScreenId.trim());
    }
    if (previewManualScene && activePreviewScene.id) {
      params.set('scene', activePreviewScene.id);
    }
    if (previewAtIso) {
      params.set('at', previewAtIso);
    }
    params.set('lang', draft.lang);
    return `http://127.0.0.1:${serverStatus.port}/?${params.toString()}`;
  })();
  const livePreviewReloadKey = `${livePreviewUrl}|${previewSeq}`;
  const livePreviewFailed = livePreviewFailedKey === livePreviewReloadKey;
  const showLivePreview = serverRunning && Boolean(livePreviewUrl) && !livePreviewFailed;

  const studioScreens: TvScreenStatus[] =
    displayedScreens.length > 0
      ? displayedScreens
      : [
          {
            id: DEFAULT_TV_SCREEN_ID,
            name: '',
            sceneId: draftScenes[0].id,
            source: 'config',
            online: false,
            tabCount: 0,
            width: 0,
            height: 0,
            lastSeen: null,
          },
        ];
  const activeScreenStatus = studioScreens.find((s) => s.id === previewScreenId) ?? studioScreens[0];
  const activeCfgScreen = (draft.screens ?? []).find((s) => s.id === previewScreenId);
  const activeScreenLabel = activeScreenStatus ? screenDisplayName(activeScreenStatus) : tr('tv.defaultScreenName');
  const activeScreenCanControl = Boolean(serverRunning && isValidTvScreenId(previewScreenId));
  const slideLayoutSupportsSlides =
    activePreviewScene.type === 'map_promo' || activePreviewScene.type === 'promo_full' || activePreviewScene.type === 'night';
  const layoutSupportsQr = activePreviewScene.type === 'map_promo';

  const setupTabs: Array<{ id: SetupTab; label: string; icon: ReactNode; dotOn?: boolean; badge?: string }> = [
    { id: 'lan', label: tr('tv.setup.lan'), icon: <Tv size={15} />, dotOn: serverRunning },
    { id: 'site', label: tr('tv.setup.site'), icon: <Globe size={15} />, dotOn: Boolean(tvEndpointUrl) },
    { id: 'displays', label: tr('tv.setup.displays'), icon: <Monitor size={15} />, badge: `${onlineScreensCount}/${displayedScreens.length}` },
    { id: 'scenes', label: tr('tv.setup.scenes'), icon: <Layers size={15} />, badge: `${draftScenes.length}` },
  ];
  const activeSetupTab = setupTabs.find((x) => x.id === setupTab)!;

  return (
    <div className="tv-studio">
      {/* Hidden file inputs */}
      <input
        ref={addSlideInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleAddSlidesFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceSlideInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleReplaceSlideFile(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={qrCodeInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleQrCodeUpload(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={qrBgInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleQrBgUpload(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="toolbar">
        <div className="toolbar-row">
          <div className="tv-screen-pills" role="tablist" aria-label={tr('tv.title')}>
            {[...studioScreens].sort((a, b) => screenNumberOf(a.id) - screenNumberOf(b.id)).map((scr) => {
              const scrScene = draftScenes.find((s) => s.id === scr.sceneId) ?? draftScenes[0];
              const isSelected = previewScreenId === scr.id;
              return (
                <button
                  key={scr.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`tv-screen-pill tv-screen-pill-tv ${isSelected ? 'active' : ''}`}
                  title={tr('tv.pickerRenameHint')}
                  onClick={() => {
                    setPreviewScreenId(scr.id);
                    setPreviewManualScene(false);
                    setRenamingScreen(false);
                    if (mode === 'setup') setMode('studio');
                  }}
                  onDoubleClick={() => {
                    setPreviewScreenId(scr.id);
                    if (mode === 'setup') setMode('studio');
                    requireOwner(tr('tv.unlockHint'), () => setRenamingScreen(true));
                  }}
                >
                  <TvNumberBadge n={screenNumberOf(scr.id)} active={isSelected} />
                  <span className="tv-screen-pill-text">
                    <span className="tv-screen-pill-name">
                      <span className={`tv-screen-dot ${scr.online ? 'on' : 'off'}`} />
                      {screenDisplayName(scr)}
                    </span>
                    <span className="tv-screen-layout-tag">{tr(STUDIO_SCENE_TYPE_KEY[scrScene.type])}</span>
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              className="btn small ghost"
              disabled={studioScreens.length >= TV_LIMITS.maxScreens}
              onClick={() => setAddScreenOpen((o) => !o)}
            >
              {tr('tv.addScreenQuick')}
            </button>
          </div>

          <span className="spacer" />

          <Segmented<TvMode>
            value={mode}
            onChange={setMode}
            options={[
              {
                value: 'studio',
                label: (
                  <span className="seg-icon">
                    <Tv size={14} /> {tr('tv.modeStudio')}
                  </span>
                ),
              },
              {
                value: 'setup',
                label: (
                  <span className="seg-icon">
                    <Settings size={14} /> {tr('tv.modeSetup')}
                  </span>
                ),
              },
            ]}
          />

          <span className={`badge ${serverStatus?.error ? 'st-error' : serverRunning ? 'st-online' : 'st-offline'}`}>
            <span className="dot" />
            {serverRunning ? tr('tv.serverOnline') : tr('tv.serverOffline')} · {tr('tv.clientsConnected', { count: serverClients })}
          </span>

          <button
            type="button"
            className="btn small"
            disabled={!serverRunning}
            onClick={() => handleOpenPreview({ sceneId: activePreviewScene.id, screenId: previewScreenId, at: previewAtIso ?? undefined })}
          >
            <ExternalLink size={13} /> {tr('tv.quickOpenPreview')}
          </button>

          {tvEndpointUrl && (
            <button type="button" className="btn small primary" disabled={publishing || saving} onClick={handlePublish}>
              {publishing ? <LoaderCircle size={13} className="spin" /> : <Send size={13} />}
              {publishing ? tr('tv.publishingBtn') : tr('tv.publishBtn')}
            </button>
          )}
        </div>

        {addScreenOpen && (
          <div className="tv-add-screen-bar">
            <input
              className="input mono"
              style={{ width: 180 }}
              maxLength={32}
              value={newScreenId}
              placeholder={tr('tv.screensAddIdPlaceholder')}
              onChange={(e) => setNewScreenId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleAddScreen();
                  setAddScreenOpen(false);
                }
              }}
            />
            <input
              className="input"
              style={{ width: 200 }}
              maxLength={60}
              value={newScreenName}
              placeholder={tr('tv.screensAddNamePlaceholder')}
              onChange={(e) => setNewScreenName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleAddScreen();
                  setAddScreenOpen(false);
                }
              }}
            />
            <button
              type="button"
              className="btn small primary"
              onClick={() => {
                const nextId = newScreenId.trim();
                handleAddScreen();
                if (isValidTvScreenId(nextId)) {
                  setPreviewScreenId(nextId);
                  setAddScreenOpen(false);
                }
              }}
            >
              <Plus size={14} /> {tr('tv.screensAddBtn')}
            </button>
          </div>
        )}
      </div>

      {!isOwner && (
        <div className="notice warn" style={{ margin: '10px 16px 0', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Lock size={16} />
            <div>
              <strong>{tr('role.unlockTitle')}:</strong> {tr('tv.unlockHint')}
            </div>
          </div>
          <button type="button" className="btn small" onClick={() => openUnlock(tr('tv.unlockHint'))}>
            <Lock size={13} /> {tr('tv.unlockBtn')}
          </button>
        </div>
      )}

      {/* Setup view: canonical Discord 4-tab split-view */}
      {mode === 'setup' && (
        <div className="settings-layout tv-setup-layout">
          <aside className="settings-nav">
            <div className="settings-nav-head">{tr('tv.modeSetup')}</div>
            <div className="schedule-nav-sub">{tr('tv.subtitle')}</div>
            {setupTabs.map((stItem) => (
              <button
                key={stItem.id}
                type="button"
                className={`settings-nav-item ${setupTab === stItem.id ? 'active' : ''}`}
                onClick={() => setSetupTab(stItem.id)}
              >
                {stItem.icon}
                <span>{stItem.label}</span>
                {stItem.dotOn !== undefined && <span className={`settings-nav-dot ${stItem.dotOn ? 'on' : 'off'}`} />}
                {stItem.badge !== undefined && <span className="settings-nav-badge">{stItem.badge}</span>}
              </button>
            ))}
          </aside>

          <div className="settings-body">
            <div className="settings-cat-head">
              <div>
                <h1>{activeSetupTab.label}</h1>
                <p className="settings-cat-sub">{tr('tv.subtitle')}</p>
              </div>
              {activeSetupTab.badge ? (
                <span className="schedule-status-pill on">{activeSetupTab.badge}</span>
              ) : (
                <span className={`schedule-status-pill ${activeSetupTab.dotOn ? 'on' : 'off'}`}>
                  {activeSetupTab.id === 'lan'
                    ? serverRunning
                      ? tr('tv.serverOnline')
                      : tr('tv.serverOffline')
                    : tvEndpointUrl
                      ? tr('tv.publishBtn')
                      : tr('tv.serverOffline')}
                </span>
              )}
            </div>

            {onSettingsSaved && (
              <GuideCard
                guideKey={`tv.setup.${setupTab}`}
                defaultText={tr(SETUP_GUIDE_KEYS[setupTab])}
                settings={settings}
                onSaved={onSettingsSaved}
              />
            )}

      {/* LAN TV Server */}
      {setupTab === 'lan' && (
        <section className="section">
          <h2>
            <Tv size={17} /> {tr('tv.serverTitle')}
          </h2>
          <div className="hint">{tr('tv.serverDesc')}</div>

          <Option
            title={tr('tv.localServerEnabled')}
            desc={tr('tv.localServerEnabledDesc')}
            on={draft.localServerEnabled}
            onChange={(v) => mutateDraft((d) => void (d.localServerEnabled = v))}
          />

          <div className="form-grid" style={{ marginTop: 10 }}>
            <div className="field">
              <label>{tr('tv.serverPort')}</label>
              <input
                className="input mono"
                type="number"
                min={TV_LIMITS.minPort}
                max={TV_LIMITS.maxPort}
                value={draft.localServerPort}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  mutateDraft((d) => {
                    d.localServerPort = Number.isFinite(val) ? val : TV_LIMITS.minPort;
                  });
                }}
                onBlur={() => {
                  const clamped = clampInt(draft.localServerPort, TV_LIMITS.minPort, TV_LIMITS.maxPort, 7425);
                  if (clamped !== draft.localServerPort) {
                    mutateDraft((d) => void (d.localServerPort = clamped));
                  }
                }}
              />
              <span className="hint">{tr('tv.serverPortHint')}</span>
            </div>

            <div className="field">
              <label>{tr('tv.serverStatus')}</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, flexWrap: 'wrap' }}>
                <span className={`badge ${serverStatus?.error ? 'st-error' : serverRunning ? 'st-online' : 'st-offline'}`}>
                  <span className="dot" />
                  {serverRunning ? tr('tv.serverOnline') : tr('tv.serverOffline')}
                </span>
                <span className="badge" style={{ background: 'var(--panel-2)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                  {tr('tv.clientsConnected', { count: serverClients })}
                </span>
              </div>
            </div>
          </div>

          {serverErrorText && (
            <div className="errors" style={{ marginTop: 10, marginBottom: 0 }}>
              {serverErrorText}
            </div>
          )}

          {retryRemainingSec !== null && (
            <div className="hint tv-retry-hint" style={{ marginTop: 8 }}>
              <LoaderCircle size={13} className="spin" />
              {tr('tv.serverRetryIn', {
                attempt: serverStatus?.retryAttempt ?? 1,
                sec: retryRemainingSec,
              })}
            </div>
          )}

          <div className="field" style={{ marginTop: 12 }}>
            <label>{tr('tv.lanUrls')}</label>
            {serverUrls.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {serverUrls.map((url) => (
                  <div
                    key={url}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '5px 8px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-2)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <button
                      type="button"
                      className="btn ghost small mono"
                      style={{ padding: 0, height: 'auto', color: 'var(--accent)', flex: 1, justifyContent: 'flex-start', overflow: 'hidden', textOverflow: 'ellipsis' }}
                      onClick={() => handleCopyUrl(url)}
                      title={tr('tv.copyUrl')}
                    >
                      {url}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      onClick={() => handleCopyUrl(url)}
                      title={tr('tv.copyUrl')}
                    >
                      {copiedUrl === url ? <Check size={14} color="var(--ok)" /> : <Copy size={14} />}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="hint">{tr('tv.serverNoUrls')}</div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={() => handleOpenPreview()}>
              <ExternalLink size={15} /> {tr('tv.openPreview')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={restartingServer || !draft.localServerEnabled}
              onClick={handleRestartServer}
            >
              <RefreshCw size={15} className={restartingServer ? 'spin' : undefined} />
              {restartingServer ? tr('tv.serverRestarting') : tr('tv.serverRestartBtn')}
            </button>
          </div>

          <div className="tv-server-logs-wrap">
            <div className="tv-server-logs-head">
              <label>{tr('tv.serverLogsTitle')}</label>
              <span className="dim" style={{ fontSize: 11.5 }}>
                {orderedServerLogs.length} / {TV_SERVER_MAX_LOGS}
              </span>
            </div>
            {orderedServerLogs.length > 0 ? (
              <div className="tv-server-log" role="log" aria-live="polite">
                {orderedServerLogs.map((entry) => (
                  <div key={entry.id} className="tv-server-log-row">
                    <span className="tv-server-log-ts">{fmtLogTime(entry.ts, locale)}</span>
                    <span className={`tv-server-log-lvl lv-${entry.level}`}>{tvLogLevelText(t, entry.level)}</span>
                    <span className="tv-server-log-msg">{tvLogText(t, entry)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="tv-server-log-empty">{tr('tv.serverLogsEmpty')}</div>
            )}
          </div>
        </section>
      )}

      {setupTab === 'site' && (
        <section className="section">
          <h2>
            <Globe size={17} /> {tr('tv.displayTitle')}
          </h2>
          <div className="hint">{tr('tv.displayDesc')}</div>

          <Option
            title={tr('tv.autoPublish')}
            desc={tr('tv.autoPublishDesc')}
            on={draft.autoPublish !== false}
            onChange={(v) => mutateDraft((d) => void (d.autoPublish = v))}
          />

          <div className="form-grid" style={{ marginTop: 10 }}>
            <div className="field">
              <label>{tr('tv.displayLang')}</label>
              <div>
                <Segmented<TvLang>
                  value={draft.lang}
                  options={[
                    { value: 'pl', label: 'PL' },
                    { value: 'ua', label: 'UA' },
                    { value: 'en', label: 'EN' },
                  ]}
                  onChange={(lang) => mutateDraft((d) => void (d.lang = lang))}
                />
              </div>
            </div>

            <div className="field">
              <label>{tr('tv.defaultDuration')}</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  className="input mono"
                  style={{ width: 96 }}
                  type="number"
                  min={TV_LIMITS.minDurationSec}
                  max={TV_LIMITS.maxDurationSec}
                  value={draft.defaultSlideDurationSec}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    mutateDraft((d) => {
                      d.defaultSlideDurationSec = Number.isFinite(val) ? val : TV_LIMITS.defaultDurationSec;
                    });
                  }}
                  onBlur={() => {
                    const clamped = clampInt(
                      draft.defaultSlideDurationSec,
                      TV_LIMITS.minDurationSec,
                      TV_LIMITS.maxDurationSec,
                      TV_LIMITS.defaultDurationSec,
                    );
                    if (clamped !== draft.defaultSlideDurationSec) {
                      mutateDraft((d) => void (d.defaultSlideDurationSec = clamped));
                    }
                  }}
                />
                <span className="muted">{tr('tv.secondsUnit')}</span>
              </div>
              <span className="hint">{tr('tv.defaultDurationHint')}</span>
            </div>

            <div className="field full">
              <label>{tr('tv.websiteEndpoint')}</label>
              {tvEndpointUrl ? (
                <div
                  className="mono"
                  style={{
                    padding: '7px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-2)',
                    border: '1px solid var(--border)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tvEndpointUrl}
                </div>
              ) : (
                <div className="notice" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>{tr('tv.websiteNotConfigured')}</span>
                  {onOpenSiteTab && (
                    <button type="button" className="btn small" onClick={onOpenSiteTab}>
                      {tr('tv.openSiteSettings')}
                    </button>
                  )}
                </div>
              )}
              {tvEndpointUrl && !settings.site.token.trim() && (
                <span className="hint" style={{ color: 'var(--warn)' }}>
                  {tr('tv.websiteTokenMissing')}
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn primary"
              disabled={publishing || saving || !tvEndpointUrl}
              onClick={handlePublish}
            >
              {publishing ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />}
              {publishing ? tr('tv.publishingBtn') : tr('tv.publishBtn')}
            </button>

            {lastPub ? (
              <span className={`result-chip ${lastPub.ok ? 's-ok' : 's-error'}`}>
                {lastPub.ok ? <CircleCheck size={15} /> : <CircleX size={15} />}
                {lastPub.ok
                  ? lastPub.bytes
                    ? tr('tv.publishOkStatusBytes', {
                        time: lastPubAt ? fmtDateTime(lastPubAt, locale, tr('common.todayTime')) : '—',
                        kb: Math.max(1, Math.round(lastPub.bytes / 1024)),
                      })
                    : tr('tv.publishOkStatus', {
                        time: lastPubAt ? fmtDateTime(lastPubAt, locale, tr('common.todayTime')) : '—',
                      })
                  : tr('tv.publishFailStatus', { error: tvPublishErrorText(t, lastPub) })}
              </span>
            ) : (
              <span className="dim">{tr('tv.neverPublished')}</span>
            )}
          </div>
          {dirty && tvEndpointUrl && (
            <div className="hint" style={{ marginTop: 6 }}>
              {tr('tv.publishAutoSaveHint')}
            </div>
          )}

          <TvRemoteStatusBox
            publishStatus={publishStatus}
            hasEndpoint={Boolean(tvEndpointUrl)}
            checking={checkingRemote}
            onCheck={() => void checkRemote()}
          />
        </section>
      )}

      {/* Registered TV Screens table (LAN SSE + remote site heartbeats + saved screen names) */}
      {setupTab === 'displays' && (() => {
        const connectUrl =
          resolveDisplayKioskUrl(DEFAULT_TV_SCREEN_ID) ??
          (serverUrls[0] ? `${serverUrls[0].replace(/\/$/, '')}/` : `http://127.0.0.1:${draft.localServerPort}/`);
        const connectQr = safeQrDataUrl(connectUrl);
        return (
          <>
            <section className="section tv-connect-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                <h2 style={{ margin: 0 }}>
                  <Tv size={17} /> {tr('tv.connectGuideTitle')}
                </h2>
                <span className="spacer" />
                <button type="button" className="btn small primary" onClick={() => setMode('studio')}>
                  <LayoutGrid size={13} /> {tr('tv.backToStudioBtn')}
                </button>
              </div>
              <div className="tv-connect-steps">
                <div className="tv-connect-step">
                  <strong>{tr('tv.connectStep1Title')}</strong>
                  <p className="hint" style={{ margin: 0 }}>{tr('tv.connectStep1Desc')}</p>
                  <div className="tv-connect-url-row">
                    <code className="mono">{connectUrl}</code>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => handleCopyUrl(connectUrl)}
                      title={tr('tv.copyUrl')}
                    >
                      {copiedUrl === connectUrl ? <Check size={13} color="var(--ok)" /> : <Copy size={13} />}
                    </button>
                  </div>
                  {connectQr.dataUrl && (
                    <div className="tv-connect-qr">
                      <img src={connectQr.dataUrl} alt="TV QR" />
                    </div>
                  )}
                </div>
                <div className="tv-connect-step">
                  <strong>{tr('tv.connectStep2Title')}</strong>
                  <p className="hint" style={{ margin: 0 }}>{tr('tv.connectStep2Desc')}</p>
                </div>
                <div className="tv-connect-step">
                  <strong>{tr('tv.connectStep3Title')}</strong>
                  <p className="hint" style={{ margin: 0 }}>{tr('tv.connectStep3Desc')}</p>
                </div>
              </div>
            </section>
      <section className="section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
          <h2 style={{ margin: 0 }}>
            <Monitor size={17} /> {tr('tv.screensTitle')}
          </h2>
          <span className="pill">{displayedScreens.length}</span>
          <span className="spacer" />
          <button
            type="button"
            className="btn small"
            disabled={screensLoading}
            onClick={() => void refreshScreens(true)}
          >
            <RefreshCw size={13} className={screensLoading ? 'spin' : undefined} />
            {tr('tv.screensRefresh')}
          </button>
        </div>
        <div className="hint">{tr('tv.screensDesc')}</div>

        <div className="tv-screens-add">
          <input
            className="input mono"
            style={{ maxWidth: 220 }}
            maxLength={32}
            value={newScreenId}
            placeholder={tr('tv.screensAddIdPlaceholder')}
            onChange={(e) => setNewScreenId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddScreen();
              }
            }}
          />
          <input
            className="input"
            style={{ maxWidth: 260 }}
            maxLength={60}
            value={newScreenName}
            placeholder={tr('tv.screensAddNamePlaceholder')}
            onChange={(e) => setNewScreenName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddScreen();
              }
            }}
          />
          <button type="button" className="btn small" onClick={handleAddScreen} disabled={!newScreenId.trim()}>
            <Plus size={14} /> {tr('tv.screensAddBtn')}
          </button>
        </div>

        {screensRemoteError && (
          <div className="hint" style={{ color: 'var(--warn)', marginBottom: 8 }}>
            {screensRemoteError === 'insecure_url' ? t('site.insecureUrl') : screensRemoteError}
          </div>
        )}

        {displayedScreens.length > 0 ? (
          <div className="tv-screens-table-wrap">
            <table className="tv-screens-table">
              <thead>
                <tr>
                  <th>{tr('tv.screensColId')}</th>
                  <th>{tr('tv.screensColName')}</th>
                  <th>{tr('tv.screensColScene')}</th>
                  <th>{tr('tv.screensColSchedule')}</th>
                  <th>{tr('tv.screensColStatus')}</th>
                  <th>{tr('tv.screensColResolution')}</th>
                  <th>{tr('tv.screensColLastSeen')}</th>
                  <th style={{ textAlign: 'right' }}>{tr('tv.screensColActions')}</th>
                </tr>
              </thead>
              <tbody>
                {displayedScreens.map((scr) => {
                  const baseLanUrl = serverUrls[0] ?? '';
                  const screenLanUrl = baseLanUrl
                    ? scr.id === DEFAULT_TV_SCREEN_ID
                      ? `${baseLanUrl}/`
                      : `${baseLanUrl}/?screen=${encodeURIComponent(scr.id)}`
                    : '';
                  const sourceLabel =
                    scr.source === 'both'
                      ? tr('tv.screenSourceBoth')
                      : scr.source === 'site'
                        ? tr('tv.screenSourceSite')
                        : scr.source === 'config'
                          ? tr('tv.screenSourceConfig')
                          : tr('tv.screenSourceLan');
                  const idBusy = screenCmdBusy === `${scr.id}:identify`;
                  const reloadBusy = screenCmdBusy === `${scr.id}:reload`;
                  const canLanControl = scr.tabCount > 0;
                  const cfgScreen = draft.screens?.find((x) => x.id === scr.id);
                  const ruleCount = cfgScreen?.schedule?.length ?? 0;
                  const isScheduleOpen = expandedScheduleScreenId === scr.id;
                  const linkedAgents = displayPcs.filter((dp) => (dp.screenId || DEFAULT_TV_SCREEN_ID) === scr.id);
                  return (
                    <Fragment key={scr.id}>
                      <tr>
                        <td className="tv-screen-id-cell">
                          <code className="mono">{scr.id}</code>
                          {screenLanUrl && (
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              onClick={() => handleCopyUrl(screenLanUrl)}
                              title={tr('tv.screensCopyUrl')}
                            >
                              {copiedUrl === screenLanUrl ? <Check size={12} color="var(--ok)" /> : <Copy size={12} />}
                            </button>
                          )}
                        </td>
                        <td>
                          <input
                            className="input"
                            maxLength={60}
                            value={scr.name ?? ''}
                            placeholder={tr('tv.screenNamePlaceholder')}
                            onChange={(e) => handleScreenNameChange(scr.id, e.target.value)}
                          />
                        </td>
                        <td>
                          <select
                            className="input"
                            style={{ minWidth: 140 }}
                            value={draftScenes.some((s) => s.id === scr.sceneId) ? scr.sceneId : draftScenes[0].id}
                            onChange={(e) => handleScreenSceneChange(scr.id, e.target.value)}
                          >
                            {draftScenes.map((sc) => (
                              <option key={sc.id} value={sc.id}>
                                {sc.name || sc.id}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={`btn small${isScheduleOpen ? ' primary' : ''}`}
                            onClick={() => setExpandedScheduleScreenId((cur) => (cur === scr.id ? null : scr.id))}
                          >
                            <Calendar size={12} /> {tr('tv.screensScheduleBtn', { count: ruleCount })}
                          </button>
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span className={`badge ${scr.online ? 'st-online' : 'st-offline'}`}>
                              <span className="dot" />
                              {scr.online ? tr('tv.screenOnline') : tr('tv.screenOffline')}
                            </span>
                            {scr.tabCount > 0 && (
                              <span className="pill">{tr('tv.screenTabs', { count: scr.tabCount })}</span>
                            )}
                            {linkedAgents.map((dp) => (
                              <span key={dp.id} className="pill">
                                {tr('tv.displayAgentBadge', { id: dp.id })}
                              </span>
                            ))}
                            <span className="tv-screen-source">{sourceLabel}</span>
                          </div>
                        </td>
                        <td className="mono">
                          {scr.width > 0 && scr.height > 0 ? `${scr.width}×${scr.height}` : '—'}
                        </td>
                        <td className="dim">
                          {scr.lastSeen ? fmtDateTime(scr.lastSeen, locale, tr('common.todayTime')) : '—'}
                        </td>
                        <td>
                          <div className="tv-screen-actions">
                            <button
                              type="button"
                              className="btn small"
                              disabled={!canLanControl || idBusy}
                              onClick={() => handleScreenCommand(scr.id, 'identify', screenDisplayName(scr))}
                              title={tr('tv.screenIdentify')}
                            >
                              <Crosshair size={13} /> {tr('tv.screenIdentify')}
                            </button>
                            <button
                              type="button"
                              className="btn small"
                              disabled={!canLanControl || reloadBusy}
                              onClick={() => handleScreenCommand(scr.id, 'reload')}
                              title={tr('tv.screenReload')}
                            >
                              <RefreshCw size={13} className={reloadBusy ? 'spin' : undefined} /> {tr('tv.screenReload')}
                            </button>
                            {scr.source === 'config' && !scr.online && (
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ width: 28, height: 28 }}
                                onClick={() => handleRemoveConfigScreen(scr.id)}
                                title={tr('tv.deleteSlide')}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isScheduleOpen && (
                        <tr>
                          <td colSpan={8} style={{ padding: '10px 12px', background: 'var(--bg)' }}>
                            <TvScheduleEditor
                              screenId={scr.id}
                              screenTheme={cfgScreen?.seasonalTheme}
                              schedule={cfgScreen?.schedule ?? []}
                              scenes={draftScenes}
                              tr={tr}
                              onChangeTheme={(nextTheme) =>
                                mutateDraft((d) => {
                                  const list = Array.isArray(d.screens) ? d.screens : [];
                                  let target = list.find((s) => s.id === scr.id);
                                  if (!target && list.length < TV_LIMITS.maxScreens) {
                                    target = { id: scr.id, name: scr.name ?? '', sceneId: scr.sceneId || draftScenes[0].id };
                                    list.push(target);
                                  }
                                  if (target) target.seasonalTheme = nextTheme;
                                  d.screens = list;
                                })
                              }
                              onChangeSchedule={(nextSchedule) =>
                                mutateDraft((d) => {
                                  const list = Array.isArray(d.screens) ? d.screens : [];
                                  let target = list.find((s) => s.id === scr.id);
                                  if (!target && list.length < TV_LIMITS.maxScreens) {
                                    target = { id: scr.id, name: scr.name ?? '', sceneId: scr.sceneId || draftScenes[0].id };
                                    list.push(target);
                                  }
                                  if (target) {
                                    target.schedule = nextSchedule.length > 0 ? nextSchedule : undefined;
                                  }
                                  d.screens = list;
                                })
                              }
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="hint" style={{ marginBottom: 0 }}>
            {tr('tv.screensEmpty')}
          </div>
        )}

        <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
            <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Tv size={15} /> {tr('tv.displayAgentsTitle')}
            </h3>
            <span className="pill">{displayPcs.length}</span>
            <span className="spacer" />
            {setPcs && (
              <button
                type="button"
                className="btn small primary"
                onClick={() =>
                  requireOwner(tr('tv.unlockHint'), () =>
                    setDisplayEditor({
                      pc: {
                        id: nextFreeId(pcs),
                        ip: '',
                        mac: '',
                        zone: 'Display',
                        role: 'display',
                        screenId: DEFAULT_TV_SCREEN_ID,
                      },
                      originalId: null,
                    }),
                  )
                }
              >
                <Plus size={14} /> {tr('tv.displayAddPcBtn')}
              </button>
            )}
          </div>
          <div className="hint" style={{ marginBottom: 10 }}>
            {tr('tv.displayAgentsDesc')}
          </div>

          {displayPcs.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {displayPcs.map((pc) => {
                const rt = runtimes[pc.id];
                const online = rt?.link === 'online';
                const disp = rt?.status?.display;
                const screenId = pc.screenId || rt?.info?.screenId || DEFAULT_TV_SCREEN_ID;
                const displayName = pc.name || `PC-${pc.id}`;
                return (
                  <div
                    key={pc.id}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-2)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 220 }}>
                      <span className={`badge ${online ? 'st-online' : 'st-offline'}`}>
                        <span className="dot" />
                        #{pc.id} {displayName}
                      </span>
                      <span className="mono dim" style={{ fontSize: 12 }}>
                        {pc.ip}
                      </span>
                      <span className="pill mono">{tr('tv.displayScreenLink', { screenId })}</span>
                      {online && disp && (
                        <>
                          <span className="pill">
                            {disp.running && disp.browser
                              ? tr('tv.displayBrowserRunning', { browser: disp.browser })
                              : tr('tv.displayBrowserStopped')}
                          </span>
                          <span className="pill">
                            {disp.cecAvailable ? tr('tv.displayCecYes') : tr('tv.displayCecNo')}
                          </span>
                        </>
                      )}
                    </div>
                    <span className="spacer" />
                    <div className="tv-screen-actions">
                      <button
                        type="button"
                        className="btn small"
                        disabled={!online || displayBusyKey !== null}
                        onClick={() => void handleDisplayOpen(pc)}
                      >
                        <ExternalLink size={13} /> {tr('tv.displayOpenBtn')}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!online || !disp?.url || displayBusyKey !== null}
                        onClick={() => void handleDisplayReload(pc)}
                      >
                        <RefreshCw size={13} className={displayBusyKey === `${pc.id}:reload` ? 'spin' : undefined} />{' '}
                        {tr('tv.displayReloadBtn')}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!online || displayBusyKey !== null}
                        onClick={() => void handleDisplayPower(pc, 'on')}
                      >
                        <Power size={13} /> {tr('tv.displayPowerOnBtn')}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!online || displayBusyKey !== null}
                        onClick={() => void handleDisplayPower(pc, 'off')}
                      >
                        <PowerOff size={13} /> {tr('tv.displayPowerOffBtn')}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!online}
                        onClick={() => void handleDisplayScreenshot(pc)}
                      >
                        <Camera size={13} /> {tr('tv.displayScreenshotBtn')}
                      </button>
                      {!online && pc.mac && (
                        <button
                          type="button"
                          className="btn small"
                          disabled={displayBusyKey !== null}
                          onClick={() => void handleDisplayWake(pc)}
                        >
                          <Power size={13} /> {tr('tv.displayWakeBtn')}
                        </button>
                      )}
                      {setPcs && (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => requireOwner(tr('tv.unlockHint'), () => setDisplayEditor({ pc, originalId: pc.id }))}
                          title={tr('tv.displayEditBtn')}
                        >
                          <Pencil size={13} /> {tr('tv.displayEditBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="hint" style={{ marginBottom: 0 }}>
              {tr('tv.displayAgentsEmpty')}
            </div>
          )}
        </div>
      </section>
          </>
        );
      })()}

      {/* TV Scenes Editor (all scenes in setup view) */}
      {setupTab === 'scenes' && (
      <TvScenesEditor
        scenes={draftScenes}
        availableTags={Array.from(new Set(draft.slides.flatMap((s) => s.tags ?? [])))}
        tr={tr}
        mutateDraft={mutateDraft}
        onSelectPreview={(sceneId) => {
          setPreviewSceneId(sceneId);
          setPreviewManualScene(true);
          setMode('studio');
        }}
        nextSceneId={(existing) => nextUniqueId('scene', existing).slice(0, 32)}
      />
      )}
          </div>
        </div>
      )}

      {/* Studio view: 3-step Flow Bar + Interactive Live Canvas + Contextual Inspector */}
      {mode === 'studio' && (
      <div className="tv-studio-body">
        <div className="tv-flow-bar">
          <div className="tv-flow-step">
            <span className="tv-flow-step-num">{tr('tv.step1Label')}</span>
            <div className="tv-flow-step-body">
              <TvNumberBadge n={screenNumberOf(previewScreenId)} size="sm" active />
              <span className={`tv-screen-dot ${activeScreenStatus?.online ? 'on' : 'off'}`} />
              {renamingScreen ? (
                <input
                  autoFocus
                  className="input"
                  style={{ height: 28, minWidth: 130, maxWidth: 190 }}
                  maxLength={60}
                  value={activeScreenStatus?.name ?? ''}
                  placeholder={tr('tv.tvNumber', { n: screenNumberOf(previewScreenId) })}
                  onChange={(e) => handleScreenNameChange(previewScreenId, e.target.value)}
                  onBlur={() => setRenamingScreen(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Escape') setRenamingScreen(false);
                  }}
                />
              ) : (
                <>
                  <strong>{activeScreenLabel}</strong>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 24, height: 24 }}
                    title={tr('tv.renameScreenTitle')}
                    onClick={() => setRenamingScreen(true)}
                  >
                    <Pencil size={12} />
                  </button>
                </>
              )}
            </div>
          </div>

          <ArrowRight size={15} className="tv-flow-arrow" />

          <div className="tv-flow-step">
            <span className="tv-flow-step-num">{tr('tv.step2Label')}</span>
            <div className="tv-flow-step-body">
              <LayoutMiniWireframe type={activePreviewScene.type} />
              <strong>{tr(STUDIO_SCENE_TYPE_KEY[activePreviewScene.type])}</strong>
              <button type="button" className="btn small" onClick={() => setLayoutPickerOpen(true)}>
                <LayoutGrid size={13} /> {tr('tv.changeLayoutBtn')}
              </button>
            </div>
          </div>

          <ArrowRight size={15} className="tv-flow-arrow" />

          <div className="tv-flow-step tv-flow-step-grow">
            <span className="tv-flow-step-num">{tr('tv.step3Label')}</span>
            <div className="tv-flow-step-body">
              <span className="dim" style={{ fontSize: 12 }}>
                {tr('tv.previewSummary', { slides: effectivePreviewSlides.length, cards: enabledCards.length })}
              </span>
              <span className="spacer" />
              {dirty ? (
                <button
                  type="button"
                  className="btn small primary tv-apply-pulse"
                  title={tr('tv.unsavedPreviewHint')}
                  disabled={saving}
                  onClick={handleSave}
                >
                  <Check size={13} /> {tr('tv.saveApplyBtn')}
                </button>
              ) : (
                <span className="tv-saved-pill">
                  <CircleCheck size={13} /> {tr('tv.savedReadyBadge')}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="tv-studio-stage">
          <div className="tv-canvas-col" ref={previewCardRef}>
      <section className="section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>
            <Monitor size={17} /> {activeScreenLabel}
          </h2>
          <button
            type="button"
            className="pill tv-layout-pill-btn"
            onClick={() => setLayoutPickerOpen(true)}
            title={tr('tv.changeLayoutBtn')}
          >
            {tr(STUDIO_SCENE_TYPE_KEY[activePreviewScene.type])}
          </button>
          <span className="spacer" />
          <button
            type="button"
            className={`btn small${previewTimeOpen || previewAtInput ? ' primary' : ''}`}
            onClick={() => setPreviewTimeOpen((v) => !v)}
          >
            <Clock size={13} /> {tr('tv.previewTimeToggle')}
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() =>
              handleOpenPreview({
                screenId: previewScreenId,
                sceneId: previewManualScene ? activePreviewScene.id : undefined,
                at: previewAtIso || undefined,
              })
            }
          >
            <ExternalLink size={13} /> {tr('tv.previewOpenScene')}
          </button>
          {effectivePreviewSlides.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {effectivePreviewSlides.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  aria-label={tr('tv.slideNum', { num: idx + 1 })}
                  onClick={() => setPreviewSlideIdx(idx)}
                  style={{
                    width: idx === previewSlideIdx ? 18 : 8,
                    height: 8,
                    borderRadius: 99,
                    border: 0,
                    cursor: 'pointer',
                    background: idx === previewSlideIdx ? 'var(--accent)' : 'var(--border-2)',
                    transition: 'width 0.15s, background 0.15s',
                  }}
                />
              ))}
            </div>
          )}
        </div>
        {(previewTimeOpen || previewAtInput) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <span className="muted">{tr('tv.previewAtLabel')}:</span>
              <input
                type="datetime-local"
                className="input mono"
                style={{ width: 175 }}
                value={previewAtInput}
                onChange={(e) => {
                  setPreviewAtInput(e.target.value);
                  setPreviewManualScene(false);
                }}
              />
            </label>
            {previewAtInput && (
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setPreviewAtInput('');
                  setPreviewManualScene(false);
                }}
              >
                {tr('tv.previewNowBtn')}
              </button>
            )}
          </div>
        )}
        <div className="hint" style={{ marginBottom: 10 }}>
          {tr('tv.previewResolvedSummary', {
            scene: resolvedPreviewSceneName,
            rule: resolvedPreview.matchedRule
              ? tr('tv.previewRuleMatched', { from: resolvedPreview.matchedRule.from, to: resolvedPreview.matchedRule.to })
              : tr('tv.previewRuleDefault'),
            slides: resolvedPreview.slides.length,
          })}
        </div>

        {serverRunning && livePreviewFailed && (
          <div className="notice warn" style={{ marginBottom: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <span>{tr('tv.livePreviewFailed')}</span>
            <button type="button" className="btn small" onClick={() => setPreviewSeq((n) => n + 1)}>
              <RefreshCw size={13} /> {tr('tv.livePreviewRetry')}
            </button>
          </div>
        )}

        {/* Live 16:9 TV viewport with clickable zone hotspots */}
        <div className="tv-canvas-box">
          {showLivePreview ? (
            <LiveTvPreviewFrame
              url={livePreviewUrl}
              title={tr('tv.previewTitle')}
              reloadKey={livePreviewReloadKey}
              onFailed={() => setLivePreviewFailedKey(livePreviewReloadKey)}
            />
          ) : activePreviewScene.type !== 'map_promo' ? (
            <TvSceneMiniPreview
              scene={activePreviewScene}
              slides={draft.slides}
              activeSlide={activePreviewSlide ?? undefined}
              siteContent={siteContent}
              resolveMediaUrl={(ref) => resolvePreviewMediaUrl(ref, serverBaseUrl, settings.site.url)}
              hud={resolveTvHud(draft, activePreviewScene)}
              tr={tr}
            />
          ) : (
        <div
          style={{
            aspectRatio: '16 / 9',
            width: '100%',
            background: '#0b0e14',
            color: '#eef1f6',
            borderRadius: 'var(--radius)',
            border: '1px solid var(--border-2)',
            padding: 12,
            display: 'grid',
            gridTemplateColumns: '3fr 2fr',
            gap: 10,
            overflow: 'hidden',
          }}
        >
          {/* Left 60%: Simulated club floor map */}
          <div
            style={{
              background: '#131722',
              border: '1px solid #222a3a',
              borderRadius: 8,
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              minWidth: 0,
              minHeight: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 12, letterSpacing: 0.4 }}>
                <span
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 5,
                    background: '#4f8cff',
                    color: '#fff',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 11,
                    fontWeight: 800,
                  }}
                >
                  V
                </span>
                <span>{tr('tv.previewMapHeader')}</span>
              </div>
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  padding: '2px 8px',
                  borderRadius: 99,
                  background: 'rgba(60, 207, 130, 0.14)',
                  color: '#3ccf82',
                }}
              >
                {tr('tv.previewMapFree', { count: 5 })}
              </span>
            </div>

            <div
              style={{
                flex: 1,
                borderRadius: 6,
                border: '1px solid #1e2536',
                background: 'radial-gradient(ellipse at 50% 45%, #161c2c 0%, #10141e 80%)',
                padding: 12,
                display: 'grid',
                gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                gap: 8,
                alignContent: 'center',
              }}
            >
              {PREVIEW_PC_TILES.map((pc) => (
                <div
                  key={pc.id}
                  style={{
                    aspectRatio: '4 / 3',
                    borderRadius: 5,
                    background: '#1a2132',
                    border: `1.5px solid ${pc.occ ? '#4aa3ff' : '#3ccf82'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 2,
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#eef1f6' }}>{pc.id}</span>
                  <span
                    style={{
                      width: 14,
                      height: 3,
                      borderRadius: 2,
                      background: pc.occ ? '#4aa3ff' : '#3ccf82',
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Right 40%: Promo banner on top + 3:4 QR cards row on bottom */}
          <div style={{ display: 'grid', gridTemplateRows: 'minmax(0, 1.35fr) minmax(0, 1fr)', gap: 8, minWidth: 0, minHeight: 0 }}>
            <div
              style={{
                position: 'relative',
                borderRadius: 8,
                background: '#131722',
                border: '1px solid #222a3a',
                overflow: 'hidden',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              {activePreviewSlide ? (
                <>
                  <TvSlideMedia
                    slide={activePreviewSlide}
                    src={resolvePreviewMediaUrl(activePreviewSlide.imageDataUrl, serverBaseUrl, settings.site.url)}
                    isVideo={isVideoMediaRef(activePreviewSlide.imageDataUrl)}
                    alt={activePreviewSlide.title ?? ''}
                  />
                  {activePreviewSlide.mode === 'with_text' && (activePreviewSlide.title || activePreviewSlide.subtitle) && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'linear-gradient(180deg, rgba(11,14,20,0.05) 35%, rgba(11,14,20,0.88) 100%)',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'flex-end',
                        padding: '10px 12px',
                      }}
                    >
                      {activePreviewSlide.title && (
                        <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.2, color: '#ffffff' }}>
                          {activePreviewSlide.title}
                        </div>
                      )}
                      {activePreviewSlide.subtitle && (
                        <div style={{ fontSize: 10.5, color: 'rgba(238,241,246,0.82)', marginTop: 2, lineHeight: 1.25 }}>
                          {activePreviewSlide.subtitle}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <span style={{ fontSize: 11.5, color: '#6d778b', padding: 10, textAlign: 'center' }}>{tr('tv.previewNoSlides')}</span>
              )}
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${Math.max(1, enabledCards.length)}, minmax(0, 1fr))`,
                gap: 6,
                alignItems: 'center',
                minHeight: 0,
              }}
            >
              {enabledCards.length > 0 ? (
                enabledCards.map((card) => (
                  <div key={card.id} style={{ maxHeight: '100%', display: 'flex', justifyContent: 'center' }}>
                    <div style={{ width: '100%', maxWidth: 96 }}>
                      <QrCardPreview card={card} emptyText="" compact />
                    </div>
                  </div>
                ))
              ) : (
                <div
                  style={{
                    height: '100%',
                    borderRadius: 8,
                    border: '1px dashed #252d3c',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 11,
                    color: '#6d778b',
                  }}
                >
                  {tr('tv.previewNoCards')}
                </div>
              )}
            </div>
          </div>
        </div>
        )}

          <div className="tv-zone-overlay">
            {activePreviewScene.type === 'map_promo' ? (
              <>
                <button
                  type="button"
                  className={`tv-zone-btn zone-map ${inspector === 'schedule' ? 'active' : ''}`}
                  title={tr('tv.zoneClickHint')}
                  onClick={() => setInspector('schedule')}
                >
                  <span className="tv-zone-pill">{tr('tv.zoneMap')}</span>
                </button>
                <button
                  type="button"
                  className={`tv-zone-btn zone-slides ${inspector === 'slides' ? 'active' : ''}`}
                  title={tr('tv.zoneClickHint')}
                  onClick={() => setInspector('slides')}
                >
                  <span className="tv-zone-pill">{tr('tv.zoneSlides', { count: enabledSlides.length })}</span>
                </button>
                <button
                  type="button"
                  className={`tv-zone-btn zone-qr ${inspector === 'qr' ? 'active' : ''}`}
                  title={tr('tv.zoneClickHint')}
                  onClick={() => setInspector('qr')}
                >
                  <span className="tv-zone-pill">{tr('tv.zoneQr', { count: enabledCards.length })}</span>
                </button>
              </>
            ) : activePreviewScene.type === 'promo_full' || activePreviewScene.type === 'night' ? (
              <button
                type="button"
                className={`tv-zone-btn zone-full ${inspector === 'slides' ? 'active' : ''}`}
                title={tr('tv.zoneClickHint')}
                onClick={() => setInspector('slides')}
              >
                <span className="tv-zone-pill">{tr('tv.zoneSlides', { count: enabledSlides.length })}</span>
              </button>
            ) : (
              <button
                type="button"
                className={`tv-zone-btn zone-full ${inspector === 'visuals' ? 'active' : ''}`}
                title={tr('tv.zoneClickHint')}
                onClick={() => setInspector('visuals')}
              >
                <span className="tv-zone-pill">{tr(STUDIO_SCENE_TYPE_KEY[activePreviewScene.type])}</span>
              </button>
            )}
            <button
              type="button"
              className={`tv-zone-btn zone-ticker ${inspector === 'visuals' ? 'active' : ''}`}
              title={tr('tv.zoneClickHint')}
              onClick={() => setInspector('visuals')}
            >
              <span className="tv-zone-pill">{tr('tv.zoneTicker')}</span>
            </button>
          </div>
        </div>

        <div className="tv-canvas-dock">
          <Segmented<InspectorTab>
            value={inspector}
            onChange={setInspector}
            options={[
              {
                value: 'slides',
                label: (
                  <span className="seg-icon">
                    <ImagePlus size={13} /> {tr('tv.zoneSlides', { count: enabledSlides.length })}
                  </span>
                ),
              },
              {
                value: 'qr',
                label: (
                  <span className="seg-icon">
                    <QrCode size={13} /> {tr('tv.zoneQr', { count: enabledCards.length })}
                  </span>
                ),
              },
              {
                value: 'visuals',
                label: (
                  <span className="seg-icon">
                    <Sparkles size={13} /> {tr('tv.zoneTicker')}
                  </span>
                ),
              },
              {
                value: 'schedule',
                label: (
                  <span className="seg-icon">
                    <Calendar size={13} /> {tr('tv.zoneSchedule')}
                  </span>
                ),
              },
            ]}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn small"
              disabled={screenCmdBusy === `${previewScreenId}:identify`}
              onClick={() => setActionPreview({ kind: 'identify' })}
            >
              <Crosshair size={13} /> {tr('tv.screenIdentify')}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={screenCmdBusy === `${previewScreenId}:reload`}
              onClick={() => setActionPreview({ kind: 'reload' })}
            >
              <RefreshCw size={13} className={screenCmdBusy === `${previewScreenId}:reload` ? 'spin' : undefined} /> {tr('tv.screenReload')}
            </button>
            <button type="button" className="btn small primary" onClick={() => setActionPreview({ kind: 'layout' })}>
              <MonitorPlay size={13} /> {tr('tv.act.openBtn')}
            </button>
          </div>
        </div>
      </section>
          </div>

          <div className="tv-inspector">
            {inspector === 'slides' && !slideLayoutSupportsSlides && (
              <div className="notice warn" style={{ marginBottom: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                <span>{tr('tv.slidesHiddenByLayout')}</span>
                <button type="button" className="btn small primary" onClick={() => applyLayoutToActiveScreen('map_promo')}>
                  {tr('tv.switchToMapPromoBtn')}
                </button>
              </div>
            )}

            {inspector === 'qr' && !layoutSupportsQr && (
              <div className="notice warn" style={{ marginBottom: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                <span>{tr('tv.qrHiddenByLayout')}</span>
                <button type="button" className="btn small primary" onClick={() => applyLayoutToActiveScreen('map_promo')}>
                  {tr('tv.switchToMapPromoBtn')}
                </button>
              </div>
            )}

      {/* Promo Banners Editor (16:9) */}
      {inspector === 'slides' && (
      <section className="section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>
            <ImagePlus size={17} /> {tr('tv.slidesTitle')}
          </h2>
          <span className="badge" style={{ background: 'var(--panel-2)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
            {tr('tv.slidesCounter', { count: draft.slides.length, max: TV_LIMITS.maxSlides })}
          </span>
          <span className="spacer" />
          {expiredSlidesCount > 0 && (
            <button type="button" className="btn small" onClick={handleRemoveExpiredSlides}>
              <Trash2 size={13} /> {tr('tv.removeExpiredSlides', { count: expiredSlidesCount })}
            </button>
          )}
        </div>
        <div className="hint">{tr('tv.slidesHint')}</div>

        {draft.slides.length < TV_LIMITS.maxSlides && (
          <div
            className={`tv-dropzone${dropActive ? ' is-drag' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!dropActive) setDropActive(true);
            }}
            onDragLeave={() => setDropActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDropActive(false);
              const files = e.dataTransfer?.files;
              if (files && files.length > 0) {
                requireOwner(tr('tv.unlockHint'), () => void handleAddSlidesFiles(files));
              }
            }}
          >
            <Upload size={20} color="var(--accent)" />
            <div className="tv-dropzone-text">
              <strong>{tr('tv.dropzoneTitle')}</strong>
              <span className="hint" style={{ margin: 0 }}>{tr('tv.dropzoneHint')}</span>
            </div>
            <div className="tv-dropzone-actions">
              <button
                type="button"
                className="btn small primary"
                disabled={optimizing}
                onClick={() => requireOwner(tr('tv.unlockHint'), () => addSlideInputRef.current?.click())}
              >
                {optimizing ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}
                {tr('tv.addSlide')}
              </button>
              <button
                type="button"
                className="btn small"
                disabled={optimizing}
                onClick={handlePickVideoSlide}
              >
                <Film size={14} /> {tr('tv.addVideoSlide')}
              </button>
              <button
                type="button"
                className="btn small"
                disabled={optimizing}
                onClick={handleOpenMediaPicker}
              >
                <FolderOpen size={14} /> {tr('tv.pickFromMedia')}
              </button>
            </div>
          </div>
        )}

        {mediaPickerOpen && (
          <div className="tv-media-picker">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong style={{ fontSize: 12.5 }}>{tr('tv.mediaPickerTitle')}</strong>
              <button type="button" className="btn small" onClick={() => setMediaPickerOpen(false)}>
                {tr('common.close')}
              </button>
            </div>
            {mediaPickerLoading ? (
              <div className="hint">...</div>
            ) : mediaPickerItems.length === 0 ? (
              <div className="hint" style={{ marginTop: 6, marginBottom: 0 }}>
                {tr('tv.mediaPickerEmpty')}
              </div>
            ) : (
              <div className="tv-media-picker-grid">
                {mediaPickerItems.map((item) => {
                  const thumbUrl = resolvePreviewMediaUrl(item.url, serverBaseUrl, settings.site.url);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className="tv-media-picker-item"
                      onClick={() => handleAddMediaSlide(item)}
                    >
                      <div className="media-thumb">
                        {item.kind === 'video' ? (
                          <video src={thumbUrl} muted playsInline />
                        ) : (
                          <img src={thumbUrl} alt={item.key} />
                        )}
                      </div>
                      <span className="mono" style={{ fontSize: 10.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.key}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {draft.slides.length === 0 ? (
          <div
            className="dim"
            style={{
              padding: 20,
              borderRadius: 'var(--radius-sm)',
              border: '1px dashed var(--border-2)',
              textAlign: 'center',
            }}
          >
            {tr('tv.slidesEmpty')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {draft.slides.map((slide, idx) => {
              const sizeKb = kbOf(slide.imageDataUrl);
              const expired = isSlideExpired(slide);
              const isVid = isVideoMediaRef(slide.imageDataUrl);
              const previewSrc = resolvePreviewMediaUrl(slide.imageDataUrl, serverBaseUrl, settings.site.url);
              const fx = slide.focusX ?? 50;
              const fy = slide.focusY ?? 50;
              const zoom = slide.zoom ?? 1;
              const openSpoiler = slideSpoiler[slide.id] ?? null;
              const hasCropCustom = fx !== 50 || fy !== 50 || zoom !== 1 || slide.fit === 'contain';
              const slideScreens = slide.screens ?? [];
              const hasScheduleCustom = Boolean(
                slide.startAt ||
                  slide.endAt ||
                  (slide.days?.length ?? 0) > 0 ||
                  slide.timeFrom ||
                  slide.timeTo ||
                  (slide.tags ?? []).includes('night'),
              );
              return (
                <div
                  key={slide.id}
                  className={`tv-slide-card${expired ? ' tv-slide-expired' : ''}`}
                  style={{ opacity: slide.enabled ? 1 : 0.72 }}
                >
                  <div className="tv-card-head">
                    <strong>{tr('tv.slideNum', { num: idx + 1 })}</strong>
                    {expired && slide.endAt && (
                      <span className="pill" style={{ borderColor: 'var(--border-2)', color: 'var(--text-3)' }}>
                        {tr('tv.slideExpiredBadge', { date: toWarsawDatetimeLocal(slide.endAt).replace('T', ' ') })}
                      </span>
                    )}
                    {isVid && (
                      <span className="pill" style={{ color: 'var(--accent)' }}>
                        {tr('tv.slideVideoBadge')}
                      </span>
                    )}
                    <span className="spacer" />
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-2)' }}>
                      <span>{tr('tv.slideEnabled')}</span>
                      <Switch
                        on={slide.enabled}
                        label={tr('tv.slideEnabled')}
                        onChange={(v) =>
                          mutateDraft((d) => {
                            const item = d.slides.find((x) => x.id === slide.id);
                            if (item) item.enabled = v;
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={idx === 0}
                      title={tr('tv.slideMoveUp')}
                      onClick={() => mutateDraft((d) => void (d.slides = moveItem(d.slides, idx, idx - 1)))}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={idx === draft.slides.length - 1}
                      title={tr('tv.slideMoveDown')}
                      onClick={() => mutateDraft((d) => void (d.slides = moveItem(d.slides, idx, idx + 1)))}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: 'var(--err)' }}
                      title={tr('tv.slideDelete')}
                      onClick={() => mutateDraft((d) => void (d.slides = d.slides.filter((x) => x.id !== slide.id)))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  <div className="tv-slide-media-wrap">
                    <div className="tv-slide-media-box">
                      {slide.imageDataUrl && (
                        <TvSlideMedia
                          slide={slide}
                          src={previewSrc}
                          isVideo={isVid}
                          alt={slide.title || tr('tv.slideNum', { num: idx + 1 })}
                        />
                      )}
                      {slide.mode === 'with_text' && (slide.title || slide.subtitle) && (
                        <div
                          style={{
                            position: 'absolute',
                            inset: 0,
                            background: 'linear-gradient(180deg, rgba(11,14,20,0.05) 35%, rgba(11,14,20,0.88) 100%)',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'flex-end',
                            padding: 8,
                            color: '#ffffff',
                          }}
                        >
                          {slide.title && <div style={{ fontSize: 12, fontWeight: 700, lineHeight: 1.2 }}>{slide.title}</div>}
                          {slide.subtitle && (
                            <div style={{ fontSize: 10, color: 'rgba(238,241,246,0.84)', marginTop: 2, lineHeight: 1.2 }}>
                              {slide.subtitle}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="tv-slide-media-bar">
                      <span className="badge mono" style={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                        {isVid ? tr('tv.slideVideoShort') : tr('tv.imageSizeKb', { kb: sizeKb })}
                      </span>
                      <button
                        type="button"
                        className="btn small"
                        disabled={optimizing}
                        onClick={() =>
                          requireOwner(tr('tv.unlockHint'), () => {
                            replaceSlideIdRef.current = slide.id;
                            replaceSlideInputRef.current?.click();
                          })
                        }
                      >
                        <RefreshCw size={13} /> {tr('tv.slideReplaceImage')}
                      </button>
                    </div>
                  </div>

                  <div className="tv-slide-core">
                    <div className="tv-slide-mode-row">
                      <div className="field" style={{ flex: '1 1 190px', minWidth: 0 }}>
                        <label>{tr('tv.slideMode')}</label>
                        <div>
                          <Segmented<TvSlideMode>
                            value={slide.mode}
                            options={[
                              { value: 'image_only', label: tr('tv.slideModeImageOnly') },
                              { value: 'with_text', label: tr('tv.slideModeWithText') },
                            ]}
                            onChange={(modeVal) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.mode = modeVal;
                              })
                            }
                          />
                        </div>
                      </div>

                      <div className="field" style={{ flex: '0 0 auto' }}>
                        <label>{tr('tv.slideDuration')}</label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            className="input mono"
                            style={{ width: 78 }}
                            type="number"
                            min={TV_LIMITS.minDurationSec}
                            max={TV_LIMITS.maxDurationSec}
                            placeholder={String(draft.defaultSlideDurationSec)}
                            value={slide.durationSec ?? ''}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (!item) return;
                                if (!raw) delete item.durationSec;
                                else item.durationSec = Number(raw);
                              });
                            }}
                            onBlur={() => {
                              if (slide.durationSec === undefined) return;
                              const clamped = clampInt(
                                slide.durationSec,
                                TV_LIMITS.minDurationSec,
                                TV_LIMITS.maxDurationSec,
                                draft.defaultSlideDurationSec,
                              );
                              if (clamped !== slide.durationSec) {
                                mutateDraft((d) => {
                                  const item = d.slides.find((x) => x.id === slide.id);
                                  if (item) item.durationSec = clamped;
                                });
                              }
                            }}
                          />
                          <span className="muted">{tr('tv.secondsUnit')}</span>
                        </div>
                      </div>
                    </div>

                    {slide.mode === 'with_text' && (
                      <div className="tv-slide-texts">
                        <div className="field">
                          <label>{tr('tv.slideTitle')}</label>
                          <input
                            className="input"
                            maxLength={120}
                            placeholder={tr('tv.slideTitlePlaceholder')}
                            value={slide.title ?? ''}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.title = e.target.value;
                              })
                            }
                          />
                        </div>
                        <div className="field">
                          <label>{tr('tv.slideSubtitle')}</label>
                          <input
                            className="input"
                            maxLength={220}
                            placeholder={tr('tv.slideSubtitlePlaceholder')}
                            value={slide.subtitle ?? ''}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.subtitle = e.target.value;
                              })
                            }
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="tv-spoiler-bar">
                    <button
                      type="button"
                      className={`tv-spoiler-btn${openSpoiler === 'crop' ? ' open' : ''}`}
                      onClick={() =>
                        setSlideSpoiler((prev) => ({
                          ...prev,
                          [slide.id]: prev[slide.id] === 'crop' ? null : 'crop',
                        }))
                      }
                    >
                      <Crop size={13} />
                      <span>{tr('tv.slideSpoilerCrop')}</span>
                      {hasCropCustom && <span className="tv-spoiler-dot" />}
                      <ChevronDown size={13} className="tv-spoiler-chev" />
                    </button>

                    <button
                      type="button"
                      className={`tv-spoiler-btn${openSpoiler === 'schedule' ? ' open' : ''}`}
                      onClick={() =>
                        setSlideSpoiler((prev) => ({
                          ...prev,
                          [slide.id]: prev[slide.id] === 'schedule' ? null : 'schedule',
                        }))
                      }
                    >
                      <Calendar size={13} />
                      <span>{tr('tv.slideSpoilerSchedule')}</span>
                      {hasScheduleCustom && <span className="tv-spoiler-dot" />}
                      <ChevronDown size={13} className="tv-spoiler-chev" />
                    </button>

                    <button
                      type="button"
                      className={`tv-spoiler-btn${openSpoiler === 'screens' ? ' open' : ''}`}
                      onClick={() =>
                        setSlideSpoiler((prev) => ({
                          ...prev,
                          [slide.id]: prev[slide.id] === 'screens' ? null : 'screens',
                        }))
                      }
                    >
                      <Monitor size={13} />
                      <span>
                        {slideScreens.length
                          ? tr('tv.slideScreensSome', { count: slideScreens.length })
                          : tr('tv.slideSpoilerScreens')}
                      </span>
                      {slideScreens.length > 0 && <span className="tv-spoiler-dot" />}
                      <ChevronDown size={13} className="tv-spoiler-chev" />
                    </button>
                  </div>

                  {openSpoiler === 'screens' && (
                    <div className="tv-spoiler-panel">
                      <span className="hint" style={{ margin: 0 }}>
                        {tr('tv.slideScreensHint')}
                      </span>
                      <div className="tv-day-chips">
                        <button
                          type="button"
                          className={`tv-day-chip${slideScreens.length === 0 ? ' is-on' : ''}`}
                          onClick={() =>
                            mutateDraft((d) => {
                              const item = d.slides.find((x) => x.id === slide.id);
                              if (item) delete item.screens;
                            })
                          }
                        >
                          {tr('tv.slideScreensAll')}
                        </button>
                        {draft.screens.map((scr) => {
                          const on = slideScreens.includes(scr.id);
                          return (
                            <button
                              key={scr.id}
                              type="button"
                              className={`tv-day-chip${on ? ' is-on' : ''}`}
                              title={scr.id}
                              onClick={() =>
                                mutateDraft((d) => {
                                  const item = d.slides.find((x) => x.id === slide.id);
                                  if (!item) return;
                                  const set = new Set(item.screens ?? []);
                                  if (set.has(scr.id)) set.delete(scr.id);
                                  else set.add(scr.id);
                                  // keep the order of the TV list; none left = every TV
                                  const next = d.screens.map((s) => s.id).filter((id) => set.has(id));
                                  if (next.length) item.screens = next;
                                  else delete item.screens;
                                })
                              }
                            >
                              {screenNumberOf(scr.id)} · {screenDisplayName(scr)}
                            </button>
                          );
                        })}
                      </div>
                      {draft.screens.length === 0 && <span className="hint">{tr('tv.slideScreensNone')}</span>}
                    </div>
                  )}

                  {openSpoiler === 'crop' && (
                    <div className="tv-spoiler-panel">
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                        <Switch
                          on={slide.fit === 'contain'}
                          label={tr('tv.slideFitContain')}
                          onChange={(v) =>
                            mutateDraft((d) => {
                              const item = d.slides.find((x) => x.id === slide.id);
                              if (!item) return;
                              if (v) item.fit = 'contain';
                              else delete item.fit;
                            })
                          }
                        />
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <strong style={{ fontSize: 12.5 }}>{tr('tv.slideFitContain')}</strong>
                          <span className="hint" style={{ margin: 0 }}>{tr('tv.slideFitHint')}</span>
                        </span>
                      </label>
                      <div className="tv-crop-controls" style={{ marginTop: 0 }}>
                        <label className="tv-crop-slider">
                          <span>{tr('tv.slideCropFocusX', { val: fx })}</span>
                          <input
                            type="range"
                            min={TV_LIMITS.minFocus}
                            max={TV_LIMITS.maxFocus}
                            step={1}
                            value={fx}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.focusX = Number(e.target.value);
                              })
                            }
                          />
                        </label>
                        <label className="tv-crop-slider">
                          <span>{tr('tv.slideCropFocusY', { val: fy })}</span>
                          <input
                            type="range"
                            min={TV_LIMITS.minFocus}
                            max={TV_LIMITS.maxFocus}
                            step={1}
                            value={fy}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.focusY = Number(e.target.value);
                              })
                            }
                          />
                        </label>
                        <label className="tv-crop-slider">
                          <span>{tr('tv.slideCropZoom', { val: zoom.toFixed(2) })}</span>
                          <input
                            type="range"
                            min={TV_LIMITS.minZoom}
                            max={TV_LIMITS.maxZoom}
                            step={0.05}
                            value={zoom}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.zoom = Number(e.target.value);
                              })
                            }
                          />
                        </label>
                        {hasCropCustom && (
                          <button
                            type="button"
                            className="btn small"
                            style={{ alignSelf: 'flex-start' }}
                            onClick={() =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (!item) return;
                                delete item.focusX;
                                delete item.focusY;
                                delete item.zoom;
                                delete item.fit;
                              })
                            }
                          >
                            <RotateCcw size={11} /> {tr('tv.slideCropReset')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {openSpoiler === 'schedule' && (
                    <div className="tv-spoiler-panel">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <span className="hint" style={{ margin: 0 }}>{tr('tv.slideScheduleDates')}</span>
                        <button
                          type="button"
                          className={`tv-tag-chip${(slide.tags ?? []).includes('night') ? ' is-on' : ''}`}
                          onClick={() =>
                            mutateDraft((d) => {
                              const item = d.slides.find((x) => x.id === slide.id);
                              if (!item) return;
                              const tags = new Set(item.tags ?? []);
                              if (tags.has('night')) tags.delete('night');
                              else tags.add('night');
                              item.tags = tags.size ? [...tags] : undefined;
                            })
                          }
                        >
                          {tr('tv.slideTagNight')}
                        </button>
                      </div>

                      <div className="tv-schedule-dates-stack">
                        <div className="field">
                          <label>{tr('tv.slideStartAt')}</label>
                          <input
                            type="datetime-local"
                            className="input mono"
                            value={toWarsawDatetimeLocal(slide.startAt)}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (!item) return;
                                item.startAt = e.target.value ? e.target.value : undefined;
                              })
                            }
                          />
                        </div>
                        <div className="field">
                          <label>{tr('tv.slideEndAt')}</label>
                          <input
                            type="datetime-local"
                            className="input mono"
                            value={toWarsawDatetimeLocal(slide.endAt)}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (!item) return;
                                item.endAt = e.target.value ? e.target.value : undefined;
                              })
                            }
                          />
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div className="tv-day-chips">
                          {TV_DAY_ORDER.map((dayNum) => {
                            const active = (slide.days ?? []).includes(dayNum);
                            return (
                              <button
                                key={dayNum}
                                type="button"
                                className={`tv-day-chip${active ? ' is-on' : ''}`}
                                onClick={() =>
                                  mutateDraft((d) => {
                                    const item = d.slides.find((x) => x.id === slide.id);
                                    if (!item) return;
                                    const set = new Set(item.days ?? []);
                                    if (set.has(dayNum)) set.delete(dayNum);
                                    else set.add(dayNum);
                                    item.days = set.size > 0 ? [...set].sort((a, b) => a - b) : undefined;
                                  })
                                }
                              >
                                {tr(TV_DAY_KEY[dayNum])}
                              </button>
                            );
                          })}
                        </div>
                        <span className="tv-time-range">
                          <input
                            type="time"
                            className="input mono"
                            style={{ width: 112 }}
                            value={slide.timeFrom ?? ''}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.timeFrom = e.target.value || undefined;
                              })
                            }
                          />
                          <span className="muted">–</span>
                          <input
                            type="time"
                            className="input mono"
                            style={{ width: 112 }}
                            value={slide.timeTo ?? ''}
                            onChange={(e) =>
                              mutateDraft((d) => {
                                const item = d.slides.find((x) => x.id === slide.id);
                                if (item) item.timeTo = e.target.value || undefined;
                              })
                            }
                          />
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* QR Cards Editor (3:4) */}
      {inspector === 'qr' && (
      <section className="section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>
            <QrCode size={17} /> {tr('tv.qrTitle')}
          </h2>
          <span className="badge" style={{ background: 'var(--panel-2)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
            {tr('tv.qrCounter', { count: draft.qrCards.length, max: TV_LIMITS.maxQrCards })}
          </span>
          <span className="spacer" />
          <button
            type="button"
            className="btn small"
            disabled={draft.qrCards.length >= TV_LIMITS.maxQrCards}
            onClick={handleAddQrCard}
          >
            <Plus size={14} /> {tr('tv.addQrCard')}
          </button>
        </div>
        <div className="hint">{tr('tv.qrHint')}</div>

        {draft.qrCards.length < TV_LIMITS.maxQrCards && (
          <div className="tv-qr-presets">
            <span className="hint" style={{ margin: 0 }}>{tr('tv.qrPresetsTitle')}</span>
            <div className="tv-qr-presets-grid">
              <button type="button" className="tv-qr-preset-btn" onClick={() => handleAddQrPreset('wifi')}>
                <Wifi size={16} color="var(--accent)" />
                <div>
                  <strong>{tr('tv.qrPresetWifi')}</strong>
                  <span>{tr('tv.qrPresetWifiDesc')}</span>
                </div>
              </button>
              <button type="button" className="tv-qr-preset-btn" onClick={() => handleAddQrPreset('site')}>
                <Globe size={16} color="var(--accent)" />
                <div>
                  <strong>{tr('tv.qrPresetSite')}</strong>
                  <span>{tr('tv.qrPresetSiteDesc')}</span>
                </div>
              </button>
              <button type="button" className="tv-qr-preset-btn" onClick={() => handleAddQrPreset('social')}>
                <Share2 size={16} color="var(--accent)" />
                <div>
                  <strong>{tr('tv.qrPresetSocial')}</strong>
                  <span>{tr('tv.qrPresetSocialDesc')}</span>
                </div>
              </button>
              <button type="button" className="tv-qr-preset-btn" onClick={() => handleAddQrPreset('upload')}>
                <Upload size={16} color="var(--accent)" />
                <div>
                  <strong>{tr('tv.qrPresetUpload')}</strong>
                  <span>{tr('tv.qrPresetUploadDesc')}</span>
                </div>
              </button>
            </div>
          </div>
        )}

        {draft.qrCards.length === 0 ? (
          <div
            className="dim"
            style={{
              padding: 20,
              borderRadius: 'var(--radius-sm)',
              border: '1px dashed var(--border-2)',
              textAlign: 'center',
            }}
          >
            {tr('tv.qrEmpty')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {draft.qrCards.map((card, idx) => {
              const wifi = getWifiDraft(card.id);
              const qrStatus = card.qrSource === 'generate' ? safeQrDataUrl(card.qrText ?? '') : { dataUrl: card.qrImageDataUrl ?? null, tooLong: false };
              const styleOpen = Boolean(qrStyleOpen[card.id]);
              return (
                <div
                  key={card.id}
                  className="tv-qr-card"
                  style={{ opacity: card.enabled ? 1 : 0.72 }}
                >
                  <div className="tv-card-head">
                    <strong>{tr('tv.qrCardNum', { num: idx + 1 })}</strong>
                    <span className="spacer" />
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-2)' }}>
                      <span>{tr('tv.qrEnabled')}</span>
                      <Switch
                        on={card.enabled}
                        label={tr('tv.qrEnabled')}
                        onChange={(v) =>
                          mutateDraft((d) => {
                            const item = d.qrCards.find((x) => x.id === card.id);
                            if (item) item.enabled = v;
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={idx === 0}
                      title={tr('tv.qrMovePrev')}
                      onClick={() => mutateDraft((d) => void (d.qrCards = moveItem(d.qrCards, idx, idx - 1)))}
                    >
                      <ArrowLeft size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={idx === draft.qrCards.length - 1}
                      title={tr('tv.qrMoveNext')}
                      onClick={() => mutateDraft((d) => void (d.qrCards = moveItem(d.qrCards, idx, idx + 1)))}
                    >
                      <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: 'var(--err)' }}
                      title={tr('tv.qrDelete')}
                      onClick={() => mutateDraft((d) => void (d.qrCards = d.qrCards.filter((x) => x.id !== card.id)))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  <div className="tv-qr-card-top">
                    <div className="tv-qr-thumb">
                      <QrCardPreview card={card} emptyText={tr('tv.qrPreviewEmpty')} compact />
                    </div>
                    <div className="tv-qr-top-fields">
                      <div className="field">
                        <label>{tr('tv.qrLabel')}</label>
                        <input
                          className="input"
                          maxLength={40}
                          placeholder={tr('tv.qrLabelPlaceholder')}
                          value={card.label}
                          onChange={(e) =>
                            mutateDraft((d) => {
                              const item = d.qrCards.find((x) => x.id === card.id);
                              if (item) item.label = e.target.value;
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label>{tr('tv.qrSublabel')}</label>
                        <input
                          className="input"
                          maxLength={60}
                          placeholder={tr('tv.qrSublabelPlaceholder')}
                          value={card.sublabel ?? ''}
                          onChange={(e) =>
                            mutateDraft((d) => {
                              const item = d.qrCards.find((x) => x.id === card.id);
                              if (item) item.sublabel = e.target.value;
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div className="field">
                    <label>{tr('tv.qrSource')}</label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Segmented<TvQrSource>
                        value={card.qrSource}
                        options={[
                          { value: 'generate', label: tr('tv.qrSourceGenerate') },
                          { value: 'upload', label: tr('tv.qrSourceUpload') },
                        ]}
                        onChange={(src) =>
                          mutateDraft((d) => {
                            const item = d.qrCards.find((x) => x.id === card.id);
                            if (item) item.qrSource = src;
                          })
                        }
                      />

                      {card.qrSource === 'generate' && (
                        <button
                          type="button"
                          className={`btn small${wifi.open ? ' primary' : ''}`}
                          onClick={() => patchWifiDraft(card.id, { open: !wifi.open })}
                        >
                          <Wifi size={14} /> {tr('tv.wifiToggle')}
                        </button>
                      )}
                    </div>
                  </div>

                  {card.qrSource === 'generate' ? (
                    <div className="field">
                      <label>{tr('tv.qrText')}</label>
                      <input
                        className="input mono"
                        maxLength={500}
                        spellCheck={false}
                        placeholder={tr('tv.qrTextPlaceholder')}
                        value={card.qrText ?? ''}
                        onChange={(e) =>
                          mutateDraft((d) => {
                            const item = d.qrCards.find((x) => x.id === card.id);
                            if (!item) return;
                            item.qrText = e.target.value;
                            // Wi-Fi payloads carry the password: keep such cards in the hall only.
                            if (item.qrSource === 'generate' && isWifiQrText(item.qrText)) item.scope = 'lan';
                          })
                        }
                      />
                      {qrStatus.tooLong && (
                        <span className="hint" style={{ color: 'var(--err)' }}>
                          {tr('tv.qrTooLong')}
                        </span>
                      )}
                      {isClubWebsiteHttpUrl(card.qrText, settings.site.url) && (
                        <span className="hint" style={{ color: 'var(--accent)' }}>
                          {tr('tv.qrUtmNote')}
                        </span>
                      )}

                      {wifi.open && (
                        <div className="tv-spoiler-panel" style={{ marginTop: 6 }}>
                          <div className="field">
                            <label>{tr('tv.wifiSsid')}</label>
                            <input
                              className="input"
                              placeholder={tr('tv.wifiSsidPlaceholder')}
                              value={wifi.ssid}
                              onChange={(e) => patchWifiDraft(card.id, { ssid: e.target.value })}
                            />
                          </div>
                          <div className="field">
                            <label>{tr('tv.wifiPassword')}</label>
                            <input
                              className="input"
                              disabled={wifi.security === 'nopass'}
                              placeholder={tr('tv.wifiPasswordPlaceholder')}
                              value={wifi.password}
                              onChange={(e) => patchWifiDraft(card.id, { password: e.target.value })}
                            />
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span className="hint" style={{ margin: 0 }}>{tr('tv.wifiSecurity')}:</span>
                              <Segmented<WifiSecurity>
                                value={wifi.security}
                                options={[
                                  { value: 'WPA', label: tr('tv.wifiSecWpa') },
                                  { value: 'WEP', label: tr('tv.wifiSecWep') },
                                  { value: 'nopass', label: tr('tv.wifiSecNopass') },
                                ]}
                                onChange={(security) => patchWifiDraft(card.id, { security })}
                              />
                            </div>
                            <button
                              type="button"
                              className="btn small primary"
                              disabled={!wifi.ssid.trim()}
                              onClick={() => {
                                const payload = buildWifiQrString(wifi.ssid.trim(), wifi.password, wifi.security);
                                mutateDraft((d) => {
                                  const item = d.qrCards.find((x) => x.id === card.id);
                                  if (!item) return;
                                  item.qrSource = 'generate';
                                  item.qrText = payload;
                                  item.scope = 'lan';
                                });
                                patchWifiDraft(card.id, { open: false });
                              }}
                            >
                              {tr('tv.wifiApply')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="field">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn small"
                          disabled={optimizing}
                          onClick={() =>
                            requireOwner(tr('tv.unlockHint'), () => {
                              qrCodeCardIdRef.current = card.id;
                              qrCodeInputRef.current?.click();
                            })
                          }
                        >
                          <Upload size={14} /> {tr('tv.qrUploadBtn')}
                        </button>
                        {card.qrImageDataUrl ? (
                          <span className="badge mono" style={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                            {tr('tv.imageSizeKb', { kb: kbOf(card.qrImageDataUrl) })}
                          </span>
                        ) : (
                          <span className="hint">{tr('tv.qrNoImage')}</span>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="tv-spoiler-bar">
                    <button
                      type="button"
                      className={`tv-spoiler-btn${styleOpen ? ' open' : ''}`}
                      onClick={() =>
                        setQrStyleOpen((prev) => ({
                          ...prev,
                          [card.id]: !prev[card.id],
                        }))
                      }
                    >
                      <Palette size={13} />
                      <span>{tr('tv.qrSpoilerStyle')}</span>
                      <span
                        style={{
                          width: 11,
                          height: 11,
                          borderRadius: 3,
                          background: card.bgColor || '#161b26',
                          border: '1px solid var(--border-2)',
                          display: 'inline-block',
                        }}
                      />
                      <ChevronDown size={13} className="tv-spoiler-chev" />
                    </button>
                  </div>

                  {styleOpen && (
                    <div className="tv-spoiler-panel">
                      <div className="field">
                        <label>{tr('tv.qrScope')}</label>
                        <div>
                          <Segmented<TvQrScope>
                            value={card.scope ?? 'both'}
                            options={[
                              { value: 'lan', label: tr('tv.qrScopeLan') },
                              { value: 'public', label: tr('tv.qrScopePublic') },
                              { value: 'both', label: tr('tv.qrScopeBoth') },
                            ]}
                            onChange={(scope) =>
                              mutateDraft((d) => {
                                const item = d.qrCards.find((x) => x.id === card.id);
                                if (item) item.scope = scope;
                              })
                            }
                          />
                        </div>
                        {isWifiQrText(card.qrText) && (card.scope ?? 'both') !== 'lan' && (
                          <span className="hint" style={{ color: 'var(--warn)' }}>
                            {tr('tv.wifiLanOnlyNote')}
                          </span>
                        )}
                        {card.qrSource === 'upload' && (card.scope ?? 'both') !== 'lan' && (
                          <span className="hint">{tr('tv.qrUploadScopeHint')}</span>
                        )}
                      </div>

                      <div className="field">
                        <label>{tr('tv.qrBgType')}</label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                          <Segmented<TvQrBgType>
                            value={card.bgType}
                            options={[
                              { value: 'color', label: tr('tv.qrBgColor') },
                              { value: 'image', label: tr('tv.qrBgImage') },
                            ]}
                            onChange={(bgType) =>
                              mutateDraft((d) => {
                                const item = d.qrCards.find((x) => x.id === card.id);
                                if (item) item.bgType = bgType;
                              })
                            }
                          />

                          {card.bgType === 'color' ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <input
                                type="color"
                                value={card.bgColor || '#161b26'}
                                onChange={(e) =>
                                  mutateDraft((d) => {
                                    const item = d.qrCards.find((x) => x.id === card.id);
                                    if (item) item.bgColor = e.target.value;
                                  })
                                }
                                style={{
                                  width: 34,
                                  height: 28,
                                  padding: 2,
                                  borderRadius: 'var(--radius-sm)',
                                  border: '1px solid var(--border-2)',
                                  background: 'var(--bg-2)',
                                  cursor: 'pointer',
                                }}
                              />
                              <span className="mono muted">{card.bgColor}</span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                {QR_BG_PRESETS.map((preset) => (
                                  <button
                                    key={preset}
                                    type="button"
                                    title={preset}
                                    onClick={() =>
                                      mutateDraft((d) => {
                                        const item = d.qrCards.find((x) => x.id === card.id);
                                        if (item) item.bgColor = preset;
                                      })
                                    }
                                    style={{
                                      width: 22,
                                      height: 22,
                                      borderRadius: 6,
                                      background: preset,
                                      border: card.bgColor.toLowerCase() === preset ? '2px solid var(--accent)' : '1px solid var(--border-2)',
                                      cursor: 'pointer',
                                      padding: 0,
                                    }}
                                  />
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn small"
                                disabled={optimizing}
                                onClick={() =>
                                  requireOwner(tr('tv.unlockHint'), () => {
                                    qrBgCardIdRef.current = card.id;
                                    qrBgInputRef.current?.click();
                                  })
                                }
                              >
                                <Upload size={14} /> {tr('tv.qrBgUploadBtn')}
                              </button>
                              {card.bgImageDataUrl && (
                                <span className="badge mono" style={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                                  {tr('tv.imageSizeKb', { kb: kbOf(card.bgImageDataUrl) })}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

            {inspector === 'visuals' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <TvScenesEditor
                  focusSceneId={activePreviewScene.id}
                  scenes={draftScenes}
                  availableTags={Array.from(new Set(draft.slides.flatMap((s) => s.tags ?? [])))}
                  tr={tr}
                  mutateDraft={mutateDraft}
                  onSelectPreview={(sceneId) => {
                    setPreviewSceneId(sceneId);
                    setPreviewManualScene(true);
                  }}
                  nextSceneId={(existing) => nextUniqueId('scene', existing).slice(0, 32)}
                />
                <TvVisualsPanel draft={draft} tr={tr} mutateDraft={mutateDraft} />
              </div>
            )}

            {inspector === 'schedule' && (
              <section className="section">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  <h2 style={{ margin: 0 }}>
                    <Monitor size={17} /> {activeScreenLabel}
                  </h2>
                  <code className="mono dim" style={{ fontSize: 11.5 }}>
                    {previewScreenId}
                  </code>
                  <span className="spacer" />
                  {activeScreenStatus?.source === 'config' && !activeScreenStatus.online && previewScreenId !== DEFAULT_TV_SCREEN_ID && (
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() => {
                        handleRemoveConfigScreen(previewScreenId);
                        setPreviewScreenId(DEFAULT_TV_SCREEN_ID);
                      }}
                    >
                      <Trash2 size={13} /> {tr('tv.deleteSlide')}
                    </button>
                  )}
                </div>

                <div className="form-grid" style={{ marginBottom: 12 }}>
                  <div className="field">
                    <label>{tr('tv.screenNamePlaceholder')}</label>
                    <input
                      className="input"
                      maxLength={60}
                      value={activeScreenStatus?.name ?? ''}
                      placeholder={tr('tv.screenNamePlaceholder')}
                      onChange={(e) => handleScreenNameChange(previewScreenId, e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>{tr('tv.screenPresetLabel')}</label>
                    <select
                      className="input"
                      value={draftScenes.some((s) => s.id === activeScreenStatus?.sceneId) ? activeScreenStatus.sceneId : draftScenes[0].id}
                      onChange={(e) => {
                        handleScreenSceneChange(previewScreenId, e.target.value);
                        setPreviewManualScene(false);
                      }}
                    >
                      {draftScenes.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          {sc.name || sc.id}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <TvScheduleEditor
                  screenId={previewScreenId}
                  screenTheme={activeCfgScreen?.seasonalTheme}
                  schedule={activeCfgScreen?.schedule ?? []}
                  scenes={draftScenes}
                  tr={tr}
                  onChangeTheme={(nextTheme) =>
                    mutateDraft((d) => {
                      const list = Array.isArray(d.screens) ? d.screens : [];
                      let target = list.find((s) => s.id === previewScreenId);
                      if (!target && list.length < TV_LIMITS.maxScreens) {
                        target = { id: previewScreenId, name: activeScreenStatus?.name ?? '', sceneId: activeScreenStatus?.sceneId || draftScenes[0].id };
                        list.push(target);
                      }
                      if (target) target.seasonalTheme = nextTheme;
                      d.screens = list;
                    })
                  }
                  onChangeSchedule={(nextSchedule) =>
                    mutateDraft((d) => {
                      const list = Array.isArray(d.screens) ? d.screens : [];
                      let target = list.find((s) => s.id === previewScreenId);
                      if (!target && list.length < TV_LIMITS.maxScreens) {
                        target = { id: previewScreenId, name: activeScreenStatus?.name ?? '', sceneId: activeScreenStatus?.sceneId || draftScenes[0].id };
                        list.push(target);
                      }
                      if (target) {
                        target.schedule = nextSchedule.length > 0 ? nextSchedule : undefined;
                      }
                      d.screens = list;
                    })
                  }
                />
              </section>
            )}
          </div>
        </div>
      </div>
      )}

      <SaveBar dirty={dirty} saving={saving} onSave={handleSave} onReset={handleReset} />

      {displayShot && (
        <Modal
          wide
          title={tr('tv.displayScreenshotTitle', { name: displayShot.pc.name || `PC-${displayShot.pc.id}` })}
          icon={<Camera size={18} color="var(--accent)" />}
          onClose={() => setDisplayShot(null)}
          footer={
            <>
              <button
                type="button"
                className="btn"
                disabled={displayShot.loading}
                onClick={() => void handleDisplayScreenshot(displayShot.pc)}
              >
                <RefreshCw size={14} className={displayShot.loading ? 'spin' : undefined} /> {tr('tv.displayReloadBtn')}
              </button>
              <span className="spacer" />
              <button type="button" className="btn primary" onClick={() => setDisplayShot(null)}>
                {t('common.close')}
              </button>
            </>
          }
        >
          {displayShot.loading ? (
            <div className="hint" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <LoaderCircle size={15} className="spin" /> {tr('tv.displayScreenshotLoading')}
            </div>
          ) : displayShot.error ? (
            <div className="errors">{displayShot.error}</div>
          ) : displayShot.data ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <img
                src={`data:image/jpeg;base64,${displayShot.data.jpegBase64}`}
                alt={displayShot.pc.name || `PC-${displayShot.pc.id}`}
                style={{ width: '100%', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}
              />
              <div className="hint mono">
                {displayShot.data.width}×{displayShot.data.height} · {fmtDateTime(displayShot.data.takenAt, locale, tr('common.todayTime'))}
              </div>
            </div>
          ) : null}
        </Modal>
      )}

      {displayEditor && setPcs && (
        <PcEditor
          initial={displayEditor.pc}
          originalId={displayEditor.originalId}
          pcs={pcs}
          zones={allZones}
          onClose={() => setDisplayEditor(null)}
          onSaved={(list) => {
            setPcs(list);
            setDisplayEditor(null);
          }}
        />
      )}

      {layoutPickerOpen && (
        <Modal
          wide
          title={tr('tv.layoutModalTitle')}
          icon={<LayoutGrid size={18} color="var(--accent)" />}
          onClose={() => setLayoutPickerOpen(false)}
        >
          <p className="hint" style={{ marginTop: 0, marginBottom: 12 }}>
            {tr('tv.layoutModalHint')}
          </p>
          <div className="tv-layout-showcase">
            {TV_SCENE_TYPES.map((typeKey) => {
              const isAct = activePreviewScene.type === typeKey;
              return (
                <button
                  key={typeKey}
                  type="button"
                  className={`tv-layout-card${isAct ? ' active' : ''}`}
                  onClick={() => {
                    setLayoutPickerOpen(false);
                    setActionPreview({ kind: 'layout', layout: typeKey });
                  }}
                >
                  <LayoutMiniWireframe type={typeKey} large />
                  <div className="tv-layout-card-title">
                    <span>{tr(STUDIO_SCENE_TYPE_KEY[typeKey])}</span>
                    {isAct && (
                      <span className="tv-layout-card-badge">
                        <Check size={11} /> {tr('tv.layoutCurrentBadge')}
                      </span>
                    )}
                  </div>
                  <span className="tv-layout-card-desc">{tr(STUDIO_SCENE_DESC_KEY[typeKey])}</span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}

      {actionPreview &&
        (() => {
          // "Now" is what the TV shows: the saved config resolved for this moment; "after" is built from the draft,
          // because confirming a layout change saves the draft.
          const liveCfg = saved ?? draft;
          const nowState = resolveScreenState(liveCfg, previewScreenId, new Date(), WARSAW_TIMEZONE);
          const liveScenes = liveCfg.scenes?.length ? liveCfg.scenes : draftScenes;
          const nowScene: TvScene = liveScenes.find((s) => s.id === nowState.scene.id) ?? { ...nowState.scene, name: '' };
          const mediaUrl = (ref: string) => resolvePreviewMediaUrl(ref, serverBaseUrl, settings.site.url);
          const renderScene = (scene: TvScene, slides: TvSlide[]) => {
            if (scene.type === 'map_promo') {
              const first = slides[0] ?? null;
              const src = first && !isVideoMediaRef(first.imageDataUrl) ? mediaUrl(first.imageDataUrl) : '';
              return <TvMapPromoMini slide={first} src={src} qrCount={enabledCards.length} tr={tr} />;
            }
            return (
              <TvSceneMiniPreview
                scene={scene}
                slides={draft.slides}
                activeSlide={slides[0]}
                siteContent={siteContent}
                resolveMediaUrl={mediaUrl}
                hud={resolveTvHud(draft, scene)}
                tr={tr}
              />
            );
          };
          const sceneAfter = (type: TvSceneType): { scene: TvScene; baseSceneId: string } => {
            const next = cloneConfig(draft);
            applyLayoutInto(next, previewScreenId, type);
            const scr = (next.screens ?? []).find((s) => s.id === previewScreenId);
            const scene = (next.scenes ?? []).find((s) => s.id === scr?.sceneId) ?? next.scenes?.[0];
            return { scene: scene ?? { id: DEFAULT_TV_SCENE_ID, name: '', type }, baseSceneId: scr?.sceneId ?? '' };
          };
          const rule = nowState.matchedRule;
          const currentCaption = `${tr(STUDIO_SCENE_TYPE_KEY[nowScene.type])} · ${
            rule ? tr('tv.act.bySchedule', { from: rule.from, to: rule.to }) : tr('tv.act.byDefault')
          }`;
          const status = displayedScreens.find((s) => s.id === previewScreenId);
          const displayPc = displayPcFor(previewScreenId);
          return (
            <TvActionPreview
              tvNumber={screenNumberOf(previewScreenId)}
              tvLabel={activeScreenLabel}
              online={Boolean(status?.online)}
              serverRunning={serverRunning}
              initial={actionPreview}
              currentType={nowScene.type}
              currentCaption={currentCaption}
              layoutTypes={TV_SCENE_TYPES}
              layoutLabel={(t) => tr(STUDIO_SCENE_TYPE_KEY[t])}
              layoutWire={(t) => <LayoutMiniWireframe type={t} />}
              renderNow={() => renderScene(nowScene, nowState.slides)}
              renderLayout={(t) => renderScene(sceneAfter(t).scene, enabledSlides)}
              layoutFacts={(t): TvLayoutFacts => {
                const after = sceneAfter(t);
                return {
                  // A schedule rule showing another scene right now hides the new main layout until it ends.
                  scheduleOverride: rule && rule.sceneId !== after.baseSceneId ? { from: rule.from, to: rule.to } : null,
                  hasSchedule: (activeCfgScreen?.schedule?.length ?? 0) > 0,
                  noStream: t === 'stream' && !after.scene.options?.streamUrl?.trim(),
                  noSlides: t === 'promo_full' && enabledSlides.length === 0,
                };
              }}
              displayName={displayPc ? displayPc.name || `PC-${displayPc.id}` : null}
              dirty={dirty}
              busy={actionBusy}
              onConfirm={handleActionConfirm}
              onClose={() => setActionPreview(null)}
              tr={tr}
            />
          );
        })()}
    </div>
  );
}
