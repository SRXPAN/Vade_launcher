import { describe, expect, it } from 'vitest';
import { defaultTvConfig, resolveScreenState, sanitizeTvConfig, type TvDisplayConfig, type TvSlide } from '@vade/protocol';
import {
  addDays,
  bannerState,
  dayOf,
  dayProblem,
  endAfter,
  endTemporary,
  firstDay,
  freeScreenId,
  isTvChanged,
  lastDay,
  newBanner,
  nextChange,
  picturesFor,
  putBack,
  showOnTv,
  whyThis,
} from '../src/renderer/simple/tvModel';

/** Tuesday 13 January 2026, 15:00 in the club */
const NOW = Date.parse('2026-01-13T14:00:00Z');
const at = (hhmm: string, day = '2026-01-13') => Date.parse(`${day}T${hhmm}:00+01:00`);
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const config = (over: Partial<TvDisplayConfig> = {}): TvDisplayConfig =>
  sanitizeTvConfig({
    ...defaultTvConfig(),
    scenes: [
      { id: 'map', name: 'Map', type: 'map_only' },
      { id: 'prices', name: 'Price list', type: 'prices' },
      { id: 'vip', name: 'VIP', type: 'prices', screens: ['vip'] },
    ],
    screens: [
      { id: 'bar', name: 'Bar', sceneId: 'map' },
      { id: 'vip', name: 'VIP', sceneId: 'vip' },
    ],
    ...over,
  });
const evening = { days: [], from: '18:00', to: '23:00', sceneId: 'prices' };
const shown = (cfg: TvDisplayConfig, id: string, ms = NOW) => resolveScreenState(cfg, id, ms).scene.id;
const pic = (cfg: TvDisplayConfig, id: string, type: string) => picturesFor(cfg, id).find((p) => p.scene.type === type)!;
const slide = (over: Partial<TvSlide> = {}): TvSlide => ({ id: 's1', enabled: true, imageDataUrl: PIXEL, mode: 'image_only', ...over });

