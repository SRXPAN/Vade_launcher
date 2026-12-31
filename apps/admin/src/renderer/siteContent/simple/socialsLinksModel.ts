import { sanitizeHttpsUrl, type LocalizedText, type SiteContent, type SiteContentLang, type SiteContentLink, type SiteContentSocialNetwork } from '@vade/protocol';
import { SOCIAL_NETWORKS } from '../helpers';

type Net = SiteContentSocialNetwork;

/** Limits of the sanitizer: anything over them is cut off on saving. */
export const MAX_SOCIALS = 16;
export const MAX_LINKS = 30;
export const MAX_TITLE = 80;
const MAX_URL = 500;

export type AddressIssue = 'empty' | 'name' | 'noName' | 'foreign' | 'other' | 'invite' | 'phone' | 'code' | 'digits' | 'email' | 'link' | 'long';
export type Address = { url: string; issue?: undefined } | { issue: Exclude<AddressIssue, 'other'>; url?: undefined } | { issue: 'other'; other: Net; url: string };

const HOSTS: Record<Net, string[]> = {
  instagram: ['instagram.com', 'instagr.am', 'ig.me'],
  tiktok: ['tiktok.com'],
  telegram: ['t.me', 'telegram.me', 'telegram.dog'],
  discord: ['discord.gg', 'discord.com', 'discordapp.com'],
  youtube: ['youtube.com', 'youtu.be'],
  facebook: ['facebook.com', 'fb.com', 'fb.me', 'fb.watch', 'm.me'],
  whatsapp: ['wa.me', 'whatsapp.com'],
  viber: ['viber.me', 'viber.com', 'vb.me'],
  x: ['x.com', 'twitter.com'],
};

/** Networks where a page is found by its name. Discord needs an invite link, WhatsApp and Viber a phone number. */
const NAMES: Partial<Record<Net, { re: RegExp; url: (name: string) => string }>> = {
  instagram: { re: /^[\w.]{1,30}$/, url: (n) => `https://www.instagram.com/${n}/` },
  tiktok: { re: /^[\w.]{2,24}$/, url: (n) => `https://www.tiktok.com/@${n}` },
  telegram: { re: /^[a-z]\w{3,31}$/i, url: (n) => `https://t.me/${n}` },
  youtube: { re: /^[\w.-]{3,30}$/, url: (n) => `https://www.youtube.com/@${n}` },
  facebook: { re: /^[a-z\d.]{3,50}$/i, url: (n) => `https://www.facebook.com/${n}` },
  x: { re: /^\w{1,15}$/, url: (n) => `https://x.com/${n}` },
};
const PHONES: Partial<Record<Net, (digits: string) => string>> = {
  whatsapp: (d) => `https://wa.me/${d}`,
  viber: (d) => `https://viber.me/${d}`,
};

export type SocialKind = 'name' | 'phone' | 'invite';
export const socialKind = (network: Net): SocialKind => (PHONES[network] ? 'phone' : NAMES[network] ? 'name' : 'invite');

