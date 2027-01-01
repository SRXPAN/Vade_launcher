import { Gift, HelpCircle, Minus, Monitor, Moon, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SiteContentZoneRate } from '@vade/protocol';
import { useI18n, type I18nKey } from '../../i18n';
import { resolveLocalized } from '../helpers';
import { EasyCard, EasyNote, type SimpleEditorProps } from './kit';
import { bestBlock, blockHours, hasZonePrice, parsePrice, perHour, rateIssues, startPricing, writePrice, type PriceSpot } from './pricingModel';
import './pricing.css';

const NIGHT = /noc|night/i;
const DAY_KEYS: I18nKey[] = ['ez.price.mon', 'ez.price.tue', 'ez.price.wed', 'ez.price.thu', 'ez.price.fri', 'ez.price.sat', 'ez.price.sun'];

/** A price that is typed straight into the picture, or changed with − and +. A wrong text goes back to the last price. */
function PriceCell({ price, label, optional, disabled, warn, onChange, onFocus }: { price: number | null; label: string; optional?: boolean; disabled: boolean; warn?: boolean; onChange: (v: number | null) => void; onFocus: () => void }) {
  const { t, locale } = useI18n();
  const show = (v: number | null) => (v === null ? '' : v.toLocaleString(locale, { useGrouping: false }));
  const [text, setText] = useState(show(price));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(show(price));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [price, editing]);
  const step = (by: number) => {
    onFocus();
    const next = Math.round(((price ?? 0) + by) * 100) / 100;
    if (next > 0) onChange(next);
  };
  const type = (v: string) => {
    setText(v);
    const n = parsePrice(v);
    if (n !== null) onChange(n);
    else if (optional && !v.trim()) onChange(null);
  };
  const bad = editing && text.trim() !== '' && parsePrice(text) === null;
  return (
    <div className={`ez-price${price === null ? ' is-empty' : ''}${warn ? ' is-warn' : ''}${bad ? ' is-bad' : ''}`}>
      <button type="button" tabIndex={-1} aria-label={t('ez.price.less', { what: label })} disabled={disabled || price === null || price <= 1} onClick={() => step(-1)}>
        <Minus size={16} />
      </button>
      <label>
        <input
          inputMode="decimal"
          aria-label={label}
          value={text}
          disabled={disabled}
          placeholder={t('ez.price.empty')}
          onFocus={(e) => {
            setEditing(true);
            onFocus();
            e.target.select();
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onChange={(e) => type(e.target.value)}
        />
        {price !== null && <span aria-hidden="true">zł</span>}
      </label>
      <button type="button" tabIndex={-1} aria-label={t('ez.price.more', { what: label })} disabled={disabled} onClick={() => step(1)}>
        <Plus size={16} />
      </button>
    </div>
  );
}

/** First price of a zone without one. A button confirms it: the zone becomes a table, which must not happen mid-typing. */
function StartPrice({ name, disabled, onStart }: { name: string; disabled: boolean; onStart: (price: number) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const price = parsePrice(text);
  return (
    <form
      className="ez-list-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (price !== null) onStart(price);
      }}
    >
      <strong>{name}</strong>
      <input className="input ez-input" inputMode="decimal" value={text} disabled={disabled} placeholder={t('ez.price.empty')} aria-label={t('ez.price.firstPrice', { zone: name })} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="btn" disabled={disabled || price === null}>
        <Plus size={15} /> {t('ez.price.addPrice')}
      </button>
    </form>
  );
}

