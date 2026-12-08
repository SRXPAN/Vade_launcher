/**
 * Visual v2, PCs screen, variant A «map console»: before a bulk action runs the admin sees on the real hall plan
 * which PCs it changes, which it skips (and why) and whose player it interrupts, plus a plain "what happens" panel.
 * Pure presentation: PcsView supplies the data and runs the action through its existing execute path on confirm.
 */
import { CircleCheck, KeyRound, LoaderCircle, TriangleAlert, Wrench, X } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { deriveDisplayStatus, type AppSettings, type PcRecord, type PcRuntime } from '@vade/protocol';
import { api } from '../api';
import { actionLabel, ACTIONS, occupancyOf } from '../format';
import { useI18n } from '../i18n';
import { mapTone, toneLabel, type MapTone } from '../map/mapStatus';
import { HALL_TONE_COLOR, HallLegend, HallMini, useHallLayout, type HallPcLook, type HallTone } from './HallMini';
import {
  BULK_KINDS,
  defaultIncludeOccupied,
  estimateBulk,
  formatIdList,
  isDirectKind,
  jobStats,
  OCCUPIED_POLICY,
  planBulk,
  REPAIR_SKIPS,
  SKIP_REASONS,
  type BulkEta,
  type BulkKind,
  type DirectKind,
  type JobStats,
  type PcPlanRow,
  type SkipReason,
} from './pcsPlan';
import './pcs.css';

type Tr = (k: string, p?: Record<string, string | number>) => string;

export const KIND_TONE: Record<BulkKind, HallTone> = {
  wake: 'ok',
  test: 'accent',
  'clean-logins': 'violet',
  cancel: 'muted',
  sleep: 'violet',
  hibernate: 'violet',
  restart: 'accent',
  shutdown: 'warn',
  queue: 'accent',
  'agent-update': 'ok',
};

const BADGE_KEY: Record<Exclude<BulkKind, 'queue'>, string> = {
  wake: 'pcsViz.badge.wake',
  test: 'pcsViz.badge.test',
  'clean-logins': 'pcsViz.badge.cleanLogins',
  cancel: 'pcsViz.badge.cancel',
  sleep: 'pcsViz.badge.sleep',
  hibernate: 'pcsViz.badge.hibernate',
  restart: 'pcsViz.badge.restart',
  shutdown: 'pcsViz.badge.shutdown',
  'agent-update': 'pcsViz.badge.agentUpdate',
};

const EFFECT_KEY: Record<BulkKind, string> = {
  wake: 'pcsViz.effect.wake',
  test: 'pcsViz.effect.test',
  'clean-logins': 'pcsViz.effect.cleanLogins',
  cancel: 'pcsViz.effect.cancel',
  sleep: 'pcsViz.effect.sleep',
  hibernate: 'pcsViz.effect.hibernate',
  restart: 'pcsViz.effect.restart',
  shutdown: 'pcsViz.effect.shutdown',
  queue: 'pcsViz.effect.queue',
  'agent-update': 'pcsViz.effect.agentUpdate',
};

const TV_KEY: Record<BulkKind, string> = {
  wake: 'pcsViz.tv.wake',
  test: 'pcsViz.tv.test',
  'clean-logins': 'pcsViz.tv.cleanLogins',
  cancel: 'pcsViz.tv.cancel',
  sleep: 'pcsViz.tv.off',
  hibernate: 'pcsViz.tv.off',
  restart: 'pcsViz.tv.restart',
  shutdown: 'pcsViz.tv.off',
  queue: 'pcsViz.tv.queue',
  'agent-update': 'pcsViz.tv.agentUpdate',
};

const UNDO_KEY: Record<BulkKind, string> = {
  wake: 'pcsViz.undo.wake',
  test: 'pcsViz.undo.test',
  'clean-logins': 'pcsViz.undo.cleanLogins',
  cancel: 'pcsViz.undo.cancel',
  sleep: 'pcsViz.undo.sleep',
  hibernate: 'pcsViz.undo.sleep',
  restart: 'pcsViz.undo.restart',
  shutdown: 'pcsViz.undo.shutdown',
  queue: 'pcsViz.undo.queue',
  'agent-update': 'pcsViz.undo.agentUpdate',
};

export const SKIP_KEY: Record<SkipReason, string> = {
  offline: 'pcsViz.skip.offline',
  asleep: 'pcsViz.skip.asleep',
  repair: 'pcsViz.skip.repair',
  alreadyOn: 'pcsViz.skip.alreadyOn',
  alreadyPending: 'pcsViz.skip.alreadyPending',
  occupied: 'pcsViz.skip.occupied',
  reserved: 'pcsViz.skip.reserved',
  busy: 'pcsViz.skip.busy',
  noJob: 'pcsViz.skip.noJob',
  upToDate: 'pcsViz.skip.upToDate',
};

