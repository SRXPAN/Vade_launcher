import { afterEach, describe, expect, it } from 'vitest';
import { defaultSiteContent, defaultTvConfig, type AppLanguage, type MediaItem, type SiteContent, type TvDisplayConfig, type TvQrCard, type TvSlide } from '@vade/protocol';
import type { MediaUploadResult } from '../src/shared/api';
import { L, setMessageLanguage } from '../src/shared/l10n';
import { collectMediaUsage } from '../src/shared/mediaUsage';
import { mediaUseRows, mediaUseStatus } from '../src/renderer/viz/mediaPlan';
import { canDelete, givenName, IMAGE_MB, listProblem, placesOf, readUpload, replaceIn, VIDEO_MB, wallOf } from '../src/renderer/simple/mediaModel';

const BANNER = 'aaaaaaaaaaaaaaaaaaaaaaaa.webp';
const OFF = 'bbbbbbbbbbbbbbbbbbbbbbbb.webp';
const QR = 'cccccccccccccccccccccccc.png';
const GALLERY = 'dddddddddddddddddddddddd.jpg';
const FREE = 'eeeeeeeeeeeeeeeeeeeeeeee.png';
const PUBLISHED = '111111111111111111111111.mp4';

const item = (key: string, uploadedAt = '2026-01-10T12:00:00Z'): MediaItem => ({ key, url: `/media/${key}`, contentType: key.endsWith('mp4') ? 'video/mp4' : 'image/png', kind: key.endsWith('mp4') ? 'video' : 'image', size: 1000, uploadedAt });
const slide = (id: string, key: string, over: Partial<TvSlide> = {}): TvSlide => ({ id, enabled: true, mode: 'image_only', imageDataUrl: `/media/${key}`, ...over });
const card: TvQrCard = { id: 'q1', enabled: true, label: 'Wi-Fi', qrSource: 'upload', qrImageDataUrl: `/media/${QR}`, bgType: 'color', bgColor: '#000000' };

const tv: TvDisplayConfig = {
  ...defaultTvConfig(),
  slides: [slide('s1', BANNER, { title: 'Night pack' }), slide('s2', BANNER), slide('s3', OFF, { enabled: false })],
  qrCards: [card],
  scenes: [
    { id: 'main', name: 'Main', type: 'map_promo' },
    { id: 'prices', name: 'Prices', type: 'prices' },
  ],
  screens: [
    { id: 'tv1', name: 'Kiosk', sceneId: 'main' },
    { id: 'tv2', name: 'Bar', sceneId: 'prices' },
  ],
};
const site: SiteContent = { ...defaultSiteContent(), gallery: [{ src: `/media/${GALLERY}`, caption: 'Hall' }, { src: `/media/${BANNER}` }] };

const wall = (items: MediaItem[], used: Set<string> | null) => {
  const usage = collectMediaUsage(tv, site);
  return wallOf(items, (key) => mediaUseStatus(key, usage, used), (key) => mediaUseRows(key, tv, site, Date.parse('2026-01-13T14:00:00Z')));
};
const keys = (files: Array<{ item: MediaItem }>) => files.map((f) => f.item.key);

