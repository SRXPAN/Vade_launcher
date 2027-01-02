import {
  MAX_SITE_CONTENT_BYTES,
  sanitizeSiteContent,
  sanitizeTimestampIso,
  WARSAW_TIMEZONE,
  type LocalizedText,
  type SiteContent,
  type SiteContentLang,
  type SiteContentLinkType,
  type SiteContentPromoBar,
  type SiteContentSocialNetwork,
  type TvSlide,
} from '@vade/protocol';
import type { PcGamesResult } from '../../shared/api';

export const SITE_CONTENT_LANGS: readonly SiteContentLang[] = ['pl', 'uk', 'en', 'ru'] as const;

export const SITE_CONTENT_LANG_LABELS: Record<SiteContentLang, string> = {
  pl: 'PL',
  uk: 'UA',
  en: 'EN',
  ru: 'RU',
};

export const WEEK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

export const SOCIAL_NETWORKS: readonly SiteContentSocialNetwork[] = [
  'instagram',
  'tiktok',
  'telegram',
  'discord',
  'youtube',
  'facebook',
  'whatsapp',
  'viber',
  'x',
] as const;

export const LINK_TYPES: readonly SiteContentLinkType[] = ['link', 'social', 'phone'] as const;

export const LINK_ICONS: readonly string[] = [
  ...SOCIAL_NETWORKS,
  'phone',
  'utensils',
  'trophy',
  'handshake',
  'map-pin',
  'gamepad-2',
  'monitor',
  'link',
] as const;

export type ContentSectionId =
  | 'hours'
  | 'pricing'
  | 'promo'
  | 'stream'
  | 'bookingGames'
  | 'reviewsFaq'
  | 'socialsLinks';

const FALLBACK_PROMO_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export function moveListItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function isSharedLocalized(val: LocalizedText | undefined): boolean {
  return typeof val === 'string';
}

/** Converts `LocalizedText` to a 4-language map (plain string duplicates across all 4 langs for display). */
export function readLocalizedMap(val: LocalizedText | undefined): Record<SiteContentLang, string> {
  if (typeof val === 'string') {
    return { pl: val, uk: val, en: val, ru: val };
  }
  const obj = val && typeof val === 'object' ? val : {};
  return {
    pl: typeof obj.pl === 'string' ? obj.pl : '',
    uk: typeof obj.uk === 'string' ? obj.uk : '',
    en: typeof obj.en === 'string' ? obj.en : '',
    ru: typeof obj.ru === 'string' ? obj.ru : '',
  };
}

/** Returns missing languages for a `LocalizedText` value (`[]` for plain shared strings unless `requireAll` is true). */
export function getMissingLangs(val: LocalizedText | undefined, requireAll = false): SiteContentLang[] {
  if (typeof val === 'string') {
    if (val.trim()) return [];
    return requireAll ? [...SITE_CONTENT_LANGS] : [];
  }
  const map = readLocalizedMap(val);
  const filledCount = SITE_CONTENT_LANGS.filter((l) => map[l].trim().length > 0).length;
  if (filledCount === 0 && !requireAll) return [];
  return SITE_CONTENT_LANGS.filter((l) => map[l].trim().length === 0);
}

/** Resolves `LocalizedText` for preview/display with `lang -> pl -> first non-empty` fallback. */
export function resolveLocalized(val: LocalizedText | undefined, lang: SiteContentLang = 'pl'): string {
  if (typeof val === 'string') return val;
  if (!val || typeof val !== 'object') return '';
  if (val[lang]?.trim()) return val[lang]!;
  if (val.pl?.trim()) return val.pl;
  for (const code of SITE_CONTENT_LANGS) {
    if (val[code]?.trim()) return val[code]!;
  }
  return '';
}

/** Formats a UTC ISO string or epoch timestamp as `YYYY-MM-DDTHH:MM` in `Europe/Warsaw` for `<input type="datetime-local">`. */
export function isoToWarsawInput(val: number | string | null | undefined): string {
  const iso = sanitizeTimestampIso(val);
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: WARSAW_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
    const y = get('year');
    const m = get('month');
    const d = get('day');
    const hh = get('hour');
    const mm = get('minute');
    return y && m && d && hh && mm ? `${y}-${m}-${d}T${hh}:${mm}` : '';
  } catch {
    return '';
  }
}

/** Converts `<input type="datetime-local">` (`Europe/Warsaw` wall clock) to UTC ISO string. */
export function warsawInputToIso(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  return sanitizeTimestampIso(trimmed);
}

/** Computes stream auto-off UTC ISO timestamp `N` hours from `nowMs` (clamped 0.5..48 hours). */
export function computeStreamAutoOffIso(hours: number, nowMs = Date.now()): string {
  const clampedHours = Number.isFinite(hours) ? Math.min(48, Math.max(0.5, hours)) : 3;
  return new Date(nowMs + Math.round(clampedHours * 3_600_000)).toISOString();
}

