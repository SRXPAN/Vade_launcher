import { CircleCheck, LayoutGrid, Map as MapIcon, Megaphone, Monitor, Power, PowerOff, RotateCcw, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { resolveHealthThresholds, type PcRecord, type Tournament } from '@vade/protocol';
import { requiresOwnerForAction } from '../../shared/access';
import type { PcAction } from '../../shared/api';
import { api, errorText } from '../api';
import { actionLabel, nextFreeId, occupancyOf, zonesOf } from '../format';
import { useI18n } from '../i18n';
import { NetworkBanner } from '../NetworkBanner';
import { PcEditor } from '../PcEditor';
import type { PcsView } from '../PcsView';
import { RelayStrangers } from '../RelayStrangers';
import { ReservationModal } from '../ReservationModal';
import { useRole } from '../role';
import { ServiceNoteModal } from '../ServiceNoteModal';
import { EmptyState, useNow, useToast } from '../ui';
import { startTrackedRun, withResults, type TrackedRun } from '../viz/pcsPlan';
import { EasyCard } from './kit';
import { bulkPlan, summarizeHall, type BulkAction, type HallData } from './pcsModel';
import { BulkDialog, HallPlan, ISSUE_TEXT, MessageDialog, PcPanel, PcTile, RunResult, STATE_LOOK } from './pcsParts';
import './pcs.css';

/** Commands followed on the screen at once; older ones make room. */
const MAX_RUNS = 3;
/** Which picture of the hall staff chose last: tiles or the floor plan. */
const HALL_VIEW_KEY = 'vade.simple.hall';

/** The hall at a glance: big PCs that open a window with a few buttons, and the opening / closing of the day above them. */
export function PcsSimple({ pcs, setPcs, runtimes, settings, onSettingsSaved, hasActiveAnnouncement, onOpenAnnounce }: ComponentProps<typeof PcsView>) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const { state: roleState, requireOwner } = useRole();
  const nowMs = useNow(2000).getTime();
  /** null until loaded: a tournament books PCs, so nothing may be turned off in bulk before that is known */
  const [tournaments, setTournaments] = useState<Tournament[] | null>(null);
  const [bulk, setBulk] = useState<{ action: BulkAction; preselect?: number[] } | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [messageId, setMessageId] = useState<number | null>(null);
  const [noteId, setNoteId] = useState<number | null>(null);
  const [reserveId, setReserveId] = useState<number | null>(null);
  const [adding, setAdding] = useState<PcRecord | null>(null);
  const [plan, setPlan] = useState(() => {
    try {
      return localStorage.getItem(HALL_VIEW_KEY) === 'plan';
    } catch {
      return false;
    }
  });
  const showPlan = (on: boolean) => {
    setPlan(on);
    try {
      localStorage.setItem(HALL_VIEW_KEY, on ? 'plan' : 'tiles');
    } catch {
      // the choice is only a convenience
    }
  };
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState<TrackedRun[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .listTournaments()
      .then((list) => alive && setTournaments(list))
      .catch((e) => {
        if (!alive) return;
        setTournaments([]);
        toast('error', errorText(e));
      });
    const off = api.onTournamentsChanged(setTournaments);
    return () => {
      alive = false;
      off();
    };
  }, [toast]);

  const hall: HallData = { pcs, runtimes, tournaments: tournaments ?? [], nowMs };
  // The owner's PIN may be typed minutes after the click: commands read the hall as it is when they start.
  const hallRef = useRef(hall);
  hallRef.current = hall;
  const { list, counts, attention, problems } = summarizeHall(hall, settings.alerts);
  const zones = useMemo(() => zonesOf(pcs), [pcs]);
  const shownZones = zones.map((zone) => ({ zone, items: list.filter((x) => x.pc.zone === zone) })).filter((z) => z.items.length > 0);
  const byId = (id: number | null) => (id === null ? undefined : list.find((x) => x.pc.id === id));
  const opened = byId(openId);
  const messagePc = byId(messageId)?.pc;
  const notePc = byId(noteId)?.pc;
  const reservePc = byId(reserveId)?.pc;

  const execute = async (action: PcAction, ids: number[]) => {
    // Only these are followed PC by PC; the others answer at once.
    const follow = action === 'wake' || action === 'shutdown' || action === 'restart';
    const run = startTrackedRun(action, ids, hallRef.current.runtimes, Date.now());
    const finish = (res: Parameters<typeof withResults>[1]) => setRuns((all) => all.map((r) => (r.id === run.id ? withResults(r, res) : r)));
    if (follow) setRuns((all) => [run, ...all].slice(0, MAX_RUNS));
    setBusy(true);
    try {
      const res = await api.runAction(action, ids, { force: false });
      if (follow) finish(res);
      else for (const r of res) toast(r.ok ? 'ok' : 'error', `${t('common.pcNum', { id: r.pcId })}: ${r.message}`);
    } catch (e) {
      if (follow) finish(null);
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  /** The check of the detailed view: with a PIN set, only the owner may turn off a PC with a guest. */
  const withRole = (action: PcAction, ids: number[], go: () => void) => {
    const occupiedCount = ids.filter((id) => occupancyOf(hallRef.current.runtimes[id]) === 'occupied').length;
    if (requiresOwnerForAction({ pinEnabled: roleState.pinEnabled, role: roleState.role, action, occupiedCount, force: false })) requireOwner(actionLabel(action, tr), go);
    else go();
  };

  const runOne = (action: PcAction, id: number) => {
    if (busy) return;
    withRole(action, [id], () => void execute(action, [id]));
  };

  const runBulk = (action: BulkAction, chosen: number[]) => {
    if (busy) return;
    const { ready } = bulkPlan(action, hallRef.current);
    const ids = chosen.filter((id) => ready.includes(id));
    if (ids.length > 0) withRole(action, ids, () => void execute(action, ids));
  };

  const fixHz = async (pc: PcRecord) => {
    if (occupancyOf(hallRef.current.runtimes[pc.id]) !== 'free') return;
    setBusy(true);
    try {
      const res = await api.diagRestoreRefreshRate(pc.id, resolveHealthThresholds(settings.alerts, pc.zone).minRefreshRateHz || 240);
      toast(res.ok ? 'ok' : 'error', res.message);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const addFound = (ip: string, mac: string) => requireOwner(t('pcs.addPc'), () => setAdding({ id: nextFreeId(pcs), ip, mac, zone: 'Regular' }));
  const closePanel = useCallback(() => setOpenId(null), []);
  const closeBulk = useCallback(() => setBulk(null), []);

  const quick = (Icon: LucideIcon, title: string, help: string, onClick: () => void, cls = '', disabled = false) => (
    <button type="button" className={`ez-pcs-quick ${cls}`} disabled={disabled} onClick={onClick}>
      <Icon size={28} aria-hidden="true" />
      <span>
        <strong>{title}</strong>
        <span>{help}</span>
      </span>
    </button>
  );

  return (
    <div className="page ez-stack ez-pcs">
      <NetworkBanner pcs={pcs} runtimes={runtimes} relayOn={settings.relay.enabled && !!settings.relay.url} onPcsChanged={setPcs} onSettingsSaved={onSettingsSaved} />
      <RelayStrangers pcs={pcs} runtimes={runtimes} onPcsChanged={setPcs} onAdd={addFound} />

      {list.length === 0 ? (
        <EmptyState icon={<Monitor size={40} />} title={t('ez.pcs.empty')}>
          <p>{t('ez.pcs.emptyHelp', { full: t('ez.modeFull'), add: t('pcs.addPc') })}</p>
        </EmptyState>
      ) : (
        <>
          <div className="ez-pcs-sum">
            {counts.map(({ state, n }) => {
              const { icon: Icon, word } = STATE_LOOK[state];
              return (
                <span key={state} className={`is-${state}`}>
                  <Icon size={20} aria-hidden="true" /> {t(word)}: <strong>{n}</strong>
                </span>
              );
            })}
            {attention > 0 ? (
              <span className="is-alert">
                <TriangleAlert size={20} aria-hidden="true" /> {t('ez.pcs.attention')}: <strong>{attention}</strong>
              </span>
            ) : (
              <span className="is-fine">
                <CircleCheck size={20} aria-hidden="true" /> {t('ez.pcs.allFine')}
              </span>
            )}
          </div>

          {runs.map((run) => (
            <RunResult key={run.id} run={run} runtimes={runtimes} nowMs={nowMs} onRetry={(preselect) => setBulk({ action: run.action as BulkAction, preselect })} onClose={() => setRuns((all) => all.filter((r) => r.id !== run.id))} />
          ))}

          <div className="ez-pcs-bar" aria-hidden="true">
            {counts.map(({ state, n }) => (
              <i key={state} className={`is-${state}`} style={{ flexGrow: n }} />
            ))}
          </div>

          <div className="ez-pcs-quicks">
            {quick(Power, t('ez.pcs.wakeAll'), t('ez.pcs.wakeAllHelp'), () => setBulk({ action: 'wake' }), 'is-on', busy)}
            {quick(PowerOff, t('ez.pcs.offAll'), t('ez.pcs.offAllHelp'), () => setBulk({ action: 'shutdown' }), 'is-danger', busy || !tournaments)}
            {quick(RotateCcw, t('ez.pcs.restartAll'), t('ez.pcs.restartAllHelp'), () => setBulk({ action: 'restart', preselect: [] }), '', busy || !tournaments)}
            {quick(Megaphone, t('ez.pcs.announce'), t(hasActiveAnnouncement ? 'ez.pcs.announceLive' : 'ez.pcs.announceHelp'), onOpenAnnounce, hasActiveAnnouncement ? 'is-live' : '')}
          </div>

          {problems.length > 0 && (
            <EasyCard icon={TriangleAlert} title={t('ez.pcs.attentionTitle')}>
              <ul className="ez-pcs-problems">
                {problems.map(({ kind, ids, detail }) => (
                  <li key={kind}>
                    <div className="ez-pcs-ids">
                      {ids.map((id) => (
                        <button key={id} type="button" className="btn" aria-label={t('common.pcNum', { id })} onClick={() => setOpenId(id)}>
                          {t('ez.pcs.num', { id })}
                        </button>
                      ))}
                    </div>
                    <div>
                      <strong>
                        {t(ISSUE_TEXT[kind].what)}
                        {detail && ` (${detail})`}
                      </strong>
                      <p>{t(ISSUE_TEXT[kind].todo)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </EasyCard>
          )}

          <EasyCard
            icon={Monitor}
            title={t('ez.pcs.hall')}
            help={t('ez.pcs.hallHelp')}
            action={
              <div className="ez-pcs-views" role="group" aria-label={t('ez.pcs.view')}>
                <button type="button" className={plan ? '' : 'is-on'} aria-pressed={!plan} onClick={() => showPlan(false)}>
                  <LayoutGrid size={18} aria-hidden="true" /> {t('ez.pcs.viewTiles')}
                </button>
                <button type="button" className={plan ? 'is-on' : ''} aria-pressed={plan} onClick={() => showPlan(true)}>
                  <MapIcon size={18} aria-hidden="true" /> {t('ez.pcs.viewPlan')}
                </button>
              </div>
            }
          >
            {plan ? (
              <HallPlan list={list} onOpen={setOpenId} />
            ) : shownZones.map(({ zone, items }) => (
              <div key={zone} className="ez-pcs-zone">
                {shownZones.length > 1 && <h4>{zone}</h4>}
                <div className="ez-pcs-grid">
                  {items.map((item) => (
                    <PcTile key={item.pc.id} item={item} onOpen={() => setOpenId(item.pc.id)} />
                  ))}
                </div>
              </div>
            ))}
          </EasyCard>
          <p className="ez-small">{t('ez.pcs.more', { full: t('ez.modeFull') })}</p>
        </>
      )}

      {bulk && <BulkDialog action={bulk.action} preselect={bulk.preselect} hall={hall} onRun={runBulk} onClose={closeBulk} />}
      {opened && (
        <PcPanel
          key={opened.pc.id}
          item={opened}
          rt={runtimes[opened.pc.id]}
          hall={hall}
          busy={busy}
          onRun={(action, id) => {
            setOpenId(null);
            runOne(action, id);
          }}
          onMessage={() => {
            setOpenId(null);
            setMessageId(opened.pc.id);
          }}
          onNote={() => {
            setOpenId(null);
            setNoteId(opened.pc.id);
          }}
          onReserve={() => {
            setOpenId(null);
            setReserveId(opened.pc.id);
          }}
          onFixHz={() => void fixHz(opened.pc)}
          onClose={closePanel}
        />
      )}
      {messagePc && <MessageDialog pc={messagePc} online={runtimes[messagePc.id]?.link === 'online'} onClose={() => setMessageId(null)} />}
      {notePc && <ServiceNoteModal pc={notePc} operatorName={roleState.operatorName || undefined} onClose={() => setNoteId(null)} onSaved={setPcs} />}
      {reservePc && <ReservationModal pc={reservePc} onClose={() => setReserveId(null)} onSaved={setPcs} />}
      {adding && (
        <PcEditor
          initial={adding}
          originalId={null}
          pcs={pcs}
          zones={zones}
          onClose={() => setAdding(null)}
          onSaved={(next) => {
            setPcs(next);
            setAdding(null);
          }}
        />
      )}
    </div>
  );
}