describe('simple media tab: the wall', () => {
  const checked = wall([item(FREE), item(BANNER, '2026-01-11T12:00:00Z'), item(PUBLISHED, 'nonsense'), item(OFF), item(QR), item(GALLERY)], new Set([PUBLISHED]));
  const file = (key: string) => [...checked.used, ...checked.unused].find((f) => f.item.key === key)!;

  it('keeps used and spare files apart, the newest first', () => {
    expect(keys(checked.used)).toEqual([BANNER, OFF, QR, GALLERY, PUBLISHED]);
    expect(keys(checked.unused)).toEqual([FREE]);
    expect(checked.unknown).toEqual([]);
  });

  it('names every place once', () => {
    expect(placesOf(file(BANNER))).toEqual([{ at: 'tv', screen: { id: 'tv1', name: 'Kiosk', number: 1 } }, { at: 'site' }]);
    expect(placesOf(file(OFF))).toEqual([{ at: 'idle' }]);
    expect(placesOf(file(GALLERY))).toEqual([{ at: 'site' }]);
    expect(placesOf(file(PUBLISHED))).toEqual([{ at: 'published' }]);
    expect(placesOf(file(FREE))).toEqual([{ at: 'nowhere' }]);
  });

  it('takes the name from the banner, the card or the gallery', () => {
    expect([BANNER, QR, GALLERY, FREE].map((key) => givenName(file(key).rows))).toEqual(['Night pack', 'Wi-Fi', 'Hall', null]);
  });

  it('says where to replace a file', () => {
    expect(replaceIn(file(BANNER))).toEqual({ banner: true, qr: false, site: true });
    expect(replaceIn(file(QR))).toEqual({ banner: false, qr: true, site: false });
    expect(replaceIn(file(PUBLISHED))).toEqual({ banner: false, qr: false, site: false });
  });

  it('allows deleting only a file known to be shown nowhere', () => {
    expect(checked.used.some(canDelete)).toBe(false);
    expect(checked.unused.every(canDelete)).toBe(true);
    const unchecked = wall([item(FREE), item(BANNER)], null);
    expect(keys(unchecked.unknown)).toEqual([FREE]);
    expect(keys(unchecked.used)).toEqual([BANNER]);
    expect([...unchecked.unknown, ...unchecked.used, ...unchecked.unused].some(canDelete)).toBe(false);
  });

  it('is empty for an empty library', () => {
    expect(wall([], new Set())).toEqual({ used: [], unknown: [], unused: [] });
  });
});

describe('simple media tab: troubles', () => {
  afterEach(() => setMessageLanguage(() => 'uk'));
  const no = (over: Partial<MediaUploadResult>): MediaUploadResult => ({ ok: false, ms: 1, ...over });

  // The same templates as in main/mediaClient.ts: if one is reworded, its explanation would silently get lost.
  it.each(['uk', 'pl', 'en'] as AppLanguage[])('explains a refused file (%s)', (lang) => {
    setMessageLanguage(() => lang);
    const { refused } = readUpload([
      no({ error: L`Файл перевищує ліміт ${IMAGE_MB} МБ` }),
      no({ error: L`Файл перевищує ліміт ${VIDEO_MB} МБ` }),
      no({ error: L`Файл перевищує максимальний ліміт 30 МБ` }),
      no({ error: L`Непідтримуваний або пошкоджений файл${': cup (1).png'}` }),
      no({ error: L`Непідтримуваний або пошкоджений файл${''}` }),
      no({ error: L`сайт не відповів вчасно` }),
    ]);
    expect(refused.map((r) => [r.kind, r.count, r.names])).toEqual([
      ['imageBig', 1, []],
      ['videoBig', 2, []],
      ['badFile', 2, ['cup (1).png']],
      ['offline', 1, []],
    ]);
  });

  it('keeps the added files, each once, and marks those that were there', () => {
    const { added, refused } = readUpload([{ ok: true, item: item(FREE), ms: 1 }, { ok: true, item: item(FREE), deduplicated: true, ms: 1 }, { ok: true, item: item(QR), deduplicated: true, ms: 1 }, no({ status: 503, error: 'x' }), no({})]);
    expect(added.map((a) => [a.item.key, a.again])).toEqual([[FREE, false], [QR, true]]);
    expect(refused.map((r) => r.kind)).toEqual(['notReady', 'offline']);
    expect(readUpload([])).toEqual({ added: [], refused: [] });
  });

  it('tells a wrong setting from a website that is down', () => {
    expect(listProblem({ code: 'insecure_url' })).toBe('insecure');
    expect([401, 403, 404, 503, 500, undefined].map((status) => listProblem({ status }))).toEqual(['access', 'access', 'access', 'notReady', 'offline', 'offline']);
  });
});
