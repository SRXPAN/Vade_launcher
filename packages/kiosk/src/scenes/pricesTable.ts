import { esc, type KioskI18n } from '../i18n';
import type { PackageView, ZoneView } from './prices';

/**
 * The "table" look of the prices scene: one card per zone, a row per tariff (Mon-Thu / Fri-Sun) and a column per number
 * of hours, with the price of one hour under every longer block. Packages stand below, the night one with a moon.
 */

export interface PriceTablePage {
  zones: ZoneView[];
  asks: ZoneView[];
  packages: PackageView[];
}

/** Columns after "1 hour": more would not be readable from across the hall. */
const MAX_BLOCK_COLUMNS = 4;

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Zones first; packages and zones without a price share their page while there is room, otherwise they get their own. */
export function buildTablePages(zones: ZoneView[], packages: PackageView[], portrait: boolean): PriceTablePage[] {
  const priced = zones.filter((z) => z.rates.length > 0);
  const asks = zones.filter((z) => z.rates.length === 0);
  const longLists = priced.some((z) => z.rates.length > 2);
  const per = portrait ? (longLists ? 2 : 3) : longLists ? 2 : 4;
  const pages: PriceTablePage[] = chunk(priced, per).map((part) => ({ zones: part, asks: [], packages: [] }));

  const only = pages.length === 1 ? pages[0] : null;
  const room = only !== null && !longLists && only.zones.length <= (portrait ? 2 : 3);
  if (only && room && packages.length <= 2 && asks.length <= 3) {
    only.packages = packages;
    only.asks = asks;
    return pages;
  }
  const packPages = chunk(packages, 4).map((part): PriceTablePage => ({ zones: [], asks: [], packages: part }));
  pages.push(...packPages);
  if (asks.length > 0) {
    const last = packPages[packPages.length - 1];
    if (last && last.packages.length <= 2 && asks.length <= 3) last.asks = asks;
    else for (const part of chunk(asks, 6)) pages.push({ zones: [], asks: part, packages: [] });
  }
  return pages;
}

/** "PLN" of the big numbers; a zone priced in another currency keeps its own ("€/h" -> "€"). */
function currencyOf(unit: string): string {
  const cur = unit.split('/')[0].trim();
  return !cur || /^(zł|pln)$/i.test(cur) ? 'PLN' : cur;
}

/** 21.333 -> "21,33"; whole numbers stay whole. */
export function perHourText(price: number, hours: number, lang: string): string {
  const text = String(Math.round((price / hours) * 100) / 100);
  return lang === 'en' ? text : text.replace('.', ',');
}

/** "Pakiet nocny" under the word PAKIET is just "nocny"; a name that is only that word stays. */
function withoutWord(name: string, words: RegExp): string {
  const rest = name.replace(words, ' ').replace(/\s+/g, ' ').trim();
  return rest || name;
}
const ZONE_WORD = /(?:^|\s)(?:strefa|zone|зона)(?=\s|$)/i;
const PACKAGE_WORD = /(?:^|\s)(?:pakiet|package|пакет)(?=\s|$)/i;
const NIGHT = /noc|night|ніч|ноч/i;

