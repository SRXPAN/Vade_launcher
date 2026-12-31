import {
  CalendarClock,
  Coins,
  DownloadCloud,
  Gamepad2,
  History,
  LoaderCircle,
  Lock,
  Megaphone,
  MessageSquareQuote,
  Radio,
  RefreshCw,
  RotateCcw,
  Share2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  defaultSiteContent,
  deriveSiteContentUrl,
  type AppSettings,
  type PcRecord,
  type PcRuntime,
  type SiteContent,
} from '@vade/protocol';
import type {
  SiteContentErrorCode,
  SiteContentStatus,
  SiteContentSyncState,
  SiteContentVersion,
} from '../shared/api';
import { api, errorText } from './api';
import { fmtDateTime } from './format';
import { useI18n, type I18nKey } from './i18n';
import { useRole } from './role';
import { SaveBar } from './SaveBar';
import {
  countSectionMissingTranslations,
  estimateContentBytes,
  getMaxSiteContentKb,
  type ContentSectionId,
} from './siteContent/helpers';
import { HoursEditor, PricingEditor } from './siteContent/HoursPricingEditors';
import { BookingGamesEditor, ReviewsFaqEditor, SocialsLinksEditor } from './siteContent/ListsEditors';
import { PromoEditor, StreamEditor } from './siteContent/PromoStreamEditors';
import { BookingGamesSimple } from './siteContent/simple/BookingGamesSimple';
import { HoursSimple } from './siteContent/simple/HoursSimple';
import { StepsBar } from './siteContent/simple/kit';
import { PricingSimple } from './siteContent/simple/PricingSimple';
import { PromoSimple } from './siteContent/simple/PromoSimple';
import { ReviewsFaqSimple } from './siteContent/simple/ReviewsFaqSimple';
import { SocialsLinksSimple } from './siteContent/simple/SocialsLinksSimple';
import { StreamSimple } from './siteContent/simple/StreamSimple';
import { SiteContentPreview } from './siteContent/SiteContentPreview';
import { ConfirmDialog, LoadFailed, Modal, PageHead, useToast, Segmented } from './ui';
import { useEntityDraft } from './useDraft';
import { SiteViz } from './viz/SiteViz';

interface Props {
  settings: AppSettings;
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  initialSection?: ContentSectionId;
  onOpenSiteTab?: () => void;
  onOpenTvTab?: () => void;
}

const SYNC_BADGE: Record<SiteContentSyncState, { cls: string; key: I18nKey }> = {
  synced: { cls: 'st-online', key: 'siteContent.syncSynced' },
  outdated: { cls: 'st-cleaning', key: 'siteContent.syncOutdated' },
  unreachable: { cls: 'st-error', key: 'siteContent.syncUnreachable' },
  unknown: { cls: 'st-offline', key: 'siteContent.syncUnknown' },
};

/** Localized text for a failed site content operation: known codes get a translated hint. */
function siteContentErrorText(
  t: (key: I18nKey, params?: Record<string, string | number>) => string,
  res: { code?: SiteContentErrorCode; error?: string },
  fallbackKey: I18nKey,
): string {
  if (res.code === 'needs_pull') return t('siteContent.errNeedsPull');
  if (res.code === 'invalid_content') return t('siteContent.errInvalidContent');
  return res.error || t(fallbackKey);
}

const SECTIONS: Array<{ id: ContentSectionId; labelKey: I18nKey; icon: typeof CalendarClock }> = [
  { id: 'hours', labelKey: 'siteContent.tabHours', icon: CalendarClock },
  { id: 'pricing', labelKey: 'siteContent.tabPricing', icon: Coins },
  { id: 'promo', labelKey: 'siteContent.tabPromo', icon: Megaphone },
  { id: 'stream', labelKey: 'siteContent.tabStream', icon: Radio },
  { id: 'bookingGames', labelKey: 'siteContent.tabBookingGames', icon: Gamepad2 },
  { id: 'reviewsFaq', labelKey: 'siteContent.tabReviewsFaq', icon: MessageSquareQuote },
  { id: 'socialsLinks', labelKey: 'siteContent.tabSocialsLinks', icon: Share2 },
];

