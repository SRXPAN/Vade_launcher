/**
 * Visual v2, Site → Content: the pure "now on the site → after publishing" logic. It compares what the website
 * serves now with what "Publish" would send (the sanitized draft) and lists every change a visitor would notice,
 * as a kind plus plain values (names, prices, dates). SiteViz turns kinds into sentences and draws the numbered
 * markers on the two device frames. No i18n, no DOM, so it is unit-tested in apps/admin/test/siteViz.test.ts.
 */
import {
  deriveMediaFileUrl,
  deriveSiteDefaultContentUrl,
  extractMediaKey,
  sanitizeSiteContent,
  sanitizeTimestampIso,
  WARSAW_TIMEZONE,
  type LocalizedText,
  type SiteContent,
  type SiteContentGalleryItem,
  type SiteContentLang,
  type SiteContentPackage,
  type SiteContentZone,
  type TvDisplayConfig,
} from '@vade/protocol';
import { resolveLocalized, upcomingExceptions, warsawDateKey, WEEK_DAYS, type WeekDay } from '../siteContent/helpers';

/** Blocks of the simplified site, in the order the frames draw them. */
export type SiteBlock =
  | 'stream'
  | 'promo'
  | 'booking'
  | 'about'
  | 'links'
  | 'gallery'
  | 'prices'
  | 'hours'
  | 'reviews'
  | 'faq'
  | 'socials';

export type SiteSide = 'before' | 'after';
export type SiteChangeTone = 'add' | 'remove' | 'change';

export type SiteChangeKind =
  | 'zonePrice'
  | 'ratePrice'
  | 'zoneAdded'
  | 'zoneRemoved'
  | 'zoneRenamed'
  | 'zoneEdited'
  | 'packagePrice'
  | 'packageAdded'
  | 'packageRemoved'
  | 'packageRenamed'
  | 'packageEdited'
  | 'dayHours'
  | 'excAdded'
  | 'excRemoved'
  | 'excEdited'
  | 'promoShown'
  | 'promoHidden'
  | 'promoText'
  | 'promoEdited'
  | 'streamShown'
  | 'streamHidden'
  | 'streamEdited'
  | 'bookingShown'
  | 'bookingHidden'
  | 'bookingEdited'
  | 'gamesAdded'
  | 'gamesRemoved'
  | 'highlightsAdded'
  | 'highlightsRemoved'
  | 'photoAdded'
  | 'videoAdded'
  | 'photoRemoved'
  | 'videoRemoved'
  | 'galleryCaption'
  | 'reviewsStats'
  | 'reviewsLinks'
  | 'quoteAdded'
  | 'quoteRemoved'
  | 'quoteEdited'
  | 'faqAdded'
  | 'faqRemoved'
  | 'faqEdited'
  | 'linkAdded'
  | 'linkRemoved'
  | 'linkEdited'
  | 'socialAdded'
  | 'socialRemoved'
  | 'socialEdited'
  | 'listOrder';

export interface SiteChange {
  /** 1-based number shown on the marker and in the list. */
  n: number;
  block: SiteBlock;
  tone: SiteChangeTone;
  kind: SiteChangeKind;
  /** Frame that carries the marker: removed things are marked in the "now" frame. */
  side: SiteSide;
  /** Element id inside the frame (see `siteEl`), null when the change has nothing visible to mark. */
  el: string | null;
  /** Plain values for the sentence. Prices are numbers as text ('' = no price), dates are DD.MM. */
  p: Record<string, string | number>;
}

/** A price that changes: what the TV check looks for (every language of the name, old and new price). */
export interface PriceRef {
  names: string[];
  label: string;
  from: string;
  to: string;
}

export interface SiteDiff {
  changes: SiteChange[];
  priceRefs: PriceRef[];
}

/** Element ids shared by the diff and the frames. */
export const siteEl = {
  zone: (i: number) => `zone:${i}`,
  pkg: (i: number) => `pkg:${i}`,
  day: (d: WeekDay) => `day:${d}`,
  exc: (date: string) => `exc:${date}`,
  gal: (i: number) => `gal:${i}`,
  quote: (i: number) => `quote:${i}`,
  faq: (i: number) => `faq:${i}`,
  link: (i: number) => `link:${i}`,
  social: (i: number) => `social:${i}`,
  block: (b: SiteBlock) => `block:${b}`,
  promo: 'promo',
  stream: 'stream',
  booking: 'booking',
  games: 'games',
  highlights: 'highlights',
  rating: 'rating',
} as const;

/* ---------- small helpers ---------- */

/** JSON with sorted object keys: {pl, uk} and {uk, pl} are the same text. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const clip = (s: string, max = 60) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const text = (v: LocalizedText | undefined, lang: SiteContentLang) => clip(resolveLocalized(v, lang).trim());
/** Identity of a localized name: the Polish (site default) text, case-insensitive. */
const idOf = (v: LocalizedText | undefined) => resolveLocalized(v, 'pl').trim().toLowerCase();

