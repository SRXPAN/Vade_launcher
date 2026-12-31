import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultSiteContent, sanitizeSiteContent, type SiteContent, type SiteContentReviewQuote } from '@vade/protocol';
import { QUESTION_IDEAS, TRANSLATED_FROM } from '../src/renderer/i18n/simple/reviewsFaq';
import { ReviewsFaqSimple } from '../src/renderer/siteContent/simple/ReviewsFaqSimple';
import {
  addQuestion,
  addReview,
  atLimit,
  canBeOriginal,
  cleanText,
  codesIn,
  guessLang,
  guessRating,
  hasQuestion,
  hasWords,
  isRepeated,
  LIMITS,
  missingParts,
  originalOf,
  ratingState,
  readAuthor,
  readCount,
  readRating,
  readReviewText,
  readTranslation,
  readWords,
  writeLang,
  writeNumber,
  writeOriginal,
  writeTranslation,
} from '../src/renderer/siteContent/simple/reviewsFaqModel';

const ready = { text: 'test text', author: 'Test Guest', stars: 4, lang: 'en' } as const;
const kept = (c: SiteContent) => expect(sanitizeSiteContent(c)).toEqual(c);

describe('rating and number of reviews', () => {
  it('reads what people copy from Google', () => {
    expect(['4,8', '4.8', ' 5 ', '4,', '4,8/5', '4,8 \u2605'].map(readRating)).toEqual([4.8, 4.8, 5, 4, 4.8, 4.8].map((value) => ({ value })));
    expect(['123', '1 234', '1,234', '1.234', '1\u00a0234', '0'].map(readCount)).toEqual([123, 1234, 1234, 1234, 1234, 0].map((value) => ({ value })));
  });

  it('names the slip', () => {
    expect(['', '48', '123', '0', '4,85', 'five', '-4', '4,8,1'].map(readRating)).toEqual(['empty', 'high', 'high', 'low', 'digits', 'bad', 'bad', 'bad'].map((problem) => ({ problem })));
    expect(['48', '50', '51', '10', '123', '6'].map(guessRating)).toEqual([4.8, 5, null, 1, null, null]);
    expect(['', '4,8', '12,5', 'many', '-3', '99999999'].map(readCount)).toEqual(['empty', 'rating', 'bad', 'bad', 'bad', 'bad'].map((problem) => ({ problem })));
  });

  it('says whether guests see the rating, by the rule of the website', () => {
    const base = { url: 'https://example.com/reviews', writeUrl: '', quotes: [] };
    expect(ratingState(undefined)).toEqual({ state: 'noRating', need: 15 });
    expect(ratingState({ ...base, rating: 5 }).state).toBe('noCount');
    expect(ratingState({ ...base, rating: 5, count: 14 }).state).toBe('few');
    expect(ratingState({ ...base, rating: 5, count: 15 }).state).toBe('shown');
    expect(ratingState({ ...base, rating: 5, count: 2, showRatingFrom: 0 })).toEqual({ state: 'shown', need: 0 });
    expect(ratingState({ ...base, url: '', rating: 5, count: 99 }).state).toBe('noUrl');
  });

  it('writes the numbers and keeps the links and the threshold', () => {
    const c: SiteContent = { schemaVersion: 1 };
    writeNumber(c, 'rating', 4.8);
    expect(c.reviews).toEqual({ url: '', writeUrl: '', quotes: [], rating: 4.8 });
    c.reviews = { ...c.reviews!, url: 'https://example.com/a', writeUrl: 'https://example.com/b', showRatingFrom: 30 };
    writeNumber(c, 'count', 123);
    writeNumber(c, 'rating', undefined);
    expect(c.reviews).toEqual({ url: 'https://example.com/a', writeUrl: 'https://example.com/b', showRatingFrom: 30, quotes: [], count: 123 });
    kept(c);
  });
});

describe('texts', () => {
  it('never glues words together and never leaves an empty language', () => {
    expect(cleanText(' one\r\ntwo\t ')).toBe('one two');
    expect(cleanText({ pl: 'a\nb', uk: ' ', en: '' })).toEqual({ pl: 'a b' });
    expect([cleanText(undefined), cleanText({}), cleanText({ pl: ' ' })]).toEqual(['', '', '']);
    expect([hasWords(undefined), hasWords({ pl: '\n' }), hasWords({ ru: 'x' })]).toEqual([false, false, true]);
    expect(readWords({ pl: '' })).toEqual({ problem: 'empty' });
    expect(readAuthor(' A\nB ')).toEqual({ value: 'A B' });
  });

  it('does not cut a long review in silence', () => {
    expect(readReviewText('x'.repeat(LIMITS.review))).toHaveProperty('value');
    expect(readReviewText('x'.repeat(LIMITS.review + 1))).toEqual({ problem: 'long' });
    expect(readReviewText(' \n ')).toEqual({ problem: 'empty' });
    expect(readTranslation('')).toEqual({ value: '' });
    expect([atLimit('abc', 3), atLimit({ pl: 'ab', uk: 'abc' }, 3), atLimit({ pl: 'ab' }, 3), atLimit(undefined, 3)]).toEqual([true, true, false, false]);
  });
});

