import type { LocalizedText, SiteContent, SiteContentFaqItem, SiteContentLang, SiteContentReviewQuote, SiteContentReviews } from '@vade/protocol';
import { TRANSLATED_FROM } from '../../i18n/simple/reviewsFaq';
import { SITE_CONTENT_LANGS } from '../helpers';

/** The same numbers as in sanitizeSiteContent: anything longer would be cut without a word. */
export const LIMITS = { quotes: 20, author: 80, review: 800, faq: 30, question: 200, answer: 1000 } as const;
/** The website hides the rating below this many reviews unless `showRatingFrom` says otherwise. */
const SHOW_RATING_FROM = 15;

type LangMap = Partial<Record<SiteContentLang, string>>;
export type Read<T, P extends string = string> = { value: T } | { problem: P };

/** Line breaks become spaces: the sanitizer deletes them, which would glue two words together. */
export const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

/** Drops empty languages: the website falls back to Polish for a missing language, but shows nothing for an empty one. */
export function cleanText(text: LocalizedText | undefined): LocalizedText {
  if (typeof text === 'string') return oneLine(text);
  const out: LangMap = {};
  for (const l of SITE_CONTENT_LANGS) {
    const s = oneLine(text?.[l] ?? '');
    if (s) out[l] = s;
  }
  return Object.keys(out).length > 0 ? out : '';
}

export const hasWords = (text: LocalizedText | undefined): boolean => cleanText(text) !== '';

/** Some language is as long as it can be, so the end of a pasted text may be missing. */
export const atLimit = (text: LocalizedText | undefined, max: number): boolean => (typeof text === 'string' ? [text] : Object.values(text ?? {})).some((s) => (s ?? '').length >= max);

export const readWords = (text: LocalizedText): Read<LocalizedText, 'empty'> => (hasWords(text) ? { value: cleanText(text) } : { problem: 'empty' });

export function readAuthor(text: string): Read<string, 'empty'> {
  const value = oneLine(text).slice(0, LIMITS.author).trim();
  return value ? { value } : { problem: 'empty' };
}

export function readReviewText(text: string): Read<string, 'empty' | 'long'> {
  const value = oneLine(text);
  return !value ? { problem: 'empty' } : value.length > LIMITS.review ? { problem: 'long' } : { value };
}

/** An empty translation is fine: guests then read the original. */
export const readTranslation = (text: string): Read<string, 'empty' | 'long'> => (oneLine(text) ? readReviewText(text) : { value: '' });

/* ---------- rating ---------- */

export type RatingProblem = 'empty' | 'digits' | 'high' | 'low' | 'bad';

/** "4,8", "4.8", "4,8/5" -> 4.8. The website shows one digit after the comma, so a second one is not rounded in silence. */
export function readRating(text: string): Read<number, RatingProblem> {
  const clean = text.replace(/\u2605/g, '').replace(/\/\s*5\s*$/, '').trim().replace(',', '.');
  if (!clean) return { problem: 'empty' };
  if (!/^\d+(\.\d*)?$/.test(clean)) return { problem: 'bad' };
  const n = Number(clean);
  if (n > 5) return { problem: 'high' };
  if (n < 1) return { problem: 'low' };
  return /\.\d\d/.test(clean) ? { problem: 'digits' } : { value: n };
}

/** "48" was most likely meant as 4,8. */
export function guessRating(text: string): number | null {
  const n = /^\s*[1-5]\d\s*$/.test(text) ? Number(text) / 10 : 0;
  return n >= 1 && n <= 5 ? n : null;
}

export type CountProblem = 'empty' | 'rating' | 'bad';

