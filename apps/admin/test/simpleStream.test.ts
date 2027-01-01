import { describe, expect, it } from 'vitest';
import { defaultSiteContent, sanitizeSiteContent, type SiteContent } from '@vade/protocol';
import { clubTime, hasTitle, patchStream, readStreamLink, readyTitle, streamState, timeLeft } from '../src/renderer/siteContent/simple/streamModel';

const ID = 'abcDEF12_-3';
const watch = `https://www.youtube.com/watch?v=${ID}`;
const twitch = { state: 'ok', site: 'twitch', name: 'club_test', url: 'https://www.twitch.tv/club_test' };
const youtube = { state: 'ok', site: 'youtube', name: ID, url: watch };

describe('simple stream editor', () => {
  it('recognises a Twitch channel however it was pasted', () => {
    for (const text of [
      'https://www.twitch.tv/club_test',
      'twitch.tv/club_test',
      ' http://m.twitch.tv/club_test/?utm=1 ',
      'https//twitch.tv/club_test',
      'Watch us: https://twitch.tv/club_test!',
      'https://player.twitch.tv/?channel=club_test&parent=example.com',
      '\u200bhttps://twitch.tv/club_test\n',
    ])
      expect(readStreamLink(text), text).toEqual(twitch);
  });

  it('recognises a YouTube stream however it was pasted', () => {
    for (const text of [watch, `youtu.be/${ID}?si=x`, `http://youtube.com/live/${ID}?feature=share`, `https://m.youtube.com/watch?app=m&v=${ID}`, `<iframe src="https://www.youtube.com/embed/${ID}" title="x"></iframe>`])
      expect(readStreamLink(text), text).toEqual(youtube);
    expect(readStreamLink('youtube.com/@club.test/live')).toEqual({ state: 'ok', site: 'youtubeLive', name: '@club.test', url: 'https://www.youtube.com/@club.test/live' });
    expect(readStreamLink('youtube.com/@%zz/live')).toMatchObject({ state: 'ok', name: '@%zz' });
  });

  it('explains a link that is not a stream and offers the right one', () => {
    const bad = (text: string) => readStreamLink(text);
    const fix = twitch.url;
    expect(bad('https://www.twitch.tv/club_test/about')).toEqual({ state: 'bad', why: 'profile', fix });
    expect(bad('https://dashboard.twitch.tv/u/club_test/stream-manager')).toEqual({ state: 'bad', why: 'profile', fix });
    expect(bad('twitch.tv/popout/club_test/chat')).toEqual({ state: 'bad', why: 'profile', fix });
    expect(bad('twitch.tv/club_test/clip/Abc')).toEqual({ state: 'bad', why: 'recording', fix });
    expect(bad('twitch.tv/videos/123')).toEqual({ state: 'bad', why: 'recording' });
    expect(bad('clips.twitch.tv/Abc')).toEqual({ state: 'bad', why: 'recording' });
    expect(['twitch.tv', 'twitch.tv/', 'twitch.tv/directory', 'https://twitch.tv/bad-name'].map(bad)).toEqual(Array(4).fill({ state: 'bad', why: 'noChannel' }));
    expect(bad('https://youtube.com/@club/videos')).toEqual({ state: 'bad', why: 'profile', fix: 'https://www.youtube.com/@club/live' });
    expect(bad('youtube.com/channel/UCtest')).toEqual({ state: 'bad', why: 'profile', fix: 'https://www.youtube.com/channel/UCtest/live' });
    expect(bad(`https://studio.youtube.com/video/${ID}/livestreaming`)).toEqual({ state: 'bad', why: 'profile', fix: watch });
    expect(bad(`youtube.com/shorts/${ID}`)).toEqual({ state: 'bad', why: 'recording' });
    expect(['youtube.com', 'youtube.com/watch?v=abc', 'youtu.be/'].map(bad)).toEqual(Array(3).fill({ state: 'bad', why: 'noVideo' }));
  });

  it('every offered fix is a link that works', () => {
    for (const text of ['twitch.tv/club_test/about', 'youtube.com/@club', `studio.youtube.com/video/${ID}`]) {
      const link = readStreamLink(text);
      expect(link.state === 'bad' && readStreamLink(link.fix ?? '').state).toBe('ok');
    }
  });

  it('tells an empty field, a word and another website apart', () => {
    expect(['', '  ', '\u200b'].map((s) => readStreamLink(s).state)).toEqual(Array(3).fill('empty'));
    expect(['club_test', 'my stream', 'https://', 'javascript:alert(1)'].map(readStreamLink)).toEqual(Array(4).fill({ state: 'bad', why: 'notLink' }));
    expect(['https://example.com/live', 'example.com', 'nottwitch.tv/x', 'https://twitch.tv.example.com/x'].map(readStreamLink)).toEqual(Array(4).fill({ state: 'bad', why: 'otherSite' }));
  });

  it('is on air by the same rule as the website', () => {
    const now = Date.parse('2030-01-10T20:00:00Z');
    const s = { active: true, url: watch, autoOffAt: '2030-01-10T22:15:00.000Z' };
    expect(streamState(s, now)).toEqual({ onAir: true, offAt: Date.parse(s.autoOffAt) });
    expect(streamState(s, Date.parse(s.autoOffAt)).onAir).toBe(false);
    expect(streamState({ ...s, autoOffAt: null }, now)).toEqual({ onAir: true, offAt: null });
    expect(streamState({ ...s, active: false }, now).onAir).toBe(false);
    expect(streamState({ ...s, url: '' }, now).onAir).toBe(false);
    expect(streamState(undefined, now)).toEqual({ onAir: false, offAt: null });
  });

  it('counts the time left and shows the club clock', () => {
    expect(timeLeft(135 * 60_000, 0)).toEqual({ h: 2, m: 15 });
    expect(timeLeft(1000, 0)).toEqual({ h: 0, m: 1 });
    expect(timeLeft(0, 1000)).toEqual({ h: 0, m: 0 });
    expect(clubTime(Date.parse('2030-01-10T22:40:00Z'))).toBe('23:40');
    expect(clubTime(Date.parse('2030-07-10T22:00:00Z'))).toBe('00:00');
  });

  it('changes only what was edited and survives saving unchanged', () => {
    const c: SiteContent = {
      ...defaultSiteContent(),
      liveStream: { active: true, url: watch, autoOffAt: '2030-01-10T22:15:00.000Z', text: { pl: 'A', ru: 'R' }, subtitle: 'S' },
    };
    patchStream(c, { url: twitch.url });
    expect(c.liveStream).toEqual({ active: true, url: twitch.url, autoOffAt: '2030-01-10T22:15:00.000Z', text: { pl: 'A', ru: 'R' }, subtitle: 'S' });
    expect(sanitizeSiteContent(c)?.liveStream).toEqual(c.liveStream);

    const empty = defaultSiteContent();
    delete empty.liveStream;
    expect(hasTitle(empty.liveStream)).toBe(false);
    patchStream(empty, { text: readyTitle() });
    expect(hasTitle(empty.liveStream)).toBe(true);
    expect(empty.liveStream).toMatchObject({ active: false, url: '', autoOffAt: null });
    patchStream(empty, { url: 'https://www.youtube.com/@club/live' });
    expect(sanitizeSiteContent(empty)?.liveStream).toEqual(empty.liveStream);
  });
});
