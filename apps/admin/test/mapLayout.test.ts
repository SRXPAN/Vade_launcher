import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultMapLayout,
  LANDMARK_KINDS,
  MAP_LIMITS,
  minGridSize,
  parseDiscoveryBeacon,
  sanitizeMapLayout,
  SEED_PCS,
  type MapLayout,
  type PcRecord,
  type PcRuntime,
} from '@vade/protocol';
import { handleBeaconPacket, matchBeaconToPc } from '../src/main/discovery';
import { AdminStore } from '../src/main/store';
import {
  addLandmark,
  addWall,
  addZone,
  clampGroupDelta,
  hasGroupPcConflict,
  itemsInRect,
  moveGroup,
  movePc,
  nextFreeSlotId,
  pcsInRect,
  placePc,
  removeItems,
  replaceSlotId,
  resizeGrid,
  resizeZone,
  resizeZoneRect,
  rotateLandmark,
  rotateLandmarks,
  transformLayout,
  canTransformLayout,
  updateZone,
  wallTo,
  zoneBoxAt,
  zoneNear,
  zoneNearCell,
} from '../src/renderer/map/mapEdit';
import { mapTone } from '../src/renderer/map/mapStatus';

const pos = (l: MapLayout, id: number) => {
  const p = l.pcs.find((s) => s.id === id);
  if (!p) throw new Error(`PC ${id} is not on the map`);
  return p;
};

describe('seed club map', () => {
  const l = defaultMapLayout();

  it('has a slot for every table 1..29, one per cell, inside a ~24×14 grid', () => {
    expect(l.cols).toBe(24);
    expect(l.rows).toBe(14);
    expect(l.pcs.map((p) => p.id).sort((a, b) => a - b)).toEqual(Array.from({ length: 29 }, (_, i) => i + 1));
    expect(new Set(l.pcs.map((p) => `${p.x},${p.y}`)).size).toBe(29);
    for (const p of l.pcs) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThan(l.cols);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThan(l.rows);
    }
    // every seeded PC has its slot; 8–11 and 20–22 are inactive slots until they are added
    for (const pc of SEED_PCS) expect(l.pcs.some((s) => s.id === pc.id)).toBe(true);
  });

  it('is already normalised (sanitize does not change it)', () => {
    expect(sanitizeMapLayout(l)).toEqual(l);
  });

  const vertical = (ids: number[]) => {
    const x = pos(l, ids[0]).x;
    ids.forEach((id, i) => {
      expect(pos(l, id).x).toBe(x);
      if (i) expect(pos(l, id).y).toBeGreaterThan(pos(l, ids[i - 1]).y);
    });
  };
  const horizontal = (ids: number[]) => {
    const y = pos(l, ids[0]).y;
    ids.forEach((id, i) => {
      expect(pos(l, id).y).toBe(y);
      if (i) expect(pos(l, id).x).toBeGreaterThan(pos(l, ids[i - 1]).x);
    });
  };

  it('matches the hall: rows and columns in the right order', () => {
    vertical([1, 2, 3, 4, 5]);
    horizontal([6, 7, 8, 9]);
    horizontal([12, 13, 14, 15, 16, 17]);
    horizontal([10, 11]);
    horizontal([21, 22]);
    horizontal([24, 23]);
    vertical([25, 26, 27, 28, 29]);
  });

  it('places the groups where the club has them', () => {
    // 1–5: top centre; 6–9 above 12–17 in the bottom-left block
    expect(pos(l, 1).y).toBeLessThanOrEqual(1);
    expect(pos(l, 1).x).toBeGreaterThan(6);
    expect(pos(l, 6).x).toBeLessThan(6);
    expect(pos(l, 6).y).toBeLessThan(pos(l, 12).y);
    expect(pos(l, 12).y).toBeGreaterThan(l.rows / 2);
    // 10–11 at the bottom, right of the left block
    expect(pos(l, 10).y).toBeGreaterThan(l.rows / 2);
    expect(pos(l, 10).x).toBeGreaterThan(pos(l, 17).x);
    // Stream booths: 18 in the middle, 19 below it, right of the 1–5 column
    expect(pos(l, 19).x).toBe(pos(l, 18).x);
    expect(pos(l, 19).y).toBeGreaterThan(pos(l, 18).y);
    expect(pos(l, 18).x).toBeGreaterThan(pos(l, 5).x);
    // middle-right room: 20 directly under 21, the 24/23 pair below, room left of the 25–29 column
    expect(pos(l, 20)).toEqual({ id: 20, x: pos(l, 21).x, y: pos(l, 21).y + 1 });
    expect(pos(l, 24).y).toBeGreaterThan(pos(l, 20).y);
    expect(pos(l, 22).x).toBeGreaterThan(pos(l, 18).x);
    expect(pos(l, 25).x).toBeGreaterThan(pos(l, 22).x);
    // landmarks: entrance top-left, reception left-middle, WC left of PC 5 and 18
    const lm = Object.fromEntries(l.landmarks.map((m) => [m.kind, m]));
    expect(lm.entrance.x).toBeLessThan(4);
    expect(lm.entrance.y).toBeLessThan(2);
    expect(lm.reception.x).toBeLessThan(3);
    expect(lm.reception.y).toBeGreaterThan(3);
    expect(lm.wc.x).toBeLessThan(pos(l, 5).x);
    expect(Math.abs(lm.wc.y - pos(l, 5).y)).toBeLessThanOrEqual(1);
    expect(l.landmarks.some((m) => m.kind === 'extinguisher')).toBe(true);
    expect(l.labels.map((t) => t.text)).toEqual(expect.arrayContaining(['Regular', 'Stream']));
  });
});