describe('simple TV tab: choosing a picture', () => {
  it('offers the everyday pictures, and only the scenes meant for this TV', () => {
    const cfg = config();
    expect(picturesFor(cfg, 'bar').map((p) => [p.scene.type, p.exists])).toEqual([
      ['map_promo', false],
      ['map_only', true],
      ['prices', true],
      ['promo_full', false],
      ['stream', false],
      ['tournament', false],
    ]);
    expect(picturesFor(cfg, 'vip').filter((p) => p.scene.type === 'prices').map((p) => [p.scene.id, p.many])).toEqual([
      ['prices', true],
      ['vip', true],
    ]);
  });

  it('makes a permanent picture and leaves the other TVs alone', () => {
    const saved = config();
    const d = structuredClone(saved);
    showOnTv(d, saved, 'bar', pic(d, 'bar', 'prices'), 'x', null, NOW);
    expect(shown(d, 'bar')).toBe('prices');
    expect(d.screens[0]).toEqual({ id: 'bar', name: 'Bar', sceneId: 'prices' });
    expect(whyThis(d, 'bar', NOW)).toEqual({ kind: 'stay' });
    expect(isTvChanged(d, saved, 'bar')).toBe(true);
    expect(isTvChanged(d, saved, 'vip')).toBe(false);
    expect(sanitizeTvConfig(d)).toEqual(d);
    putBack(d, saved, 'bar');
    expect(d).toEqual(saved);
  });

  it('creates a missing scene once, and forgets the ones only tried out', () => {
    const saved = config();
    const d = structuredClone(saved);
    showOnTv(d, saved, 'bar', pic(d, 'bar', 'promo_full'), 'Banners', null, NOW);
    showOnTv(d, saved, 'bar', pic(d, 'bar', 'map_promo'), 'Map and banners', null, NOW);
    expect(d.scenes.map((s) => s.type)).toEqual(['map_only', 'prices', 'prices', 'map_promo']);
    showOnTv(d, saved, 'vip', pic(d, 'vip', 'map_promo'), 'x', null, NOW);
    expect(d.scenes).toHaveLength(4);
    expect(d.screens[0].sceneId).toBe(d.screens[1].sceneId);
    // Still used by the other TV: undoing one TV must not take the picture away from the other.
    putBack(d, saved, 'bar');
    expect(shown(d, 'vip')).toBe(d.scenes[3].id);
    putBack(d, saved, 'vip');
    expect(d).toEqual(saved);
    expect(saved.scenes).toHaveLength(3);
  });

  it('returns from a temporary picture to the usual one, not to one tried before it', () => {
    const saved = config();
    const d = structuredClone(saved);
    showOnTv(d, saved, 'bar', pic(d, 'bar', 'promo_full'), 'Banners', null, NOW);
    showOnTv(d, saved, 'bar', pic(d, 'bar', 'prices'), 'x', 120, NOW);
    expect(shown(d, 'bar')).toBe('prices');
    expect(whyThis(d, 'bar', NOW)).toMatchObject({ kind: 'timed', at: at('17:00'), scene: { id: 'map' } });
    expect(sanitizeTvConfig(d)).toEqual(d);
    endTemporary(d, 'bar');
    expect(d).toEqual(saved);
  });

  it('makes a record for a TV that only connected so far', () => {
    const saved = config();
    const d = structuredClone(saved);
    showOnTv(d, saved, 'tv-3', pic(d, 'tv-3', 'prices'), 'x', null, NOW);
    expect(d.screens[2]).toEqual({ id: 'tv-3', name: '', sceneId: 'prices' });
    putBack(d, saved, 'tv-3');
    expect(d).toEqual(saved);
  });

  it('keeps the schedule and other saved settings of the TV', () => {
    const saved = config({ schedule: [{ ...evening, screens: ['bar'] }], screens: [{ id: 'bar', name: 'Bar', sceneId: 'map', seasonalTheme: 'snow' }] });
    const d = structuredClone(saved);
    // 19:00: the schedule shows the prices, the worker wants the map now.
    showOnTv(d, saved, 'bar', pic(d, 'bar', 'map_only'), 'x', null, at('19:00'));
    expect(shown(d, 'bar', at('19:00'))).toBe('map');
    expect(d.schedule).toEqual(saved.schedule);
    expect(d.screens[0].seasonalTheme).toBe('snow');
    expect(shown(d, 'bar', at('19:00', '2026-01-14'))).toBe('prices');
  });
});

describe('simple TV tab: why this picture', () => {
  const cfg = config({ schedule: [{ ...evening, screens: ['bar'] }] });

  it('tells what the schedule does now and next', () => {
    expect(whyThis(cfg, 'bar', NOW)).toMatchObject({ kind: 'later', at: at('18:00'), scene: { id: 'prices' } });
    expect(whyThis(cfg, 'bar', at('19:30'))).toMatchObject({ kind: 'rule', at: at('23:00'), scene: { id: 'map' } });
    expect(whyThis(cfg, 'vip', NOW)).toEqual({ kind: 'stay' });
    expect(whyThis(config({ schedule: [{ ...evening, from: '00:00', to: '00:00' }] }), 'bar', NOW)).toEqual({ kind: 'ruled' });
  });

  it('knows a picture put on over the schedule until somebody takes it off', () => {
    const forced = structuredClone(cfg);
    forced.screens[0].override = { sceneId: 'map', until: null };
    expect(whyThis(forced, 'bar', at('19:30'))).toEqual({ kind: 'held' });
  });

  it('ignores a temporary picture whose time is over and an unknown TV', () => {
    const old = structuredClone(cfg);
    old.screens[0].override = { sceneId: 'prices', until: new Date(NOW - 1000).toISOString() };
    expect(whyThis(old, 'bar', NOW).kind).toBe('later');
    expect(nextChange(config(), 'nobody', NOW)).toBeNull();
  });
});

