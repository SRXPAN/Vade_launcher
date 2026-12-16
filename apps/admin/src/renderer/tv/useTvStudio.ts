import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  deriveTvConfigUrl,
  filterTvConfigForScreen,
  isDisplayPc,
  isForScreen,
  isValidTvScreenId,
  removeScreenFromTargets,
  resolveScreenState,
  resolveStreamEmbedUrl,
  resolveTvNow,
  sanitizeTvConfig,
  setTvScheduleRules,
  listTvScheduleRules,
  TV_LIMITS,
  type AppSettings,
  type DisplayPowerState,
  type PcRecord,
  type PcRuntime,
  type SiteContent,
  type TvDisplayConfig,
  type TvScene,
  type TvSceneFacts,
  type TvSceneType,
} from '@vade/protocol';
import type { SiteContentStatus, TvScreenCommand, TvScreenStatus, TvServerLogEntry, TvServerStatus } from '../../shared/api';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { useRole } from '../role';
import { useTvRemoteStatus } from '../TvRemoteStatus';
import { tvPublishErrorText, tvServerErrorText } from '../tvText';
import { useToast } from '../ui';
import { useEntityDraft } from '../useDraft';
import { addScene, DISPLAY_METHOD_KEY, ensureScreen, resolvePreviewMediaUrl, SCENE_TYPE_KEY } from './tvHelpers';

export interface TvStudioProps {
  settings: AppSettings;
  onSettingsSaved?: (s: AppSettings) => void;
  pcs?: PcRecord[];
  setPcs?: (pcs: PcRecord[]) => void;
  runtimes?: Record<number, PcRuntime>;
  onOpenSiteTab?: () => void;
  onOpenPricesEditor?: () => void;
}

/** One TV as the whole section shows it: its stable number, name and live state. */
export interface TvListItem extends TvScreenStatus {
  n: number;
  label: string;
  /** Has a saved record (name, scene); false = it only connected so far */
  registered: boolean;
}

