/**
 * Visual v2, Site → Content: "now on the site → after publishing". Before the owner publishes, two device frames
 * show a simplified club site drawn from the content data: what the website serves now and what it will serve
 * after publishing the draft. Every change is outlined and numbered (removed things in the "now" frame), the side
 * list explains each one in plain words, and two cards say who sees it and when and what to watch out for.
 * Publishing itself still goes through SiteContentView's existing publish action (Owner role, save-before-publish).
 */
import {
  ArrowRight,
  ArrowUpRight,
  CalendarCheck,
  CircleCheck,
  Eye,
  EyeOff,
  Globe,
  ImageOff,
  LoaderCircle,
  Monitor,
  Play,
  RefreshCw,
  Smartphone,
  Star,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sanitizeSiteContent, type SiteContent, type SiteContentLang, type SiteContentSocialNetwork, type TvDisplayConfig } from '@vade/protocol';
import type { SiteContentStatus } from '../../shared/api';
import { api, errorText } from '../api';
import { fmtDateTime } from '../format';
import { useI18n, type I18nKey } from '../i18n';
import { fillVars, resolveLocalized, SITE_CONTENT_LANG_LABELS, SITE_CONTENT_LANGS, upcomingExceptions, WEEK_DAYS, type WeekDay } from '../siteContent/helpers';
import {
  diffSiteContent,
  findTvPriceMentions,
  galleryImageUrl,
  isVideoItem,
  markerIndex,
  promoVisible,
  riskLevel,
  siteEl,
  siteRisks,
  streamVisible,
  todayHours,
  visibleFaq,
  type SiteBlock,
  type SiteChange,
  type SiteChangeKind,
  type SiteChangeTone,
  type SiteRisk,
  type SiteRiskKind,
  type SiteSide,
} from './sitePlan';
import './viz.css';
import './site.css';

type Device = 'phone' | 'desktop';
type T = (key: I18nKey, params?: Record<string, string | number>) => string;

const CHANGE_KEY: Record<SiteChangeKind, I18nKey> = {
  zonePrice: 'siteViz.chZonePrice',
  ratePrice: 'siteViz.chRatePrice',
  zoneAdded: 'siteViz.chZoneAdded',
  zoneRemoved: 'siteViz.chZoneRemoved',
  zoneRenamed: 'siteViz.chZoneRenamed',
  zoneEdited: 'siteViz.chZoneEdited',
  packagePrice: 'siteViz.chPackagePrice',
  packageAdded: 'siteViz.chPackageAdded',
  packageRemoved: 'siteViz.chPackageRemoved',
  packageRenamed: 'siteViz.chPackageRenamed',
  packageEdited: 'siteViz.chPackageEdited',
  dayHours: 'siteViz.chDayHours',
  excAdded: 'siteViz.chExcAdded',
  excRemoved: 'siteViz.chExcRemoved',
  excEdited: 'siteViz.chExcEdited',
  promoShown: 'siteViz.chPromoShown',
  promoHidden: 'siteViz.chPromoHidden',
  promoText: 'siteViz.chPromoText',
  promoEdited: 'siteViz.chPromoEdited',
  streamShown: 'siteViz.chStreamShown',
  streamHidden: 'siteViz.chStreamHidden',
  streamEdited: 'siteViz.chStreamEdited',
  bookingShown: 'siteViz.chBookingShown',
  bookingHidden: 'siteViz.chBookingHidden',
  bookingEdited: 'siteViz.chBookingEdited',
  gamesAdded: 'siteViz.chGamesAdded',
  gamesRemoved: 'siteViz.chGamesRemoved',
  highlightsAdded: 'siteViz.chHighlightsAdded',
  highlightsRemoved: 'siteViz.chHighlightsRemoved',
  photoAdded: 'siteViz.chPhotoAdded',
  videoAdded: 'siteViz.chVideoAdded',
  photoRemoved: 'siteViz.chPhotoRemoved',
  videoRemoved: 'siteViz.chVideoRemoved',
  galleryCaption: 'siteViz.chGalleryCaption',
  reviewsStats: 'siteViz.chReviewsStats',
  reviewsLinks: 'siteViz.chReviewsLinks',
  quoteAdded: 'siteViz.chQuoteAdded',
  quoteRemoved: 'siteViz.chQuoteRemoved',
  quoteEdited: 'siteViz.chQuoteEdited',
  faqAdded: 'siteViz.chFaqAdded',
  faqRemoved: 'siteViz.chFaqRemoved',
  faqEdited: 'siteViz.chFaqEdited',
  linkAdded: 'siteViz.chLinkAdded',
  linkRemoved: 'siteViz.chLinkRemoved',
  linkEdited: 'siteViz.chLinkEdited',
  socialAdded: 'siteViz.chSocialAdded',
  socialRemoved: 'siteViz.chSocialRemoved',
  socialEdited: 'siteViz.chSocialEdited',
  listOrder: 'siteViz.chListOrder',
};