function hasAnyText(v: LocalizedText | undefined): boolean {
  if (typeof v === 'string') return v.trim().length > 0;
  return Boolean(v) && Object.values(v ?? {}).some((s) => typeof s === 'string' && s.trim().length > 0);
}

function allTexts(v: LocalizedText | undefined): string[] {
  if (typeof v === 'string') return v.trim() ? [v.trim()] : [];
  return [...new Set(Object.values(v ?? {}).map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean))];
}

/** Price as plain text: 12 → "12", 12.5 → "12.5", missing → "". */
export function priceText(v: number | '' | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
}

const ymdToDayMonth = (ymd: string) => `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}`;

function sameInstant(a: number | string | null | undefined, b: number | string | null | undefined): boolean {
  return sanitizeTimestampIso(a) === sanitizeTimestampIso(b);
}

/** The promo bar is on the site right now: enabled, has text, inside its window. */
export function promoVisible(c: SiteContent, nowMs: number): boolean {
  const p = c.promoBar;
  if (!p?.enabled || !hasAnyText(p.text)) return false;
  const start = sanitizeTimestampIso(p.startAt);
  const end = sanitizeTimestampIso(p.endAt);
  return (start === null || nowMs >= Date.parse(start)) && (end === null || nowMs <= Date.parse(end));
}

/** The live-stream button is on the site right now: active, has a link, auto-off not reached. */
export function streamVisible(c: SiteContent, nowMs: number): boolean {
  const s = c.liveStream;
  if (!s?.active || !s.url.trim()) return false;
  const off = sanitizeTimestampIso(s.autoOffAt);
  return off === null || nowMs < Date.parse(off);
}

/** FAQ items the site shows (a question without an answer is hidden there). */
export function visibleFaq(c: SiteContent) {
  return (c.faq ?? []).filter((f) => hasAnyText(f.a));
}

/** Hours for today (club time): an exception for today wins over the weekly schedule. '' = not set. */
export function todayHours(c: SiteContent, nowMs: number): string {
  const date = warsawDateKey(nowMs);
  const exc = (c.hours?.exceptions ?? []).find((e) => e.date === date);
  if (exc) return exc.hours;
  let wd: WeekDay = 'mon';
  try {
    wd = new Intl.DateTimeFormat('en-US', { timeZone: WARSAW_TIMEZONE, weekday: 'short' })
      .format(new Date(nowMs))
      .toLowerCase()
      .slice(0, 3) as WeekDay;
  } catch {
    wd = WEEK_DAYS[(new Date(nowMs).getUTCDay() + 6) % 7];
  }
  return c.hours?.[wd] ?? '';
}