const MODE_KEY = 'vade.siteEditorMode';
type EditorMode = 'simple' | 'full';
function loadMode(): EditorMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'full' ? 'full' : 'simple';
  } catch {
    return 'simple';
  }
}

/** Owner-only website content editor (`SiteContent` v1) with live site preview, 4-lang fields, publish, and rollback. */
export function SiteContentView({ settings, pcs, runtimes, initialSection = 'hours', onOpenSiteTab, onOpenTvTab }: Props) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { isOwner, requireOwner, openUnlock } = useRole();

  const [savedContent, setSavedContent] = useState<SiteContent>(() => defaultSiteContent());
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadSeq, setLoadSeq] = useState(0);
  const [status, setStatus] = useState<SiteContentStatus | null>(null);
  const [checkingRemote, setCheckingRemote] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmPull, setConfirmPull] = useState(false);
  const [publishNote, setPublishNote] = useState('');
  const [activeSection, setActiveSection] = useState<ContentSectionId>(initialSection);

  const [mode, setMode] = useState<EditorMode>(loadMode);
  const simple = mode === 'simple';
  const changeMode = (next: EditorMode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // only for this visit
    }
  };

  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versions, setVersions] = useState<SiteContentVersion[]>([]);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [confirmRollbackId, setConfirmRollbackId] = useState<number | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [liveBusy, setLiveBusy] = useState(false);
  const [confirmLive, setConfirmLive] = useState<{ active: boolean; hours: number } | null>(null);
  const [publishPreview, setPublishPreview] = useState(false);

  const siteEndpointUrl = deriveSiteContentUrl(settings.site.url);

  const saveContentFn = useCallback((next: SiteContent) => api.siteContentSave(next), []);
  const { draft, update, dirty, reset, replaceDraft, save, saveNow, error: saveError, saving } = useEntityDraft<SiteContent>(
    savedContent,
    saveContentFn,
    setSavedContent,
    { actionLabel: t('siteContent.unlockHint'), savedToast: t('siteContent.savedToast') },
  );

  useEffect(() => {
    let alive = true;
    void Promise.all([api.siteContentGet(), api.siteContentStatus()])
      .then(([content, st]) => {
        if (!alive) return;
        setSavedContent(content);
        setStatus(st);
        setLoadError(null);
        setLoaded(true);
      })
      .catch((e) => {
        // Never open the editor on the built-in defaults: saving them would wipe the real content.
        if (alive) setLoadError(errorText(e));
      });

    const off = api.onSiteContentStatus((st) => {
      if (alive) setStatus(st);
    });
    return () => {
      alive = false;
      off();
    };
  }, [toast, loadSeq]);

  const runCheckRemote = useCallback(async () => {
    if (!siteEndpointUrl) return;
    setCheckingRemote(true);
    try {
      setStatus(await api.siteContentCheckRemote());
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setCheckingRemote(false);
    }
  }, [siteEndpointUrl, toast]);

  useEffect(() => {
    if (siteEndpointUrl) void runCheckRemote();
  }, [siteEndpointUrl, runCheckRemote]);

  const mutate = useCallback(
    (fn: (d: SiteContent) => void) => {
      requireOwner(t('siteContent.unlockHint'), () => update(fn));
    },
    [requireOwner, t, update],
  );

  const performPull = async () => {
    setConfirmPull(false);
    setPulling(true);
    try {
      const res = await api.siteContentPull();
      if (res.ok && res.content) {
        replaceDraft(res.content);
        setSavedContent(res.content);
        toast('ok', t('siteContent.pullSuccess'));
      } else {
        toast('error', res.error || t('siteContent.pullFailed'));
      }
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setPulling(false);
    }
  };

  const handlePull = () => {
    requireOwner(t('siteContent.unlockHint'), () => {
      if (dirty) setConfirmPull(true);
      else void performPull();
    });
  };

  // Visual v2: "Publish" first opens the "now on the site → after publishing" preview; its Publish button runs
  // handlePublish (same Owner check, save-before-publish and API call as before) and closes it on success.
  const openPublishPreview = () => {
    requireOwner(t('siteContent.unlockHint'), () => setPublishPreview(true));
  };

  const handlePublish = (onDone?: () => void) => {
    requireOwner(t('siteContent.unlockHint'), () => {
      void (async () => {
        if (dirty) {
          const saved = await saveNow();
          if (!saved) return;
        }
        setPublishing(true);
        try {
          const res = await api.siteContentPublish(publishNote.trim() || undefined);
          if (res.ok) {
            setPublishNote('');
            toast('ok', t('siteContent.publishSuccess', { kb: Math.max(1, Math.round((res.bytes ?? 0) / 1024)) }));
            onDone?.();
          } else {
            toast('error', siteContentErrorText(t, res, 'siteContent.publishFailed'));
          }
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setPublishing(false);
        }
      })();
    });
  };

  // "We are live" / "End stream": the main process saves the draft with the stream switched and publishes it,
  // computing autoOffAt at publish time. With other unsaved edits in the draft the owner confirms first.
  const performSetLive = async (active: boolean, hours: number) => {
    setConfirmLive(null);
    setLiveBusy(true);
    try {
      const res = await api.siteContentSetLive(draft, { active, autoOffHours: hours });
      if (res.content) {
        replaceDraft(res.content);
        setSavedContent(res.content);
      }
      if (res.ok) {
        toast('ok', active ? t('siteContent.streamStartedToast', { hours }) : t('siteContent.streamStoppedToast'));
      } else {
        toast('error', siteContentErrorText(t, res, 'siteContent.publishFailed'));
      }
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setLiveBusy(false);
    }
  };

  const handleSetLive = (active: boolean, hours: number) => {
    requireOwner(t('siteContent.unlockHint'), () => {
      if (dirty) setConfirmLive({ active, hours });
      else void performSetLive(active, hours);
    });
  };

  const loadVersions = async () => {
    setVersionsLoading(true);
    setVersionsError(null);
    try {
      const res = await api.siteContentVersions();
      if (res.ok) {
        setVersions(res.versions);
      } else {
        setVersions([]);
        setVersionsError(res.error || t('siteContent.versionsFailed'));
      }
    } catch (e) {
      setVersionsError(errorText(e));
    } finally {
      setVersionsLoading(false);
    }
  };

  const handleOpenVersions = () => {
    requireOwner(t('siteContent.unlockHint'), () => {
      setVersionsOpen(true);
      void loadVersions();
    });
  };

  const handleRollback = async (versionId: number) => {
    setConfirmRollbackId(null);
    setRollingBack(true);
    try {
      const res = await api.siteContentRollback(versionId);
      if (res.ok) {
        const fresh = await api.siteContentGet();
        replaceDraft(fresh);
        setSavedContent(fresh);
        toast('ok', t('siteContent.rollbackSuccess', { id: versionId }));
        void loadVersions();
      } else {
        toast('error', siteContentErrorText(t, res, 'siteContent.rollbackFailed'));
      }
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setRollingBack(false);
    }
  };

  const payloadBytes = useMemo(() => estimateContentBytes(draft), [draft]);
  const payloadKb = (payloadBytes / 1024).toFixed(1);
  const maxKb = getMaxSiteContentKb();
  const overLimit = payloadBytes > maxKb * 1024;
  const missingBySection = useMemo(() => countSectionMissingTranslations(draft), [draft]);

  const effectiveSyncState: SiteContentSyncState = dirty ? 'outdated' : (status?.syncState ?? 'unknown');
  const syncBadge = SYNC_BADGE[effectiveSyncState];

  if (!loaded) {
    return loadError ? (
      <LoadFailed error={loadError} onRetry={() => setLoadSeq((n) => n + 1)} />
    ) : (
      <div className="loading">{t('app.loading')}</div>
    );
  }

  return (
    <div className={`page sc-page ${dirty ? 'has-savebar' : ''}`}>
      <PageHead hint={t('siteContent.subtitle')}>
        {(!simple || overLimit) && (
          <span className={overLimit ? 'badge st-error' : 'pill'} title={t('siteContent.payloadLimitHint')}>
            {t('siteContent.sizeOfLimitKb', { size: payloadKb, max: maxKb })}
          </span>
        )}
        <Segmented<EditorMode>
          value={mode}
          options={[
            { value: 'simple', label: t('ez.modeSimple') },
            { value: 'full', label: t('ez.modeFull') },
          ]}
          onChange={changeMode}
        />
      </PageHead>

      {!isOwner && (
        <div className="notice warn" style={{ marginBottom: 14, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Lock size={16} />
            <div>
              <strong>{t('role.unlockTitle')}:</strong> {t('siteContent.unlockHint')}
            </div>
          </div>
          <button type="button" className="btn small" onClick={() => openUnlock(t('siteContent.unlockHint'))}>
            <Lock size={13} /> {t('tv.unlockBtn')}
          </button>
        </div>
      )}

      {saveError && <div className="errors">{saveError}</div>}

      {simple && (
        <StepsBar
          dirty={dirty}
          saving={saving}
          published={status?.syncState === 'synced'}
          publishing={publishing}
          canSave={isOwner}
          canPublish={isOwner && !!siteEndpointUrl && !overLimit}
          onSave={save}
          onPublish={openPublishPreview}
        />
      )}

      {/* Top Sync & Actions Bar */}
      {!simple && <div className="section sc-status-bar">
        <div className="sc-status-left">
          <span className={`badge ${syncBadge.cls}`}>
            <span className="dot" />
            {t(syncBadge.key)}
          </span>
          {status?.checkedAt && (
            <span className="dim" style={{ fontSize: 12 }}>
              {t('siteContent.checkedAt', {
                time: fmtDateTime(status.checkedAt, locale, t('common.todayTime')),
              })}
            </span>
          )}
          {status?.lastPublishAt && (
            <span className="dim" style={{ fontSize: 12 }}>
              {t('siteContent.publishedAt', {
                time: fmtDateTime(status.lastPublishAt, locale, t('common.todayTime')),
              })}
            </span>
          )}
          {!siteEndpointUrl && (
            <span className="dim" style={{ fontSize: 12 }}>
              {t('siteContent.noSiteUrl')}{' '}
              {onOpenSiteTab && (
                <button type="button" className="btn small ghost" onClick={onOpenSiteTab}>
                  {t('siteContent.openSiteTab')}
                </button>
              )}
            </span>
          )}
          {status?.lastError && effectiveSyncState === 'unreachable' && (
            <span className="s-error" style={{ fontSize: 12 }}>
              {status.lastError}
            </span>
          )}
        </div>

        <div className="sc-status-actions">
          <button
            type="button"
            className="btn small"
            disabled={!siteEndpointUrl || checkingRemote}
            onClick={() => void runCheckRemote()}
          >
            {checkingRemote ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}
            {t('siteContent.checkSync')}
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!isOwner || !siteEndpointUrl || pulling}
            onClick={handlePull}
          >
            {pulling ? <LoaderCircle size={13} className="spin" /> : <DownloadCloud size={13} />}
            {t('siteContent.pullFromSite')}
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!isOwner || !siteEndpointUrl}
            onClick={handleOpenVersions}
          >
            <History size={13} />
            {t('siteContent.versionsBtn')}
          </button>
        </div>
      </div>}

      {/* Section Subtabs */}
      <div className="sc-subtabs" role="tablist">
        {SECTIONS.map((sec) => {
          const Icon = sec.icon;
          const missingCount = missingBySection[sec.id] ?? 0;
          return (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={activeSection === sec.id}
              className={`sc-subtab ${activeSection === sec.id ? 'active' : ''}`}
              onClick={() => setActiveSection(sec.id)}
            >
              <Icon size={14} />
              <span>{t(sec.labelKey)}</span>
              {!simple && missingCount > 0 && (
                <span className="sc-subtab-badge" title={t('siteContent.missingTranslationsHint')}>
                  {missingCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 2-Column Workspace: Editor + Live Site Preview */}
      <div className="sc-workspace">
        <div className="sc-editor-col">
          {simple && (
            <>
              {activeSection === 'hours' && <HoursSimple draft={draft} mutate={mutate} readOnly={!isOwner} />}
              {activeSection === 'pricing' && <PricingSimple draft={draft} mutate={mutate} readOnly={!isOwner} />}
              {activeSection === 'promo' && <PromoSimple draft={draft} mutate={mutate} readOnly={!isOwner} onOpenTvTab={onOpenTvTab} />}
              {activeSection === 'stream' && <StreamSimple draft={draft} mutate={mutate} readOnly={!isOwner} onSetLive={handleSetLive} liveBusy={liveBusy || publishing} />}
              {activeSection === 'bookingGames' && <BookingGamesSimple draft={draft} mutate={mutate} readOnly={!isOwner} settings={settings} pcs={pcs} runtimes={runtimes} />}
              {activeSection === 'reviewsFaq' && <ReviewsFaqSimple draft={draft} mutate={mutate} readOnly={!isOwner} />}
              {activeSection === 'socialsLinks' && <SocialsLinksSimple draft={draft} mutate={mutate} readOnly={!isOwner} />}
            </>
          )}
          {!simple && (
            <>
          {activeSection === 'hours' && <HoursEditor draft={draft} mutate={mutate} readOnly={!isOwner} />}
          {activeSection === 'pricing' && <PricingEditor draft={draft} mutate={mutate} readOnly={!isOwner} />}
          {activeSection === 'promo' && (
            <PromoEditor draft={draft} mutate={mutate} readOnly={!isOwner} onOpenTvTab={onOpenTvTab} />
          )}
          {activeSection === 'stream' && (
            <StreamEditor
              draft={draft}
              mutate={mutate}
              readOnly={!isOwner}
              onSetLive={handleSetLive}
              liveBusy={liveBusy || publishing}
            />
          )}
          {activeSection === 'bookingGames' && (
            <BookingGamesEditor
              draft={draft}
              mutate={mutate}
              readOnly={!isOwner}
              settings={settings}
              pcs={pcs}
              runtimes={runtimes}
            />
          )}
          {activeSection === 'reviewsFaq' && <ReviewsFaqEditor draft={draft} mutate={mutate} readOnly={!isOwner} />}
          {activeSection === 'socialsLinks' && (
            <SocialsLinksEditor draft={draft} mutate={mutate} readOnly={!isOwner} />
          )}
            </>
          )}

          {/* Bottom Publish + Version History Footer */}
          {!simple && <section className="section sc-publish-footer">
            <div className="sc-publish-row">
              <div className="field" style={{ flex: 1, minWidth: 200 }}>
                <label>{t('siteContent.versionNoteLabel')}</label>
                <input
                  className="input"
                  value={publishNote}
                  maxLength={120}
                  disabled={!isOwner}
                  placeholder={t('siteContent.versionNotePlaceholder')}
                  onChange={(e) => setPublishNote(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  disabled={!isOwner || !siteEndpointUrl}
                  onClick={handleOpenVersions}
                >
                  <History size={15} /> {t('siteContent.versionsBtn')}
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={!isOwner || !siteEndpointUrl || publishing || saving || overLimit}
                  onClick={openPublishPreview}
                >
                  {publishing ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
                  {t('siteContent.publishBtn')}
                </button>
              </div>
            </div>
          </section>}
        </div>

        <div className="sc-preview-col">
          <SiteContentPreview content={draft} activeSection={activeSection} />
        </div>
      </div>

      <SaveBar dirty={dirty} saving={saving} onSave={save} onReset={reset} />

      {publishPreview && (
        <SiteViz
          draft={draft}
          dirty={dirty}
          siteUrl={settings.site.url}
          status={status}
          publishDisabled={!isOwner || !siteEndpointUrl || saving || overLimit}
          publishing={publishing}
          overLimit={overLimit ? { size: payloadKb, max: maxKb } : null}
          missingTranslations={Object.values(missingBySection).reduce((sum, v) => sum + v, 0)}
          note={publishNote.trim()}
          onPublish={() => handlePublish(() => setPublishPreview(false))}
          onClose={() => setPublishPreview(false)}
        />
      )}

      {confirmPull && (
        <ConfirmDialog
          title={t('siteContent.pullConfirmTitle')}
          text={t('siteContent.pullConfirmText')}
          confirmLabel={t('siteContent.pullFromSite')}
          onConfirm={() => void performPull()}
          onClose={() => setConfirmPull(false)}
        />
      )}

      {versionsOpen && (
        <Modal
          title={t('siteContent.versionsTitle')}
          wide
          onClose={() => setVersionsOpen(false)}
          footer={
            <button type="button" className="btn" onClick={() => setVersionsOpen(false)}>
              {t('common.close')}
            </button>
          }
        >
          {versionsLoading ? (
            <div className="loading" style={{ padding: 24 }}>
              <LoaderCircle size={18} className="spin" />
            </div>
          ) : versionsError ? (
            <div className="errors">{versionsError}</div>
          ) : versions.length === 0 ? (
            <div className="dim">{t('siteContent.versionsEmpty')}</div>
          ) : (
            <table className="plan">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>{t('siteContent.versionDate')}</th>
                  <th>{t('siteContent.versionNote')}</th>
                  <th style={{ textAlign: 'right' }}>{t('siteContent.versionSize')}</th>
                  <th style={{ textAlign: 'right' }} />
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id}>
                    <td className="mono">#{v.id}</td>
                    <td>{fmtDateTime(new Date(v.createdAt).toISOString(), locale, t('common.todayTime'))}</td>
                    <td>{v.note || '—'}</td>
                    <td style={{ textAlign: 'right' }}>{t('siteContent.sizeKb', { size: (v.bytes / 1024).toFixed(1) })}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!isOwner || rollingBack}
                        onClick={() => setConfirmRollbackId(v.id)}
                      >
                        <RotateCcw size={13} /> {t('siteContent.rollbackBtn')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}

      {confirmLive && (
        <ConfirmDialog
          title={t('siteContent.liveConfirmTitle')}
          text={t('siteContent.liveConfirmText')}
          confirmLabel={t('siteContent.liveConfirmBtn')}
          onConfirm={() => void performSetLive(confirmLive.active, confirmLive.hours)}
          onClose={() => setConfirmLive(null)}
        />
      )}

      {confirmRollbackId !== null && (
        <ConfirmDialog
          title={t('siteContent.rollbackConfirmTitle', { id: confirmRollbackId })}
          text={
            dirty
              ? `${t('siteContent.rollbackConfirmText', { id: confirmRollbackId })} ${t('siteContent.rollbackDirtyWarn')}`
              : t('siteContent.rollbackConfirmText', { id: confirmRollbackId })
          }
          confirmLabel={t('siteContent.rollbackBtn')}
          danger
          onConfirm={() => void handleRollback(confirmRollbackId)}
          onClose={() => setConfirmRollbackId(null)}
        />
      )}
    </div>
  );
}
