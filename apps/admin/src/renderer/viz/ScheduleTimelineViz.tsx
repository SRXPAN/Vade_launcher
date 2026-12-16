import { ArrowRight, ChartGantt, CircleCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatHHMM, type AfterAction, type AppSettings, type JobHistoryEntry, type PcRecord, type PcRuntime } from '@vade/protocol';
import { api } from '../api';
import { useI18n } from '../i18n';
import { HallLegend, HallMini, type HallPcLook } from './HallMini';
import {
  alignPlan,
  buildSchedulePlan,
  comparePlans,
  DEFAULT_CLEAN_MIN,
  DEFAULT_UPDATE_MIN,
  estimateDurations,
  timelineRange,
  timeTicks,
  type DurationSource,
  type PlanSeg,
  type RowPlan,
  type SegKind,
  type SkipReason,
} from './schedPlan';
import { VizPanel } from './VizPanel';
import './sched.css';

/**
 * Visual v2 — schedule, variant C: the next maintenance run as a timeline, one row per PC.
 * Dashed outline = how the saved schedule runs, colour bars = how the edited (unsaved) one will run, plus a
 * before → after summary (end time, longest queue wait, parallel downloads, skipped PCs, warnings) and the hall.
 * Durations come from the job history and are always presented as estimates.
 */

interface Props {
  /** Saved settings (how it works now) */
  saved: AppSettings;
  /** Unsaved draft (how it will work) */
  draft: AppSettings;
  /** Gaming PCs */
  pcs: PcRecord[];
  dirty: boolean;
}

type Tr = (k: string, p?: Record<string, string | number>) => string;

const SEG_KEYS: Record<Exclude<SegKind, 'after'>, string> = {
  wake: 'schedViz.seg.wake',
  queue: 'schedViz.seg.queue',
  clean: 'schedViz.seg.clean',
  update: 'schedViz.seg.update',
};

const AFTER_KEYS: Record<AfterAction, string> = {
  none: 'afterAction.none',
  sleep: 'afterAction.sleep',
  hibernate: 'afterAction.hibernate',
  shutdown: 'afterAction.shutdown',
};

const SKIP_ROW_KEYS: Record<SkipReason, string> = {
  occupied: 'schedViz.rowSkipOccupied',
  reserved: 'schedViz.rowSkipReserved',
};

const SOURCE_KEYS: Record<DurationSource, string> = {
  pc: 'schedViz.src.pc',
  club: 'schedViz.src.club',
  default: 'schedViz.src.default',
};

interface DrawRow {
  pcId: number;
  now?: RowPlan;
  was?: RowPlan;
  skip?: SkipReason;
  removed?: boolean;
}

const hhmm = (m: number | null | undefined) => (m == null ? '—' : formatHHMM(m));
const ids = (list: number[]) => list.join(', ');
const roundMin = (m: number) => Math.max(0, Math.round(m));

function segLabel(g: PlanSeg, action: AfterAction, tr: Tr): string {
  return g.kind === 'after' ? tr(AFTER_KEYS[action]) : tr(SEG_KEYS[g.kind]);
}

function sameSpan(a?: RowPlan, b?: RowPlan): boolean {
  return !!a && !!b && Math.round(a.from) === Math.round(b.from) && Math.round(a.to) === Math.round(b.to);
}

/** "a → b" when the value changed, otherwise just the value. */
function BeforeAfter({ before, after, show }: { before: string; after: string; show: boolean }) {
  if (!show || before === after) return <>{after}</>;
  return (
    <>
      <span className="sch-was">{before}</span>
      <span className="sch-arrow">→</span>
      {after}
    </>
  );
}

/** The next night on a timeline; closed until the admin wants to look at it. */
export function ScheduleTimelineViz(props: Props) {
  const { t } = useI18n();
  return (
    <VizPanel id="schedule" icon={<ChartGantt size={17} />} title={t('schedViz.title')} hint={t(props.dirty ? 'schedViz.hintDirty' : 'schedViz.hintClean')}>
      {() => <ScheduleTimeline {...props} />}
    </VizPanel>
  );
}

