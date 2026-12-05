import { describe, expect, it } from 'vitest';
import {
  defaultMapLayout,
  deriveMapLayoutUrl,
  MAP_LIMITS,
  MAX_MAP_LAYOUT_BYTES,
  PUBLIC_MAP_LIMITS,
  sanitizeMapLayout,
  sanitizePublicMapLayout,
  toPublicMapLayout,
  cleanPublicMapText,
} from '../src/index';

describe('MAP_LIMITS and sanitizeMapLayout', () => {
  it('local grid limits are never stricter than before (cols 6..80, rows 4..64) and max 500 PCs', () => {
    expect(MAP_LIMITS.minCols).toBe(6);
    expect(MAP_LIMITS.maxCols).toBe(80);
    expect(MAP_LIMITS.minRows).toBe(4);
    expect(MAP_LIMITS.maxRows).toBe(64);
    expect(MAP_LIMITS.maxPcs).toBe(500);
    expect(PUBLIC_MAP_LIMITS).toEqual({ maxCols: 64, maxRows: 64, maxPcs: 500 });

    const clamped = sanitizeMapLayout({ cols: 1, rows: 999 });
    expect(clamped.cols).toBe(6);
    expect(clamped.rows).toBe(64);

    const tooSmallRows = sanitizeMapLayout({ cols: 999, rows: 1 });
    expect(tooSmallRows.cols).toBe(80);
    expect(tooSmallRows.rows).toBe(4);

    // 550 PCs across a 64x64 grid -> capped at 500
    const manyPcs = Array.from({ length: 550 }, (_, i) => ({
      id: i + 1,
      x: i % 64,
      y: Math.floor(i / 64),
    }));
    const capped = sanitizeMapLayout({ cols: 64, rows: 64, pcs: manyPcs });
    expect(capped.pcs).toHaveLength(500);
    expect(capped.pcs[499].id).toBe(500);
  });

  it('validates #rrggbb zone colors, deduplicates entries, and drops diagonal/zero-length walls', () => {
    const clean = sanitizeMapLayout({
      cols: 12,
      rows: 10,
      pcs: [
        { id: 1, x: 1, y: 1 },
        { id: 1, x: 2, y: 2 }, // duplicate id
        { id: 2, x: 1, y: 1 }, // duplicate cell
        { id: 3, x: 2, y: 2 },
      ],
      walls: [
        { x1: 0, y1: 0, x2: 4, y2: 0 },
        { x1: 4, y1: 0, x2: 0, y2: 0 }, // reversed duplicate
        { x1: 0, y1: 0, x2: 3, y2: 3 }, // diagonal
        { x1: 2, y1: 2, x2: 2, y2: 2 }, // zero-length
      ],
      landmarks: [
        { id: 'ent', kind: 'entrance', x: 1, y: 1, rot: 90 },
        { id: 'ent', kind: 'wc', x: 2, y: 2, rot: 45 }, // duplicate id, bad rot
      ],
      labels: [
        { id: 'lbl', text: 'Regular', x: 3, y: 3 },
        { id: 'lbl', text: 'Stream', x: 4, y: 4, zone: 'Stream' },
      ],
      zones: [
        { id: 'z1', name: 'VIP', x: 0, y: 0, w: 3, h: 2, color: '#EAB308' },
        { id: 'z1', name: 'BadColor', x: 5, y: 5, w: 2, h: 2, color: 'red' },
      ],
    });

    expect(clean.pcs).toEqual([
      { id: 1, x: 1, y: 1 },
      { id: 3, x: 2, y: 2 },
    ]);
    expect(clean.walls).toEqual([{ x1: 0, y1: 0, x2: 4, y2: 0 }]);
    expect(clean.landmarks.map((m) => m.id)).toEqual(['ent', 'wc-2']);
    expect(clean.landmarks[1].rot).toBe(0);
    expect(clean.labels.map((l) => l.id)).toEqual(['lbl', 'label-2']);
    expect(clean.zones).toEqual([
      { id: 'z1', name: 'VIP', x: 0, y: 0, w: 3, h: 2, color: '#eab308' },
      { id: 'zone-2', name: 'BadColor', x: 5, y: 5, w: 2, h: 2, color: '#4f8cff' },
    ]);
  });
});