describe('simple TV tab: banners', () => {
  const tvs = [
    { id: 'bar', online: true, withBanners: true },
    { id: 'vip', online: true, withBanners: false },
  ];

  it('counts days in club time, the last day included', () => {
    const today = dayOf(NOW);
    expect(today).toBe('2026-01-13');
    expect(dayOf(Date.parse('2026-01-13T23:30:00Z'))).toBe('2026-01-14');
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(endAfter(today)).toBe('2026-01-13T23:00:00.000Z');
    // The night the clocks go forward
    for (const day of [today, '2026-03-28', '2026-03-29', '2026-10-25']) expect(lastDay({ endAt: endAfter(day) })).toEqual({ day, time: '' });
    expect(lastDay({ endAt: '2026-01-20T18:30' })).toEqual({ day: '2026-01-20', time: '18:30' });
    expect([lastDay({}), lastDay({ endAt: null }), lastDay({ endAt: 'soon' })]).toEqual([null, null, null]);
  });

  it('counts a banner that starts later from its first day', () => {
    expect(firstDay({}, NOW)).toBe('2026-01-13');
    expect(firstDay({ startAt: '2026-01-01T00:00' }, NOW)).toBe('2026-01-13');
    expect(firstDay({ startAt: '2026-02-01T12:00' }, NOW)).toBe('2026-02-01');
  });

  it('explains a wrong day', () => {
    expect(['2026-01-13', '2026-02-01', '2026-01-12', '2026-02-31', '2062-01-20', 'abc', ''].map((d) => dayProblem(d, '2026-01-13'))).toEqual([null, null, 'past', 'bad', 'far', 'bad', 'bad']);
  });

  it('shows a picture of another shape whole, and saves as it is', () => {
    const wide = newBanner([], { dataUrl: PIXEL, width: 1920, height: 1080 });
    const poster = newBanner([wide.id], { dataUrl: PIXEL, width: 800, height: 1200 });
    expect(wide.fit).toBeUndefined();
    expect(poster.fit).toBe('contain');
    expect(poster.id).not.toBe(wide.id);
    const cfg = config({ slides: [wide, { ...poster, endAt: endAfter('2026-01-20'), screens: ['bar'] }] });
    expect(sanitizeTvConfig(cfg)).toEqual(cfg);
    expect(cfg.slides[1]).toMatchObject({ fit: 'contain', endAt: '2026-01-20T23:00:00.000Z', screens: ['bar'] });
  });

  it('says where a banner is seen, or why it is not', () => {
    const say = (s: TvSlide, list = tvs) => bannerState(s, list, NOW);
    expect(say(slide())).toEqual({ state: 'seen', ids: ['bar'] });
    expect(say(slide({ screens: ['vip'] }))).toEqual({ state: 'hidden', ids: ['vip'] });
    expect(say(slide({ enabled: false })).state).toBe('off');
    expect(say(slide({ endAt: '2026-01-13T12:00' })).state).toBe('ended');
    expect(say(slide({ startAt: '2026-01-14T00:00' })).state).toBe('waiting');
    expect(say(slide({ days: [0] })).state).toBe('waiting');
    expect(say(slide({ screens: ['-'] })).state).toBe('nowhere');
    expect(say(slide({ screens: ['gone'] })).state).toBe('nowhere');
    expect(say(slide(), []).state).toBe('nowhere');
    expect(say(slide(), [{ ...tvs[0], online: false }])).toEqual({ state: 'asleep', ids: ['bar'] });
  });
});

describe('simple TV tab: one more TV', () => {
  it('gives an address no other TV uses', () => {
    expect(freeScreenId([])).toBe('default');
    expect(freeScreenId(['default'])).toBe('tv-2');
    expect(freeScreenId(['default', 'tv-3'])).toBe('tv-4');
    expect(freeScreenId(['bar', 'vip'])).toBe('tv-3');
  });
});