const INTERRUPT_KEY: Partial<Record<BulkKind, string>> = {
  shutdown: 'pcsViz.occ.interrupt.shutdown',
  restart: 'pcsViz.occ.interrupt.restart',
  sleep: 'pcsViz.occ.interrupt.sleep',
  hibernate: 'pcsViz.occ.interrupt.sleep',
};

const FORCED_KEY: Partial<Record<BulkKind, string>> = {
  test: 'pcsViz.occ.forced.test',
  'clean-logins': 'pcsViz.occ.forced.cleanLogins',
};

const MAP_TONE_HALL: Record<MapTone, HallTone> = {
  free: 'free',
  online: 'free',
  busy: 'busy',
  work: 'warn',
  error: 'err',
  sleep: 'violet',
  offline: 'off',
  empty: 'muted',
};

export function bulkKindLabel(kind: BulkKind, tr: Tr): string {
  if (kind === 'queue') return tr('pcsViz.kind.queue');
  if (kind === 'agent-update') return tr('pcsViz.kind.agentUpdate');
  return actionLabel(kind, tr);
}

function etaText(eta: BulkEta, kind: BulkKind, tr: Tr): string {
  switch (eta.basis) {
    case 'instant':
      return tr('pcsViz.eta.instant');
    case 'quickClean':
      return tr('pcsViz.eta.quickClean');
    case 'powerDelay':
      return tr('pcsViz.eta.powerDelay');
    case 'restart':
      return tr('pcsViz.eta.restart');
    case 'wol':
      return tr('pcsViz.eta.wol');
    case 'agentUpdate':
      return tr('pcsViz.eta.agentUpdate', { min: eta.minutes ?? 1, n: eta.concurrency ?? 1 });
    case 'history':
      return kind === 'queue'
        ? tr('pcsViz.eta.historyQueue', { min: eta.minutes ?? 1, n: eta.concurrency ?? 1, per: eta.perPcMin ?? 1, samples: eta.samples ?? 0 })
        : tr('pcsViz.eta.historyParallel', { min: eta.minutes ?? 1, samples: eta.samples ?? 0 });
    case 'noHistory':
      return kind === 'queue' ? tr('pcsViz.eta.noHistoryQueue', { n: eta.concurrency ?? 1 }) : tr('pcsViz.eta.noHistory');
  }
}

export interface PreviewConfirm {
  kind: BulkKind;
  ids: number[];
  force: boolean;
}

interface Props {
  initialKind: BulkKind;
  /** Gaming PCs */
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  selected: number[];
  onSelect: (ids: number[]) => void;
  settings: AppSettings;
  bundledVersion: string | null;
  needsOwnerPin: (kind: DirectKind, ids: number[], force: boolean) => boolean;
  busy: boolean;
  onConfirm: (req: PreviewConfirm) => void;
  onClose: () => void;
}

const kStyle = (tone: HallTone) => ({ '--k': HALL_TONE_COLOR[tone] }) as CSSProperties;