const BLOCK_KEY: Record<SiteBlock, I18nKey> = {
  stream: 'siteViz.bStream',
  promo: 'siteViz.bPromo',
  booking: 'siteViz.bBooking',
  about: 'siteViz.bAbout',
  links: 'siteViz.bLinks',
  gallery: 'siteViz.bGallery',
  prices: 'siteViz.bPrices',
  hours: 'siteViz.bHours',
  reviews: 'siteViz.bReviews',
  faq: 'siteViz.bFaq',
  socials: 'siteViz.bSocials',
};

const DAY_FULL: Record<WeekDay, I18nKey> = {
  mon: 'siteViz.dayMon',
  tue: 'siteViz.dayTue',
  wed: 'siteViz.dayWed',
  thu: 'siteViz.dayThu',
  fri: 'siteViz.dayFri',
  sat: 'siteViz.daySat',
  sun: 'siteViz.daySun',
};

const DAY_SHORT: Record<WeekDay, I18nKey> = {
  mon: 'siteViz.dMon',
  tue: 'siteViz.dTue',
  wed: 'siteViz.dWed',
  thu: 'siteViz.dThu',
  fri: 'siteViz.dFri',
  sat: 'siteViz.dSat',
  sun: 'siteViz.dSun',
};

const TAG_KEY: Record<SiteChangeTone, I18nKey> = {
  add: 'siteViz.tagAdd',
  remove: 'siteViz.tagRemove',
  change: 'siteViz.tagChange',
};

const RISK_KEY: Record<SiteRiskKind, I18nKey> = {
  needsPull: 'siteContent.errNeedsPull',
  noSiteUrl: 'siteContent.noSiteUrl',
  overLimit: 'siteViz.rOverLimit',
  remoteFailed: 'siteViz.rRemoteFailed',
  dropped: 'siteViz.rDropped',
  droppedGallery: 'siteViz.rDroppedGallery',
  promoExpired: 'siteViz.rPromoExpired',
  promoLater: 'siteViz.rPromoLater',
  streamExpired: 'siteViz.rStreamExpired',
  pricesEmpty: 'siteViz.rPricesEmpty',
  galleryEmpty: 'siteViz.rGalleryEmpty',
  tvSlide: 'siteViz.rTvSlide',
  tvTicker: 'siteViz.rTvTicker',
  imageFailed: 'siteViz.rImageFailed',
  missingTranslations: 'siteViz.rMissingTr',
  dirty: 'siteViz.rDirty',
};

/** Brand names of the networks, as the site shows them. */
const NETWORK_LABEL: Record<SiteContentSocialNetwork, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  telegram: 'Telegram',
  discord: 'Discord',
  youtube: 'YouTube',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp',
  viber: 'Viber',
  x: 'X',
};

