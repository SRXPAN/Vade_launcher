import { describe, expect, it } from 'vitest';
import { defaultSiteContent, sanitizeSiteContent, type LocalizedText, type SiteContent } from '@vade/protocol';
import {
  addNames,
  asShared,
  bookingMode,
  fillTitle,
  findTwin,
  formatPhone,
  GAMES_LIMIT,
  hasBrokenCode,
  hasCyrillic,
  HIGHLIGHTS_LIMIT,
  pageName,
  parsePage,
  parsePhone,
  phoneInText,
  POPULAR_GAMES,
  putPhone,
  splitNames,
  startTranslation,
  SUBTITLE_LEN,
  tidyText,
  TITLE_LEN,
  writeBooking,
} from '../src/renderer/siteContent/simple/bookingGamesModel';

const PHONE = 'tel:+48123456789';
const content = (patch: Partial<SiteContent> = {}): SiteContent => ({ ...defaultSiteContent(), ...patch });
const urlOf = (text: string) => {
  const r = parsePhone(text);
  return r.kind === 'ok' ? r.url : r.kind;
};
const pageOf = (text: string) => {
  const r = parsePage(text);
  return r.kind === 'ok' ? r.url : r.kind;
};

describe('booking button: phone number', () => {
  it('reads a number the way people write it', () => {
    for (const s of ['123456789', '123 456 789', '123-456-789', '(12) 345 67 89', ' 123.456.789 ', '+48 123 456 789', '0048 123 456 789', '48123456789', '(+48) 123\u00a0456\u2011789', 'tel:+48123456789']) expect(urlOf(s), s).toBe(PHONE);
    expect(urlOf('+380 00 123 45 67')).toBe('tel:+380001234567');
    expect(urlOf('380001234567')).toBe('tel:+380001234567');
  });

  it('says when it added the country code', () => {
    expect(parsePhone('123456789')).toEqual({ kind: 'ok', url: PHONE, added: true });
    expect(parsePhone('+48123456789')).toEqual({ kind: 'ok', url: PHONE, added: false });
  });

  it('explains what is wrong with the rest', () => {
    const wrong = { '': 'empty', ' - ': 'empty', '12345678': 'short', '+48 123 456': 'short', '+': 'short', '+48 123 456 7890': 'long', '1234567890': 'code', '0001234567': 'code', '012345678': 'code', '+0123456789': 'code', '123456789 Anna': 'letters', '123+456789': 'letters', 'www.site.pl': 'link', 'https://site.pl': 'link', 'site.pl': 'link' };
    for (const [text, kind] of Object.entries(wrong)) expect(urlOf(text), text).toBe(kind);
  });

  it('shows the number nicely, and the shown number is read back as the same one', () => {
    expect(formatPhone(PHONE)).toBe('+48 123 456 789');
    expect(formatPhone('tel:+380001234567')).toBe('+380 00 123 45 67');
    expect(formatPhone('tel:123456789')).toBe('123 456 789');
    expect(formatPhone('tel:+97212345678')).toBe('+97212345678');
    for (const url of [PHONE, 'tel:+380001234567', 'tel:+4915100000000', 'tel:+97212345678']) expect(urlOf(formatPhone(url))).toBe(url);
  });
});