/** "123", "1 234", "1,234" -> a whole number; "4,8" is the rating typed into the wrong field. */
export function readCount(text: string): Read<number, CountProblem> {
  const clean = text.trim();
  if (!clean) return { problem: 'empty' };
  if (/^[1-5][.,]\d$/.test(clean)) return { problem: 'rating' };
  if (!/^\d+$/.test(clean) && !/^\d{1,3}([ \u00a0.,]\d{3})+$/.test(clean)) return { problem: 'bad' };
  const n = Number(clean.replace(/\D/g, ''));
  return n <= 1_000_000 ? { value: n } : { problem: 'bad' };
}

const reviewsOf = (d: SiteContent): SiteContentReviews => (d.reviews ??= { url: '', writeUrl: '', quotes: [] });

export function writeNumber(d: SiteContent, field: 'rating' | 'count', value: number | undefined): void {
  const reviews = reviewsOf(d);
  if (value === undefined) delete reviews[field];
  else reviews[field] = value;
}

/** The same rule as on the website: a link, a rating and enough reviews. */
export function ratingState(r: SiteContentReviews | undefined): { state: 'noRating' | 'noCount' | 'noUrl' | 'few' | 'shown'; need: number } {
  const need = r?.showRatingFrom ?? SHOW_RATING_FROM;
  if (!r?.rating) return { state: 'noRating', need };
  if (r.count === undefined) return { state: 'noCount', need };
  if (!r.url) return { state: 'noUrl', need };
  return { state: r.count >= need ? 'shown' : 'few', need };
}

/* ---------- reviews ---------- */

/**
 * The guest's own words. `known` is false when the marked language is missing or has no text in it,
 * so the program cannot tell the original from a translation and the worker is asked.
 */
export function originalOf(q: SiteContentReviewQuote): { lang: SiteContentLang | null; text: string; known: boolean; filled: SiteContentLang[] } {
  const { text } = q;
  if (typeof text === 'string') return { lang: q.lang ?? null, text, known: q.lang !== undefined, filled: [] };
  const filled = SITE_CONTENT_LANGS.filter((l) => text[l]?.trim());
  const known = q.lang !== undefined && filled.includes(q.lang);
  const lang = known ? q.lang! : (filled[0] ?? null);
  return { lang, text: lang ? (text[lang] ?? '') : '', known, filled };
}

/** With several texts and no mark, only one of them can be the original. */
export function canBeOriginal(q: SiteContentReviewQuote, lang: SiteContentLang): boolean {
  const { known, filled } = originalOf(q);
  return known || filled.length < 2 || filled.includes(lang);
}

const toMap = (q: SiteContentReviewQuote): LangMap => {
  if (typeof q.text !== 'string') return { ...q.text };
  return q.lang ? { [q.lang]: q.text } : {};
};

const isReadyNote = (page: SiteContentLang, note: string | undefined) => Object.values(TRANSLATED_FROM[page]).includes(note?.trim() ?? '');

/** Keeps the "translated from ..." lines in step with the translations. A line written by hand is never touched. */
function syncNotes(q: SiteContentReviewQuote): void {
  if (typeof q.translated === 'string' && q.translated) return;
  if (!q.lang) return;
  const text = toMap(q);
  const notes: LangMap = typeof q.translated === 'object' ? { ...q.translated } : {};
  for (const page of SITE_CONTENT_LANGS) {
    const ready = isReadyNote(page, notes[page]);
    if (page !== q.lang && text[page]?.trim()) {
      if (ready || !notes[page]?.trim()) notes[page] = TRANSLATED_FROM[page][q.lang];
    } else if (ready) delete notes[page];
  }
  if (Object.values(notes).some((s) => s?.trim())) q.translated = notes;
  else delete q.translated;
}

/** Says which language the guest wrote in. If that language already has a text, only the mark changes; if not, the text moves there. */
export function writeLang(q: SiteContentReviewQuote, lang: SiteContentLang): void {
  if (!canBeOriginal(q, lang)) return;
  const from = originalOf(q).lang;
  if (typeof q.text !== 'string' && from && !q.text[lang]?.trim()) {
    const text: LangMap = { ...q.text, [lang]: q.text[from] };
    delete text[from];
    q.text = text;
  }
  q.lang = lang;
  syncNotes(q);
}