const PRICE_KINDS: ReadonlySet<SiteChangeKind> = new Set<SiteChangeKind>(['zonePrice', 'ratePrice', 'packagePrice']);

function hoursLabel(t: T, h: string): string {
  if (!h) return '—';
  if (h === 'closed') return t('siteViz.fClosed');
  if (h === '24h') return t('siteViz.f24h');
  return h.replace('-', '–');
}

const priceLabel = (t: T, v: string | number) => (v === '' ? '—' : t('siteViz.price', { price: v }));
const networkLabel = (n: string | number) => NETWORK_LABEL[n as SiteContentSocialNetwork] ?? String(n);

/** The sentence and the "where" line of one change. */
function describe(t: T, c: SiteChange): { title: string; sub: string } {
  const p: Record<string, string | number> = { ...c.p };
  if (PRICE_KINDS.has(c.kind)) {
    p.from = priceLabel(t, p.from);
    p.to = priceLabel(t, p.to);
  }
  if (c.kind === 'dayHours') {
    p.day = t(DAY_FULL[p.day as WeekDay]);
    p.from = hoursLabel(t, String(p.from));
    p.to = hoursLabel(t, String(p.to));
  }
  if (c.kind === 'excAdded' || c.kind === 'excEdited') p.hours = hoursLabel(t, String(p.hours));
  if ((c.kind === 'streamShown' || c.kind === 'streamHidden') && !p.text) p.text = t('siteViz.fLiveFallback');
  if (c.kind === 'listOrder') p.block = t(BLOCK_KEY[p.block as SiteBlock]);
  if (c.kind === 'socialAdded' || c.kind === 'socialRemoved' || c.kind === 'socialEdited') p.network = networkLabel(p.network);
  const block = t(BLOCK_KEY[c.block]);
  const sub =
    c.p.hidden === 1
      ? t('siteViz.subHidden', { block })
      : typeof c.p.pos === 'number'
        ? t('siteViz.subPos', { block, pos: c.p.pos })
        : t('siteViz.sub', { block });
  return { title: t(CHANGE_KEY[c.kind], p), sub };
}

interface FrameProps {
  content: SiteContent;
  /** The other side: a block empty here but filled there still gets its heading, so the frames line up. */
  other: SiteContent | null;
  side: SiteSide;
  device: Device;
  lang: SiteContentLang;
  nowMs: number;
  marks: boolean;
  markers: Map<string, SiteChange[]>;
  siteUrl: string;
  failed: ReadonlySet<string>;
  onImgError: (src: string) => void;
}

