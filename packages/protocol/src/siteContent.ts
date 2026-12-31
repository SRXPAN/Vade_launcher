import { isSafeMediaUrl } from './media';
import { deriveSiteEndpointUrl } from './siteUrl';
import { sanitizeTimestamp } from './warsawTime';

export const SITE_CONTENT_SCHEMA_VERSION = 1 as const;
export const SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS = [1] as const;
export const MAX_SITE_CONTENT_BYTES = 64 * 1024;
export const MAX_SITE_CONTENT_VERSIONS = 30;
/** Longer lists are cut on save: the editors stop adding at the same numbers. */
export const SITE_CONTENT_LIMITS = { zones: 16, packages: 16, zoneRates: 14, zoneSpecs: 12, unitLen: 20, rateBlocks: 4 } as const;

export const ALLOWED_CONTENT_KEYS = [
  'hours',
  'zones',
  'packages',
  'liveStream',
  'booking',
  'games',
  'highlights',
  'gallery',
  'reviews',
  'faq',
  'socials',
  'links',
  'promoBar',
] as const;

export type SiteContentLang = 'pl' | 'en' | 'uk' | 'ru';
export type LocalizedText = string | Partial<Record<SiteContentLang, string>>;

export interface SiteContentHourException {
  date: string;
  hours: string;
  note?: LocalizedText;
}

export interface SiteContentHours {
  mon?: string;
  tue?: string;
  wed?: string;
  thu?: string;
  fri?: string;
  sat?: string;
  sun?: string;
  exceptions: SiteContentHourException[];
}

/** Price of several hours at once: h = 3, price = 39. */
export interface SiteContentPriceBlock {
  h: number;
  price: number;
}

export interface SiteContentZoneRate {
  days: LocalizedText;
  hours?: LocalizedText;
  /** One hour */
  price: number;
  /** Longer blocks, shortest first */
  blocks?: SiteContentPriceBlock[];
}

export interface SiteContentZone {
  name: LocalizedText;
  price?: number | '';
  rates?: SiteContentZoneRate[];
  unit?: LocalizedText;
  featured?: boolean;
  badge?: LocalizedText;
  specs?: LocalizedText[];
}

export interface SiteContentPackage {
  name: LocalizedText;
  price: number | '';
  unit?: LocalizedText;
  details?: LocalizedText;
  hours?: LocalizedText;
  bonus?: LocalizedText;
  /** Highlighted on the TV price list ("best deal", or the text of `badge`) */
  featured?: boolean;
  badge?: LocalizedText;
}

export interface SiteContentLiveStream {
  active: boolean;
  url: string;
  autoOffAt: number | string | null;
  text?: LocalizedText;
  subtitle?: LocalizedText;
}

export interface SiteContentBooking {
  url: string;
  title?: LocalizedText;
  subtitle?: LocalizedText;
}

export interface SiteContentReviewQuote {
  author: string;
  text: LocalizedText;
  stars?: number;
  lang?: SiteContentLang;
  translated?: LocalizedText;
}

export interface SiteContentReviews {
  rating?: number;
  count?: number;
  showRatingFrom?: number;
  url: string;
  writeUrl: string;
  quotes: SiteContentReviewQuote[];
}

export interface SiteContentFaqItem {
  q: LocalizedText;
  a: LocalizedText;
}

export type SiteContentSocialNetwork =
  | 'instagram'
  | 'tiktok'
  | 'telegram'
  | 'discord'
  | 'youtube'
  | 'facebook'
  | 'whatsapp'
  | 'viber'
  | 'x';

export interface SiteContentSocial {
  network: SiteContentSocialNetwork;
  url: string;
}

export type SiteContentLinkType = 'link' | 'social' | 'phone';

export interface SiteContentLink {
  id?: string;
  type?: SiteContentLinkType;
  icon?: string;
  color?: string;
  url: string;
  title?: LocalizedText;
  subtitle?: LocalizedText;
}

export interface SiteContentPromoBar {
  enabled: boolean;
  text: LocalizedText;
  url: string;
  startAt: number | string | null;
  endAt: number | string | null;
}

