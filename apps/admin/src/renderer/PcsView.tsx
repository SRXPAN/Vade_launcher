import {
  ChevronDown,
  CircleStop,
  ClipboardList,
  KeyRound,
  Layers,
  LayoutGrid,
  LoaderCircle,
  LogOut,
  Map as MapIcon,
  Megaphone,
  Moon,
  PackageOpen,
  Play,
  Plus,
  Power,
  PowerOff,
  Radar,
  RotateCcw,
  Search,
  Snowflake,
  Sun,
  Terminal,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  compareVersions,
  deriveDisplayStatus,
  ERR_OCCUPIED,
  isDisplayPc,
  resolveHealthThresholds,
  type AppSettings,
  type PcRecord,
  type PcRuntime,
  type RestartLauncherApp,
} from '@vade/protocol';
import { requiresOwnerForAction } from '../shared/access';
import type { ActionResult, AgentUpdateStatus, PcAction, QueueRunStatus } from '../shared/api';
import { api, errorText } from './api';
import { DeployDialog } from './DeployDialog';
import { DiagDialog } from './DiagDialog';
import {
  actionConfirm,
  actionLabel,
  ACTIONS,
  nextFreeId,
  occupancyOf,
  occupancyText,
  queueStateLabel,
  scheduleLabel,
  zonesOf,
} from './format';
import { useI18n } from './i18n';
import { LogDrawer } from './LogDrawer';
import { ClubMap, type SelectMode } from './map/ClubMap';
import { Floating, PcMenu, type Anchor } from './map/MapPopups';
import { mapTone } from './map/mapStatus';
import { NotifyModal } from './NotifyModal';
import { PcCard } from './PcCard';
import { PcEditor } from './PcEditor';
import { ReservationModal } from './ReservationModal';
import { useRole } from './role';
import { AgentUpdateDialog, QueueDialog } from './RunDialogs';
import { PcsActionPreview, type PreviewConfirm } from './viz/PcsActionPreview';
import { isDirectKind, startTrackedRun, TRACKED_KINDS, withResults, type BulkKind, type DirectKind, type TrackedRun } from './viz/pcsPlan';
import { PcsWaves, type WaveSource } from './viz/PcsWaveViz';
import { ScanDialog } from './ScanDialog';
import { ServiceNoteModal } from './ServiceNoteModal';
import { ShiftMacroModal } from './ShiftMacroModal';
import { ShiftNotesModal } from './ShiftNotesModal';
import { SteamLoginDialog } from './SteamLoginDialog';
import { ConfirmDialog, Menu, Modal, Segmented, useToast } from './ui';

interface Props {
  pcs: PcRecord[];
  setPcs: (pcs: PcRecord[]) => void;
  runtimes: Record<number, PcRuntime>;
  settings: AppSettings;
  onSettingsSaved: (s: AppSettings) => void;
  hasActiveAnnouncement: boolean;
  onOpenAnnounce: () => void;
}

/** Actions that close Steam / games / browsers: they need the "player on the PC" warning. */
const KICKS_PLAYER: PcAction[] = ['test', 'run', 'clean-logins'];

type ViewMode = 'map' | 'cards';
const VIEW_KEY = 'vade.pcsView';

function loadViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_KEY) === 'cards' ? 'cards' : 'map';
  } catch {
    return 'map';
  }
}