describe('booking button: page address', () => {
  it('completes what people paste', () => {
    for (const s of ['site.pl/book?x=1', 'www.site.pl', 'http://site.pl', 'htps//site.pl', 'https:/site.pl', ' https://site.pl ']) expect(pageOf(s), s).toMatch(/^https:\/\/(www\.)?site\.pl/);
    expect(pageOf('https://site.pl/a/section:menu#top')).toBe('https://site.pl/a/section:menu#top');
    expect(pageName('https://www.site.pl/book?x=1')).toBe('site.pl');
  });

  it('refuses the rest', () => {
    const wrong = { '': 'empty', site: 'bad', 'www.site': 'bad', 'site.pl and more': 'bad', 'a@site.pl': 'bad', 'javascript:alert(1)': 'bad', '123 456 789': 'phone', 'tel:+48123456789': 'phone' };
    for (const [text, kind] of Object.entries(wrong)) expect(pageOf(text), text).toBe(kind);
  });

  it('knows what a stored value does', () => {
    expect([PHONE, 'tel:123456789', 'https://site.pl', '', 'http://site.pl', 'abc', undefined].map(bookingMode)).toEqual(['call', 'call', 'page', null, null, null, null]);
  });

  it('stores exactly what the sanitizer keeps, and leaves the texts alone', () => {
    for (const url of [urlOf('123 456 789'), urlOf('+380 00 123 45 67'), pageOf('www.site.pl/book'), pageOf('site.pl')]) {
      const c = content({ booking: { url: 'https://old.pl', title: { pl: 'A', en: 'B' }, subtitle: 'C' } });
      writeBooking(c, { url });
      expect(c.booking).toEqual({ url, title: { pl: 'A', en: 'B' }, subtitle: 'C' });
      expect(sanitizeSiteContent(c)?.booking).toEqual(c.booking);
    }
  });
});

describe('booking button: texts', () => {
  it('never stores empty languages and keeps a shared text shared', () => {
    expect(tidyText({ pl: 'A', uk: '', en: ' ', ru: 'B' })).toEqual({ pl: 'A', ru: 'B' });
    expect([tidyText({ pl: '' }), tidyText(' '), tidyText(undefined)]).toEqual([undefined, undefined, undefined]);
    expect(tidyText('CS2')).toBe('CS2');
    expect(asShared({ pl: 'x', uk: '', en: '', ru: '' })).toBe('x');
    expect(asShared({ pl: '' })).toBe('');
  });

  it('an emptied small text disappears, an empty big text can be filled in four languages', () => {
    const c = content({ booking: { url: PHONE, subtitle: 'x' } });
    writeBooking(c, { subtitle: undefined });
    expect(c.booking).toEqual({ url: PHONE });
    fillTitle(c);
    expect(Object.keys(c.booking!.title!)).toEqual(['pl', 'uk', 'en', 'ru']);
    expect(sanitizeSiteContent(c)?.booking).toEqual(c.booking);
    writeBooking(c, { title: 'Mine' });
    fillTitle(c);
    expect(c.booking!.title).toBe('Mine');
    const none: SiteContent = { schemaVersion: 1 };
    fillTitle(none);
    expect(none.booking?.url).toBe('');
  });

  it('knows the {phone} code and a number that is not the one of the button', () => {
    expect(phoneInText({ pl: 'Tel: {phone}', en: 'x' }, PHONE)).toBe('code');
    expect(phoneInText('Tel: 123 456 789', PHONE)).toBe('same');
    expect(phoneInText({ pl: 'Tel: +48 123 456 789', en: 'Call 987-654-321' }, PHONE)).toBe('other');
    expect(phoneInText('Tel: 987 654 321', 'https://site.pl')).toBe('same');
    for (const s of [undefined, '', '24/7', '06:00 - 23:00', '24.12 - 31.12.2026', '280 Hz']) expect(phoneInText(s, PHONE)).toBe('none');
  });

  it('notices a half-deleted code', () => {
    expect(['{phone', { pl: 'ok', en: 'phone}' }, '{telefon}'].map(hasBrokenCode)).toEqual([true, true, true]);
    expect([undefined, '{phone}', '{name}, {address}'].map(hasBrokenCode)).toEqual([false, false, false]);
  });

  it('writes the number of the button into every language', () => {
    expect(putPhone({ pl: 'Tel: {phone}', en: 'Call 987-654-321 now', ru: 'x' }, PHONE)).toEqual({ pl: 'Tel: +48 123 456 789', en: 'Call +48 123 456 789 now', ru: 'x' });
    expect(putPhone('{phone}', PHONE)).toBe('+48 123 456 789');
    const long = `${'a'.repeat(SUBTITLE_LEN - 7)}{phone}`;
    expect(putPhone(long, PHONE)).toBe(long);
  });
});

