import { describe, expect, it } from 'vitest';
import {
  isSlideForScreen,
  resolveScreenState,
  sanitizePublicTvConfig,
  sanitizeTvConfig,
  slideMediaStyle,
  toPublicTvConfig,
  TV_LIMITS,
} from '../src';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('TV banners per TV, whole-picture fit and zoom out', () => {
  it('keeps the TV list (valid ids, no duplicates) and the fit; zoom goes down to 0.5', () => {
    const clean = sanitizeTvConfig({
      slides: [
        { id: 'a', imageDataUrl: PNG, mode: 'image_only', screens: ['tv-1', 'tv-1', 'bad id!', 7, 'tv-2'], fit: 'contain', zoom: 0.1 },
        { id: 'b', imageDataUrl: PNG, mode: 'image_only', screens: [], fit: 'stretch', zoom: 3 },
      ],
    });
    expect(clean.slides[0]).toMatchObject({ screens: ['tv-1', 'tv-2'], fit: 'contain', zoom: TV_LIMITS.minZoom });
    expect(TV_LIMITS.minZoom).toBe(0.5);
    expect(clean.slides[1].screens).toBeUndefined();
    expect(clean.slides[1].fit).toBeUndefined();
    expect(clean.slides[1].zoom).toBe(TV_LIMITS.maxZoom);
    // screen ids are already public (heartbeat allow-list): the website keeps the per-TV choice
    const pub = toPublicTvConfig(clean);
    expect(pub.slides[0]).toMatchObject({ screens: ['tv-1', 'tv-2'], fit: 'contain' });
    expect(sanitizePublicTvConfig(pub).slides[0].screens).toEqual(['tv-1', 'tv-2']);
  });

  it('each TV gets only its banners; banners without a list go everywhere', () => {
    const cfg = {
      screens: [
        { id: 'tv-1', sceneId: 'map_promo' },
        { id: 'tv-2', sceneId: 'map_promo' },
      ],
      slides: [
        { id: 'everywhere', enabled: true, imageDataUrl: PNG, mode: 'image_only' as const },
        { id: 'only-1', enabled: true, imageDataUrl: PNG, mode: 'image_only' as const, screens: ['tv-1'] },
        { id: 'only-2', enabled: true, imageDataUrl: PNG, mode: 'image_only' as const, screens: ['tv-2'] },
      ],
    };
    const ids = (screen: string) => resolveScreenState(cfg, screen).slides.map((s) => s.id);
    expect(ids('tv-1')).toEqual(['everywhere', 'only-1']);
    expect(ids('tv-2')).toEqual(['everywhere', 'only-2']);
    expect(ids('tv-9')).toEqual(['everywhere']);
    expect(isSlideForScreen({}, 'tv-9')).toBe(true);
    expect(isSlideForScreen({ screens: ['tv-1'] }, 'tv-9')).toBe(false);
  });

  it('frames the picture: cover by default, contain / zoom below 1 get a blurred backdrop', () => {
    expect(slideMediaStyle({})).toEqual({ objectFit: 'cover', objectPosition: '50% 50%', transformOrigin: '50% 50%', transform: '', backdrop: false });
    expect(slideMediaStyle({ zoom: 1.5, focusX: 80, focusY: 20 })).toMatchObject({ transform: 'scale(1.5)', objectPosition: '80% 20%', backdrop: false });
    expect(slideMediaStyle({ zoom: 0.7 })).toMatchObject({ transform: 'scale(0.7)', backdrop: true });
    expect(slideMediaStyle({ fit: 'contain' })).toMatchObject({ objectFit: 'contain', backdrop: true });
    expect(slideMediaStyle({ zoom: 0.01 }).transform).toBe('scale(0.5)');
  });
});
