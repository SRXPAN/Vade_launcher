import { CalendarClock, Coins, Plus, Trash2 } from 'lucide-react';
import { SITE_CONTENT_LIMITS, type SiteContent, type SiteContentPriceBlock, type SiteContentZoneRate } from '@vade/protocol';
import { translate, useI18n } from '../i18n';
import { Switch } from '../ui';
import { moveListItem, WEEK_DAYS, type WeekDay } from './helpers';
import { ListItemToolbar, LocalizedInputs } from './LocalizedInputs';

interface SectionEditorProps {
  draft: SiteContent;
  mutate: (fn: (d: SiteContent) => void) => void;
  readOnly: boolean;
}

const DAY_LABEL_KEY: Record<WeekDay, `siteContent.day.${WeekDay}`> = {
  mon: 'siteContent.day.mon',
  tue: 'siteContent.day.tue',
  wed: 'siteContent.day.wed',
  thu: 'siteContent.day.thu',
  fri: 'siteContent.day.fri',
  sat: 'siteContent.day.sat',
  sun: 'siteContent.day.sun',
};

/** Edits weekly opening hours (`mon`–`sun`) and date-specific `hours.exceptions`. */
export function HoursEditor({ draft, mutate, readOnly }: SectionEditorProps) {
  const { t } = useI18n();
  const hours = draft.hours ?? { exceptions: [] };
  const exceptions = hours.exceptions ?? [];

  const todayYmd = new Date().toISOString().slice(0, 10);

  return (
    <div className="sc-stack">
      <section className="section">
        <h2>
          <CalendarClock size={17} /> {t('siteContent.hoursWeeklyTitle')}
        </h2>
        <div className="hint">{t('siteContent.hoursWeeklyHint')}</div>
        <div className="sc-hours-grid">
          {WEEK_DAYS.map((day) => (
            <div key={day} className="sc-hours-row">
              <span className="sc-hours-day">{t(DAY_LABEL_KEY[day])}</span>
              <input
                className="input mono"
                value={hours[day] ?? ''}
                disabled={readOnly}
                placeholder="12:00-00:00"
                onChange={(e) =>
                  mutate((d) => {
                    d.hours = d.hours ?? { exceptions: [] };
                    d.hours[day] = e.target.value;
                  })
                }
              />
              <button
                type="button"
                className="btn small"
                disabled={readOnly}
                onClick={() =>
                  mutate((d) => {
                    d.hours = d.hours ?? { exceptions: [] };
                    d.hours[day] = '24h';
                  })
                }
              >
                24h
              </button>
              <button
                type="button"
                className="btn small"
                disabled={readOnly}
                onClick={() =>
                  mutate((d) => {
                    d.hours = d.hours ?? { exceptions: [] };
                    d.hours[day] = 'closed';
                  })
                }
              >
                {t('siteContent.hoursClosed')}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>{t('siteContent.hoursExceptionsTitle')}</h2>
            <div className="hint">{t('siteContent.hoursExceptionsHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || exceptions.length >= 60}
            onClick={() =>
              mutate((d) => {
                d.hours = d.hours ?? { exceptions: [] };
                d.hours.exceptions = [
                  ...(d.hours.exceptions ?? []),
                  { date: todayYmd, hours: '12:00-18:00', note: { pl: '', uk: '', en: '', ru: '' } },
                ];
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addException')}
          </button>
        </div>

        {exceptions.length === 0 ? (
          <div className="dim">{t('siteContent.emptyExceptions')}</div>
        ) : (
          <div className="sc-stack-sm">
            {exceptions.map((ex, idx) => (
              <div key={`${idx}-${ex.date}`} className="sc-list-card">
                <ListItemToolbar
                  title={`#${idx + 1} · ${ex.date || 'YYYY-MM-DD'}`}
                  index={idx}
                  total={exceptions.length}
                  disabled={readOnly}
                  onMove={(delta) =>
                    mutate((d) => {
                      if (!d.hours) return;
                      d.hours.exceptions = moveListItem(d.hours.exceptions ?? [], idx, idx + delta);
                    })
                  }
                  onRemove={() =>
                    mutate((d) => {
                      if (!d.hours) return;
                      d.hours.exceptions = (d.hours.exceptions ?? []).filter((_, i) => i !== idx);
                    })
                  }
                />
                <div className="form-grid">
                  <div className="field">
                    <label>{t('siteContent.exceptionDate')}</label>
                    <input
                      type="date"
                      className="input mono"
                      value={ex.date}
                      disabled={readOnly}
                      onChange={(e) =>
                        mutate((d) => {
                          if (!d.hours?.exceptions?.[idx]) return;
                          d.hours.exceptions[idx].date = e.target.value;
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>{t('siteContent.exceptionHours')}</label>
                    <input
                      className="input mono"
                      value={ex.hours}
                      disabled={readOnly}
                      placeholder="12:00-18:00 / closed / 24h"
                      onChange={(e) =>
                        mutate((d) => {
                          if (!d.hours?.exceptions?.[idx]) return;
                          d.hours.exceptions[idx].hours = e.target.value;
                        })
                      }
                    />
                  </div>
                </div>
                <LocalizedInputs
                  label={t('siteContent.exceptionNote')}
                  value={ex.note}
                  disabled={readOnly}
                  maxLength={120}
                  onChange={(val) =>
                    mutate((d) => {
                      if (!d.hours?.exceptions?.[idx]) return;
                      d.hours.exceptions[idx].note = val;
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

/** Prices of several hours at once (3 h, 5 h): columns of the price table on the TVs. A block without a price is not saved. */
function RateBlocks({ rate, disabled, t, onChange }: { rate: SiteContentZoneRate; disabled: boolean; t: ReturnType<typeof useI18n>['t']; onChange: (next: SiteContentPriceBlock[]) => void }) {
  const blocks = rate.blocks ?? [];
  const used = blocks.map((b) => b.h);
  const nextHours = [3, 5, 2, 4, 6, 8, 10, 12].find((h) => !used.includes(h)) ?? 24;
  const patch = (i: number, part: Partial<SiteContentPriceBlock>) => onChange(blocks.map((b, j) => (j === i ? { ...b, ...part } : b)));
  return (
    <div className="sc-blocks">
      <div className="sc-nested-head">
        <span>{t('siteContent.blocksTitle')}</span>
        <button type="button" className="btn small" disabled={disabled || blocks.length >= SITE_CONTENT_LIMITS.rateBlocks} onClick={() => onChange([...blocks, { h: nextHours, price: 0 }])}>
          <Plus size={12} /> {t('siteContent.addBlock')}
        </button>
      </div>
      <span className="hint">{t('siteContent.blocksHint')}</span>
      {blocks.map((b, i) => (
        <div key={i} className="sc-block-row">
          <label>
            {t('siteContent.blockHours')}
            <input type="number" step={1} min={2} max={24} className="input mono" value={b.h || ''} disabled={disabled} onChange={(e) => patch(i, { h: Math.trunc(Number(e.target.value)) || 0 })} />
          </label>
          <label>
            {t('siteContent.blockPrice')}
            <input type="number" step={0.5} min={0} className="input mono" value={b.price || ''} placeholder="—" disabled={disabled} onChange={(e) => patch(i, { price: Number(e.target.value) || 0 })} />
          </label>
          <span className="dim">{b.h > 0 && b.price > 0 ? t('siteContent.blockPerHour', { price: Math.round((b.price / b.h) * 100) / 100 }) : ''}</span>
          <button type="button" className="icon-btn is-danger" disabled={disabled} title={t('siteContent.removeBlock')} onClick={() => onChange(blocks.filter((_, j) => j !== i))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Edits zone cards (`zones[]` with `price`, `rates[]`, `specs[]`) and flat packages (`packages[]`). */
export function PricingEditor({ draft, mutate, readOnly }: SectionEditorProps) {
  const { t } = useI18n();
  const zones = draft.zones ?? [];
  const packages = draft.packages ?? [];

  return (
    <div className="sc-stack">
      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>
              <Coins size={17} /> {t('siteContent.zonesTitle')}
            </h2>
            <div className="hint">{t('siteContent.zonesHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || zones.length >= SITE_CONTENT_LIMITS.zones}
            onClick={() =>
              mutate((d) => {
                d.zones = [
                  ...(d.zones ?? []),
                  {
                    name: {
                      pl: translate('pl', 'siteset.defaultZoneName' as never),
                      uk: translate('uk', 'siteset.defaultZoneName' as never),
                      en: translate('en', 'siteset.defaultZoneName' as never),
                      ru: '\u041d\u043e\u0432\u0430\u044f \u0437\u043e\u043d\u0430',
                    },
                    price: '',
                    rates: [],
                    specs: [],
                  },
                ];
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addZone')}
          </button>
        </div>

        {zones.length === 0 ? (
          <div className="dim">{t('siteContent.emptyList')}</div>
        ) : (
          <div className="sc-stack-sm">
            {zones.map((zone, zIdx) => {
              const rates = zone.rates ?? [];
              const specs = zone.specs ?? [];
              return (
                <div key={zIdx} className="sc-list-card">
                  <ListItemToolbar
                    title={`${t('siteContent.zoneLabel')} #${zIdx + 1}`}
                    index={zIdx}
                    total={zones.length}
                    disabled={readOnly}
                    onMove={(delta) =>
                      mutate((d) => {
                        d.zones = moveListItem(d.zones ?? [], zIdx, zIdx + delta);
                      })
                    }
                    onRemove={() =>
                      mutate((d) => {
                        d.zones = (d.zones ?? []).filter((_, i) => i !== zIdx);
                      })
                    }
                  />

                  <LocalizedInputs
                    label={t('siteContent.fieldName')}
                    value={zone.name}
                    requireAll
                    disabled={readOnly}
                    maxLength={80}
                    onChange={(val) =>
                      mutate((d) => {
                        if (!d.zones?.[zIdx]) return;
                        d.zones[zIdx].name = val;
                      })
                    }
                  />

                  <div className="form-grid" style={{ marginTop: 8 }}>
                    <div className="field">
                      <label>{t('siteContent.singlePrice')}</label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        className="input mono"
                        value={zone.price === '' || zone.price === undefined ? '' : zone.price}
                        disabled={readOnly}
                        placeholder="—"
                        onChange={(e) =>
                          mutate((d) => {
                            if (!d.zones?.[zIdx]) return;
                            const raw = e.target.value.trim();
                            d.zones[zIdx].price = raw === '' ? '' : Number(raw);
                          })
                        }
                      />
                    </div>
                    <div className="field" style={{ justifyContent: 'flex-end' }}>
                      <label>{t('siteContent.featuredZone')}</label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 34 }}>
                        <Switch
                          on={Boolean(zone.featured)}
                          disabled={readOnly}
                          label={t('siteContent.featuredZone')}
                          onChange={(on) =>
                            mutate((d) => {
                              if (!d.zones?.[zIdx]) return;
                              d.zones[zIdx].featured = on;
                            })
                          }
                        />
                        <span className="dim" style={{ fontSize: 12 }}>
                          {zone.featured ? t('common.yes') : t('common.no')}
                        </span>
                      </div>
                    </div>
                  </div>

                  <LocalizedInputs
                    label={t('siteContent.badgeLabel')}
                    value={zone.badge}
                    disabled={readOnly}
                    maxLength={40}
                    onChange={(val) =>
                      mutate((d) => {
                        if (!d.zones?.[zIdx]) return;
                        d.zones[zIdx].badge = val;
                      })
                    }
                  />

                  <LocalizedInputs
                    label={t('siteContent.unitLabel')}
                    value={zone.unit}
                    disabled={readOnly}
                    maxLength={SITE_CONTENT_LIMITS.unitLen}
                    onChange={(val) =>
                      mutate((d) => {
                        if (!d.zones?.[zIdx]) return;
                        d.zones[zIdx].unit = val;
                      })
                    }
                  />

                  {/* Nested rates */}
                  <div className="sc-nested-block">
                    <div className="sc-nested-head">
                      <span>{t('siteContent.ratesTitle')}</span>
                      <button
                        type="button"
                        className="btn small"
                        disabled={readOnly || rates.length >= SITE_CONTENT_LIMITS.zoneRates}
                        onClick={() =>
                          mutate((d) => {
                            const target = d.zones?.[zIdx];
                            if (!target) return;
                            target.rates = [
                              ...(target.rates ?? []),
                              {
                                days: {
                                  pl: translate('pl', 'siteset.defaultRateDays' as never),
                                  uk: translate('uk', 'siteset.defaultRateDays' as never),
                                  en: translate('en', 'siteset.defaultRateDays' as never),
                                  ru: '\u041f\u043d \u2013 \u0427\u0442',
                                },
                                hours: { pl: '', uk: '', en: '', ru: '' },
                                price: 10,
                              },
                            ];
                          })
                        }
                      >
                        <Plus size={12} /> {t('siteContent.addRate')}
                      </button>
                    </div>
                    {rates.map((rate, rIdx) => (
                      <div key={rIdx} className="sc-nested-card">
                        <ListItemToolbar
                          title={`${t('siteContent.rateLabel')} #${rIdx + 1}`}
                          index={rIdx}
                          total={rates.length}
                          disabled={readOnly}
                          onMove={(delta) =>
                            mutate((d) => {
                              const target = d.zones?.[zIdx];
                              if (!target?.rates) return;
                              target.rates = moveListItem(target.rates, rIdx, rIdx + delta);
                            })
                          }
                          onRemove={() =>
                            mutate((d) => {
                              const target = d.zones?.[zIdx];
                              if (!target?.rates) return;
                              target.rates = target.rates.filter((_, i) => i !== rIdx);
                            })
                          }
                        />
                        <div className="field" style={{ maxWidth: 160 }}>
                          <label>{t('siteContent.ratePrice')}</label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            className="input mono"
                            value={rate.price}
                            disabled={readOnly}
                            onChange={(e) =>
                              mutate((d) => {
                                const item = d.zones?.[zIdx]?.rates?.[rIdx];
                                if (!item) return;
                                const num = Number(e.target.value);
                                item.price = Number.isFinite(num) ? num : 0;
                              })
                            }
                          />
                        </div>
                        <RateBlocks
                          rate={rate}
                          disabled={readOnly}
                          t={t}
                          onChange={(next) =>
                            mutate((d) => {
                              const item = d.zones?.[zIdx]?.rates?.[rIdx];
                              if (!item) return;
                              if (next.length > 0) item.blocks = next;
                              else delete item.blocks;
                            })
                          }
                        />
                        <LocalizedInputs
                          label={t('siteContent.rateDays')}
                          value={rate.days}
                          requireAll
                          disabled={readOnly}
                          maxLength={60}
                          onChange={(val) =>
                            mutate((d) => {
                              const item = d.zones?.[zIdx]?.rates?.[rIdx];
                              if (item) item.days = val;
                            })
                          }
                        />
                        <LocalizedInputs
                          label={t('siteContent.rateHours')}
                          value={rate.hours}
                          disabled={readOnly}
                          maxLength={80}
                          onChange={(val) =>
                            mutate((d) => {
                              const item = d.zones?.[zIdx]?.rates?.[rIdx];
                              if (item) item.hours = val;
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>

                  {/* Nested specs */}
                  <div className="sc-nested-block">
                    <div className="sc-nested-head">
                      <span>{t('siteContent.specsTitle')}</span>
                      <button
                        type="button"
                        className="btn small"
                        disabled={readOnly || specs.length >= 12}
                        onClick={() =>
                          mutate((d) => {
                            const target = d.zones?.[zIdx];
                            if (!target) return;
                            target.specs = [...(target.specs ?? []), ''];
                          })
                        }
                      >
                        <Plus size={12} /> {t('siteContent.addSpec')}
                      </button>
                    </div>
                    {specs.map((spec, sIdx) => (
                      <div key={sIdx} className="sc-nested-card">
                        <ListItemToolbar
                          title={`#${sIdx + 1}`}
                          index={sIdx}
                          total={specs.length}
                          disabled={readOnly}
                          onMove={(delta) =>
                            mutate((d) => {
                              const target = d.zones?.[zIdx];
                              if (!target?.specs) return;
                              target.specs = moveListItem(target.specs, sIdx, sIdx + delta);
                            })
                          }
                          onRemove={() =>
                            mutate((d) => {
                              const target = d.zones?.[zIdx];
                              if (!target?.specs) return;
                              target.specs = target.specs.filter((_, i) => i !== sIdx);
                            })
                          }
                        />
                        <LocalizedInputs
                          label={t('siteContent.specLabel')}
                          value={spec}
                          allowShared
                          disabled={readOnly}
                          maxLength={120}
                          onChange={(val) =>
                            mutate((d) => {
                              const target = d.zones?.[zIdx];
                              if (!target?.specs) return;
                              target.specs[sIdx] = val;
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="section">
        <div className="sc-section-head">
          <div>
            <h2>{t('siteContent.packagesTitle')}</h2>
            <div className="hint">{t('siteContent.packagesHint')}</div>
          </div>
          <button
            type="button"
            className="btn small primary"
            disabled={readOnly || packages.length >= SITE_CONTENT_LIMITS.packages}
            onClick={() =>
              mutate((d) => {
                d.packages = [
                  ...(d.packages ?? []),
                  {
                    name: { pl: '', uk: '', en: '', ru: '' },
                    price: 55,
                    unit: {
                      pl: translate('pl', 'siteset.defaultPackageUnit' as never),
                      uk: translate('uk', 'siteset.defaultPackageUnit' as never),
                      en: translate('en', 'siteset.defaultPackageUnit' as never),
                      ru: '\u043f\u0430\u043a\u0435\u0442',
                    },
                  },
                ];
              })
            }
          >
            <Plus size={14} /> {t('siteContent.addPackage')}
          </button>
        </div>

        {packages.length === 0 ? (
          <div className="dim">{t('siteContent.emptyList')}</div>
        ) : (
          <div className="sc-stack-sm">
            {packages.map((pack, pIdx) => (
              <div key={pIdx} className="sc-list-card">
                <ListItemToolbar
                  title={`${t('siteContent.packageLabel')} #${pIdx + 1}`}
                  index={pIdx}
                  total={packages.length}
                  disabled={readOnly}
                  onMove={(delta) =>
                    mutate((d) => {
                      d.packages = moveListItem(d.packages ?? [], pIdx, pIdx + delta);
                    })
                  }
                  onRemove={() =>
                    mutate((d) => {
                      d.packages = (d.packages ?? []).filter((_, i) => i !== pIdx);
                    })
                  }
                />
                <div className="field" style={{ maxWidth: 180 }}>
                  <label>{t('siteContent.packagePrice')}</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    className="input mono"
                    value={pack.price === '' ? '' : pack.price}
                    disabled={readOnly}
                    onChange={(e) =>
                      mutate((d) => {
                        const target = d.packages?.[pIdx];
                        if (!target) return;
                        const raw = e.target.value.trim();
                        target.price = raw === '' ? '' : Number(raw);
                      })
                    }
                  />
                </div>
                <LocalizedInputs
                  label={t('siteContent.fieldName')}
                  value={pack.name}
                  requireAll
                  disabled={readOnly}
                  maxLength={80}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.packages?.[pIdx]) d.packages[pIdx].name = val;
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.unitLabel')}
                  value={pack.unit}
                  disabled={readOnly}
                  maxLength={SITE_CONTENT_LIMITS.unitLen}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.packages?.[pIdx]) d.packages[pIdx].unit = val;
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.packageDetails')}
                  value={pack.details}
                  disabled={readOnly}
                  maxLength={120}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.packages?.[pIdx]) d.packages[pIdx].details = val;
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.packageHours')}
                  value={pack.hours}
                  disabled={readOnly}
                  maxLength={80}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.packages?.[pIdx]) d.packages[pIdx].hours = val;
                    })
                  }
                />
                <LocalizedInputs
                  label={t('siteContent.packageBonus')}
                  value={pack.bonus}
                  disabled={readOnly}
                  maxLength={120}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.packages?.[pIdx]) d.packages[pIdx].bonus = val;
                    })
                  }
                />
                <label className="tv-check-row is-inline">
                  <Switch
                    on={Boolean(pack.featured)}
                    disabled={readOnly}
                    label={t('siteContent.packageFeatured')}
                    onChange={(on) =>
                      mutate((d) => {
                        const item = d.packages?.[pIdx];
                        if (!item) return;
                        if (on) item.featured = true;
                        else delete item.featured;
                      })
                    }
                  />
                  <span>{t('siteContent.packageFeatured')}</span>
                </label>
                <LocalizedInputs
                  label={t('siteContent.packageBadge')}
                  value={pack.badge}
                  disabled={readOnly}
                  maxLength={40}
                  onChange={(val) =>
                    mutate((d) => {
                      if (d.packages?.[pIdx]) d.packages[pIdx].badge = val;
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
