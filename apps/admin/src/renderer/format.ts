import { isPcScheduled, pcRunTime } from '@vade/protocol';
import type {
  AfterAction,
  AppSettings,
  AppUpdateStatus,
  DisplayStatus,
  JobResult,
  Occupancy,
  OccupancyReason,
  PcRecord,
  PcRuntime,
  StepId,
  StepStatus,
} from '@vade/protocol';
import type { PcAction, QueueItemStateUi } from '../shared/api';
import { translate, type I18nKey } from './i18n';

export type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

const defaultTr: TranslateFn = (key, params) => translate('uk', key as never, params);

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  online: 'Online',
  offline: 'Offline',
  sleeping: 'Sleeping',
  cleaning: 'Cleaning',
  updating: 'Updating',
  error: 'Error',
};

export const STATUS_ORDER: DisplayStatus[] = ['online', 'updating', 'cleaning', 'sleeping', 'offline', 'error'];

export interface ActionMeta {
  label: string;
  /** Shown in a confirmation dialog before the action runs */
  confirm?: string;
  danger?: boolean;
}

export const ACTION_LABEL_KEY: Record<PcAction, I18nKey> = {
  wake: 'action.wake',
  test: 'action.test',
  run: 'action.run',
  cancel: 'action.cancel',
  sleep: 'action.sleep',
  hibernate: 'action.hibernate',
  shutdown: 'action.shutdown',
  restart: 'action.restart',
  'cancel-power': 'action.cancelPower',
  'clean-logins': 'action.cleanLogins',
  'sync-time': 'action.syncTime',
};

export const ACTION_CONFIRM_KEY: Partial<Record<PcAction, string>> = {
  test: 'pcui.actionConfirm.test',
  run: 'pcui.actionConfirm.run',
  sleep: 'pcui.actionConfirm.sleep',
  hibernate: 'pcui.actionConfirm.hibernate',
  shutdown: 'pcui.actionConfirm.shutdown',
  restart: 'pcui.actionConfirm.restart',
  'clean-logins': 'pcui.actionConfirm.cleanLogins',
};

export const ACTIONS: Record<PcAction, ActionMeta> = {
  wake: { label: translate('uk', ACTION_LABEL_KEY.wake) },
  test: { label: translate('uk', ACTION_LABEL_KEY.test), confirm: defaultTr(ACTION_CONFIRM_KEY.test!) },
  run: { label: translate('uk', ACTION_LABEL_KEY.run), confirm: defaultTr(ACTION_CONFIRM_KEY.run!) },
  cancel: { label: translate('uk', ACTION_LABEL_KEY.cancel) },
  sleep: { label: translate('uk', ACTION_LABEL_KEY.sleep), confirm: defaultTr(ACTION_CONFIRM_KEY.sleep!) },
  hibernate: { label: translate('uk', ACTION_LABEL_KEY.hibernate), confirm: defaultTr(ACTION_CONFIRM_KEY.hibernate!) },
  shutdown: { label: translate('uk', ACTION_LABEL_KEY.shutdown), confirm: defaultTr(ACTION_CONFIRM_KEY.shutdown!), danger: true },
  restart: { label: translate('uk', ACTION_LABEL_KEY.restart), confirm: defaultTr(ACTION_CONFIRM_KEY.restart!), danger: true },
  'cancel-power': { label: translate('uk', ACTION_LABEL_KEY['cancel-power']) },
  'clean-logins': { label: translate('uk', ACTION_LABEL_KEY['clean-logins']), confirm: defaultTr(ACTION_CONFIRM_KEY['clean-logins']!) },
  'sync-time': { label: translate('uk', ACTION_LABEL_KEY['sync-time']) },
};

export function actionLabel(action: PcAction, tr: TranslateFn = defaultTr): string {
  return tr(ACTION_LABEL_KEY[action]);
}

export function actionConfirm(action: PcAction, tr: TranslateFn = defaultTr): string | undefined {
  const key = ACTION_CONFIRM_KEY[action];
  return key ? tr(key) : undefined;
}

export const QUEUE_STATE_KEY: Record<QueueItemStateUi, I18nKey> = {
  queued: 'queue.queued',
  running: 'queue.running',
  done: 'queue.done',
  failed: 'queue.failed',
  skipped: 'queue.skipped',
  cancelled: 'queue.cancelled',
};

export const QUEUE_STATE_LABEL: Record<QueueItemStateUi, string> = {
  queued: translate('uk', QUEUE_STATE_KEY.queued),
  running: translate('uk', QUEUE_STATE_KEY.running),
  done: translate('uk', QUEUE_STATE_KEY.done),
  failed: translate('uk', QUEUE_STATE_KEY.failed),
  skipped: translate('uk', QUEUE_STATE_KEY.skipped),
  cancelled: translate('uk', QUEUE_STATE_KEY.cancelled),
};

export function queueStateLabel(state: QueueItemStateUi, tr: TranslateFn = defaultTr): string {
  return tr(QUEUE_STATE_KEY[state]);
}

export const STEP_ICON_CLASS: Record<StepStatus, string> = {
  pending: 's-pending',
  running: 's-running',
  ok: 's-ok',
  skipped: 's-skipped',
  error: 's-error',
};

const APP_STATUS_KEY: Partial<Record<AppUpdateStatus, string>> = {
  pending: 'pcui.appStatus.pending',
  updating: 'pcui.appStatus.updating',
  ignored: 'pcui.appStatus.ignored',
};