function ScheduleTimeline({ saved, draft, pcs, dirty }: Props) {
  const { t } = useI18n();
  const tr: Tr = (k, p) => t(k as never, p);
  const [runtimes, setRuntimes] = useState<Record<number, PcRuntime>>({});
  const [rtKnown, setRtKnown] = useState(false);
  const [history, setHistory] = useState<JobHistoryEntry[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [sel, setSel] = useState<number | null>(null);
  const ganttRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const toMap = (list: PcRuntime[]) => Object.fromEntries(list.map((r) => [r.pcId, r])) as Record<number, PcRuntime>;
    const onRt = (list: PcRuntime[]) => {
      if (!alive) return;
      setRuntimes(toMap(list));
      setRtKnown(true);
    };
    void api.getRuntimes().then(onRt).catch(() => undefined);
    void api
      .listHistory()
      .then((list) => alive && setHistory(list))
      .catch(() => undefined);
    const offRt = api.onRuntimes(onRt);
    const offHist = api.onHistoryChanged((list) => alive && setHistory(list));
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      alive = false;
      offRt();
      offHist();
      clearInterval(timer);
    };
  }, []);

  const durations = useMemo(() => estimateDurations(pcs.map((p) => p.id), history, runtimes), [pcs, history, runtimes]);
  const before = useMemo(
    () => buildSchedulePlan({ settings: saved, pcs, runtimes, runtimesKnown: rtKnown, durations, now }),
    [saved, pcs, runtimes, rtKnown, durations, now],
  );
  const after = useMemo(() => {
    const raw = buildSchedulePlan({ settings: draft, pcs, runtimes, runtimesKnown: rtKnown, durations, now });
    return alignPlan(raw, before);
  }, [draft, pcs, runtimes, rtKnown, durations, now, before]);
  const diff = useMemo(() => comparePlans(before, after), [before, after]);
  const showBefore = dirty && diff.changed;

  // Rows: the new plan in run order, then PCs it skips, then PCs that drop out compared with the saved plan.
  const drawRows = useMemo(() => {
    const was = new Map(before.rows.map((r) => [r.pcId, r]));
    const out: DrawRow[] = after.rows.map((r) => ({ pcId: r.pcId, now: r, was: was.get(r.pcId) }));
    for (const s of after.skipped) out.push({ pcId: s.pcId, skip: s.reason, was: was.get(s.pcId) });
    if (showBefore) {
      const seen = new Set(out.map((r) => r.pcId));
      for (const r of before.rows) if (!seen.has(r.pcId)) out.push({ pcId: r.pcId, was: r, removed: true });
    }
    return out;
  }, [before, after, showBefore]);

  const range = timelineRange(showBefore ? [before, after] : [after]);
  const ticks = range ? timeTicks(range.lo, range.hi) : [];
  const pct = (m: number) => (range ? ((m - range.lo) / (range.hi - range.lo)) * 100 : 0);
  const drawn = new Set(drawRows.map((r) => r.pcId));
  const offIds = pcs.map((p) => p.id).filter((id) => !drawn.has(id));
  const zoneOf = new Map(pcs.map((p) => [p.id, p.zone]));

  // Legend: only what the drawing uses.
  const usedKinds = new Set<SegKind>();
  const usedAfter = new Set<AfterAction>();
  for (const r of drawRows) {
    for (const g of r.now?.segs ?? []) usedKinds.add(g.kind);
    if (r.now && r.now.afterAction !== 'none') usedAfter.add(r.now.afterAction);
  }

  // Before → after summary and what to watch out for.
  const delta = diff.deltaMin;
  const deltaNode =
    showBefore && delta != null ? (
      <span className={`viz-delta sch-delta-inline ${delta < 0 ? 'good' : delta > 0 ? 'bad' : ''}`}>
        {delta < 0 ? tr('schedViz.deltaEarlier', { min: -delta }) : delta > 0 ? tr('schedViz.deltaLater', { min: delta }) : tr('schedViz.deltaSame')}
      </span>
    ) : null;
  const waitText = (p: typeof after) => (p.mode === 'queue' ? tr('schedViz.minutes', { min: roundMin(p.maxWait) }) : tr('schedViz.noQueue'));
  const peakText = (n: number) => (n > 0 ? tr('schedViz.peakVal', { n }) : tr('schedViz.peakNone'));
  const countText = (p: typeof after) => tr('schedViz.countVal', { n: p.rows.length, total: pcs.length });

  const skippedBy = (reason: SkipReason) => after.skipped.filter((s) => s.reason === reason).map((s) => s.pcId);
  const riskIds = (flag: RowPlan['risks'][number]) => after.rows.filter((r) => r.risks.includes(flag)).map((r) => r.pcId);
  const notes: ReactNode[] = [];
  const occ = skippedBy('occupied');
  if (occ.length)
    notes.push(
      after.mode === 'queue'
        ? tr('schedViz.skipOccupiedQueue', { list: ids(occ) })
        : tr('schedViz.skipOccupiedStaggered', { list: ids(occ), min: draft.schedule.catchUpMin }),
    );
  const res = skippedBy('reserved');
  if (res.length) notes.push(tr('schedViz.skipReserved', { list: ids(res) }));
  const occRuns = riskIds('occupiedRuns');
  if (occRuns.length) notes.push(tr('schedViz.riskOccupiedRuns', { list: ids(occRuns) }));
  const offline = riskIds('offline');
  if (offline.length) notes.push(tr('schedViz.riskOffline', { list: ids(offline) }));
  const repair = riskIds('repair');
  if (repair.length) notes.push(tr('schedViz.riskRepair', { list: ids(repair) }));
  if (diff.warnings.includes('parallel'))
    notes.push(
      `${tr('schedViz.warnParallel', { n: after.peakUpdates })} ${after.mode === 'queue' ? tr('schedViz.tipQueue') : tr('schedViz.tipStaggered')}`,
    );
  if (diff.warnings.includes('shutdown') && after.rows.length) {
    const first = Math.min(...after.rows.map((r) => r.from));
    const last = Math.max(...after.rows.map((r) => r.slot));
    notes.push(tr('schedViz.warnShutdown', { from: hhmm(first), to: hhmm(last) }));
  }

  // Hall: the new plan on the real floor plan.
  const looks: Record<number, HallPcLook> = {};
  for (const p of pcs) looks[p.id] = { tone: 'muted', dim: true, title: tr('schedViz.hallOff', { id: p.id }) };
  for (const r of after.rows)
    looks[r.pcId] = {
      tone: r.risks.length ? 'warn' : 'accent',
      badge: String(r.order),
      title: tr('schedViz.hallRow', { id: r.pcId, start: hhmm(r.slot), end: hhmm(r.to) }),
    };
  for (const s of after.skipped)
    looks[s.pcId] = { tone: 'busy', dashed: true, title: `${tr('schedViz.pc', { id: s.pcId })}: ${tr(SKIP_ROW_KEYS[s.reason])}` };

  const srcCount = (src: DurationSource) => after.rows.filter((r) => r.dur.source === src).length;
  const pick = (id: number) => setSel((cur) => (cur === id ? null : id));
  const pickOnHall = (id: number) => {
    pick(id);
    ganttRef.current?.querySelector(`[data-pc="${id}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  let emptyText: string | null = null;
  if (!draft.schedule.enabled) emptyText = tr('schedViz.disabled');
  else if (after.base == null) emptyText = tr('schedViz.badTime');
  else if (!after.rows.length && !after.skipped.length) emptyText = tr('schedViz.empty');

  return (
    <div className="sch-panel">
      <div className="sch-top">
        <div className="sch-left">
          <div className="viz-card sch-sum">
            <div className="viz-card-cap">{tr('schedViz.endCap')}</div>
            {showBefore ? (
              <div className="viz-ba">
                <div className="viz-ba-side">
                  <span className="viz-ba-cap">{tr('schedViz.now')}</span>
                  <span className="viz-ba-value">{hhmm(diff.endBefore)}</span>
                </div>
                <ArrowRight size={20} className="viz-ba-arrow" />
                <div className="viz-ba-side after">
                  <span className="viz-ba-cap">{tr('schedViz.after')}</span>
                  <span className="viz-ba-value">
                    {hhmm(diff.endAfter)}
                    {deltaNode}
                  </span>
                </div>
              </div>
            ) : (
              <div className="sch-end-big">{hhmm(after.end)}</div>
            )}
            <dl className="sch-stats">
              <div>
                <dt>{tr('schedViz.countCap')}</dt>
                <dd>
                  <BeforeAfter show={showBefore} before={countText(before)} after={countText(after)} />
                </dd>
              </div>
              <div>
                <dt>{tr('schedViz.waitCap')}</dt>
                <dd>
                  <BeforeAfter show={showBefore} before={waitText(before)} after={waitText(after)} />
                </dd>
              </div>
              <div>
                <dt>{tr('schedViz.peakCap')}</dt>
                <dd>
                  <BeforeAfter show={showBefore} before={peakText(diff.peakBefore)} after={peakText(diff.peakAfter)} />
                </dd>
              </div>
            </dl>
          </div>

          <div className={`viz-risk ${notes.length ? 'warn' : 'ok'}`}>
            <div className="viz-risk-title">
              {notes.length ? <TriangleAlert size={13} /> : <CircleCheck size={13} />}{' '}
              {notes.length ? tr('schedViz.warnTitle') : tr('schedViz.okTitle')}
            </div>
            {notes.length ? (
              <ul className="sch-risk-list">
                {notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            ) : (
              <span>{rtKnown ? tr('schedViz.noRisks') : tr('schedViz.noRuntimes')}</span>
            )}
          </div>
        </div>

        <div className="viz-card sch-hall">
          <div className="viz-card-cap">{tr('schedViz.hallCap')}</div>
          <HallMini looks={looks} selected={sel != null ? [sel] : []} onPick={pickOnHall} maxHeight={230} ariaLabel={tr('schedViz.hallCap')} />
          <HallLegend
            items={[
              { tone: 'accent', label: tr('schedViz.hallPlanned') },
              { tone: 'warn', label: tr('schedViz.hallRisk') },
              { tone: 'busy', label: tr('schedViz.hallSkipped'), dashed: true },
              { tone: 'muted', label: tr('schedViz.hallNotIn') },
            ]}
          />
        </div>
      </div>

      {emptyText && <div className="viz-card sch-empty">{emptyText}</div>}

      {range && drawRows.length > 0 && (
        <>
          <div className="sch-legend">
            {(['wake', 'queue', 'clean', 'update'] as const)
              .filter((k) => usedKinds.has(k))
              .map((k) => (
                <span key={k}>
                  <i className={`sch-sw sch-k-${k}`} />
                  {tr(SEG_KEYS[k])}
                </span>
              ))}
            {[...usedAfter].map((a) => (
              <span key={a}>
                <i className={`sch-sw sch-k-after-${a}`} />
                {tr(AFTER_KEYS[a])}
              </span>
            ))}
            {showBefore && (
              <span>
                <i className="sch-sw ghost" />
                {tr('schedViz.legendSaved')}
              </span>
            )}
          </div>

          <div className="sch-gantt" role="group" aria-label={tr('schedViz.ganttAria')} ref={ganttRef}>
            <div className="sch-head">
              <span />
              <div className="sch-ticks">
                {ticks.map((m) => (
                  <span key={m} style={{ left: `${pct(m)}%` }}>
                    {hhmm(m)}
                  </span>
                ))}
              </div>
              <span className="sch-head-end">{tr('schedViz.colEnd')}</span>
            </div>
            <div className="sch-rows">
              {drawRows.map((r) => {
                const row = r.now;
                const cls = r.removed ? 'removed' : r.skip ? 'skip' : row?.risks.length ? 'risk' : '';
                const tip = row
                  ? tr('schedViz.rowTip', {
                      id: r.pcId,
                      zone: zoneOf.get(r.pcId) ?? '',
                      clean: roundMin(row.dur.cleanMin),
                      update: roundMin(row.dur.updateMin),
                      src: tr(SOURCE_KEYS[row.dur.source], { n: row.dur.samples }),
                    })
                  : tr('schedViz.pc', { id: r.pcId });
                const ghost = showBefore && r.was && !sameSpan(r.was, row) ? r.was : null;
                return (
                  <div key={r.pcId} data-pc={r.pcId} className={`sch-row ${cls}${sel === r.pcId ? ' sel' : ''}`}>
                    <button type="button" className="sch-label" title={tip} aria-pressed={sel === r.pcId} onClick={() => pick(r.pcId)}>
                      {tr('schedViz.pc', { id: r.pcId })}
                    </button>
                    <div className="sch-track">
                      {ticks.map((m) => (
                        <span key={m} className="sch-grid" style={{ left: `${pct(m)}%` }} />
                      ))}
                      {row?.segs.map((g, i) => (
                        <span
                          key={i}
                          className={`sch-seg ${g.kind === 'after' ? `sch-k-after-${row.afterAction}` : `sch-k-${g.kind}`}`}
                          style={{ left: `${pct(g.from)}%`, width: `${Math.max(0.4, pct(g.to) - pct(g.from))}%` }}
                          title={tr('schedViz.segTip', { label: segLabel(g, row.afterAction, tr), from: hhmm(g.from), to: hhmm(g.to) })}
                        />
                      ))}
                      {ghost && (
                        <span
                          className="sch-ghost"
                          style={{ left: `${pct(ghost.from)}%`, width: `${Math.max(0.4, pct(ghost.to) - pct(ghost.from))}%` }}
                        />
                      )}
                      {r.skip && <span className="sch-note">{tr(SKIP_ROW_KEYS[r.skip])}</span>}
                      {r.removed && <span className="sch-note muted">{tr('schedViz.rowRemoved')}</span>}
                    </div>
                    <span className="sch-end">{row ? hhmm(row.to) : '—'}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      <div className="sch-foot">
        {offIds.length > 0 && (
          <div>{tr('schedViz.offList', { list: ids(offIds) })}</div>
        )}
        {after.rows.length > 0 && (
          <div>
            {tr('schedViz.durNote')}{' '}
            {tr('schedViz.durCounts', {
              own: srcCount('pc'),
              club: srcCount('club'),
              def: srcCount('default'),
              clean: DEFAULT_CLEAN_MIN,
              update: DEFAULT_UPDATE_MIN,
            })}
          </div>
        )}
        {after.mode === 'queue' && after.rows.length > 0 && <div>{tr('schedViz.wakeNoteQueue', { min: roundMin(draft.schedule.wolLeadMin) })}</div>}
      </div>
    </div>
  );
}