/** State and actions of the TV section; the tabs are views of it. */
export function useTvStudio(
  config: TvDisplayConfig,
  setConfig: (cfg: TvDisplayConfig) => void,
  { settings, onSettingsSaved, pcs = [], setPcs, runtimes = {}, onOpenSiteTab, onOpenPricesEditor }: TvStudioProps,
) {
  const { t, locale } = useI18n();
  const tr = useCallback((k: string, p?: Record<string, string | number>) => t(k as never, p), [t]);
  const toast = useToast();
  const { requireOwner } = useRole();

  const saveConfig = useCallback((next: TvDisplayConfig) => api.saveTvConfig(next), []);
  const { draft, update, dirty, reset, save, saveNow, saving } = useEntityDraft(config, saveConfig, setConfig, {
    actionLabel: tr('tv.unlockHint'),
    savedToast: tr('tv.savedToast'),
  });

  const [tvId, setTvId] = useState<string>(() => config.screens[0]?.id ?? DEFAULT_TV_SCREEN_ID);
  const [serverStatus, setServerStatus] = useState<TvServerStatus | null>(null);
  const [serverLogs, setServerLogs] = useState<TvServerLogEntry[]>([]);
  const [liveScreens, setLiveScreens] = useState<TvScreenStatus[]>([]);
  const [screensLoading, setScreensLoading] = useState(false);
  const [screensRemoteError, setScreensRemoteError] = useState<string | null>(null);
  const [siteContent, setSiteContent] = useState<SiteContent | null>(null);
  const [siteStatus, setSiteStatus] = useState<SiteContentStatus | null>(null);
  const [hasTournament, setHasTournament] = useState<boolean | undefined>();
  const [publishing, setPublishing] = useState(false);
  const [restartingServer, setRestartingServer] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const endpointUrl = deriveTvConfigUrl(settings.site.url);
  const remote = useTvRemoteStatus(endpointUrl);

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
    const onError = (e: unknown) => {
      if (alive) toast('error', errorText(e));
    };
    void api.getTvServerStatus().then((st) => alive && setServerStatus(st), onError);
    void api.getTvServerLogs().then((logs) => alive && setServerLogs(logs), onError);
    void api.siteContentGet().then((sc) => alive && setSiteContent(sc), onError);
    void api.siteContentStatus().then((st) => alive && setSiteStatus(st), onError);
    const onTournaments = (list: Array<{ status: string }>) => alive && setHasTournament(list.some((x) => x.status === 'active'));
    void api.listTournaments().then(onTournaments, onError);
    void refreshScreens(true);
    const offs = [
      api.onTournamentsChanged(onTournaments),
      api.onTvServerStatus(setServerStatus),
      api.onTvServerLogs(setServerLogs),
      api.onTvScreens(setLiveScreens),
      api.onSiteContentStatus(setSiteStatus),
    ];
    return () => {
      alive = false;
      for (const off of offs) off();
    };
  }, [toast, refreshScreens]);

  const mutateDraft = useCallback(
    (fn: (next: TvDisplayConfig) => void) => requireOwner(tr('tv.unlockHint'), () => update(fn)),
    [requireOwner, tr, update],
  );

  /* ---------- TVs ---------- */
  const screens = useMemo<TvListItem[]>(() => {
    const byId = new Map<string, TvScreenStatus>();
    for (const row of liveScreens) if (row.source !== 'config') byId.set(row.id, { ...row, name: '' });
    for (const sc of draft.screens) {
      const live = byId.get(sc.id);
      if (live) Object.assign(live, { name: sc.name, sceneId: sc.sceneId });
      else {
        byId.set(sc.id, {
          id: sc.id,
          name: sc.name,
          sceneId: sc.sceneId,
          source: 'config',
          online: false,
          tabCount: 0,
          width: 0,
          height: 0,
          lastSeen: null,
        });
      }
    }
    // Stable numbers: saved TVs in their saved order, then the ones only seen on the network, by id. They never move when a
    // TV goes online or offline.
    const saved = draft.screens.map((s) => s.id);
    const seen = [...byId.keys()].filter((id) => !saved.includes(id)).sort((a, b) => a.localeCompare(b));
    return [...saved, ...seen].map((id, i) => {
      const row = byId.get(id)!;
      return { ...row, n: i + 1, label: row.name?.trim() || tr('tv.tvNumber', { n: i + 1 }), registered: saved.includes(id) };
    });
  }, [liveScreens, draft.screens, tr]);

  const tv = screens.find((s) => s.id === tvId) ?? screens[0] ?? null;
  const labelOf = (id: string) => screens.find((s) => s.id === id)?.label ?? id;

  const displayPcs = useMemo(
    () => pcs.filter((p) => isDisplayPc(p, runtimes[p.id])).sort((a, b) => a.id - b.id),
    [pcs, runtimes],
  );
  /** The stick / mini PC that opens this TV's page, if any: it can switch the TV itself on and off. */
  const displayPcFor = (screenId: string) =>
    displayPcs.find((dp) => (dp.screenId || runtimes[dp.id]?.info?.screenId || DEFAULT_TV_SCREEN_ID) === screenId) ?? null;

  /** What is known about the content behind a scene, by the same rules as on the TV (kiosk: playableStreamUrl). */
  const factsFor = (scene: Pick<TvScene, 'type' | 'options'>, at: Date = new Date()): TvSceneFacts => {
    const live = siteContent?.liveStream;
    const offAt = live?.autoOffAt ? new Date(live.autoOffAt).getTime() : NaN;
    const siteUrl = live?.active && !(offAt <= at.getTime()) ? live.url : '';
    const embed = resolveStreamEmbedUrl(scene.options?.streamUrl || siteUrl || '');
    // Twitch does not play on the LAN page (it needs an https address).
    const playable = Boolean(embed && !(embed.provider === 'twitch' && serverStatus?.running));
    return { content: siteContent ?? undefined, hasStream: playable || (siteContent ? false : undefined), hasTournament };
  };
  /** What a TV shows at a moment by a config: the saved one ("now") or the draft ("after saving"). */
  const nowOn = (screenId: string, cfg: TvDisplayConfig = config, at: Date = new Date()) =>
    resolveTvNow(cfg, screenId, factsFor(resolveScreenState(cfg, screenId, at).scene, at), at);
  const sceneOf = (id: string): TvScene | undefined => draft.scenes.find((s) => s.id === id);
  const sceneName = (scene: { id: string; type: TvSceneType } | undefined): string => {
    if (!scene) return '—';
    const named = sceneOf(scene.id)?.name.trim();
    return named && named !== 'Map + Promo' ? named : tr(SCENE_TYPE_KEY[scene.type]);
  };

  const renameTv = (id: string, name: string) => mutateDraft((d) => void (ensureScreen(d, id) && (ensureScreen(d, id)!.name = name)));
  const registerTv = (id: string, name = '') =>
    mutateDraft((d) => {
      const scr = ensureScreen(d, id);
      if (scr && name) scr.name = name;
    });

  const setBaseScene = (id: string, sceneId: string) =>
    mutateDraft((d) => {
      const scr = ensureScreen(d, id);
      if (scr) scr.sceneId = sceneId;
    });
  const createSceneFor = (id: string, type: TvSceneType) =>
    mutateDraft((d) => {
      const scr = ensureScreen(d, id);
      const scene = scr && addScene(d, type, tr(SCENE_TYPE_KEY[type]));
      if (scr && scene) scr.sceneId = scene.id;
    });

  const removeTv = (id: string) =>
    mutateDraft((d) => {
      d.screens = d.screens.filter((s) => s.id !== id);
      // Content that was only for this TV must not spread to all the others.
      const drop = (item: { screens?: string[] }) => {
        const next = removeScreenFromTargets(item.screens, id);
        if (next) item.screens = next;
        else delete item.screens;
      };
      for (const item of [...d.slides, ...d.qrCards, ...d.scenes, ...(d.schedule ?? []), ...(d.ticker ? [d.ticker, ...(d.ticker.items ?? [])] : [])]) drop(item);
    });

  /** Validates and adds a TV by the id of its link (`?screen=<id>`). */
  const addTv = (rawId: string, rawName: string): boolean => {
    const id = rawId.trim();
    if (!isValidTvScreenId(id)) {
      toast('error', tr('tv.screensInvalidId'));
      return false;
    }
    if (draft.screens.some((s) => s.id === id)) {
      toast('error', tr('tv.screensDuplicateId'));
      return false;
    }
    if (draft.screens.length >= TV_LIMITS.maxScreens) return false;
    registerTv(id, rawName.trim().slice(0, 60));
    setTvId(id);
    return true;
  };

  /* ---------- Commands ---------- */
  const sendCommand = (screenId: string, command: TvScreenCommand) =>
    requireOwner(tr('tv.unlockHint'), () => {
      const key = `${screenId}:${command}`;
      setBusyKey(key);
      void api
        .sendTvScreenCommand(screenId, command, command === 'identify' ? { durationMs: 10_000, name: labelOf(screenId) } : undefined)
        .then((res) => {
          if (res.ok) toast('ok', tr('tv.screenCmdOk', { id: labelOf(screenId), count: res.delivered }));
          else toast('error', tr('tv.screenCmdFail', { id: labelOf(screenId) }));
        })
        .catch((e) => toast('error', errorText(e)))
        .finally(() => setBusyKey((cur) => (cur === key ? null : cur)));
    });

  /** "Show now": takes effect at once, over the schedule; `sceneId` null returns the TV to its plan. */
  const forceScene = (screenId: string, sceneId: string | null, minutes: number | null): Promise<boolean> =>
    new Promise((resolve) => {
      requireOwner(tr('tv.unlockHint'), () => {
        const key = `${screenId}:force`;
        setBusyKey(key);
        void api
          .forceTvScene({ screenId, sceneId, minutes })
          .then((res) => {
            if (res.ok) toast('ok', tr(sceneId === null ? 'tv.force.clearedToast' : 'tv.force.doneToast', { name: labelOf(screenId) }));
            else toast('error', tr('tv.force.failedToast'));
            resolve(res.ok);
          })
          .catch((e) => {
            toast('error', errorText(e));
            resolve(false);
          })
          .finally(() => setBusyKey((cur) => (cur === key ? null : cur)));
      });
    });

  const runDisplay = async (key: string, fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusyKey(key);
    try {
      const res = await fn();
      toast(res.ok ? 'ok' : 'error', res.message);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusyKey(null);
    }
  };
  const displayPower = (pc: PcRecord, state: DisplayPowerState) =>
    runDisplay(`${pc.id}:power:${state}`, async () => {
      const res = await api.displayPower(pc.id, state);
      const methodKey = res.method ? DISPLAY_METHOD_KEY[res.method] : undefined;
      return { ok: res.ok, message: `${res.message}${methodKey ? ` (${tr(methodKey)})` : ''}` };
    });

  /* ---------- LAN server, links, publishing ---------- */
  const serverRunning = Boolean(serverStatus?.running);
  const serverUrls = serverStatus?.urls ?? [];
  // Always the loopback address: the page policy of the launcher allows pictures from this PC only, not from LAN addresses.
  const serverBaseUrl = serverRunning && serverStatus?.port ? `http://127.0.0.1:${serverStatus.port}` : '';
  const mediaUrl = (ref: string | undefined) => resolvePreviewMediaUrl(ref, serverBaseUrl, settings.site.url);

  /** The link to open on a TV: the LAN server, or the website page when the server is off. */
  const tvUrl = (screenId: string): string | null => {
    const query = screenId === DEFAULT_TV_SCREEN_ID ? '' : `?screen=${encodeURIComponent(screenId)}`;
    const lan = serverUrls.find((u) => !u.includes('127.0.0.1')) ?? serverUrls[0];
    if (lan) return `${lan.replace(/\/$/, '')}/${query}`;
    try {
      return `${new URL(settings.site.url.trim()).origin}/tv${query}`;
    } catch {
      return null;
    }
  };

  const copyUrl = (url: string) =>
    void navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopiedUrl(url);
        toast('ok', tr('tv.urlCopied'));
        window.setTimeout(() => setCopiedUrl((cur) => (cur === url ? null : cur)), 1800);
      })
      .catch((e) => toast('error', errorText(e)));

  const openInBrowser = (opts?: { sceneId?: string; screenId?: string; at?: string }) =>
    void api
      .openTvPreview(opts)
      .then((res) => {
        if (!res.ok) toast('error', tvServerErrorText(t, serverStatus) ?? tr('tv.previewNotRunning'));
      })
      .catch((e) => toast('error', errorText(e)));

  const restartServer = () =>
    requireOwner(tr('tv.unlockHint'), () => {
      setRestartingServer(true);
      void api
        .restartTvServer()
        .then((st) => {
          setServerStatus(st);
          if (st.running) toast('ok', tr('tv.serverRestartOk'));
          else if (st.error) toast('error', tvServerErrorText(t, st) ?? st.error);
        })
        .catch((e) => toast('error', errorText(e)))
        .finally(() => setRestartingServer(false));
    });

  const publish = () =>
    requireOwner(tr('tv.unlockHint'), () => {
      void (async () => {
        setPublishing(true);
        try {
          if (dirty && !(await saveNow())) return;
          const res = await api.publishTvConfig();
          if (res.ok) toast('ok', tr('tv.publishOkToast'));
          else toast('error', tvPublishErrorText(t, res));
          remote.setPublishStatus(await api.getTvPublishStatus());
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setPublishing(false);
        }
      })();
    });

  /** What the live preview frame gets: the draft of one TV, cleaned exactly like the server does it. */
  const draftForTv = useCallback((screenId: string) => filterTvConfigForScreen(sanitizeTvConfig(draft), screenId), [draft]);

  const rules = useMemo(() => listTvScheduleRules(draft), [draft]);

  const studioRef = useRef<HTMLDivElement>(null);

  return {
    t,
    tr,
    locale,
    toast,
    requireOwner,
    settings,
    onSettingsSaved,
    pcs,
    setPcs,
    runtimes,
    onOpenSiteTab,
    onOpenPricesEditor,
    /** Saved config (what the TVs show) and the editor's draft */
    config,
    draft,
    dirty,
    saving,
    save,
    reset,
    mutateDraft,
    screens,
    tv,
    tvId: tv?.id ?? DEFAULT_TV_SCREEN_ID,
    setTvId,
    labelOf,
    nowOn,
    factsFor,
    sceneOf,
    sceneName,
    scenesFor: (screenId: string) => draft.scenes.filter((s) => isForScreen(s, screenId)),
    addTv,
    registerTv,
    renameTv,
    removeTv,
    setBaseScene,
    createSceneFor,
    rules,
    setRules: (next: ReturnType<typeof listTvScheduleRules>) => mutateDraft((d) => setTvScheduleRules(d, next)),
    liveScreens,
    refreshScreens,
    screensLoading,
    screensRemoteError,
    sendCommand,
    forceScene,
    busyKey,
    displayPcs,
    displayPcFor,
    runDisplay,
    displayPower,
    serverStatus,
    serverLogs,
    serverRunning,
    serverUrls,
    restartServer,
    restartingServer,
    mediaUrl,
    tvUrl,
    copyUrl,
    copiedUrl,
    openInBrowser,
    endpointUrl,
    remote,
    publish,
    publishing,
    siteContent,
    siteStatus,
    draftForTv,
    defaultSceneId: draft.scenes[0]?.id ?? DEFAULT_TV_SCENE_ID,
    studioRef,
  };
}

export type TvStudio = ReturnType<typeof useTvStudio>;
