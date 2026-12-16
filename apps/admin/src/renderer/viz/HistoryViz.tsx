/**
 * History, visual v2: "Night on the map". The last maintenance runs as a strip of cards, the selected run painted
 * on the club's real hall plan (one colour per PC outcome), and a side panel with the picked PC's timeline for that
 * run. Read-only: it never starts maintenance or sends anything to a PC. All rules live in historyPlan.ts.
 */
import { ChevronDown, ChevronRight, Info, ListFilter, Moon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { isDisplayPc, type JobHistoryEntry, type JobMode, type JobState, type PcRecord, type StepId, type StepStatus } from '@vade/protocol';
import type { QueueRunStatus, UiLogLine } from '../../shared/api';
import { api } from '../api';
import { useI18n } from '../i18n';
import { HallLegend, HallMini, type HallPcLook } from './HallMini';
import {
  barShares,
  buildPcTimeline,
  evaluateRun,
  firstProblemPc,
  groupRuns,
  RUN_STRIP_SIZE,
  type MaintenanceRun,
  type NoneReason,
  type PcOutcome,
  type RunCounts,
  type RunScope,
  type TlApp,
  type TlEvent,
} from './historyPlan';
import './history.css';

type Tr = (key: string, params?: Record<string, string | number>) => string;

interface Props {
  entries: JobHistoryEntry[];
  pcs: PcRecord[];
  loading: boolean;
  /** Shows every run of this PC in the history table below */
  onShowPcJobs: (pcId: number) => void;
}

const OPEN_KEY = 'vade.histViz.open';

const MODE_KEYS: Record<JobMode, string> = {
  scheduled: 'hist.modeScheduled',
  manual: 'hist.modeManual',
  test: 'hist.modeTest',
};

const OUTCOME_KEYS: Record<PcOutcome, string> = {
  ok: 'histViz.legendOk',
  warn: 'histViz.legendWarn',
  err: 'histViz.legendErr',
  skip: 'histViz.legendSkip',
  none: 'histViz.legendNone',
};

const STEP_KEYS: Record<StepId, string> = {
  closeSteam: 'histViz.step.closeSteam',
  cleanTemp: 'histViz.step.cleanTemp',
  steamLogins: 'histViz.step.steamLogins',
  steamCache: 'histViz.step.steamCache',
  userdata: 'histViz.step.userdata',
  workshop: 'histViz.step.workshop',
  update: 'histViz.step.update',
  extraUpdaters: 'histViz.step.extraUpdaters',
  after: 'histViz.step.after',
};

const STEP_STATUS_KEYS: Record<StepStatus, string> = {
  ok: 'histViz.stepStatus.ok',
  error: 'histViz.stepStatus.error',
  skipped: 'histViz.stepStatus.skipped',
  pending: 'histViz.stepStatus.pending',
  running: 'histViz.stepStatus.running',
};

const NONE_KEYS: Record<NoneReason, string> = {
  excluded: 'histViz.tl.noneExcluded',
  display: 'histViz.tl.noneDisplay',
  notInRun: 'histViz.tl.noneNotInRun',
  inProgress: 'histViz.tl.noneInProgress',
};

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function hhmm(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fmtDur(sec: number, tr: Tr): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return tr('hist.durSec', { s });
  const m = Math.floor(s / 60);
  return s % 60 ? tr('hist.durMinSec', { m, s: s % 60 }) : tr('hist.durMin', { m });
}

function appName(a: TlApp): string {
  return a.name?.trim() || `AppID ${a.appId}`;
}

function namesList(apps: TlApp[], max = 6): string {
  const names = apps.map(appName);
  return names.length > max ? `${names.slice(0, max).join(', ')} +${names.length - max}` : names.join(', ');
}

function runModeLabel(run: MaintenanceRun, tr: Tr): string {
  return run.modes.length === 1 ? tr(MODE_KEYS[run.modes[0]]) : tr('histViz.modeMixed');
}

function lookFor(outcome: PcOutcome): HallPcLook {
  switch (outcome) {
    case 'ok':
      return { tone: 'ok' };
    case 'warn':
      return { tone: 'warn' };
    case 'err':
      return { tone: 'err', badge: '!', badgeTone: 'err' };
    case 'skip':
      return { tone: 'muted', dashed: true };
    default:
      return { tone: 'muted', dim: true };
  }
}

function RunBar({ counts }: { counts: RunCounts }) {
  const s = barShares(counts);
  return (
    <span className="hviz-bar" aria-hidden="true">
      {s.ok > 0 && <i className="ok" style={{ width: `${s.ok}%` }} />}
      {s.warn > 0 && <i className="warn" style={{ width: `${s.warn}%` }} />}
      {s.err > 0 && <i className="err" style={{ width: `${s.err}%` }} />}
      {s.skip > 0 && <i className="skip" style={{ width: `${s.skip}%` }} />}
    </span>
  );
}

/** Title and the grey line under it for one timeline event. */
function eventText(ev: TlEvent, tr: Tr): { title: string; sub?: ReactNode } {
  const stepName = (id: StepId | undefined) => (id ? tr(STEP_KEYS[id]) : '');
  switch (ev.kind) {
    case 'wake':
      return { title: tr('histViz.tl.wake') };
    case 'wakeFailed':
      return { title: tr('histViz.tl.wakeFailed') };
    case 'start': {
      const mode = ev.mode ? tr(MODE_KEYS[ev.mode]) : '';
      return {
        title: (ev.jobCount ?? 1) > 1 ? tr('histViz.tl.startOf', { n: ev.jobIndex ?? 1, total: ev.jobCount ?? 1, mode }) : tr('histViz.tl.start', { mode }),
      };
    }
    case 'cleaning':
      return {
        title: tr('histViz.tl.cleaning'),
        sub: (
          <span className="hviz-steps">
            {(ev.steps ?? []).map((s) => (
              <span key={s.id} className={`hviz-step ${s.status}`} title={tr(STEP_STATUS_KEYS[s.status])}>
                {tr(STEP_KEYS[s.id])}
              </span>
            ))}
          </span>
        ),
      };
    case 'stepError':
      return { title: tr('histViz.tl.stepError', { step: stepName(ev.step) }), sub: ev.note };
    case 'stepSkipped':
      return { title: tr('histViz.tl.stepSkipped', { step: stepName(ev.step) }), sub: ev.note };
    case 'update': {
      const c = ev.appCounts;
      const parts: string[] = [];
      if (c) {
        parts.push(tr('histViz.apps.ok', { count: c.ok }));
        if (c.error > 0) parts.push(tr('histViz.apps.err', { count: c.error }));
        if (c.noSub > 0) parts.push(tr('histViz.apps.noSub', { count: c.noSub }));
        if (c.ignored > 0) parts.push(tr('histViz.apps.ignored', { count: c.ignored }));
      }
      const okNames = ev.apps && ev.apps.length > 0 ? namesList(ev.apps) : '';
      return {
        title: tr('histViz.tl.update'),
        sub: (
          <>
            {parts.join(' · ')}
            {ev.note ? ` · ${ev.note}` : ''}
            {okNames && <span className="hviz-names">{okNames}</span>}
          </>
        ),
      };
    }
    case 'appError':
      return {
        title: ev.app?.status === 'login_error' ? tr('histViz.tl.appLoginError', { name: ev.app ? appName(ev.app) : '' }) : tr('histViz.tl.appError', { name: ev.app ? appName(ev.app) : '' }),
        sub: ev.app?.message,
      };
    case 'appNoSub':
      return { title: tr('histViz.tl.appNoSub'), sub: namesList(ev.apps ?? [], 8) };
    case 'extra':
      return { title: stepName('extraUpdaters'), sub: ev.note ?? (ev.status ? tr(STEP_STATUS_KEYS[ev.status]) : undefined) };
    case 'finish': {
      const title =
        ev.result === 'errors'
          ? tr('histViz.tl.finishErrors', { count: ev.errors ?? 0 })
          : ev.result === 'cancelled'
            ? tr('histViz.tl.finishCancelled')
            : tr('histViz.tl.finishOk');
      return { title, sub: ev.durationSec != null ? tr('histViz.tl.duration', { dur: fmtDur(ev.durationSec, tr) }) : undefined };
    }
    case 'after':
      return { title: tr('histViz.tl.after'), sub: ev.note };
    case 'afterSkipped':
      return { title: tr('histViz.tl.afterSkipped'), sub: ev.note };
    case 'testNoAfter':
      return { title: tr('histViz.tl.testNoAfter') };
    case 'skipOccupied':
      return { title: tr('histViz.tl.skipOccupied'), sub: ev.note };
    case 'skipQueue':
      return { title: tr('histViz.tl.skipQueue'), sub: ev.note };
    case 'skipWol':
      return { title: tr('histViz.tl.skipWol'), sub: tr('histViz.tl.skipWolSub') };
    case 'skipWolFailed':
      return { title: tr('histViz.tl.skipWolFailed') };
    case 'skipUnknown':
      return { title: tr('histViz.tl.skipUnknown'), sub: tr('histViz.tl.skipUnknownSub') };
    case 'none':
      return { title: tr(NONE_KEYS[ev.noneReason ?? 'notInRun']) };
    default:
      return { title: '' };
  }
}

function Timeline({ events, tr }: { events: TlEvent[]; tr: Tr }) {
  return (
    <ol className="hviz-tl">
      {events.map((ev, i) => {
        const { title, sub } = eventText(ev, tr);
        return (
          <li key={`${ev.kind}:${i}`} className={`hviz-tl-row ${ev.tone}`}>
            <span className="hviz-tl-time mono">{hhmm(ev.at)}</span>
            <span className="hviz-tl-rail" aria-hidden="true">
              <span className="hviz-tl-dot" />
              {i < events.length - 1 && <span className="hviz-tl-line" />}
            </span>
            <span className="hviz-tl-body">
              <span className="hviz-tl-title">{title}</span>
              {sub != null && sub !== '' && <span className="hviz-tl-sub">{sub}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function HistoryViz({ entries, pcs, loading, onShowPcJobs }: Props) {
  const { t, locale } = useI18n();
  const tr: Tr = (key, params) => t(key as never, params);

  const [open, setOpen] = useState(readOpen);
  const [scopePref, setScopePref] = useState<RunScope | null>(null);
  const [runKey, setRunKey] = useState<string | null>(null);
  const [pickedPc, setPickedPc] = useState<number | null>(null);
  const [lastJobs, setLastJobs] = useState<Record<number, JobState | null>>({});
  const [displayIds, setDisplayIds] = useState<number[]>([]);
  const [queue, setQueue] = useState<QueueRunStatus | null>(null);
  const [logs, setLogs] = useState<Record<number, UiLogLine[]>>({});

  const toggleOpen = () => {
    setOpen((v) => {
      try {
        localStorage.setItem(OPEN_KEY, v ? '0' : '1');
      } catch {
        // remembering the choice is optional
      }
      return !v;
    });
  };

  const hasNights = useMemo(() => entries.some((e) => e.mode === 'scheduled'), [entries]);
  const hasOther = useMemo(() => entries.some((e) => e.mode !== 'scheduled'), [entries]);
  const scope: RunScope = scopePref ?? (hasNights ? 'scheduled' : 'all');
  const runs = useMemo(() => groupRuns(entries, scope).slice(0, RUN_STRIP_SIZE), [entries, scope]);
  const run = runs.find((r) => r.key === runKey) ?? runs[0] ?? null;
  const pcById = useMemo(() => new Map(pcs.map((p) => [p.id, p])), [pcs]);

  // Read-only snapshots the admin app already keeps: each PC's last full job, TV boxes, the last queue run.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .getRuntimes()
      .then((list) => {
        if (!alive) return;
        const jobs: Record<number, JobState | null> = {};
        const disp: number[] = [];
        for (const rt of list) {
          jobs[rt.pcId] = rt.status?.lastJob ?? null;
          if (isDisplayPc(null, rt)) disp.push(rt.pcId);
        }
        setLastJobs(jobs);
        setDisplayIds(disp);
      })
      .catch(() => undefined);
    api
      .getQueueStatus()
      .then((q) => {
        if (alive) setQueue(q);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, entries]);

  const baseExtras = useMemo(() => ({ lastJobs, queue, displayIds }), [lastJobs, queue, displayIds]);
  const stripCounts = useMemo(() => new Map(runs.map((r) => [r.key, evaluateRun(r, pcs, baseExtras).counts])), [runs, pcs, baseExtras]);
  const baseEval = useMemo(() => (run ? evaluateRun(run, pcs, baseExtras) : null), [run, pcs, baseExtras]);
  const evaluation = useMemo(() => (run ? evaluateRun(run, pcs, { ...baseExtras, logs }) : null), [run, pcs, baseExtras, logs]);

  const states = evaluation?.states ?? {};
  const selectedPc = pickedPc != null && states[pickedPc] ? pickedPc : firstProblemPc(states);
  const selectedState = selectedPc != null ? states[selectedPc] ?? null : null;

  // Log lines of the skipped PCs (why they were skipped) and of the picked PC (step times), from the admin's memory.
  const logIds = useMemo(() => {
    const ids = new Set<number>();
    for (const s of Object.values(baseEval?.states ?? {})) if (s.outcome === 'skip') ids.add(s.pcId);
    if (selectedPc != null) ids.add(selectedPc);
    return [...ids].sort((a, b) => a - b);
  }, [baseEval, selectedPc]);
  const logIdsKey = logIds.join(',');
  useEffect(() => {
    if (!open || logIds.length === 0) return;
    let alive = true;
    void Promise.all(
      logIds.map((id) =>
        api
          .getLogs(id)
          .then((lines) => [id, lines] as const)
          .catch(() => [id, [] as UiLogLine[]] as const),
      ),
    ).then((pairs) => {
      if (!alive) return;
      setLogs((prev) => {
        const next = { ...prev };
        for (const [id, lines] of pairs) next[id] = lines;
        return next;
      });
    });
    return () => {
      alive = false;
    };
    // logIdsKey stands for logIds; entries: refresh after a new job lands in the history.
  }, [open, logIdsKey, entries]); // eslint-disable-line react-hooks/exhaustive-deps

  const timeline = useMemo(
    () => (selectedState ? buildPcTimeline(selectedState, { lastJob: lastJobs[selectedState.pcId], logs: logs[selectedState.pcId] }) : null),
    [selectedState, lastJobs, logs],
  );

  const looks = useMemo(() => {
    const out: Record<number, HallPcLook> = {};
    for (const s of Object.values(states)) {
      out[s.pcId] = { ...lookFor(s.outcome), title: tr('histViz.pcTooltip', { id: s.pcId, status: tr(OUTCOME_KEYS[s.outcome]) }) };
    }
    return out;
    // tr changes with the language only (through t)
  }, [states, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const dayOf = (ms: number) => new Date(ms).toLocaleDateString(locale, { weekday: 'short' });
  const dateOf = (ms: number) => new Date(ms).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });

  const counts = evaluation?.counts ?? null;
  const summary = counts
    ? [
        tr('histViz.sumOk', { count: counts.ok }),
        tr('histViz.sumWarn', { count: counts.warn }),
        tr('histViz.sumErr', { count: counts.err }),
        counts.occupied > 0
          ? `${tr('histViz.sumSkip', { count: counts.skip })} (${tr('histViz.sumOccupied', { count: counts.occupied })})`
          : tr('histViz.sumSkip', { count: counts.skip }),
        tr('histViz.sumUpdated', { count: counts.updatedApps }),
      ].join(' · ')
    : '';

  const selectedRec = selectedPc != null ? pcById.get(selectedPc) : undefined;
  const chronological = [...runs].reverse();

  return (
    <section className="hviz viz-card" aria-label={tr('histViz.title')}>
      <div className="hviz-head">
        <button type="button" className="hviz-toggle" onClick={toggleOpen} aria-expanded={open} title={tr(open ? 'histViz.hide' : 'histViz.show')}>
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          <Moon size={16} className="hviz-moon" />
          <span className="hviz-title">{tr('histViz.title')}</span>
        </button>
        <span className="hviz-subtitle">{tr('histViz.subtitle')}</span>
        <span className="spacer" />
        {open && ((hasNights && hasOther) || scopePref !== null) && (
          <span className="hviz-scope">
            <button type="button" className={`viz-chip ${scope === 'scheduled' ? 'active' : ''}`} onClick={() => setScopePref('scheduled')}>
              {tr('histViz.scopeNights')}
            </button>
            <button type="button" className={`viz-chip ${scope === 'all' ? 'active' : ''}`} onClick={() => setScopePref('all')}>
              {tr('histViz.scopeAll')}
            </button>
          </span>
        )}
      </div>

      {open &&
        (loading ? (
          <div className="hviz-empty">{t('app.loading')}</div>
        ) : !run ? (
          <div className="hviz-empty">{tr(hasOther && scope === 'scheduled' ? 'histViz.emptyNights' : 'histViz.empty')}</div>
        ) : (
          <>
            <div className="hviz-strip">
              {chronological.map((r) => {
                const c = stripCounts.get(r.key);
                const active = r.key === run.key;
                return (
                  <button
                    key={r.key}
                    type="button"
                    className={`viz-option hviz-run ${active ? 'active' : ''}`}
                    aria-pressed={active}
                    onClick={() => {
                      setRunKey(r.key);
                      setPickedPc(null);
                    }}
                  >
                    <span className="hviz-run-head">
                      <strong>{dayOf(r.startMs)}</strong>
                      <span className="hviz-run-date">{dateOf(r.startMs)}</span>
                    </span>
                    {c && <RunBar counts={c} />}
                    {c && <span className="hviz-run-counts">{tr('histViz.cardCounts', { ok: c.ok, warn: c.warn, err: c.err, skip: c.skip })}</span>}
                    <span className="hviz-run-meta">
                      <span className="mono">{`${hhmm(r.startedAt)}–${hhmm(r.finishedAt)}`}</span>
                      {!(r.modes.length === 1 && r.modes[0] === 'scheduled') && <span className="viz-tag">{runModeLabel(r, tr)}</span>}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="hviz-stage">
              <div className="viz-card hviz-map">
                <div className="hviz-map-head">
                  <span className="hviz-map-title">{`${dayOf(run.startMs)} ${dateOf(run.startMs)}`}</span>
                  <span className="hviz-map-sub">{tr('histViz.runWindow', { from: hhmm(run.startedAt), to: hhmm(run.finishedAt) })}</span>
                  <span className="viz-tag">{runModeLabel(run, tr)}</span>
                </div>
                <HallMini
                  looks={looks}
                  selected={selectedPc != null ? [selectedPc] : []}
                  onPick={(id) => setPickedPc(id)}
                  maxHeight={440}
                  ariaLabel={tr('histViz.ariaMap')}
                />
                <HallLegend
                  items={[
                    { tone: 'ok', label: tr('histViz.legendOk') },
                    { tone: 'warn', label: tr('histViz.legendWarn') },
                    { tone: 'err', label: tr('histViz.legendErr') },
                    { tone: 'muted', label: tr('histViz.legendSkip'), dashed: true },
                    { tone: 'off', label: tr('histViz.legendNone') },
                  ]}
                />
                <div className="hviz-hint">{tr('histViz.pickHint')}</div>
              </div>

              <aside className="viz-card hviz-side">
                {selectedState && timeline ? (
                  <>
                    <div className="hviz-side-head">
                      <span className="hviz-side-title">{t('common.pcNum', { id: selectedState.pcId })}</span>
                      {selectedRec && <span className={`tag zone-${selectedRec.zone}`}>{selectedRec.zone}</span>}
                      <span className="spacer" />
                      <span className={`viz-tag ${selectedState.outcome === 'skip' || selectedState.outcome === 'none' ? '' : selectedState.outcome}`}>
                        {tr(OUTCOME_KEYS[selectedState.outcome])}
                      </span>
                    </div>
                    <div className="viz-card-cap">{tr('histViz.timeline')}</div>
                    <Timeline events={timeline.events} tr={tr} />
                    {!timeline.detailed && (
                      <div className="hviz-note">
                        <Info size={13} /> {tr('histViz.partial')}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="hviz-side-empty">{tr('histViz.pickHint')}</div>
                )}
                <span className="hviz-grow" />
                <div className="hviz-summary">
                  <b>{tr('histViz.summaryLabel')}</b> {summary}
                </div>
                {selectedState && selectedState.entries.length > 0 && (
                  <div className="viz-actions">
                    <button type="button" className="btn" onClick={() => onShowPcJobs(selectedState.pcId)}>
                      <ListFilter size={14} /> {tr('history.detailShowAllPc', { pcId: selectedState.pcId })}
                    </button>
                  </div>
                )}
              </aside>
            </div>
          </>
        ))}
    </section>
  );
}
