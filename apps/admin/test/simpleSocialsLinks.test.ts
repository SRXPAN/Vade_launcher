import { describe, expect, it } from 'vitest';
import { defaultSiteContent, sanitizeSiteContent, type SiteContent, type SiteContentLink, type SiteContentSocialNetwork } from '@vade/protocol';
import {
  addLink,
  cleanTitle,
  iconMismatch,
  isPost,
  keepPolish,
  linkIcon,
  linkState,
  moveSocial,
  networkOf,
  readPhone,
  readSocial,
  readTarget,
  showUrl,
  socialsOf,
  socialText,
  staleButton,
  writeSocial,
  writeTarget,
} from '../src/renderer/siteContent/simple/socialsLinksModel';

const content = (over: Partial<SiteContent> = {}): SiteContent => ({
  ...defaultSiteContent(),
  socials: [
    { network: 'instagram', url: 'https://www.instagram.com/myclub/' },
    { network: 'telegram', url: 'https://t.me/myclub' },
    { network: 'telegram', url: 'https://t.me/myclub_chat' },
    { network: 'tiktok', url: 'https://t.me/myclub' },
  ],
  links: [
    { id: 'instagram', type: 'social', icon: 'instagram', color: '#ff0000', url: 'https://www.instagram.com/oldclub/', title: 'Instagram', subtitle: { pl: 'a', uk: 'b' } },
    { id: 'link-3', icon: 'trophy', url: 'https://t.me/myclub', title: { pl: 'Turnieje' } },
  ],
  ...over,
});
const url = (n: SiteContentSocialNetwork, text: string) => readSocial(n, text).url;
const issue = (n: SiteContentSocialNetwork, text: string) => readSocial(n, text).issue;