export interface SiteContentGalleryItem {
  src: string;
  icon?: string;
  caption?: LocalizedText;
  isVideo?: boolean;
}

export interface SiteContent {
  schemaVersion: 1;
  hours?: SiteContentHours;
  zones?: SiteContentZone[];
  packages?: SiteContentPackage[];
  liveStream?: SiteContentLiveStream;
  booking?: SiteContentBooking;
  games?: LocalizedText[];
  highlights?: LocalizedText[];
  gallery?: SiteContentGalleryItem[];
  reviews?: SiteContentReviews;
  faq?: SiteContentFaqItem[];
  socials?: SiteContentSocial[];
  links?: SiteContentLink[];
  promoBar?: SiteContentPromoBar;
}

export interface SiteContentValidationError {
  code: string;
  message: string;
  status: number;
}

const ALLOWED_LANGS: readonly SiteContentLang[] = ['pl', 'en', 'uk', 'ru'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const ALLOWED_NETWORKS = new Set<string>([
  'instagram',
  'tiktok',
  'telegram',
  'discord',
  'youtube',
  'facebook',
  'whatsapp',
  'viber',
  'x',
]);
const ALLOWED_ICONS = new Set<string>([
  ...ALLOWED_NETWORKS,
  'phone',
  'utensils',
  'trophy',
  'handshake',
  'map-pin',
  'gamepad-2',
  'monitor',
  'link',
]);
const ALLOWED_LINK_TYPES = new Set<string>(['link', 'social', 'phone']);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const CSS_VAR_COLOR_RE = /^var\(--accent(?:-2)?\)$/;
const CTRL_RE = /[\u0000-\u001f\u007f]/g;
const INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const STRICT_TEL_RE = /^tel:\+?[0-9]{5,20}$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function cleanStr(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(CTRL_RE, '').trim().slice(0, maxLen);
}

function sanitizeLocalized(v: unknown, maxLen: number): LocalizedText {
  if (typeof v === 'string') return cleanStr(v, maxLen);
  if (!isPlainObject(v)) return '';
  const out: Partial<Record<SiteContentLang, string>> = {};
  for (const [rawKey, rawVal] of Object.entries(v)) {
    const key = rawKey === 'ua' ? 'uk' : rawKey;
    if (!ALLOWED_LANGS.includes(key as SiteContentLang) || typeof rawVal !== 'string') continue;
    out[key as SiteContentLang] = cleanStr(rawVal, maxLen);
  }
  return Object.keys(out).length ? out : '';
}

function hasText(v: unknown): boolean {
  if (typeof v === 'string') return v.length > 0;
  if (isPlainObject(v)) return Object.values(v).some((s) => typeof s === 'string' && s.length > 0);
  return false;
}

/** Приймає лише валідні https:// URL без пробілів і керуючих символів. */
export function sanitizeHttpsUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 500);
  if (!cleaned || /\s/.test(cleaned)) return '';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return '';
    return cleaned;
  } catch {
    return '';
  }
}

function sanitizeBookingUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, '').trim().slice(0, 500);
  if (!cleaned) return '';
  if (STRICT_TEL_RE.test(cleaned)) return cleaned;
  return sanitizeHttpsUrl(cleaned);
}

function sanitizeDayHours(v: unknown): string | null {
  const s = cleanStr(v, 32).toLowerCase();
  if (s === 'closed' || s === '24h') return s;
  const m = s.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, h1s, m1s, h2s, m2s] = m;
  const h1 = Number(h1s);
  const m1 = Number(m1s);
  const h2 = Number(h2s);
  const m2 = Number(m2s);
  const validPair = (h: number, min: number) => h >= 0 && h <= 24 && min >= 0 && min <= 59 && (h < 24 || min === 0);
  if (!validPair(h1, m1) || !validPair(h2, m2)) return null;
  return `${String(h1).padStart(2, '0')}:${String(m1).padStart(2, '0')}-${String(h2).padStart(2, '0')}:${String(m2).padStart(2, '0')}`;
}

