import { Activity, Ban, CircleCheck, CircleDashed, CircleStop, CircleX, Copy, FileArchive, LoaderCircle, Lock, Play, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import {
  deriveDisplayStatus,
  diskLevel,
  formatGb,
  type AppSettings,
  type PcRecord,
  type PcRuntime,
  type StepStatus,
} from '@vade/protocol';
import type { PcAction, UiLogLine } from '../shared/api';
import { api, errorText } from './api';
import { APP_STATUS, appStatusLabel, fmtDateTime, occupancyOf, occupancyText, resultLabel, STEP_ICON_CLASS, stepTitle } from './format';
import { useI18n } from './i18n';
import { ConfirmDialog, StatusBadge, Switch, useToast } from './ui';

const STEP_ICON: Record<StepStatus, ReactElement> = {
  pending: <CircleDashed size={15} />,
  running: <LoaderCircle size={15} className="spin" />,
  ok: <CircleCheck size={15} />,
  skipped: <CircleDashed size={15} />,
  error: <CircleX size={15} />,
};

interface Props {
  pc: PcRecord;
  rt: PcRuntime | undefined;
  settings: AppSettings;
  onSettingsSaved: (s: AppSettings) => void;
  onClose: () => void;
  onAction: (action: PcAction, ids: number[]) => void;
  onDiag: (id: number) => void;
}

function timeOf(ts: string, locale = 'uk-UA'): string {
  return new Date(ts).toLocaleTimeString(locale);
}

export function LogDrawer({ pc, rt, settings, onSettingsSaved, onClose, onAction, onDiag }: Props) {
  const { t, locale } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const [lines, setLines] = useState<UiLogLine[]>([]);
  const [showSteam, setShowSteam] = useState(true);
  const [follow, setFollow] = useState(true);
  const [confirmSenet, setConfirmSenet] = useState(false);
  const [ignoringApp, setIgnoringApp] = useState<number | null>(null);
  const [exportingDiag, setExportingDiag] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let alive = true;
    setLines([]);
    void api.getLogs(pc.id).then((l) => alive && setLines(l));
    const off = api.onLogs((batches) => {
      const mine = batches.filter((b) => b.pcId === pc.id).flatMap((b) => b.lines);
      if (mine.length) setLines((prev) => [...prev, ...mine].slice(-2000));
    });
    return () => {
      alive = false;
      off();
    };
  }, [pc.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmSenet) return;
      if (document.querySelector('[role="dialog"], .backdrop')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, confirmSenet]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (e.button !== 0 || confirmSenet) return;
      const target = e.target as Element | null;
      if (!target) return;
      if (drawerRef.current?.contains(target)) return;
      if (target.closest('.backdrop, [role="dialog"], .menu, .map-menu, .toasts, [data-keep-drawer]')) return;
      onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [onClose, confirmSenet]);

  const shown = showSteam ? lines : lines.filter((l) => l.level !== 'steam');
  useLayoutEffect(() => {
    if (follow && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [shown.length, follow]);

  const online = rt?.link === 'online';
  const job = rt?.status?.job ?? null;
  const shownJob = job ?? rt?.status?.lastJob ?? null;

  const occ = occupancyOf(rt);
  const presence = online ? rt?.status?.presence : null;

  /** Teaches the detector what the SENET login screen looks like, from what is on this PC right now. */
  const markSenetLock = async () => {
    if (!presence?.foreground) return;
    const next = structuredClone(settings);
    const d = next.detector;
    const add = (list: string[], v: string) => (v && !list.some((x) => x.toLowerCase() === v.toLowerCase()) ? [...list, v] : list);
    d.senetProcesses = add(d.senetProcesses, presence.foreground);
    d.senetLockTitles = add(d.senetLockTitles, presence.foregroundTitle.trim());
    try {
      onSettingsSaved(await api.saveSettings(next));
      const trimmedTitle = presence.foregroundTitle.trim();
      toast(
        'ok',
        trimmedTitle
          ? tr('pcui.log.senetSavedWithTitleToast', { process: presence.foreground, title: trimmedTitle })
          : tr('pcui.log.senetSavedToast', { process: presence.foreground }),
      );
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const addToIgnore = async (appId: number, name?: string) => {
    if (settings.maintenance.update.ignoreAppIds.includes(appId)) return;
    setIgnoringApp(appId);
    try {
      const next = structuredClone(settings);
      next.maintenance.update.ignoreAppIds = [...next.maintenance.update.ignoreAppIds, appId];
      onSettingsSaved(await api.saveSettings(next));
      const appLabel = name ? `${appId} (${name})` : String(appId);
      toast('ok', tr('pcui.log.ignoredAppToast', { app: appLabel }));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setIgnoringApp(null);
    }
  };

  const copy = async () => {
    const text = shown.map((l) => `[${new Date(l.ts).toLocaleString(locale)}] ${l.level.toUpperCase()} ${l.msg}`).join('\n');
    await navigator.clipboard.writeText(text);
    toast('ok', t('log.copied', { count: shown.length }));
  };

  const exportZip = async () => {
    setExportingDiag(true);
    try {
      const r = await api.exportDiagnosticsZip(pc.id);
      if (r.ok) toast('ok', `ZIP: ${r.path}`);
      else if (r.error) toast('error', r.error);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setExportingDiag(false);
    }
  };

  return (
    <aside className="drawer" ref={drawerRef}>
      <div className="drawer-head">
        <div className="drawer-head-top">
          <h2>{t('log.title', { id: pc.id })}</h2>
          <StatusBadge status={deriveDisplayStatus(rt)} />
          <span className="host" title={rt?.info?.hostname ?? pc.ip}>
            {rt?.info?.hostname ?? pc.ip}
          </span>
          <button type="button" className="icon-btn drawer-close" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        <div className="drawer-actions">
          <button type="button" className="btn small" disabled={!online} onClick={() => onDiag(pc.id)} title={t('log.quickDiag')}>
            <Activity size={14} /> {t('log.quickDiag')}
          </button>
          <button type="button" className="btn small" disabled={exportingDiag} onClick={() => void exportZip()} title={t('log.exportZip')}>
            {exportingDiag ? <LoaderCircle size={14} className="spin" /> : <FileArchive size={14} />} ZIP
          </button>
          <button type="button" className="btn small" disabled={!online || !!job} onClick={() => onAction('test', [pc.id])}>
            <Play size={14} /> {t('log.maintenance')}
          </button>
          <button type="button" className="btn small" disabled={!job} onClick={() => onAction('cancel', [pc.id])}>
            <CircleStop size={14} /> {t('common.cancel')}
          </button>
        </div>
      </div>
      <div className="drawer-body">
        {occ && (
          <div className="occ-box">
            <div className="row">
              <span className={`occ occ-${occ}`}>{t(`occ.${occ}`)}</span>
              <span>{occupancyText(rt, tr)}</span>
            </div>
            {presence && (
              <div className="row dim" style={{ fontSize: 12 }}>
                {presence.locked && (
                  <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <Lock size={12} /> {tr('pcui.log.windowsLocked')} ·
                  </span>
                )}
                <span>
                  {tr('pcui.log.activeWindow')} <span className="mono">{presence.foreground || '—'}</span>
                  {presence.foregroundTitle ? ` «${presence.foregroundTitle}»` : ''}
                </span>
                {presence.foreground && !settings.detector.senetProcesses.some((s) => s.toLowerCase() === presence.foreground.toLowerCase()) && (
                  <button className="btn small ghost" title={tr('pcui.log.senetBtnTitle')} onClick={() => setConfirmSenet(true)}>
                    {tr('pcui.log.senetBtn')}
                  </button>
                )}
              </div>
            )}
            {online && rt?.status?.disks && rt.status.disks.length > 0 && (
              <div className="row" style={{ fontSize: 12 }}>
                <span className="dim">{tr('pcui.log.disks')}</span>
                <span className="disks">
                  {rt.status.disks.map((d) => (
                    <span key={d.drive} className={`disk ${diskLevel(d.freeBytes, settings.alerts)}`}>
                      {tr('pcui.log.diskFreeOfTotal', { drive: d.drive, free: formatGb(d.freeBytes), total: formatGb(d.totalBytes) })}
                    </span>
                  ))}
                </span>
              </div>
            )}
            {rt?.status?.lastQuickClean && (
              <div className="row dim" style={{ fontSize: 12 }}>
                {tr('pcui.log.lastQuickClean', {
                  trigger: tr(rt.status.lastQuickClean.trigger === 'auto' ? 'pcui.log.triggerAuto' : 'pcui.log.triggerManual'),
                  time: fmtDateTime(rt.status.lastQuickClean.at, locale, t('common.todayTime')),
                })}{' '}
                {rt.status.lastQuickClean.summary}
              </div>
            )}
          </div>
        )}
        {shownJob && (
          <div className="job-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong>{tr(job ? 'pcui.log.currentJob' : 'pcui.log.lastJob')}</strong>
              <span className="dim" style={{ fontSize: 12 }}>
                {fmtDateTime(shownJob.startedAt, locale, t('common.todayTime'))}
                {shownJob.finishedAt ? ` → ${fmtDateTime(shownJob.finishedAt, locale, t('common.todayTime'))}` : ''}
              </span>
              <span className="spacer" />
              {shownJob.result && <span className={shownJob.result === 'ok' ? 's-ok' : 's-error'}>{resultLabel(shownJob.result, tr)}</span>}
            </div>
            <ul className="steps">
              {shownJob.steps.map((s) => (
                <li key={s.id} className={STEP_ICON_CLASS[s.status]}>
                  {STEP_ICON[s.status]}
                  <span style={{ color: 'var(--text)' }}>{stepTitle(s.id, tr)}</span>
                  {s.note && <span className="note">{s.note}</span>}
                </li>
              ))}
            </ul>
            {shownJob.progress && (
              <div style={{ marginTop: 10 }}>
                <div className="dim" style={{ fontSize: 12, marginBottom: 4 }}>
                  {shownJob.progress.appId}: {shownJob.progress.phase} {shownJob.progress.pct.toFixed(1)}%
                </div>
                <div className="progress">
                  <i style={{ width: `${shownJob.progress.pct}%` }} />
                </div>
              </div>
            )}
            {shownJob.apps.length > 0 && (
              <table className="apps">
                <thead>
                  <tr>
                    <th>AppID</th>
                    <th>{tr('pcui.log.colGame')}</th>
                    <th>{tr('pcui.log.colStatus')}</th>
                    <th>{tr('pcui.log.colLibrary')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shownJob.apps.map((a) => {
                    const canIgnore = a.status === 'error' || a.status === 'skipped_no_subscription';
                    const alreadyIgnored = settings.maintenance.update.ignoreAppIds.includes(a.appId);
                    return (
                      <tr key={`${a.library}:${a.appId}`}>
                        <td className="mono">{a.appId}</td>
                        <td>{a.name ?? '—'}</td>
                        <td className={APP_STATUS[a.status].cls} title={a.message}>
                          <div className="app-status-row">
                            <span>{appStatusLabel(a.status, tr)}</span>
                            {canIgnore &&
                              (alreadyIgnored ? (
                                <span className="ignore-tag">{tr('pcui.log.inIgnore')}</span>
                              ) : (
                                <button
                                  type="button"
                                  className="ignore-btn"
                                  disabled={ignoringApp === a.appId}
                                  title={tr('pcui.log.addIgnoreTitle', { appId: a.appId })}
                                  onClick={() => void addToIgnore(a.appId, a.name)}
                                >
                                  <Ban size={11} /> {tr('pcui.log.addIgnoreBtn')}
                                </button>
                              ))}
                          </div>
                          {a.message && a.status !== 'ok' && <div className="dim">{a.message}</div>}
                        </td>
                        <td className="dim mono">{a.library}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
        <div className="log-tools">
          <strong>{t('log.logTitle')}</strong>
          <span className="dim">{shown.length}</span>
          <span className="spacer" />
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <Switch on={showSteam} onChange={setShowSteam} label={t('log.steamcmd')} /> {t('log.steamcmd')}
          </label>
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <Switch on={follow} onChange={setFollow} label={t('log.follow')} /> {t('log.follow')}
          </label>
          <button className="icon-btn" title={t('log.copy')} onClick={() => void copy()}>
            <Copy size={14} />
          </button>
        </div>
        <div className="log" ref={logRef}>
          {shown.length === 0 && <div className="dim">{t('log.empty')}</div>}
          {shown.map((l, i) => (
            <div key={i} className={l.admin ? 'l-admin' : `l-${l.level}`}>
              <span className="ts">{timeOf(l.ts, locale)}</span>
              {l.admin ? `${tr('pcui.log.adminTag')} ` : ''}
              {l.msg}
            </div>
          ))}
        </div>
      </div>
      {confirmSenet && presence && (
        <ConfirmDialog
          title={tr('pcui.log.senetModalTitle')}
          text={
            <>
              <p style={{ marginTop: 0 }}>
                {presence.foregroundTitle.trim()
                  ? tr('pcui.log.senetModalIntroWithTitle', { process: presence.foreground, title: presence.foregroundTitle.trim() })
                  : tr('pcui.log.senetModalIntro', { process: presence.foreground })}
              </p>
              <p>{tr('pcui.log.senetModalWarn')}</p>
            </>
          }
          confirmLabel={tr('pcui.log.senetModalConfirm')}
          onConfirm={() => void markSenetLock()}
          onClose={() => setConfirmSenet(false)}
        />
      )}
    </aside>
  );
}
