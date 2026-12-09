/**
 * Visual v2, PCs screen, variant B «execution wave»: while a maintenance queue, an agent rollout or a bulk command
 * sent from the preview runs, the hall plan shows which step every PC is on, so the admin sees the wave move.
 * Replaces the old progress bar above the cards / map and keeps its controls (cancel, dismiss).
 */
import { ChevronDown, ChevronUp, Layers, LoaderCircle, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PcRecord, PcRuntime } from '@vade/protocol';
import type { AgentUpdateStatus, QueueRunStatus } from '../../shared/api';
import { api } from '../api';
import { actionLabel, stepTitle } from '../format';
import { useI18n } from '../i18n';
import { useNow } from '../ui';
import { HALL_TONE_COLOR, HallMini, type HallPcLook, type HallTone } from './HallMini';
import {
  agentUpdateWave,
  formatDuration,
  formatIdList,
  jobStats,
  queueWave,
  trackedWave,
  WAVE_STEPS,
  type EtaKind,
  type JobStats,
  type TrackedRun,
  type WaveNote,
  type WavePc,
  type WaveState,
  type WaveStep,
} from './pcsPlan';
import './pcs.css';

type Tr = (k: string, p?: Record<string, string | number>) => string;

export const STEP_TONE: Record<WaveStep, HallTone> = {
  waiting: 'muted',
  waking: 'violet',
  starting: 'accent',
  cleaning: 'accent',
  updating: 'warn',
  powering: 'warn',
  restarting: 'violet',
  done: 'ok',
  error: 'err',
  skipped: 'muted',
  cancelled: 'muted',
};

const STEP_KEY: Record<WaveStep, string> = {
  waiting: 'pcsViz.step.waiting',
  waking: 'pcsViz.step.waking',
  starting: 'pcsViz.step.starting',
  cleaning: 'pcsViz.step.cleaning',
  updating: 'pcsViz.step.updating',
  powering: 'pcsViz.step.powering',
  restarting: 'pcsViz.step.restarting',
  done: 'pcsViz.step.done',
  error: 'pcsViz.step.error',
  skipped: 'pcsViz.step.skipped',
  cancelled: 'pcsViz.step.cancelled',
};

const NOTE_KEY: Record<WaveNote, string> = {
  timeoutWake: 'pcsViz.note.timeoutWake',
  timeoutPower: 'pcsViz.note.timeoutPower',
  timeoutRestart: 'pcsViz.note.timeoutRestart',
  lost: 'pcsViz.note.lost',
  sendFailed: 'pcsViz.note.sendFailed',
  jobErrors: 'pcsViz.note.jobErrors',
};

const ETA_KEY: Record<EtaKind, string> = {
  pace: 'pcsViz.wave.etaPace',
  history: 'pcsViz.wave.etaHistory',
  estimate: 'pcsViz.wave.etaEstimate',
};

const COLLAPSE_KEY = 'vade.pcsWaveCollapsed';

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function noteText(w: WavePc, tr: Tr): string {
  if (w.note) return tr(NOTE_KEY[w.note], { count: w.errors ?? 0 });
  return w.message ?? '';
}

function stepBadge(w: WavePc, tr: Tr): string | undefined {
  if (w.step === 'updating' && w.pct != null) return `${w.pct}%`;
  if (w.step === 'done') return '✓';
  if (w.step === 'error') return '!';
  if (w.step === 'waking') return tr('pcsViz.wave.badgeWake');
  if (w.step === 'restarting') return '↻';
  return undefined;
}

interface PanelProps {
  title: string;
  wave: WaveState;
  pcs: PcRecord[];
  nowMs: number;
  showEta: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onCancel?: () => void;
  onDismiss: () => void;
  onRetry?: (ids: number[]) => void;
  tr: Tr;
}