function sanitizeDateYmd(v: unknown): string | null {
  const s = cleanStr(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const parsed = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) return null;
  return s;
}

function sanitizePrice(v: unknown): number | '' {
  if (v === '') return '';
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100000) {
    return Math.round(v * 100) / 100;
  }
  return '';
}

function sanitizeHours(raw: unknown): SiteContentHours | null {
  if (!isPlainObject(raw)) return null;
  const out: SiteContentHours = { exceptions: [] };
  for (const day of DAYS) {
    const cleanDay = sanitizeDayHours(raw[day]);
    if (cleanDay) out[day] = cleanDay;
  }
  const exceptions: SiteContentHourException[] = [];
  if (Array.isArray(raw.exceptions)) {
    const seenDates = new Set<string>();
    for (const item of raw.exceptions) {
      if (exceptions.length >= 31) break;
      if (!isPlainObject(item)) continue;
      const date = sanitizeDateYmd(item.date);
      const hours = sanitizeDayHours(item.hours);
      if (!date || !hours || seenDates.has(date)) continue;
      seenDates.add(date);
      const note = sanitizeLocalized(item.note, 120);
      exceptions.push({
        date,
        hours,
        ...(hasText(note) ? { note } : {}),
      });
    }
  }
  out.exceptions = exceptions;
  return out;
}

/** Whole hours from 2 to 24, one price per length, shortest first; a block without a price is not a block. */
function sanitizeBlocks(raw: unknown): SiteContentPriceBlock[] {
  const out = new Map<number, number>();
  for (const b of Array.isArray(raw) ? raw : []) {
    if (out.size >= SITE_CONTENT_LIMITS.rateBlocks) break;
    if (!isPlainObject(b) || typeof b.h !== 'number' || !Number.isInteger(b.h) || b.h < 2 || b.h > 24 || out.has(b.h)) continue;
    const price = sanitizePrice(b.price);
    if (price) out.set(b.h, price);
  }
  return [...out].map(([h, price]) => ({ h, price })).sort((x, y) => x.h - y.h);
}

function sanitizeZones(raw: unknown): SiteContentZone[] {
  if (!Array.isArray(raw)) return [];
  const zones: SiteContentZone[] = [];
  for (const item of raw) {
    if (zones.length >= SITE_CONTENT_LIMITS.zones) break;
    if (!isPlainObject(item)) continue;
    const name = sanitizeLocalized(item.name, 80);
    if (!hasText(name)) continue;

    const zone: SiteContentZone = { name };
    if (item.price !== undefined) {
      zone.price = sanitizePrice(item.price);
    }
    if (Array.isArray(item.rates)) {
      const rates: SiteContentZoneRate[] = [];
      for (const r of item.rates) {
        if (rates.length >= SITE_CONTENT_LIMITS.zoneRates) break;
        if (!isPlainObject(r)) continue;
        const price = sanitizePrice(r.price);
        if (price === '') continue;
        const days = sanitizeLocalized(r.days, 60);
        const hours = sanitizeLocalized(r.hours, 80);
        if (!hasText(days)) continue;
        const blocks = sanitizeBlocks(r.blocks);
        rates.push({
          days,
          ...(hasText(hours) ? { hours } : {}),
          price,
          ...(blocks.length > 0 ? { blocks } : {}),
        });
      }
      if (rates.length) zone.rates = rates;
    }
    const unit = sanitizeLocalized(item.unit, 20);
    if (hasText(unit)) zone.unit = unit;
    if (item.featured === true) zone.featured = true;
    const badge = sanitizeLocalized(item.badge, 40);
    if (hasText(badge)) zone.badge = badge;
    if (Array.isArray(item.specs)) {
      const specs = item.specs
        .slice(0, 12)
        .map((s) => sanitizeLocalized(s, 100))
        .filter(hasText);
      if (specs.length) zone.specs = specs;
    }
    zones.push(zone);
  }
  return zones;
}

