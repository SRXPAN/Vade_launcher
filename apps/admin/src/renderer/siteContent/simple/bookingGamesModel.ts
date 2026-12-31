import { sanitizeHttpsUrl, type LocalizedText, type SiteContent } from '@vade/protocol';

/** What sanitizeSiteContent keeps: the rest of a longer list or text is cut off on saving. */
export const GAMES_LIMIT = { max: 30, len: 60 } as const;
export const HIGHLIGHTS_LIMIT = { max: 12, len: 80 } as const;
export const TITLE_LEN = 80;
export const SUBTITLE_LEN = 120;

/* ---------- what the button does ---------- */

export type BookingMode = 'call' | 'page';
export type PhoneResult = { kind: 'ok'; url: string; added: boolean } | { kind: 'empty' | 'link' | 'letters' | 'code' | 'short' | 'long' };
export type PageResult = { kind: 'ok'; url: string } | { kind: 'empty' | 'phone' | 'bad' };

const TEL = /^tel:\+?\d{5,20}$/;
const PHONE_FILLER = /[\s()./\-\u00ad\u2010-\u2015\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

export function bookingMode(url: string | undefined): BookingMode | null {
  const clean = (url ?? '').trim();
  if (TEL.test(clean)) return 'call';
  return sanitizeHttpsUrl(clean) ? 'page' : null;
}

/** Reads a number the way people write it. Nine digits without a country code are a Polish number: +48 is added. */
export function parsePhone(text: string): PhoneResult {
  const raw = text.trim().replace(/^tel:/i, '');
  if (/:\/\/|www\.|\.\p{L}{2,}/iu.test(raw)) return { kind: 'link' };
  const clean = raw.replace(PHONE_FILLER, '').replace(/^00/, '+');
  if (!clean) return { kind: 'empty' };
  if (!/^\+?\d*$/.test(clean)) return { kind: 'letters' };
  if (!clean.startsWith('+')) {
    if (clean.length < 9) return { kind: 'short' };
    if (/^[1-9]\d{8}$/.test(clean)) return { kind: 'ok', url: `tel:+48${clean}`, added: true };
    return /^(?:48|380)\d{9}$/.test(clean) ? { kind: 'ok', url: `tel:+${clean}`, added: false } : { kind: 'code' };
  }
  const digits = clean.slice(1);
  if (digits.startsWith('0')) return { kind: 'code' };
  const code = /^(?:48|380)/.exec(digits)?.[0];
  if (digits.length < (code ? code.length + 9 : 9)) return { kind: 'short' };
  if (digits.length > (code ? code.length + 9 : 15)) return { kind: 'long' };
  return { kind: 'ok', url: `tel:${clean}`, added: false };
}

/** "tel:+48512345678" -> "+48 512 345 678" */
export function formatPhone(url: string): string {
  const number = url.trim().replace(/^tel:/i, '');
  const threes = (s: string) => s.match(/\d{1,3}/g)?.join(' ') ?? s;
  const ua = /^\+380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(number);
  if (ua) return `+380 ${ua.slice(1).join(' ')}`;
  const known = /^\+(48|49|44|420|421|370|375|1)(\d+)$/.exec(number);
  if (known) return `+${known[1]} ${threes(known[2])}`;
  return number.startsWith('+') ? number : threes(number);
}

const HOST = /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}[\p{L}\d-]*[\p{L}\d](?::\d+)?$/u;

