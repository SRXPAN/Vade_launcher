import { CircleHelp, Images, LoaderCircle, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { deriveMediaApiUrl, deriveMediaFileUrl, type MediaItem, type SiteContent, type TvDisplayConfig } from '@vade/protocol';
import { collectMediaUsage } from '../../shared/mediaUsage';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import type { MediaView } from '../MediaView';
import { useRole } from '../role';
import { EmptyState, useToast } from '../ui';
import { mediaUseRows, mediaUseStatus } from '../viz/mediaPlan';
import { EasyCard, EasyNote } from './kit';
import { canDelete, listProblem, readUpload, wallOf, type MediaProblem, type Refusal } from './mediaModel';
import { AddCard, AddedList, DeleteDialog, FileDialog, FileWall, HowToDialog, ProblemCard, Refusals, type UsePlace } from './mediaParts';
import './media.css';

interface Library {
  items: MediaItem[];
  tv: TvDisplayConfig;
  site: SiteContent;
  /** Files in use according to the main process; null: the published website could not be checked, so nothing may be deleted */
  usedKeys: Set<string> | null;
}

/** The club's pictures and videos on one wall: add one, see where it is shown, delete a spare one. */
export function MediaSimple({ settings, onOpenSiteTab, onOpenTvTab, onOpenSiteContentTab }: ComponentProps<typeof MediaView>) {
  const { t } = useI18n();
  const toast = useToast();
  const { isOwner, requireOwner } = useRole();
  const [library, setLibrary] = useState<Library | null>(null);
  const [failed, setFailed] = useState<{ problem: MediaProblem; detail: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<{ added: Array<{ item: MediaItem; again: boolean }>; refused: Refusal[] } | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [deleteKey, setDeleteKey] = useState<string | null>(null);
  const [howTo, setHowTo] = useState<{ item: MediaItem; place: UsePlace } | null>(null);
  /** Only the newest answer counts: a slow old one must not bring a deleted file back. */
  const request = useRef(0);

  const siteUrl = settings.site.url;
  const connected = deriveMediaApiUrl(siteUrl) !== null;
  const srcOf = (item: MediaItem) => deriveMediaFileUrl(siteUrl, item.key) ?? item.url;

  const refresh = useCallback(async () => {
    const mine = ++request.current;
    if (!connected) {
      setLibrary(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [tv, site, list, used] = await Promise.all([api.getTvConfig(), api.siteContentGet(), api.mediaList(), api.mediaUsedKeys()]);
      if (mine !== request.current) return;
      setLibrary(list.ok ? { items: list.items, tv, site, usedKeys: used.ok ? new Set(used.keys) : null } : null);
      setFailed(list.ok ? null : { problem: listProblem(list), detail: list.error ?? '' });
    } catch (e) {
      if (mine !== request.current) return;
      setLibrary(null);
      setFailed({ problem: 'offline', detail: errorText(e) });
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [connected, siteUrl]);

  useEffect(() => {
    void refresh();
    return () => void request.current++;
  }, [refresh]);

  const wall = useMemo(() => {
    if (!library) return null;
    const { items, tv, site, usedKeys } = library;
    const usage = collectMediaUsage(tv, site);
    const now = Date.now();
    return wallOf(
      items,
      (key) => mediaUseStatus(key, usage, usedKeys),
      (key) => mediaUseRows(key, tv, site, now),
    );
  }, [library]);
  const fileOf = (key: string | null) => (key && wall ? [...wall.used, ...wall.unknown, ...wall.unused].find((f) => f.item.key === key) : undefined);
  const opened = fileOf(openKey);
  const toDelete = fileOf(deleteKey);

  const upload = async () => {
    setUploading(true);
    setResult(null);
    try {
      const summary = await api.mediaUploadPick();
      if (summary.canceled) return;
      const read = readUpload(summary.results);
      setResult(read);
      if (read.added.length > 0) await refresh();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setUploading(false);
    }
  };

  const remove = async (key: string) => {
    setDeleting(true);
    try {
      // The main process checks the use once more and refuses a file that is shown somewhere.
      const res = await api.mediaDelete(key);
      if (res.ok) {
        toast('ok', t('ez.media.deleted'));
        setResult((r) => r && { ...r, added: r.added.filter((x) => x.item.key !== key) });
      } else if (res.code === 'in_use') toast('error', t('ez.media.deleteInUse'));
      else if (res.code === 'usage_unknown') toast('error', t('ez.media.deleteUnknown'));
      else toast('error', `${t('ez.media.deleteFailed')} ${res.error ? `(${res.error})` : ''}`.trim());
      await refresh();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setDeleting(false);
    }
  };

  const askDelete = (key: string) => {
    setOpenKey(null);
    requireOwner(t('media.unlockHint'), () => setDeleteKey(key));
  };

  const goUse = async () => {
    if (!howTo) return;
    if (howTo.place === 'tv') return onOpenTvTab?.();
    try {
      await navigator.clipboard.writeText(howTo.item.url);
      onOpenSiteContentTab?.();
    } catch {
      toast('error', t('ez.media.copyFailed'));
    }
  };

  const usePlaces: UsePlace[] = [...(onOpenTvTab ? (['tv'] as const) : []), ...(onOpenSiteContentTab ? (['site'] as const) : [])];
  const problem = connected ? failed : { problem: 'address' as const, detail: '' };
  const wallProps = { srcOf, busy: deleting, onOpen: setOpenKey, onDelete: askDelete };

  return (
    <div className="page ez-stack ez-media">
      {problem ? (
        <ProblemCard {...problem} busy={loading} onOpenSiteTab={onOpenSiteTab} onRetry={() => void refresh()} />
      ) : !wall ? (
        <div className="loading">{t('app.loading')}</div>
      ) : (
        <>
          <AddCard uploading={uploading} locked={!isOwner} onAdd={() => requireOwner(t('media.unlockHint'), () => void upload())}>
            {result && (
              <div className="ez-media-result" role="status">
                <Refusals refused={result.refused} />
                {result.added.length > 0 && <AddedList added={result.added} srcOf={srcOf} places={usePlaces} onUse={(item, place) => setHowTo({ item, place })} />}
              </div>
            )}
          </AddCard>

          {library?.items.length === 0 && (
            <EmptyState icon={<Images size={40} />} title={t('ez.media.empty')}>
              <p>{t('ez.media.emptyHelp')}</p>
            </EmptyState>
          )}
          {wall.unknown.length > 0 && (
            <EasyCard
              icon={CircleHelp}
              title={t('ez.media.unknownTitle')}
              action={
                <button type="button" className="btn" disabled={loading} onClick={() => void refresh()}>
                  {loading ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />} {t('common.retry')}
                </button>
              }
            >
              <EasyNote tone="warn">{t('ez.media.unknownHelp')}</EasyNote>
              <FileWall files={wall.unknown} {...wallProps} />
            </EasyCard>
          )}
          {wall.used.length > 0 && (
            <EasyCard icon={Images} title={t('ez.media.usedTitle')} help={t('ez.media.usedHelp')}>
              <FileWall files={wall.used} {...wallProps} />
            </EasyCard>
          )}
          {wall.unused.length > 0 && (
            <EasyCard icon={Trash2} title={t('ez.media.unusedTitle')} help={t('ez.media.unusedHelp')}>
              <FileWall files={wall.unused} {...wallProps} />
              {wall.unused.length > 3 && <span className="ez-small">{t('ez.media.deleteAll', { full: t('ez.modeFull') })}</span>}
            </EasyCard>
          )}
        </>
      )}

      {opened && (
        <FileDialog
          file={opened}
          src={srcOf(opened.item)}
          places={usePlaces}
          busy={deleting}
          onUse={(place) => {
            setOpenKey(null);
            setHowTo({ item: opened.item, place });
          }}
          onDelete={() => askDelete(opened.item.key)}
          onOpenTvTab={onOpenTvTab}
          onOpenSiteContentTab={onOpenSiteContentTab}
          onClose={() => setOpenKey(null)}
        />
      )}
      {howTo && <HowToDialog item={howTo.item} src={srcOf(howTo.item)} place={howTo.place} onGo={() => void goUse()} onClose={() => setHowTo(null)} />}
      {toDelete && canDelete(toDelete) && <DeleteDialog file={toDelete} src={srcOf(toDelete.item)} onConfirm={() => void remove(toDelete.item.key)} onClose={() => setDeleteKey(null)} />}
    </div>
  );
}