const MOON = `<svg class="tv-pt-moon" viewBox="0 0 300 130" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
  <defs>
    <radialGradient id="ptMoon" cx="0.22" cy="0.3" r="0.85"><stop offset="0" stop-color="#e9fffa"/><stop offset="0.35" stop-color="#7fe9d6"/><stop offset="0.8" stop-color="#17705f"/><stop offset="1" stop-color="#0a3a33"/></radialGradient>
    <radialGradient id="ptGlow"><stop offset="0" stop-color="#25e6c5" stop-opacity="0.38"/><stop offset="1" stop-color="#25e6c5" stop-opacity="0"/></radialGradient>
    <radialGradient id="ptCloud"><stop offset="0" stop-color="#1f8f7d" stop-opacity="0.75"/><stop offset="1" stop-color="#1f8f7d" stop-opacity="0"/></radialGradient>
    <mask id="ptCut"><rect width="300" height="130" fill="#000"/><circle cx="150" cy="62" r="50" fill="#fff"/><circle cx="172" cy="70" r="47" fill="#000"/></mask>
  </defs>
  <circle cx="142" cy="60" r="95" fill="url(#ptGlow)"/>
  <circle cx="150" cy="62" r="50" fill="#04201d"/>
  <g mask="url(#ptCut)"><circle cx="150" cy="62" r="50" fill="url(#ptMoon)"/><g fill="#0d5a4e" opacity="0.45"><circle cx="112" cy="48" r="5"/><circle cx="107" cy="66" r="3.4"/><circle cx="119" cy="83" r="4.4"/><circle cx="127" cy="29" r="3.6"/><circle cx="121" cy="62" r="2.4"/></g></g>
  <g fill="#c9fff4"><circle cx="58" cy="24" r="1"/><circle cx="82" cy="70" r="0.8"/><circle cx="206" cy="18" r="1.1"/><circle cx="236" cy="52" r="0.8"/><circle cx="262" cy="26" r="1"/><circle cx="30" cy="58" r="0.8"/><circle cx="180" cy="8" r="0.8"/></g>
  <g fill="url(#ptCloud)"><ellipse cx="86" cy="122" rx="70" ry="20"/><ellipse cx="160" cy="116" rx="62" ry="22"/><ellipse cx="226" cy="122" rx="76" ry="22"/><ellipse cx="190" cy="106" rx="34" ry="11"/></g>
</svg>`;

export interface PriceTableTexts {
  ask: string;
  now: string;
  bestDeal: string;
  perHour: string;
}

