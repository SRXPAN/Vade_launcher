import { sanitizeHttpsUrl, sanitizeTimestampIso, type LocalizedText, type SiteContent, type SiteContentPromoBar } from '@vade/protocol';
import { isoToWarsawInput, readLocalizedMap, SITE_CONTENT_LANGS, warsawDateKey, warsawInputToIso } from '../helpers';

/** When the bar is shown. An empty start means "at once", an empty end means "until it is hidden by hand". */
export type PromoWindow = Pick<SiteContentPromoBar, 'startAt' | 'endAt'>;
export type PromoPreset = 'always' | 'today' | 'weekend' | 'week';
export type PromoEdge = 'start' | 'end';

const EMPTY: SiteContentPromoBar = { enabled: false, text: '', url: '', startAt: null, endAt: null };

export const readPromo = (c: SiteContent): SiteContentPromoBar => c.promoBar ?? EMPTY;

export function writePromo(c: SiteContent, patch: Partial<SiteContentPromoBar>): void {
  c.promoBar = { ...readPromo(c), ...patch };
}

export const hasWords = (text: LocalizedText | undefined): boolean => SITE_CONTENT_LANGS.some((l) => readLocalizedMap(text)[l].trim() !== '');

/** The website keeps the bar off while it has no words, so the wish to show it is applied as soon as there are some. */
export function writePromoText(c: SiteContent, text: LocalizedText, wanted: boolean): void {
  // The bar is one paragraph; a line break would be cut out on saving and glue two words together.
  const line = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ');
  const clean = typeof text === 'string' ? line(text) : Object.fromEntries(Object.entries(text).map(([lang, s]) => [lang, line(s ?? '')]));
  writePromo(c, { text: clean, enabled: wanted && hasWords(clean) });
}

const toMs = (v: number | string | null | undefined): number | null => {
  const iso = sanitizeTimestampIso(v);
  return iso === null ? null : Date.parse(iso);
};

export type PromoState = 'off' | 'noText' | 'mixed' | 'ended' | 'later' | 'live';

/** What guests get at this moment. The rules are the ones of the website (isPromoBarActive in its app.js). */
export function promoState(promo: SiteContentPromoBar, now: number): PromoState {
  if (!promo.enabled) return 'off';
  if (!hasWords(promo.text)) return 'noText';
  const start = toMs(promo.startAt);
  const end = toMs(promo.endAt);
  if (start !== null && end !== null && end <= start) return 'mixed';
  if (end !== null && now > end) return 'ended';
  return start !== null && now < start ? 'later' : 'live';
}

/* Days are counted on the calendar, not in hours: a day of the clock change is 23 or 25 hours long. */

const dayUtc = (day: string): Date => new Date(`${day}T00:00:00Z`);