describe('sanitizeMapLayout', () => {
  it('rejects things that are not a layout', () => {
    expect(() => sanitizeMapLayout(null)).toThrow();
    expect(() => sanitizeMapLayout([1, 2])).toThrow();
    expect(() => sanitizeMapLayout('x')).toThrow();
  });

  it('drops broken entries, duplicate numbers / cells and diagonal walls; clamps into the grid', () => {
    const l = sanitizeMapLayout({
      cols: 10,
      rows: 8,
      pcs: [
        { id: 1, x: 2, y: 2 },
        { id: 1, x: 3, y: 3 }, // duplicate number
        { id: 2, x: 2, y: 2 }, // same cell
        { id: 3, x: 99, y: -4 }, // clamped
        { id: 0, x: 1, y: 1 },
        { id: 'x', x: 1, y: 1 },
        null,
      ],
      walls: [
        { x1: 0, y1: 0, x2: 5, y2: 0 },
        { x1: 5, y1: 0, x2: 0, y2: 0 }, // same wall reversed
        { x1: 0, y1: 0, x2: 3, y2: 3 }, // diagonal
        { x1: 1, y1: 1, x2: 1, y2: 1 }, // zero length
        { x1: 4, y1: 6, x2: 4, y2: 50 }, // clamped to the grid
      ],
      landmarks: [
        { id: 'a', kind: 'wc', x: 3.3, y: 4.2, rot: 90 },
        { id: 'a', kind: 'entrance', x: 1, y: 1, rot: 45 }, // duplicate id, bad rotation
        { kind: 'teleport', x: 1, y: 1 },
      ],
      labels: [{ text: '  VIP  ', x: 4, y: 4, zone: 'Stream' }, { text: '', x: 1, y: 1 }],
    });
    expect(l.pcs).toEqual([
      { id: 1, x: 2, y: 2 },
      { id: 3, x: 9, y: 0 },
    ]);
    expect(l.walls).toEqual([
      { x1: 0, y1: 0, x2: 5, y2: 0 },
      { x1: 4, y1: 6, x2: 4, y2: 8 },
    ]);
    expect(l.landmarks).toHaveLength(2);
    expect(l.landmarks[0]).toEqual({ id: 'a', kind: 'wc', x: 3.5, y: 4, rot: 90 });
    expect(l.landmarks[1].id).not.toBe('a');
    expect(l.landmarks[1].rot).toBe(0);
    expect(l.labels).toEqual([{ id: 'label-1', text: 'VIP', x: 4, y: 4, zone: 'Stream' }]);
  });

  it('keeps the grid within limits', () => {
    const l = sanitizeMapLayout({ cols: 1, rows: 1000, pcs: [], walls: [], landmarks: [], labels: [] });
    expect(l.cols).toBe(6);
    expect(l.rows).toBe(64);
  });
});

