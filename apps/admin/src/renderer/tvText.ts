import type {
  TvPublishErrorCode,
  TvPublishErrorParams,
  TvServerErrorCode,
  TvServerLogEntry,
  TvServerLogEvent,
  TvServerLogLevel,
  TvServerParams,
} from '../shared/api';
import type { I18nKey } from './i18n';

/** Translator signature used by these helpers (matches `useI18n().t`). */
export type TvTranslate = (key: I18nKey, params?: Record<string, string | number>) => string;

const LOG_EVENT_KEYS: Record<TvServerLogEvent, I18nKey> = {
  start: 'tv.log.start',
  stop: 'tv.log.stop',
  restart: 'tv.log.restart',
  listen_error: 'tv.log.listen_error',
  retry_scheduled: 'tv.log.retry_scheduled',
  client_connected: 'tv.log.client_connected',
  client_disconnected: 'tv.log.client_disconnected',
  client_kiosk_reload: 'tv.log.client_kiosk_reload',
  screen_hello: 'tv.log.screen_hello',
  screen_command: 'tv.log.screen_command',
  screen_command_undelivered: 'tv.log.screen_command_undelivered',
};

const LOG_LEVEL_KEYS: Record<TvServerLogLevel, I18nKey> = {
  info: 'tv.log.level.info',
  warn: 'tv.log.level.warn',
  error: 'tv.log.level.error',
};

const SERVER_ERROR_KEYS: Record<TvServerErrorCode, I18nKey> = {
  port_in_use: 'tv.serverErrPortInUse',
  port_forbidden: 'tv.serverErrPortForbidden',
  unknown: 'tv.serverErrUnknown',
};

function lookup<K extends string>(map: Record<K, I18nKey>, key: unknown): I18nKey | null {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key) ? map[key as K] : null;
}

/** Keeps only string/number params; anything else becomes an empty string. */
function cleanParams(params: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!params || typeof params !== 'object') return out;
  for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
    out[k] = typeof v === 'number' || typeof v === 'string' ? v : '';
  }
  return out;
}

/** Translated text of a TV server log entry; an unknown event is shown as its code. */
export function tvLogText(t: TvTranslate, entry: Pick<TvServerLogEntry, 'event' | 'params'>): string {
  const key = lookup(LOG_EVENT_KEYS, entry.event);
  return key ? t(key, cleanParams(entry.params)) : String(entry.event ?? '');
}

/** Translated log level; an unknown level is shown as-is. */
export function tvLogLevelText(t: TvTranslate, level: unknown): string {
  const key = lookup(LOG_LEVEL_KEYS, level);
  return key ? t(key) : String(level ?? '');
}

const PUBLISH_ERROR_KEYS: Record<TvPublishErrorCode, I18nKey> = {
  stopped: 'tv.publishErrStopped',
  bad_response: 'tv.publishErrBadResponse',
  timeout: 'tv.publishErrTimeout',
  invalid_url: 'tv.publishErrInvalidUrl',
  insecure_url: 'site.insecureUrl',
  http_error: 'tv.publishErrHttp',
  network: 'tv.publishErrNetwork',
};

/** Translated TV publish / remote check error (`errorCode` + `errorParams` from main). */
export function tvPublishErrorText(
  t: TvTranslate,
  r: { errorCode?: TvPublishErrorCode; errorParams?: TvPublishErrorParams; status?: number } | null | undefined,
): string {
  const params = cleanParams(r?.errorParams);
  const code = r?.errorCode;
  if (code === 'network' && params.code) return t('tv.publishErrNetworkCode', { code: params.code });
  if (code === 'timeout') return t('tv.publishErrTimeout', { sec: params.sec ?? '' });
  if (code === 'http_error') return t('tv.publishErrHttp', { status: params.status ?? r?.status ?? '' });
  const key = lookup(PUBLISH_ERROR_KEYS, code);
  return key ? t(key) : t('tv.publishErrUnknown');
}

/** Translated reason why the local TV server is not running, or null when there is no error. */
export function tvServerErrorText(
  t: TvTranslate,
  status: { error: TvServerErrorCode | null; errorParams?: TvServerParams | null } | null | undefined,
): string | null {
  if (!status?.error) return null;
  const key = lookup(SERVER_ERROR_KEYS, status.error) ?? SERVER_ERROR_KEYS.unknown;
  const params = cleanParams(status.errorParams);
  return t(key, { port: params.port ?? '', code: params.code ?? status.error });
}