export function PcsView({ pcs, setPcs, runtimes, settings, onSettingsSaved, hasActiveAnnouncement, onOpenAnnounce }: Props) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const { state: roleState, requireOwner } = useRole();
  const [view, setView] = useState<ViewMode>(loadViewMode);
  const [zone, setZone] = useState('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editor, setEditor] = useState<{ pc: PcRecord; originalId: number | null; onCreated?: (pc: PcRecord) => void } | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [steamFor, setSteamFor] = useState<number[] | null>(null);
  const [logPc, setLogPc] = useState<number | null>(null);
  const [diagPc, setDiagPc] = useState<number | null>(null);
  const [noteFor, setNoteFor] = useState<PcRecord | null>(null);
  const [reserveFor, setReserveFor] = useState<PcRecord | null>(null);
  const [shiftNotesOpen, setShiftNotesOpen] = useState(false);
  const [shiftMacro, setShiftMacro] = useState<'open' | 'close' | null>(null);
  const [notifyPc, setNotifyPc] = useState<PcRecord | null>(null);
  const [confirm, setConfirm] = useState<{ action: PcAction; ids: number[] } | null>(null);
  const [occupiedPrompt, setOccupiedPrompt] = useState<{ action: PcAction; ids: number[]; busyIds: number[] } | null>(null);
  const [busy, setBusy] = useState<PcAction | null>(null);
  const [queueStatus, setQueueStatus] = useState<QueueRunStatus | null>(null);
  const [updateStatus, setUpdateStatus] = useState<AgentUpdateStatus | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [latestAgent, setLatestAgent] = useState<string | null>(null);
  const [updateFor, setUpdateFor] = useState<number[] | null>(null);
  const [queueFor, setQueueFor] = useState<number[] | null>(null);
  const [deployFor, setDeployFor] = useState<number[] | null>(null);
  const [cardMenu, setCardMenu] = useState<{ pcId: number; anchor: Anchor } | null>(null);
  /** Visual v2: before-action preview of a bulk action, and the bulk command followed on the hall afterwards */
  const [preview, setPreview] = useState<BulkKind | null>(null);
  const [tracked, setTracked] = useState<TrackedRun | null>(null);
  const cardMenuRef = useRef<HTMLDivElement | null>(null);
  // Callbacks read runtimes through a ref so memoised cards are not re-rendered on every status tick.
  const rtRef = useRef(runtimes);
  rtRef.current = runtimes;

  useEffect(() => {
    void api.getQueueStatus().then(setQueueStatus);
    void api.getAgentUpdateStatus().then(setUpdateStatus);
    void api.getBundledAgent().then((s) => setLatestAgent(s?.version ?? null));
    const off1 = api.onQueueStatus(setQueueStatus);
    const off2 = api.onAgentUpdateStatus(setUpdateStatus);
    return () => {
      off1();
      off2();
    };
  }, []);

  useEffect(() => {
    if (view !== 'cards') setCardMenu(null);
  }, [view]);

  useEffect(() => {
    if (!cardMenu) return;
    const onDown = (e: MouseEvent) => {
      if (cardMenuRef.current?.contains(e.target as Node)) return;
      setCardMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCardMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [cardMenu]);

  /** Per-PC queue / agent rollout status line while active. */
  const runStates = useMemo(() => {
    const trLocal = (k: string, p?: Record<string, string | number>) => t(k as never, p);
    const m: Record<number, string> = {};
    if (queueStatus?.active) {
      for (const i of queueStatus.items) {
        if (i.state !== 'done') {
          m[i.pcId] = `${trLocal('pcui.pcs.runStateQueue', { state: queueStateLabel(i.state, trLocal) })}${i.message ? ` — ${i.message}` : ''}`;
        }
      }
    }
    if (updateStatus?.active) {
      for (const i of updateStatus.items) {
        m[i.pcId] = `${trLocal('pcui.pcs.runStateAgentUpdate', { state: queueStateLabel(i.state, trLocal) })}${i.message ? ` — ${i.message}` : ''}`;
      }
    }
    return m;
  }, [queueStatus, updateStatus, t]);
  const openUpdate = useCallback((ids: number[]) => requireOwner(t('pcs.updateAgentAction'), () => setUpdateFor(ids)), [requireOwner, t]);

  const gamingPcs = useMemo(
    () => pcs.filter((p) => !isDisplayPc(p, runtimes[p.id])),
    [pcs, runtimes],
  );

  useEffect(() => {
    setSelected((s) => new Set([...s].filter((id) => gamingPcs.some((p) => p.id === id))));
  }, [gamingPcs]);

  const zones = useMemo(() => zonesOf(gamingPcs), [gamingPcs]);
  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      gamingPcs.filter((p) => {
        if (zone !== 'all' && p.zone !== zone) return false;
        if (!q) return true;
        const host = runtimes[p.id]?.info?.hostname ?? '';
        return [String(p.id), p.ip, p.mac, p.name ?? '', host].some((v) => v.toLowerCase().includes(q));
      }),
    [gamingPcs, zone, q, runtimes],
  );
  const groups = zone === 'all' ? zones.map((z) => ({ zone: z, pcs: visible.filter((p) => p.zone === z) })).filter((g) => g.pcs.length) : [{ zone, pcs: visible }];
  const visibleIds = useMemo(() => new Set(visible.map((p) => p.id)), [visible]);
  const selIds = gamingPcs.filter((p) => selected.has(p.id)).map((p) => p.id);
  const allVisible = visible.length > 0 && visible.every((p) => selected.has(p.id));
  const someVisible = visible.some((p) => selected.has(p.id));

  const changeView = (v: ViewMode) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // the choice is only a convenience
    }
  };

  const toggle = useCallback((id: number) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);
  const selectOnMap = useCallback((ids: number[], mode: SelectMode) => {
    setSelected((s) => {
      if (mode === 'replace') return new Set(ids);
      const n = new Set(s);
      for (const id of ids) {
        if (mode === 'toggle' && n.has(id)) n.delete(id);
        else n.add(id);
      }
      return n;
    });
  }, []);
  const addPcAt = useCallback(
    (id: number, zoneName: string, onCreated?: (pc: PcRecord) => void) => {
      requireOwner(t('pcs.addPc'), () => setEditor({ pc: { id, ip: '', mac: '', zone: zoneName }, originalId: null, onCreated }));
    },
    [requireOwner, t],
  );
  const selectWhere = (pred: (p: PcRecord) => boolean) => setSelected(new Set(gamingPcs.filter(pred).map((p) => p.id)));

  const execute = useCallback(
    async (action: PcAction, ids: number[], force = false): Promise<ActionResult[] | null> => {
      if (!ids.length) return null;
      const trLocal = (k: string, p?: Record<string, string | number>) => t(k as never, p);
      setBusy(action);
      try {
        const res = await api.runAction(action, ids, { force });
        const ok = res.filter((r) => r.ok);
        const bad = res.filter((r) => !r.ok);
        const label = actionLabel(action, trLocal);
        const who = ids.length === 1 ? t('common.pcNum', { id: ids[0] }) : trLocal('pcui.pcs.ofCountPcs', { ok: ok.length, total: ids.length });
        if (!bad.length) {
          toast('ok', `${label}${force ? trLocal('pcui.pcs.forceSuffix') : ''}: ${who}${ids.length === 1 ? ` — ${ok[0].message}` : ''}`);
        } else {
          const errLines = bad
            .slice(0, 6)
            .map((r) => `${t('common.pcNum', { id: r.pcId })}: ${r.message}`)
            .join('\n');
          const occHint = bad.some((r) => r.code === ERR_OCCUPIED) ? `\n${trLocal('pcui.pcs.occupiedRepeatHint')}` : '';
          toast(ok.length ? 'warn' : 'error', `${trLocal('pcui.pcs.actionSummary', { action: label, ok: ok.length, err: bad.length })}\n${errLines}${occHint}`);
        }
        return res;
      } catch (e) {
        toast('error', errorText(e));
        return null;
      } finally {
        setBusy(null);
      }
    },
    [toast, t],
  );

  const request = useCallback(
    (action: PcAction, ids: number[]) => {
      if (!ids.length) return;
      if (KICKS_PLAYER.includes(action)) {
        const busyIds = ids.filter((id) => occupancyOf(rtRef.current[id]) === 'occupied');
        if (busyIds.length) {
          setOccupiedPrompt({ action, ids, busyIds });
          return;
        }
      }
      if (actionConfirm(action)) setConfirm({ action, ids });
      else void execute(action, ids);
    },
    [execute],
  );
  const occupiedAmong = (ids: number[]) => ids.filter((id) => occupancyOf(runtimes[id]) === 'occupied');

  const openEditor = useCallback((pc: PcRecord) => requireOwner(t('pcs.editPc'), () => setEditor({ pc, originalId: pc.id })), [requireOwner, t]);
  const openLogs = useCallback((id: number) => {
    setCardMenu(null);
    setLogPc(id);
  }, []);
  const openCardMenu = useCallback((pc: PcRecord, anchor: Anchor) => {
    setCardMenu((prev) => (prev?.pcId === pc.id ? null : { pcId: pc.id, anchor }));
  }, []);
  const cardMenuPc = cardMenu ? gamingPcs.find((p) => p.id === cardMenu.pcId) : undefined;
  const logPcRecord = logPc != null ? gamingPcs.find((p) => p.id === logPc) : undefined;
  const diagPcRecord = diagPc != null ? gamingPcs.find((p) => p.id === diagPc) : undefined;
  const shiftNotesCount = useMemo(() => gamingPcs.filter((p) => p.serviceNote?.outOfService || p.serviceNote?.text?.trim()).length, [gamingPcs]);
  const targetHzFor = useCallback((pc: PcRecord) => resolveHealthThresholds(settings.alerts, pc.zone).minRefreshRateHz || 240, [settings.alerts]);

  const handleToggleRepair = useCallback(
    async (pc: PcRecord) => {
      const nextOut = !pc.serviceNote?.outOfService;
      const text = pc.serviceNote?.text ?? '';
      try {
        const nextPcs = await api.setPcServiceNote(
          pc.id,
          !nextOut && !text.trim() ? null : { outOfService: nextOut, text, author: roleState.operatorName || undefined },
        );
        setPcs(nextPcs);
        toast('ok', nextOut ? tr('note.savedRepairToast', { id: pc.id }) : tr('shift.repairClearedToast', { id: pc.id }));
      } catch (e) {
        toast('error', errorText(e));
      }
    },
    [roleState.operatorName, setPcs, toast],
  );

  const handleRestoreHz = useCallback(
    async (pc: PcRecord) => {
      try {
        const res = await api.diagRestoreRefreshRate(pc.id, targetHzFor(pc));
        toast(res.ok ? 'ok' : 'error', res.message);
      } catch (e) {
        toast('error', errorText(e));
      }
    },
    [targetHzFor, toast],
  );

  const handleRestartLauncher = useCallback(
    async (pc: PcRecord, app: RestartLauncherApp) => {
      try {
        const res = await api.diagRestartLauncher(pc.id, app);
        toast(res.ok ? 'ok' : 'error', res.message);
      } catch (e) {
        toast('error', errorText(e));
      }
    },
    [toast],
  );

  const needsOwnerPin = (action: PcAction, ids: number[], force: boolean) =>
    requiresOwnerForAction({
      pinEnabled: roleState.pinEnabled,
      role: roleState.role,
      action,
      occupiedCount: occupiedAmong(ids).length,
      force,
    });

  /** hooks: optional callbacks of the visual v2 wave (when the command really starts, and its results). */
  const runWithOptionalPin = (
    action: PcAction,
    ids: number[],
    force: boolean,
    hooks?: { onStart?: () => void; onDone?: (res: ActionResult[] | null) => void },
  ) => {
    const go = () => {
      hooks?.onStart?.();
      void execute(action, ids, force).then((res) => hooks?.onDone?.(res));
    };
    if (needsOwnerPin(action, ids, force)) {
      requireOwner(actionLabel(action, tr), go);
      return;
    }
    go();
  };

  /** Preview confirmed: direct commands go through the same execute path; queue / agent update open their dialogs. */
  const confirmPreview = (req: PreviewConfirm) => {
    setPreview(null);
    if (req.kind === 'queue') return setQueueFor(req.ids);
    if (req.kind === 'agent-update') return openUpdate(req.ids);
    if (!isDirectKind(req.kind)) return;
    const action: DirectKind = req.kind;
    if (!TRACKED_KINDS.has(action)) return runWithOptionalPin(action, req.ids, req.force);
    let runId = '';
    runWithOptionalPin(action, req.ids, req.force, {
      onStart: () => {
        const run = startTrackedRun(action, req.ids, rtRef.current, Date.now());
        runId = run.id;
        setTracked(run);
      },
      onDone: (res) => setTracked((prev) => (prev && prev.id === runId ? withResults(prev, res) : prev)),
    });
  };

  const retryWave = (source: WaveSource, ids: number[]) => {
    if (source === 'queue') return setQueueFor(ids);
    if (source === 'agent') return openUpdate(ids);
    if (!tracked) return;
    setSelected(new Set(ids));
    setPreview(tracked.action);
  };

  const bulk = (action: DirectKind, icon: ReactNode) => (
    <button className={`btn small ${ACTIONS[action].danger ? 'danger' : ''}`} disabled={!selIds.length || busy != null} onClick={() => setPreview(action)}>
      {busy === action ? <LoaderCircle size={14} className="spin" /> : icon}
      {actionLabel(action, tr)}
    </button>
  );

  return (
    <div className={`pcs-view ${view}${logPcRecord ? ' has-drawer' : ''}${selIds.length ? ' has-bulk' : ''}`}>
      <div className="pcs-stage">
      <div className="pcs-main" onScroll={() => cardMenu && setCardMenu(null)}>
      <div className="toolbar">
        <div className="toolbar-row">
          <Segmented
            value={view}
            onChange={changeView}
            options={[
              {
                value: 'map',
                label: (
                  <span className="seg-icon">
                    <MapIcon size={14} /> {t('pcs.viewMap')}
                  </span>
                ),
              },
              {
                value: 'cards',
                label: (
                  <span className="seg-icon">
                    <LayoutGrid size={14} /> {t('pcs.viewCards')}
                  </span>
                ),
              },
            ]}
          />
          <Segmented
            value={zone}
            onChange={setZone}
            options={[{ value: 'all', label: `${t('pcs.all')} (${gamingPcs.length})` }, ...zones.map((z) => ({ value: z, label: `${z} (${gamingPcs.filter((p) => p.zone === z).length})` }))]}
          />
          <div className="search">
            <Search size={15} />
            <input className="input" placeholder={t('pcs.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <Menu
            down
            trigger={(open) => (
              <button className="btn small" onClick={open}>
                {selIds.length ? t('pcs.selectedCount', { count: selIds.length }) : t('pcs.selectMenu')} <ChevronDown size={14} />
              </button>
            )}
          >
            {(close) => {
              const pick = (label: string, pred: (p: PcRecord) => boolean) => (
                <button
                  onClick={() => {
                    selectWhere(pred);
                    close();
                  }}
                >
                  {label}
                </button>
              );
              return (
                <>
                  {pick(t('pcs.allPcs'), () => true)}
                  {zones.map((z) => (
                    <span key={z}>{pick(t('pcs.zonePrefix', { zone: z }), (p) => p.zone === z)}</span>
                  ))}
                  <hr />
                  {pick(t('pcs.freePcs'), (p) => occupancyOf(runtimes[p.id]) === 'free')}
                  {pick(t('pcs.occupiedPcs'), (p) => occupancyOf(runtimes[p.id]) === 'occupied')}
                  {pick('Online', (p) => runtimes[p.id]?.link === 'online')}
                  {pick(t('pcs.offlineSleeping'), (p) => ['offline', 'sleeping'].includes(deriveDisplayStatus(runtimes[p.id])))}
                  {pick(t('pcs.withErrors'), (p) => deriveDisplayStatus(runtimes[p.id]) === 'error')}
                  <hr />
                  <button
                    onClick={() => {
                      setSelected(new Set());
                      close();
                    }}
                  >
                    {t('pcs.clearSelection')}
                  </button>
                </>
              );
            }}
          </Menu>
          <span className="spacer" />
          <Menu
            down
            trigger={(open) => (
              <button type="button" className="btn small" onClick={open}>
                {tr('shift.menuBtn')} <ChevronDown size={13} />
              </button>
            )}
          >
            {(close) => (
              <>
                <button
                  onClick={() => {
                    close();
                    setShiftMacro('open');
                  }}
                >
                  <Sun size={15} /> {tr('shift.openTitle')}
                </button>
                <button
                  onClick={() => {
                    close();
                    setShiftMacro('close');
                  }}
                >
                  <Moon size={15} /> {tr('shift.closeTitle')}
                </button>
              </>
            )}
          </Menu>
          <button
            type="button"
            className={`btn small ${shiftNotesCount > 0 ? 'has-notes' : ''}`}
            onClick={() => setShiftNotesOpen(true)}
          >
            <ClipboardList size={14} /> {tr('shift.notesBtn', { count: shiftNotesCount })}
          </button>
          <button
            type="button"
            className={`btn small announce-top-btn ${hasActiveAnnouncement ? 'is-live' : ''}`}
            onClick={onOpenAnnounce}
            title={hasActiveAnnouncement ? t('announce.headerBtnActive') : t('announce.headerBtn')}
          >
            <Megaphone size={14} />
            {hasActiveAnnouncement ? t('announce.headerBtnActive') : t('announce.headerBtn')}
          </button>
          <button className="btn small" onClick={() => setScanOpen(true)}>
            <Radar size={15} /> {t('pcs.scanNetwork')}
          </button>
          <button
            className="btn small primary"
            onClick={() => requireOwner(t('pcs.addPc'), () => setEditor({ pc: { id: nextFreeId(pcs), ip: '', mac: '', zone: zone !== 'all' ? zone : 'Regular' }, originalId: null }))}
          >
            <Plus size={15} /> {t('pcs.addPc')}
          </button>
        </div>
      </div>

      <PcsWaves
        pcs={gamingPcs}
        runtimes={runtimes}
        queueStatus={queueStatus}
        updateStatus={updateStatus}
        tracked={tracked}
        dismissed={dismissed}
        onDismiss={(key) => setDismissed((d) => [...d, key])}
        onDismissTracked={() => setTracked(null)}
        onCancelQueue={() => void api.cancelQueue()}
        onCancelUpdate={() => void api.cancelAgentUpdate()}
        onRetry={retryWave}
      />

      {view === 'map' ? (
        <ClubMap
          pcs={gamingPcs}
          runtimes={runtimes}
          settings={settings}
          selected={selected}
          visible={visibleIds}
          filterActive={zone !== 'all' || q !== ''}
          runStates={runStates}
          latestAgentVersion={latestAgent}
          onSelect={selectOnMap}
          onAction={request}
          onLogs={openLogs}
          onDiag={setDiagPc}
          onEdit={openEditor}
          onAddPc={addPcAt}
          onSteamLogin={setSteamFor}
          onUpdateAgent={openUpdate}
          onBeforeEdit={(proceed) => requireOwner(tr('map.editLockHint'), proceed)}
          onToggleRepair={(pc) => void handleToggleRepair(pc)}
          onEditNote={setNoteFor}
          onEditReservation={setReserveFor}
          onNotify={setNotifyPc}
          onRestoreHz={(pc) => void handleRestoreHz(pc)}
          onRestartLauncher={(pc, app) => void handleRestartLauncher(pc, app)}
        />
      ) : visible.length === 0 ? (
        <div className="empty">{gamingPcs.length ? t('pcs.empty') : t('pcs.emptyList')}</div>
      ) : (
        groups.map((g) => (
          <section key={g.zone} className="zone-section">
            {zone === 'all' && (
              <div className="zone-head">
                {g.zone} <span className="dim">{g.pcs.length}</span>
                <span className="line" />
              </div>
            )}
            {zone !== 'all' && <div style={{ height: 12 }} />}
            <div className="grid">
              {g.pcs.map((pc) => (
                <PcCard
                  key={pc.id}
                  pc={pc}
                  rt={runtimes[pc.id]}
                  selected={selected.has(pc.id)}
                  menuOpen={cardMenu?.pcId === pc.id}
                  runTime={scheduleLabel(settings, pc, tr)}
                  alerts={settings.alerts}
                  latestAgentVersion={latestAgent}
                  runState={runStates[pc.id] ?? null}
                  onToggle={toggle}
                  onOpenMenu={openCardMenu}
                  onLogs={openLogs}
                />
              ))}
            </div>
          </section>
        ))
      )}
      {view === 'cards' && <div style={{ height: 24 }} />}
      </div>

      {view === 'cards' && cardMenu && cardMenuPc && (
        <Floating
          anchor={cardMenu.anchor}
          bounds={{ w: typeof window !== 'undefined' ? window.innerWidth : 1280, h: typeof window !== 'undefined' ? window.innerHeight : 800 }}
          className="map-menu card-pc-menu"
          innerRef={cardMenuRef}
        >
          <PcMenu
            id={cardMenuPc.id}
            pc={cardMenuPc}
            rt={runtimes[cardMenuPc.id]}
            tone={mapTone(runtimes[cardMenuPc.id], true)}
            selected={selected.has(cardMenuPc.id)}
            outdated={Boolean(
              runtimes[cardMenuPc.id]?.info?.version &&
                latestAgent &&
                compareVersions(runtimes[cardMenuPc.id]!.info!.version, latestAgent) < 0,
            )}
            unplacedCount={0}
            onClose={() => setCardMenu(null)}
            onAction={request}
            onLogs={openLogs}
            onDiag={setDiagPc}
            onEdit={openEditor}
            onSteam={setSteamFor}
            onUpdateAgent={openUpdate}
            onToggleSelect={toggle}
            onAdd={() => undefined}
            onBindSlot={() => undefined}
            onToggleRepair={(p) => void handleToggleRepair(p)}
            onEditNote={setNoteFor}
            onEditReservation={setReserveFor}
            onNotify={setNotifyPc}
            onRestoreHz={(p) => void handleRestoreHz(p)}
            onRestartLauncher={(p, app) => void handleRestartLauncher(p, app)}
            targetHz={targetHzFor(cardMenuPc)}
          />
        </Floating>
      )}

      {selIds.length > 0 && (
        <div className="bulk-dock" role="region" aria-label={t('pcs.selectedCount', { count: selIds.length })}>
          <span className="bulk-dock-count">{t('pcs.selectedCount', { count: selIds.length })}</span>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => (allVisible ? setSelected(new Set()) : setSelected(new Set([...selected, ...visible.map((p) => p.id)])))}
          >
            {allVisible ? t('pcs.clearSelection') : t('pcs.selectAll')}
          </button>
          <span className="divider-v" />
          <div className="btn-group">
            {bulk('wake', <Power size={14} />)}
            {bulk('test', <Play size={14} />)}
            {bulk('clean-logins', <LogOut size={14} />)}
            {bulk('cancel', <CircleStop size={14} />)}
          </div>
          <span className="divider-v" />
          <div className="btn-group">
            {bulk('sleep', <Moon size={14} />)}
            {bulk('hibernate', <Snowflake size={14} />)}
            {bulk('restart', <RotateCcw size={14} />)}
            {bulk('shutdown', <PowerOff size={14} />)}
          </div>
          <span className="divider-v" />
          <div className="btn-group">
            <button
              type="button"
              className="btn small"
              disabled={busy != null}
              onClick={() => setSteamFor(selIds)}
            >
              <KeyRound size={14} /> {t('pcs.steamLogin')}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy != null}
              onClick={() => setPreview('queue')}
            >
              <Layers size={14} /> {t('pcs.queueAction')}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy != null}
              onClick={() => setPreview('agent-update')}
            >
              <PackageOpen size={14} /> {t('pcs.updateAgentAction')}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy != null}
              onClick={() => requireOwner(t('pcs.deployAction'), () => setDeployFor(selIds))}
            >
              <Terminal size={14} /> {t('pcs.deployAction')}
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            title={t('pcs.clearSelection')}
            onClick={() => setSelected(new Set())}
          >
            <X size={14} />
          </button>
        </div>
      )}
      </div>

      {logPcRecord && (
        <LogDrawer
          pc={logPcRecord}
          rt={runtimes[logPcRecord.id]}
          settings={settings}
          onSettingsSaved={onSettingsSaved}
          onClose={() => setLogPc(null)}
          onAction={request}
          onDiag={setDiagPc}
        />
      )}
      {diagPcRecord && <DiagDialog pc={diagPcRecord} rt={runtimes[diagPcRecord.id]} settings={settings} onClose={() => setDiagPc(null)} />}
      {deployFor && <DeployDialog pcIds={deployFor} runtimes={runtimes} settings={settings} onClose={() => setDeployFor(null)} />}
      {noteFor && (
        <ServiceNoteModal
          pc={noteFor}
          operatorName={roleState.operatorName || undefined}
          onClose={() => setNoteFor(null)}
          onSaved={setPcs}
        />
      )}
      {reserveFor && (
        <ReservationModal
          pc={reserveFor}
          onClose={() => setReserveFor(null)}
          onSaved={setPcs}
        />
      )}
      {shiftNotesOpen && (
        <ShiftNotesModal
          pcs={gamingPcs}
          operatorName={roleState.operatorName || undefined}
          onEditNote={(p) => {
            setShiftNotesOpen(false);
            setNoteFor(p);
          }}
          onLogs={(id) => {
            setShiftNotesOpen(false);
            setLogPc(id);
          }}
          onUpdated={setPcs}
          onClose={() => setShiftNotesOpen(false)}
        />
      )}
      {shiftMacro && (
        <ShiftMacroModal
          mode={shiftMacro}
          pcs={pcs}
          runtimes={runtimes}
          settings={settings}
          onClose={() => setShiftMacro(null)}
        />
      )}
      {notifyPc && <NotifyModal pc={notifyPc} onClose={() => setNotifyPc(null)} />}
      {occupiedPrompt && (
        <Modal
          title={
            occupiedPrompt.busyIds.length === 1
              ? tr('pcui.pcs.occupiedSingleTitle', { id: occupiedPrompt.busyIds[0] })
              : tr('pcui.pcs.occupiedMultiTitle', { count: occupiedPrompt.busyIds.length })
          }
          icon={<User size={18} color="var(--occ)" />}
          onClose={() => setOccupiedPrompt(null)}
          footer={(() => {
            const p = occupiedPrompt;
            const free = p.ids.filter((id) => !p.busyIds.includes(id));
            const close = () => setOccupiedPrompt(null);
            return (
              <>
                <button className="btn" onClick={close}>
                  {t('common.cancel')}
                </button>
                {free.length > 0 && (
                  <button
                    className="btn primary"
                    autoFocus
                    onClick={() => {
                      close();
                      void execute(p.action, free);
                    }}
                  >
                    {tr('pcui.pcs.freeOnlyBtn', { count: free.length })}
                  </button>
                )}
                <button
                  className="btn danger solid"
                  onClick={() => {
                    close();
                    runWithOptionalPin(p.action, p.ids, true);
                  }}
                >
                  {p.ids.length > 1 ? tr('pcui.pcs.forceAllBtn', { count: p.ids.length }) : tr('pcui.pcs.forceBtn')}
                </button>
              </>
            );
          })()}
        >
          <p className="muted" style={{ marginTop: 0 }}>
            {tr('pcui.pcs.occupiedWarn', { action: actionLabel(occupiedPrompt.action, tr) })}
          </p>
          <ul className="occ-list">
            {occupiedPrompt.busyIds.map((id) => (
              <li key={id}>
                <strong>{t('common.pcNum', { id })}</strong> — {occupancyText(runtimes[id], tr)}
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {scanOpen && (
        <ScanDialog
          pcs={pcs}
          settings={settings}
          onClose={() => setScanOpen(false)}
          onAdd={(ip, mac) => requireOwner(t('pcs.addPc'), () => setEditor({ pc: { id: nextFreeId(pcs), ip, mac, zone: 'Regular' }, originalId: null }))}
          onPcsChanged={setPcs}
        />
      )}
      {editor && (
        <PcEditor
          initial={editor.pc}
          originalId={editor.originalId}
          pcs={pcs}
          zones={zones}
          onClose={() => setEditor(null)}
          onSaved={(list, savedPc) => {
            const cb = editor.onCreated;
            setPcs(list);
            setEditor(null);
            if (savedPc && cb) cb(savedPc);
          }}
        />
      )}
      {preview && (
        <PcsActionPreview
          initialKind={preview}
          pcs={gamingPcs}
          runtimes={runtimes}
          selected={selIds}
          onSelect={(ids) => setSelected(new Set(ids))}
          settings={settings}
          bundledVersion={latestAgent}
          needsOwnerPin={needsOwnerPin}
          busy={busy != null}
          onConfirm={confirmPreview}
          onClose={() => setPreview(null)}
        />
      )}
      {updateFor && <AgentUpdateDialog pcIds={updateFor} runtimes={runtimes} onClose={() => setUpdateFor(null)} />}
      {queueFor && <QueueDialog pcIds={queueFor} pcs={gamingPcs} settings={settings} onClose={() => setQueueFor(null)} />}
      {steamFor && <SteamLoginDialog pcIds={steamFor} defaultUser={settings.maintenance.update.steamUser} runtimes={runtimes} onClose={() => setSteamFor(null)} />}
      {confirm && (
        <ConfirmDialog
          title={`${actionLabel(confirm.action, tr)}: ${confirm.ids.length === 1 ? t('common.pcNum', { id: confirm.ids[0] }) : t('common.pcsCount', { count: confirm.ids.length })}`}
          text={
            <>
              <p style={{ marginTop: 0 }}>{actionConfirm(confirm.action, tr)}</p>
              {confirm.ids.length > 1 && <p className="dim">{tr('pcui.pcs.confirmPcsList', { list: confirm.ids.join(', ') })}</p>}
              {occupiedAmong(confirm.ids).length > 0 && (
                <p style={{ color: 'var(--occ)', fontWeight: 600 }}>
                  {tr('pcui.pcs.confirmOccupiedList', { list: occupiedAmong(confirm.ids).map((id) => t('common.pcNum', { id })).join(', ') })}
                </p>
              )}
            </>
          }
          confirmLabel={actionLabel(confirm.action, tr)}
          danger={ACTIONS[confirm.action].danger}
          onConfirm={() => runWithOptionalPin(confirm.action, confirm.ids, false)}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