/** Address the site loads a gallery picture from (null when it cannot be resolved without a site URL). */
export function galleryImageUrl(src: string, siteUrl: string): string | null {
  const s = src.trim();
  if (!s) return null;
  if (s.startsWith('/media/')) {
    const key = extractMediaKey(s);
    return key ? deriveMediaFileUrl(siteUrl, key) : null;
  }
  if (/^https:\/\//i.test(s)) return s;
  const base = deriveSiteDefaultContentUrl(siteUrl);
  if (!base) return null;
  try {
    return new URL(s, base).toString();
  } catch {
    return null;
  }
}

export const isVideoItem = (g: SiteContentGalleryItem) => g.isVideo === true || /\.(?:mp4|webm)$/i.test(g.src);

/* ---------- list matching ---------- */

export interface ListPair {
  bi: number | null;
  ai: number | null;
}

/**
 * Pairs items of two lists by identity (`keyOf`). With `pairSamePlace`, items left over at the same position are
 * treated as the same card edited (e.g. a renamed zone) instead of one removed and one added.
 */
export function matchLists<T>(
  before: readonly T[],
  after: readonly T[],
  keyOf: (x: T) => string,
  pairSamePlace = true,
): ListPair[] {
  const pool = new Map<string, number[]>();
  before.forEach((x, i) => {
    const k = keyOf(x);
    pool.set(k, [...(pool.get(k) ?? []), i]);
  });
  const usedB = new Set<number>();
  const aToB = new Map<number, number>();
  after.forEach((x, ai) => {
    const bi = pool.get(keyOf(x))?.shift();
    if (bi !== undefined) {
      aToB.set(ai, bi);
      usedB.add(bi);
    }
  });
  if (pairSamePlace) {
    after.forEach((_, ai) => {
      if (!aToB.has(ai) && ai < before.length && !usedB.has(ai)) {
        aToB.set(ai, ai);
        usedB.add(ai);
      }
    });
  }
  const pairs: ListPair[] = after.map((_, ai) => ({ ai, bi: aToB.get(ai) ?? null }));
  before.forEach((_, bi) => {
    if (!usedB.has(bi)) pairs.push({ ai: null, bi });
  });
  return pairs;
}

/** Matched items keep their places relative to each other? (false = the admin reordered the list). */
function orderKept(pairs: ListPair[]): boolean {
  let last = -1;
  for (const p of pairs) {
    if (p.ai === null || p.bi === null) continue;
    if (p.bi < last) return false;
    last = p.bi;
  }
  return true;
}

/* ---------- the diff ---------- */

type Draft = Omit<SiteChange, 'n'>;

const zoneRest = (z: SiteContentZone) => ({
  name: z.name,
  unit: z.unit,
  featured: z.featured === true,
  badge: z.badge,
  specs: z.specs,
});

const pkgRest = (p: SiteContentPackage) => ({ name: p.name, unit: p.unit, details: p.details, hours: p.hours, bonus: p.bonus });

function diffPrices(b: SiteContent, a: SiteContent, lang: SiteContentLang, out: Draft[], refs: PriceRef[]): void {
  const bz = b.zones ?? [];
  const az = a.zones ?? [];
  const zonePairs = matchLists(bz, az, (z) => idOf(z.name));
  for (const { bi, ai } of zonePairs) {
    if (ai === null && bi !== null) {
      out.push({ block: 'prices', tone: 'remove', kind: 'zoneRemoved', side: 'before', el: siteEl.zone(bi), p: { name: text(bz[bi].name, lang) } });
      continue;
    }
    if (ai === null) continue;
    const za = az[ai];
    const name = text(za.name, lang);
    if (bi === null) {
      out.push({ block: 'prices', tone: 'add', kind: 'zoneAdded', side: 'after', el: siteEl.zone(ai), p: { name, pos: ai + 1 } });
      continue;
    }
    const zb = bz[bi];
    const el = siteEl.zone(ai);
    let edited = false;
    if (idOf(zb.name) !== idOf(za.name)) {
      out.push({ block: 'prices', tone: 'change', kind: 'zoneRenamed', side: 'after', el, p: { from: text(zb.name, lang), to: name } });
    } else if (!same(zb.name, za.name)) {
      edited = true;
    }
    const from = priceText(zb.price);
    const to = priceText(za.price);
    if (from !== to) {
      out.push({ block: 'prices', tone: 'change', kind: 'zonePrice', side: 'after', el, p: { name, from, to } });
      refs.push({ names: allTexts(za.name), label: name, from, to });
    }
    const rb = zb.rates ?? [];
    const ra = za.rates ?? [];
    for (const rp of matchLists(rb, ra, (r) => idOf(r.days))) {
      if (rp.ai === null || rp.bi === null) {
        edited = true;
        continue;
      }
      const r0 = rb[rp.bi];
      const r1 = ra[rp.ai];
      const rf = priceText(r0.price);
      const rt = priceText(r1.price);
      if (rf !== rt) {
        out.push({ block: 'prices', tone: 'change', kind: 'ratePrice', side: 'after', el, p: { name, days: text(r1.days, lang), from: rf, to: rt } });
        refs.push({ names: allTexts(za.name), label: name, from: rf, to: rt });
      }
      if (!same(r0.days, r1.days) || !same(r0.hours, r1.hours) || !same(r0.blocks, r1.blocks)) edited = true;
    }
    if (!orderKept(matchLists(rb, ra, (r) => idOf(r.days)))) edited = true;
    const restB = zoneRest(zb);
    const restA = zoneRest(za);
    if (!same({ ...restB, name: null }, { ...restA, name: null })) edited = true;
    if (edited) out.push({ block: 'prices', tone: 'change', kind: 'zoneEdited', side: 'after', el, p: { name } });
  }

  const bp = b.packages ?? [];
  const ap = a.packages ?? [];
  const pkgPairs = matchLists(bp, ap, (x) => idOf(x.name));
  for (const { bi, ai } of pkgPairs) {
    if (ai === null && bi !== null) {
      out.push({ block: 'prices', tone: 'remove', kind: 'packageRemoved', side: 'before', el: siteEl.pkg(bi), p: { name: text(bp[bi].name, lang) } });
      continue;
    }
    if (ai === null) continue;
    const pa = ap[ai];
    const name = text(pa.name, lang);
    if (bi === null) {
      out.push({ block: 'prices', tone: 'add', kind: 'packageAdded', side: 'after', el: siteEl.pkg(ai), p: { name, pos: ai + 1 } });
      continue;
    }
    const pb = bp[bi];
    const el = siteEl.pkg(ai);
    if (idOf(pb.name) !== idOf(pa.name)) {
      out.push({ block: 'prices', tone: 'change', kind: 'packageRenamed', side: 'after', el, p: { from: text(pb.name, lang), to: name } });
    }
    const from = priceText(pb.price);
    const to = priceText(pa.price);
    if (from !== to) {
      out.push({ block: 'prices', tone: 'change', kind: 'packagePrice', side: 'after', el, p: { name, from, to } });
      refs.push({ names: allTexts(pa.name), label: name, from, to });
    }
    const restB = pkgRest(pb);
    const restA = pkgRest(pa);
    const nameOnlyTranslation = idOf(pb.name) === idOf(pa.name) && !same(pb.name, pa.name);
    if (nameOnlyTranslation || !same({ ...restB, name: null }, { ...restA, name: null })) {
      out.push({ block: 'prices', tone: 'change', kind: 'packageEdited', side: 'after', el, p: { name } });
    }
  }

  if (!orderKept(zonePairs) || !orderKept(pkgPairs)) {
    out.push({ block: 'prices', tone: 'change', kind: 'listOrder', side: 'after', el: siteEl.block('prices'), p: { block: 'prices' } });
  }
}

function diffHours(b: SiteContent, a: SiteContent, lang: SiteContentLang, nowMs: number, out: Draft[]): void {
  for (const d of WEEK_DAYS) {
    const from = b.hours?.[d] ?? '';
    const to = a.hours?.[d] ?? '';
    if (from !== to) out.push({ block: 'hours', tone: 'change', kind: 'dayHours', side: 'after', el: siteEl.day(d), p: { day: d, from, to } });
  }
  const be = upcomingExceptions(b.hours?.exceptions, nowMs);
  const ae = upcomingExceptions(a.hours?.exceptions, nowMs);
  for (const { bi, ai } of matchLists(be, ae, (e) => e.date, false)) {
    if (ai === null && bi !== null) {
      out.push({ block: 'hours', tone: 'remove', kind: 'excRemoved', side: 'before', el: siteEl.exc(be[bi].date), p: { date: ymdToDayMonth(be[bi].date) } });
    } else if (ai !== null && bi === null) {
      const e = ae[ai];
      out.push({
        block: 'hours',
        tone: 'add',
        kind: 'excAdded',
        side: 'after',
        el: siteEl.exc(e.date),
        p: { date: ymdToDayMonth(e.date), hours: e.hours, note: text(e.note, lang) },
      });
    } else if (ai !== null && bi !== null && !same(be[bi], ae[ai])) {
      const e = ae[ai];
      out.push({ block: 'hours', tone: 'change', kind: 'excEdited', side: 'after', el: siteEl.exc(e.date), p: { date: ymdToDayMonth(e.date), hours: e.hours } });
    }
  }
}

function diffTop(b: SiteContent, a: SiteContent, lang: SiteContentLang, nowMs: number, out: Draft[]): void {
  // Live-stream button
  const sb = streamVisible(b, nowMs);
  const sa = streamVisible(a, nowMs);
  const sText = (c: SiteContent) => text(c.liveStream?.text, lang);
  if (!sb && sa) out.push({ block: 'stream', tone: 'add', kind: 'streamShown', side: 'after', el: siteEl.stream, p: { text: sText(a) } });
  else if (sb && !sa) out.push({ block: 'stream', tone: 'remove', kind: 'streamHidden', side: 'before', el: siteEl.stream, p: { text: sText(b) } });
  else {
    const ls0 = b.liveStream;
    const ls1 = a.liveStream;
    const changed =
      (ls0?.url ?? '') !== (ls1?.url ?? '') ||
      !same(ls0?.text, ls1?.text) ||
      !same(ls0?.subtitle, ls1?.subtitle) ||
      Boolean(ls0?.active) !== Boolean(ls1?.active) ||
      !sameInstant(ls0?.autoOffAt, ls1?.autoOffAt);
    if (changed) {
      out.push({ block: 'stream', tone: 'change', kind: 'streamEdited', side: 'after', el: sa ? siteEl.stream : null, p: { hidden: sa ? 0 : 1 } });
    }
  }

  // Promo bar
  const pb = promoVisible(b, nowMs);
  const pa = promoVisible(a, nowMs);
  const pText = (c: SiteContent) => text(c.promoBar?.text, lang);
  if (!pb && pa) out.push({ block: 'promo', tone: 'add', kind: 'promoShown', side: 'after', el: siteEl.promo, p: { text: pText(a) } });
  else if (pb && !pa) out.push({ block: 'promo', tone: 'remove', kind: 'promoHidden', side: 'before', el: siteEl.promo, p: { text: pText(b) } });
  else {
    const p0 = b.promoBar;
    const p1 = a.promoBar;
    const textChanged = !same(p0?.text, p1?.text);
    const otherChanged =
      Boolean(p0?.enabled) !== Boolean(p1?.enabled) ||
      (p0?.url ?? '') !== (p1?.url ?? '') ||
      !sameInstant(p0?.startAt, p1?.startAt) ||
      !sameInstant(p0?.endAt, p1?.endAt);
    if (pa && textChanged && pText(b) !== pText(a)) {
      out.push({ block: 'promo', tone: 'change', kind: 'promoText', side: 'after', el: siteEl.promo, p: { from: pText(b), to: pText(a) } });
    } else if (textChanged || otherChanged) {
      out.push({
        block: 'promo',
        tone: 'change',
        kind: 'promoEdited',
        side: 'after',
        el: pa ? siteEl.promo : null,
        p: { text: pText(a) || pText(b), hidden: pa ? 0 : 1 },
      });
    }
  }

  // Booking button
  const bb = Boolean(b.booking?.url);
  const ba = Boolean(a.booking?.url);
  const bText = (c: SiteContent) => text(c.booking?.title, lang) || clip(c.booking?.url ?? '');
  if (!bb && ba) out.push({ block: 'booking', tone: 'add', kind: 'bookingShown', side: 'after', el: siteEl.booking, p: { text: bText(a) } });
  else if (bb && !ba) out.push({ block: 'booking', tone: 'remove', kind: 'bookingHidden', side: 'before', el: siteEl.booking, p: {} });
  else if (bb && ba && !same(b.booking, a.booking)) {
    out.push({ block: 'booking', tone: 'change', kind: 'bookingEdited', side: 'after', el: siteEl.booking, p: {} });
  }
}

/** Added / removed entries of a short text list (games, highlights) as "A, B, C +2". */
function listWords(items: string[]): string {
  const shown = items.slice(0, 4).join(', ');
  return items.length > 4 ? `${shown} +${items.length - 4}` : shown;
}

function diffAbout(b: SiteContent, a: SiteContent, lang: SiteContentLang, out: Draft[]): void {
  let reordered = false;
  const pairsOf = (
    lb: LocalizedText[],
    la: LocalizedText[],
    addKind: SiteChangeKind,
    removeKind: SiteChangeKind,
    el: string,
  ) => {
    const pairs = matchLists(lb, la, idOf, false);
    const added = pairs.filter((x) => x.bi === null && x.ai !== null).map((x) => text(la[x.ai as number], lang));
    const removed = pairs.filter((x) => x.ai === null && x.bi !== null).map((x) => text(lb[x.bi as number], lang));
    if (added.length) out.push({ block: 'about', tone: 'add', kind: addKind, side: 'after', el, p: { list: listWords(added), count: added.length } });
    if (removed.length) out.push({ block: 'about', tone: 'remove', kind: removeKind, side: 'before', el, p: { list: listWords(removed), count: removed.length } });
    if (!orderKept(pairs)) reordered = true;
  };
  pairsOf(b.highlights ?? [], a.highlights ?? [], 'highlightsAdded', 'highlightsRemoved', siteEl.highlights);
  pairsOf(b.games ?? [], a.games ?? [], 'gamesAdded', 'gamesRemoved', siteEl.games);
  if (reordered) out.push({ block: 'about', tone: 'change', kind: 'listOrder', side: 'after', el: siteEl.block('about'), p: { block: 'about' } });
}

function diffLinks(b: SiteContent, a: SiteContent, lang: SiteContentLang, out: Draft[]): void {
  const lb = b.links ?? [];
  const la = a.links ?? [];
  const title = (l: (typeof la)[number]) => text(l.title, lang) || clip(l.url.replace(/^(https:\/\/|tel:)/i, ''));
  const pairs = matchLists(lb, la, (l) => l.id || l.url || idOf(l.title));
  for (const { bi, ai } of pairs) {
    if (ai === null && bi !== null) out.push({ block: 'links', tone: 'remove', kind: 'linkRemoved', side: 'before', el: siteEl.link(bi), p: { title: title(lb[bi]) } });
    else if (ai !== null && bi === null) out.push({ block: 'links', tone: 'add', kind: 'linkAdded', side: 'after', el: siteEl.link(ai), p: { title: title(la[ai]), pos: ai + 1 } });
    else if (ai !== null && bi !== null && !same(lb[bi], la[ai])) {
      out.push({ block: 'links', tone: 'change', kind: 'linkEdited', side: 'after', el: siteEl.link(ai), p: { title: title(la[ai]) } });
    }
  }
  if (!orderKept(pairs)) out.push({ block: 'links', tone: 'change', kind: 'listOrder', side: 'after', el: siteEl.block('links'), p: { block: 'links' } });
}

function diffGallery(b: SiteContent, a: SiteContent, out: Draft[]): void {
  const gb = b.gallery ?? [];
  const ga = a.gallery ?? [];
  // A different picture in the same place is a removed one and a new one, not an "edited" photo.
  const pairs = matchLists(gb, ga, (g) => g.src, false);
  for (const { bi, ai } of pairs) {
    if (ai !== null && bi === null) {
      out.push({ block: 'gallery', tone: 'add', kind: isVideoItem(ga[ai]) ? 'videoAdded' : 'photoAdded', side: 'after', el: siteEl.gal(ai), p: { pos: ai + 1 } });
    } else if (ai === null && bi !== null) {
      out.push({ block: 'gallery', tone: 'remove', kind: isVideoItem(gb[bi]) ? 'videoRemoved' : 'photoRemoved', side: 'before', el: siteEl.gal(bi), p: { pos: bi + 1 } });
    } else if (ai !== null && bi !== null && !same(gb[bi], ga[ai])) {
      out.push({ block: 'gallery', tone: 'change', kind: 'galleryCaption', side: 'after', el: siteEl.gal(ai), p: { pos: ai + 1 } });
    }
  }
  if (!orderKept(pairs)) out.push({ block: 'gallery', tone: 'change', kind: 'listOrder', side: 'after', el: siteEl.block('gallery'), p: { block: 'gallery' } });
}

export function ratingText(c: SiteContent): string {
  const r = c.reviews;
  return `${r?.rating ?? '—'} · ${r?.count ?? 0}`;
}

function diffReviews(b: SiteContent, a: SiteContent, lang: SiteContentLang, out: Draft[]): void {
  const r0 = b.reviews;
  const r1 = a.reviews;
  if (r0?.rating !== r1?.rating || r0?.count !== r1?.count || r0?.showRatingFrom !== r1?.showRatingFrom) {
    out.push({ block: 'reviews', tone: 'change', kind: 'reviewsStats', side: 'after', el: siteEl.rating, p: { from: ratingText(b), to: ratingText(a) } });
  }
  if ((r0?.url ?? '') !== (r1?.url ?? '') || (r0?.writeUrl ?? '') !== (r1?.writeUrl ?? '')) {
    out.push({ block: 'reviews', tone: 'change', kind: 'reviewsLinks', side: 'after', el: siteEl.rating, p: {} });
  }
  const qb = r0?.quotes ?? [];
  const qa = r1?.quotes ?? [];
  const pairs = matchLists(qb, qa, (q) => `${q.author.toLowerCase()}|${idOf(q.text)}`);
  for (const { bi, ai } of pairs) {
    if (ai === null && bi !== null) out.push({ block: 'reviews', tone: 'remove', kind: 'quoteRemoved', side: 'before', el: siteEl.quote(bi), p: { author: clip(qb[bi].author, 40) } });
    else if (ai !== null && bi === null) out.push({ block: 'reviews', tone: 'add', kind: 'quoteAdded', side: 'after', el: siteEl.quote(ai), p: { author: clip(qa[ai].author, 40), pos: ai + 1 } });
    else if (ai !== null && bi !== null && !same(qb[bi], qa[ai])) {
      out.push({ block: 'reviews', tone: 'change', kind: 'quoteEdited', side: 'after', el: siteEl.quote(ai), p: { author: clip(qa[ai].author, 40) } });
    }
  }
  if (!orderKept(pairs)) out.push({ block: 'reviews', tone: 'change', kind: 'listOrder', side: 'after', el: siteEl.block('reviews'), p: { block: 'reviews' } });
  void lang;
}

function diffFaq(b: SiteContent, a: SiteContent, lang: SiteContentLang, out: Draft[]): void {
  const fb = visibleFaq(b);
  const fa = visibleFaq(a);
  const pairs = matchLists(fb, fa, (f) => idOf(f.q));
  for (const { bi, ai } of pairs) {
    if (ai === null && bi !== null) out.push({ block: 'faq', tone: 'remove', kind: 'faqRemoved', side: 'before', el: siteEl.faq(bi), p: { q: text(fb[bi].q, lang) } });
    else if (ai !== null && bi === null) out.push({ block: 'faq', tone: 'add', kind: 'faqAdded', side: 'after', el: siteEl.faq(ai), p: { q: text(fa[ai].q, lang), pos: ai + 1 } });
    else if (ai !== null && bi !== null && !same(fb[bi], fa[ai])) {
      out.push({ block: 'faq', tone: 'change', kind: 'faqEdited', side: 'after', el: siteEl.faq(ai), p: { q: text(fa[ai].q, lang) } });
    }
  }
  if (!orderKept(pairs)) out.push({ block: 'faq', tone: 'change', kind: 'listOrder', side: 'after', el: siteEl.block('faq'), p: { block: 'faq' } });
}

function diffSocials(b: SiteContent, a: SiteContent, out: Draft[]): void {
  const sb = b.socials ?? [];
  const sa = a.socials ?? [];
  const pairs = matchLists(sb, sa, (s) => s.network, false);
  for (const { bi, ai } of pairs) {
    if (ai === null && bi !== null) out.push({ block: 'socials', tone: 'remove', kind: 'socialRemoved', side: 'before', el: siteEl.social(bi), p: { network: sb[bi].network } });
    else if (ai !== null && bi === null) out.push({ block: 'socials', tone: 'add', kind: 'socialAdded', side: 'after', el: siteEl.social(ai), p: { network: sa[ai].network } });
    else if (ai !== null && bi !== null && sb[bi].url !== sa[ai].url) {
      out.push({ block: 'socials', tone: 'change', kind: 'socialEdited', side: 'after', el: siteEl.social(ai), p: { network: sa[ai].network } });
    }
  }
  if (!orderKept(pairs)) out.push({ block: 'socials', tone: 'change', kind: 'listOrder', side: 'after', el: siteEl.block('socials'), p: { block: 'socials' } });
}

/**
 * Everything a visitor would notice after publishing `draft` over `live`, in the order the site shows it.
 * Both sides are sanitized first, exactly like the publisher does before sending.
 */
export function diffSiteContent(live: SiteContent, draft: SiteContent, opts: { lang: SiteContentLang; nowMs: number }): SiteDiff {
  const b = sanitizeSiteContent(live) ?? live;
  const a = sanitizeSiteContent(draft) ?? draft;
  const { lang, nowMs } = opts;
  const out: Draft[] = [];
  const priceRefs: PriceRef[] = [];
  diffTop(b, a, lang, nowMs, out);
  diffAbout(b, a, lang, out);
  diffLinks(b, a, lang, out);
  diffGallery(b, a, out);
  diffPrices(b, a, lang, out, priceRefs);
  diffHours(b, a, lang, nowMs, out);
  diffReviews(b, a, lang, out);
  diffFaq(b, a, lang, out);
  diffSocials(b, a, out);
  return { changes: out.map((c, i) => ({ ...c, n: i + 1 })), priceRefs };
}

/** Changes by frame element: `${side}|${el}` → the changes marked there. */
export function markerIndex(changes: readonly SiteChange[]): Map<string, SiteChange[]> {
  const map = new Map<string, SiteChange[]>();
  for (const c of changes) {
    if (!c.el) continue;
    const k = `${c.side}|${c.el}`;
    map.set(k, [...(map.get(k) ?? []), c]);
  }
  return map;
}

/* ---------- TV check ---------- */

export interface TvPriceMention {
  where: 'slide' | 'ticker';
  /** Slide title (or id); '' for the ticker. */
  label: string;
  name: string;
  /** The old price that the TV text still shows. */
  price: string;
}

function priceTokenRe(price: string): RegExp {
  const variants = [price, price.replace('.', ',')].map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(^|[^\\d.,])(?:${variants.join('|')})(?:[.,]0{1,2})?(?![\\d])`);
}

/**
 * TV texts (enabled slides, the ticker) that name a product whose price changes and still show the old price
 * without the new one: after publishing the website and the hall would disagree.
 */
export function findTvPriceMentions(refs: readonly PriceRef[], tv: TvDisplayConfig | null): TvPriceMention[] {
  if (!tv || refs.length === 0) return [];
  const texts: Array<{ where: 'slide' | 'ticker'; label: string; body: string }> = [];
  for (const s of tv.slides ?? []) {
    if (!s.enabled) continue;
    texts.push({ where: 'slide', label: (s.title ?? '').trim() || s.id, body: `${s.title ?? ''}\n${s.subtitle ?? ''}` });
  }
  if (tv.ticker?.enabled) {
    for (const v of Object.values(tv.ticker.text ?? {})) {
      if (typeof v === 'string' && v.trim()) texts.push({ where: 'ticker', label: '', body: v });
    }
  }
  const out: TvPriceMention[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (!ref.from || ref.from === ref.to) continue;
    const oldRe = priceTokenRe(ref.from);
    const newRe = ref.to ? priceTokenRe(ref.to) : null;
    const names = ref.names.map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
    for (const tx of texts) {
      const body = tx.body.toLowerCase();
      if (!names.some((n) => body.includes(n))) continue;
      if (!oldRe.test(tx.body) || (newRe && newRe.test(tx.body))) continue;
      const k = `${tx.where}|${tx.label}|${ref.label}|${ref.from}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ where: tx.where, label: tx.label, name: ref.label, price: ref.from });
    }
  }
  return out;
}