describe('games and highlights', () => {
  const games: LocalizedText[] = ['CS2', { pl: 'Szachy', en: 'Chess' }, 'Dota 2'];

  it('adds new names to the end and skips the ones already there', () => {
    const res = addNames(games, ['  Rust ', 'cs2', 'CHESS', 'rust', '', 'Tom\u2122  Game\u00ae'], GAMES_LIMIT);
    expect(res).toEqual({ next: [...games, 'Rust', 'Tom Game'], added: ['Rust', 'Tom Game'], twin: 'cs2', left: [] });
    expect(res.next[1]).toBe(games[1]);
    expect(games).toHaveLength(3);
  });

  it('knows the long Steam names of the same game', () => {
    expect(findTwin(games, 'Counter-Strike 2')).toBe(0);
    expect(findTwin(['PUBG'], 'PUBG: BATTLEGROUNDS')).toBe(0);
    expect(findTwin(['LoL'], 'League of Legends')).toBe(0);
    expect(findTwin(games, 'dota2')).toBe(2);
    expect(findTwin(games, 'Dota 2', 2)).toBe(-1);
    expect(findTwin(games, 'constructor')).toBe(-1);
    expect(findTwin(['', '!!'], '')).toBe(-1);
  });

  it('reads several games typed at once', () => {
    expect(splitNames('CS2, Dota 2;Rust,, ').map((s) => s.trim())).toEqual(['CS2', 'Dota 2', 'Rust']);
    expect(splitNames('Warhammer 40,000: Darktide')).toEqual(['Warhammer 40,000: Darktide']);
  });

  it('stops at the limit of the website and says what did not fit', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Game ${i}`);
    const res = addNames([], many, GAMES_LIMIT);
    expect(res.next).toHaveLength(30);
    expect(res.left).toHaveLength(10);
    expect(sanitizeSiteContent(content({ games: res.next }))?.games).toEqual(res.next);
    const facts = addNames([], many, HIGHLIGHTS_LIMIT);
    expect(facts.next).toHaveLength(12);
    expect(sanitizeSiteContent(content({ highlights: facts.next }))?.highlights).toEqual(facts.next);
  });

  it('the limits are the ones of the sanitizer', () => {
    const over = 'x'.repeat(500);
    const clean = sanitizeSiteContent(content({ games: Array(99).fill(over), highlights: Array(99).fill(over), booking: { url: '', title: over, subtitle: over } }))!;
    expect([clean.games!.length, String(clean.games![0]).length]).toEqual([GAMES_LIMIT.max, GAMES_LIMIT.len]);
    expect([clean.highlights!.length, String(clean.highlights![0]).length]).toEqual([HIGHLIGHTS_LIMIT.max, HIGHLIGHTS_LIMIT.len]);
    expect([clean.booking!.title, clean.booking!.subtitle].map((s) => String(s).length)).toEqual([TITLE_LEN, SUBTITLE_LEN]);
  });

  it('a long name is cut like the sanitizer does, popular games have no twins', () => {
    const next = addNames([], [`${'a'.repeat(59)} b`, ...POPULAR_GAMES], GAMES_LIMIT).next;
    expect(next).toHaveLength(POPULAR_GAMES.length + 1);
    expect(sanitizeSiteContent(content({ games: next }))?.games).toEqual(next);
  });

  it('a shared text gets translations only on request, under the language it is written in', () => {
    const uk = '\u041a\u0440\u0456\u0441\u043b\u0430';
    expect(startTranslation('Fotele')).toEqual({ pl: 'Fotele' });
    expect(startTranslation(uk)).toEqual({ uk });
    expect([hasCyrillic(uk), hasCyrillic('RTX'), hasCyrillic({ uk })]).toEqual([true, false, false]);
  });
});