describe('AdminStore map_layout.json', () => {
  const dirs: string[] = [];
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-map-'));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it('writes the seed hall on first start', () => {
    const dir = tmp();
    const store = new AdminStore(dir);
    const file = path.join(dir, 'map_layout.json');
    expect(fs.existsSync(file)).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(defaultMapLayout());
    expect(store.mapLayout).toEqual(defaultMapLayout());
  });

  it('saves atomically with a .bak and reloads the saved layout', () => {
    const dir = tmp();
    const store = new AdminStore(dir);
    const next = movePc(store.mapLayout, 1, 0, 3);
    const saved = store.saveMapLayout(next);
    expect(pos(saved, 1)).toEqual({ id: 1, x: 0, y: 3 });
    expect(fs.existsSync(path.join(dir, 'map_layout.json.bak'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'map_layout.json.tmp'))).toBe(false);
    expect(pos(new AdminStore(dir).mapLayout, 1)).toEqual({ id: 1, x: 0, y: 3 });
    expect(() => store.saveMapLayout('nonsense')).toThrow();
    expect(pos(new AdminStore(dir).mapLayout, 1)).toEqual({ id: 1, x: 0, y: 3 });
  });

  it('falls back to the .bak when the file is damaged and never overwrites it with the seed', () => {
    const dir = tmp();
    const store = new AdminStore(dir);
    store.saveMapLayout(movePc(store.mapLayout, 2, 0, 5)); // .bak = seed
    store.saveMapLayout(movePc(store.mapLayout, 3, 0, 6)); // .bak = PC 2 moved
    const file = path.join(dir, 'map_layout.json');
    fs.writeFileSync(file, '{ broken');
    const reloaded = new AdminStore(dir).mapLayout;
    expect(pos(reloaded, 2)).toEqual({ id: 2, x: 0, y: 5 });
    expect(fs.readFileSync(file, 'utf8')).toBe('{ broken');
  });
});