/* ---------- risks ---------- */

export type SiteRiskKind =
  | 'needsPull'
  | 'noSiteUrl'
  | 'overLimit'
  | 'remoteFailed'
  | 'dropped'
  | 'droppedGallery'
  | 'promoExpired'
  | 'promoLater'
  | 'streamExpired'
  | 'pricesEmpty'
  | 'galleryEmpty'
  | 'tvSlide'
  | 'tvTicker'
  | 'imageFailed'
  | 'missingTranslations'
  | 'dirty';

export interface SiteRisk {
  level: 'err' | 'warn' | 'info';
  kind: SiteRiskKind;
  p: Record<string, string | number>;
}

export interface SiteRiskInput {
  /** The draft as edited (before sanitizing): entries the site would silently drop are counted from it. */
  draft: SiteContent;
  /** What the site serves now; null when it could not be read. */
  live: SiteContent | null;
  remoteError: string | null;
  nowMs: number;
  hasSiteUrl: boolean;
  /** The content was pulled from the site at least once (publishing is refused otherwise). */
  baselinePulled: boolean;
  overLimit: { size: string; max: number } | null;
  missingTranslations: number;
  dirty: boolean;
  tvMentions: readonly TvPriceMention[];
  /** Gallery positions (1-based) of new pictures in the draft that failed to load. */
  failedNewImages: readonly number[];
}