const INVISIBLE = /[\u0000-\u001f\u007f\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const HOST = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+(?:[a-z]{2,}|xn--[a-z\d-]+)$/;
const SCHEME = /^(?:h*t+ps?(?:[:;]+[\\/]*|[\\/]+))+/i;
const PHONE = /^\+?[\d\s().\u2013-]{5,}$/;
const TEL = /^tel:\+?\d{5,20}$/;
/** Marks added by the "share" buttons; they name the person who shared. */
const TRACKING = /^(?:utm_\w+|igsh|igshid|fbclid|gclid|si|_t|_r|mibextid)$/;

const tidy = (text: string): string => text.replace(INVISIBLE, '').trim();
const hostNetwork = (host: string): Net | null => SOCIAL_NETWORKS.find((n) => HOSTS[n].some((h) => host === h || host.endsWith(`.${h}`))) ?? null;

/** The network a saved link really opens; `null` for any other website. */
export function networkOf(url: string): Net | null {
  return sanitizeHttpsUrl(url) ? hostNetwork(new URL(sanitizeHttpsUrl(url)).hostname) : null;
}

/** "www.site.pl", "http://site.pl", "htps//site,pl" or a message with a link in it -> https://site.pl/ */
function readUrl(text: string): Address {
  const clean = tidy(text);
  if (!clean) return { issue: 'empty' };
  const inMessage = /\s/.test(clean) ? /https?:\/\/\S+/i.exec(clean)?.[0].replace(/[),.;!]+$/, '') : undefined;
  const bare = (inMessage ?? clean).replace(SCHEME, '');
  const cut = bare.search(/[\\/?#]/);
  const host = (cut < 0 ? bare : bare.slice(0, cut)).replace(/,/g, '.').replace(/\.$/, '');
  if (/^[^\s@]+@[^\s@]+$/.test(host)) return { issue: 'email' };
  if (/\s/.test(bare) || /^www\.[^.]+$/i.test(host)) return { issue: 'link' };
  let parsed: URL;
  try {
    parsed = new URL(`https://${host}${cut < 0 ? '' : bare.slice(cut)}`);
  } catch {
    return { issue: 'link' };
  }
  if (!HOST.test(parsed.hostname)) return { issue: 'link' };
  for (const key of [...parsed.searchParams.keys()]) if (TRACKING.test(key)) parsed.searchParams.delete(key);
  const url = parsed.href;
  if (url.length > MAX_URL) return { issue: 'long' };
  return sanitizeHttpsUrl(url) === url ? { url } : { issue: 'link' };
}

/** A phone number with its country code. Nine digits alone are a Polish number. */
export function readPhone(text: string): { digits: string; issue?: undefined } | { issue: 'phone' | 'code' | 'digits' } {
  const clean = tidy(text)
    .replace(/^tel:/i, '')
    .replace(/[\s().\u2013-]/g, '');
  if (!/^\+?\d+$/.test(clean)) return { issue: 'phone' };
  const abroad = /^(?:\+|00)/.test(clean);
  let digits = clean.replace(/^(?:\+|00)/, '');
  if (digits.startsWith('0')) return { issue: 'code' };
  if (!abroad && digits.length === 9) digits = `48${digits}`;
  if (digits.startsWith('48') ? digits.length !== 11 : digits.length < 9 || digits.length > 15) return { issue: 'digits' };
  if (!abroad && digits.length === 10) return { issue: 'code' };
  return { digits };
}

/** What was typed into the tile of a network: a name, a phone number or a pasted link. */
export function readSocial(network: Net, text: string): Address {
  const clean = tidy(text);
  if (!clean) return { issue: 'empty' };
  const isLink = /[\\/]|^www\./i.test(clean) || SCHEME.test(clean) || hostNetwork(clean.toLowerCase()) !== null;
  if (!isLink) {
    const phone = PHONES[network];
    if (phone) {
      const r = readPhone(clean);
      return r.issue ? { issue: r.issue } : { url: phone(r.digits) };
    }
    const byName = NAMES[network];
    if (!byName) return { issue: 'invite' };
    const name = clean.replace(/^@/, '');
    return byName.re.test(name) && !/^\d{7,}$/.test(name) ? { url: byName.url(name) } : { issue: 'name' };
  }
  const link = readUrl(clean);
  if (link.issue) return { issue: link.issue === 'long' ? 'long' : 'foreign' };
  const other = networkOf(link.url);
  if (other && other !== network) return readSocial(other, link.url).issue ? { issue: 'foreign' } : { issue: 'other', other, url: link.url };
  const { hostname, pathname, search } = new URL(link.url);
  if (!other || hostname.startsWith('web.')) return { issue: 'foreign' };
  if (network === 'discord' && !(/(?:^|\.)discord\.gg$/.test(hostname) ? /^\/[^/]/ : /^\/invite\/[^/]/).test(pathname)) return { issue: 'invite' };
  return pathname === '/' && !search ? { issue: 'noName' } : { url: link.url };
}

/** Where a link button leads: a page, or a phone number to call. */
export function readTarget(text: string): Address {
  const clean = tidy(text);
  if (!/^tel:/i.test(clean) && !PHONE.test(clean)) return readUrl(clean);
  const r = readPhone(clean);
  return r.issue ? { issue: r.issue } : { url: `tel:+${r.digits}` };
}

/** An address the way people read it: "instagram.com/myclub", "+48 600 700 800". */
export function showUrl(url: string): string {
  if (TEL.test(url)) return url.slice(4).replace(/^\+?48(\d{3})(\d{3})(\d{3})$/, '+48 $1 $2 $3');
  const short = sanitizeHttpsUrl(url)
    .replace(/^https:\/\/(?:www\.)?/i, '')
    .replace(/\/$/, '');
  try {
    return decodeURI(short);
  } catch {
    return short;
  }
}

/** A saved link as the text of its tile: the name or the number alone when the link is nothing more than that. */
export function socialText(network: Net, url: string): string {
  const shown = showUrl(url);
  const last = shown.slice(shown.lastIndexOf('/') + 1);
  const phone = PHONES[network];
  if (phone && /^\d+$/.test(last) && showUrl(phone(last)) === shown) return showUrl(`tel:+${last}`);
  const byName = NAMES[network];
  const name = last.replace(/^@/, '');
  return byName?.re.test(name) && showUrl(byName.url(name)) === shown ? name : shown;
}

const POST = /^(?:instagram\.com\/(?:p|reels?|tv|stories)\/|tiktok\.com\/.+\/(?:video|photo)\/|youtu\.be\/|youtube\.com\/(?:watch|shorts|live)\b|facebook\.com\/(?:.+\/)?(?:posts|videos|reel|watch|photo)\b|(?:x|twitter)\.com\/.+\/status\/|t\.me\/\w+\/\d)/;
/** One post or video instead of the page of the club. */
export const isPost = (url: string): boolean => POST.test(showUrl(url));

export function socialsOf(content: SiteContent, network: Net): Array<{ index: number; url: string }> {
  return (content.socials ?? []).flatMap((s, index) => (s.network === network ? [{ index, url: s.url }] : []));
}

/** Writes the `nth` entry of a network, adding it when there is none; `null` removes it. Other entries stay as they are. */
export function writeSocial(content: SiteContent, network: Net, nth: number, url: string | null): void {
  const list = content.socials ?? [];
  const at = socialsOf(content, network)[nth]?.index;
  if (at !== undefined) {
    if (url === null) content.socials = list.filter((_, i) => i !== at);
    else list[at].url = url;
  } else if (url !== null && list.length < MAX_SOCIALS) content.socials = [...list, { network, url }];
}

/** Puts a link into the tile it belongs to. `from`: the entry it was saved in by mistake, which goes away. */
export function moveSocial(content: SiteContent, url: string, to: Net, from?: { network: Net; nth: number }): void {
  const there = socialsOf(content, to);
  const source = from && socialsOf(content, from.network)[from.nth];
  if (source && there.length === 0) {
    content.socials![source.index].network = to;
    return;
  }
  if (!there.some((s) => showUrl(s.url) === showUrl(url))) writeSocial(content, to, 0, url);
  if (from) writeSocial(content, from.network, from.nth, null);
}

/** A link button of the same network that opens another page than the tile: usually the old address. */
export function staleButton(content: SiteContent, network: Net): number {
  const urls = socialsOf(content, network).map((s) => s.url);
  if (!urls.length || networkOf(urls[0]) !== network) return -1;
  return (content.links ?? []).findIndex((l) => l.icon === network && networkOf(l.url) === network && !urls.some((u) => showUrl(u) === showUrl(l.url)));
}

/** `club`: a phone button without a number, for which the website puts in the phone of the club. */
export function linkState(link: SiteContentLink): 'ok' | 'club' | 'none' {
  if (sanitizeHttpsUrl(link.url) || (link.type === 'phone' && TEL.test(link.url))) return 'ok';
  return link.type === 'phone' ? 'club' : 'none';
}

/** The website accepts a phone number only in a button of the phone type. */
export function writeTarget(link: SiteContentLink, url: string): void {
  link.url = url;
  if (url.startsWith('tel:')) link.type = 'phone';
  else if (link.type === 'phone') link.type = 'link';
}

export const linkIcon = (link: SiteContentLink): string => link.icon ?? networkOf(link.url) ?? (link.type === 'phone' ? 'phone' : 'link');

/** The picture promises one network and the address opens another. */
export function iconMismatch(link: SiteContentLink): { icon: Net; opens: Net } | null {
  const icon = SOCIAL_NETWORKS.find((n) => n === link.icon);
  const opens = networkOf(link.url);
  return icon && opens && icon !== opens ? { icon, opens } : null;
}

export const hasWords = (v: LocalizedText | undefined): boolean => (typeof v === 'string' ? v : Object.values(v ?? {}).join('')).trim() !== '';

/**
 * A title as typed. Empty languages are left out: the website shows an empty text as it is, and uses Polish only for a
 * language that is not there. A title shared by all languages stays shared after it is emptied and typed again.
 */
export function cleanTitle(before: LocalizedText | undefined, next: LocalizedText): LocalizedText {
  if (typeof next === 'string') return next;
  const filled = Object.entries(next).filter(([, v]) => v?.trim()) as Array<[SiteContentLang, string]>;
  return typeof before === 'string' && before && filled.length === 1 ? filled[0][1] : Object.fromEntries(filled);
}

/** The Polish title returns if it was left empty: the website shows it wherever a translation is missing. */
export function keepPolish(before: LocalizedText | undefined, now: LocalizedText | undefined): LocalizedText | null {
  if (typeof before !== 'object' || typeof now !== 'object' || !before.pl?.trim() || now.pl?.trim() || !hasWords(now)) return null;
  return { ...now, pl: before.pl };
}

/** Adds a finished button: a new id, and the picture that suits the address unless one was picked. */
export function addLink(content: SiteContent, link: SiteContentLink): boolean {
  const list = content.links ?? [];
  if (list.length >= MAX_LINKS || !hasWords(link.title) || linkState(link) !== 'ok') return false;
  const used = new Set(list.map((l) => l.id));
  let n = list.length + 1;
  while (used.has(`link-${n}`)) n++;
  content.links = [...list, { type: 'link', ...link, id: `link-${n}`, icon: linkIcon(link) }];
  return true;
}