describe('map editing', () => {
  it('moving a PC onto another swaps them', () => {
    const l = defaultMapLayout();
    const a = pos(l, 1);
    const b = pos(l, 2);
    const n = movePc(l, 1, b.x, b.y);
    expect(pos(n, 1)).toMatchObject({ x: b.x, y: b.y });
    expect(pos(n, 2)).toMatchObject({ x: a.x, y: a.y });
    expect(movePc(l, 1, a.x, a.y)).toBe(l);
  });

  it('places only into free cells', () => {
    const l = defaultMapLayout();
    const p1 = pos(l, 1);
    expect(placePc(l, 30, p1.x, p1.y)).toBe(l);
    expect(pos(placePc(l, 30, 0, 13), 30)).toEqual({ id: 30, x: 0, y: 13 });
  });

  it('walls are axis-aligned, normalised and not duplicated', () => {
    const l = { ...defaultMapLayout(), walls: [] };
    const w = wallTo(l, { x: 5, y: 5 }, 2.2, 5.9);
    expect(w).toEqual({ x1: 5, y1: 5, x2: 2, y2: 5 });
    const n = addWall(l, w);
    expect(n.walls).toEqual([{ x1: 2, y1: 5, x2: 5, y2: 5 }]);
    expect(addWall(n, { x1: 5, y1: 5, x2: 2, y2: 5 })).toBe(n);
    expect(addWall(n, { x1: 1, y1: 1, x2: 1, y2: 1 })).toBe(n);
  });

  it('frame selection picks the cells it touches', () => {
    const l = defaultMapLayout();
    expect(pcsInRect(l, 0.5, 9.5, 4.2, 10.5).sort((a, b) => a - b)).toEqual([6, 7, 8, 9]);
    expect(pcsInRect(l, 4.2, 10.5, 0.5, 9.5).sort((a, b) => a - b)).toEqual([6, 7, 8, 9]);
  });

  it('the grid never shrinks below what is placed', () => {
    const l = defaultMapLayout();
    const min = minGridSize(l);
    expect(resizeGrid(l, 3, 3)).toMatchObject({ cols: min.cols, rows: min.rows });
    expect(resizeGrid(l, 30, 20)).toMatchObject({ cols: 30, rows: 20 });
  });

  it('rotates the entrance arrow in 90° steps', () => {
    let l = defaultMapLayout();
    for (let i = 0; i < 4; i++) l = rotateLandmark(l, 'entrance');
    expect(l.landmarks.find((m) => m.id === 'entrance')?.rot).toBe(0);
    expect(rotateLandmark(l, 'entrance').landmarks.find((m) => m.id === 'entrance')?.rot).toBe(90);
  });

  it('a new PC on an empty slot gets the zone of its nearest neighbour', () => {
    const l = defaultMapLayout();
    const zones = new Map(SEED_PCS.map((p) => [p.id, p.zone]));
    expect(zoneNear(l, (id) => zones.get(id), 8)).toBe('Regular');
    expect(zoneNear(l, () => undefined, 8)).toBe('Regular');
  });

  it('supports all new landmarks and rotates multiple landmarks together', () => {
    let l = defaultMapLayout();
    for (const kind of ['bar', 'sofa', 'console', 'server', 'exit'] as const) {
      expect(LANDMARK_KINDS).toContain(kind);
      l = addLandmark(l, kind, 3.5, 4.5, 90);
    }
    const clean = sanitizeMapLayout(l);
    expect(clean.landmarks.some((m) => m.kind === 'bar' && m.rot === 90)).toBe(true);
    expect(clean.landmarks.some((m) => m.kind === 'sofa')).toBe(true);
    expect(clean.landmarks.some((m) => m.kind === 'console')).toBe(true);
    expect(clean.landmarks.some((m) => m.kind === 'server')).toBe(true);
    expect(clean.landmarks.some((m) => m.kind === 'exit')).toBe(true);

    const ids = clean.landmarks.filter((m) => m.kind === 'bar' || m.kind === 'sofa').map((m) => m.id);
    const rotated = rotateLandmarks(clean, ids);
    for (const id of ids) {
      expect(rotated.landmarks.find((m) => m.id === id)?.rot).toBe(180);
    }
  });

  it('adds, resizes, updates, and sanitizes zone boxes and respects them in minGridSize', () => {
    let l = defaultMapLayout();
    l = addZone(l, { name: 'VIP', color: '#eab308', x: 1, y: 1, w: 5, h: 4 });
    expect(l.zones).toHaveLength(1);
    const z = l.zones[0];
    expect(zoneBoxAt(l, 2, 2)).toBe('VIP');
    expect(zoneBoxAt(l, 10, 10)).toBeUndefined();
    expect(zoneNearCell(l, () => 'Regular', 2, 2)).toBe('VIP');

    const resizedRect = resizeZoneRect(l, z, 'se', 8, 7);
    expect(resizedRect).toEqual({ x: 1, y: 1, w: 7, h: 6 });
    l = resizeZone(l, z.id, resizedRect);
    l = updateZone(l, z.id, { name: 'Stream VIP', color: '#9a8bff' });
    expect(l.zones[0]).toMatchObject({ name: 'Stream VIP', color: '#9a8bff', w: 7, h: 6 });

    const clean = sanitizeMapLayout({
      ...l,
      zones: [
        ...l.zones,
        { id: 'bad-color', name: '  Lounge  ', x: 20, y: 12, w: 10, h: 10, color: 'not-hex' },
      ],
    });
    expect(clean.zones).toHaveLength(2);
    expect(clean.zones[1]).toMatchObject({ name: 'Lounge', x: 20, y: 12, w: 4, h: 2, color: '#4f8cff' });
    expect(minGridSize({ pcs: [], walls: [], landmarks: [], labels: [], zones: [{ id: 'z1', name: 'A', x: 10, y: 8, w: 5, h: 4, color: '#4f8cff' }] })).toEqual({
      cols: 15,
      rows: 12,
    });
  });

  it('supports group marquee selection, group move with bounds/conflict checks, and bulk removal', () => {
    const l = defaultMapLayout();
    const picked = itemsInRect(l, 0.5, 9.5, 4.5, 10.5);
    expect(picked.filter((i) => i.type === 'pc').map((i) => i.id).sort((a, b) => a - b)).toEqual([6, 7, 8, 9]);

    // Move row 6..9 up by 1 cell
    const moved = moveGroup(l, picked, 0, -1);
    expect(pos(moved, 6)).toEqual({ id: 6, x: 1, y: 9 });
    expect(pos(moved, 9)).toEqual({ id: 9, x: 4, y: 9 });

    // Clamping prevents moving off-grid
    expect(clampGroupDelta(l, picked, -10, 0)).toEqual({ dx: -1, dy: 0 });

    // Moving row 6..9 down by 2 cells collides with 12..15 at y=12
    expect(hasGroupPcConflict(l, picked, 0, 2)).toBe(true);
    expect(moveGroup(l, picked, 0, 2)).toBe(l);

    // Bulk remove removes selected slots without touching others
    const removed = removeItems(l, picked);
    expect(removed.pcs.some((p) => p.id === 6)).toBe(false);
    expect(removed.pcs.some((p) => p.id === 1)).toBe(true);
  });

  it('computes nextFreeSlotId and binds an existing PC onto an empty reserve slot', () => {
    const l = defaultMapLayout();
    expect(nextFreeSlotId(l, SEED_PCS.map((p) => p.id))).toBe(30);
    // Replace empty reserve slot #8 with unplaced PC #35
    const bound = replaceSlotId(l, 8, 35);
    expect(bound.pcs.some((p) => p.id === 8)).toBe(false);
    expect(pos(bound, 35)).toEqual({ id: 35, x: pos(l, 8).x, y: pos(l, 8).y });
    // Cannot bind to an ID that is already on the map
    expect(replaceSlotId(l, 8, 1)).toBe(l);
  });
});