describe('original and translations', () => {
  const quote = (): SiteContentReviewQuote => ({ author: 'Test', stars: 5, lang: 'ru', text: { ru: 'orig', pl: 'tr pl', en: 'tr en' }, translated: { pl: TRANSLATED_FROM.pl.ru, en: 'My own note', ru: '' } });

  it('finds the words of the guest', () => {
    expect(originalOf(quote())).toEqual({ lang: 'ru', text: 'orig', known: true, filled: ['pl', 'en', 'ru'] });
    expect(originalOf({ author: 'T', text: 'plain' })).toMatchObject({ lang: null, text: 'plain', known: false });
    expect(originalOf({ author: 'T', text: 'plain', lang: 'en' })).toMatchObject({ lang: 'en', known: true });
    expect(originalOf({ author: 'T', text: { pl: '', uk: 'a' }, lang: 'pl' })).toMatchObject({ lang: 'uk', text: 'a', known: false });
  });

  it('a new original leaves the translations alone', () => {
    const q = quote();
    writeOriginal(q, 'new');
    expect(q).toEqual({ ...quote(), text: { ru: 'new', pl: 'tr pl', en: 'tr en' } });
  });

  it('a translation gets its line, a line written by hand stays', () => {
    const q = quote();
    writeTranslation(q, 'uk', 'tr uk');
    expect(q.text).toEqual({ ru: 'orig', pl: 'tr pl', en: 'tr en', uk: 'tr uk' });
    expect(q.translated).toEqual({ pl: TRANSLATED_FROM.pl.ru, en: 'My own note', ru: '', uk: TRANSLATED_FROM.uk.ru });
    writeTranslation(q, 'pl', '');
    writeTranslation(q, 'ru', 'must not touch the original');
    expect(q.text).toEqual({ ru: 'orig', en: 'tr en', uk: 'tr uk' });
    expect(q.translated).toEqual({ en: 'My own note', ru: '', uk: TRANSLATED_FROM.uk.ru });
  });

  it('a wrong language is corrected without losing a word', () => {
    const marked = quote();
    writeLang(marked, 'pl'); // there is a Polish text: only the mark was wrong
    expect(marked.text).toEqual(quote().text);
    expect(marked.lang).toBe('pl');
    expect(marked.translated).toEqual({ en: 'My own note', ru: TRANSLATED_FROM.ru.pl });
    const moved: SiteContentReviewQuote = { author: 'T', lang: 'pl', text: { pl: 'orig' } };
    writeLang(moved, 'uk'); // no Ukrainian text: the original was filed under the wrong language
    expect(moved).toEqual({ author: 'T', lang: 'uk', text: { uk: 'orig' } });
  });

  it('asks instead of guessing when the original is not marked', () => {
    const q: SiteContentReviewQuote = { author: 'T', text: { pl: 'a', uk: 'b' } };
    expect([canBeOriginal(q, 'uk'), canBeOriginal(q, 'en')]).toEqual([true, false]);
    writeLang(q, 'en');
    writeTranslation(q, 'en', 'c');
    expect(q).toEqual({ author: 'T', text: { pl: 'a', uk: 'b' } });
    writeLang(q, 'uk');
    expect(q).toEqual({ author: 'T', lang: 'uk', text: { pl: 'a', uk: 'b' }, translated: { pl: TRANSLATED_FROM.pl.uk } });
  });

  it('a plain text becomes a set of languages with the first translation', () => {
    const q: SiteContentReviewQuote = { author: 'T', text: 'plain' };
    writeOriginal(q, 'plain 2');
    writeLang(q, 'en');
    expect(q).toEqual({ author: 'T', lang: 'en', text: 'plain 2' });
    writeTranslation(q, 'pl', 'tr');
    expect(q).toEqual({ author: 'T', lang: 'en', text: { en: 'plain 2', pl: 'tr' }, translated: { pl: TRANSLATED_FROM.pl.en } });
    kept({ ...defaultSiteContent(), reviews: { url: '', writeUrl: '', quotes: [q] } });
  });

  it('guesses the language only by letters of its own', () => {
    expect(['\u0457\u0436\u0430', '\u0431\u044b\u043b', 'było świetnie', 'great place', '\u043a\u043b\u0443\u0431'].map(guessLang)).toEqual(['uk', 'ru', 'pl', null, null]);
  });
});

