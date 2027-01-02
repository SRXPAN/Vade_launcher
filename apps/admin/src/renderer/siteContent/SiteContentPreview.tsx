import { ArrowUpRight, CalendarCheck, Eye, Radio, Star, Tag } from 'lucide-react';
import { Fragment, useState } from 'react';
import { sanitizeTimestampIso, type SiteContent, type SiteContentLang, type SiteContentZone } from '@vade/protocol';
import { translate, useI18n } from '../i18n';
import {
  formatPromoDateWindow,
  resolveLocalized,
  SITE_CONTENT_LANG_LABELS,
  SITE_CONTENT_LANGS,
  upcomingExceptions,
  WEEK_DAYS,
  type ContentSectionId,
} from './helpers';

interface PreviewProps {
  content: SiteContent;
  activeSection: ContentSectionId;
}

const RU_PROMO_BADGE = '\u0410\u043a\u0446\u0438\u044f';
const RU_LIVE_BADGE = '\u0412 \u044d\u0444\u0438\u0440\u0435';
const RU_PRICE_UNIT = '\u0437\u043b/\u0447\u0430\u0441';
const RU_PRICE_FROM = '\u043e\u0442 {price}';

function previewUiText(key: string, lang: SiteContentLang, ruFallback: string): string {
  if (lang === 'ru') return ruFallback;
  return translate(lang, key as never);
}

function lowestHourlyPrice(content: SiteContent): number | null {
  const prices: number[] = [];
  for (const z of content.zones ?? []) {
    if (typeof z.price === 'number' && Number.isFinite(z.price)) prices.push(z.price);
    for (const r of z.rates ?? []) {
      if (typeof r.price === 'number' && Number.isFinite(r.price)) prices.push(r.price);
    }
  }
  return prices.length > 0 ? Math.min(...prices) : null;
}

const HOUR_UNIT: Record<SiteContentLang, string> = { pl: 'h', en: 'h', uk: '\u0433\u043e\u0434', ru: '\u0447\u0430\u0441' };

/** What the website itself fills in; the launcher does not know the club's phone number. */
const fillVars = (text: string) => text.replace(/\{phone\}/g, '+48 \u00b7\u00b7\u00b7 \u00b7\u00b7\u00b7 \u00b7\u00b7\u00b7').replace(/\{name\}/g, 'VADE');

const weekdayName = (index: number, lang: SiteContentLang) => new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1 + index));

const filled = (v: unknown) => v !== '' && v !== undefined && v !== null;