describe('whole-map rotate / mirror', () => {
  const base = (): MapLayout => ({
    version: 1,
    cols: 10,
    rows: 6,
    pcs: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 9, y: 5 }],
    walls: [{ x1: 0, y1: 2, x2: 4, y2: 2 }],
    landmarks: [{ id: 'entrance', kind: 'entrance', x: 1.5, y: 0.5, rot: 0 }, { id: 'stairs', kind: 'stairs', x: 8.5, y: 3, rot: 90 }],
    labels: [{ id: 'l', text: 'Regular', x: 3, y: 4.5 }],
    zones: [{ id: 'z', name: 'VIP', x: 1, y: 1, w: 3, h: 2, color: '#eab308' }],
  });

  it('turns 180°: everything ends up opposite, arrows flip, the result is still a valid layout', () => {
    const l = transformLayout(base(), 'rot180');
    expect([l.cols, l.rows]).toEqual([10, 6]);
    expect(l.pcs).toEqual([{ id: 1, x: 9, y: 5 }, { id: 2, x: 0, y: 0 }]);
    expect(l.walls).toEqual([{ x1: 6, y1: 4, x2: 10, y2: 4 }]);
    expect(l.landmarks.map((m) => [m.x, m.y, m.rot])).toEqual([[8.5, 5.5, 180], [1.5, 3, 270]]);
    expect(l.labels[0]).toMatchObject({ x: 7, y: 1.5, text: 'Regular' });
    expect(l.zones[0]).toMatchObject({ x: 6, y: 3, w: 3, h: 2 });
    expect(sanitizeMapLayout(l)).toEqual(l);
    expect(transformLayout(l, 'rot180')).toEqual(base());
  });

  it('turns 90° clockwise and swaps the grid; four turns give the original map', () => {
    const l = transformLayout(base(), 'rot90');
    expect([l.cols, l.rows]).toEqual([6, 10]);
    expect(l.pcs).toEqual([{ id: 1, x: 5, y: 0 }, { id: 2, x: 0, y: 9 }]);
    expect(l.walls).toEqual([{ x1: 4, y1: 0, x2: 4, y2: 4 }]);
    expect(l.zones[0]).toMatchObject({ x: 3, y: 1, w: 2, h: 3 });
    expect(l.landmarks[0].rot).toBe(90);
    expect(sanitizeMapLayout(l)).toEqual(l);
    let back = l;
    for (let i = 0; i < 3; i++) back = transformLayout(back, 'rot90');
    expect(back).toEqual(base());
    expect(transformLayout(l, 'rot270')).toEqual(base());
  });

  it('mirrors left-right and top-bottom; mirroring twice restores the map', () => {
    const h = transformLayout(base(), 'flipH');
    expect(h.pcs).toEqual([{ id: 1, x: 9, y: 0 }, { id: 2, x: 0, y: 5 }]);
    expect(h.landmarks.map((m) => m.rot)).toEqual([0, 270]);
    expect(transformLayout(h, 'flipH')).toEqual(base());
    const v = transformLayout(base(), 'flipV');
    expect(v.pcs).toEqual([{ id: 1, x: 0, y: 5 }, { id: 2, x: 9, y: 0 }]);
    expect(v.landmarks.map((m) => m.rot)).toEqual([180, 90]);
    expect(transformLayout(v, 'flipV')).toEqual(base());
  });

  it('keeps symbols (WC, admin, fridge) upright while moving them', () => {
    const l = transformLayout(
      { ...base(), landmarks: [{ id: 'wc', kind: 'wc', x: 1.5, y: 1.5, rot: 0 }, { id: 'f', kind: 'fridge', x: 2.5, y: 1.5, rot: 90 }] },
      'rot180',
    );
    expect(l.landmarks.map((m) => [m.x, m.y, m.rot])).toEqual([[8.5, 4.5, 0], [7.5, 4.5, 90]]);
  });

  it('refuses a quarter turn whose grid would not fit the limits', () => {
    const wide = { ...base(), cols: MAP_LIMITS.maxRows + 1 };
    expect(canTransformLayout(wide, 'rot90')).toBe(false);
    expect(transformLayout(wide, 'rot90')).toBe(wide);
    expect(canTransformLayout(wide, 'rot180')).toBe(true);
  });

  it('keeps the new landmark kinds through the sanitizers', () => {
    const l = sanitizeMapLayout({
      ...base(),
      landmarks: (['stairs', 'playstation', 'pouf', 'fridge'] as const).map((kind, i) => ({ id: kind, kind, x: i + 0.5, y: 0.5, rot: 0 })),
    });
    expect(l.landmarks.map((m) => m.kind)).toEqual(['stairs', 'playstation', 'pouf', 'fridge']);
  });
});