export const APP_STATUS: Record<AppUpdateStatus, { label: string; cls: string }> = {
  pending: { label: defaultTr('pcui.appStatus.pending'), cls: 's-pending' },
  updating: { label: defaultTr('pcui.appStatus.updating'), cls: 's-running' },
  ok: { label: 'OK', cls: 's-ok' },
  ignored: { label: defaultTr('pcui.appStatus.ignored'), cls: 's-skipped' },
  skipped_no_subscription: { label: 'Skipped - No subscription', cls: 's-skipped' },
  error: { label: 'ERROR', cls: 's-error' },
  login_error: { label: 'LOGIN ERROR', cls: 's-error' },
};

export function appStatusLabel(status: AppUpdateStatus, tr: TranslateFn = defaultTr): string {
  const key = APP_STATUS_KEY[status];
  return key ? tr(key) : APP_STATUS[status].label;
}

export const RESULT_LABEL: Record<JobResult, string> = {
  ok: 'OK',
  errors: defaultTr('pcui.jobResult.errors'),
  cancelled: translate('uk', 'queue.cancelled'),
};

export function resultLabel(result: JobResult, tr: TranslateFn = defaultTr): string {
  if (result === 'ok') return 'OK';
  if (result === 'errors') return tr('pcui.jobResult.errors');
  return tr('queue.cancelled');
}

const STEP_TITLE_KEY: Record<StepId, string> = {
  closeSteam: 'pcui.step.closeSteam',
  cleanTemp: 'pcui.step.cleanTemp',
  steamLogins: 'pcui.step.steamLogins',
  steamCache: 'pcui.step.steamCache',
  userdata: 'pcui.step.userdata',
  workshop: 'pcui.step.workshop',
  update: 'pcui.step.update',
  extraUpdaters: 'pcui.step.extraUpdaters',
  after: 'pcui.step.after',
};

export function stepTitle(stepId: StepId, tr: TranslateFn = defaultTr): string {
  return tr(STEP_TITLE_KEY[stepId]);
}

const AFTER_ACTION_KEY: Record<AfterAction, string> = {
  none: 'pcui.afterAction.none',
  sleep: 'pcui.afterAction.sleep',
  hibernate: 'pcui.afterAction.hibernate',
  shutdown: 'pcui.afterAction.shutdown',
};

export function afterActionTitle(action: AfterAction, tr: TranslateFn = defaultTr): string {
  return tr(AFTER_ACTION_KEY[action]);
}

const OCCUPANCY_REASON_KEY: Record<OccupancyReason, string> = {
  game_running: 'pcui.occReason.game_running',
  senet_session: 'pcui.occReason.senet_session',
  senet_locked: 'pcui.occReason.senet_locked',
  windows_locked: 'pcui.occReason.windows_locked',
  active_input: 'pcui.occReason.active_input',
  idle: 'pcui.occReason.idle',
  no_session: 'pcui.occReason.no_session',
  no_input_data: 'pcui.occReason.no_input_data',
  probe_failed: 'pcui.occReason.probe_failed',
  disabled: 'pcui.occReason.disabled',
};

export function fmtTime(iso: string | null | undefined, locale = 'uk-UA'): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export function fmtDateTime(iso: string | null | undefined, locale = 'uk-UA', todayPrefix?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return todayPrefix ? todayPrefix.replace('{time}', time) : translate('uk', 'common.todayTime', { time });
  return `${d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} ${time}`;
}

export function fmtAgo(iso: string | null | undefined, tr: TranslateFn = defaultTr, locale = 'uk-UA', todayPrefix?: string): string {
  if (!iso) return tr('pcui.agoNever');
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return tr('pcui.agoJustNow');
  if (s < 3600) return tr('pcui.agoMinutes', { count: Math.floor(s / 60) });
  if (s < 86400) return tr('pcui.agoHours', { count: Math.floor(s / 3600) });
  return fmtDateTime(iso, locale, todayPrefix ?? tr('common.todayTime'));
}

export function fmtBytes(n: number): string {
  if (!n) return '0';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

export function fmtClockDrift(driftSec: number, tr: TranslateFn = defaultTr): string {
  const sign = driftSec >= 0 ? '+' : '−';
  const abs = Math.abs(driftSec);
  if (abs < 60) return tr('pcui.driftSec', { sign, value: abs });
  const min = Math.round(abs / 60);
  if (min < 60) return tr('pcui.driftMin', { sign, value: min });
  const hrs = Math.round(min / 60);
  return tr('pcui.driftHours', { sign, value: hrs });
}

/** Occupancy reported by a connected agent; null when the PC is not online. */
export function occupancyOf(rt: PcRuntime | undefined): Occupancy | null {
  if (!rt || rt.link !== 'online' || !rt.status) return null;
  return rt.status.occupancy ?? 'unknown';
}

export function occupancyText(rt: PcRuntime | undefined, tr: TranslateFn = defaultTr): string {
  const s = rt?.status;
  if (!s?.occupancyReason) return tr('pcui.occUnknownLegacy');
  const reason = tr(OCCUPANCY_REASON_KEY[s.occupancyReason]);
  return `${reason}${s.occupancyDetail ? ` — ${s.occupancyDetail}` : ''}`;
}

/** "03:17" (own slot), "queue from 03:00" (queue mode) or null when the PC is not in the night schedule. */
export function scheduleLabel(settings: AppSettings, pc: PcRecord, tr: TranslateFn = defaultTr): string | null {
  if (!isPcScheduled(settings, pc)) return null;
  return settings.schedule.mode === 'queue'
    ? tr('pcui.scheduleQueueFrom', { time: settings.schedule.startTime })
    : pcRunTime(settings.schedule, pc.id);
}

export function nextFreeId(pcs: PcRecord[]): number {
  const used = new Set(pcs.map((p) => p.id));
  let id = 1;
  while (used.has(id)) id++;
  return id;
}

export function zonesOf(pcs: PcRecord[]): string[] {
  const set = new Set<string>(['Regular', 'Stream']);
  for (const p of pcs) set.add(p.zone);
  return [...set];
}
