import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import type { AppSettings, AuditEntry, JobHistoryEntry, PcRuntime } from '@vade/protocol';
import type { QueueRunStatus, UiLogLine } from '../../shared/api';
import { api } from '../api';
import type { HistoryView } from '../HistoryView';
import { useI18n } from '../i18n';
import { useRole } from '../role';
import { historyReport } from './historyModel';
import { HistoryScreen } from './historyParts';
import { EasyNote } from './kit';
import './history.css';

/** Was the night fine, what went wrong, and who changed what. Only reads; exports, filters and raw logs live in the detailed view. */
export function HistorySimple({ pcs }: ComponentProps<typeof HistoryView>) {
  const { t } = useI18n();
  const { state: role } = useRole();
  /** null: still loading, false: could not be read. An unread history must never look like an empty one. */
  const [entries, setEntries] = useState<JobHistoryEntry[] | null | false>(null);
  const [audit, setAudit] = useState<AuditEntry[] | null | false>(null);
  const [settings, setSettings] = useState<AppSettings | null | undefined>();
  const [runtimes, setRuntimes] = useState<PcRuntime[]>([]);
  const [queue, setQueue] = useState<QueueRunStatus | null>(null);
  const [logs, setLogs] = useState<Record<number, UiLogLine[]>>({});
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let alive = true;
    const first = <T,>(p: Promise<T>, ok: (v: T) => void, bad: () => void) => void p.then((v) => alive && ok(v)).catch(() => alive && bad());
    first(api.listHistory(), setEntries, () => setEntries(false));
    first(api.listAudit(), setAudit, () => setAudit(false));
    first(api.getSettings(), setSettings, () => setSettings(null));
    const offHistory = api.onHistoryChanged(setEntries);
    const offAudit = api.onAuditChanged(setAudit);
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      alive = false;
      offHistory();
      offAudit();
      clearInterval(timer);
    };
  }, []);

  // What the PCs do right now and their newest full result; once a minute is often enough for a report.
  useEffect(() => {
    let alive = true;
    void api.getRuntimes().then((list) => alive && setRuntimes(list)).catch(() => undefined);
    void api.getQueueStatus().then((q) => alive && setQueue(q)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [entries, now]);

  const report = useMemo(() => (entries && settings !== undefined ? historyReport({ entries, pcs, settings, runtimes, queue, logs, now }) : null), [entries, pcs, settings, runtimes, queue, logs, now]);

  // The logs of the PCs that left no result may tell why. Asked again whenever one more PC gives up waiting.
  const missing = [...new Set(report?.days.flatMap((d) => d.missing))].sort((a, b) => a - b).join(',');
  const waiting = report?.days.at(-1)?.pending.join(',') ?? '';
  useEffect(() => {
    if (!missing) return;
    let alive = true;
    const ids = missing.split(',').map(Number);
    void Promise.all(ids.map((id) => api.getLogs(id).then((lines) => [id, lines] as const).catch(() => [id, []] as const))).then((pairs) => alive && setLogs(Object.fromEntries(pairs)));
    return () => {
      alive = false;
    };
  }, [missing, waiting]);

  if (entries === false || audit === false)
    return (
      <div className="page ez-stack">
        <EasyNote tone="warn">{t('ez.history.failed')}</EasyNote>
      </div>
    );
  if (!report || !entries || !audit) return <div className="empty">{t('app.loading')}</div>;
  return <HistoryScreen report={report} entries={entries} pcs={pcs} now={now} audit={audit} pin={role.pinEnabled} />;
}