describe('AdminStore theme setting', () => {
  const dirs: string[] = [];
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vade-theme-'));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it('defaults ui.theme to system, persists light/dark, and sanitizes invalid values', () => {
    const dir = tmp();
    const store = new AdminStore(dir);
    expect(store.settings.ui.theme).toBe('system');

    store.saveSettings({ ...store.settings, ui: { ...store.settings.ui, theme: 'dark' } });
    expect(new AdminStore(dir).settings.ui.theme).toBe('dark');

    store.saveSettings({ ...store.settings, ui: { ...store.settings.ui, theme: 'light' } });
    expect(new AdminStore(dir).settings.ui.theme).toBe('light');

    const bad = { ...store.settings, ui: { ...store.settings.ui, theme: 'neon' as never } };
    expect(store.saveSettings(bad).ui.theme).toBe('system');
  });

  it('matches UDP discovery beacons by MAC, updates PC IP in pcs.json, logs and reconnects', () => {
    const dir = tmp();
    const store = new AdminStore(dir);
    // PC #1 in SEED_PCS has mac 30:56:0f:3e:93:88 and ip 10.70.4.112
    const rawPacket = JSON.stringify({
      t: 'vade.beacon',
      v: 1,
      port: 7420,
      hostname: 'CLUB-PC-01',
      macs: ['30-56-0F-3E-93-88'],
    });
    const parsed = parseDiscoveryBeacon(rawPacket);
    expect(parsed).toEqual({
      t: 'vade.beacon',
      v: 1,
      port: 7420,
      hostname: 'CLUB-PC-01',
      macs: ['30:56:0f:3e:93:88'],
    });

    // Same IP -> no change needed
    expect(matchBeaconToPc(store.pcs, parsed!, '10.70.4.112')).toBeNull();
    // IP already used by PC #2 (10.70.4.115) -> conflict, do not overwrite
    expect(matchBeaconToPc(store.pcs, parsed!, '10.70.4.115')).toBeNull();

    // New DHCP IP 10.70.4.205 -> updates pcs.json, logs, emits pcsChanged, and syncs AgentHub
    const logs: Array<{ id: number; level: string; msg: string }> = [];
    let synced = 0;
    let emittedPcs: PcRecord[] | null = null;
    const fakeHub = {
      adminLog: (id: number, level: string, msg: string) => logs.push({ id, level, msg }),
      sync: () => {
        synced++;
      },
      emit: ((ev: string, pcs: PcRecord[]) => {
        if (ev === 'pcsChanged') emittedPcs = pcs;
        return true;
      }) as never,
    };

    const match = handleBeaconPacket(rawPacket, '10.70.4.205', store, fakeHub);
    expect(match).toMatchObject({ oldIp: '10.70.4.112', newIp: '10.70.4.205', mac: '30:56:0f:3e:93:88' });
    expect(store.pcs.find((p) => p.id === 1)?.ip).toBe('10.70.4.205');
    expect(new AdminStore(dir).pcs.find((p) => p.id === 1)?.ip).toBe('10.70.4.205');
    expect(logs).toEqual([
      {
        id: 1,
        level: 'info',
        msg: 'Виявлено зміну IP по MAC: 10.70.4.112 → 10.70.4.205',
      },
    ]);
    expect(synced).toBe(1);
    expect(emittedPcs).not.toBeNull();
  });
});