/** One zone as the website shows it: a row per days, a column for one hour and for every bundle of hours. */
function PreviewZone({ zone, lang }: { zone: SiteContentZone; lang: SiteContentLang }) {
  const rows = (zone.rates?.length ? zone.rates : [{ days: '', price: zone.price ?? '' }]) as NonNullable<SiteContentZone['rates']>;
  const hours = [...new Set(rows.flatMap((r) => (r.blocks ?? []).map((b) => b.h)))].sort((a, b) => a - b).slice(0, 3);
  const badge = resolveLocalized(zone.badge, lang);
  return (
    <div className={`sc-pv-zone ${zone.featured ? 'is-featured' : ''}`}>
      <div className="sc-pv-zone-top">
        <strong>{resolveLocalized(zone.name, lang) || '—'}</strong>
        {badge && <span className="sc-pv-zone-badge">{badge}</span>}
      </div>
      <div className="sc-pv-table" style={{ gridTemplateColumns: `minmax(0, 1.3fr) repeat(${hours.length + 1}, minmax(0, 1fr))` }}>
        <span />
        {[1, ...hours].map((h) => (
          <span key={h} className="sc-pv-col">
            {h} {HOUR_UNIT[lang]}
          </span>
        ))}
        {rows.map((rate, i) => {
          const each = hours.map((h) => {
            const block = rate.blocks?.find((b) => b.h === h);
            return block ? block.price / h : Infinity;
          });
          const cheapest = Math.min(...each);
          return (
            <Fragment key={i}>
              <span className="sc-pv-days">{resolveLocalized(rate.days, lang)}</span>
              <b className="sc-pv-cell">{filled(rate.price) ? rate.price : '—'}</b>
              {hours.map((h, c) => {
                const block = rate.blocks?.find((b) => b.h === h);
                const best = each[c] === cheapest && each[c] < Number(rate.price);
                return (
                  <b key={h} className={`sc-pv-cell ${best ? 'is-best' : ''}`}>
                    {block ? block.price : '—'}
                  </b>
                );
              })}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function PreviewPrices({ content, lang }: { content: SiteContent; lang: SiteContentLang }) {
  const { t } = useI18n();
  // The website hides a zone until it has a price.
  const zones = (content.zones ?? []).filter((z) => filled(z.price) || (z.rates?.length ?? 0) > 0);
  const packages = (content.packages ?? []).filter((p) => filled(p.price));
  return (
    <div className="sc-pv-card">
      <div className="sc-pv-card-title">{t('siteContent.previewZones')}</div>
      {zones.map((z, i) => (
        <PreviewZone key={i} zone={z} lang={lang} />
      ))}
      {packages.map((p, i) => {
        const bonus = resolveLocalized(p.bonus, lang);
        return (
          <div key={i} className="sc-pv-pack">
            <div className="sc-pv-row">
              <span>
                <strong>{resolveLocalized(p.name, lang)}</strong> {resolveLocalized(p.details, lang)}
              </span>
              <b>{p.price} zł</b>
            </div>
            {bonus && <div className="sc-pv-bonus">{bonus}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** Website-styled dark VADE Cyber Club live preview of edited content blocks. */
export function SiteContentPreview({ content, activeSection }: PreviewProps) {
  const { t } = useI18n();
  const [previewLang, setPreviewLang] = useState<SiteContentLang>('pl');

  const nowMs = Date.now();
  const promo = content.promoBar;
  const promoText = resolveLocalized(promo?.text, previewLang);
  const startIso = sanitizeTimestampIso(promo?.startAt);
  const endIso = sanitizeTimestampIso(promo?.endAt);
  const promoInWindow =
    Boolean(promo?.enabled) &&
    Boolean(promoText.trim()) &&
    (startIso === null || nowMs >= Date.parse(startIso)) &&
    (endIso === null || nowMs <= Date.parse(endIso));
  const promoWindowStr = formatPromoDateWindow(promo?.startAt, promo?.endAt, {
    from: (time) => t('siteContent.windowFrom', { time }),
    until: (time) => t('siteContent.windowUntil', { time }),
  });

  const live = content.liveStream;
  const offIso = sanitizeTimestampIso(live?.autoOffAt);
  const liveActiveNow =
    Boolean(live?.active) &&
    Boolean(live?.url?.trim()) &&
    (offIso === null || nowMs < Date.parse(offIso));

  const minPrice = lowestHourlyPrice(content);
  const currency = previewUiText('siteset.previewPriceUnit', previewLang, RU_PRICE_UNIT);
  const priceFromTpl = previewUiText('siteset.previewPriceFrom', previewLang, RU_PRICE_FROM);
  const liveBadge = previewUiText('siteset.previewLiveBadge', previewLang, RU_LIVE_BADGE);
  const promoBadge = previewUiText('siteset.previewPromoBadge', previewLang, RU_PROMO_BADGE);
  const highlights = (content.highlights ?? []).map((h) => resolveLocalized(h, previewLang)).filter(Boolean);
  const games = (content.games ?? []).map((g) => resolveLocalized(g, previewLang)).filter(Boolean);
  const exceptions = upcomingExceptions(content.hours?.exceptions, nowMs);
  const firstException = exceptions[0];

  return (
    <aside className="section sc-preview-shell">
      <div className="sc-preview-top">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13.5 }}>
          <Eye size={15} /> {t('siteContent.previewTitle')}
        </span>
        <div className="segmented">
          {SITE_CONTENT_LANGS.map((l) => (
            <button
              key={l}
              type="button"
              className={previewLang === l ? 'active' : ''}
              onClick={() => setPreviewLang(l)}
            >
              {SITE_CONTENT_LANG_LABELS[l]}
            </button>
          ))}
        </div>
      </div>

      {/* Authentic VADE website dark preview container */}
      <div className="sc-preview">
        <div className="sc-pv-hero-head">
          <div className="sc-pv-logo">V</div>
          <div>
            <div className="sc-pv-title">VADE</div>
            <div className="sc-pv-badges">
              <span className="sc-pv-chip">
                <span className="sc-pv-dot" />
                {firstException
                  ? `${firstException.date.slice(8, 10)}.${firstException.date.slice(5, 7)} — ${firstException.hours}`
                  : content.hours?.mon || '12:00-00:00'}
              </span>
              {minPrice !== null && (
                <span className="sc-pv-chip">
                  {priceFromTpl.replace('{price}', `${minPrice} ${currency}`)}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Live stream block */}
        {(liveActiveNow || (live?.active && activeSection === 'stream')) && (
          <div className={`sc-pv-live ${liveActiveNow ? '' : 'is-muted'}`}>
            <span className="sc-pv-live-badge">
              <Radio size={12} /> {liveBadge}
            </span>
            <div className="sc-pv-live-text">
              <strong>{resolveLocalized(live?.text, previewLang) || 'Transmisja na żywo'}</strong>
              <span>{resolveLocalized(live?.subtitle, previewLang)}</span>
            </div>
            <ArrowUpRight size={15} />
          </div>
        )}

        {/* Promo bar block */}
        {(promoInWindow || (promo?.enabled && promoText)) && (
          <div className={`sc-pv-promo ${promoInWindow ? '' : 'is-scheduled'}`}>
            <span className="sc-pv-promo-badge">
              <Tag size={12} /> {promoBadge}
            </span>
            <span className="sc-pv-promo-text">{promoText}</span>
            {promo?.url && <ArrowUpRight size={15} className="sc-pv-promo-arrow" />}
          </div>
        )}
        {promo?.enabled && !promoInWindow && promoText && (
          <div className="sc-pv-meta">
            {t('siteContent.previewOutsideWindow')} {promoWindowStr ? `(${promoWindowStr})` : ''}
          </div>
        )}

        {/* Booking CTA */}
        {content.booking?.url && (
          <div className="sc-pv-cta">
            <span className="sc-pv-cta-ico">
              <CalendarCheck size={16} />
            </span>
            <div className="sc-pv-cta-text">
              <strong>{fillVars(resolveLocalized(content.booking.title, previewLang) || 'Zarezerwuj PC')}</strong>
              <span>{fillVars(resolveLocalized(content.booking.subtitle, previewLang) || content.booking.url)}</span>
            </div>
            <ArrowUpRight size={16} />
          </div>
        )}

        {/* Highlights & Games */}
        {(highlights.length > 0 || games.length > 0) && (
          <div className="sc-pv-kit">
            {highlights.length > 0 && <div className="sc-pv-specs">{highlights.join(' · ')}</div>}
            {games.length > 0 && (
              <div className="sc-pv-games">
                {games.slice(0, 10).map((g, i) => (
                  <span key={i} className="sc-pv-game-pill">
                    {g}
                  </span>
                ))}
                {games.length > 10 && <span className="sc-pv-game-pill">+{games.length - 10}</span>}
              </div>
            )}
          </div>
        )}

        {/* Section-specific contextual preview */}
        {activeSection === 'hours' && (
          <div className="sc-pv-card">
            <div className="sc-pv-card-title">{t('siteContent.previewHours')}</div>
            <div className="sc-pv-rows">
              {WEEK_DAYS.map((day, index) => (
                <div key={day} className="sc-pv-row">
                  <span className="sc-pv-day">{weekdayName(index, previewLang)}</span>
                  <span className="mono">{content.hours?.[day] || '—'}</span>
                </div>
              ))}
            </div>
            {exceptions.length > 0 && (
              <div className="sc-pv-sub">
                {exceptions.slice(0, 4).map((ex, i) => (
                  <div key={i} className="sc-pv-row">
                    <span>
                      <strong>{ex.date}</strong> · {resolveLocalized(ex.note, previewLang)}
                    </span>
                    <span className="mono">{ex.hours}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeSection === 'pricing' && <PreviewPrices content={content} lang={previewLang} />}

        {activeSection === 'reviewsFaq' && (
          <div className="sc-pv-card">
            <div className="sc-pv-card-title">{t('siteContent.previewReviewsFaq')}</div>
            {(content.reviews?.quotes ?? []).slice(0, 2).map((q, i) => (
              <div key={i} className="sc-pv-quote">
                <div className="sc-pv-stars">
                  {Array.from({ length: q.stars ?? 5 }).map((_, si) => (
                    <Star key={si} size={11} fill="currentColor" />
                  ))}
                  <span>{q.author || 'Guest'}</span>
                </div>
                <p>{resolveLocalized(q.text, previewLang)}</p>
              </div>
            ))}
            {(content.faq ?? []).slice(0, 3).map((f, i) => (
              <div key={i} className="sc-pv-row">
                <span>{resolveLocalized(f.q, previewLang) || '—'}</span>
              </div>
            ))}
          </div>
        )}

        {activeSection === 'socialsLinks' && (
          <div className="sc-pv-card">
            <div className="sc-pv-card-title">{t('siteContent.previewLinks')}</div>
            <div className="sc-pv-rows">
              {(content.links ?? []).slice(0, 5).map((l, i) => (
                <div key={i} className="sc-pv-link">
                  <span>{resolveLocalized(l.title, previewLang) || l.id || l.url}</span>
                  <ArrowUpRight size={13} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
