import { describe, expect, it } from 'vitest';
import { defaultSiteContent, defaultTvConfig, type MediaItem, type SiteContent, type TvDisplayConfig, type TvQrCard, type TvSlide } from '@vade/protocol';
import { collectMediaUsage } from '../src/shared/mediaUsage';
import {
  matchesMediaFilter,
  mediaBytesAfterDelete,
  mediaFilterCounts,
  mediaScreens,
  mediaStorageSplit,
  mediaUseRows,
  mediaUseStatus,
  summarizeMediaUse,
} from '../src/renderer/viz/mediaPlan';

const K_BANNER = 'aaaaaaaaaaaaaaaaaaaaaaaa.webp';
const K_OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb.webp';
const K_QR = 'cccccccccccccccccccccccc.png';
const K_GALLERY = 'dddddddddddddddddddddddd.jpg';
const K_FREE = 'eeeeeeeeeeeeeeeeeeeeeeee.png';
const K_OFF = 'ffffffffffffffffffffffff.webp';
const K_PUBLISHED = '111111111111111111111111.mp4';

const slide = (id: string, key: string, extra: Partial<TvSlide> = {}): TvSlide => ({
  id,
  enabled: true,
  mode: 'image_only',
  imageDataUrl: `/media/${key}`,
  ...extra,
});

const card = (id: string, extra: Partial<TvQrCard> = {}): TvQrCard => ({
  id,
  enabled: true,
  label: id,
  qrSource: 'upload',
  bgType: 'color',
  bgColor: '#000000',
  ...extra,
});

function tvConfig(): TvDisplayConfig {
  return {
    ...defaultTvConfig(),
    slides: [
      slide('s1', K_OTHER),
      slide('s2', K_BANNER, { title: 'Night pack' }),
      slide('s3', K_OTHER),
      slide('s4', K_OFF, { enabled: false }),
    ],
    qrCards: [card('q1', { qrImageDataUrl: `/media/${K_QR}` }), card('q2', { enabled: false }), card('q3', { bgType: 'image', bgImageDataUrl: `/media/${K_QR}` })],
    scenes: [
      { id: 'main', name: 'Main', type: 'map_promo' },
      { id: 'prices', name: 'Prices', type: 'prices' },
    ],
    screens: [
      { id: 'tv1', name: 'Bar', sceneId: 'main' },
      { id: 'tv2', name: '', sceneId: 'main' },
      { id: 'tv3', name: 'Kiosk', sceneId: 'prices' },
    ],
  };
}

function site(): SiteContent {
  return {
    ...defaultSiteContent(),
    gallery: [{ src: `/media/${K_OTHER}` }, { src: `/media/${K_GALLERY}`, caption: { uk: 'Hall' } }, { src: `/media/${K_OTHER}` }],
  };
}

const item = (key: string, size: number, kind: MediaItem['kind'] = 'image'): MediaItem => ({
  key,
  url: `/media/${key}`,
  contentType: kind === 'video' ? 'video/mp4' : 'image/webp',
  kind,
  size,
  uploadedAt: '2026-12-01T10:00:00.000Z',
});

describe('media visual v2: status, filters, storage', () => {
  const usage = collectMediaUsage(tvConfig(), site());
  const used = new Set([K_BANNER, K_QR, K_GALLERY, K_OTHER, K_OFF, K_PUBLISHED]);

  it('classifies files exactly like the delete guard (anything not provably unused counts as used)', () => {
    expect(mediaUseStatus(K_BANNER, usage, used)).toBe('shown');
    expect(mediaUseStatus(K_PUBLISHED, usage, used)).toBe('published');
    expect(mediaUseStatus(K_FREE, usage, used)).toBe('unused');
    expect(mediaUseStatus(K_FREE, usage, null)).toBe('unknown');
    // Local use wins even when the published configs are unknown.
    expect(mediaUseStatus(K_BANNER, usage, null)).toBe('shown');
  });

  it('counts the filter chips and splits the library bytes', () => {
    const items = [item(K_BANNER, 1000), item(K_PUBLISHED, 5000, 'video'), item(K_FREE, 300), item(K_GALLERY, 700)];
    const statusOf = (k: string) => mediaUseStatus(k, usage, used);
    expect(mediaFilterCounts(items, statusOf)).toEqual({ all: 4, shown: 3, unused: 1, image: 3, video: 1 });
    expect(matchesMediaFilter(items[2], 'unused', 'unused')).toBe(true);
    expect(matchesMediaFilter(items[2], 'unknown', 'unused')).toBe(false);
    expect(matchesMediaFilter(items[2], 'unknown', 'shown')).toBe(false);

    const split = mediaStorageSplit(items, statusOf);
    expect(split).toEqual({ totalBytes: 7000, shownBytes: 6700, unusedBytes: 300, unusedCount: 1, unknownBytes: 0 });
    expect(mediaBytesAfterDelete(split.totalBytes, split.unusedBytes)).toBe(6700);
    expect(mediaBytesAfterDelete(100, 500)).toBe(0);

    const unknown = mediaStorageSplit(items, (k) => mediaUseStatus(k, usage, null));
    expect(unknown.unknownBytes).toBe(5300);
    expect(unknown.unusedCount).toBe(0);
  });
});

