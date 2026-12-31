import { selectPriceItems } from '../../../protocol/src/tvRouting';
import type { SiteContentPackagePayload, SiteContentZonePayload, SiteContentZoneRatePayload } from '../config';
import { esc } from '../i18n';
import { clockHtml, hudSig } from './hud';
import { isWeekendTariffNow, resolveActiveTariffLabel } from './mediaHelpers';
import { buildTablePages, isNightPackage, tableHeadHtml, tablePagesHtml } from './pricesTable';
import type { KioskRenderState, KioskSceneModule } from './types';

/** Seconds one page stays on when the price list does not fit one screen. */
export const PRICE_PAGE_SEC = 12;
/** Cards on one page. More would need text that cannot be read from across the hall: the list gets another page instead. */
const PER_PAGE = {
  landscape: { zones: 4, asks: 6, packages: 4 },
  portrait: { zones: 3, asks: 4, packages: 4 },
} as const;
/** Packages that still fit as a band under the zones. */
const PACKAGES_WITH_ZONES = { landscape: 3, portrait: 2 } as const;
const ACCENTS = 6;

export interface ZoneView {
  name: string;
  badge: string;
  featured: boolean;
  unit: string;
  specs: string[];
  /** `blocks`: prices of several hours at once (table look) */
  rates: Array<{ days: string; hours: string; price: string; now: boolean; blocks: Array<{ h: number; price: number }> }>;
  /** Stable colour of the zone (its place in the club's list, not on the page) */
  accent: number;
}

export interface PackageView {
  name: string;
  price: string;
  unit: string;
  details: string;
  hours: string;
  bonus: string;
  badge: string;
  featured: boolean;
  night: boolean;
}

export interface PricePage {
  zones: ZoneView[];
  /** Zones without a price ("ask the administrator"): small cards, so they do not take the room of real prices */
  asks: ZoneView[];
  packages: PackageView[];
}

function isObj<T>(v: unknown): v is T {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** A price as shown: a finite number, or a short plain string (site content is untrusted input). */
function priceText(v: unknown): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '';
  if (typeof v === 'string') return v.trim().slice(0, 16);
  return '';
}

/** Prices of several hours at once: whole hours from 2, one price per length, shortest first. */
function blocksOf(v: unknown): Array<{ h: number; price: number }> {
  const out = new Map<number, number>();
  for (const b of Array.isArray(v) ? v : []) {
    if (!isObj<{ h?: unknown; price?: unknown }>(b)) continue;
    const { h, price } = b;
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 2 || h > 24 || out.has(h)) continue;
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) out.set(h, Math.round(price * 100) / 100);
  }
  return [...out].map(([h, price]) => ({ h, price })).sort((a, b) => a.h - b.h);
}

/** Localized text clipped to `max` characters (escaped later by esc()). */
function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Splits the price list into pages: priced zones first, then zones without a price, then packages. A few packages share the
 * page of the zones; more of them get pages of their own.
 */
export function buildPricePages(zones: ZoneView[], packages: PackageView[], portrait: boolean): PricePage[] {
  const per = portrait ? PER_PAGE.portrait : PER_PAGE.landscape;
  const priced = zones.filter((z) => z.rates.length > 0);
  const asks = zones.filter((z) => z.rates.length === 0);
  const pages: PricePage[] = chunk(priced, per.zones).map((part) => ({ zones: part, asks: [], packages: [] }));

  if (asks.length > 0) {
    const last = pages[pages.length - 1];
    // Next to at most `zones` big cards a row of small ones still fits.
    if (last && asks.length <= (portrait ? 2 : 4)) last.asks = asks;
    else for (const part of chunk(asks, per.asks)) pages.push({ zones: [], asks: part, packages: [] });
  }
  if (packages.length > 0) {
    const limit = portrait ? PACKAGES_WITH_ZONES.portrait : PACKAGES_WITH_ZONES.landscape;
    const only = pages.length === 1 ? pages[0] : null;
    const rows = only ? (portrait ? only.zones.length : only.zones.length > 2 ? 2 : 1) + (only.asks.length > 0 ? 1 : 0) : 0;
    // A band of packages takes the height of one more row; with more rows the texts would have to shrink.
    const room = only !== null && packages.length <= limit && rows <= 2;
    if (only && room) only.packages = packages;
    else for (const part of chunk(packages, per.packages)) pages.push({ zones: [], asks: [], packages: part });
  }
  return pages;
}

