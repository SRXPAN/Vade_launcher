import { resolveStreamEmbedUrl, sanitizeTimestampIso, WARSAW_TIMEZONE, type LocalizedText, type SiteContent, type SiteContentLiveStream } from '@vade/protocol';
import { translate } from '../../i18n';
import { resolveLocalized } from '../helpers';

export const STREAM_HOURS = [1, 2, 3, 5, 8] as const;

/** Why a pasted text cannot start a stream. */
export type StreamLinkProblem = 'notLink' | 'otherSite' | 'recording' | 'profile' | 'noChannel' | 'noVideo';

export type StreamLink =
  | { state: 'empty' }
  /** `youtubeLive`: the "/live" address of a channel, which opens whatever it streams now. The TVs cannot play it. */
  | { state: 'ok'; site: 'twitch' | 'youtube' | 'youtubeLive'; name: string; url: string }
  /** `fix`: the link that was most likely meant */
  | { state: 'bad'; why: StreamLinkProblem; fix?: string };

const INVISIBLE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
/** The address inside whatever was pasted: with or without https, a "share" message, an embed code. */
const KNOWN_SITE = /(?<![\w.-])(?:[a-z0-9-]+\.)*(?:twitch\.tv|youtube\.com|youtu\.be)(?![\w.-])(?:[/?#][^\s"'<>]*)?/i;
const TWITCH_NAME = /^[a-z0-9_]{1,32}$/i;
/** Pages of twitch.tv itself: one word after the slash, like a channel */
const TWITCH_PAGES = new Set(['directory', 'videos', 'settings', 'downloads', 'jobs', 'p', 'search', 'subscriptions', 'wallet', 'drops', 'inventory', 'turbo', 'prime', 'login', 'signup', 'dashboard', 'friends', 'following', 'store', 'team', 'embed', 'popout', 'moderator', 'u', 'broadcast']);

const twitchUrl = (name: string) => `https://www.twitch.tv/${name}`;
const isChannel = (name: string | undefined): name is string => !!name && TWITCH_NAME.test(name) && !TWITCH_PAGES.has(name.toLowerCase());

function readTwitch(u: URL): StreamLink {
  const host = u.hostname.toLowerCase();
  const segs = u.pathname.split('/').filter(Boolean);
  if (host === 'clips.twitch.tv' || segs[0] === 'videos') return { state: 'bad', why: 'recording' };
  // the streamer's own pages: dashboard.twitch.tv/u/name/..., twitch.tv/popout/name/chat, twitch.tv/moderator/name
  if (['u', 'popout', 'moderator'].includes(segs[0] ?? '') && isChannel(segs[1])) return { state: 'bad', why: 'profile', fix: twitchUrl(segs[1]) };
  const known = resolveStreamEmbedUrl(u.href);
  const name = known?.canonicalUrl.split('/').pop();
  if (known && isChannel(name)) return { state: 'ok', site: 'twitch', name, url: known.canonicalUrl };
  if (segs.length > 1 && isChannel(segs[0])) {
    return { state: 'bad', why: ['clip', 'video', 'v'].includes(segs[1]) ? 'recording' : 'profile', fix: twitchUrl(segs[0]) };
  }
  return { state: 'bad', why: 'noChannel' };
}

function readYoutube(u: URL): StreamLink {
  const known = resolveStreamEmbedUrl(u.href);
  if (known) return { state: 'ok', site: 'youtube', name: known.canonicalUrl.split('v=')[1], url: known.canonicalUrl };
  const segs = u.pathname.split('/').filter(Boolean);
  if (u.hostname.toLowerCase() === 'studio.youtube.com') {
    const fix = segs[0] === 'video' ? resolveStreamEmbedUrl(`https://youtu.be/${segs[1]}`)?.canonicalUrl : undefined;
    return { state: 'bad', why: 'profile', ...(fix ? { fix } : {}) };
  }
  if (segs[0] === 'shorts' || segs[0] === 'clip') return { state: 'bad', why: 'recording' };
  const page = segs[0]?.startsWith('@') ? segs.slice(0, 1) : ['channel', 'c', 'user'].includes(segs[0]) && segs[1] ? segs.slice(0, 2) : null;
  if (!page) return { state: 'bad', why: 'noVideo' };
  const live = `https://www.youtube.com/${page.join('/')}/live`;
  if (segs[page.length] !== 'live') return { state: 'bad', why: 'profile', fix: live };
  let name = page[page.length - 1];
  try {
    name = decodeURIComponent(name);
  } catch {
    // a broken %-code: show the name as it is written
  }
  return { state: 'ok', site: 'youtubeLive', name, url: live };
}

/** Says what a pasted text is, and gives the tidy https link when a stream can be started with it. */
export function readStreamLink(raw: string): StreamLink {
  const text = raw.replace(INVISIBLE, '').trim();
  if (!text) return { state: 'empty' };
  const found = KNOWN_SITE.exec(text)?.[0].replace(/[.,;:!)]+$/, '');
  if (found) {
    try {
      const u = new URL(`https://${found}`);
      return u.hostname.toLowerCase().endsWith('twitch.tv') ? readTwitch(u) : readYoutube(u);
    } catch {
      return { state: 'bad', why: 'notLink' };
    }
  }
  return { state: 'bad', why: /^(https?:\/\/)?[\w-]+(\.[\w-]+)*\.[a-z]{2,}([/?#:]\S*)?$/i.test(text) ? 'otherSite' : 'notLink' };
}

/** The same rule as on the website: switched on, has a link and the switch-off time has not come. */
export function streamState(stream: SiteContentLiveStream | undefined, nowMs: number): { onAir: boolean; offAt: number | null } {
  const iso = sanitizeTimestampIso(stream?.autoOffAt);
  const offAt = iso ? Date.parse(iso) : null;
  return { onAir: stream?.active === true && !!stream.url && (offAt === null || nowMs < offAt), offAt };
}

/** Time left, rounded up to a minute, so it never says 0 while still on air. */
export function timeLeft(offAt: number, nowMs: number): { h: number; m: number } {
  const min = Math.max(0, Math.ceil((offAt - nowMs) / 60_000));
  return { h: Math.floor(min / 60), m: min % 60 };
}

/** "23:40" on the club's clock */
export const clubTime = (ms: number): string => new Intl.DateTimeFormat('en-GB', { timeZone: WARSAW_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

/** Changes the link or the texts. Only "We are live" and "End the stream" touch `active` and `autoOffAt`. */
export function patchStream(d: SiteContent, patch: Partial<Pick<SiteContentLiveStream, 'url' | 'text' | 'subtitle'>>): void {
  d.liveStream = { ...(d.liveStream ?? { active: false, url: '', autoOffAt: null }), ...patch };
}

export const hasTitle = (stream: SiteContentLiveStream | undefined): boolean => !!resolveLocalized(stream?.text).trim();

/** A ready title for a button that has none. The app itself has no Russian, the website does. */
export const readyTitle = (): LocalizedText => ({
  pl: translate('pl', 'siteset.defaultStreamHeadline'),
  uk: translate('uk', 'siteset.defaultStreamHeadline'),
  en: translate('en', 'siteset.defaultStreamHeadline'),
  ru: '\u041f\u0440\u044f\u043c\u0430\u044f \u0442\u0440\u0430\u043d\u0441\u043b\u044f\u0446\u0438\u044f',
});