describe('deriveMapLayoutUrl and toPublicMapLayout', () => {
  it('derives /api/map-layout from the configured site webhook URL', () => {
    expect(deriveMapLayoutUrl('https://vade-cyberclub.pages.dev/api/club-status')).toBe(
      'https://vade-cyberclub.pages.dev/api/map-layout',
    );
    expect(deriveMapLayoutUrl('http://localhost:8788/api/status?x=1')).toBe(
      'http://localhost:8788/api/map-layout',
    );
    expect(deriveMapLayoutUrl('https://vade.pl')).toBe('https://vade.pl/api/map-layout');
    expect(deriveMapLayoutUrl('')).toBeNull();
    expect(deriveMapLayoutUrl('ftp://vade.pl/api/club-status')).toBeNull();
  });

  it('toPublicMapLayout returns only geometry and table numbers', () => {
    const seed = defaultMapLayout();
    const res = toPublicMapLayout(seed);
    if (!res.ok) throw new Error(res.code);
    const pub = res.layout;
    expect(Object.keys(pub).sort()).toEqual(['cols', 'labels', 'landmarks', 'pcs', 'rows', 'version', 'walls', 'zones']);
    expect(pub.cols).toBe(seed.cols);
    expect(pub.rows).toBe(seed.rows);
    expect(pub.pcs).toEqual(seed.pcs);
    expect(pub.walls).toEqual(seed.walls);
    expect(pub.landmarks).toEqual(seed.landmarks.map(({ id: _id, ...rest }) => rest));
    expect(pub.labels).toEqual(seed.labels.map(({ id: _id, ...rest }) => rest));
  });
});

describe('70-column maps (saved before the public 64-column limit)', () => {
  const wide = (pcX: number) => ({
    version: 1,
    cols: 70,
    rows: 20,
    pcs: [
      { id: 1, x: 0, y: 0 },
      { id: 2, x: 63, y: 5 },
      { id: 3, x: pcX, y: 6 },
    ],
    walls: [
      { x1: 0, y1: 0, x2: 60, y2: 0 },
      { x1: 60, y1: 0, x2: 60, y2: 19 },
    ],
    landmarks: [{ id: 'door', kind: 'entrance', x: 10.5, y: 0.5, rot: 0 }],
    labels: [{ id: 'l1', text: 'Regular', x: 20, y: 10 }],
    zones: [{ id: 'z1', name: 'VIP', x: 50, y: 2, w: 10, h: 4, color: '#eab308' }],
  });

  it('loads and re-saves locally without losing any PC or wall', () => {
    const src = wide(65);
    const once = sanitizeMapLayout(src);
    expect(once.cols).toBe(70);
    expect(once.rows).toBe(20);
    expect(once.pcs).toEqual(src.pcs);
    expect(once.walls).toEqual(src.walls);
    expect(sanitizeMapLayout(once)).toEqual(once);
  });

  it('publishes with the grid shrunk to 64 when the content fits', () => {
    const res = toPublicMapLayout(wide(40));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.layout.cols).toBe(64);
    expect(res.layout.rows).toBe(20);
    expect(res.layout.pcs.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(res.layout.walls).toHaveLength(2);
  });

  it('refuses with map_too_large when a PC sits at x >= 64', () => {
    expect(toPublicMapLayout(wide(64))).toEqual({ ok: false, code: 'map_too_large' });
    expect(toPublicMapLayout(wide(69))).toEqual({ ok: false, code: 'map_too_large' });
  });
});

describe('cleanPublicMapText', () => {
  it('strips the same invisible characters as the club website (incl. soft hyphen and U+180E)', () => {
    expect(cleanPublicMapText('A\u00ADB\u180EC\u200BD\u202EE\u2060F\uFEFFG\u0007H')).toBe('ABCDEFGH');
    expect(cleanPublicMapText('  x  ')).toBe('x');
    expect(cleanPublicMapText('y'.repeat(50))).toHaveLength(40);
    expect(cleanPublicMapText(42)).toBe('');
  });

  it('sanitizePublicMapLayout rejects non-objects, arrays, and version !== 1, and normalises valid v1 layouts', () => {
    expect(MAX_MAP_LAYOUT_BYTES).toBe(256 * 1024);
    expect(sanitizePublicMapLayout(null)).toBeNull();
    expect(sanitizePublicMapLayout(undefined)).toBeNull();
    expect(sanitizePublicMapLayout('invalid')).toBeNull();
    expect(sanitizePublicMapLayout([])).toBeNull();
    expect(sanitizePublicMapLayout([defaultMapLayout()])).toBeNull();
    expect(sanitizePublicMapLayout({ version: 2, cols: 12, rows: 10 })).toBeNull();
    expect(sanitizePublicMapLayout({ version: '1', cols: 12, rows: 10 })).toBeNull();
    expect(sanitizePublicMapLayout({ version: 0, cols: 12, rows: 10 })).toBeNull();

    const withoutVersion = sanitizePublicMapLayout({ cols: 12, rows: 10, pcs: [{ id: 1, x: 1, y: 1, ip: '10.0.0.1' }] });
    expect(withoutVersion).toEqual({
      version: 1,
      cols: 12,
      rows: 10,
      pcs: [{ id: 1, x: 1, y: 1 }],
      walls: [],
      landmarks: [],
      labels: [],
      zones: [],
    });

    // The site sanitizer follows the public-map rules (toPublicMapLayout): the seed map comes back without private details.
    const seed = defaultMapLayout();
    const publicSeed = toPublicMapLayout(seed);
    expect(publicSeed.ok).toBe(true);
    expect(sanitizePublicMapLayout(seed)).toEqual(publicSeed.ok ? publicSeed.layout : null);
  });
});