/** A unit without a currency ("pakiet") is shown after the amount in złoty. */
function packageUnit(unit: string): { currency: string; per: string } {
  if (!unit) return { currency: 'zł', per: '' };
  return /zł|pln|€|eur|\$|₴|грн/i.test(unit) ? { currency: unit, per: '' } : { currency: 'zł', per: unit };
}

export function createPricesScene(): KioskSceneModule {
  let lastSig = '';
  let pageIdx = 0;
  let pageCount = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const showPage = (stage: HTMLElement, idx: number) => {
    stop();
    pageIdx = pageCount > 0 ? idx % pageCount : 0;
    for (const sel of ['.tv-pz-page', '.tv-pz-dot']) {
      stage.querySelectorAll?.(sel).forEach((el, i) => el.classList?.toggle('is-active', i === pageIdx));
    }
    if (pageCount > 1) timer = setTimeout(() => showPage(stage, pageIdx + 1), PRICE_PAGE_SEC * 1000);
  };

  /** Long names or many specs: first a slightly smaller text, then without the side details; never cut or overlapped. */
  const fit = (stage: HTMLElement) => {
    // A table has more in it than a card and may give more.
    const sizes = stage.querySelector?.('.is-table') ? ['1', '0.94', '0.88', '0.82', '0.76', '0.7', '0.64', '0.58'] : ['1', '0.92', '0.84'];
    stage.querySelectorAll?.('.tv-pz-page').forEach((node) => {
      const page = node as HTMLElement;
      if (!page.classList || typeof page.style?.setProperty !== 'function') return;
      const overflows = () =>
        page.scrollHeight > page.clientHeight + 2 ||
        Array.from(page.querySelectorAll<HTMLElement>('.tv-pz-fit')).some((el) => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2);
      page.classList.remove('is-tight');
      for (const k of sizes) {
        page.style.setProperty('--pz-fit', k);
        if (!overflows()) return;
      }
      page.classList.add('is-tight');
    });
  };

  return {
    type: 'prices',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const { i18n } = state;
      const site = state.siteCfg.site ?? {};
      const tx = (v: unknown, max = 80) => clip(i18n.t(v), max);
      const weekendNow = isWeekendTariffNow(i18n, state.now);
      const items = selectPriceItems<SiteContentZonePayload, SiteContentPackagePayload>(state.siteContent, state.scene.options);
      const perHour = i18n.ui('availability.scenes.perHour');
      const allZones: unknown[] = Array.isArray(state.siteContent?.zones) ? state.siteContent.zones : [];

      const zones = items.zones.map((z): ZoneView => {
        const rates = (Array.isArray(z.rates) ? z.rates : [])
          .filter(isObj<SiteContentZoneRatePayload>)
          .map((r) => ({ days: tx(r.days, 40), hours: r.hours ? tx(r.hours, 60) : '', price: priceText(r.price), now: false, blocks: blocksOf(r.blocks) }))
          .filter((r) => r.price);
        const flat = priceText(z.price);
        if (rates.length === 0 && flat) rates.push({ days: '', hours: '', price: flat, now: false, blocks: [] });
        // Two rates are "weekday" and "weekend" by the club's convention; for other lists nothing says which one is on.
        if (rates.length === 2) rates[weekendNow ? 1 : 0].now = true;
        return {
          name: tx(z.name, 40),
          badge: z.badge ? tx(z.badge, 24) : '',
          featured: z.featured === true,
          unit: z.unit ? tx(z.unit, 16) : perHour,
          specs: (Array.isArray(z.specs) ? z.specs : []).map((s) => tx(s, 40)).filter(Boolean).slice(0, 4),
          rates: rates.slice(0, 4),
          accent: (Math.max(0, allZones.indexOf(z)) % ACCENTS) + 1,
        };
      });
      const packages = items.packages.map(
        (p): PackageView => ({
          name: tx(p.name, 40),
          price: priceText(p.price),
          unit: p.unit ? tx(p.unit, 16) : '',
          details: tx(p.details),
          hours: tx(p.hours),
          bonus: tx(p.bonus),
          badge: p.badge ? tx(p.badge, 24) : '',
          featured: p.featured === true,
          night: isNightPackage(p.name),
        }),
      );

      const win = typeof window !== 'undefined' ? window : undefined;
      const portrait = Number(win?.innerHeight) > Number(win?.innerWidth);
      const table = state.scene.options?.pricesLayout === 'table';
      const pages = table ? buildTablePages(zones, packages, portrait) : buildPricePages(zones, packages, portrait);
      const ask = i18n.ui('availability.scenes.askPrice');
      const nowLabel = i18n.ui('availability.scenes.nowLabel');
      const hasTariff = zones.some((z) => z.rates.some((r) => r.now));

      const head = (name: string, badge: string) =>
        `<div class="tv-pz-head${name.length > 18 ? ' is-long' : ''}"><h2>${esc(name)}</h2>${badge ? `<span class="tv-pz-badge">${esc(badge)}</span>` : ''}</div>`;
      const specsHtml = (z: ZoneView) => (z.specs.length > 0 ? `<p class="tv-pz-specs">${z.specs.map((s) => `<span>${esc(s)}</span>`).join('')}</p>` : '');

      const zoneHtml = (z: ZoneView) => {
        const main = z.rates.find((r) => r.now) ?? z.rates[0];
        const rest = z.rates.filter((r) => r !== main);
        const label = [main.now ? nowLabel : '', main.days].filter(Boolean).join(' · ');
        return `
          <article class="tv-pz-card tv-pz--c${z.accent}${z.featured ? ' is-featured' : ''} tv-pz-fit">
            ${head(z.name, z.badge)}
            <div class="tv-pz-main">
              ${label ? `<span class="tv-pz-label${main.now ? ' is-now' : ''}">${esc(label)}</span>` : ''}
              <div class="tv-pz-price"><b>${esc(main.price)}</b><small>${esc(z.unit)}</small></div>
              ${main.hours ? `<span class="tv-pz-hours">${esc(main.hours)}</span>` : ''}
            </div>
            ${rest.length > 0 ? `<div class="tv-pz-alts">${rest
              .map(
                (r) =>
                  `<div class="tv-pz-alt"><span><strong>${esc(r.days)}</strong>${r.hours ? `<em class="tv-pz-hours">${esc(r.hours)}</em>` : ''}</span><b>${esc(r.price)}<small>${esc(z.unit)}</small></b></div>`,
              )
              .join('')}</div>` : ''}
            ${specsHtml(z)}
          </article>`;
      };
      const askHtml = (z: ZoneView) => `
          <article class="tv-pz-ask tv-pz--c${z.accent} tv-pz-fit">
            ${head(z.name, z.badge)}
            <p class="tv-pz-asktext">${esc(ask)}</p>
            ${specsHtml(z)}
          </article>`;
      const packageHtml = (p: PackageView) => {
        const { currency, per } = packageUnit(p.unit);
        return `
          <article class="tv-pz-pack${p.featured ? ' is-featured' : ''} tv-pz-fit">
            ${head(p.name, p.badge || (p.featured ? i18n.ui('availability.scenes.bestDeal') : ''))}
            <div class="tv-pz-packrow">
              <div class="tv-pz-packinfo">
                ${p.details ? `<strong>${esc(p.details)}</strong>` : ''}
                ${p.hours ? `<span class="tv-pz-hours">${esc(p.hours)}</span>` : ''}
                ${p.bonus ? `<span class="tv-pz-bonus">${esc(p.bonus)}</span>` : ''}
              </div>
              ${
                p.price
                  ? `<div class="tv-pz-price"><b>${esc(p.price)}</b><small>${esc(currency)}${per ? `<i>${esc(per)}</i>` : ''}</small></div>`
                  : `<p class="tv-pz-asktext">${esc(ask)}</p>`
              }
            </div>
          </article>`;
      };

      const group = (cls: string, n: number, html: string) => `<div class="tv-pz-grid ${cls} tv-pz-n${Math.min(n, 6)}">${html}</div>`;
      const cardsHtml = () => pages
        .map((pg, i) => {
          const only = pg.zones.length === 0 && pg.asks.length === 0;
          const few = only && pg.packages.length <= (portrait ? 2 : 1);
          return `
          <section class="tv-pz-page${i === 0 ? ' is-active' : ''}${only ? ' is-packages' : ''}${few ? ' is-few' : ''}${pg.zones.length === 0 && !only ? ' is-asks' : ''}${pg.asks.length + pg.packages.length === 0 ? ' is-tall' : ''}">
            ${pg.zones.length > 0 ? group('tv-pz-zones', pg.zones.length, pg.zones.map(zoneHtml).join('')) : ''}
            ${pg.asks.length > 0 ? group('tv-pz-asks', pg.asks.length, pg.asks.map(askHtml).join('')) : ''}
            ${
              pg.packages.length > 0
                ? `<div class="tv-pz-packs"><h2 class="tv-pz-section">${esc(i18n.ui('availability.scenes.packagesTitle'))}</h2>${group('tv-pz-packgrid', pg.packages.length, pg.packages.map(packageHtml).join(''))}</div>`
                : ''
            }
          </section>`;
        })
        .join('');
      const pagesHtml = table
        ? tablePagesHtml(pages, i18n, { ask, now: nowLabel, perHour: i18n.ui('availability.scenes.perHourShort'), bestDeal: i18n.ui('availability.scenes.bestDeal') })
        : cardsHtml();

      const tariff = hasTariff
        ? `<div class="tv-pz-tariff">${esc(i18n.ui('availability.scenes.activeNow', { tariff: clip(resolveActiveTariffLabel(state.siteContent, i18n, state.now), 40) }))}</div>`
        : '';
      const titleText = i18n.ui('availability.scenes.pricesTitle');
      const emptyHtml = `<div class="tv-pz-empty">${esc(i18n.ui('availability.scenes.pricesEmpty'))}</div>`;
      const sig = `${state.scene.id}|${table}|${portrait}|${hudSig(state)}|${site.logo || ''}|${site.name || ''}|${titleText}|${tariff}|${pagesHtml}`;
      if (sig === lastSig && stage.querySelector('.tv-scene--prices')) {
        const clockEl = stage.querySelector('.tv-clock');
        if (clockEl) clockEl.textContent = i18n.formatClubTime(state.now);
        return;
      }
      lastSig = sig;
      pageCount = pages.length;

      const dots =
        pages.length > 1 ? `<div class="tv-pz-dots" aria-hidden="true">${pages.map((_, i) => `<span class="tv-pz-dot${i === 0 ? ' is-active' : ''}"></span>`).join('')}</div>` : '';
      const tableTitle = zones.length === 0 && packages.length > 0 ? i18n.ui('availability.scenes.packagesTitle') : [titleText, packages.length > 0 ? i18n.ui('availability.scenes.packagesTitle') : ''].filter(Boolean).join(' · ');
      const cardsHead = () => `
          <header class="tv-pz-top">
            <img class="tv-pz-logo" src="${esc(site.logo || 'assets/logo.svg')}" alt="" width="54" height="54">
            <h1>${esc(titleText)}</h1>
            ${dots}
            ${tariff}
            ${clockHtml(state)}
          </header>`;

      stage.innerHTML = `
        <div class="tv-scene tv-scene--prices${table ? ' is-table' : ''}${table && pages.some((p) => p.zones.length > 0 && p.packages.length + p.asks.length > 1) ? ' is-crowded' : ''}">
          ${table ? tableHeadHtml(typeof site.name === 'string' ? site.name : '', tableTitle, clockHtml(state), dots) : cardsHead()}
          <main class="tv-pz-pages">${pagesHtml || emptyHtml}</main>
        </div>`;
      fit(stage);
      // The brand font is wider than its fallback: measure again when it has loaded.
      const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
      const measured = sig;
      void fonts?.ready?.then(() => {
        if (measured === lastSig) fit(stage);
      });
      showPage(stage, pageIdx < pageCount ? pageIdx : 0);
    },

    destroy() {
      stop();
      lastSig = '';
      pageIdx = 0;
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.innerHTML = '';
    },
  };
}