export function tablePagesHtml(pages: PriceTablePage[], i18n: KioskI18n, texts: PriceTableTexts): string {
  const word = (key: string) => i18n.ui(`availability.scenes.${key}`);

  const zoneHtml = (z: ZoneView) => {
    const hours = [...new Set(z.rates.flatMap((r) => r.blocks.map((b) => b.h)))].sort((a, b) => a - b).slice(0, MAX_BLOCK_COLUMNS);
    const currency = currencyOf(z.unit);
    const rowHtml = (r: ZoneView['rates'][number]) => {
      const hourly = Number(r.price);
      const cells = hours.map((h) => {
        const block = r.blocks.find((b) => b.h === h);
        return block ? { price: block.price, each: block.price / h } : null;
      });
      const cheapest = Math.min(...cells.map((c) => c?.each ?? Infinity));
      return `
            <div class="tv-pt-row${r.now ? ' is-now' : ''}">
              <div class="tv-pt-days tv-pz-fit"><strong>${esc(r.days || word('everyDay'))}</strong>${r.now ? `<span class="tv-pt-now">${esc(texts.now)}</span>` : ''}${r.hours ? `<em>${esc(r.hours)}</em>` : ''}</div>
              <div class="tv-pt-cell tv-pz-fit"><b>${esc(r.price)}</b><small>${esc(currency)}</small></div>
              ${cells
                .map((c, i) => {
                  if (!c) return '<div class="tv-pt-cell is-none"><b>–</b></div>';
                  // The best price of an hour gets the pill, but only when a longer block really is cheaper.
                  const best = c.each === cheapest && (!Number.isFinite(hourly) || c.each < hourly);
                  return `<div class="tv-pt-cell tv-pz-fit${best ? ' is-best' : ''}"><b>${esc(c.price)}</b><small>${esc(perHourText(c.price, hours[i], i18n.getLang()))} ${esc(currency === 'PLN' ? texts.perHour : `${currency}/h`)}</small></div>`;
                })
                .join('')}
            </div>`;
    };
    return `
          <article class="tv-pt-zone${z.featured ? ' is-featured' : ''} tv-pt-c${hours.length + 1} tv-pz-fit">
            <header class="tv-pt-zonehead">
              <div class="tv-pt-name"><span class="tv-pt-eyebrow">${esc(word('zoneWord'))}</span><h2>${esc(withoutWord(z.name, ZONE_WORD))}${z.badge ? `<i class="tv-pt-badge">${esc(z.badge)}</i>` : ''}</h2></div>
              ${z.specs.length > 0 ? `<ul class="tv-pt-specs">${z.specs.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
            </header>
            <div class="tv-pt-cols"><span></span>${[1, ...hours].map((h) => `<span>${esc(h)} ${esc(word('hourShort'))}</span>`).join('')}</div>
            ${z.rates.map(rowHtml).join('')}
          </article>`;
  };

  const packageHtml = (p: PackageView) => {
    const plain = !p.unit || /^(zł|pln)$/i.test(p.unit);
    const foreign = !plain && /€|eur|\$|₴|грн/i.test(p.unit);
    const badge = p.badge || (p.featured ? texts.bestDeal : '');
    return `
          <article class="tv-pt-pack${p.featured ? ' is-featured' : ''}${p.night ? ' is-night' : ''} tv-pz-fit">
            <div class="tv-pt-packbody">
              ${p.night ? MOON : ''}
              <div class="tv-pt-packinfo">
                <span class="tv-pt-eyebrow">${esc(word('packageWord'))}</span>
                <h2>${esc(withoutWord(p.name, PACKAGE_WORD))}${badge ? `<i class="tv-pt-badge">${esc(badge)}</i>` : ''}</h2>
                ${p.details ? `<strong>${esc(p.details)}</strong>` : ''}
                ${p.hours ? `<em>${esc(p.hours)}</em>` : ''}
              </div>
              ${
                p.price
                  ? `<div class="tv-pt-packprice"><b>${esc(p.price)}</b><span>${esc(foreign ? p.unit : 'PLN')}${plain || foreign ? '' : `<small>/ ${esc(p.unit.replace(/^(?:zł|pln)\s*\/\s*/i, ''))}</small>`}</span></div>`
                  : `<p class="tv-pt-ask">${esc(texts.ask)}</p>`
              }
            </div>
            ${p.bonus ? `<div class="tv-pt-bonus">${esc(p.bonus)}</div>` : ''}
          </article>`;
  };

  const asksHtml = (list: ZoneView[]) => `
          <article class="tv-pt-asks tv-pz-fit">
            <ul>${list.map((z) => `<li><h2>${esc(z.name)}</h2>${z.specs.length > 0 ? `<em>${z.specs.map(esc).join(' · ')}</em>` : ''}</li>`).join('')}</ul>
            <p class="tv-pt-ask">${esc(texts.ask)}</p>
          </article>`;

  return pages
    .map((pg, i) => {
      const extras = pg.packages.length + (pg.asks.length > 0 ? 1 : 0);
      return `
        <section class="tv-pz-page tv-pt-page${i === 0 ? ' is-active' : ''}${pg.zones.length === 0 ? ' is-extras' : ''}">
          ${pg.zones.length > 0 ? `<div class="tv-pt-zones tv-pt-n${pg.zones.length}">${pg.zones.map(zoneHtml).join('')}</div>` : ''}
          ${extras > 0 ? `<div class="tv-pt-extras tv-pt-n${Math.min(extras, 4)}">${pg.packages.map(packageHtml).join('')}${pg.asks.length > 0 ? asksHtml(pg.asks) : ''}</div>` : ''}
        </section>`;
    })
    .join('');
}

/** Is it the night package? In any language the club filled in. */
export function isNightPackage(name: unknown): boolean {
  if (typeof name === 'string') return NIGHT.test(name);
  return name !== null && typeof name === 'object' && Object.values(name).some((v) => typeof v === 'string' && NIGHT.test(v));
}

/** Club name in two lines: the first word big, the rest under it. */
export function tableHeadHtml(clubName: string, title: string, right: string, dots: string): string {
  const [first, ...rest] = (clubName.trim() || 'VADE Cyber Club').split(/\s+/);
  return `
          <header class="tv-pt-top">
            <div class="tv-pt-brand"><b>${esc(first)}</b><span>${esc(rest.join(' ') || 'Cyber Club')}</span></div>
            <h1><span>${esc(title)}</span></h1>
            <div class="tv-pt-side">${dots}${right}</div>
          </header>`;
}