/** "www.site.pl", "http://site.pl", "htps//site.pl" -> "https://site.pl"; what the sanitizer would drop is "bad". */
export function parsePage(text: string): PageResult {
  const clean = text.trim();
  if (!clean) return { kind: 'empty' };
  if (/^tel:/i.test(clean) || (/^\+?[\d\s()-]{6,}$/.test(clean) && /\d/.test(clean))) return { kind: 'phone' };
  const rest = clean.replace(/^h?t{1,2}ps?[:;]?\/+/i, '');
  const host = rest.split(/[/?#]/, 1)[0];
  const url = `https://${rest}`;
  return HOST.test(host) && !/^www\.[^.]+$/i.test(host) && sanitizeHttpsUrl(url) === url ? { kind: 'ok', url } : { kind: 'bad' };
}

/** "https://www.site.pl/booking?x=1" -> "site.pl" */
export function pageName(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function writeBooking(content: SiteContent, patch: Partial<NonNullable<SiteContent['booking']>>): void {
  const next = { ...(content.booking ?? { url: '' }), ...patch };
  if (next.title === undefined) delete next.title;
  if (next.subtitle === undefined) delete next.subtitle;
  content.booking = next;
}

/* ---------- texts ---------- */

const texts = (v: LocalizedText | undefined): string[] => (typeof v === 'string' ? [v] : Object.values(v ?? {})).filter((s) => typeof s === 'string' && s.trim() !== '');

export const hasText = (v: LocalizedText | undefined): boolean => texts(v).length > 0;

/** Without empty languages: the website shows Polish instead of a missing language, but an empty text as an empty button. */
export function tidyText(v: LocalizedText | undefined): LocalizedText | undefined {
  if (!hasText(v)) return undefined;
  return typeof v === 'string' ? v : Object.fromEntries(Object.entries(v ?? {}).filter(([, s]) => s?.trim()));
}

/** A text shared by all languages stays shared, even when the field was emptied and typed again. */
export const asShared = (v: LocalizedText): string => (typeof v === 'string' ? v : (texts(v)[0] ?? ''));

export const hasCyrillic = (v: LocalizedText): boolean => typeof v === 'string' && /[\u0400-\u04ff]/.test(v);

/** Starts translating a shared text. The other languages stay missing, so the website shows the first one until they are typed. */
export const startTranslation = (text: string): LocalizedText => (hasCyrillic(text) ? { uk: text } : { pl: text });

/** Ready words of a button that has none. */
const READY_TITLE = {
  pl: 'Zarezerwuj PC',
  uk: '\u0417\u0430\u0431\u0440\u043e\u043d\u044e\u0432\u0430\u0442\u0438 \u041f\u041a',
  en: 'Book a PC',
  ru: '\u0417\u0430\u0431\u0440\u043e\u043d\u0438\u0440\u043e\u0432\u0430\u0442\u044c \u041f\u041a',
};
export function fillTitle(content: SiteContent): void {
  if (!hasText(content.booking?.title)) writeBooking(content, { title: { ...READY_TITLE } });
}

/** The website puts the phone from its own contacts here, not the number of the button. */
export const PHONE_CODE = '{phone}';
/** A phone number inside a sentence; hours and dates have fewer digits, dots or colons. */
const NUMBER_IN_TEXT = /\+?\d[\d\s()-]{7,}\d/g;
const digitsOf = (s: string) => s.replace(/\D/g, '');
const sameNumber = (a: string, b: string) => digitsOf(a).slice(-9) === digitsOf(b).slice(-9);

/** `code`: the website fills the phone in. `other`: a number is written there, but not the one the button calls. */
export function phoneInText(text: LocalizedText | undefined, url: string): 'none' | 'code' | 'same' | 'other' {
  const all = texts(text);
  const numbers = all.flatMap((s) => s.match(NUMBER_IN_TEXT) ?? []).filter((n) => digitsOf(n).length >= 9);
  if (bookingMode(url) === 'call' && numbers.some((n) => !sameNumber(n, url))) return 'other';
  if (all.some((s) => s.includes(PHONE_CODE))) return 'code';
  return numbers.length > 0 ? 'same' : 'none';
}

/** A half-deleted "{phone": the website would show it to guests as it is. */
export const hasBrokenCode = (text: LocalizedText | undefined): boolean => texts(text).some((s) => /[{}]/.test(s.replace(/\{(?:phone|address|name)\}/g, '')));

/** Writes the number of the button into the text, in every language; a text that would get too long is left alone. */
export function putPhone(text: LocalizedText, url: string): LocalizedText {
  const phone = formatPhone(url);
  const put = (s: string) => {
    const next = s.replaceAll(PHONE_CODE, phone).replace(NUMBER_IN_TEXT, (n) => (digitsOf(n).length >= 9 ? phone : n));
    return next.length <= SUBTITLE_LEN ? next : s;
  };
  return typeof text === 'string' ? put(text) : Object.fromEntries(Object.entries(text).map(([lang, s]) => [lang, put(s ?? '')]));
}

/* ---------- lists of games and highlights ---------- */

export const POPULAR_GAMES = ['CS2', 'Valorant', 'Dota 2', 'League of Legends', 'Fortnite', 'GTA V', 'PUBG', 'Apex Legends', 'Minecraft', 'Roblox', 'Rocket League', 'Overwatch 2', 'Rust', 'World of Tanks', 'Rainbow Six Siege', 'Marvel Rivals'] as const;

/** Other names of the same game, mostly the long ones from Steam. */
const SAME_GAME: Record<string, string> = {
  counterstrike2: 'cs2',
  counterstrikeglobaloffensive: 'cs2',
  csgo: 'cs2',
  lol: 'leagueoflegends',
  pubgbattlegrounds: 'pubg',
  playerunknownsbattlegrounds: 'pubg',
  gta5: 'gtav',
  grandtheftauto5: 'gtav',
  grandtheftautov: 'gtav',
  grandtheftautovlegacy: 'gtav',
  grandtheftautovenhanced: 'gtav',
  rainbowsixsiegex: 'rainbowsixsiege',
  tomclancysrainbowsixsiege: 'rainbowsixsiege',
  tomclancysrainbowsixsiegex: 'rainbowsixsiege',
};

const nameKey = (s: string): string => {
  const key = s.toLowerCase().replace(/[^\p{L}\p{N}+]/gu, '');
  return (Object.hasOwn(SAME_GAME, key) ? SAME_GAME[key] : key) || s.trim().toLowerCase();
};

/** Where this name is already in the list, in any language; -1 when it is new. */
export function findTwin(items: LocalizedText[], name: LocalizedText, except = -1): number {
  const keys = new Set(texts(name).map(nameKey));
  return items.findIndex((item, i) => i !== except && texts(item).some((s) => keys.has(nameKey(s))));
}

const cleanName = (s: string, len: number) =>
  s
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\u2122\u00ae\u00a9]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, len)
    .trim();

/** "CS2, Dota 2" typed at once are two games; the comma of "Warhammer 40,000" is not a separator. */
export const splitNames = (text: string): string[] => text.split(/[;\n]|,(?!\d)/).filter((s) => s.trim());

/** Adds new names to the end as texts shared by all languages. `twin`: the first name that was already there, `left`: names that did not fit. */
export function addNames(items: LocalizedText[], names: string[], limit: { max: number; len: number }): { next: LocalizedText[]; added: string[]; twin: string | null; left: string[] } {
  const next = [...items];
  const added: string[] = [];
  let twin: string | null = null;
  const left: string[] = [];
  for (const raw of names) {
    const name = cleanName(raw, limit.len);
    if (!name) continue;
    if (findTwin(next, name) >= 0) twin ??= name;
    else if (next.length >= limit.max) left.push(name);
    else {
      next.push(name);
      added.push(name);
    }
  }
  return { next, added, twin, left };
}