export function addDays(day: string, n: number): string {
  const d = dayUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 is Monday. */
export const weekdayOf = (day: string): number => (dayUtc(day).getUTCDay() + 6) % 7;

/** Days between today and the day of `v` in the club: 0 today, 1 tomorrow, -1 yesterday. */
export const daysFromToday = (v: number | string, now: number): number => Math.round((dayUtc(isoToWarsawInput(v).slice(0, 10)).getTime() - dayUtc(warsawDateKey(now)).getTime()) / 86_400_000);

/** Cells of a month ("2026-12") for a calendar that starts on Monday; null is an empty cell before the 1st. */
export function monthCells(month: string): Array<string | null> {
  const cells: Array<string | null> = Array(weekdayOf(`${month}-01`)).fill(null);
  for (let day = `${month}-01`; day.startsWith(month); day = addDays(day, 1)) cells.push(day);
  return cells;
}

export function addMonths(month: string, n: number): string {
  const d = dayUtc(`${month}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

const DAY_END = '23:59';

/** The last minute of a day is shown to its end, so that midnight is the border. */
const clubTime = (day: string, time: string): string | null => warsawInputToIso(`${day}T${time}${time === DAY_END ? ':59' : ''}`);

export function presetWindow(preset: PromoPreset, now: number): PromoWindow {
  const today = warsawDateKey(now);
  if (preset === 'always') return { startAt: null, endAt: null };
  if (preset === 'today') return { startAt: null, endAt: clubTime(today, DAY_END) };
  if (preset === 'week') return { startAt: null, endAt: clubTime(addDays(today, 7), DAY_END) };
  // Friday 18:00 to Sunday. On Saturday and Sunday it is the weekend that is already going on.
  const friday = addDays(today, 4 - weekdayOf(today));
  return { startAt: clubTime(friday, '18:00'), endAt: clubTime(addDays(friday, 2), DAY_END) };
}

/** Which button describes the dates; everything else is "chosen dates". Compared to the minute. */
export function windowKind(w: PromoWindow, now: number): PromoPreset | 'dates' {
  const same = (p: PromoWindow) => isoToWarsawInput(p.startAt) === isoToWarsawInput(w.startAt) && isoToWarsawInput(p.endAt) === isoToWarsawInput(w.endAt);
  return (['always', 'today', 'weekend', 'week'] as const).find((p) => same(presetWindow(p, now))) ?? 'dates';
}

export const edgeValue = (w: PromoWindow, edge: PromoEdge) => (edge === 'start' ? w.startAt : w.endAt);

/** Day and time of an edge on the club clock, or null when it is open. */
export function edgeParts(w: PromoWindow, edge: PromoEdge): { day: string; time: string } | null {
  const s = isoToWarsawInput(edgeValue(w, edge));
  return s ? { day: s.slice(0, 10), time: s.slice(11) } : null;
}

/** First day that can be clicked: not in the past, and the bar cannot end before it starts. */
export function firstDay(w: PromoWindow, edge: PromoEdge, now: number): string {
  const today = warsawDateKey(now);
  const start = edge === 'end' ? edgeParts(w, 'start')?.day : undefined;
  return start && start > today ? start : today;
}

/** A click on a day keeps the time that was set. The other edge moves only when the dates would cross. */
export function pickDay(w: PromoWindow, edge: PromoEdge, day: string, now: number): PromoWindow {
  if (day < firstDay(w, edge, now)) return w;
  const time = edgeParts(w, edge)?.time;
  const lastMoment = clubTime(day, DAY_END);
  if (edge === 'start') {
    let startAt = clubTime(day, time ?? '00:00');
    if (toMs(startAt)! >= toMs(lastMoment)!) startAt = clubTime(day, '00:00');
    const end = toMs(w.endAt);
    return { startAt, endAt: end !== null && end <= toMs(startAt)! ? lastMoment : w.endAt };
  }
  const endAt = clubTime(day, time ?? DAY_END);
  return { startAt: w.startAt, endAt: toMs(endAt)! <= Math.max(now, toMs(w.startAt) ?? 0) ? lastMoment : endAt };
}

/** "18", "18:00", "18.30", "1830" -> "18:00". "24:00" is the end of the day, so it is only good for the end. */
export function parseTime(text: string, edge: PromoEdge): string | null {
  const m = /^(\d{1,2})(?:\s*[:.,\s]?\s*(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h === 24 && min === 0 && edge === 'end') return DAY_END;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Changes the time of an edge that has a day; a time that cannot work comes back as a reason instead. */
export function pickTime(w: PromoWindow, edge: PromoEdge, time: string, now: number): { window: PromoWindow } | { problem: 'order' | 'past' } {
  const day = edgeParts(w, edge)?.day;
  if (!day) return { window: w };
  const next = edge === 'start' ? { ...w, startAt: clubTime(day, time) } : { ...w, endAt: clubTime(day, time) };
  const start = toMs(next.startAt);
  const end = toMs(next.endAt);
  if (start !== null && end !== null && end <= start) return { problem: 'order' };
  if (edge === 'end' && end !== null && end <= now) return { problem: 'past' };
  return { window: next };
}

export type LinkResult = { kind: 'empty' } | { kind: 'ok'; url: string } | { kind: 'contact' } | { kind: 'bad' };

const HOST = /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}[\p{L}\d-]*[\p{L}\d](?::\d+)?$/u;

/** Reads what people paste: "www.site.pl", "http://site.pl", "htps//site.pl", "site,pl" all become https://site.pl. */
export function parseLink(text: string): LinkResult {
  const clean = text.trim();
  if (!clean) return { kind: 'empty' };
  if (/^(?:tel:|mailto:)/i.test(clean) || /^\+?[\d\s()-]{6,}$/.test(clean) || /^[^\s/@]+@[^\s/@]+$/.test(clean)) return { kind: 'contact' };
  const rest = clean.replace(/^(?:h?t{1,2}ps?(?:[:;]\/*|\/+))+/i, '');
  const cut = rest.search(/[/?#]/);
  const host = (cut < 0 ? rest : rest.slice(0, cut)).replace(/,/g, '.');
  const url = `https://${host}${cut < 0 ? '' : rest.slice(cut)}`;
  if (!HOST.test(host) || /^www\.[^.]+$/i.test(host) || sanitizeHttpsUrl(url) !== url) return { kind: 'bad' };
  return { kind: 'ok', url };
}