export function writeOriginal(q: SiteContentReviewQuote, text: string): void {
  const { lang } = originalOf(q);
  q.text = typeof q.text === 'string' || !lang ? text : cleanText({ ...q.text, [lang]: text });
}

/** Works only once the language of the original is known; an empty text removes the translation. */
export function writeTranslation(q: SiteContentReviewQuote, lang: SiteContentLang, text: string): void {
  const original = originalOf(q);
  if (!original.known || lang === original.lang) return;
  q.text = cleanText({ ...toMap(q), [lang]: text });
  syncNotes(q);
}

/** What the guest probably wrote in, by letters that only one of the languages has. */
export function guessLang(text: string): SiteContentLang | null {
  if (/[\u0456\u0457\u0454\u0491]/i.test(text)) return 'uk';
  if (/[\u044b\u044d\u0451\u044a]/i.test(text)) return 'ru';
  return /[ąćęłńśźż]/i.test(text) ? 'pl' : null;
}

export interface NewReview {
  text: string;
  author: string;
  stars?: number;
  lang?: SiteContentLang;
}

export const EMPTY_REVIEW: NewReview = { text: '', author: '' };

export type ReviewPart = 'text' | 'author' | 'stars' | 'lang';

/** What is still to be filled in. Stars are asked for: a rating the guest did not give must not appear by itself. */
export function missingParts(r: NewReview): ReviewPart[] {
  const out: ReviewPart[] = [];
  if (!oneLine(r.text)) out.push('text');
  if (!oneLine(r.author)) out.push('author');
  if (!r.stars) out.push('stars');
  if (oneLine(r.text) && !(r.lang ?? guessLang(r.text))) out.push('lang');
  return out;
}

const plain = (s: string) => oneLine(s).toLowerCase().replace(/\s+/g, ' ');

export const isRepeated = (quotes: SiteContentReviewQuote[], text: string): boolean => plain(text) !== '' && quotes.some((q) => plain(originalOf(q).text) === plain(text));

/** Puts a finished review first in the list. Says whether it went in. */
export function addReview(d: SiteContent, r: NewReview): boolean {
  const text = readReviewText(r.text);
  const author = readAuthor(r.author);
  const lang = r.lang ?? guessLang(r.text);
  const reviews = reviewsOf(d);
  if (missingParts(r).length > 0 || !('value' in text) || !('value' in author) || !lang || !r.stars || (reviews.quotes ?? []).length >= LIMITS.quotes) return false;
  reviews.quotes = [{ author: author.value, stars: r.stars, lang, text: { [lang]: text.value } }, ...(reviews.quotes ?? [])];
  return true;
}

/* ---------- questions ---------- */

export function addQuestion(d: SiteContent, q: LocalizedText): boolean {
  const list = d.faq ?? [];
  if (!hasWords(q) || list.length >= LIMITS.faq) return false;
  d.faq = [...list, { q: cleanText(q), a: '' }];
  return true;
}

const texts = (v: LocalizedText): string[] => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => plain(s ?? '')).filter(Boolean);

export const hasQuestion = (faq: SiteContentFaqItem[], q: LocalizedText): boolean => faq.some((item) => texts(item.q).some((s) => texts(q).includes(s)));

const CODES = ['phone', 'address', 'priceFrom', 'name'] as const;
export type SiteCode = (typeof CODES)[number];

/** {phone} and the like are filled in by the website. `broken`: a brace the website will show to guests as it is. */
export function codesIn(item: SiteContentFaqItem): { codes: SiteCode[]; broken: boolean } {
  const all = [item.q, item.a].flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v))).join(' ');
  const rest = CODES.reduce((s, c) => s.replaceAll(`{${c}}`, ''), all);
  return { codes: CODES.filter((c) => all.includes(`{${c}}`)), broken: /[{}]/.test(rest) };
}