const len = (v: readonly unknown[] | undefined) => v?.length ?? 0;

/** What to watch out for before publishing, most serious first. */
export function siteRisks(i: SiteRiskInput): SiteRisk[] {
  const out: SiteRisk[] = [];
  const clean = sanitizeSiteContent(i.draft) ?? i.draft;
  if (!i.hasSiteUrl) out.push({ level: 'err', kind: 'noSiteUrl', p: {} });
  else if (!i.baselinePulled) out.push({ level: 'err', kind: 'needsPull', p: {} });
  if (i.overLimit) out.push({ level: 'err', kind: 'overLimit', p: { size: i.overLimit.size, max: i.overLimit.max } });
  if (i.hasSiteUrl && i.remoteError !== null) out.push({ level: 'warn', kind: 'remoteFailed', p: { error: i.remoteError } });

  const droppedGallery = len(i.draft.gallery) - len(clean.gallery);
  if (droppedGallery > 0) out.push({ level: 'warn', kind: 'droppedGallery', p: { count: droppedGallery } });
  const dropped =
    len(i.draft.zones) - len(clean.zones) +
    (len(i.draft.packages) - len(clean.packages)) +
    (len(i.draft.faq) - len(clean.faq)) +
    (len(i.draft.socials) - len(clean.socials)) +
    (len(i.draft.links) - len(clean.links)) +
    (len(i.draft.reviews?.quotes) - len(clean.reviews?.quotes)) +
    (len(i.draft.games) - len(clean.games)) +
    (len(i.draft.highlights) - len(clean.highlights));
  if (dropped > 0) out.push({ level: 'warn', kind: 'dropped', p: { count: dropped } });

  for (const pos of i.failedNewImages) out.push({ level: 'warn', kind: 'imageFailed', p: { pos } });

  for (const m of i.tvMentions) {
    out.push(
      m.where === 'slide'
        ? { level: 'warn', kind: 'tvSlide', p: { label: m.label, name: m.name, price: m.price } }
        : { level: 'warn', kind: 'tvTicker', p: { name: m.name, price: m.price } },
    );
  }

  const promo = clean.promoBar;
  if (promo?.enabled && hasAnyText(promo.text)) {
    const start = sanitizeTimestampIso(promo.startAt);
    const end = sanitizeTimestampIso(promo.endAt);
    if (end !== null && i.nowMs > Date.parse(end)) out.push({ level: 'warn', kind: 'promoExpired', p: {} });
    else if (start !== null && i.nowMs < Date.parse(start)) out.push({ level: 'info', kind: 'promoLater', p: { at: start } });
  }
  const live = clean.liveStream;
  if (live?.active && live.url && !streamVisible(clean, i.nowMs)) out.push({ level: 'warn', kind: 'streamExpired', p: {} });

  if (i.live) {
    const pricesBefore = len(i.live.zones) + len(i.live.packages);
    const pricesAfter = len(clean.zones) + len(clean.packages);
    if (pricesBefore > 0 && pricesAfter === 0) out.push({ level: 'warn', kind: 'pricesEmpty', p: {} });
    if (len(i.live.gallery) > 0 && len(clean.gallery) === 0) out.push({ level: 'warn', kind: 'galleryEmpty', p: {} });
  }

  if (i.missingTranslations > 0) out.push({ level: 'info', kind: 'missingTranslations', p: { count: i.missingTranslations } });
  if (i.dirty) out.push({ level: 'info', kind: 'dirty', p: {} });

  const rank = { err: 0, warn: 1, info: 2 } as const;
  return out.sort((x, y) => rank[x.level] - rank[y.level]);
}

/** The card's overall tone: the most serious risk, 'ok' when there is nothing but notes. */
export function riskLevel(risks: readonly SiteRisk[]): 'ok' | 'warn' | 'err' {
  if (risks.some((r) => r.level === 'err')) return 'err';
  if (risks.some((r) => r.level === 'warn')) return 'warn';
  return 'ok';
}