function sanitizePackages(raw: unknown): SiteContentPackage[] {
  if (!Array.isArray(raw)) return [];
  const packs: SiteContentPackage[] = [];
  for (const item of raw) {
    if (packs.length >= SITE_CONTENT_LIMITS.packages) break;
    if (!isPlainObject(item)) continue;
    const name = sanitizeLocalized(item.name, 80);
    if (!hasText(name)) continue;
    const price = sanitizePrice(item.price);
    const unit = sanitizeLocalized(item.unit, 20);
    const details = sanitizeLocalized(item.details, 120);
    const hours = sanitizeLocalized(item.hours, 80);
    const bonus = sanitizeLocalized(item.bonus, 120);
    const badge = sanitizeLocalized(item.badge, 40);
    packs.push({
      name,
      price,
      ...(hasText(unit) ? { unit } : {}),
      ...(hasText(details) ? { details } : {}),
      ...(hasText(hours) ? { hours } : {}),
      ...(hasText(bonus) ? { bonus } : {}),
      ...(item.featured === true ? { featured: true } : {}),
      ...(hasText(badge) ? { badge } : {}),
    });
  }
  return packs;
}

function sanitizeLiveStream(raw: unknown): SiteContentLiveStream | null {
  if (!isPlainObject(raw)) return null;
  const url = sanitizeHttpsUrl(raw.url);
  const active = raw.active === true && Boolean(url);
  const autoOffAt = sanitizeTimestamp(raw.autoOffAt);
  const text = sanitizeLocalized(raw.text, 100);
  const subtitle = sanitizeLocalized(raw.subtitle, 120);
  return {
    active,
    url,
    autoOffAt,
    ...(hasText(text) ? { text } : {}),
    ...(hasText(subtitle) ? { subtitle } : {}),
  };
}

function sanitizeBooking(raw: unknown): SiteContentBooking | null {
  if (!isPlainObject(raw)) return null;
  const url = sanitizeBookingUrl(raw.url);
  const title = sanitizeLocalized(raw.title, 80);
  const subtitle = sanitizeLocalized(raw.subtitle, 120);
  return {
    url,
    ...(hasText(title) ? { title } : {}),
    ...(hasText(subtitle) ? { subtitle } : {}),
  };
}

function sanitizeStringList(raw: unknown, maxItems: number, maxLen: number): LocalizedText[] {
  if (!Array.isArray(raw)) return [];
  const out: LocalizedText[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const val = sanitizeLocalized(item, maxLen);
    if (hasText(val)) out.push(val);
  }
  return out;
}

function sanitizeReviews(raw: unknown): SiteContentReviews | null {
  if (!isPlainObject(raw)) return null;
  const out: SiteContentReviews = {
    url: sanitizeHttpsUrl(raw.url),
    writeUrl: sanitizeHttpsUrl(raw.writeUrl),
    quotes: [],
  };
  if (typeof raw.rating === 'number' && Number.isFinite(raw.rating) && raw.rating >= 1 && raw.rating <= 5) {
    out.rating = Math.round(raw.rating * 10) / 10;
  }
  if (typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count >= 0) {
    out.count = Math.min(1_000_000, Math.floor(raw.count));
  }
  if (typeof raw.showRatingFrom === 'number' && Number.isFinite(raw.showRatingFrom) && raw.showRatingFrom >= 0) {
    out.showRatingFrom = Math.min(100_000, Math.floor(raw.showRatingFrom));
  }
  const quotes: SiteContentReviewQuote[] = [];
  if (Array.isArray(raw.quotes)) {
    for (const q of raw.quotes) {
      if (quotes.length >= 20) break;
      if (!isPlainObject(q)) continue;
      const author = cleanStr(q.author, 80);
      const text = sanitizeLocalized(q.text, 800);
      if (!author || !hasText(text)) continue;
      const item: SiteContentReviewQuote = { author, text };
      if (typeof q.stars === 'number' && Number.isFinite(q.stars)) {
        item.stars = Math.min(5, Math.max(1, Math.round(q.stars)));
      }
      const qLangRaw = cleanStr(q.lang, 10).toLowerCase();
      const qLang = qLangRaw === 'ua' ? 'uk' : qLangRaw;
      if (qLang && ALLOWED_LANGS.includes(qLang as SiteContentLang)) {
        item.lang = qLang as SiteContentLang;
      }
      const translated = sanitizeLocalized(q.translated, 100);
      if (hasText(translated)) item.translated = translated;
      quotes.push(item);
    }
  }
  out.quotes = quotes;
  return out;
}

