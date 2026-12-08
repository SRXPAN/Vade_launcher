import { Copy, Film, Image as ImageIcon, Images, LoaderCircle, Lock, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  defaultSiteContent,
  defaultTvConfig,
  deriveMediaApiUrl,
  deriveMediaFileUrl,
  type AppSettings,
  type MediaItem,
  type SiteContent,
  type TvDisplayConfig,
} from '@vade/protocol';
import { collectMediaUsage, type MediaUsageRef } from '../shared/mediaUsage';
import { api, errorText } from './api';
import { fmtBytes, fmtDateTime } from './format';
import { useI18n } from './i18n';
import { useRole } from './role';
import { ConfirmDialog, useToast } from './ui';
import {
  matchesMediaFilter,
  mediaFilterCounts,
  mediaStorageSplit,
  mediaUseRows,
  mediaUseStatus,
  type MediaVizFilter,
} from './viz/mediaPlan';
import { MediaDetailPanel, MediaFilterChips, MediaPickHint, MediaStorageCard } from './viz/MediaViz';

interface Props {
  settings: AppSettings;
  onOpenSiteTab?: () => void;
  /** Visual v2: "replace the file" sends the admin to where the file is used. */
  onOpenTvTab?: () => void;
  onOpenSiteContentTab?: () => void;
}