describe('list of reviews', () => {
  it('asks for everything a review needs and gives no stars by itself', () => {
    expect(missingParts({ text: '', author: '' })).toEqual(['text', 'author', 'stars']);
    expect(missingParts({ text: 'great place', author: ' ' })).toEqual(['author', 'stars', 'lang']);
    expect(missingParts(ready)).toEqual([]);
    const c = defaultSiteContent();
    expect(addReview(c, { ...ready, stars: undefined })).toBe(false);
    expect(addReview(c, { ...ready, text: 'x'.repeat(LIMITS.review + 1) })).toBe(false);
    expect(c.reviews!.quotes).toEqual([]);
  });

  it('puts a new review first, up to the limit', () => {
    const c = defaultSiteContent();
    addReview(c, { ...ready, author: 'Older' });
    expect(addReview(c, { ...ready, text: 'było\nświetnie', lang: undefined })).toBe(true);
    expect(c.reviews!.quotes[0]).toEqual({ author: 'Test Guest', stars: 4, lang: 'pl', text: { pl: 'było świetnie' } });
    for (let i = 0; i < 30; i++) addReview(c, { ...ready, text: `test ${i}` });
    expect(c.reviews!.quotes).toHaveLength(LIMITS.quotes);
    kept(c);
    expect(isRepeated(c.reviews!.quotes, ' TEST  3')).toBe(true);
    expect([isRepeated(c.reviews!.quotes, 'another'), isRepeated(c.reviews!.quotes, '')]).toEqual([false, false]);
  });
});

describe('questions', () => {
  it('adds a question without an answer, up to the limit', () => {
    const c: SiteContent = { schemaVersion: 1 };
    expect(addQuestion(c, { pl: ' ' })).toBe(false);
    for (const q of QUESTION_IDEAS) expect(addQuestion(c, q)).toBe(true);
    expect(c.faq!.every((f) => f.a === '')).toBe(true);
    expect(hasQuestion(c.faq!, { en: 'how can i pay? ' })).toBe(true);
    expect([hasQuestion(c.faq!, 'Other?'), hasQuestion(c.faq!, '')]).toEqual([false, false]);
    for (let i = 0; i < 40; i++) addQuestion(c, `Q${i}`);
    expect(c.faq).toHaveLength(LIMITS.faq);
    kept(c);
  });

  it('the limits are the ones of the sanitizer', () => {
    const long = (n: number) => 'x'.repeat(n);
    const c: SiteContent = {
      ...defaultSiteContent(),
      faq: Array.from({ length: LIMITS.faq }, () => ({ q: long(LIMITS.question), a: long(LIMITS.answer) })),
      reviews: { url: '', writeUrl: '', quotes: Array.from({ length: LIMITS.quotes }, () => ({ author: long(LIMITS.author), text: long(LIMITS.review) })) },
    };
    kept(c);
    const over = structuredClone(c);
    over.faq!.push({ q: 'one more', a: '' });
    over.reviews!.quotes.push({ author: 'one', text: 'more' });
    over.faq![0] = { q: long(LIMITS.question + 1), a: long(LIMITS.answer + 1) };
    expect(sanitizeSiteContent(over)).toEqual(c);
  });

  it('knows what the website fills in and what guests would see as brackets', () => {
    expect(codesIn({ q: 'Q', a: { pl: 'Tel {phone}', en: 'From {priceFrom}' } })).toEqual({ codes: ['phone', 'priceFrom'], broken: false });
    expect(codesIn({ q: 'Q', a: 'Tel {phone' })).toEqual({ codes: [], broken: true });
    expect(codesIn({ q: 'Q', a: 'Tel {telephone}' }).broken).toBe(true);
  });
});

describe('screen', () => {
  const html = (draft: SiteContent) => renderToStaticMarkup(createElement(ReviewsFaqSimple, { draft, mutate: () => undefined, readOnly: false }));

  it('opens with no data, odd data and full lists', () => {
    expect(html({ schemaVersion: 1 })).toContain('ez-reviewsFaq-add');
    const c = defaultSiteContent();
    c.reviews!.quotes = [{ author: 'Unmarked', text: { pl: 'a', uk: 'b' } }, { author: 'Plain', text: 'c' }];
    expect(html(c)).toContain('Unmarked');
    for (let i = 0; i < 20; i++) addReview(c, { ...ready, text: `test ${i}` });
    expect(html(c)).not.toContain('ez-reviewsFaq-add');
  });
});
