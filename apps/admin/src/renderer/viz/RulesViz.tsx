/**
 * Visual v2 · Automation: a rule drawn as "When → If → Do" cards, a dry "check now" on the club's hall plan
 * (which PCs the rule would touch right now and why the others are left alone), and the "before → after"
 * review shown when a rule is saved. Everything here only reads state: nothing is sent to PCs.
 */
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CircleCheck,
  CircleDashed,
  CircleX,
  Funnel,
  ListChecks,
  RefreshCw,
  ScanSearch,
  Workflow,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AppSettings, AutomationRule, PcRecord, PcRuntime, SiteContentHours } from '@vade/protocol';
import { localizeMessage } from '../../shared/l10n';
import { api } from '../api';
import { HallLegend, HallMini, type HallPcLook, type HallTone } from './HallMini';
import {
  ACTION_TITLE_KEY,
  actionDetail,
  affectedIds,
  assessRisk,
  checkRule,
  condActual,
  condActualForPc,
  condTitle,
  diffChecks,
  idsText,
  PART_KEY,
  reachText,
  ruleChanges,
  ruleScope,
  scheduleToday,
  SKIP_KEY,
  STATE_KEY,
  stepBadge,
  whenTitle,
  type PcLiveState,
  type PcRow,
  type RiskReport,
  type RuleCheck,
  type SkipReason,
  type Tr,
} from './rulesPlan';
import { VizPanel } from './VizPanel';
import './rules.css';

export interface RuleVizData {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  settings: AppSettings;
  engine: { dryRun: boolean; stopped: boolean };
}

let cachedHours: SiteContentHours | undefined;

