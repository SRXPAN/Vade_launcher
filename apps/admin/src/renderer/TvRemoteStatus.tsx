import { LoaderCircle, RefreshCw, Tv } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { TvPublishStatus, TvRemoteSyncState } from '../shared/api';
import { api, errorText } from './api';
import { fmtDateTime } from './format';
import { useI18n, type I18nKey } from './i18n';
import { tvPublishErrorText } from './tvText';
import { useToast } from './ui';

const REMOTE_BADGE: Record<TvRemoteSyncState, { cls: string; key: I18nKey }> = {
  synced: { cls: 'st-online', key: 'tv.remoteSynced' },
  outdated: { cls: 'st-cleaning', key: 'tv.remoteOutdated' },
  unreachable: { cls: 'st-error', key: 'tv.remoteUnreachable' },
  unknown: { cls: 'st-offline', key: 'tv.remoteUnknown' },
};

/**
 * Subscribes to `TvPublishStatus` IPC updates and checks remote `/api/tv-config` sync
 * whenever the derived TV endpoint URL becomes available or changes.
 */
export function useTvRemoteStatus(endpointUrl: string | null) {
  const toast = useToast();
  const [publishStatus, setPublishStatus] = useState<TvPublishStatus | null>(null);
  const [checkingRemote, setCheckingRemote] = useState(false);

  useEffect(() => {
    let alive = true;
    void api
      .getTvPublishStatus()
      .then((st) => {
        if (alive) setPublishStatus(st);
      })
      .catch(() => undefined);

    const offPublish = api.onTvPublishStatus((st) => {
      if (alive) setPublishStatus(st);
    });
    return () => {
      alive = false;
      offPublish();
    };
  }, []);

  useEffect(() => {
    if (!endpointUrl) {
      setCheckingRemote(false);
      return;
    }
    let alive = true;
    setCheckingRemote(true);
    void api
      .checkTvRemote()
      .catch(() => undefined)
      .finally(() => {
        if (alive) setCheckingRemote(false);
      });
    return () => {
      alive = false;
    };
  }, [endpointUrl]);

  const checkRemote = useCallback(async () => {
    setCheckingRemote(true);
    try {
      await api.checkTvRemote();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setCheckingRemote(false);
    }
  }, [toast]);

  return { publishStatus, setPublishStatus, checkingRemote, checkRemote };
}

interface BoxProps {
  publishStatus: TvPublishStatus | null;
  hasEndpoint: boolean;
  checking: boolean;
  onCheck: () => void;
}

/** Displays remote TV website sync status, pending/retry state, and a manual check button. */
export function TvRemoteStatusBox({ publishStatus, hasEndpoint, checking, onCheck }: BoxProps) {
  const { t, locale } = useI18n();
  const remote = publishStatus?.remote;
  const state: TvRemoteSyncState = remote?.state ?? 'unknown';
  const badge = REMOTE_BADGE[state];
  const checkedLabel = remote?.checkedAt
    ? t('tv.remoteCheckedAt', { time: fmtDateTime(remote.checkedAt, locale, t('common.todayTime')) })
    : null;

  return (
    <div
      style={{
        marginTop: 12,
        padding: '10px 12px',
        borderRadius: 'var(--radius-sm)',
        background: 'var(--bg-2)',
        border: '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
          <Tv size={14} /> {t('tv.remoteTitle')}
        </span>
        <span className={`badge ${badge.cls}`}>
          <span className="dot" />
          {t(badge.key)}
        </span>
        {checkedLabel && <span className="dim" style={{ fontSize: 12 }}>{checkedLabel}</span>}
        <span className="spacer" />
        <button
          type="button"
          className="btn small"
          disabled={checking || !hasEndpoint}
          onClick={onCheck}
        >
          <RefreshCw size={13} className={checking ? 'spin' : undefined} />
          {checking ? t('tv.remoteCheckingBtn') : t('tv.remoteCheckBtn')}
        </button>
      </div>

      {state === 'unreachable' && remote?.errorCode && (
        <div className="s-error" style={{ fontSize: 12 }}>
          {tvPublishErrorText(t, remote)}
        </div>
      )}

      {publishStatus?.pending && (
        <div className="hint" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <LoaderCircle size={13} className="spin" />
          {publishStatus.retryAttempt > 0 && publishStatus.nextRetryAt
            ? t('tv.autoPublishRetry', {
                attempt: publishStatus.retryAttempt,
                time: fmtDateTime(publishStatus.nextRetryAt, locale, t('common.todayTime')),
              })
            : t('tv.autoPublishPending')}
        </div>
      )}
    </div>
  );
}