describe('map colours', () => {
  const rt = (over: Omit<Partial<PcRuntime>, 'status'> & { status?: Partial<NonNullable<PcRuntime['status']>> | null }): PcRuntime =>
    ({
      pcId: 1,
      link: 'online',
      info: null,
      sleeping: false,
      lastSeen: null,
      lastError: null,
      wolSentAt: null,
      ...over,
      status: over.status === null ? null : { state: 'idle', job: null, lastJob: null, nextRunAt: null, pendingPower: null, configRev: null, steamcmdInstalled: true, dryRun: false, ...over.status },
    }) as PcRuntime;

  it('maps runtime state to the legend', () => {
    expect(mapTone(undefined, false)).toBe('empty');
    expect(mapTone(undefined, true)).toBe('offline');
    expect(mapTone(rt({ link: 'offline', status: null, sleeping: true }), true)).toBe('sleep');
    expect(mapTone(rt({ status: { occupancy: 'free' } }), true)).toBe('free');
    expect(mapTone(rt({ status: { occupancy: 'occupied' } }), true)).toBe('busy');
    expect(mapTone(rt({ status: { occupancy: 'unknown' } }), true)).toBe('online');
    expect(mapTone(rt({ status: { state: 'updating' } }), true)).toBe('work');
    expect(mapTone(rt({ status: { state: 'cleaning' } }), true)).toBe('work');
    expect(mapTone(rt({ link: 'auth-failed', status: null }), true)).toBe('error');
  });
});