/** Club opening hours (site content) for "N min before opening" triggers; read-only. */
function useClubHours(): SiteContentHours | undefined {
  const [hours, setHours] = useState<SiteContentHours | undefined>(cachedHours);
  useEffect(() => {
    let alive = true;
    api
      .siteContentGet()
      .then((c) => {
        cachedHours = c.hours;
        if (alive) setHours(c.hours);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return hours;
}

const BASE_TONE: Record<PcLiveState, HallTone> = {
  occupied: 'busy',
  free: 'free',
  online: 'free',
  offline: 'off',
  sleeping: 'off',
  cleaning: 'warn',
  updating: 'warn',
  error: 'err',
};

/* ---------------- When → If → Do ---------------- */

export function RuleFlow({ rule, tr, now, hours, check }: { rule: AutomationRule; tr: Tr; now: Date; hours?: SiteContentHours; check?: RuleCheck }) {
  const scope = ruleScope(rule.when);
  const total = check?.rows.length ?? 0;

  let sub: string;
  let live = '';
  if (rule.when.kind === 'schedule') {
    const s = scheduleToday(rule.when, now, hours);
    sub = !s.allowedToday
      ? tr('rulesViz.sched.notToday')
      : s.at === null
        ? tr('rulesViz.sched.noTime')
        : s.passed
          ? tr('rulesViz.sched.todayPassed', { time: s.at })
          : tr('rulesViz.sched.today', { time: s.at });
    if (s.fallback && s.at) live = tr('rulesViz.sched.fallback', { time: s.at });
  } else if (scope === 'pc') {
    sub = tr('rulesViz.whenSub.pcEvent');
    if (check) live = check.eventNowIds.length ? tr('rulesViz.event.nowPcs', { ids: idsText(check.eventNowIds) }) : tr('rulesViz.event.nowNone');
  } else {
    sub = tr('rulesViz.whenSub.clubEvent');
    if (check && rule.when.event === 'occupancy.changed') live = tr('rulesViz.event.occNow', { pct: check.occupancyPct });
  }

  return (
    <div className="rviz-flow">
      <div className="rviz-block when">
        <div className="rviz-block-cap">
          {rule.when.kind === 'schedule' ? <CalendarClock size={14} /> : <Zap size={14} />} {tr('rulesViz.flow.when')}
        </div>
        <div className="rviz-block-title">{whenTitle(rule.when, tr)}</div>
        <div className="rviz-block-sub">{sub}</div>
        {live && <div className="rviz-block-live">{live}</div>}
      </div>
      <ArrowRight size={22} className="rviz-arrow" aria-hidden="true" />
      <div className="rviz-block if">
        <div className="rviz-block-cap">
          <Funnel size={14} /> {tr('rulesViz.flow.if')}
        </div>
        {rule.if.length === 0 ? (
          <div className="rviz-block-title small">{tr('rulesViz.flow.noConds')}</div>
        ) : (
          <div className="rviz-conds">
            {rule.if.map((c, i) => {
              const f = check?.conds[i];
              return (
                <div key={i} className="rviz-cond-wrap">
                  {i > 0 && <span className="rviz-and">{tr('rulesViz.flow.and')}</span>}
                  <div className={`rviz-cond${f ? (f.ignored ? ' ignored' : f.pass ? ' pass' : ' fail') : ''}`}>
                    {f && (f.ignored ? <CircleDashed size={14} /> : f.pass ? <CircleCheck size={14} /> : <CircleX size={14} />)}
                    <span>
                      <strong>{condTitle(c, scope, tr)}</strong>
                      {f && <em>{condActual(f, total, tr)}</em>}
                      {c.kind === 'zone' && scope === 'club' && <em>{tr('rulesViz.hint.zoneClub')}</em>}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <ArrowRight size={22} className="rviz-arrow" aria-hidden="true" />
      <div className="rviz-block then">
        <div className="rviz-block-cap">
          <ListChecks size={14} /> {tr('rulesViz.flow.then')}
        </div>
        {rule.then.length === 0 ? (
          <div className="rviz-block-title small">{tr('rulesViz.flow.noActions')}</div>
        ) : (
          <div className="rviz-steps">
            {rule.then.map((s, i) => {
              const detail = actionDetail(s, tr);
              const needsPc = check?.needsEventPcSteps.includes(i);
              return (
                <div key={i} className="rviz-step">
                  <span className="rviz-step-n">{i + 1}</span>
                  <span className="rviz-step-text">
                    <strong>{tr(ACTION_TITLE_KEY[s.action])}</strong>
                    {detail && <span>{detail}</span>}
                    <em className={needsPc ? 'warn' : ''}>{reachText(s, scope, tr)}</em>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- risk card ---------------- */

function RiskCard({ report, rule, tr }: { report: RiskReport; rule: AutomationRule; tr: Tr }) {
  const title = report.level === 'err' ? tr('rulesViz.risk.titleErr') : report.level === 'warn' ? tr('rulesViz.risk.titleWarn') : tr('rulesViz.risk.titleOk');
  return (
    <div className={`viz-risk ${report.level}`}>
      <div className="viz-risk-title">
        {report.level === 'ok' ? <CircleCheck size={13} /> : <AlertTriangle size={13} />} {title}
      </div>
      <ul className="rviz-risk-list">
        {report.items.map((it, i) => (
          <li key={i} className={it.level}>
            {tr(it.key, {
              ...(it.params ?? {}),
              action: it.step !== undefined && rule.then[it.step] ? tr(ACTION_TITLE_KEY[rule.then[it.step].action]) : '',
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- check now ---------------- */

function lookFor(row: PcRow, tr: Tr): HallPcLook {
  const name = tr('viz.hall.pc', { id: row.id });
  const tone = BASE_TONE[row.state];
  if (row.verdict === 'hit') {
    const risky = row.occupied && row.effects.some((e) => e === 'restart' || e === 'incident' || e === 'service');
    return { tone: risky ? 'err' : 'accent', badge: stepBadge(row.steps), badgeTone: risky ? 'err' : 'accent', title: `${name} · ${tr('rulesViz.legend.hit')}` };
  }
  if (row.verdict === 'fires') return { tone: 'violet', badge: stepBadge(row.about), badgeTone: 'violet', title: `${name} · ${tr('rulesViz.legend.fires')}` };
  if (row.verdict === 'skip') return { tone, dim: true, dashed: true, title: `${name} · ${tr('rulesViz.legend.skip')}` };
  return { tone, dim: true, title: `${name} · ${tr('rulesViz.legend.other')}` };
}

function PcExplain({ row, check, rule, tr }: { row: PcRow; check: RuleCheck; rule: AutomationRule; tr: Tr }) {
  const total = check.rows.length;
  const title = (i: number) => tr(ACTION_TITLE_KEY[rule.then[i].action]);
  return (
    <div className="rviz-pc">
      <div className="rviz-pc-head">
        <strong>{tr('viz.hall.pc', { id: row.id })}</strong>
        <span className="dim">{tr('rulesViz.pc.meta', { zone: row.zone, state: tr(STATE_KEY[row.state]) })}</span>
        {row.eventNow && <span className="viz-tag warn">{tr('rulesViz.pc.eventNow')}</span>}
      </div>
      {row.noEvent && <div className="rviz-pc-line muted">{tr('rulesViz.pc.noEvent')}</div>}
      {check.conds.map((f) => {
        const state = row.failed === undefined || f.index < row.failed ? 'pass' : f.index === row.failed ? 'fail' : 'skipped';
        return (
          <div key={f.index} className={`rviz-pc-line ${state}`}>
            {state === 'pass' ? <CircleCheck size={13} /> : state === 'fail' ? <CircleX size={13} /> : <CircleDashed size={13} />}
            <span>
              {condTitle(f.cond, check.scope, tr)} <em>{state === 'skipped' ? tr('rulesViz.pc.notChecked') : condActualForPc(f, row, total, tr)}</em>
            </span>
          </div>
        );
      })}
      {check.conds.length === 0 && <div className="rviz-pc-line pass">{tr('rulesViz.flow.noConds')}</div>}
      {row.steps.length > 0 && <div className="rviz-pc-line act">{tr('rulesViz.pc.does', { list: row.steps.map((i) => `${i + 1}. ${title(i)}`).join('; ') })}</div>}
      {row.about.length > 0 && <div className="rviz-pc-line act">{tr('rulesViz.pc.fires', { list: row.about.map((i) => `${i + 1}. ${title(i)}`).join('; ') })}</div>}
      {row.skips.map((s, k) => (
        <div key={k} className="rviz-pc-line muted">
          {tr('rulesViz.pc.skip', { action: `${s.step + 1}. ${title(s.step)}`, reason: tr(SKIP_KEY[s.reason]) })}
        </div>
      ))}
      {row.verdict === 'none' && <div className="rviz-pc-line muted">{tr('rulesViz.pc.none')}</div>}
    </div>
  );
}

function RuleCheckPanel(props: {
  rule: AutomationRule;
  check: RuleCheck;
  data: RuleVizData;
  tr: Tr;
  onlyNow: boolean;
  setOnlyNow: (v: boolean) => void;
  ignoreClock: boolean;
  setIgnoreClock: (v: boolean) => void;
  onRefresh: () => void;
}) {
  const { rule, check, data, tr } = props;
  const [picked, setPicked] = useState<number | null>(null);
  const looks = useMemo(() => {
    const out: Record<number, HallPcLook> = {};
    for (const row of check.rows) out[row.id] = lookFor(row, tr);
    return out;
  }, [check, tr]);
  const report = useMemo(() => assessRisk(rule, check, data.engine), [rule, check, data.engine]);
  const hasClock = rule.if.some((c) => c.kind === 'time_range' || c.kind === 'day_of_week');
  const pickedRow = picked !== null ? check.rows.find((r) => r.id === picked) : undefined;
  const title = (i: number) => tr(ACTION_TITLE_KEY[rule.then[i].action]);

  let status: string;
  if (check.scope === 'club') {
    status =
      check.fires || check.failedGlobal === undefined
        ? tr('rulesViz.check.fires')
        : tr('rulesViz.check.blocked', { cond: condTitle(rule.if[check.failedGlobal], check.scope, tr) });
  } else if (check.fires) {
    status = tr('rulesViz.check.firesPc', { n: check.rows.filter((r) => r.failed === undefined && !r.noEvent).length });
  } else {
    status = props.onlyNow && check.eventNowIds.length === 0 ? tr('rulesViz.check.noEventNow') : tr('rulesViz.check.blockedPc');
  }

  // Explanations grouped: per step (hits), per skip reason, per failing condition.
  const stepHits = rule.then
    .map((_, i) => ({ i, ids: check.rows.filter((r) => r.steps.includes(i)).map((r) => r.id) }))
    .filter((g) => g.ids.length > 0);
  const skipGroups = new Map<SkipReason, number[]>();
  for (const r of check.rows) {
    if (r.verdict !== 'skip') continue;
    for (const s of r.skips) {
      const arr = skipGroups.get(s.reason) ?? [];
      if (!arr.includes(r.id)) arr.push(r.id);
      skipGroups.set(s.reason, arr);
    }
  }
  const blockedGroups = new Map<number, number[]>();
  for (const r of check.rows) {
    if (r.verdict !== 'blocked' || r.failed === undefined) continue;
    blockedGroups.set(r.failed, [...(blockedGroups.get(r.failed) ?? []), r.id]);
  }
  const noEventIds = check.rows.filter((r) => r.verdict === 'noEvent').map((r) => r.id);
  const noneIds = check.rows.filter((r) => r.verdict === 'none').map((r) => r.id);

  const sums: Array<{ n: number; cls: string; text: string }> = [{ n: check.hitIds.length, cls: 'accent', text: tr('rulesViz.sum.hit') }];
  if (check.busyHitIds.length) sums.push({ n: check.busyHitIds.length, cls: check.sessionRiskIds.length ? 'err' : 'busy', text: tr('rulesViz.sum.busy') });
  if (check.firesIds.length) sums.push({ n: check.firesIds.length, cls: 'violet', text: tr('rulesViz.sum.fires') });
  if (check.skipIds.length) sums.push({ n: check.skipIds.length, cls: 'muted', text: tr('rulesViz.sum.skip') });
  if (check.blockedIds.length) sums.push({ n: check.blockedIds.length, cls: 'muted', text: tr('rulesViz.sum.blocked') });
  if (noEventIds.length) sums.push({ n: noEventIds.length, cls: 'muted', text: tr('rulesViz.sum.noEvent') });
  if (check.displayIds.length) sums.push({ n: check.displayIds.length, cls: 'accent', text: tr('rulesViz.sum.displays') });

  const legend: Array<{ tone: HallTone; label: string; dashed?: boolean }> = [
    { tone: 'accent', label: tr('rulesViz.legend.hit') },
    { tone: 'err', label: tr('rulesViz.legend.hitRisk') },
  ];
  if (check.scope === 'pc') legend.push({ tone: 'violet', label: tr('rulesViz.legend.fires') });
  legend.push({ tone: 'muted', label: tr('rulesViz.legend.skip'), dashed: true }, { tone: 'muted', label: tr('rulesViz.legend.other') });

  return (
    <div className="rviz-check">
      <div className="rviz-check-head">
        <strong>{tr('rulesViz.check.title')}</strong>
        <span className="dim">{tr('rulesViz.check.sub', { time: check.time })}</span>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={props.onRefresh}>
          <RefreshCw size={13} /> {tr('rulesViz.check.refresh')}
        </button>
      </div>
      {(check.scope === 'pc' || hasClock) && (
        <div className="rviz-chips">
          {check.scope === 'pc' && (
            <>
              <button type="button" className={`viz-chip${!props.onlyNow ? ' active' : ''}`} onClick={() => props.setOnlyNow(false)}>
                {tr('rulesViz.check.modeAny')}
              </button>
              <button type="button" className={`viz-chip${props.onlyNow ? ' active' : ''}`} onClick={() => props.setOnlyNow(true)}>
                {tr('rulesViz.check.modeNow')}
              </button>
            </>
          )}
          {hasClock && (
            <button type="button" className={`viz-chip${props.ignoreClock ? ' active' : ''}`} onClick={() => props.setIgnoreClock(!props.ignoreClock)}>
              {tr('rulesViz.check.ignoreClock')}
            </button>
          )}
        </div>
      )}
      <div className={`rviz-status ${check.fires ? 'ok' : 'off'}`}>
        {check.fires ? <CircleCheck size={15} /> : <CircleX size={15} />} {status}
      </div>

      {check.rows.length === 0 ? (
        <div className="hint">{tr('rulesViz.check.noPcs')}</div>
      ) : (
        <div className="rviz-check-grid">
          <div className="rviz-hall">
            <HallMini looks={looks} selected={picked !== null ? [picked] : []} onPick={(id) => setPicked(id === picked ? null : id)} maxHeight={420} />
            <HallLegend items={legend} />
            <div className="hint">{tr('rulesViz.legend.steps')}</div>
          </div>
          <div className="rviz-side">
            <div className="rviz-sums">
              {sums.map((s) => (
                <div key={s.text} className="rviz-sum">
                  <span className={`rviz-sum-n ${s.cls}`}>{s.n}</span>
                  <span>{s.text}</span>
                </div>
              ))}
              {check.fires && check.clubSteps.length > 0 && (
                <div className="rviz-sum-also">{tr('rulesViz.sum.alsoClub', { list: check.clubSteps.map((i) => `${i + 1}. ${title(i)}`).join('; ') })}</div>
              )}
            </div>

            {pickedRow ? (
              <PcExplain row={pickedRow} check={check} rule={rule} tr={tr} />
            ) : picked !== null ? (
              <div className="rviz-pc muted">{tr('rulesViz.pc.notGaming', { id: picked })}</div>
            ) : (
              <div className="hint">{tr('rulesViz.list.pickHint')}</div>
            )}

            <div className="rviz-groups">
              {stepHits.map((g) => (
                <div key={`h${g.i}`} className="rviz-group hit">
                  <span className="rviz-step-n">{g.i + 1}</span>
                  <span>
                    <strong>{title(g.i)}</strong> {tr('rulesViz.pcs', { ids: idsText(g.ids) })}
                  </span>
                </div>
              ))}
              {[...skipGroups.entries()].map(([reason, ids]) => (
                <div key={`s${reason}`} className="rviz-group skip">
                  <span>
                    <strong>{tr('rulesViz.list.skip', { reason: tr(SKIP_KEY[reason]) })}</strong> {tr('rulesViz.pcs', { ids: idsText(ids) })}
                  </span>
                </div>
              ))}
              {[...blockedGroups.entries()].map(([idx, ids]) => {
                const f = check.conds[idx];
                return (
                  <div key={`b${idx}`} className="rviz-group blocked">
                    <span>
                      <strong>{tr('rulesViz.list.blocked', { cond: condTitle(f.cond, check.scope, tr) })}</strong>
                      {!f.perPc && <em> ({condActual(f, check.rows.length, tr)})</em>} {tr('rulesViz.pcs', { ids: idsText(ids) })}
                    </span>
                  </div>
                );
              })}
              {noEventIds.length > 0 && (
                <div className="rviz-group blocked">
                  <span>
                    <strong>{tr('rulesViz.list.noEvent')}</strong> {tr('rulesViz.pcs', { ids: idsText(noEventIds) })}
                  </span>
                </div>
              )}
              {noneIds.length > 0 && (
                <div className="rviz-group blocked">
                  <span>
                    <strong>{tr('rulesViz.list.none')}</strong> {tr('rulesViz.pcs', { ids: idsText(noneIds) })}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <RiskCard report={report} rule={rule} tr={tr} />
    </div>
  );
}

/** Flow diagram + "Check now" for one rule (the page panel and the rule editor both use it). */
export function RuleVizBody({ rule, data, tr }: { rule: AutomationRule; data: RuleVizData; tr: Tr }) {
  const hours = useClubHours();
  const [open, setOpen] = useState(false);
  const [onlyNow, setOnlyNow] = useState(false);
  const [ignoreClock, setIgnoreClock] = useState(false);
  const [stamp, setStamp] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setStamp(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const check = useMemo(
    () =>
      checkRule(rule, { pcs: data.pcs, runtimes: data.runtimes, settings: data.settings, now: stamp }, { onlyWhereEventNow: onlyNow, ignoreClock }),
    [rule, data.pcs, data.runtimes, data.settings, stamp, onlyNow, ignoreClock],
  );

  return (
    <div className="rviz-body">
      <RuleFlow rule={rule} tr={tr} now={stamp} hours={hours} check={open ? check : undefined} />
      <div className="rviz-bar">
        <button
          type="button"
          className={`btn small${open ? '' : ' primary'}`}
          onClick={() => {
            if (!open) setStamp(new Date());
            setOpen(!open);
          }}
        >
          <ScanSearch size={14} /> {open ? tr('rulesViz.check.hide') : tr('rulesViz.check.btn')}
        </button>
        <span className="hint">{tr('rulesViz.check.safe')}</span>
      </div>
      {open && (
        <RuleCheckPanel
          rule={rule}
          check={check}
          data={data}
          tr={tr}
          onlyNow={onlyNow}
          setOnlyNow={setOnlyNow}
          ignoreClock={ignoreClock}
          setIgnoreClock={setIgnoreClock}
          onRefresh={() => setStamp(new Date())}
        />
      )}
    </div>
  );
}

/** Page panel: pick a rule, see it as a diagram, check it against the hall right now. */
export function RuleVizSection(props: { rules: AutomationRule[]; selectedId: string | null; onSelect: (id: string) => void; data: RuleVizData; revealTick?: number; tr: Tr }) {
  const { rules, tr } = props;
  const rule = rules.find((r) => r.id === props.selectedId) ?? rules[0];
  if (rules.length === 0) return null;
  return (
    <VizPanel id="rules" icon={<Workflow size={17} />} title={tr('rulesViz.panel.title')} hint={tr('rulesViz.panel.sub')} revealTick={props.revealTick}>
      {() => (
        <>
          <div className="rviz-chips">
            {rules.map((r) => (
              <button key={r.id} type="button" className={`viz-chip${r.id === rule?.id ? ' active' : ''}`} onClick={() => props.onSelect(r.id)}>
                <i className={`rviz-dot${r.enabled ? ' on' : ''}`} />
                {localizeMessage(r.name)}
              </button>
            ))}
          </div>
          {rule && (
            <>
              {!rule.enabled && <div className="rviz-note">{tr('rulesViz.panel.disabled')}</div>}
              <RuleVizBody key={rule.id} rule={rule} data={props.data} tr={tr} />
            </>
          )}
        </>
      )}
    </VizPanel>
  );
}

/* ---------------- before → after on save ---------------- */

function rulePartText(rule: AutomationRule, part: 'when' | 'if' | 'then', tr: Tr): string {
  const scope = ruleScope(rule.when);
  if (part === 'when') return whenTitle(rule.when, tr);
  if (part === 'if') return rule.if.length ? rule.if.map((c) => condTitle(c, scope, tr)).join(` ${tr('rulesViz.flow.and')} `) : tr('rulesViz.flow.noConds');
  return rule.then.length ? rule.then.map((s) => tr(ACTION_TITLE_KEY[s.action])).join(' + ') : tr('rulesViz.flow.noActions');
}

/** Does saving this edit need the review step? */
export function needsSaveReview(before: AutomationRule | null, after: AutomationRule): boolean {
  return ruleChanges(before, after).some((p) => p === 'when' || p === 'if' || p === 'then' || p === 'enabled');
}

export function RuleSaveReview({ before, after, data, tr }: { before: AutomationRule | null; after: AutomationRule; data: RuleVizData; tr: Tr }) {
  const [now] = useState(() => new Date());
  const { bCheck, aCheck, atRuleTime } = useMemo(() => {
    const input = { pcs: data.pcs, runtimes: data.runtimes, settings: data.settings, now };
    const b = before ? checkRule(before, input) : null;
    const a = checkRule(after, input);
    const isClock = (r: AutomationRule) => r.if.some((c) => c.kind === 'time_range' || c.kind === 'day_of_week');
    const clockBlocked = Boolean(before && isClock(before) && b && !b.fires) || (isClock(after) && !a.fires);
    return {
      bCheck: b,
      aCheck: a,
      atRuleTime: clockBlocked
        ? {
            before: before ? affectedIds(checkRule(before, input, { ignoreClock: true })).length : 0,
            after: affectedIds(checkRule(after, input, { ignoreClock: true })).length,
          }
        : null,
    };
  }, [before, after, data.pcs, data.runtimes, data.settings, now]);
  const diff = diffChecks(bCheck, aCheck);
  const changes = ruleChanges(before, after);
  const report = assessRisk(after, aCheck, data.engine);
  const destructive = aCheck.destructiveHitIds.length > 0;

  const looks: Record<number, HallPcLook> = {};
  for (const row of aCheck.rows) {
    const name = tr('viz.hall.pc', { id: row.id });
    if (diff.added.includes(row.id)) looks[row.id] = { tone: 'ok', badge: '+', badgeTone: 'ok', title: `${name} · ${tr('rulesViz.review.legendAdded')}` };
    else if (diff.removed.includes(row.id)) looks[row.id] = { tone: 'warn', badge: '−', badgeTone: 'warn', dashed: true, title: `${name} · ${tr('rulesViz.review.legendRemoved')}` };
    else if (diff.after.includes(row.id)) looks[row.id] = { tone: 'accent', title: `${name} · ${tr('rulesViz.review.legendKept')}` };
    else looks[row.id] = { tone: BASE_TONE[row.state], dim: true, title: name };
  }

  const textParts = (['when', 'if', 'then'] as const).filter((p) => changes.includes(p));

  return (
    <div className="rviz-review">
      <div className="dim">{tr('rulesViz.review.sub', { time: aCheck.time })}</div>
      {changes.length > 0 && (
        <div className="rviz-chips">
          <span className="dim">{tr('rulesViz.review.changed')}</span>
          {changes.map((p) => (
            <span key={p} className="viz-tag">
              {tr(PART_KEY[p])}
            </span>
          ))}
        </div>
      )}
      {before && textParts.length > 0 && (
        <div className="rviz-review-parts">
          {textParts.map((p) => (
            <div key={p} className="rviz-review-part">
              <span className="rviz-review-label">{tr(PART_KEY[p])}</span>
              <span className="rviz-review-old">{rulePartText(before, p, tr)}</span>
              <ArrowRight size={14} className="viz-ba-arrow" />
              <span className="rviz-review-new">{rulePartText(after, p, tr)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="rviz-review-grid">
        <div className="viz-card">
          <div className="viz-card-cap">{tr('rulesViz.review.whoNow')}</div>
          <div className="viz-ba">
            <div className="viz-ba-side">
              <span className="viz-ba-cap">{tr('rulesViz.review.before')}</span>
              <span className="viz-ba-value">{before ? tr('rulesViz.count', { n: diff.before.length }) : tr('rulesViz.review.newRule')}</span>
              {diff.before.length > 0 && <span className="dim">{tr('rulesViz.pcs', { ids: idsText(diff.before) })}</span>}
            </div>
            <ArrowRight size={22} className="viz-ba-arrow" />
            <div className="viz-ba-side after">
              <span className="viz-ba-cap">{tr('rulesViz.review.after')}</span>
              <span className="viz-ba-value">{tr('rulesViz.count', { n: diff.after.length })}</span>
              {diff.after.length > 0 && <span className="dim">{tr('rulesViz.pcs', { ids: idsText(diff.after) })}</span>}
            </div>
          </div>
          <div className="rviz-review-delta">
            {diff.added.length === 0 && diff.removed.length === 0 ? (
              <span className="dim">{tr('rulesViz.review.same')}</span>
            ) : (
              <>
                {diff.added.length > 0 && (
                  <span>
                    <b className={`viz-delta ${destructive ? 'bad' : 'good'}`}>+{diff.added.length}</b> {tr('rulesViz.review.added', { ids: idsText(diff.added) })}
                  </span>
                )}
                {diff.removed.length > 0 && (
                  <span>
                    <b className="viz-delta good">−{diff.removed.length}</b> {tr('rulesViz.review.removed', { ids: idsText(diff.removed) })}
                  </span>
                )}
              </>
            )}
            {(diff.beforeBusy > 0 || diff.afterBusy > 0) && <span className="dim">{tr('rulesViz.review.busy', { before: diff.beforeBusy, after: diff.afterBusy })}</span>}
            {atRuleTime && <span className="dim">{tr('rulesViz.review.clockNote', atRuleTime)}</span>}
          </div>
        </div>
        <RiskCard report={report} rule={after} tr={tr} />
      </div>

      {aCheck.rows.length > 0 && (
        <div className="rviz-review-hall">
          <HallMini looks={looks} maxHeight={300} />
          <HallLegend
            items={[
              { tone: 'ok', label: tr('rulesViz.review.legendAdded') },
              { tone: 'warn', label: tr('rulesViz.review.legendRemoved'), dashed: true },
              { tone: 'accent', label: tr('rulesViz.review.legendKept') },
              { tone: 'muted', label: tr('rulesViz.legend.other') },
            ]}
          />
        </div>
      )}
    </div>
  );
}

/** Level of the risk after saving (the editor colours its confirm button with it). */
export function saveRiskLevel(after: AutomationRule, data: RuleVizData): RiskReport['level'] {
  const check = checkRule(after, { pcs: data.pcs, runtimes: data.runtimes, settings: data.settings, now: new Date() });
  return assessRisk(after, check, data.engine).level;
}