describe('media visual v2: where the file is used', () => {
  const now = Date.UTC(2026, 11, 7, 12, 0, 0);

  it('names screens like the TV studio and falls back to the default screen', () => {
    expect(mediaScreens(tvConfig()).map((s) => [s.id, s.name, s.number])).toEqual([
      ['tv1', 'Bar', 1],
      ['tv2', '', 2],
      ['tv3', 'Kiosk', 3],
    ]);
    expect(mediaScreens({ screens: [] })).toEqual([{ id: 'default', name: '', number: 1 }]);
  });

  it('lists a banner on every TV that shows it now, with its position in that rotation', () => {
    const rows = mediaUseRows(K_BANNER, tvConfig(), site(), now);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.kind, r.screen?.id, r.position, r.total, r.live, r.label])).toEqual([
      ['slide', 'tv1', 2, 3, true, 'Night pack'],
      ['slide', 'tv2', 2, 3, true, 'Night pack'],
    ]);
    expect(summarizeMediaUse(rows)).toEqual({ live: 2, idle: 0, tv: true, site: false });
  });

  it('keeps a switched-off banner visible as an idle row (nothing changes on screen now)', () => {
    const rows = mediaUseRows(K_OFF, tvConfig(), site(), now);
    expect(rows).toEqual([{ kind: 'slide', index: 4, screen: null, live: false, idle: 'off', position: 0, total: 0 }]);
    expect(summarizeMediaUse(rows)).toEqual({ live: 0, idle: 1, tv: true, site: false });
  });

  it('reports a banner as not on screen when no TV shows banners right now', () => {
    const cfg = { ...tvConfig(), screens: tvConfig().screens.map((s) => ({ ...s, sceneId: 'prices' })) };
    const rows = mediaUseRows(K_BANNER, cfg, site(), now);
    expect(rows.map((r) => [r.live, r.idle, r.index])).toEqual([[false, 'not-now', 2]]);
  });

  it('separates a QR image from a QR card background and counts enabled cards only', () => {
    const rows = mediaUseRows(K_QR, tvConfig(), site(), now);
    // q1 (QR image, uploaded) on both map_promo TVs; q3 (background image) on both too. q2 is off and counted out.
    expect(rows.map((r) => [r.kind, r.index, r.screen?.id, r.position, r.total])).toEqual([
      ['qr', 1, 'tv1', 1, 2],
      ['qr', 1, 'tv2', 1, 2],
      ['qr-bg', 3, 'tv1', 2, 2],
      ['qr-bg', 3, 'tv2', 2, 2],
    ]);
  });

  it('marks a QR file the card does not display (generated QR / colour background) as idle', () => {
    const cfg = tvConfig();
    cfg.qrCards = [card('q1', { qrSource: 'generate', qrText: 'https://x', qrImageDataUrl: `/media/${K_QR}`, bgImageDataUrl: `/media/${K_QR}` })];
    const rows = mediaUseRows(K_QR, cfg, site(), now);
    expect(rows.map((r) => [r.kind, r.live, r.idle])).toEqual([
      ['qr', false, 'unused-part'],
      ['qr-bg', false, 'unused-part'],
    ]);
  });

  it('lists site gallery positions out of the whole gallery', () => {
    const rows = mediaUseRows(K_GALLERY, tvConfig(), site(), now);
    expect(rows).toEqual([{ kind: 'gallery', index: 2, label: 'Hall', screen: null, live: true, position: 2, total: 3 }]);
    expect(summarizeMediaUse(rows)).toEqual({ live: 1, idle: 0, tv: false, site: true });
  });

  it('every place the shared usage map knows about gets at least one row (and unused files none)', () => {
    const cfg = tvConfig();
    const s = site();
    const usage = collectMediaUsage(cfg, s);
    for (const [key, refs] of Object.entries(usage)) {
      expect(mediaUseRows(key, cfg, s, now).length).toBeGreaterThanOrEqual(refs.length);
    }
    expect(mediaUseRows(K_FREE, cfg, s, now)).toEqual([]);
    expect(mediaUseRows('not-a-key', cfg, s, now)).toEqual([]);
  });

  it('a file used by the TV and the website at once gets rows for both', () => {
    const rows = mediaUseRows(K_OTHER, tvConfig(), site(), now);
    expect(rows.filter((r) => r.kind === 'slide')).toHaveLength(4); // banners #1 and #3 on two TVs
    expect(rows.filter((r) => r.kind === 'gallery').map((r) => r.position)).toEqual([1, 3]);
    expect(summarizeMediaUse(rows)).toMatchObject({ live: 6, tv: true, site: true });
  });
});