/** Displays, uploads, deduplicates, inspects usage, and deletes R2 media files (`/api/media`). */
export function MediaView({ settings, onOpenSiteTab, onOpenTvTab, onOpenSiteContentTab }: Props) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { isOwner, requireOwner, openUnlock } = useRole();

  const [items, setItems] = useState<MediaItem[]>([]);
  const [tvConfig, setTvConfig] = useState<TvDisplayConfig>(() => defaultTvConfig());
  const [siteContent, setSiteContent] = useState<SiteContent>(() => defaultSiteContent());
  const [filter, setFilter] = useState<MediaVizFilter>('all');
  /** File whose "where is it shown / what disappears" panel is open. */
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listStatus, setListStatus] = useState<number | undefined>(undefined);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<MediaItem | null>(null);
  const [confirmPruneUnused, setConfirmPruneUnused] = useState(false);
  /** Keys in use according to the main process (local + published configs + hash cache); null = unknown. */
  const [usedKeys, setUsedKeys] = useState<Set<string> | null>(null);

  const mediaEndpointUrl = deriveMediaApiUrl(settings.site.url);

  const refresh = useCallback(async () => {
    setLoading(true);
    setListError(null);
    setListStatus(undefined);
    try {
      const [tv, content] = await Promise.all([api.getTvConfig(), api.siteContentGet()]);
      setTvConfig(tv);
      setSiteContent(content);

      if (!mediaEndpointUrl) {
        setItems([]);
        return;
      }

      const [res, used] = await Promise.all([api.mediaList(), api.mediaUsedKeys()]);
      setUsedKeys(used.ok ? new Set(used.keys) : null);
      if (res.ok) {
        setItems(res.items);
      } else {
        setItems([]);
        setListStatus(res.status);
        setListError(res.code === 'insecure_url' ? t('site.insecureUrl') : res.error || t('media.loadFailed'));
      }
    } catch (e) {
      setListError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [mediaEndpointUrl, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const usageMap = useMemo(() => collectMediaUsage(tvConfig, siteContent), [tvConfig, siteContent]);

  const isUsed = useCallback(
    (key: string) => (usageMap[key]?.length ?? 0) > 0 || usedKeys === null || usedKeys.has(key),
    [usageMap, usedKeys],
  );

  const unusedItems = useMemo(() => items.filter((item) => !isUsed(item.key)), [items, isUsed]);

  const mediaErrorText = (res: { code?: string; error?: string }): string => {
    if (res.code === 'in_use') return t('media.errInUse');
    if (res.code === 'usage_unknown') return t('media.errUsageUnknown');
    if (res.code === 'insecure_url') return t('site.insecureUrl');
    return res.error || t('media.deleteFailed');
  };

  const statusOf = useCallback((key: string) => mediaUseStatus(key, usageMap, usedKeys), [usageMap, usedKeys]);

  const counts = useMemo(() => mediaFilterCounts(items, statusOf), [items, statusOf]);

  const filteredItems = useMemo(
    () => items.filter((item) => matchesMediaFilter(item, statusOf(item.key), filter)),
    [items, filter, statusOf],
  );

  const totalBytes = useMemo(() => items.reduce((sum, i) => sum + i.size, 0), [items]);
  const storage = useMemo(() => mediaStorageSplit(items, statusOf), [items, statusOf]);

  const selectedItem = useMemo(() => items.find((i) => i.key === selectedKey) ?? null, [items, selectedKey]);
  // Usage rows depend on "now" (TV schedules, banner time windows): recomputed when the data or the selection changes.
  const selectedRows = useMemo(
    () => (selectedItem ? mediaUseRows(selectedItem.key, tvConfig, siteContent, Date.now()) : []),
    [selectedItem, tvConfig, siteContent],
  );

  const handleUpload = () => {
    requireOwner(t('media.unlockHint'), () => {
      void (async () => {
        setUploading(true);
        try {
          const summary = await api.mediaUploadPick();
          if (summary.canceled) return;
          let uploaded = 0;
          let deduped = 0;
          for (const res of summary.results) {
            if (res.ok) {
              if (res.deduplicated) deduped++;
              else uploaded++;
            } else if (res.error || res.code) {
              toast('error', mediaErrorText(res));
            }
          }
          if (uploaded > 0 || deduped > 0) {
            toast('ok', t('media.uploadDone', { uploaded, deduped }));
            await refresh();
          }
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setUploading(false);
        }
      })();
    });
  };

  const handleDeleteOne = async (item: MediaItem) => {
    setConfirmDeleteItem(null);
    setDeleting(true);
    try {
      const res = await api.mediaDelete(item.key);
      if (res.ok) {
        toast('ok', t('media.deletedToast', { key: item.key }));
        await refresh();
      } else {
        toast('error', mediaErrorText(res));
      }
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setDeleting(false);
    }
  };

  const handlePruneUnused = async () => {
    setConfirmPruneUnused(false);
    if (unusedItems.length === 0) return;
    setDeleting(true);
    let deleted = 0;
    let failed = 0;
    try {
      let lastError = '';
      for (const item of unusedItems) {
        // The main process re-checks usage for every key and refuses in_use / usage_unknown.
        const res = await api.mediaDelete(item.key);
        if (res.ok) deleted++;
        else {
          failed++;
          lastError = mediaErrorText(res);
        }
      }
      if (deleted === 0 && failed > 0) {
        toast('error', lastError || t('media.deleteFailed'));
        await refresh();
        return;
      }
      if (deleted > 0) {
        toast(failed > 0 ? 'warn' : 'ok', t('media.pruneDone', { deleted, failed }));
        await refresh();
      } else if (failed > 0) {
        toast('error', t('media.deleteFailed'));
      }
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setDeleting(false);
    }
  };

  const copyPath = (url: string) => {
    void navigator.clipboard.writeText(url);
    toast('ok', t('media.copiedUrl', { url }));
  };

  const formatUsageLabel = (ref: MediaUsageRef): string => {
    if (ref.area === 'tv-slide') {
      return t('media.usageTvSlide', { n: ref.index, label: ref.label ? ` · ${ref.label}` : '' });
    }
    if (ref.area === 'tv-qr') {
      return t('media.usageTvQr', { n: ref.index, label: ref.label ? ` · ${ref.label}` : '' });
    }
    return t('media.usageSiteGallery', { n: ref.index, label: ref.label ? ` · ${ref.label}` : '' });
  };

  return (
    <div className="page mviz-page">
      <div className="page-title" style={{ flexWrap: 'wrap' }}>
        <h1>
          <Images size={20} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {t('media.title')}
        </h1>
        <span className="dim">{t('media.subtitle')}</span>
        <span className="spacer" />
        <span className="badge st-online">
          {t('media.statsSummary', { count: items.length, size: fmtBytes(totalBytes) })}
        </span>
      </div>

      {!isOwner && (
        <div className="notice warn" style={{ marginBottom: 14, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Lock size={16} />
            <div>
              <strong>{t('role.unlockTitle')}:</strong> {t('media.unlockHint')}
            </div>
          </div>
          <button type="button" className="btn small" onClick={() => openUnlock(t('media.unlockHint'))}>
            <Lock size={13} /> {t('tv.unlockBtn')}
          </button>
        </div>
      )}

      {!mediaEndpointUrl && (
        <div className="notice warn" style={{ marginBottom: 14, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{t('media.noSiteUrl')}</span>
          {onOpenSiteTab && (
            <button type="button" className="btn small" onClick={onOpenSiteTab}>
              {t('siteContent.openSiteTab')}
            </button>
          )}
        </div>
      )}

      {mediaEndpointUrl && !loading && usedKeys === null && !listError && (
        <div className="notice warn" style={{ marginBottom: 14 }}>
          {t('media.usageUnknownNotice')}
        </div>
      )}

      {listError && (
        <div className="errors" style={{ marginBottom: 14 }}>
          <div>{listError}</div>
          {listStatus === 503 && <div style={{ marginTop: 4, fontSize: 12 }}>{t('media.r2Hint503')}</div>}
        </div>
      )}

      {/* Toolbar */}
      <div className="section media-toolbar">
        <MediaFilterChips value={filter} counts={counts} onChange={setFilter} />
        <span className="spacer" />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn small" disabled={loading} onClick={() => void refresh()}>
            {loading ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
            {t('common.refresh')}
          </button>
          <button
            type="button"
            className="btn small danger"
            disabled={!isOwner || !mediaEndpointUrl || unusedItems.length === 0 || deleting}
            onClick={() => requireOwner(t('media.unlockHint'), () => setConfirmPruneUnused(true))}
          >
            <Trash2 size={14} />
            {t('media.deleteUnusedBtn', { count: unusedItems.length })}
          </button>
          <button
            type="button"
            className="btn small primary"
            disabled={!isOwner || !mediaEndpointUrl || uploading}
            onClick={handleUpload}
          >
            {uploading ? <LoaderCircle size={14} className="spin" /> : <Upload size={14} />}
            {t('media.uploadBtn')}
          </button>
        </div>
      </div>

      <div className={`mviz-layout${items.length > 0 ? '' : ' solo'}`}>
        <div className="mviz-main">
          {/* Grid: clicking a card opens its "where is it shown / what disappears" panel. */}
          {filteredItems.length === 0 ? (
            <div className="section dim" style={{ padding: 28, textAlign: 'center' }}>
              {mediaEndpointUrl ? t('media.emptyFiltered') : t('media.noSiteUrl')}
            </div>
          ) : (
            <div className="media-grid">
              {filteredItems.map((item) => {
                const fullUrl = deriveMediaFileUrl(settings.site.url, item.key) ?? item.url;
                const usages = usageMap[item.key] ?? [];
                const used = isUsed(item.key);
                const usedOnlyPublished = usages.length === 0 && usedKeys !== null && usedKeys.has(item.key);
                const selected = item.key === selectedKey;
                return (
                  <div
                    key={item.key}
                    className={`section media-card mviz-card${selected ? ' active' : ''}`}
                    onClick={() => setSelectedKey(item.key)}
                  >
                    <div className="media-thumb">
                      {item.kind === 'video' ? (
                        <video src={fullUrl} muted preload="metadata" controls playsInline />
                      ) : (
                        <img src={fullUrl} alt={item.key} loading="lazy" />
                      )}
                      <span className={`badge media-kind-badge ${item.kind === 'video' ? 'st-updating' : 'st-online'}`}>
                        {item.kind === 'video' ? <Film size={11} /> : <ImageIcon size={11} />}
                        {item.key.split('.').pop()?.toUpperCase()}
                      </span>
                    </div>

                    <button
                      type="button"
                      className="media-meta mviz-pick"
                      aria-pressed={selected}
                      title={t('mediaViz.pickCard')}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedKey(item.key);
                      }}
                    >
                      <span className="mono media-key" title={item.url}>
                        {item.key}
                      </span>
                      <span className="dim" style={{ fontSize: 11.5 }}>
                        {fmtBytes(item.size)} · {fmtDateTime(item.uploadedAt, locale, t('common.todayTime'))}
                      </span>
                    </button>

                    <div className="media-usage-list">
                      {usedOnlyPublished ? (
                        <span className="badge st-online">{t('media.usedPublished')}</span>
                      ) : usages.length === 0 ? (
                        used ? null : <span className="badge st-offline">{t('media.unusedBadge')}</span>
                      ) : (
                        usages.map((u, ui) => (
                          <span key={ui} className="badge st-online">
                            {formatUsageLabel(u)}
                          </span>
                        ))
                      )}
                    </div>

                    <div className="media-actions" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="btn small" onClick={() => copyPath(item.url)}>
                        <Copy size={13} /> {t('media.copyPath')}
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        disabled={!isOwner || deleting || used}
                        title={used ? (usedKeys === null ? t('media.errUsageUnknown') : t('media.errInUse')) : undefined}
                        onClick={() => requireOwner(t('media.unlockHint'), () => setConfirmDeleteItem(item))}
                      >
                        <Trash2 size={13} /> {t('common.delete')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {items.length > 0 && (
          <aside className="mviz-side">
            {selectedItem ? (
              <MediaDetailPanel
                item={selectedItem}
                src={deriveMediaFileUrl(settings.site.url, selectedItem.key) ?? selectedItem.url}
                status={statusOf(selectedItem.key)}
                rows={selectedRows}
                libraryBytes={totalBytes}
                deleting={deleting}
                loading={loading}
                onDelete={() => requireOwner(t('media.unlockHint'), () => setConfirmDeleteItem(selectedItem))}
                onCopyPath={() => copyPath(selectedItem.url)}
                onRefresh={() => void refresh()}
                onClose={() => setSelectedKey(null)}
                onOpenTvTab={onOpenTvTab}
                onOpenSiteContentTab={onOpenSiteContentTab}
              />
            ) : (
              <MediaPickHint />
            )}
            <MediaStorageCard split={storage} />
          </aside>
        )}
      </div>

      {confirmDeleteItem && (
        <ConfirmDialog
          title={t('media.deleteOneTitle', { key: confirmDeleteItem.key })}
          text={
            (usageMap[confirmDeleteItem.key]?.length ?? 0) > 0
              ? t('media.deleteInUseWarn', { count: usageMap[confirmDeleteItem.key].length })
              : t('media.deleteUnusedWarn')
          }
          confirmLabel={t('common.delete')}
          danger
          onConfirm={() => void handleDeleteOne(confirmDeleteItem)}
          onClose={() => setConfirmDeleteItem(null)}
        />
      )}

      {confirmPruneUnused && (
        <ConfirmDialog
          title={t('media.pruneConfirmTitle', { count: unusedItems.length })}
          text={t('media.pruneConfirmText', { count: unusedItems.length })}
          confirmLabel={t('media.deleteUnusedBtn', { count: unusedItems.length })}
          danger
          onConfirm={() => void handlePruneUnused()}
          onClose={() => setConfirmPruneUnused(false)}
        />
      )}
    </div>
  );
}
