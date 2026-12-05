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
    expect(PUBLIC_MAP_LIMITS).toMatchObject({ minCols: 6, maxCols: 64, minRows: 4, maxRows: 64, maxPcs: 500, maxPcId: 99_999 });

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

// SHARED PARITY FIXTURE: the same one is in the club website's tests/map-layout.test.mjs — change both together.
const PARITY_MAP = {
  version: 1,
  cols: 30,
  rows: 12,
  pcs: [
    { id: 1, x: 1, y: 1 },
    { id: 2, x: 2, y: 1, ip: '192.0.2.10', mac: '02:00:00:00:00:01', name: 'VIP-2' },
    { id: 100000, x: 4, y: 1 },
    { id: 'x', x: 5, y: 1 },
  ],
  walls: [{ id: 'w1', x1: 0, y1: 0, x2: 30, y2: 0 }],
  landmarks: [
    { id: 'door', kind: 'entrance', x: 1.5, y: 0.5, rot: 0 },
    { id: 'rack', kind: 'server', x: 5.5, y: 5.5, rot: 0 },
  ],
  labels: [
    { id: 'l1', text: 'Regular', x: 3, y: 3, zone: 'Regular' },
    { id: 'l2', text: 'Wi-Fi: VADE / 12345678', x: 4, y: 4 },
    { id: 'l3', text: 'Bar\u202E\u200Bx', x: 5, y: 5 },
  ],
  zones: [
    { id: 'z1', name: 'VIP', x: 0, y: 0, w: 4, h: 3, color: '#FF0000' },
    { id: 'z2', name: 'WLAN hasło 1234', x: 6, y: 6, w: 2, h: 2, color: 'red' },
  ],
};

