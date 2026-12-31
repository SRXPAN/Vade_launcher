/** Parts of the simple "Media library" tab: the wall of pictures, the window of one file and the steps to use it. */
import { CircleHelp, Clock, Film, Globe, Image as ImageIcon, LoaderCircle, Lock, PlugZap, RefreshCw, Trash2, Tv, Upload, WifiOff, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { MediaItem } from '@vade/protocol';
import { useI18n, type I18nKey } from '../i18n';
import { ConfirmDialog, Modal } from '../ui';
import { EasyCard, EasyNote } from './kit';
import { canDelete, givenName, IMAGE_MB, placesOf, replaceIn, VIDEO_MB, type MediaFile, type MediaPlace, type MediaProblem, type Refusal } from './mediaModel';

export type UsePlace = 'tv' | 'site';
type SrcOf = (item: MediaItem) => string;

/** "Summer cup" if the club named it, else "Picture of 14 January". */
export function useFileName() {
  const { t, locale } = useI18n();
  return ({ item, rows }: Pick<MediaFile, 'item' | 'rows'>): string => {
    const named = givenName(rows);
    if (named) return named;
    const at = new Date(item.uploadedAt);
    const video = item.kind === 'video';
    if (Number.isNaN(at.getTime())) return t(video ? 'ez.media.video' : 'ez.media.picture');
    const sameYear = at.getFullYear() === new Date().getFullYear();
    const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) }).format(at);
    return t(video ? 'ez.media.videoOf' : 'ez.media.pictureOf', { date });
  };
}

function Picture({ item, src, alt, controls }: { item: MediaItem; src: string; alt: string; controls?: boolean }) {
  const { t } = useI18n();
  return (
    <span className="ez-media-pic">
      {item.kind === 'video' ? (
        <>
          {/* "#t" makes the browser draw the first frame instead of a black box */}
          <video src={`${src}#t=0.1`} aria-label={alt} muted playsInline preload="metadata" controls={controls} />
          {!controls && (
            <span className="ez-media-kind">
              <Film size={14} aria-hidden="true" /> {t('ez.media.video')}
            </span>
          )}
        </>
      ) : (
        <img src={src} alt={alt} loading="lazy" />
      )}
    </span>
  );
}

const PLACE_ICON: Record<MediaPlace['at'], LucideIcon> = { tv: Tv, site: Globe, idle: Clock, published: Tv, unknown: CircleHelp, nowhere: CircleHelp };
const PLACE_TEXT: Record<Exclude<MediaPlace['at'], 'tv'>, I18nKey> = {
  site: 'ez.media.onSite',
  idle: 'ez.media.idle',
  published: 'ez.media.published',
  unknown: 'ez.media.unknown',
  nowhere: 'ez.media.nowhere',
};

function Places({ file }: { file: MediaFile }) {
  const { t } = useI18n();
  return (
    <span className="ez-media-places">
      {placesOf(file).map((p) => {
        const Icon = PLACE_ICON[p.at];
        return (
          <span key={p.at === 'tv' ? `tv:${p.screen.id}` : p.at} className={`is-${p.at}`}>
            <Icon size={16} aria-hidden="true" />
            {p.at === 'tv' ? t('ez.media.onTv', { name: p.screen.name || t('tv.tvNumber', { n: p.screen.number }) }) : t(PLACE_TEXT[p.at])}
          </span>
        );
      })}
    </span>
  );
}