/** A simplified but recognisable club website drawn from `SiteContent`, in a phone or desktop frame. */
function SiteFrame(f: FrameProps) {
  const { t } = useI18n();
  const c = f.content;
  const o = f.other;
  const L = (v: Parameters<typeof resolveLocalized>[0]) => resolveLocalized(v, f.lang);
  const phone = f.device === 'phone';

  const mk = (el: string, cls: string, children: ReactNode, key?: string | number) => {
    const list = f.marks ? f.markers.get(`${f.side}|${el}`) : undefined;
    const removed = list?.every((x) => x.tone === 'remove');
    return (
      <div key={key} className={`${cls}${list ? ` sv-m ${removed ? 'remove' : 'mark'}` : ''}`} data-sv-el={`${f.side}|${el}`}>
        {children}
        {list && (
          <span className="sv-m-badges">
            {list.map((x) => (
              <b key={x.n}>{x.n}</b>
            ))}
          </span>
        )}
      </div>
    );
  };
  const head = (b: SiteBlock) => mk(siteEl.block(b), 'sv-h', t(BLOCK_KEY[b]));
  const empty = <div className="sv-empty">{t('siteViz.fEmpty')}</div>;
  const n = (v: readonly unknown[] | undefined) => v?.length ?? 0;

  const today = todayHours(c, f.nowMs);
  const live = c.liveStream;
  const promo = c.promoBar;
  const highlights = (c.highlights ?? []).map((h) => L(h)).filter(Boolean);
  const games = (c.games ?? []).map((g) => L(g)).filter(Boolean);
  const gamesShown = phone ? 8 : 14;
  const exceptions = upcomingExceptions(c.hours?.exceptions, f.nowMs);
  const hasHours = (x: SiteContent | null) => Boolean(x && (WEEK_DAYS.some((d) => x.hours?.[d]) || upcomingExceptions(x.hours?.exceptions, f.nowMs).length));
  const faq = visibleFaq(c);
  const reviews = c.reviews;
  const hasReviews = (x: SiteContent | null) => Boolean(x?.reviews && (x.reviews.rating !== undefined || n(x.reviews.quotes) > 0));

  return (
    <div className={`sv-frame ${f.device} ${f.side}`}>
      <div className="sv-top">
        <span className="sv-logo">V</span>
        <span className="sv-brand">VADE CYBER CLUB</span>
        <span className="spacer" />
        {phone ? <span className="sv-burger" /> : <Globe size={14} className="sv-top-ico" />}
      </div>
      <div className="sv-scroll">
        {today && <div className="sv-today">{t('siteViz.fToday', { hours: hoursLabel(t, today) })}</div>}

        {streamVisible(c, f.nowMs) &&
          mk(
            siteEl.stream,
            'sv-live',
            <>
              <span className="sv-live-badge">{t('siteViz.fLive')}</span>
              <span className="sv-stack">
                <b>{L(live?.text) || t('siteViz.fLiveFallback')}</b>
                {L(live?.subtitle) && <span>{L(live?.subtitle)}</span>}
              </span>
              <ArrowUpRight size={13} />
            </>,
          )}

        {promoVisible(c, f.nowMs) &&
          mk(
            siteEl.promo,
            'sv-promo',
            <>
              <span className="sv-promo-badge">{t('siteViz.fPromo')}</span>
              <span>{L(promo?.text)}</span>
            </>,
          )}

        {c.booking?.url &&
          mk(
            siteEl.booking,
            'sv-cta',
            <>
              <CalendarCheck size={15} />
              <span className="sv-stack">
                <b>{fillVars(L(c.booking.title) || t('siteViz.fBook'))}</b>
                {L(c.booking.subtitle) && <span>{fillVars(L(c.booking.subtitle))}</span>}
              </span>
            </>,
          )}

        {highlights.length > 0 && mk(siteEl.highlights, 'sv-specs', highlights.join(' · '))}
        {games.length > 0 &&
          mk(
            siteEl.games,
            'sv-games',
            <>
              {games.slice(0, gamesShown).map((g, i) => (
                <span key={i} className="sv-pill">
                  {g}
                </span>
              ))}
              {games.length > gamesShown && <span className="sv-pill">+{games.length - gamesShown}</span>}
            </>,
          )}

        {(n(c.links) > 0 || n(o?.links) > 0) && (
          <section className="sv-sec">
            {head('links')}
            {n(c.links) === 0 ? (
              empty
            ) : (
              <div className="sv-links">
                {(c.links ?? []).map((l, i) =>
                  mk(
                    siteEl.link(i),
                    'sv-link',
                    <>
                      <span>{L(l.title) || l.url.replace(/^(https:\/\/|tel:)/i, '')}</span>
                      <ArrowUpRight size={12} />
                    </>,
                    i,
                  ),
                )}
              </div>
            )}
          </section>
        )}

        {(n(c.gallery) > 0 || n(o?.gallery) > 0) && (
          <section className="sv-sec">
            {head('gallery')}
            {n(c.gallery) === 0 ? (
              empty
            ) : (
              <div className="sv-gal">
                {(c.gallery ?? []).map((g, i) => {
                  const url = galleryImageUrl(g.src, f.siteUrl);
                  const video = isVideoItem(g);
                  const broken = !video && (!url || f.failed.has(g.src));
                  return mk(
                    siteEl.gal(i),
                    `sv-tile${broken ? ' broken' : ''}${video ? ' video' : ''}`,
                    video ? (
                      <Play size={18} aria-label={t('siteViz.fVideo')} />
                    ) : broken || !url ? (
                      <ImageOff size={16} aria-label={t('siteViz.fNoImage')} />
                    ) : (
                      <img src={url} alt="" loading="lazy" onError={() => f.onImgError(g.src)} />
                    ),
                    i,
                  );
                })}
              </div>
            )}
          </section>
        )}

        {(n(c.zones) + n(c.packages) > 0 || n(o?.zones) + n(o?.packages) > 0) && (
          <section className="sv-sec">
            {head('prices')}
            {n(c.zones) + n(c.packages) === 0 && empty}
            {n(c.zones) > 0 && (
              <div className="sv-zones">
                {(c.zones ?? []).map((z, i) =>
                  mk(
                    siteEl.zone(i),
                    `sv-zone${z.featured ? ' featured' : ''}`,
                    <>
                      <span className="sv-zone-name">
                        {L(z.name)}
                        {L(z.badge) && <span className="sv-badge">{L(z.badge)}</span>}
                      </span>
                      {(z.rates?.length ?? 0) > 0 ? (
                        z.rates!.map((r, ri) => (
                          <span key={ri} className="sv-rate">
                            <span>{L(r.days)}</span>
                            <b>{t('siteViz.price', { price: r.price })}</b>
                            {/* bundles of hours, as the price table of the site shows them */}
                            {r.blocks?.length ? <small className="sv-blocks">{r.blocks.map((b) => `${b.h} ${t('siteViz.hourShort')} — ${t('siteViz.price', { price: b.price })}`).join(' · ')}</small> : null}
                          </span>
                        ))
                      ) : (
                        <span className="sv-zone-price">
                          {typeof z.price === 'number' ? t('siteViz.price', { price: z.price }) : '—'}{' '}
                          <small>{L(z.unit) || t('siteViz.fPerHour')}</small>
                        </span>
                      )}
                    </>,
                    i,
                  ),
                )}
              </div>
            )}
            {n(c.packages) > 0 && (
              <div className="sv-pkgs">
                {(c.packages ?? []).map((p, i) =>
                  mk(
                    siteEl.pkg(i),
                    'sv-pkg',
                    <>
                      <span className="sv-stack">
                        <b>{L(p.name)}</b>
                        {(L(p.hours) || L(p.details)) && <span>{[L(p.hours), L(p.details)].filter(Boolean).join(' · ')}</span>}
                      </span>
                      <b className="sv-pkg-price">
                        {typeof p.price === 'number' ? t('siteViz.price', { price: p.price }) : '—'}
                        {L(p.unit) && <small> {L(p.unit)}</small>}
                      </b>
                    </>,
                    i,
                  ),
                )}
              </div>
            )}
          </section>
        )}

        {(hasHours(c) || hasHours(o)) && (
          <section className="sv-sec">
            {head('hours')}
            <div className="sv-hours">
              {WEEK_DAYS.map((d) =>
                mk(
                  siteEl.day(d),
                  'sv-row',
                  <>
                    <span>{t(DAY_SHORT[d])}</span>
                    <span className="mono">{hoursLabel(t, c.hours?.[d] ?? '')}</span>
                  </>,
                  d,
                ),
              )}
              {exceptions.map((e) =>
                mk(
                  siteEl.exc(e.date),
                  'sv-row exc',
                  <>
                    <span>
                      {`${e.date.slice(8, 10)}.${e.date.slice(5, 7)}`}
                      {L(e.note) && ` · ${L(e.note)}`}
                    </span>
                    <span className="mono">{hoursLabel(t, e.hours)}</span>
                  </>,
                  e.date,
                ),
              )}
            </div>
          </section>
        )}

        {(hasReviews(c) || hasReviews(o)) && (
          <section className="sv-sec">
            {head('reviews')}
            {!hasReviews(c) && empty}
            {reviews?.rating !== undefined &&
              mk(
                siteEl.rating,
                'sv-rating',
                <>
                  <Star size={12} fill="currentColor" />
                  {t('siteViz.fRating', { rating: reviews.rating, count: reviews.count ?? 0 })}
                </>,
              )}
            {(reviews?.quotes ?? []).map((q, i) =>
              mk(
                siteEl.quote(i),
                'sv-quote',
                <>
                  <b>{q.author}</b>
                  <span>{L(q.text)}</span>
                </>,
                i,
              ),
            )}
          </section>
        )}

        {(faq.length > 0 || (o ? visibleFaq(o).length > 0 : false)) && (
          <section className="sv-sec">
            {head('faq')}
            {faq.length === 0 ? empty : faq.map((q, i) => mk(siteEl.faq(i), 'sv-faq', L(q.q), i))}
          </section>
        )}

        {(n(c.socials) > 0 || n(o?.socials) > 0) && (
          <section className="sv-sec">
            {head('socials')}
            {n(c.socials) === 0 ? (
              empty
            ) : (
              <div className="sv-socials">{(c.socials ?? []).map((s, i) => mk(siteEl.social(i), 'sv-soc', networkLabel(s.network), i))}</div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

interface Props {
  draft: SiteContent;
  dirty: boolean;
  /** settings.site.url (the webhook URL the site endpoints are derived from). */
  siteUrl: string;
  status: SiteContentStatus | null;
  /** The existing publish rules (Owner, site URL, size limit, not saving). */
  publishDisabled: boolean;
  publishing: boolean;
  overLimit: { size: string; max: number } | null;
  missingTranslations: number;
  note: string;
  onPublish: () => void;
  onClose: () => void;
}

type Remote = { state: 'loading' } | { state: 'ok'; content: SiteContent } | { state: 'error'; error: string };

export function SiteViz(props: Props) {
  const { t, lang: appLang, locale } = useI18n();
  const { onClose } = props;
  const [device, setDevice] = useState<Device>('phone');
  const [marks, setMarks] = useState(true);
  const [siteLang, setSiteLang] = useState<SiteContentLang>(appLang);
  const [remote, setRemote] = useState<Remote>({ state: 'loading' });
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tv, setTv] = useState<TvDisplayConfig | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      alive.current = false;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // "Now on the site": a read-only GET of the public content, nothing is saved or sent.
  const load = useCallback(async () => {
    setRemote({ state: 'loading' });
    setNowMs(Date.now());
    try {
      const res = await api.siteContentRemote();
      if (!alive.current) return;
      if (res.ok && res.content) setRemote({ state: 'ok', content: res.content });
      else setRemote({ state: 'error', error: res.code === 'no_site_url' ? t('siteContent.noSiteUrl') : res.error || res.code || '—' });
    } catch (e) {
      if (alive.current) setRemote({ state: 'error', error: errorText(e) });
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Local TV config (no network): only for the "TV still shows the old price" check.
  useEffect(() => {
    api
      .getTvConfig()
      .then((cfg) => alive.current && setTv(cfg))
      .catch(() => undefined);
  }, []);

  const onImgError = useCallback((src: string) => {
    setFailed((prev) => (prev.has(src) ? prev : new Set(prev).add(src)));
  }, []);

  const after = useMemo(() => sanitizeSiteContent(props.draft) ?? props.draft, [props.draft]);
  const live = remote.state === 'ok' ? remote.content : null;
  const diff = useMemo(() => (live ? diffSiteContent(live, after, { lang: siteLang, nowMs }) : null), [live, after, siteLang, nowMs]);
  const changes = diff?.changes ?? [];
  const markers = useMemo(() => markerIndex(diff?.changes ?? []), [diff]);
  const mentions = useMemo(() => findTvPriceMentions(diff?.priceRefs ?? [], tv), [diff, tv]);
  const failedNewImages = useMemo(() => {
    if (!live) return [];
    const liveSrcs = new Set((live.gallery ?? []).map((g) => g.src));
    return (after.gallery ?? []).flatMap((g, i) => (failed.has(g.src) && !liveSrcs.has(g.src) ? [i + 1] : []));
  }, [live, after, failed]);

  const risks = siteRisks({
    draft: props.draft,
    live,
    remoteError: remote.state === 'error' ? remote.error : null,
    nowMs,
    hasSiteUrl: Boolean(siteHost(props.siteUrl)),
    baselinePulled: Boolean(props.status?.baselinePulledAt),
    overLimit: props.overLimit,
    missingTranslations: props.missingTranslations,
    dirty: props.dirty,
    tvMentions: mentions,
    failedNewImages,
  });
  const level = riskLevel(risks);
  const host = siteHost(props.siteUrl);
  const tvLanNote = Boolean(tv?.localServerEnabled) && changes.some((c) => c.block === 'prices' || c.block === 'hours' || c.block === 'stream');
  const noChanges = diff !== null && changes.length === 0;

  const riskText = (r: SiteRisk) => {
    const p = { ...r.p };
    if (r.kind === 'promoLater') p.time = fmtDateTime(String(p.at), locale, t('common.todayTime'));
    if (r.kind === 'tvSlide' || r.kind === 'tvTicker') p.price = priceLabel(t, p.price);
    return t(RISK_KEY[r.kind], p);
  };

  const focusChange = (c: SiteChange) => {
    if (!c.el) return;
    rootRef.current?.querySelector(`[data-sv-el="${c.side}|${c.el}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const frameCommon = { device, lang: siteLang, nowMs, marks, markers, siteUrl: props.siteUrl, failed, onImgError };
  const publishClass = level !== 'ok' ? 'warn-solid' : noChanges ? '' : 'primary';

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sv-modal" role="dialog" aria-modal="true" aria-label={t('siteViz.title')} ref={rootRef}>
        <div className="modal-head sv-head">
          <Upload size={18} color="var(--accent)" />
          <h3>{t('siteViz.title')}</h3>
          {host && <span className="dim sv-host">{host}</span>}
          <span className="spacer" />
          <div className="segmented" role="radiogroup" aria-label={t('siteViz.device')}>
            <button type="button" role="radio" aria-checked={device === 'phone'} className={device === 'phone' ? 'active' : ''} onClick={() => setDevice('phone')}>
              <Smartphone size={13} /> {t('siteViz.phone')}
            </button>
            <button type="button" role="radio" aria-checked={device === 'desktop'} className={device === 'desktop' ? 'active' : ''} onClick={() => setDevice('desktop')}>
              <Monitor size={13} /> {t('siteViz.desktop')}
            </button>
          </div>
          <button type="button" className={`viz-chip ${marks ? 'active' : ''}`} onClick={() => setMarks((v) => !v)} aria-pressed={marks}>
            {marks ? <EyeOff size={14} /> : <Eye size={14} />} {marks ? t('siteViz.marksHide') : t('siteViz.marksShow')}
          </button>
          <div className="segmented" role="radiogroup" aria-label={t('siteViz.lang')} title={t('siteViz.lang')}>
            {SITE_CONTENT_LANGS.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={siteLang === l} className={siteLang === l ? 'active' : ''} onClick={() => setSiteLang(l)}>
                {SITE_CONTENT_LANG_LABELS[l]}
              </button>
            ))}
          </div>
          <button type="button" className="icon-btn" onClick={() => void load()} title={t('siteViz.refresh')} aria-label={t('siteViz.refresh')} disabled={remote.state === 'loading'}>
            <RefreshCw size={15} className={remote.state === 'loading' ? 'spin' : ''} />
          </button>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="sv-body">
          <div className={`sv-stage ${device}`}>
            <div className="sv-col">
              <div className="sv-cap">{t('siteViz.now')}</div>
              {remote.state === 'ok' ? (
                <SiteFrame {...frameCommon} content={remote.content} other={after} side="before" />
              ) : (
                <div className={`sv-frame ${device} sv-placeholder`}>
                  {remote.state === 'loading' ? (
                    <>
                      <LoaderCircle size={20} className="spin" />
                      <span>{t('siteViz.loading')}</span>
                    </>
                  ) : (
                    <>
                      <TriangleAlert size={20} />
                      <strong>{t('siteViz.remoteFailed')}</strong>
                      <span className="dim">{remote.error}</span>
                    </>
                  )}
                </div>
              )}
            </div>
            <ArrowRight size={24} className="sv-arrow" />
            <div className="sv-col after">
              <div className="sv-cap">{t('siteViz.after')}</div>
              <SiteFrame {...frameCommon} content={after} other={live} side="after" />
            </div>
          </div>

          <aside className="sv-side">
            <div className="viz-card sv-changes">
              <div className="sv-changes-title">
                {diff ? t('siteViz.listTitle', { count: changes.length }) : t('siteViz.listTitleWait')}
              </div>
              {remote.state === 'loading' && <div className="dim">{t('siteViz.listLoading')}</div>}
              {remote.state === 'error' && <div className="dim">{t('siteViz.listUnavailable')}</div>}
              {noChanges && (
                <div className="sv-calm">
                  <CircleCheck size={18} />
                  <span>
                    <strong>{t('siteViz.noChanges')}</strong>
                    <span>{t('siteViz.noChangesText')}</span>
                  </span>
                </div>
              )}
              {changes.length > 0 && (
                <ol className="sv-list">
                  {changes.map((c) => {
                    const d = describe(t, c);
                    return (
                      <li key={c.n}>
                        <button type="button" className="sv-item" onClick={() => focusChange(c)} disabled={!c.el}>
                          <span className={`sv-num ${c.tone}`}>{c.n}</span>
                          <span className="sv-item-text">
                            <strong>{d.title}</strong>
                            <span>
                              <span className={`viz-tag ${c.tone === 'add' ? 'ok' : c.tone === 'remove' ? 'err' : ''}`}>{t(TAG_KEY[c.tone])}</span> {d.sub}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <div className="viz-card sv-who">
              <div className="viz-card-cap">{t('siteViz.whoTitle')}</div>
              <strong>{host ? t('siteViz.whoAll', { host }) : t('siteViz.whoAllNoUrl')}</strong>
              <span>{t('siteViz.whenNow')}</span>
              {tvLanNote && <span>{t('siteViz.whoTvLan')}</span>}
              {props.note && <span className="dim">{t('siteViz.whoNote', { note: props.note })}</span>}
            </div>

            <div className={`viz-risk ${level}`}>
              <div className="viz-risk-title">
                {level === 'ok' ? <CircleCheck size={13} /> : <TriangleAlert size={13} />}{' '}
                {level === 'ok' ? t('siteViz.riskOk') : t('siteViz.riskWarn')}
              </div>
              {risks.length === 0 && <span>{t('siteViz.riskNone')}</span>}
              {risks.map((r, i) => (
                <span key={`${r.kind}-${i}`} className={`sv-risk-line ${r.level}`}>
                  {riskText(r)}
                </span>
              ))}
            </div>
          </aside>
        </div>

        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className={`btn ${publishClass}`} disabled={props.publishDisabled || props.publishing} onClick={props.onPublish}>
            {props.publishing ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
            {t('siteContent.publishBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Host of the configured site ('' when no valid URL). */
function siteHost(siteUrl: string): string {
  try {
    return siteUrl.trim() ? new URL(siteUrl.trim()).host : '';
  } catch {
    return '';
  }
}