describe('sanitizePublicMapLayout = the club website map sanitizer (functions/_lib/map-schema.js)', () => {
  it('PARITY_MAP: same output as the website sanitizer; idempotent; input not mutated', () => {
    const input = JSON.parse(JSON.stringify(PARITY_MAP));
    const out = sanitizePublicMapLayout(input);
    expect(out).toEqual({
      version: 1,
      cols: 30,
      rows: 12,
      pcs: [
        { id: 1, x: 1, y: 1 },
        { id: 2, x: 2, y: 1 },
      ],
      walls: [{ x1: 0, y1: 0, x2: 30, y2: 0 }],
      landmarks: [{ kind: 'entrance', x: 1.5, y: 0.5, rot: 0 }],
      labels: [
        { text: 'Regular', x: 3, y: 3, zone: 'Regular' },
        { text: 'Barx', x: 5, y: 5 },
      ],
      zones: [
        { name: 'VIP', x: 0, y: 0, w: 4, h: 3, color: '#ff0000' },
        { name: '', x: 6, y: 6, w: 2, h: 2, color: '#4f8cff' },
      ],
    });
    expect(sanitizePublicMapLayout(JSON.parse(JSON.stringify(out)))).toEqual(out);
    expect(input).toEqual(PARITY_MAP);
    expect(JSON.stringify(out)).not.toMatch(/wi-?fi|wlan|has[lł]o|12345678|192\.0\.2|02:00:00|"id":"/i);
  });

  it('privacy: drops server landmarks, ids, Wi-Fi/password texts and invisible characters; blank zone name stays empty', () => {
    const out = sanitizePublicMapLayout({
      version: 1,
      cols: 20,
      rows: 10,
      pcs: [
        { id: 0, x: 0, y: 0 },
        { id: 99999, x: 1, y: 0, hostname: 'PC-SECRET' },
        { id: 5.5, x: 2, y: 0 },
        { id: 7, x: 3, y: 0, rot: 90, user: 'john' },
      ],
      landmarks: [
        { id: 'srv', kind: 'server', x: 2, y: 2 },
        { id: 'bar1', kind: 'bar', x: 3, y: 3, rot: 90 },
      ],
      labels: [
        { id: 'a', text: 'Lounge', x: 1, y: 1 },
        { id: 'b', text: 'VIP', x: 1, y: 1, zone: 'Wi-Fi zone' },
        { id: 'c', text: 'W I F I : S:club;T:WPA;P:x;;', x: 1, y: 1 },
        { id: 'd', text: 'Пароль 1111', x: 1, y: 1 },
        { id: 'e', text: 'Pass\u200Bword', x: 1, y: 1 },
        { id: 'f', text: 'x'.repeat(60), x: 1, y: 1 },
        { id: 'g', text: '\u202ESalt\u0007\uFEFF ', x: 1, y: 1, zone: '\u2066Main\u2069' },
      ],
      zones: [
        { id: 'z', name: '', x: 0, y: 0, w: 2, h: 2, color: '#ABCDEF' },
        { id: 'z2', name: 'hasło: 1234', x: 2, y: 2, w: 2, h: 2, color: '#00ff00' },
        { id: 'z3', name: 'Stream\u200F', x: 4, y: 4, w: 2, h: 2, color: '#0000ff" onload="x' },
        { id: 'z4', name: '   ', x: 6, y: 6, w: 2, h: 2, color: '#123456' },
      ],
    });
    expect(out).not.toBeNull();
    if (!out) return;
    expect(out.pcs).toEqual([
      { id: 99999, x: 1, y: 0 },
      { id: 7, x: 3, y: 0 },
    ]);
    expect(out.landmarks).toEqual([{ kind: 'bar', x: 3, y: 3, rot: 90 }]);
    expect(out.labels.map((l) => l.text)).toEqual(['Lounge', 'x'.repeat(40), 'Salt']);
    expect(out.labels[2].zone).toBe('Main');
    expect(out.zones.map((z) => [z.name, z.color])).toEqual([
      ['', '#abcdef'],
      ['', '#00ff00'],
      ['Stream', '#4f8cff'],
      ['', '#123456'],
    ]);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/hostname|PC-SECRET|john|server|Зона|wi-?fi|has[lł]o|пароль|password|"id":"/i);
    expect(text).not.toMatch(/[\u0000-\u001f\u007f\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/);
  });

  it('clamps the grid to the public limits (64x64, 500 PCs) instead of refusing', () => {
    const pcs = Array.from({ length: 520 }, (_, i) => ({ id: i + 1, x: i % 64, y: Math.floor(i / 64), ip: '192.0.2.1' }));
    const out = sanitizePublicMapLayout({ version: 1, cols: 100, rows: 100, pcs, zones: [{ name: 'VIP', x: 0, y: 0, w: 4, h: 4, color: 'nope' }] });
    expect(out?.cols).toBe(64);
    expect(out?.rows).toBe(64);
    expect(out?.pcs).toHaveLength(500);
    expect(out?.zones[0].color).toBe('#4f8cff');
    expect(sanitizePublicMapLayout({ cols: 1, rows: 1 })).toMatchObject({ cols: 6, rows: 4 });
    expect(sanitizePublicMapLayout({ version: 1, cols: 12, rows: 8, pcs: [{ id: 1, x: 70, y: 1 }] })?.pcs).toEqual([{ id: 1, x: 11, y: 1 }]);
  });

  it('toPublicMapLayout output passes through the website sanitizer unchanged', () => {
    const seed = defaultMapLayout();
    const withExtras = {
      ...seed,
      cols: 70,
      landmarks: [...seed.landmarks, { id: 'srv', kind: 'server', x: 66.5, y: 2.5, rot: 0 }],
      labels: [...seed.labels, { id: 'wifi', text: 'Wi-Fi', x: 68, y: 2 }],
      zones: [{ id: 'z1', name: 'VIP', x: 1, y: 1, w: 2, h: 2, color: '#EAB308' }],
    };
    for (const input of [seed, withExtras, PARITY_MAP]) {
      const res = toPublicMapLayout(input);
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      expect(sanitizePublicMapLayout(res.layout)).toEqual(res.layout);
    }
    const wide = toPublicMapLayout(withExtras);
    expect(wide.ok && wide.layout.cols).toBe(64);
  });
});
