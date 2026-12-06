import { CalendarCheck, Gamepad2, HelpCircle, Images, Link2, LoaderCircle, MessageSquareQuote, Plus, Share2 } from 'lucide-react';
import { useState } from 'react';
import type {
  AppSettings,
  LocalizedText,
  PcRecord,
  PcRuntime,
  SiteContent,
  SiteContentLang,
  SiteContentLinkType,
  SiteContentSocialNetwork,
} from '@vade/protocol';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { useToast } from '../ui';
import {
  LINK_ICONS,
  LINK_TYPES,
  mergeClubGames,
  moveListItem,
  resolveClubGameNames,
  SITE_CONTENT_LANG_LABELS,
  SITE_CONTENT_LANGS,
  SOCIAL_NETWORKS,
} from './helpers';
import { ListItemToolbar, LocalizedInputs } from './LocalizedInputs';

function LocalizedStringListCard({
  title,
  hint,
  addLabel,
  items,
  maxItems,
  maxLength,
  readOnly,
  onChange,
  extraAction,
  itemLabel,
}: {
  title: string;
  hint: string;
  addLabel: string;
  items: LocalizedText[];
  maxItems: number;
  maxLength: number;
  readOnly: boolean;
  onChange: (next: LocalizedText[]) => void;
  extraAction?: React.ReactNode;
  itemLabel: string;
}) {
  const { t } = useI18n();
  return (
    <section className="section">
      <div className="sc-section-head">
        <div>
          <h2>{title}</h2>
          <div className="hint">{hint}</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {extraAction}
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || items.length >= maxItems}
            onClick={() => onChange([...items, ''])}
          >
            <Plus size={14} /> {addLabel}
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="dim">{t('siteContent.emptyList')}</div>
      ) : (
        <div className="sc-stack-sm">
          {items.map((item, idx) => (
            <div key={idx} className="sc-list-card">
              <ListItemToolbar
                title={`${itemLabel} #${idx + 1}`}
                index={idx}
                total={items.length}
                disabled={readOnly}
                onMove={(delta) => onChange(moveListItem(items, idx, idx + delta))}
                onRemove={() => onChange(items.filter((_, i) => i !== idx))}
              />
              <LocalizedInputs
                label={itemLabel}
                value={item}
                allowShared
                disabled={readOnly}
                maxLength={maxLength}
                onChange={(val) => {
                  const next = [...items];
                  next[idx] = val;
                  onChange(next);
                }}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

interface BookingGamesProps {
  draft: SiteContent;
  mutate: (fn: (d: SiteContent) => void) => void;
  readOnly: boolean;
  settings: AppSettings;
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
}

/** Edits `booking`, `games` (with import from Club Games Matrix), and `highlights`. */
export function BookingGamesEditor({ draft, mutate, readOnly, settings, pcs, runtimes }: BookingGamesProps) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const [pullingGames, setPullingGames] = useState(false);

  const booking = draft.booking ?? { url: '' };
  const badBookingUrl =
    Boolean(booking.url.trim()) &&
    !/^(?:https:\/\/|tel:\+?[0-9]{5,20}$)/i.test(booking.url.trim());

  const pullFromGamesMatrix = async () => {
    const onlineIds = pcs.filter((p) => runtimes[p.id]?.link === 'online').map((p) => p.id);
    if (onlineIds.length === 0) {
      toast('warn', t('siteContent.gamesMatrixNoOnlinePcs'));
      return;
    }
    if (settings.clubAppIds.length === 0) {
      toast('warn', t('siteContent.gamesMatrixEmptyClubIds'));
      return;
    }
    setPullingGames(true);
    try {
      const pcGames = await api.listGames(onlineIds);
      const clubNames = resolveClubGameNames(settings.clubAppIds, pcGames);
      if (clubNames.length === 0) {
        toast('warn', t('siteContent.gamesMatrixNoResolved'));
        return;
      }
      const { next, added } = mergeClubGames(draft.games, clubNames);
      if (added === 0) {
        toast('info', t('siteContent.gamesMatrixNothingNew'));
        return;
      }
      mutate((d) => {
        d.games = next;
      });
      toast('ok', t('siteContent.gamesMatrixImported', { count: added }));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setPullingGames(false);
    }
  };

  return (
    <div className="sc-stack">
      <section className="section">
        <h2>
          <CalendarCheck size={17} /> {t('siteContent.bookingTitle')}
        </h2>
        <div className="hint">{t('siteContent.bookingHint')}</div>
        <div className="field">
          <label>{t('siteContent.bookingUrl')}</label>
          <input
            className="input mono"
            value={booking.url}
            disabled={readOnly}
            placeholder={t('siteContent.bookingUrlPlaceholder')}
            onChange={(e) =>
              mutate((d) => {
                d.booking = { ...(d.booking ?? { url: '' }), url: e.target.value };
              })
            }
          />
          {badBookingUrl && <span className="hint" style={{ color: 'var(--warn)' }}>{t('siteContent.bookingUrlWarn')}</span>}
        </div>
        <div style={{ marginTop: 8 }}>
          <LocalizedInputs
            label={t('siteContent.bookingCtaTitle')}
            value={booking.title}
            disabled={readOnly}
            maxLength={80}
            onChange={(val) =>
              mutate((d) => {
                d.booking = { ...(d.booking ?? { url: '' }), title: val };
              })
            }
          />
          <LocalizedInputs
            label={t('siteContent.bookingCtaSubtitle')}
            value={booking.subtitle}
            disabled={readOnly}
            maxLength={120}
            onChange={(val) =>
              mutate((d) => {
                d.booking = { ...(d.booking ?? { url: '' }), subtitle: val };
              })
            }
          />
        </div>
      </section>

      <LocalizedStringListCard
        title={t('siteContent.gamesTitle')}
        hint={t('siteContent.gamesHint')}
        addLabel={t('siteContent.addGame')}
        items={draft.games ?? []}
        maxItems={40}
        maxLength={60}
        readOnly={readOnly}
        itemLabel={t('siteContent.gameItem')}
        onChange={(next) =>
          mutate((d) => {
            d.games = next;
          })
        }
        extraAction={
          <button
            type="button"
            className="btn small"
            disabled={readOnly || pullingGames}
            onClick={() => void pullFromGamesMatrix()}
          >
            {pullingGames ? <LoaderCircle size={14} className="spin" /> : <Gamepad2 size={14} />}
            {t('siteContent.pullFromGamesMatrix')}
          </button>
        }
      />

      <LocalizedStringListCard
        title={t('siteContent.highlightsTitle')}
        hint={t('siteContent.highlightsHint')}
        addLabel={t('siteContent.addHighlight')}
        items={draft.highlights ?? []}
        maxItems={20}
        maxLength={80}
        readOnly={readOnly}
        itemLabel={t('siteContent.highlightItem')}
        onChange={(next) =>
          mutate((d) => {
            d.highlights = next;
          })
        }
      />

      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>
              <Images size={17} /> {t('siteContent.galleryTitle')}
            </h2>
            <div className="hint">{t('siteContent.galleryHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || (draft.gallery?.length ?? 0) >= 30}
            onClick={() =>
              mutate((d) => {
                d.gallery = [
                  ...(d.gallery ?? []),
                  { src: '', icon: 'gamepad-2', caption: { pl: '', uk: '', en: '', ru: '' } },
                ];
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addGalleryItem')}
          </button>
        </div>

        {(draft.gallery?.length ?? 0) === 0 ? (
          <div className="dim">{t('siteContent.emptyList')}</div>
        ) : (
          <div className="sc-stack-sm">
            {(draft.gallery ?? []).map((item, idx) => (
              <div key={idx} className="sc-list-card">
                <ListItemToolbar
                  title={`#${idx + 1} · ${item.src || '—'}`}
                  index={idx}
                  total={draft.gallery?.length ?? 0}
                  disabled={readOnly}
                  onMove={(delta) =>
                    mutate((d) => {
                      d.gallery = moveListItem(d.gallery ?? [], idx, idx + delta);
                    })
                  }
                  onRemove={() =>
                    mutate((d) => {
                      d.gallery = (d.gallery ?? []).filter((_, i) => i !== idx);
                    })
                  }
                />
                <div className="field">
                  <label>{t('siteContent.gallerySrcLabel')}</label>
                  <input
                    className="input mono"
                    value={item.src}
                    disabled={readOnly}
                    placeholder={tr('siteset.gallerySrcPlaceholder')}
                    onChange={(e) =>
                      mutate((d) => {
                        if (!d.gallery?.[idx]) return;
                        const val = e.target.value;
                        d.gallery[idx].src = val;
                        d.gallery[idx].isVideo = /\.(?:mp4|webm)$/i.test(val.trim());
                      })
                    }
                  />
                </div>
                <LocalizedInputs
                  label={t('siteContent.galleryCaptionLabel')}
                  value={item.caption}
                  disabled={readOnly}
                  maxLength={140}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.gallery?.[idx]) d.gallery[idx].caption = val;
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

interface ReviewsFaqProps {
  draft: SiteContent;
  mutate: (fn: (d: SiteContent) => void) => void;
  readOnly: boolean;
}

/** Edits `reviews` (rating/count/URLs/quotes) and `faq`. */
export function ReviewsFaqEditor({ draft, mutate, readOnly }: ReviewsFaqProps) {
  const { t } = useI18n();
  const reviews = draft.reviews ?? { url: '', writeUrl: '', quotes: [] };
  const quotes = reviews.quotes ?? [];
  const faq = draft.faq ?? [];

  return (
    <div className="sc-stack">
      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>
              <MessageSquareQuote size={17} /> {t('siteContent.reviewsTitle')}
            </h2>
            <div className="hint">{t('siteContent.reviewsHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || quotes.length >= 20}
            onClick={() =>
              mutate((d) => {
                const cur = d.reviews ?? { url: '', writeUrl: '', quotes: [] };
                cur.quotes = [
                  ...(cur.quotes ?? []),
                  {
                    author: '',
                    stars: 5,
                    lang: 'pl',
                    text: { pl: '', uk: '', en: '', ru: '' },
                    translated: { pl: '', uk: '', en: '', ru: '' },
                  },
                ];
                d.reviews = cur;
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addQuote')}
          </button>
        </div>

        <div className="form-grid" style={{ marginBottom: 10 }}>
          <div className="field">
            <label>{t('siteContent.reviewsRating')}</label>
            <input
              type="number"
              min={1}
              max={5}
              step="0.1"
              className="input mono"
              value={reviews.rating ?? ''}
              disabled={readOnly}
              onChange={(e) =>
                mutate((d) => {
                  d.reviews = d.reviews ?? { url: '', writeUrl: '', quotes: [] };
                  const raw = e.target.value.trim();
                  d.reviews.rating = raw === '' ? undefined : Number(raw);
                })
              }
            />
          </div>
          <div className="field">
            <label>{t('siteContent.reviewsCount')}</label>
            <input
              type="number"
              min={0}
              className="input mono"
              value={reviews.count ?? ''}
              disabled={readOnly}
              onChange={(e) =>
                mutate((d) => {
                  d.reviews = d.reviews ?? { url: '', writeUrl: '', quotes: [] };
                  const raw = e.target.value.trim();
                  d.reviews.count = raw === '' ? undefined : Number(raw);
                })
              }
            />
          </div>
          <div className="field">
            <label>{t('siteContent.reviewsMinCount')}</label>
            <input
              type="number"
              min={0}
              className="input mono"
              value={reviews.showRatingFrom ?? ''}
              disabled={readOnly}
              onChange={(e) =>
                mutate((d) => {
                  d.reviews = d.reviews ?? { url: '', writeUrl: '', quotes: [] };
                  const raw = e.target.value.trim();
                  d.reviews.showRatingFrom = raw === '' ? undefined : Number(raw);
                })
              }
            />
          </div>
          <div className="field full">
            <label>{t('siteContent.reviewsUrl')}</label>
            <input
              className="input mono"
              value={reviews.url}
              disabled={readOnly}
              placeholder="https://search.google.com/local/reviews?..."
              onChange={(e) =>
                mutate((d) => {
                  d.reviews = d.reviews ?? { url: '', writeUrl: '', quotes: [] };
                  d.reviews.url = e.target.value;
                })
              }
            />
          </div>
          <div className="field full">
            <label>{t('siteContent.reviewsWriteUrl')}</label>
            <input
              className="input mono"
              value={reviews.writeUrl}
              disabled={readOnly}
              placeholder="https://search.google.com/local/writereview?..."
              onChange={(e) =>
                mutate((d) => {
                  d.reviews = d.reviews ?? { url: '', writeUrl: '', quotes: [] };
                  d.reviews.writeUrl = e.target.value;
                })
              }
            />
          </div>
        </div>

        {quotes.length === 0 ? (
          <div className="dim">{t('siteContent.emptyList')}</div>
        ) : (
          <div className="sc-stack-sm">
            {quotes.map((quote, idx) => (
              <div key={idx} className="sc-list-card">
                <ListItemToolbar
                  title={`${t('siteContent.quoteLabel')} #${idx + 1}${quote.author ? ` · ${quote.author}` : ''}`}
                  index={idx}
                  total={quotes.length}
                  disabled={readOnly}
                  onMove={(delta) =>
                    mutate((d) => {
                      if (!d.reviews) return;
                      d.reviews.quotes = moveListItem(d.reviews.quotes ?? [], idx, idx + delta);
                    })
                  }
                  onRemove={() =>
                    mutate((d) => {
                      if (!d.reviews) return;
                      d.reviews.quotes = (d.reviews.quotes ?? []).filter((_, i) => i !== idx);
                    })
                  }
                />
                <div className="form-grid" style={{ marginBottom: 8 }}>
                  <div className="field">
                    <label>{t('siteContent.quoteAuthor')}</label>
                    <input
                      className="input"
                      value={quote.author}
                      disabled={readOnly}
                      maxLength={80}
                      onChange={(e) =>
                        mutate((d) => {
                          const target = d.reviews?.quotes?.[idx];
                          if (target) target.author = e.target.value;
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>{t('siteContent.quoteStars')}</label>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      className="input mono"
                      value={quote.stars ?? 5}
                      disabled={readOnly}
                      onChange={(e) =>
                        mutate((d) => {
                          const target = d.reviews?.quotes?.[idx];
                          if (target) target.stars = Math.min(5, Math.max(1, Number(e.target.value) || 5));
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>{t('siteContent.quoteOrigLang')}</label>
                    <select
                      className="input"
                      value={quote.lang ?? 'pl'}
                      disabled={readOnly}
                      onChange={(e) =>
                        mutate((d) => {
                          const target = d.reviews?.quotes?.[idx];
                          if (target) target.lang = e.target.value as SiteContentLang;
                        })
                      }
                    >
                      {SITE_CONTENT_LANGS.map((l) => (
                        <option key={l} value={l}>
                          {SITE_CONTENT_LANG_LABELS[l]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <LocalizedInputs
                  label={t('siteContent.quoteText')}
                  value={quote.text}
                  multiline
                  requireAll
                  disabled={readOnly}
                  maxLength={800}
                  onChange={(val) =>
                    mutate((d) => {
                      const target = d.reviews?.quotes?.[idx];
                      if (target) target.text = val;
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.quoteTranslatedNote')}
                  value={quote.translated}
                  disabled={readOnly}
                  maxLength={120}
                  onChange={(val) =>
                    mutate((d) => {
                      const target = d.reviews?.quotes?.[idx];
                      if (target) target.translated = val;
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>
              <HelpCircle size={17} /> {t('siteContent.faqTitle')}
            </h2>
            <div className="hint">{t('siteContent.faqHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || faq.length >= 30}
            onClick={() =>
              mutate((d) => {
                d.faq = [
                  ...(d.faq ?? []),
                  {
                    q: { pl: '', uk: '', en: '', ru: '' },
                    a: { pl: '', uk: '', en: '', ru: '' },
                  },
                ];
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addFaq')}
          </button>
        </div>

        {faq.length === 0 ? (
          <div className="dim">{t('siteContent.emptyList')}</div>
        ) : (
          <div className="sc-stack-sm">
            {faq.map((item, idx) => (
              <div key={idx} className="sc-list-card">
                <ListItemToolbar
                  title={`FAQ #${idx + 1}`}
                  index={idx}
                  total={faq.length}
                  disabled={readOnly}
                  onMove={(delta) =>
                    mutate((d) => {
                      d.faq = moveListItem(d.faq ?? [], idx, idx + delta);
                    })
                  }
                  onRemove={() =>
                    mutate((d) => {
                      d.faq = (d.faq ?? []).filter((_, i) => i !== idx);
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.faqQuestion')}
                  value={item.q}
                  requireAll
                  disabled={readOnly}
                  maxLength={240}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.faq?.[idx]) d.faq[idx].q = val;
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.faqAnswer')}
                  value={item.a}
                  multiline
                  disabled={readOnly}
                  maxLength={1200}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.faq?.[idx]) d.faq[idx].a = val;
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** Edits `socials` and `links` lists with ↑/↓ reordering and removal. */
export function SocialsLinksEditor({ draft, mutate, readOnly }: ReviewsFaqProps) {
  const { t } = useI18n();
  const socials = draft.socials ?? [];
  const links = draft.links ?? [];

  return (
    <div className="sc-stack">
      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>
              <Share2 size={17} /> {t('siteContent.socialsTitle')}
            </h2>
            <div className="hint">{t('siteContent.socialsHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || socials.length >= 20}
            onClick={() =>
              mutate((d) => {
                d.socials = [...(d.socials ?? []), { network: 'instagram', url: 'https://' }];
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addSocial')}
          </button>
        </div>

        {socials.length === 0 ? (
          <div className="dim">{t('siteContent.emptyList')}</div>
        ) : (
          <div className="sc-stack-sm">
            {socials.map((soc, idx) => (
              <div key={idx} className="sc-list-card">
                <ListItemToolbar
                  title={`#${idx + 1} · ${soc.network}`}
                  index={idx}
                  total={socials.length}
                  disabled={readOnly}
                  onMove={(delta) =>
                    mutate((d) => {
                      d.socials = moveListItem(d.socials ?? [], idx, idx + delta);
                    })
                  }
                  onRemove={() =>
                    mutate((d) => {
                      d.socials = (d.socials ?? []).filter((_, i) => i !== idx);
                    })
                  }
                />
                <div className="form-grid">
                  <div className="field">
                    <label>{t('siteContent.socialNetwork')}</label>
                    <select
                      className="input"
                      value={soc.network}
                      disabled={readOnly}
                      onChange={(e) =>
                        mutate((d) => {
                          if (d.socials?.[idx]) d.socials[idx].network = e.target.value as SiteContentSocialNetwork;
                        })
                      }
                    >
                      {SOCIAL_NETWORKS.map((net) => (
                        <option key={net} value={net}>
                          {net}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>URL (https://)</label>
                    <input
                      className="input mono"
                      value={soc.url}
                      disabled={readOnly}
                      placeholder="https://..."
                      onChange={(e) =>
                        mutate((d) => {
                          if (d.socials?.[idx]) d.socials[idx].url = e.target.value;
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>
              <Link2 size={17} /> {t('siteContent.linksTitle')}
            </h2>
            <div className="hint">{t('siteContent.linksHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || links.length >= 30}
            onClick={() =>
              mutate((d) => {
                d.links = [
                  ...(d.links ?? []),
                  {
                    id: `link-${(d.links?.length ?? 0) + 1}`,
                    type: 'link',
                    icon: 'link',
                    url: 'https://',
                    title: { pl: '', uk: '', en: '', ru: '' },
                    subtitle: { pl: '', uk: '', en: '', ru: '' },
                  },
                ];
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addLink')}
          </button>
        </div>

        {links.length === 0 ? (
          <div className="dim">{t('siteContent.emptyList')}</div>
        ) : (
          <div className="sc-stack-sm">
            {links.map((link, idx) => (
              <div key={idx} className="sc-list-card">
                <ListItemToolbar
                  title={`#${idx + 1} · ${link.id || 'link'}`}
                  index={idx}
                  total={links.length}
                  disabled={readOnly}
                  onMove={(delta) =>
                    mutate((d) => {
                      d.links = moveListItem(d.links ?? [], idx, idx + delta);
                    })
                  }
                  onRemove={() =>
                    mutate((d) => {
                      d.links = (d.links ?? []).filter((_, i) => i !== idx);
                    })
                  }
                />
                <div className="form-grid" style={{ marginBottom: 8 }}>
                  <div className="field">
                    <label>ID</label>
                    <input
                      className="input mono"
                      value={link.id ?? ''}
                      disabled={readOnly}
                      maxLength={40}
                      onChange={(e) =>
                        mutate((d) => {
                          if (d.links?.[idx]) d.links[idx].id = e.target.value;
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>{t('siteContent.linkType')}</label>
                    <select
                      className="input"
                      value={link.type ?? 'link'}
                      disabled={readOnly}
                      onChange={(e) =>
                        mutate((d) => {
                          if (d.links?.[idx]) d.links[idx].type = e.target.value as SiteContentLinkType;
                        })
                      }
                    >
                      {LINK_TYPES.map((lt) => (
                        <option key={lt} value={lt}>
                          {lt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>{t('siteContent.linkIcon')}</label>
                    <select
                      className="input"
                      value={link.icon ?? 'link'}
                      disabled={readOnly}
                      onChange={(e) =>
                        mutate((d) => {
                          if (d.links?.[idx]) d.links[idx].icon = e.target.value;
                        })
                      }
                    >
                      {LINK_ICONS.map((ic) => (
                        <option key={ic} value={ic}>
                          {ic}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>{t('siteContent.linkColor')}</label>
                    <input
                      className="input mono"
                      value={link.color ?? ''}
                      disabled={readOnly}
                      placeholder="var(--accent)"
                      onChange={(e) =>
                        mutate((d) => {
                          if (d.links?.[idx]) d.links[idx].color = e.target.value;
                        })
                      }
                    />
                  </div>
                  <div className="field full">
                    <label>URL (https://)</label>
                    <input
                      className="input mono"
                      value={link.url}
                      disabled={readOnly}
                      placeholder="https://..."
                      onChange={(e) =>
                        mutate((d) => {
                          if (d.links?.[idx]) d.links[idx].url = e.target.value;
                        })
                      }
                    />
                  </div>
                </div>
                <LocalizedInputs
                  label={t('siteContent.linkTitle')}
                  value={link.title}
                  requireAll
                  disabled={readOnly}
                  maxLength={80}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.links?.[idx]) d.links[idx].title = val;
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.linkSubtitle')}
                  value={link.subtitle}
                  disabled={readOnly}
                  maxLength={120}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.links?.[idx]) d.links[idx].subtitle = val;
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