/** Prices typed straight into a picture of the price list. Names, translations and hardware live in the detailed view. */
export function PricingSimple({ draft, mutate, readOnly }: SimpleEditorProps) {
  const { t, lang, locale } = useI18n();
  /** The cell being edited, said in words above the table */
  const [spot, setSpot] = useState<(PriceSpot & { pkg?: undefined }) | { pkg: number } | null>(null);
  const zones = draft.zones ?? [];
  const packages = draft.packages ?? [];
  const hours = blockHours(zones);
  const plural = new Intl.PluralRules(locale);
  const hourWord = (h: number) => {
    const form = plural.select(h);
    return t(form === 'one' ? 'ez.price.hourOne' : form === 'few' ? 'ez.price.hourFew' : 'ez.price.hourMany', { h });
  };
  const money = (v: number) => v.toLocaleString(locale, { useGrouping: false });
  const priced = zones.map((z, i) => ({ z, i })).filter(({ z }) => hasZonePrice(z));
  const unpriced = zones.map((z, i) => ({ z, i })).filter(({ z }) => !hasZonePrice(z));

  const saying = (): { what: string; price: number | null } | null => {
    if (!spot) return null;
    if (spot.pkg !== undefined) {
      const p = packages[spot.pkg];
      return p ? { what: t('ez.price.package', { name: resolveLocalized(p.name, lang) }), price: typeof p.price === 'number' ? p.price : null } : null;
    }
    const z = zones[spot.zone];
    const r = z?.rates?.[spot.rate];
    if (!z) return null;
    const price = spot.h === 1 ? (r?.price ?? (Number(z.price) || null)) : (r?.blocks?.find((b) => b.h === spot.h)?.price ?? null);
    return { what: t('ez.price.what', { zone: resolveLocalized(z.name, lang), days: r ? resolveLocalized(r.days, lang) : t('ez.price.everyDay'), hours: hourWord(spot.h) }), price };
  };
  const said = saying();

  return (
    <div className="ez-stack">
      <div className="ez-say" aria-live="polite">
        {said ? (
          <>
            {said.what}: <strong>{said.price ? `${money(said.price)} zł` : t('ez.price.notSet')}</strong>
          </>
        ) : (
          t('ez.price.start')
        )}
      </div>

      {priced.map(({ z, i }) => {
        const name = resolveLocalized(z.name, lang);
        const rates: Array<Pick<SiteContentZoneRate, 'price' | 'blocks'> & { days: string; hours: string }> = z.rates?.length
          ? z.rates.map((r) => ({ price: r.price, blocks: r.blocks, days: resolveLocalized(r.days, lang), hours: resolveLocalized(r.hours, lang) }))
          : [{ price: Number(z.price) || 0, days: t('ez.price.everyDay'), hours: '' }];
        const cols = z.rates?.length ? hours : [];
        return (
          <EasyCard key={i} icon={Monitor} title={name} help={t('ez.price.zoneHelp')} tone={z.featured ? 'accent' : undefined}>
            <div className={`ez-ptable ez-cols-${cols.length + 1}`}>
              <div className="ez-prow is-head" aria-hidden="true">
                <span />
                {[1, ...cols].map((h) => (
                  <span key={h} className="ez-phead">
                    <span className="ez-dots">
                      {Array.from({ length: Math.min(h, 12) }, (_, d) => (
                        <i key={d} />
                      ))}
                    </span>
                    <strong>{hourWord(h)}</strong>
                  </span>
                ))}
              </div>
              {rates.map((r, ri) => {
                const issues = rateIssues(r);
                const best = bestBlock(r);
                const what = (h: number) => t('ez.price.what', { zone: name, days: r.days, hours: hourWord(h) });
                const cell = (h: number, price: number | null) => (
                  <div key={h} className="ez-pcell">
                    <PriceCell price={price} optional={h > 1} disabled={readOnly} label={what(h)} warn={h === 1 ? issues.hourly || issues.high : issues.dear.includes(h)} onFocus={() => setSpot({ zone: i, rate: ri, h })} onChange={(v) => mutate((d) => writePrice(d, { zone: i, rate: ri, h }, v))} />
                    <span className={`ez-each${best === h ? ' is-best' : ''}`}>
                      {h === 1 ? t('ez.price.forHour') : price === null ? t('ez.price.hidden') : t(best === h ? 'ez.price.eachBest' : 'ez.price.each', { price: money(perHour(price, h)) })}
                    </span>
                  </div>
                );
                return (
                  <div key={ri} className="ez-prow-wrap">
                    <div className="ez-prow">
                      <div className="ez-pdays">
                        <strong>{r.days}</strong>
                        {rates.length === 2 && (
                          <span className="ez-week" aria-hidden="true">
                            {DAY_KEYS.map((k, d) => (
                              <i key={k} className={(ri === 0) === d < 4 ? 'is-on' : ''}>
                                {t(k)}
                              </i>
                            ))}
                          </span>
                        )}
                        {r.hours && <span className="ez-small">{r.hours}</span>}
                      </div>
                      {cell(1, r.price > 0 ? r.price : null)}
                      {cols.map((h) => cell(h, r.blocks?.find((b) => b.h === h && b.price > 0)?.price ?? null))}
                    </div>
                    {issues.hourly && <EasyNote tone="warn">{t('ez.price.warnHourly', { price: money(r.price) })}</EasyNote>}
                    {issues.high && <EasyNote tone="warn">{t('ez.price.warnHigh', { price: money(r.price) })}</EasyNote>}
                    {issues.dear.map((h) => (
                      <EasyNote key={h} tone="warn">
                        {t('ez.price.warnDear', { hours: hourWord(h), sum: money(r.price * h) })}
                      </EasyNote>
                    ))}
                  </div>
                );
              })}
            </div>
          </EasyCard>
        );
      })}

      {packages.map((p, i) => {
        const night = NIGHT.test(resolveLocalized(p.name, 'pl')) || NIGHT.test(resolveLocalized(p.name, 'en'));
        const name = resolveLocalized(p.name, lang);
        return (
          <EasyCard key={`p${i}`} icon={night ? Moon : Gift} title={name} tone={night ? 'night' : undefined} help={[resolveLocalized(p.details, lang), resolveLocalized(p.hours, lang)].filter(Boolean).join(' · ')}
            action={
              <div className="ez-pcell">
                <PriceCell
                  price={typeof p.price === 'number' && p.price > 0 ? p.price : null}
                  disabled={readOnly}
                  label={name}
                  onFocus={() => setSpot({ pkg: i })}
                  onChange={(v) =>
                    mutate((d) => {
                      const item = d.packages?.[i];
                      if (item && v !== null) item.price = v;
                    })
                  }
                />
                <span className="ez-each">{t('ez.price.forPackage')}</span>
              </div>
            }
          />
        );
      })}

      {unpriced.length > 0 && (
        <EasyCard icon={HelpCircle} title={t('ez.price.noPrice')} help={t('ez.price.noPriceHelp')}>
          <div className="ez-list">
            {unpriced.map(({ z, i }) => (
              <StartPrice key={i} name={resolveLocalized(z.name, lang)} disabled={readOnly} onStart={(price) => mutate((d) => startPricing(d, i, price))} />
            ))}
          </div>
        </EasyCard>
      )}
      <EasyNote>{t('ez.price.tip')}</EasyNote>
    </div>
  );
}