export function PcsActionPreview(p: Props) {
  const { t } = useI18n();
  const tr: Tr = (k, params) => t(k as never, params);
  const [kind, setKind] = useState<BulkKind>(p.initialKind);
  const [includeOccupied, setIncludeOccupied] = useState(() => defaultIncludeOccupied(p.initialKind));
  const [includeRepair, setIncludeRepair] = useState(false);
  const [stats, setStats] = useState<JobStats>({ medianSec: null, samples: 0 });
  const layout = useHallLayout();

  useEffect(() => {
    let alive = true;
    api
      .listHistory()
      .then((h) => alive && setStats(jobStats(h)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const { onClose } = p;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pickKind = (k: BulkKind) => {
    setKind(k);
    setIncludeOccupied(defaultIncludeOccupied(k));
  };

  const selSet = new Set(p.selected);
  const pcIds = new Set(p.pcs.map((pc) => pc.id));
  const plan = planBulk(
    kind,
    p.pcs.filter((pc) => selSet.has(pc.id)),
    p.runtimes,
    { includeOccupied, includeRepair, bundledVersion: p.bundledVersion, zoneOrder: p.settings.schedule.zoneOrder },
  );
  const concurrency = p.settings.schedule.maxConcurrentUpdates;
  const eta = estimateBulk(kind, plan.affectedIds.length, stats, concurrency);
  const policy = OCCUPIED_POLICY[kind];
  const tone = KIND_TONE[kind];
  const label = bulkKindLabel(kind, tr);
  const pcName = (id: number) => tr('pcsViz.pcTitle', { id });
  const list = formatIdList;

  // Hall: current state of the PCs that are not selected (faded), the plan for the selected ones.
  const looks: Record<number, HallPcLook> = {};
  for (const pc of p.pcs) {
    const mt = mapTone(p.runtimes[pc.id], true);
    looks[pc.id] = { tone: MAP_TONE_HALL[mt], dim: true, title: `${pcName(pc.id)} — ${toneLabel(mt, tr)}` };
  }
  const rowLook = (r: PcPlanRow): HallPcLook => {
    const name = pcName(r.id);
    switch (r.fate) {
      case 'run':
        return {
          tone,
          badge: kind === 'queue' ? String(r.order ?? '') : tr(BADGE_KEY[kind]),
          badgeTone: tone,
          title: `${name} — ${r.viaWol ? tr('pcsViz.fate.runWol') : tr('pcsViz.fate.run')}${r.order ? ` · ${tr('pcsViz.fate.order', { n: r.order })}` : ''}`,
        };
      case 'interrupt':
        return { tone: 'err', badge: '!', badgeTone: 'err', title: `${name} — ${tr('pcsViz.fate.interrupt')}` };
      case 'later':
        return { tone: 'busy', badge: '↻', badgeTone: 'busy', title: `${name} — ${tr('pcsViz.fate.later')}${r.order ? ` · ${tr('pcsViz.fate.order', { n: r.order })}` : ''}` };
      case 'skip':
        return { tone: 'off', dashed: true, title: `${name} — ${tr('pcsViz.fate.skip', { reason: tr(SKIP_KEY[r.reason ?? 'offline']) })}` };
    }
  };
  for (const r of plan.rows) looks[r.id] = rowLook(r);

  const legend: Array<{ tone: HallTone; label: string; dashed?: boolean }> = [];
  if (plan.rows.some((r) => r.fate === 'run')) legend.push({ tone, label: tr('pcsViz.legend.run') });
  if (plan.interruptIds.length) legend.push({ tone: 'err', label: tr('pcsViz.legend.interrupt') });
  if (plan.laterIds.length) legend.push({ tone: 'busy', label: tr('pcsViz.legend.later') });
  if (plan.skippedIds.length) legend.push({ tone: 'off', label: tr('pcsViz.legend.skip'), dashed: true });
  legend.push({ tone: 'free', label: tr('pcsViz.legend.free') }, { tone: 'busy', label: tr('pcsViz.legend.busy') }, { tone: 'off', label: tr('pcsViz.legend.off') });

  const notOnPlan = layout ? p.selected.filter((id) => !layout.pcs.some((s) => s.id === id)) : [];

  // Quick selection
  const same = (ids: number[]) => ids.length === p.selected.length && ids.every((id) => selSet.has(id));
  const zones = [...new Set(p.pcs.map((pc) => pc.zone))];
  const freeIds = p.pcs.filter((pc) => occupancyOf(p.runtimes[pc.id]) === 'free').map((pc) => pc.id);
  const offIds = p.pcs.filter((pc) => ['offline', 'sleeping'].includes(deriveDisplayStatus(p.runtimes[pc.id]))).map((pc) => pc.id);
  const chips: Array<{ key: string; label: string; ids: number[] }> = [
    ...zones.map((z) => ({ key: `z:${z}`, label: tr('pcsViz.chip.zone', { zone: z }), ids: p.pcs.filter((pc) => pc.zone === z).map((pc) => pc.id) })),
    { key: 'free', label: tr('pcsViz.chip.free'), ids: freeIds },
    { key: 'off', label: tr('pcsViz.chip.off'), ids: offIds },
  ];
  const togglePc = (id: number) => {
    if (!pcIds.has(id)) return;
    p.onSelect(selSet.has(id) ? p.selected.filter((x) => x !== id) : [...p.selected, id]);
  };

  // What happens
  const affected = plan.affectedIds.length;
  const effect = !p.selected.length
    ? tr('pcsViz.emptySelection')
    : !affected
      ? tr('pcsViz.effect.none')
      : kind === 'agent-update' && !p.bundledVersion
        ? tr('pcsViz.effect.agentUpdateUnknown', { list: list(plan.affectedIds) })
        : tr(EFFECT_KEY[kind], { list: list(plan.affectedIds), n: concurrency, version: p.bundledVersion ?? '' });
  const forcedIds = plan.rows.filter((r) => r.forced).map((r) => r.id);
  const refusedIds = policy === 'refuse' ? [...(plan.skipped.occupied ?? []), ...(plan.skipped.reserved ?? [])].sort((a, b) => a - b) : [];
  const cardReasons = new Set<SkipReason>(['repair']);
  if (policy === 'refuse') cardReasons.add('occupied').add('reserved');
  if (policy === 'interrupt') cardReasons.add('occupied');
  const skipLines = SKIP_REASONS.filter((r) => !cardReasons.has(r) && plan.skipped[r]?.length);
  const showRepair = REPAIR_SKIPS[kind] && plan.repairIds.length > 0;
  const needsPin = isDirectKind(kind) && plan.targetIds.length > 0 && p.needsOwnerPin(kind, plan.targetIds, plan.force);
  const canConfirm = (kind === 'agent-update' ? plan.targetIds.length : affected) > 0;
  const danger = plan.interruptIds.length > 0 || (isDirectKind(kind) && !!ACTIONS[kind].danger);

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal pcs-act-modal" role="dialog" aria-modal="true" aria-label={tr('pcsViz.title', { action: label })}>
        <div className="modal-head">
          <span className="pcs-act-dot" style={kStyle(tone)} />
          <h3>{tr('pcsViz.title', { action: label })}</h3>
          <span className="spacer" />
          <button className="icon-btn" onClick={onClose} aria-label={tr('common.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="pcs-act-body">
          <section className="viz-card pcs-act-hall">
            <div className="pcs-act-hall-head">
              <span className="viz-card-title">{tr('pcsViz.hallTitle')}</span>
              <span className="dim">{tr('pcsViz.hallHint')}</span>
            </div>
            <div className="pcs-act-chips">
              {chips.map((c) => (
                <button key={c.key} type="button" className={`viz-chip${c.ids.length && same(c.ids) ? ' active' : ''}`} disabled={!c.ids.length} onClick={() => p.onSelect(c.ids)}>
                  {c.label}
                </button>
              ))}
              {plan.skippedIds.length > 0 && affected > 0 && (
                <button type="button" className="viz-chip" onClick={() => p.onSelect(plan.affectedIds)}>
                  {tr('pcsViz.chip.affectedOnly')}
                </button>
              )}
              {p.selected.length > 0 && (
                <button type="button" className="viz-chip" onClick={() => p.onSelect([])}>
                  {tr('pcsViz.chip.clear')}
                </button>
              )}
            </div>
            <HallMini looks={looks} selected={p.selected} onPick={togglePc} layout={layout} maxHeight="56vh" ariaLabel={tr('pcsViz.hallAria')} />
            <HallLegend items={legend} />
            {notOnPlan.length > 0 && <div className="dim pcs-act-note">{tr('pcsViz.notOnPlan', { list: list(notOnPlan) })}</div>}
          </section>

          <div className="pcs-act-side">
            <section className="viz-card">
              <div className="viz-card-cap">{tr('pcsViz.kindsTitle')}</div>
              <div className="pcs-act-kinds" role="radiogroup" aria-label={tr('pcsViz.kindsTitle')}>
                {BULK_KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={k === kind}
                    className={`pcs-act-kind${k === kind ? ' active' : ''}`}
                    style={kStyle(KIND_TONE[k])}
                    onClick={() => pickKind(k)}
                  >
                    <i />
                    <span>{bulkKindLabel(k, tr)}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="viz-card pcs-act-what">
              <div className="viz-card-cap">{tr('pcsViz.whatTitle')}</div>
              <div className="pcs-act-count" style={kStyle(tone)}>
                <b>{affected}</b>
                <div>
                  <div className="pcs-act-effect">{effect}</div>
                  <div className="dim pcs-act-note">{tr('pcsViz.countCaption', { total: p.selected.length })}</div>
                </div>
              </div>

              {policy === 'interrupt' && plan.interruptIds.length > 0 && (
                <div className="viz-risk err">
                  <div className="viz-risk-title">
                    <TriangleAlert size={13} /> {tr('pcsViz.occ.interruptTitle', { list: list(plan.interruptIds) })}
                  </div>
                  <span>{tr(INTERRUPT_KEY[kind] ?? 'pcsViz.occ.interrupt.shutdown')}</span>
                  <div className="viz-actions">
                    <button type="button" className="btn small" onClick={() => setIncludeOccupied(false)}>
                      {tr('pcsViz.occ.skipBtn')}
                    </button>
                  </div>
                </div>
              )}
              {policy === 'interrupt' && !includeOccupied && (plan.skipped.occupied?.length ?? 0) > 0 && (
                <div className="viz-risk ok">
                  <div className="viz-risk-title">
                    <CircleCheck size={13} /> {tr('pcsViz.occ.skippedTitle', { list: list(plan.skipped.occupied ?? []) })}
                  </div>
                  <div className="viz-actions">
                    <button type="button" className="btn small" onClick={() => setIncludeOccupied(true)}>
                      {tr('pcsViz.occ.includeBtn')}
                    </button>
                  </div>
                </div>
              )}
              {policy === 'refuse' && refusedIds.length > 0 && (
                <div className="viz-risk warn">
                  <div className="viz-risk-title">
                    <TriangleAlert size={13} /> {tr('pcsViz.occ.skippedTitle', { list: list(refusedIds) })}
                  </div>
                  <span>{tr('pcsViz.occ.refusedText')}</span>
                  <div className="viz-actions">
                    <button type="button" className="btn small" onClick={() => setIncludeOccupied(true)}>
                      {tr('pcsViz.occ.forceBtn')}
                    </button>
                  </div>
                </div>
              )}
              {policy === 'refuse' && forcedIds.length > 0 && (
                <div className="viz-risk err">
                  <div className="viz-risk-title">
                    <TriangleAlert size={13} /> {tr('pcsViz.occ.forcedTitle', { list: list(forcedIds) })}
                  </div>
                  <span>{tr(FORCED_KEY[kind] ?? 'pcsViz.occ.forced.test')}</span>
                  <div className="viz-actions">
                    <button type="button" className="btn small" onClick={() => setIncludeOccupied(false)}>
                      {tr('pcsViz.occ.unforceBtn')}
                    </button>
                  </div>
                </div>
              )}
              {policy === 'requeue' && plan.laterIds.length > 0 && (
                <div className="viz-risk warn">
                  <span>{tr('pcsViz.occ.requeue', { list: list(plan.laterIds) })}</span>
                </div>
              )}
              {plan.jobStopIds.length > 0 && (
                <div className="viz-risk warn">
                  <span>{tr('pcsViz.jobStop', { list: list(plan.jobStopIds) })}</span>
                </div>
              )}
              {kind === 'test' && affected > concurrency && (
                <div className="viz-risk warn">
                  <span>{tr('pcsViz.parallel', { count: affected, n: concurrency })}</span>
                </div>
              )}
              {showRepair && (
                <div className="viz-risk">
                  <div className="viz-risk-title">
                    <Wrench size={13} /> {tr('pcsViz.repairTitle', { list: list(plan.repairIds) })}
                  </div>
                  <span>{includeRepair ? tr('pcsViz.repairIncluded') : tr('pcsViz.repairSkipped')}</span>
                  <div className="viz-actions">
                    <button type="button" className="btn small" onClick={() => setIncludeRepair((v) => !v)}>
                      {includeRepair ? tr('pcsViz.repairExcludeBtn') : tr('pcsViz.repairIncludeBtn')}
                    </button>
                  </div>
                </div>
              )}
              {skipLines.length > 0 && (
                <ul className="pcs-act-skips">
                  {skipLines.map((r) => (
                    <li key={r}>{tr('pcsViz.skippedLine', { reason: tr(SKIP_KEY[r]), list: list(plan.skipped[r] ?? []) })}</li>
                  ))}
                </ul>
              )}

              <dl className="pcs-act-facts">
                <dt>{tr('pcsViz.fact.eta')}</dt>
                <dd>{etaText(eta, kind, tr)}</dd>
                <dt>{tr('pcsViz.fact.tv')}</dt>
                <dd>{tr(TV_KEY[kind])}</dd>
                <dt>{tr('pcsViz.fact.undo')}</dt>
                <dd>{tr(UNDO_KEY[kind])}</dd>
              </dl>
              {kind === 'queue' && <div className="dim pcs-act-note">{tr('pcsViz.nextHint.queue')}</div>}
              {kind === 'agent-update' && <div className="dim pcs-act-note">{tr('pcsViz.nextHint.agentUpdate')}</div>}
              {needsPin && (
                <span className="viz-tag warn pcs-act-pin">
                  <KeyRound size={12} /> {tr('pcsViz.pin')}
                </span>
              )}
            </section>
          </div>
        </div>

        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            {tr('common.cancel')}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'danger solid' : 'primary'}`}
            disabled={!canConfirm || p.busy}
            onClick={() => p.onConfirm({ kind, ids: plan.targetIds, force: plan.force })}
          >
            {p.busy && <LoaderCircle size={14} className="spin" />}{' '}
            {isDirectKind(kind) ? tr('pcsViz.confirm', { action: label, count: plan.targetIds.length }) : tr('pcsViz.next', { count: plan.targetIds.length })}
          </button>
        </div>
      </div>
    </div>
  );
}