function sanitizeFaq(raw: unknown): SiteContentFaqItem[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteContentFaqItem[] = [];
  for (const item of raw) {
    if (out.length >= 30) break;
    if (!isPlainObject(item)) continue;
    const q = sanitizeLocalized(item.q, 200);
    if (!hasText(q)) continue;
    const a = sanitizeLocalized(item.a, 1000);
    out.push({ q, a });
  }
  return out;
}

function sanitizeSocials(raw: unknown): SiteContentSocial[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteContentSocial[] = [];
  for (const item of raw) {
    if (out.length >= 16) break;
    if (!isPlainObject(item)) continue;
    const network = cleanStr(item.network, 32).toLowerCase();
    const url = sanitizeHttpsUrl(item.url);
    if (!ALLOWED_NETWORKS.has(network) || !url) continue;
    out.push({ network: network as SiteContentSocialNetwork, url });
  }
  return out;
}

function sanitizeLinks(raw: unknown): SiteContentLink[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteContentLink[] = [];
  for (const item of raw) {
    if (out.length >= 30) break;
    if (!isPlainObject(item)) continue;
    const id = cleanStr(item.id, 48).replace(/[^a-zA-Z0-9_-]/g, '');
    const type = typeof item.type === 'string' && ALLOWED_LINK_TYPES.has(item.type) ? (item.type as SiteContentLinkType) : undefined;
    const icon = typeof item.icon === 'string' ? cleanStr(item.icon, 32).toLowerCase() : '';
    const colorRaw = cleanStr(item.color, 32);
    const color = HEX_COLOR_RE.test(colorRaw) || CSS_VAR_COLOR_RE.test(colorRaw) ? colorRaw : '';
    const cleanedTel = typeof item.url === 'string' ? item.url.replace(INVISIBLE_FORMAT_RE, '').trim() : '';
    const url =
      type === 'phone' && STRICT_TEL_RE.test(cleanedTel)
        ? cleanedTel
        : sanitizeHttpsUrl(item.url);
    const title = sanitizeLocalized(item.title, 80);
    const subtitle = sanitizeLocalized(item.subtitle, 140);
    if (!hasText(title) && !url && type !== 'phone') continue;
    out.push({
      ...(id ? { id } : {}),
      ...(type ? { type } : {}),
      ...(ALLOWED_ICONS.has(icon) ? { icon } : {}),
      ...(color ? { color } : {}),
      url,
      ...(hasText(title) ? { title } : {}),
      ...(hasText(subtitle) ? { subtitle } : {}),
    });
  }
  return out;
}

function sanitizeMediaOrHttpsUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const trimmed = v.replace(INVISIBLE_FORMAT_RE, '').trim();
  if (!trimmed) return '';
  if (isSafeMediaUrl(trimmed)) return trimmed;
  if (/^assets\/[a-zA-Z0-9._/-]+\.(?:webp|jpg|jpeg|png|mp4|webm)$/i.test(trimmed) && !trimmed.includes('..')) {
    return trimmed;
  }
  return sanitizeHttpsUrl(trimmed);
}

function sanitizeGallery(raw: unknown): SiteContentGalleryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteContentGalleryItem[] = [];
  for (const item of raw) {
    if (out.length >= 30) break;
    if (!isPlainObject(item)) continue;
    const src = sanitizeMediaOrHttpsUrl(item.src);
    const caption = sanitizeLocalized(item.caption, 140);
    const icon = cleanStr(item.icon, 24);
    if (!src) continue;
    const next: SiteContentGalleryItem = { src };
    if (icon && ALLOWED_ICONS.has(icon)) next.icon = icon;
    if (hasText(caption)) next.caption = caption;
    if (typeof item.isVideo === 'boolean') next.isVideo = item.isVideo;
    else if (/\.(?:mp4|webm)$/i.test(src)) next.isVideo = true;
    out.push(next);
  }
  return out;
}

