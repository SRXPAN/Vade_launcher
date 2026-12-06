import { FolderOpen, Layers, LoaderCircle, PackageOpen, ShieldCheck, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { orderQueue, type AppSettings, type PcRecord, type PcRuntime } from '@vade/protocol';
import type { AgentSource, QueueCountsUi } from '../shared/api';
import { api, errorText } from './api';
import { afterActionTitle } from './format';
import { useI18n } from './i18n';
import { Modal, useToast } from './ui';

/* ------------------------------------------------------------------ */
/* Progress bar shown above the grid while a queue / rollout runs      */
/* ------------------------------------------------------------------ */

export function RunBar(props: { title: string; active: boolean; counts: QueueCountsUi; onCancel: () => void; onDismiss: () => void }) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const c = props.counts;
  return (
    <div className="runbar">
      {props.active ? <LoaderCircle size={16} className="spin" color="var(--accent)" /> : <Layers size={16} color="var(--text-3)" />}
      <strong>{props.title}</strong>
      <div className="counts">
        <span>
          {tr('pcui.runBar.running')} <b>{c.running}</b>
        </span>
        <span>
          {tr('pcui.runBar.queued')} <b>{c.queued}</b>
        </span>
        <span className="s-ok">
          {tr('pcui.runBar.done')} <b>{c.done}</b>
        </span>
        {c.failed > 0 && (
          <span className="s-error">
            {tr('pcui.runBar.failed')} <b>{c.failed}</b>
          </span>
        )}
        {c.skipped > 0 && (
          <span className="dim">
            {tr('pcui.runBar.skipped')} <b>{c.skipped}</b>
          </span>
        )}
        {c.cancelled > 0 && (
          <span className="dim">
            {tr('pcui.runBar.cancelled')} <b>{c.cancelled}</b>
          </span>
        )}
      </div>
      <span className="spacer" />
      {props.active ? (
        <button className="btn small" onClick={props.onCancel}>
          {t('common.cancel')}
        </button>
      ) : (
        <button className="icon-btn" title={tr('pcui.runBar.dismiss')} onClick={props.onDismiss}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Update agent dialog                                                 */
/* ------------------------------------------------------------------ */

export function AgentUpdateDialog({ pcIds, runtimes, onClose }: { pcIds: number[]; runtimes: Record<number, PcRuntime>; onClose: () => void }) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const [bundled, setBundled] = useState<AgentSource | null | undefined>(undefined);
  const [picked, setPicked] = useState<AgentSource | null>(null);
  const [useFile, setUseFile] = useState(false);
  const [includeSame, setIncludeSame] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.getBundledAgent().then(setBundled);
  }, []);

  const source = useFile ? picked : bundled ?? null;
  const rows = pcIds.map((id) => {
    const rt = runtimes[id];
    const online = rt?.link === 'online';
    const v = rt?.info?.version;
    const willUpdate = online && !!source && (includeSame || v !== source.version);
    return { id, online, v, willUpdate };
  });
  const count = rows.filter((r) => r.willUpdate).length;

  const pick = async () => {
    setError(null);
    try {
      const s = await api.pickAgentFile();
      if (s) {
        setPicked(s);
        setUseFile(true);
      }
    } catch (e) {
      setError(errorText(e));
    }
  };

  const start = async () => {
    if (!source) return;
    setBusy(true);
    setError(null);
    const r = await api.startAgentUpdate({ pcIds: rows.filter((x) => x.online).map((x) => x.id), source: useFile ? source.path : 'bundled', includeSameVersion: includeSame });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? tr('pcui.errorFallback'));
    toast('info', tr('pcui.agentUpdate.startedToast', { version: source.version }));
    onClose();
  };

  const describe = (s: AgentSource) =>
    tr('pcui.agentUpdate.sourceDesc', {
      version: s.version,
      mb: (s.size / 1024 / 1024).toFixed(1),
      sha: s.sha256.slice(0, 12),
    });

  return (
    <Modal
      title={tr('pcui.agentUpdate.title')}
      icon={<PackageOpen size={18} color="var(--accent)" />}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" disabled={busy || !source || count === 0} onClick={() => void start()}>
            {busy && <LoaderCircle size={15} className="spin" />} {tr('pcui.agentUpdate.updateBtn', { count })}
          </button>
        </>
      }
    >
      {error && <div className="errors">{error}</div>}
      <div className="radio-row" style={{ flexDirection: 'column', gap: 8 }}>
        <label>
          <input type="radio" checked={!useFile} onChange={() => setUseFile(false)} disabled={!bundled} /> {tr('pcui.agentUpdate.bundledLabel')}{' '}
          {bundled === undefined ? '…' : bundled ? <span className="mono">{describe(bundled)}</span> : <span className="dim">{tr('pcui.agentUpdate.bundledMissing')}</span>}
        </label>
        <label>
          <input type="radio" checked={useFile} onChange={() => (picked ? setUseFile(true) : void pick())} /> {tr('pcui.agentUpdate.otherFileLabel')}{' '}
          {picked ? <span className="mono">{describe(picked)}</span> : <span className="dim">{tr('pcui.agentUpdate.noFile')}</span>}
          <button className="btn small" style={{ marginLeft: 8 }} onClick={() => void pick()}>
            <FolderOpen size={14} /> {tr('pcui.agentUpdate.pickBtn')}
          </button>
        </label>
        <label>
          <input type="checkbox" checked={includeSame} onChange={(e) => setIncludeSame(e.target.checked)} /> {tr('pcui.agentUpdate.includeSame')}
        </label>
      </div>
      <div className="notice" style={{ margin: '12px 0' }}>
        <ShieldCheck size={16} />
        <span>{tr('pcui.agentUpdate.notice')}</span>
      </div>
      <table className="scan">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={{ width: 70 }}>{t('common.pcNum', { id: r.id })}</td>
              <td className="mono">{r.v ? `v${r.v}` : '—'}</td>
              <td>
                {!r.online ? (
                  <span className="dim">{tr('pcui.agentUpdate.offlineSkip')}</span>
                ) : r.willUpdate ? (
                  <span className="s-running">
                    {source ? tr('pcui.agentUpdate.willUpdateTo', { version: source.version }) : tr('pcui.agentUpdate.willUpdate')}
                  </span>
                ) : (
                  <span className="dim">{tr('pcui.agentUpdate.upToDate')}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Queue maintenance dialog                                            */
/* ------------------------------------------------------------------ */

export function QueueDialog({ pcIds, pcs, settings, onClose }: { pcIds: number[]; pcs: PcRecord[]; settings: AppSettings; onClose: () => void }) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const [keepOn, setKeepOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const order = useMemo(
    () => orderQueue(pcs.filter((p) => pcIds.includes(p.id)), settings.schedule.zoneOrder),
    [pcs, pcIds, settings.schedule.zoneOrder],
  );
  const n = settings.schedule.maxConcurrentUpdates;

  const start = async () => {
    setBusy(true);
    const r = await api.startQueue({ pcIds: order.map((p) => p.id), mode: keepOn ? 'test' : 'manual' });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? tr('pcui.errorFallback'));
    toast('info', tr('pcui.queueDialog.startedToast', { count: order.length, concurrency: n }));
    onClose();
  };

  return (
    <Modal
      title={tr('pcui.queueDialog.title', { count: order.length })}
      icon={<Layers size={18} color="var(--accent)" />}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" disabled={busy || order.length === 0} onClick={() => void start()}>
            {tr('pcui.queueDialog.startBtn')}
          </button>
        </>
      }
    >
      {error && <div className="errors">{error}</div>}
      <p className="muted" style={{ marginTop: 0 }}>
        {tr('pcui.queueDialog.desc', { n })}
      </p>
      <div className="radio-row" style={{ marginBottom: 12 }}>
        <label>
          <input type="radio" checked={keepOn} onChange={() => setKeepOn(true)} /> {tr('pcui.queueDialog.keepOn')}
        </label>
        <label>
          <input type="radio" checked={!keepOn} onChange={() => setKeepOn(false)} />{' '}
          {tr('pcui.queueDialog.afterAction', { action: afterActionTitle(settings.maintenance.after.action, tr) })}
        </label>
      </div>
      <div className="hint">{tr('pcui.queueDialog.order', { list: order.map((p) => `#${p.id}`).join(' → ') || '—' })}</div>
    </Modal>
  );
}
