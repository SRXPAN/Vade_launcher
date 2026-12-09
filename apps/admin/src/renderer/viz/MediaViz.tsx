/**
 * Media library, visual v2: filter chips by use, a storage bar (shown vs shown nowhere) and the detail panel of the
 * selected file: where it is shown, what disappears without it and what deleting it would do ("before → after").
 * Pure presentation: MediaView supplies the data and runs the existing delete flow (owner PIN, confirm, main-process
 * usage guard).
 */
import {
  ArrowRight,
  CircleCheck,
  Copy,
  Film,
  Globe,
  Image as ImageIcon,
  LoaderCircle,
  QrCode,
  RefreshCw,
  Trash2,
  TriangleAlert,
  Tv,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { MediaItem } from '@vade/protocol';
import { fmtBytes, fmtDateTime } from '../format';
import { useI18n, type I18nKey } from '../i18n';
import {
  mediaBytesAfterDelete,
  summarizeMediaUse,
  type MediaFilterCounts,
  type MediaIdleReason,
  type MediaStorageSplit,
  type MediaUseRow,
  type MediaUseRowKind,
  type MediaUseStatus,
  type MediaVizFilter,
} from './mediaPlan';
import './viz.css';
import './media.css';

type T = ReturnType<typeof useI18n>['t'];

const FILTERS: ReadonlyArray<{ value: MediaVizFilter; key: I18nKey }> = [
  { value: 'all', key: 'mediaViz.filterAll' },
  { value: 'shown', key: 'mediaViz.filterShown' },
  { value: 'unused', key: 'mediaViz.filterUnused' },
  { value: 'image', key: 'mediaViz.filterImages' },
  { value: 'video', key: 'mediaViz.filterVideos' },
];

export function MediaFilterChips({
  value,
  counts,
  onChange,
}: {
  value: MediaVizFilter;
  counts: MediaFilterCounts;
  onChange: (f: MediaVizFilter) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mviz-chips" role="radiogroup" aria-label={t('mediaViz.filtersLabel')}>
      {FILTERS.map((f) => (
        <button
          key={f.value}
          type="button"
          role="radio"
          aria-checked={value === f.value}
          className={`viz-chip${value === f.value ? ' active' : ''}${f.value === 'image' ? ' mviz-chip-gap' : ''}`}
          onClick={() => onChange(f.value)}
        >
          {t(f.key, { count: counts[f.value] })}
        </button>
      ))}
    </div>
  );
}

const pct = (part: number, total: number) => (total > 0 ? Math.max(0, Math.min(100, (part / total) * 100)) : 0);

/** How the library's bytes split between files guests see and files shown nowhere. */
export function MediaStorageCard({ split }: { split: MediaStorageSplit }) {
  const { t } = useI18n();
  const afterPrune = mediaBytesAfterDelete(split.totalBytes, split.unusedBytes);
  return (
    <div className="viz-card mviz-storage">
      <div className="mviz-storage-head">
        <strong>{t('mediaViz.storageTitle')}</strong>
        <span className="dim">
          {split.unusedBytes > 0 ? t('mediaViz.storageUnusedNote', { size: fmtBytes(split.unusedBytes) }) : t('mediaViz.storageAllUsed')}
        </span>
      </div>
      <div className="mviz-bar" aria-hidden="true">
        <span className="shown" style={{ width: `${pct(split.shownBytes, split.totalBytes)}%` }} />
        <span className="unknown" style={{ width: `${pct(split.unknownBytes, split.totalBytes)}%` }} />
        <span className="unused" style={{ width: `${pct(split.unusedBytes, split.totalBytes)}%` }} />
      </div>
      <div className="viz-legend">
        <span>
          <i className="mviz-sw shown" />
          {t('mediaViz.legendShown', { size: fmtBytes(split.shownBytes) })}
        </span>
        <span>
          <i className="mviz-sw unused" />
          {t('mediaViz.legendUnused', { size: fmtBytes(split.unusedBytes) })}
        </span>
        {split.unknownBytes > 0 && (
          <span>
            <i className="mviz-sw unknown" />
            {t('mediaViz.legendUnknown', { size: fmtBytes(split.unknownBytes) })}
          </span>
        )}
      </div>
      {split.unusedCount > 0 && (
        <div className="mviz-storage-after">
          {t('mediaViz.pruneAfter', { before: fmtBytes(split.totalBytes), after: fmtBytes(afterPrune) })}
        </div>
      )}
    </div>
  );
}

const LIVE_DETAIL: Record<Exclude<MediaUseRowKind, 'gallery'>, I18nKey> = {
  slide: 'mediaViz.rowSlide',
  qr: 'mediaViz.rowQr',
  'qr-bg': 'mediaViz.rowQrBg',
};

const IDLE_DETAIL: Record<Exclude<MediaUseRowKind, 'gallery'>, Record<MediaIdleReason, I18nKey>> = {
  slide: { off: 'mediaViz.rowSlideOff', 'not-now': 'mediaViz.rowSlideNotNow', 'unused-part': 'mediaViz.rowSlideNotNow' },
  qr: { off: 'mediaViz.rowQrOff', 'not-now': 'mediaViz.rowQrNotNow', 'unused-part': 'mediaViz.rowQrGenerated' },
  'qr-bg': { off: 'mediaViz.rowQrOff', 'not-now': 'mediaViz.rowQrNotNow', 'unused-part': 'mediaViz.rowQrBgColor' },
};

function rowWhere(r: MediaUseRow, t: T): string {
  if (r.kind === 'gallery') return t('mediaViz.whereSite');
  if (r.screen) return r.screen.name ? t('mediaViz.whereTv', { name: r.screen.name }) : t('tv.tvNumber', { n: r.screen.number });
  return t(r.kind === 'slide' ? 'mediaViz.whereTvSlides' : 'mediaViz.whereTvQr');
}

function rowDetail(r: MediaUseRow, t: T): string {
  let text: string;
  if (r.kind === 'gallery') text = t('mediaViz.rowGallery', { pos: r.position, total: r.total });
  else if (r.live) text = t(LIVE_DETAIL[r.kind], { pos: r.position, total: r.total });
  else text = t(IDLE_DETAIL[r.kind][r.idle ?? 'not-now'], { n: r.index });
  return r.label ? `${text} · ${r.label}` : text;
}

function rowAfter(r: MediaUseRow, t: T): string {
  if (!r.live) return t('mediaViz.afterNone');
  const counts = { before: r.total, after: Math.max(0, r.total - 1) };
  if (r.kind === 'slide') return t('mediaViz.afterSlides', counts);
  if (r.kind === 'qr') return t('mediaViz.afterQr', counts);
  if (r.kind === 'qr-bg') return t('mediaViz.afterQrBg');
  return t('mediaViz.afterGallery', counts);
}

function RowIcon({ kind }: { kind: MediaUseRowKind }) {
  if (kind === 'gallery') return <Globe size={18} />;
  if (kind === 'slide') return <Tv size={18} />;
  return <QrCode size={18} />;
}

export interface MediaDetailProps {
  item: MediaItem;
  /** Full public URL of the file (preview). */
  src: string;
  status: MediaUseStatus;
  rows: MediaUseRow[];
  /** Total size of the library now (for the "before → after" of a safe delete). */
  libraryBytes: number;
  deleting: boolean;
  loading: boolean;
  /** Opens the existing delete flow (owner PIN → confirm → guarded delete). */
  onDelete: () => void;
  onCopyPath: () => void;
  onRefresh: () => void;
  onClose: () => void;
  onOpenTvTab?: () => void;
  onOpenSiteContentTab?: () => void;
}

export function MediaDetailPanel(p: MediaDetailProps) {
  const { t, locale } = useI18n();
  const { item, status, rows } = p;
  const sum = summarizeMediaUse(rows);
  const ext = item.key.split('.').pop()?.toUpperCase() ?? '';

  let headline: string;
  let headTone: 'accent' | 'ok' | 'warn';
  if (status === 'shown') {
    headline = sum.live > 0 ? t('mediaViz.headShown', { count: sum.live }) : t('mediaViz.headIdle');
    headTone = sum.live > 0 ? 'accent' : 'warn';
  } else if (status === 'published') {
    headline = t('media.usedPublished');
    headTone = 'accent';
  } else if (status === 'unknown') {
    headline = t('mediaViz.headUnknown');
    headTone = 'warn';
  } else {
    headline = t('mediaViz.headUnused');
    headTone = 'ok';
  }

  let uses: ReactNode;
  if (rows.length > 0) {
    uses = rows.map((r, i) => (
      <div key={i} className={`mviz-use${r.live ? '' : ' idle'}`}>
        <span className={`mviz-use-icon ${r.kind === 'gallery' ? 'site' : 'tv'}`}>
          <RowIcon kind={r.kind} />
        </span>
        <span className="mviz-use-text">
          <strong>{rowWhere(r, t)}</strong>
          <span>{rowDetail(r, t)}</span>
        </span>
        <span className="mviz-use-after">
          <span>{t('mediaViz.withoutFile')}</span>
          <strong className={r.live ? 'bad' : ''}>{rowAfter(r, t)}</strong>
        </span>
      </div>
    ));
  } else if (status === 'published') {
    uses = <div className="mviz-use-note">{t('mediaViz.publishedText')}</div>;
  } else if (status === 'unknown') {
    uses = <div className="mviz-use-note">{t('mediaViz.unknownText')}</div>;
  } else {
    uses = <div className="mviz-use-note">{t('mediaViz.unusedText')}</div>;
  }

  const safe = status === 'unused';
  const replaceTv = status === 'shown' && sum.tv && p.onOpenTvTab;
  const replaceSite = status === 'shown' && sum.site && p.onOpenSiteContentTab;
  const blockedReason =
    status === 'shown'
      ? t('mediaViz.deleteBlocked')
      : status === 'published'
        ? t('mediaViz.publishedRisk')
        : status === 'unknown'
          ? t('mediaViz.unknownRisk')
          : '';

  return (
    <div className="mviz-detail" aria-live="polite">
      <div className="viz-card mviz-head">
        <div className="mviz-preview">
          {item.kind === 'video' ? (
            <video src={p.src} muted preload="metadata" controls playsInline />
          ) : (
            <img src={p.src} alt={item.key} />
          )}
        </div>
        <div className="mviz-head-text">
          <div className="mviz-head-top">
            <span className="mono mviz-name" title={item.key}>
              {item.key}
            </span>
            <button type="button" className="icon-btn" onClick={p.onClose} aria-label={t('common.close')} title={t('common.close')}>
              <X size={15} />
            </button>
          </div>
          <span className="dim mviz-kind">
            {item.kind === 'video' ? <Film size={13} /> : <ImageIcon size={13} />}
            {t(item.kind === 'video' ? 'mediaViz.kindVideo' : 'mediaViz.kindImage', { ext, size: fmtBytes(item.size) })}
          </span>
          <span className="dim mviz-kind">{t('mediaViz.uploadedAt', { date: fmtDateTime(item.uploadedAt, locale, t('common.todayTime')) })}</span>
          <strong className={`mviz-headline ${headTone}`}>{headline}</strong>
          <button type="button" className="btn small ghost mviz-copy" onClick={p.onCopyPath}>
            <Copy size={13} /> {t('media.copyPath')}
          </button>
        </div>
      </div>

      <div className="viz-card mviz-uses">
        <div className="viz-card-cap">{t('mediaViz.usesTitle')}</div>
        {uses}
      </div>

      {safe ? (
        <div className="viz-risk ok">
          <div className="viz-risk-title">
            <CircleCheck size={13} /> {t('mediaViz.safeTitle', { size: fmtBytes(item.size) })}
          </div>
          <div className="viz-ba">
            <div className="viz-ba-side">
              <span className="viz-ba-cap">{t('mediaViz.baLibraryNow')}</span>
              <span className="viz-ba-value">{fmtBytes(p.libraryBytes)}</span>
            </div>
            <ArrowRight size={20} className="viz-ba-arrow" />
            <div className="viz-ba-side after">
              <span className="viz-ba-cap">{t('mediaViz.baAfter')}</span>
              <span className="viz-ba-value">{fmtBytes(mediaBytesAfterDelete(p.libraryBytes, item.size))}</span>
              <span className="viz-delta good">{`−${fmtBytes(item.size)}`}</span>
            </div>
          </div>
          <span>{t('mediaViz.safeText')}</span>
          <div className="viz-actions">
            <button type="button" className="btn" onClick={p.onClose}>
              {t('mediaViz.keep')}
            </button>
            <button type="button" className="btn mviz-btn-ok" disabled={p.deleting} onClick={p.onDelete}>
              {p.deleting ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />} {t('common.delete')}
            </button>
          </div>
        </div>
      ) : (
        <div className="viz-risk warn">
          <div className="viz-risk-title">
            <TriangleAlert size={13} /> {t('mediaViz.ifDelete')}
          </div>
          {status === 'shown' && (
            <>
              {sum.live > 0 && (
                <div className="viz-ba">
                  <div className="viz-ba-side">
                    <span className="viz-ba-cap">{t('mediaViz.baPlacesNow')}</span>
                    <span className="viz-ba-value">{sum.live}</span>
                  </div>
                  <ArrowRight size={20} className="viz-ba-arrow" />
                  <div className="viz-ba-side after">
                    <span className="viz-ba-cap">{t('mediaViz.baAfter')}</span>
                    <span className="viz-ba-value">0</span>
                    <span className="viz-delta bad">{t('mediaViz.baEmptyPlaces', { count: sum.live })}</span>
                  </div>
                </div>
              )}
              <span>{sum.live > 0 ? t('mediaViz.inUseRisk') : t('mediaViz.idleRisk')}</span>
              <span className="dim">{t('mediaViz.noReplaceHere')}</span>
            </>
          )}
          <span className="mviz-blocked">{blockedReason}</span>
          <div className="viz-actions">
            {replaceTv && (
              <button type="button" className="btn primary" onClick={p.onOpenTvTab}>
                <Tv size={14} /> {t('mediaViz.replaceTv')}
              </button>
            )}
            {replaceSite && (
              <button type="button" className="btn primary" onClick={p.onOpenSiteContentTab}>
                <Globe size={14} /> {t('mediaViz.replaceSite')}
              </button>
            )}
            {status === 'unknown' && (
              <button type="button" className="btn" disabled={p.loading} onClick={p.onRefresh}>
                {p.loading ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />} {t('common.refresh')}
              </button>
            )}
            <button type="button" className="btn danger" disabled title={blockedReason}>
              <Trash2 size={14} /> {t('mediaViz.deleteAnyway')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Placeholder of the detail column while no file is selected. */
export function MediaPickHint() {
  const { t } = useI18n();
  return <div className="viz-card mviz-hint dim">{t('mediaViz.pickHint')}</div>;
}