function sanitizePromoBar(raw: unknown): SiteContentPromoBar | null {
  if (!isPlainObject(raw)) return null;
  const text = sanitizeLocalized(raw.text, 200);
  const url = sanitizeHttpsUrl(raw.url);
  const startAt = sanitizeTimestamp(raw.startAt);
  const endAt = sanitizeTimestamp(raw.endAt);
  return {
    enabled: raw.enabled === true && hasText(text),
    text,
    url,
    startAt,
    endAt,
  };
}

/** Returns an empty default site content document (schemaVersion 1). */
export function defaultSiteContent(): SiteContent {
  return {
    schemaVersion: SITE_CONTENT_SCHEMA_VERSION,
    hours: { exceptions: [] },
    zones: [],
    packages: [],
    liveStream: { active: false, url: '', autoOffAt: null },
    booking: { url: '' },
    games: [],
    highlights: [],
    reviews: { url: '', writeUrl: '', quotes: [] },
    faq: [],
    socials: [],
    links: [],
    promoBar: { enabled: false, text: '', url: '', startAt: null, endAt: null },
  };
}

/** Trims and strips control characters from a site content version note (max 140 chars). */
export function cleanVersionNote(rawNote: unknown): string {
  return cleanStr(rawNote, 140);
}

/** Валідує базову структуру та schemaVersion вхідного payload до санітизації. */
export function validateSiteContentPayload(raw: unknown): SiteContentValidationError | null {
  if (!isPlainObject(raw)) {
    return { code: 'bad_payload', message: 'Invalid payload', status: 400 };
  }
  if (
    raw.schemaVersion !== undefined &&
    (typeof raw.schemaVersion !== 'number' ||
      !(SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS as readonly number[]).includes(raw.schemaVersion))
  ) {
    return { code: 'bad_schema_version', message: 'Unsupported site content schema version', status: 400 };
  }
  return null;
}

/** Санітизує документ контенту сайту за білим списком ключів, типами, довжинами й https-URL. */
export function sanitizeSiteContent(raw: unknown): SiteContent | null {
  if (validateSiteContentPayload(raw)) return null;
  const src = raw as Record<string, unknown>;

  const out: SiteContent = { schemaVersion: SITE_CONTENT_SCHEMA_VERSION };

  if (src.hours !== undefined) {
    const clean = sanitizeHours(src.hours);
    if (clean) out.hours = clean;
  }
  if (src.zones !== undefined) {
    out.zones = sanitizeZones(src.zones);
  }
  if (src.packages !== undefined) {
    out.packages = sanitizePackages(src.packages);
  }
  if (src.liveStream !== undefined) {
    const clean = sanitizeLiveStream(src.liveStream);
    if (clean) out.liveStream = clean;
  }
  if (src.booking !== undefined) {
    const clean = sanitizeBooking(src.booking);
    if (clean) out.booking = clean;
  }
  if (src.games !== undefined) {
    out.games = sanitizeStringList(src.games, 30, 60);
  }
  if (src.highlights !== undefined) {
    out.highlights = sanitizeStringList(src.highlights, 12, 80);
  }
  if (src.gallery !== undefined) {
    out.gallery = sanitizeGallery(src.gallery);
  }
  if (src.reviews !== undefined) {
    const clean = sanitizeReviews(src.reviews);
    if (clean) out.reviews = clean;
  }
  if (src.faq !== undefined) {
    out.faq = sanitizeFaq(src.faq);
  }
  if (src.socials !== undefined) {
    out.socials = sanitizeSocials(src.socials);
  }
  if (src.links !== undefined) {
    out.links = sanitizeLinks(src.links);
  }
  if (src.promoBar !== undefined) {
    const clean = sanitizePromoBar(src.promoBar);
    if (clean) out.promoBar = clean;
  }

  return out;
}