describe('simple editor of social networks and link buttons', () => {
  it('builds the link of each network from a name or a number', () => {
    expect(url('instagram', ' @my.club ')).toBe('https://www.instagram.com/my.club/');
    expect(url('tiktok', '@myclub')).toBe('https://www.tiktok.com/@myclub');
    expect(url('telegram', 'myclub')).toBe('https://t.me/myclub');
    expect(url('youtube', 'myclub')).toBe('https://www.youtube.com/@myclub');
    expect(url('facebook', 'my.club')).toBe('https://www.facebook.com/my.club');
    expect(url('x', 'myclub')).toBe('https://x.com/myclub');
    expect(url('whatsapp', '600 000 000')).toBe('https://wa.me/48600000000');
    expect(url('viber', '+380 00 000 00 00')).toBe('https://viber.me/380000000000');
    expect(url('discord', 'discord.gg/AbC123')).toBe('https://discord.gg/AbC123');
    expect(url('discord', 'https://discord.com/invite/AbC123')).toBe('https://discord.com/invite/AbC123');
  });

  it('reads pasted links with the usual slips', () => {
    for (const text of ['www.instagram.com/myclub/', 'http://www.instagram.com/myclub/', 'htps//www.instagram,com/myclub/', 'https://https://www.instagram.com/myclub/', 'Look: https://www.instagram.com/myclub/?igsh=abc&utm_source=qr'])
      expect(url('instagram', text), text).toBe('https://www.instagram.com/myclub/');
    expect(url('facebook', 'facebook.com/profile.php?id=100')).toBe('https://facebook.com/profile.php?id=100');
    expect(url('telegram', 'https://t.me/+AbC')).toBe('https://t.me/+AbC');
  });

  it('explains what is wrong instead of writing it', () => {
    expect(issue('instagram', '  ')).toBe('empty');
    expect(issue('instagram', 'My Club')).toBe('name');
    expect(issue('instagram', '\u043a\u043b\u0443\u0431')).toBe('name');
    expect(issue('instagram', '600000000')).toBe('name');
    expect(issue('instagram', 'instagram.com')).toBe('noName');
    expect(issue('instagram', 'https://linktr.ee/myclub')).toBe('foreign');
    expect(issue('telegram', 'https://web.telegram.org/k/#@myclub')).toBe('foreign');
    expect(issue('discord', 'My Club')).toBe('invite');
    expect(issue('discord', 'https://discord.com/channels/1/2')).toBe('invite');
    expect(issue('whatsapp', 'myclub')).toBe('phone');
    expect(issue('x', 'https://x.com/' + 'a'.repeat(600))).toBe('long');
  });

  it('recognises a link of another network', () => {
    expect(readSocial('tiktok', 't.me/myclub')).toEqual({ issue: 'other', other: 'telegram', url: 'https://t.me/myclub' });
    expect(readSocial('instagram', 'https://youtu.be/abc')).toMatchObject({ issue: 'other', other: 'youtube' });
    expect(issue('instagram', 'https://discord.com/channels/1/2')).toBe('foreign'); // not worth moving
    expect(networkOf('https://netflix.com/')).toBeNull();
    expect(networkOf('https://twitter.com/a')).toBe('x');
    expect(networkOf('https://')).toBeNull();
  });

  it('checks phone numbers', () => {
    expect(readPhone('+48 600-000-000')).toEqual({ digits: '48600000000' });
    expect(readPhone('0048 600 000 000')).toEqual({ digits: '48600000000' });
    expect(['+48 600 000 00', '48 600 000 0000', '60000000'].map((p) => readPhone(p).issue)).toEqual(['digits', 'digits', 'digits']);
    expect(['067 000 00 00', '6700000000'].map((p) => readPhone(p).issue)).toEqual(['code', 'code']);
  });

  it('reads where a button leads', () => {
    expect(readTarget('www.example.com/menu')).toEqual({ url: 'https://www.example.com/menu' });
    expect(readTarget('http://example.com')).toEqual({ url: 'https://example.com/' });
    expect(readTarget('600 000 000')).toEqual({ url: 'tel:+48600000000' });
    expect(readTarget('tel:+48600000000')).toEqual({ url: 'tel:+48600000000' });
    expect(['', 'club@example.com', 'menu', 'www.menu', 'bar menu', 'https://', 'javascript:alert(1)', '600 000'].map((s) => readTarget(s).issue)).toEqual(['empty', 'email', 'link', 'link', 'link', 'link', 'link', 'digits']);
  });

  it('shows links the way people read them, and reads its own text back', () => {
    expect(showUrl('https://www.instagram.com/myclub/')).toBe('instagram.com/myclub');
    expect(showUrl('tel:+48600000000')).toBe('+48 600 000 000');
    expect(showUrl('https://')).toBe('');
    const saved: Array<[SiteContentSocialNetwork, string, string]> = [
      ['instagram', 'https://www.instagram.com/myclub/', 'myclub'],
      ['tiktok', 'https://www.tiktok.com/@myclub', 'myclub'],
      ['youtube', 'https://www.youtube.com/myclub', 'youtube.com/myclub'],
      ['telegram', 'https://t.me/+AbC', 't.me/+AbC'],
      ['whatsapp', 'https://wa.me/48600000000', '+48 600 000 000'],
      ['tiktok', 'https://t.me/myclub', 't.me/myclub'],
    ];
    for (const [n, link, text] of saved) expect(socialText(n, link)).toBe(text);
    expect(url('whatsapp', '+48 600 000 000')).toBe('https://wa.me/48600000000');
    expect(isPost('https://www.instagram.com/reel/abc/')).toBe(true);
    expect(isPost('https://www.instagram.com/myclub/')).toBe(false);
  });

  it('writes one entry and keeps the others, also of the same or an unknown network', () => {
    const odd = { network: 'myspace', url: 'https://example.com/a' } as never;
    const c = content({ socials: [odd, ...content().socials!] });
    writeSocial(c, 'telegram', 1, 'https://t.me/new_chat');
    writeSocial(c, 'youtube', 0, 'https://www.youtube.com/@myclub');
    writeSocial(c, 'instagram', 0, null);
    writeSocial(c, 'viber', 0, null);
    expect(c.socials!.map((s) => s.url)).toEqual(['https://example.com/a', 'https://t.me/myclub', 'https://t.me/new_chat', 'https://t.me/myclub', 'https://www.youtube.com/@myclub']);
    expect(c.socials![0]).toBe(odd);
    const none = content({ socials: undefined });
    writeSocial(none, 'x', 0, 'https://x.com/myclub');
    expect(none.socials).toEqual([{ network: 'x', url: 'https://x.com/myclub' }]);
    const full = content({ socials: Array.from({ length: 16 }, () => ({ network: 'x' as const, url: 'https://x.com/a' })) });
    writeSocial(full, 'viber', 0, 'https://viber.me/48600000000');
    expect(full.socials).toHaveLength(16);
  });

  it('moves a link to the tile it belongs to', () => {
    const saved = content();
    moveSocial(saved, 'https://t.me/myclub', 'telegram', { network: 'tiktok', nth: 0 }); // already there: no double
    expect(saved.socials!.map((s) => s.network)).toEqual(['instagram', 'telegram', 'telegram']);
    const alone = content({ socials: [{ network: 'tiktok', url: 'https://t.me/myclub' }, { network: 'x', url: 'https://x.com/a' }] });
    moveSocial(alone, 'https://t.me/myclub', 'telegram', { network: 'tiktok', nth: 0 });
    expect(alone.socials).toEqual([{ network: 'telegram', url: 'https://t.me/myclub' }, { network: 'x', url: 'https://x.com/a' }]);
    const pasted = content();
    moveSocial(pasted, 'https://www.youtube.com/@myclub', 'youtube');
    expect(socialsOf(pasted, 'youtube')).toHaveLength(1);
    expect(pasted.socials).toHaveLength(5);
    moveSocial(pasted, 'https://www.instagram.com/newclub/', 'instagram'); // the tile says that it will be replaced
    expect(socialsOf(pasted, 'instagram').map((s) => s.url)).toEqual(['https://www.instagram.com/newclub/']);
  });

  it('notices buttons that disagree with their picture or with the tile', () => {
    const c = content();
    expect(staleButton(c, 'instagram')).toBe(0);
    expect(staleButton(c, 'telegram')).toBe(-1);
    expect(staleButton(c, 'tiktok')).toBe(-1);
    expect(iconMismatch({ icon: 'discord', url: 'https://t.me/myclub' })).toEqual({ icon: 'discord', opens: 'telegram' });
    expect(iconMismatch({ icon: 'trophy', url: 'https://t.me/myclub' })).toBeNull();
  });

  it('changes where a button leads and nothing else', () => {
    const link: SiteContentLink = { ...content().links![0] };
    writeTarget(link, 'https://example.com/');
    expect(link).toEqual({ ...content().links![0], url: 'https://example.com/' });
    writeTarget(link, 'tel:+48600000000');
    expect([link.type, linkState(link)]).toEqual(['phone', 'ok']);
    writeTarget(link, 'https://example.com/');
    expect(link.type).toBe('link');
    expect(linkState({ type: 'phone', url: '' })).toBe('club');
    expect(linkState({ url: 'https://' })).toBe('none');
    expect(linkState({ url: 'tel:+48600000000' })).toBe('none');
  });

  it('keeps a shared title shared and leaves empty languages out', () => {
    expect(cleanTitle('Instagram', { pl: 'N', uk: '', en: '', ru: '' })).toBe('N');
    expect(cleanTitle(undefined, { pl: 'Menu', uk: '', en: ' ', ru: '' })).toEqual({ pl: 'Menu' });
    expect(cleanTitle({ pl: 'A', uk: 'B' }, { pl: '', uk: 'B', en: '', ru: '' })).toEqual({ uk: 'B' });
    expect(keepPolish({ pl: 'A', uk: 'B' }, { uk: 'C' })).toEqual({ pl: 'A', uk: 'C' });
    expect(keepPolish({ pl: 'A' }, { pl: 'D' })).toBeNull();
    expect(keepPolish('A', 'B')).toBeNull();
  });

  it('adds only a finished button, with a free id and a fitting picture', () => {
    const c = content();
    expect(addLink(c, { url: '' })).toBe(false);
    expect(addLink(c, { url: 'https://example.com/' })).toBe(false);
    expect(addLink(c, { url: 'https://', title: 'Menu' })).toBe(false);
    expect(addLink(c, { url: 'https://discord.gg/abc', title: { pl: 'Discord' } })).toBe(true);
    expect(c.links![2]).toEqual({ id: 'link-4', type: 'link', icon: 'discord', url: 'https://discord.gg/abc', title: { pl: 'Discord' } });
    addLink(c, { type: 'phone', url: 'tel:+48600000000', title: { pl: 'Telefon' } });
    expect(c.links![3]).toMatchObject({ type: 'phone', icon: 'phone' });
    expect(linkIcon({ url: '' })).toBe('link');
    expect(new Set(c.links!.map((l) => l.id)).size).toBe(4);
  });

  it('everything it writes is saved unchanged', () => {
    const c = content();
    const typed: Array<[SiteContentSocialNetwork, string]> = [['instagram', 'myclub'], ['tiktok', 'myclub'], ['telegram', 'http://t.me/myclub'], ['discord', 'discord.gg/abc'], ['youtube', 'myclub'], ['facebook', 'myclub'], ['whatsapp', '600000000'], ['viber', '600000000'], ['x', 'myclub']];
    for (const [n, text] of typed) writeSocial(c, n, 0, url(n, text)!);
    writeTarget(c.links![1], readTarget('600000000').url!);
    addLink(c, { url: readTarget('www.example.com/\u043c\u0435\u043d\u044e').url!, title: cleanTitle(undefined, { pl: 'Menu', uk: '' }) });
    const saved = sanitizeSiteContent(c);
    expect(saved?.socials).toEqual(c.socials);
    expect(saved?.links).toEqual(c.links);
    expect(c.socials).toHaveLength(10);
  });
});