function WavePanel({ title, wave, pcs, nowMs, showEta, collapsed, onToggle, onCancel, onDismiss, onRetry, tr }: PanelProps) {
  const looks: Record<number, HallPcLook> = {};
  for (const pc of pcs) looks[pc.id] = { tone: 'muted', dim: true };
  for (const w of wave.pcs) {
    const tone = STEP_TONE[w.step];
    const parts = [tr('pcsViz.pcTitle', { id: w.id }), tr(STEP_KEY[w.step])];
    if (w.pct != null) parts.push(`${w.pct}%`);
    if (w.stepId) parts.push(stepTitle(w.stepId, tr));
    const note = noteText(w, tr);
    if (note) parts.push(note);
    looks[w.id] = {
      tone,
      badge: stepBadge(w, tr),
      badgeTone: tone,
      dashed: w.step === 'skipped' || w.step === 'cancelled',
      title: parts.join(' · '),
    };
  }
  const shown = WAVE_STEPS.filter((s) => wave.counts[s] > 0);
  const errors = wave.pcs.filter((w) => w.step === 'error');
  const etaMin = wave.etaSec != null ? Math.max(1, Math.round(wave.etaSec / 60)) : null;

  return (
    <section className="viz-card pcs-wave" aria-label={title}>
      <div className="pcs-wave-head">
        {wave.active ? <LoaderCircle size={16} className="spin" color="var(--accent)" /> : <Layers size={16} color="var(--text-3)" />}
        <strong>{title}</strong>
        <span className="dim">
          {wave.active ? tr('pcsViz.wave.elapsed', { time: formatDuration((nowMs - wave.startedAtMs) / 1000) }) : tr('pcsViz.wave.finished')}
        </span>
        <span className="pcs-wave-progress">{tr('pcsViz.wave.progress', { finished: wave.finished, total: wave.total })}</span>
        {wave.active && showEta && (
          <span className="dim">{etaMin != null && wave.etaKind ? tr(ETA_KEY[wave.etaKind], { min: etaMin }) : tr('pcsViz.wave.etaUnknown')}</span>
        )}
        <span className="spacer" />
        <button type="button" className="btn small ghost" onClick={onToggle} aria-expanded={!collapsed}>
          {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />} {collapsed ? tr('pcsViz.wave.expand') : tr('pcsViz.wave.collapse')}
        </button>
        {wave.active && onCancel && (
          <button type="button" className="btn small" onClick={onCancel}>
            {tr('common.cancel')}
          </button>
        )}
        {(!wave.active || !onCancel) && (
          <button type="button" className="icon-btn" title={tr('pcui.runBar.dismiss')} aria-label={tr('pcui.runBar.dismiss')} onClick={onDismiss}>
            <X size={14} />
          </button>
        )}
      </div>
      <div className="pcs-wave-bar" aria-hidden="true">
        {shown.map((s) => (
          <i key={s} style={{ width: `${(wave.counts[s] / Math.max(1, wave.total)) * 100}%`, background: HALL_TONE_COLOR[STEP_TONE[s]] }} />
        ))}
      </div>
      {!collapsed && (
        <div className="pcs-wave-body">
          <div className="pcs-wave-hall">
            <HallMini looks={looks} maxHeight={300} ariaLabel={tr('pcsViz.wave.hallAria')} />
          </div>
          <div className="pcs-wave-side">
            <div className="viz-card-cap">{tr('pcsViz.wave.stepsTitle')}</div>
            <ul className="pcs-wave-steps">
              {shown.map((s) => (
                <li key={s}>
                  <i className={s === 'skipped' || s === 'cancelled' ? 'dashed' : ''} style={{ borderColor: HALL_TONE_COLOR[STEP_TONE[s]], background: s === 'skipped' || s === 'cancelled' ? 'transparent' : HALL_TONE_COLOR[STEP_TONE[s]] }} />
                  <span>{tr(STEP_KEY[s])}</span>
                  <b>{wave.counts[s]}</b>
                  {s === 'updating' && wave.avgPct != null && <span className="dim">{tr('pcsViz.wave.avgPct', { pct: wave.avgPct })}</span>}
                </li>
              ))}
            </ul>
            <div className="viz-card-cap">{tr('pcsViz.wave.attention')}</div>
            {errors.length ? (
              <ul className="pcs-wave-attn">
                {errors.slice(0, 6).map((w) => (
                  <li key={w.id}>
                    <span className="pcs-wave-pc">{tr('pcsViz.pcTitle', { id: w.id })}</span>
                    <span>{noteText(w, tr) || tr('pcsViz.step.error')}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="dim pcs-act-note">{tr('pcsViz.wave.allGood')}</div>
            )}
            {errors.length > 6 && <div className="dim pcs-act-note">{tr('pcsViz.wave.more', { list: formatIdList(errors.slice(6).map((w) => w.id)) })}</div>}
            {onRetry && !wave.active && errors.length > 0 && (
              <button type="button" className="btn small primary pcs-wave-retry" onClick={() => onRetry(errors.map((w) => w.id))}>
                <RotateCcw size={14} /> {tr('pcsViz.wave.retry', { count: errors.length })}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export type WaveSource = 'queue' | 'agent' | 'tracked';

interface Props {
  /** Gaming PCs */
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  queueStatus: QueueRunStatus | null;
  updateStatus: AgentUpdateStatus | null;
  tracked: TrackedRun | null;
  /** Dismissed runs: "q:<startedAt>" / "u:<startedAt>" (same keys as before) */
  dismissed: string[];
  onDismiss: (key: string) => void;
  onDismissTracked: () => void;
  onCancelQueue: () => void;
  onCancelUpdate: () => void;
  /** Opens the confirm step again for the PCs that failed (never runs anything by itself) */
  onRetry: (source: WaveSource, ids: number[]) => void;
}

export function PcsWaves(p: Props) {
  const { t } = useI18n();
  const tr: Tr = (k, params) => t(k as never, params);
  const nowMs = useNow(1000).getTime();
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [stats, setStats] = useState<JobStats>({ medianSec: null, samples: 0 });
  const needStats = !!p.queueStatus?.active || p.tracked?.action === 'test';

  useEffect(() => {
    if (!needStats) return;
    let alive = true;
    api
      .listHistory()
      .then((h) => alive && setStats(jobStats(h)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [needStats]);

  const toggle = () =>
    setCollapsed((v) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, v ? '0' : '1');
      } catch {
        // only a convenience
      }
      return !v;
    });

  const q = p.queueStatus;
  const u = p.updateStatus;
  const run = p.tracked;
  const common = { pcs: p.pcs, nowMs, collapsed, onToggle: toggle, tr };
  return (
    <>
      {q && !p.dismissed.includes(`q:${q.startedAt}`) && (
        <WavePanel
          {...common}
          title={`${tr('pcui.pcs.queueBarTitle', { reason: q.reason, concurrency: q.concurrency })}${q.active ? '' : tr('pcui.pcs.barDoneSuffix')}`}
          wave={queueWave(q, p.runtimes, nowMs, stats)}
          showEta
          onCancel={p.onCancelQueue}
          onDismiss={() => p.onDismiss(`q:${q.startedAt}`)}
          onRetry={(ids) => p.onRetry('queue', ids)}
        />
      )}
      {u && !p.dismissed.includes(`u:${u.startedAt}`) && (
        <WavePanel
          {...common}
          title={`${tr('pcui.pcs.agentUpdateBarTitle', { version: u.version })}${u.active ? '' : tr('pcui.pcs.barDoneSuffix')}`}
          wave={agentUpdateWave(u, p.runtimes, nowMs)}
          showEta
          onCancel={p.onCancelUpdate}
          onDismiss={() => p.onDismiss(`u:${u.startedAt}`)}
          onRetry={(ids) => p.onRetry('agent', ids)}
        />
      )}
      {run && (
        <WavePanel
          {...common}
          title={tr('pcsViz.wave.trackedTitle', { action: actionLabel(run.action, tr), count: run.ids.length })}
          wave={trackedWave(run, p.runtimes, nowMs, stats)}
          showEta={run.action === 'test'}
          onDismiss={p.onDismissTracked}
          onRetry={(ids) => p.onRetry('tracked', ids)}
        />
      )}
    </>
  );
}