/** Maps `clubAppIds` to resolved Steam game names installed across polled PCs (preserving `clubAppIds` order). */
export function resolveClubGameNames(clubAppIds: number[], pcGames: PcGamesResult[]): string[] {
  const nameById = new Map<number, string>();
  for (const pc of pcGames) {
    if (!pc?.ok) continue;
    for (const game of pc.games) {
      const clean = game.name?.trim();
      if (!clean || /^App \d+$/i.test(clean)) continue;
      if (!nameById.has(game.appId)) nameById.set(game.appId, clean);
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const appId of clubAppIds) {
    const name = nameById.get(appId);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Appends missing Steam club game names to `games` (case-insensitive dedup, respects 40-item limit). */
export function mergeClubGames(
  existing: LocalizedText[] | undefined,
  clubNames: string[],
): { next: LocalizedText[]; added: number } {
  const next = [...(existing ?? [])];
  const seen = new Set<string>();
  for (const item of next) {
    if (typeof item === 'string') {
      const k = item.trim().toLowerCase();
      if (k) seen.add(k);
    } else if (item && typeof item === 'object') {
      for (const val of Object.values(item)) {
        if (typeof val === 'string' && val.trim()) seen.add(val.trim().toLowerCase());
      }
    }
  }
  let added = 0;
  for (const name of clubNames) {
    if (next.length >= 40) break;
    const k = name.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    next.push(name.trim());
    added += 1;
  }
  return { next, added };
}

/** Computes serialized UTF-8 byte size of sanitized compact `SiteContent` JSON (limit `MAX_SITE_CONTENT_BYTES`). */
export function estimateContentBytes(content: SiteContent): number {
  const normalized = sanitizeSiteContent(content) ?? content;
  return new TextEncoder().encode(JSON.stringify(normalized)).byteLength;
}

export function getMaxSiteContentKb(): number {
  return Math.round(MAX_SITE_CONTENT_BYTES / 1024);
}

/** Words around a one-sided date window ("from 24.12 18:00" / "until 31.12 23:59"), in the language of the target. */
export interface PromoWindowWords {
  from: (time: string) => string;
  until: (time: string) => string;
}

/** Club calendar date (Europe/Warsaw) as YYYY-MM-DD. */
export function warsawDateKey(nowMs = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: WARSAW_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(nowMs));
    const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

/** Hours exceptions from today (club date) on, by date: past days are not shown on the website. */
export function upcomingExceptions<T extends { date: string }>(exceptions: readonly T[] | undefined, nowMs = Date.now()): T[] {
  const today = warsawDateKey(nowMs);
  return (exceptions ?? []).filter((ex) => ex.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

/** Formats Warsaw promo date window as compact text for preview / TV slide subtitle. */
export function formatPromoDateWindow(
  startAt: number | string | null | undefined,
  endAt: number | string | null | undefined,
  words: PromoWindowWords,
): string {
  const fmtOne = (v: number | string | null | undefined) => {
    const iso = sanitizeTimestampIso(v);
    if (!iso) return '';
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: WARSAW_TIMEZONE,
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(iso));
      const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
      return `${get('day')}.${get('month')} ${get('hour')}:${get('minute')}`;
    } catch {
      return '';
    }
  };
  const s = fmtOne(startAt);
  const e = fmtOne(endAt);
  if (s && e) return `${s} – ${e}`;
  if (s) return words.from(s);
  if (e) return words.until(e);
  return '';
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

/** Renders a 1280×720 VADE-branded promo banner PNG data URL for TV kiosk export. */
export function renderPromoBannerDataUrl(opts: { title: string; subtitle?: string; badge?: string }): string {
  if (typeof document === 'undefined') return FALLBACK_PROMO_PNG;
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) return FALLBACK_PROMO_PNG;

  // Background matching VADE website dark & mint/magenta palette
  const bg = ctx.createLinearGradient(0, 0, 1280, 720);
  bg.addColorStop(0, '#0a0b0d');
  bg.addColorStop(0.55, '#0f1c1d');
  bg.addColorStop(1, '#180d22');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1280, 720);

  const glowLeft = ctx.createRadialGradient(220, 120, 20, 220, 120, 480);
  glowLeft.addColorStop(0, 'rgba(46, 242, 196, 0.25)');
  glowLeft.addColorStop(1, 'rgba(46, 242, 196, 0)');
  ctx.fillStyle = glowLeft;
  ctx.fillRect(0, 0, 1280, 720);

  const glowRight = ctx.createRadialGradient(1100, 620, 20, 1100, 620, 460);
  glowRight.addColorStop(0, 'rgba(224, 64, 251, 0.20)');
  glowRight.addColorStop(1, 'rgba(224, 64, 251, 0)');
  ctx.fillStyle = glowRight;
  ctx.fillRect(0, 0, 1280, 720);

  ctx.strokeStyle = 'rgba(46, 242, 196, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, 1184, 624);

  // Badge pill
  const badgeLabel = (opts.badge || 'PROMO').toUpperCase();
  ctx.fillStyle = '#2ef2c4';
  ctx.beginPath();
  ctx.roundRect(96, 96, 170, 50, 14);
  ctx.fill();
  ctx.fillStyle = '#03140f';
  ctx.font = '800 22px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeLabel, 128, 122);

  // VADE brand watermark top-right
  ctx.fillStyle = 'rgba(244, 245, 250, 0.72)';
  ctx.font = '800 26px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('VADE CYBER CLUB', 930, 122);

  // Headline
  ctx.fillStyle = '#f4f5fa';
  ctx.font = '800 64px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  const lines = wrapCanvasText(ctx, opts.title || 'VADE Promo', 1088, 3);
  lines.forEach((ln, idx) => {
    ctx.fillText(ln, 96, 220 + idx * 84);
  });

  if (opts.subtitle?.trim()) {
    ctx.fillStyle = '#2ef2c4';
    ctx.font = '600 32px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(opts.subtitle.trim().slice(0, 90), 96, 540);
  }

  return canvas.toDataURL('image/png');
}

/** Creates a `TvSlide` from `SiteContentPromoBar` with matching `startAt` / `endAt` dates. */
export function buildPromoTvSlide(
  promoBar: SiteContentPromoBar,
  existingIds: string[],
  opts: { lang?: SiteContentLang; imageDataUrl?: string; badge?: string; windowWords: PromoWindowWords },
): TvSlide {
  const used = new Set(existingIds);
  const stamp = Date.now().toString(36);
  let id = `promo-${stamp}`;
  let idx = 1;
  while (used.has(id)) id = `promo-${stamp}-${idx++}`;

  const title = resolveLocalized(promoBar.text, opts.lang ?? 'pl').slice(0, 120);
  const windowText = formatPromoDateWindow(promoBar.startAt, promoBar.endAt, opts.windowWords);
  const subtitle = [windowText, promoBar.url].filter(Boolean).join(' · ').slice(0, 220);
  const startAt = sanitizeTimestampIso(promoBar.startAt);
  const endAt = sanitizeTimestampIso(promoBar.endAt);
  const imageDataUrl =
    opts.imageDataUrl ?? renderPromoBannerDataUrl({ title: title || 'VADE Promo', subtitle, badge: opts.badge });

  return {
    id,
    enabled: true,
    imageDataUrl,
    mode: 'with_text',
    ...(title ? { title } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(startAt !== null ? { startAt } : {}),
    ...(endAt !== null ? { endAt } : {}),
  };
}

/** Counts missing 4-language translations per section tab for badge indicators. */
export function countSectionMissingTranslations(content: SiteContent): Record<ContentSectionId, number> {
  const count = (v: LocalizedText | undefined, requireAll = false) => getMissingLangs(v, requireAll).length;

  let hours = 0;
  for (const ex of content.hours?.exceptions ?? []) {
    hours += count(ex.note);
  }

  let pricing = 0;
  for (const z of content.zones ?? []) {
    pricing += count(z.name, true) + count(z.badge) + count(z.unit);
    for (const r of z.rates ?? []) pricing += count(r.days, true) + count(r.hours);
    for (const sp of z.specs ?? []) pricing += count(sp);
  }
  for (const p of content.packages ?? []) {
    pricing += count(p.name, true) + count(p.unit) + count(p.details) + count(p.hours) + count(p.bonus);
  }

  const promo = count(content.promoBar?.text, Boolean(content.promoBar?.enabled));
  const stream = count(content.liveStream?.text) + count(content.liveStream?.subtitle);

  let bookingGames = count(content.booking?.title) + count(content.booking?.subtitle);
  for (const g of content.games ?? []) bookingGames += count(g);
  for (const h of content.highlights ?? []) bookingGames += count(h);
  for (const gal of content.gallery ?? []) bookingGames += count(gal.caption);

  let reviewsFaq = 0;
  for (const q of content.reviews?.quotes ?? []) {
    reviewsFaq += count(q.text, true) + count(q.translated);
  }
  for (const f of content.faq ?? []) {
    reviewsFaq += count(f.q, true) + count(f.a);
  }

  let socialsLinks = 0;
  for (const l of content.links ?? []) {
    socialsLinks += count(l.title, true) + count(l.subtitle);
  }

  return { hours, pricing, promo, stream, bookingGames, reviewsFaq, socialsLinks };
}

/** What the website itself fills in; the launcher does not know the club's phone number. */
export const fillVars = (text: string) => text.replace(/\{phone\}/g, '+48 \u00b7\u00b7\u00b7 \u00b7\u00b7\u00b7 \u00b7\u00b7\u00b7').replace(/\{name\}/g, 'VADE');