export function FileWall({ files, srcOf, busy, onOpen, onDelete }: { files: MediaFile[]; srcOf: SrcOf; busy: boolean; onOpen: (key: string) => void; onDelete: (key: string) => void }) {
  const { t } = useI18n();
  const nameOf = useFileName();
  return (
    <div className="ez-media-wall">
      {files.map((file) => {
        const { item } = file;
        const name = nameOf(file);
        return (
          <article key={item.key} className="ez-media-tile">
            <button type="button" className="ez-media-open" onClick={() => onOpen(item.key)}>
              <Picture item={item} src={srcOf(item)} alt="" />
              <strong>{name}</strong>
              <Places file={file} />
            </button>
            {canDelete(file) && (
              <button type="button" className="btn" disabled={busy} aria-label={`${t('common.delete')}: ${name}`} onClick={() => onDelete(item.key)}>
                <Trash2 size={16} aria-hidden="true" /> {t('common.delete')}
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
}

/** One calm card instead of the whole tab: what is wrong and the one button that helps. */
export function ProblemCard({ problem, detail, busy, onOpenSiteTab, onRetry }: { problem: MediaProblem; detail: string; busy: boolean; onOpenSiteTab?: () => void; onRetry: () => void }) {
  const { t } = useI18n();
  const text: Record<MediaProblem, { title: I18nKey; help: I18nKey; setup: boolean }> = {
    address: { title: 'ez.media.setupTitle', help: 'ez.media.setupHelp', setup: true },
    insecure: { title: 'ez.media.setupTitle', help: 'ez.media.insecureHelp', setup: true },
    access: { title: 'ez.media.accessTitle', help: 'ez.media.accessHelp', setup: true },
    notReady: { title: 'ez.media.notReadyTitle', help: 'ez.media.notReadyHelp', setup: false },
    offline: { title: 'ez.media.offlineTitle', help: 'ez.media.offlineHelp', setup: false },
  };
  const { title, help, setup } = text[problem];
  return (
    <EasyCard icon={setup ? PlugZap : WifiOff} tone="accent" title={t(title)} help={t(help, { full: t('ez.modeFull') })}>
      <div className="ez-media-row">
        {setup && onOpenSiteTab ? (
          <button type="button" className="btn primary" onClick={onOpenSiteTab}>
            <PlugZap size={18} aria-hidden="true" /> {t('siteContent.openSiteTab')}
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={busy} onClick={onRetry}>
            <RefreshCw size={18} className={busy ? 'spin' : undefined} aria-hidden="true" /> {t('common.retry')}
          </button>
        )}
      </div>
      {problem === 'offline' && detail && <span className="ez-small">{detail}</span>}
    </EasyCard>
  );
}

const REFUSAL_TEXT: Record<Refusal['kind'], I18nKey> = {
  imageBig: 'ez.media.imageBig',
  videoBig: 'ez.media.videoBig',
  badFile: 'ez.media.badFile',
  insecure: 'ez.media.insecureHelp',
  access: 'ez.media.accessHelp',
  notReady: 'ez.media.notReadyHelp',
  offline: 'ez.media.sendFailed',
};

export function Refusals({ refused }: { refused: Refusal[] }) {
  const { t } = useI18n();
  if (refused.length === 0) return null;
  return (
    <EasyNote tone="warn">
      <strong>{t('ez.media.refused', { n: refused.reduce((sum, r) => sum + r.count, 0) })}</strong>
      {refused.map((r) => (
        <span key={r.kind} className="ez-media-why">
          {t(REFUSAL_TEXT[r.kind], { mb: r.kind === 'imageBig' ? IMAGE_MB : VIDEO_MB, tv: t('nav.tv'), add: t('ez.tv.add'), full: t('ez.modeFull') })}
          {r.names.length > 0 && ` (${r.names.join(', ')})`}
          {r.kind === 'offline' && r.detail && <span className="ez-small"> ({r.detail})</span>}
        </span>
      ))}
    </EasyNote>
  );
}

/** The one big button. What is allowed is said before the choice, not after. */
export function AddCard({ uploading, locked, onAdd, children }: { uploading: boolean; locked: boolean; onAdd: () => void; children?: ReactNode }) {
  const { t } = useI18n();
  const [dropped, setDropped] = useState(false);
  return (
    <EasyCard icon={Upload} title={t('ez.media.addTitle')} help={t('ez.media.addHelp')}>
      <button
        type="button"
        className="ez-media-add"
        disabled={uploading}
        onClick={() => {
          setDropped(false);
          onAdd();
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          setDropped(true);
        }}
      >
        {uploading ? <LoaderCircle size={34} className="spin" aria-hidden="true" /> : <Upload size={34} aria-hidden="true" />}
        <strong>{t(uploading ? 'ez.media.adding' : 'ez.media.add')}</strong>
        {locked && !uploading && (
          <span>
            <Lock size={14} aria-hidden="true" /> {t('ez.media.pin')}
          </span>
        )}
      </button>
      {dropped && <EasyNote tone="warn">{t('ez.media.dropped', { button: t('ez.media.add') })}</EasyNote>}
      <ul className="ez-media-rules">
        <li>
          <ImageIcon size={20} aria-hidden="true" /> {t('ez.media.imageRule', { mb: IMAGE_MB })}
        </li>
        <li>
          <Film size={20} aria-hidden="true" /> {t('ez.media.videoRule', { mb: VIDEO_MB })}
        </li>
      </ul>
      {children}
    </EasyCard>
  );
}

/** "Show it on a TV" and "Use it on the website": both open the steps first, because the file is chosen over there. */
export function UseButtons({ places, onUse }: { places: UsePlace[]; onUse: (place: UsePlace) => void }) {
  const { t } = useI18n();
  return (
    <>
      {places.includes('tv') && (
        <button type="button" className="btn primary" onClick={() => onUse('tv')}>
          <Tv size={18} aria-hidden="true" /> {t('ez.media.toTv')}
        </button>
      )}
      {places.includes('site') && (
        <button type="button" className="btn primary" onClick={() => onUse('site')}>
          <Globe size={18} aria-hidden="true" /> {t('ez.media.toSite')}
        </button>
      )}
    </>
  );
}

export function AddedList({ added, srcOf, places, onUse }: { added: Array<{ item: MediaItem; again: boolean }>; srcOf: SrcOf; places: UsePlace[]; onUse: (item: MediaItem, place: UsePlace) => void }) {
  const { t } = useI18n();
  return (
    <ul className="ez-media-added">
      {added.map(({ item, again }) => (
        <li key={item.key}>
          <Picture item={item} src={srcOf(item)} alt={t(item.kind === 'video' ? 'ez.media.video' : 'ez.media.picture')} />
          <div>
            <strong>{t(again ? 'ez.media.again' : 'ez.media.added')}</strong>
            <span>{t(again ? 'ez.media.nextAgain' : 'ez.media.next')}</span>
            <div className="ez-media-row">
              <UseButtons places={places} onUse={(place) => onUse(item, place)} />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One file, big: where it is seen, then either how to replace it or what can be done with it. */
export function FileDialog({ file, src, places, busy, onUse, onDelete, onOpenTvTab, onOpenSiteContentTab, onClose }: { file: MediaFile; src: string; places: UsePlace[]; busy: boolean; onUse: (place: UsePlace) => void; onDelete: () => void; onOpenTvTab?: () => void; onOpenSiteContentTab?: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const name = useFileName()(file);
  const { status } = file;
  const free = canDelete(file);
  const inside = replaceIn(file);
  const goTv = (status === 'published' || inside.banner || inside.qr) && onOpenTvTab;
  const goSite = (status === 'published' || inside.site) && onOpenSiteContentTab;
  return (
    <Modal wide title={name} onClose={onClose}>
      <div className="ez-media-dialog">
        <Picture item={file.item} src={src} alt={name} controls />
        <Places file={file} />
        {free ? (
          <p>{t('ez.media.freeText')}</p>
        ) : (
          <EasyNote>
            <strong>{t(status === 'unknown' ? 'ez.media.blockedUnknown' : 'ez.media.blocked')}</strong>
            {inside.banner && <span className="ez-media-why">{t('ez.media.replaceBanner', { tv: t('nav.tv'), add: t('ez.tv.add') })}</span>}
            {inside.qr && <span className="ez-media-why">{t('ez.media.replaceQr', { tv: t('nav.tv'), full: t('ez.modeFull'), banners: t('tv.tab.banners') })}</span>}
            {inside.site && <span className="ez-media-why">{t('ez.media.replaceSite', { site: t('nav.site'), full: t('ez.modeFull'), section: t('siteContent.tabBookingGames'), gallery: t('siteContent.galleryTitle') })}</span>}
            {status === 'published' && <span className="ez-media-why">{t('ez.media.replacePublished')}</span>}
          </EasyNote>
        )}
        <div className="ez-media-row">
          {free && <UseButtons places={places} onUse={onUse} />}
          {free && (
            <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
              <Trash2 size={18} aria-hidden="true" /> {t('common.delete')}
            </button>
          )}
          {goTv && (
            <button type="button" className="btn primary" onClick={goTv}>
              <Tv size={18} aria-hidden="true" /> {t('ez.media.open', { name: t('nav.tv') })}
            </button>
          )}
          {goSite && (
            <button type="button" className="btn primary" onClick={goSite}>
              <Globe size={18} aria-hidden="true" /> {t('ez.media.open', { name: t('nav.site') })}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** The file is picked in the detailed view of the other tab: the exact buttons, in order. */
export function HowToDialog({ item, src, place, onGo, onClose }: { item: MediaItem; src: string; place: UsePlace; onGo: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const tv = place === 'tv';
  const tab = t(tv ? 'nav.tv' : 'nav.site');
  const full = t('ez.modeFull');
  const steps = tv
    ? [t('ez.media.tv1', { tab }), t('ez.media.step2', { full, section: t('tv.tab.banners') }), t('ez.media.tv3', { pick: t('tv.pickFromMedia') }), t('ez.media.tv4', { save: t('common.save') })]
    : [
        t('ez.media.site1', { tab }),
        t('ez.media.step2', { full, section: t('siteContent.tabBookingGames') }),
        t('ez.media.site3', { gallery: t('siteContent.galleryTitle'), add: t('siteContent.addGalleryItem') }),
        t('ez.media.site4', { save: t('common.save'), publish: t('siteContent.publishBtn') }),
      ];
  return (
    <Modal wide title={t(tv ? 'ez.media.toTv' : 'ez.media.toSite')} onClose={onClose}>
      <div className="ez-media-dialog is-steps">
        <Picture item={item} src={src} alt="" />
        <ol className="ez-media-steps">
          {steps.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ol>
        <div className="ez-media-row">
          <button type="button" className="btn primary" autoFocus onClick={onGo}>
            {tv ? <Tv size={18} aria-hidden="true" /> : <Globe size={18} aria-hidden="true" />} {t('ez.media.open', { name: tab })}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function DeleteDialog({ file, src, onConfirm, onClose }: { file: MediaFile; src: string; onConfirm: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const name = useFileName()(file);
  return (
    <ConfirmDialog
      danger
      title={t('ez.media.deleteTitle')}
      confirmLabel={t('common.delete')}
      text={
        <div className="ez-media-confirm">
          <Picture item={file.item} src={src} alt={name} />
          <strong>{name}</strong>
          <span>{t('ez.media.deleteText')}</span>
        </div>
      }
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