function mergeContentValue(base: unknown, patch: unknown): unknown {
  if (Array.isArray(patch)) return patch;
  if (isPlainObject(patch)) {
    const out: Record<string, unknown> = isPlainObject(base) ? { ...base } : {};
    for (const [key, val] of Object.entries(patch)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (val !== undefined) {
        const prev = Object.prototype.hasOwnProperty.call(out, key) ? out[key] : undefined;
        out[key] = mergeContentValue(prev, val);
      }
    }
    return out;
  }
  return patch;
}

/**
 * Merges a base content document with an overlay (or `{ content: ... }`),
 * recursively merging plain objects and replacing arrays/primitives, then sanitizes the result.
 */
export function mergeSiteContent(base: unknown, overlay: unknown): SiteContent {
  const merged: Record<string, unknown> = { schemaVersion: SITE_CONTENT_SCHEMA_VERSION };

  const applyLayer = (layer: unknown) => {
    if (!isPlainObject(layer)) return;
    for (const key of ALLOWED_CONTENT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(layer, key) && layer[key] !== undefined) {
        merged[key] = mergeContentValue(merged[key], layer[key]);
      }
    }
  };

  applyLayer(base);
  const overlaySource = isPlainObject(overlay) && isPlainObject(overlay.content) ? overlay.content : overlay;
  applyLayer(overlaySource);

  return sanitizeSiteContent(merged) ?? defaultSiteContent();
}

const localizedKey = (v: LocalizedText): string =>
  (typeof v === 'string' ? v : (v.pl ?? v.en ?? v.uk ?? v.ru ?? '')).trim().replace(/\s+/g, ' ').toLowerCase();

/** Does any tariff have prices for several hours? */
export function hasPriceBlocks(content: Pick<SiteContent, 'zones'> | null | undefined): boolean {
  return Boolean(content?.zones?.some((z) => z.rates?.some((r) => (r.blocks?.length ?? 0) > 0)));
}

/**
 * A website deployed before price blocks existed drops them from what the launcher publishes. When `remote` has none at
 * all, the blocks of `local` are put back into the same tariffs (zone name + days), so reading the content from the
 * website does not wipe the price table of the TVs.
 */
export function keepLocalPriceBlocks(remote: SiteContent, local: SiteContent | null | undefined): SiteContent {
  if (!local || hasPriceBlocks(remote) || !hasPriceBlocks(local)) return remote;
  const known = new Map<string, SiteContentPriceBlock[]>();
  for (const z of local.zones ?? []) for (const r of z.rates ?? []) if (r.blocks?.length) known.set(`${localizedKey(z.name)}|${localizedKey(r.days)}`, r.blocks);
  return {
    ...remote,
    zones: remote.zones?.map((z) => ({
      ...z,
      ...(z.rates
        ? {
            rates: z.rates.map((r) => {
              const blocks = known.get(`${localizedKey(z.name)}|${localizedKey(r.days)}`);
              return blocks ? { ...r, blocks: blocks.map((b) => ({ ...b })) } : r;
            }),
          }
        : {}),
    })),
  };
}

/** Derives `/api/site-content` from the configured club status webhook URL. */
export function deriveSiteContentUrl(siteStatusUrl: string): string | null {
  return deriveSiteEndpointUrl(siteStatusUrl, '/api/site-content');
}

/** Derives `/api/site-content/versions` from the configured club status webhook URL. */
export function deriveSiteContentVersionsUrl(siteStatusUrl: string): string | null {
  return deriveSiteEndpointUrl(siteStatusUrl, '/api/site-content/versions');
}

/** Derives `/api/site-content/rollback` from the configured club status webhook URL. */
export function deriveSiteContentRollbackUrl(siteStatusUrl: string): string | null {
  return deriveSiteEndpointUrl(siteStatusUrl, '/api/site-content/rollback');
}

/** Derives `/content.default.json` from the configured club status webhook URL. */
export function deriveSiteDefaultContentUrl(siteStatusUrl: string): string | null {
  return deriveSiteEndpointUrl(siteStatusUrl, '/content.default.json');
}
