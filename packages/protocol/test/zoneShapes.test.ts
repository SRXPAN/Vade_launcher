import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  normalizeZoneCells,
  sanitizeMapLayout,
  sanitizePublicMapLayout,
  toPublicMapLayout,
  zoneCells,
  zoneContainsCell,
  zoneOutlinePath,
  zoneTagPoint,
  type ZoneShape,
} from '../src';

const SHAPES: Record<string, ZoneShape> = {
  rect: { x: 1, y: 1, w: 3, h: 2 },
  L: { x: 0, y: 0, w: 3, h: 3, cells: [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2]] },
  hole: { x: 0, y: 0, w: 3, h: 3, cells: [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]] },
  diagonal: { x: 0, y: 0, w: 2, h: 2, cells: [[0, 0], [1, 1]] },
  tagged: { x: 2, y: 2, w: 2, h: 1, cells: [[2, 2], [3, 2]], tagX: 5.5, tagY: 0 },
};

const subpaths = (d: string) => (d.match(/M/g) || []).length;

describe('zone shapes (cells) and movable name tags', () => {
  it('a zone without cells is its rectangle; with cells, only those cells', () => {
    expect(zoneCells(SHAPES.rect)).toHaveLength(6);
    expect(zoneContainsCell(SHAPES.rect, 3, 2)).toBe(true);
    expect(zoneContainsCell(SHAPES.rect, 4, 2)).toBe(false);
    expect(zoneContainsCell(SHAPES.L, 0, 2)).toBe(true);
    expect(zoneContainsCell(SHAPES.L, 1, 1)).toBe(false); // inside the bounding box, not in the zone
  });

  it('outlines any shape: one loop, a hole as a second loop, corner-touching pieces apart', () => {
    expect(subpaths(zoneOutlinePath(SHAPES.rect, 60))).toBe(1);
    expect(subpaths(zoneOutlinePath(SHAPES.L, 60))).toBe(1);
    expect(subpaths(zoneOutlinePath(SHAPES.hole, 60))).toBe(2);
    expect(subpaths(zoneOutlinePath(SHAPES.diagonal, 60))).toBe(2);
    // the L has 6 corners -> 6 rounded corners (Q commands)
    expect((zoneOutlinePath(SHAPES.L, 60).match(/Q/g) || []).length).toBe(6);
    // inset: the rectangle starts 4 px inside its top-left corner (rounded by 10 px)
    expect(zoneOutlinePath(SHAPES.rect, 60, 4, 10)).toMatch(/^M64 74Q64 64 74 64/);
  });

  it('the name tag sits where it was put, else at the first cell of the top row', () => {
    expect(zoneTagPoint(SHAPES.rect)).toEqual({ x: 1, y: 1 });
    expect(zoneTagPoint(SHAPES.L)).toEqual({ x: 0, y: 0 });
    expect(zoneTagPoint({ x: 0, y: 0, w: 3, h: 2, cells: [[2, 0], [0, 1], [1, 1]] })).toEqual({ x: 2, y: 0 });
    expect(zoneTagPoint(SHAPES.tagged)).toEqual({ x: 5.5, y: 0 });
  });

  it('cleans cell lists: inside the grid, no duplicates, bounding box, a full rectangle drops its list', () => {
    expect(normalizeZoneCells([[1, 1], [1, 1], [2, 1], [99, 1], [1.5, 2], 'x'], 10, 10)).toEqual({ x: 1, y: 1, w: 2, h: 1 });
    expect(normalizeZoneCells([[3, 2], [1, 1], [1, 2]], 10, 10)).toEqual({ x: 1, y: 1, w: 3, h: 2, cells: [[1, 1], [1, 2], [3, 2]] });
    expect(normalizeZoneCells([], 10, 10)).toBeNull();
    expect(normalizeZoneCells('nope', 10, 10)).toBeNull();
    expect(normalizeZoneCells([[0, 0], [1, 0], [2, 0]], 10, 10, 2)).toEqual({ x: 0, y: 0, w: 2, h: 1 });
  });

  it('local and public sanitizers keep cells and the tag; the box follows the cells', () => {
    const raw = {
      version: 1,
      cols: 10,
      rows: 8,
      pcs: [],
      walls: [],
      landmarks: [],
      labels: [],
      zones: [
        { id: 'z1', name: 'Bootcamp 1', color: '#10B981', x: 0, y: 0, w: 1, h: 1, cells: [[2, 2], [2, 3], [3, 3]], tagX: 4.26, tagY: 1 },
        { id: 'z2', name: 'Old', color: '#4f8cff', x: 1, y: 1, w: 2, h: 2 },
        { id: 'z3', name: 'Tag only', color: '#4f8cff', x: 5, y: 5, w: 2, h: 2, tagX: 99, tagY: -3 },
      ],
    };
    const local = sanitizeMapLayout(raw);
    expect(local.zones[0]).toMatchObject({ x: 2, y: 2, w: 2, h: 2, cells: [[2, 2], [2, 3], [3, 3]], tagX: 4.5, tagY: 1, color: '#10b981' });
    expect(local.zones[1]).toEqual({ id: 'z2', name: 'Old', color: '#4f8cff', x: 1, y: 1, w: 2, h: 2 });
    expect(local.zones[2]).toMatchObject({ tagX: 9, tagY: 0 });
    const pub = toPublicMapLayout(local);
    expect(pub.ok).toBe(true);
    if (!pub.ok) return;
    expect(pub.layout.zones[0]).toEqual({ name: 'Bootcamp 1', x: 2, y: 2, w: 2, h: 2, cells: [[2, 2], [2, 3], [3, 3]], color: '#10b981', tagX: 4.5, tagY: 1 });
    // the website sanitizer stores it unchanged (idempotent)
    expect(sanitizePublicMapLayout(pub.layout)).toEqual(pub.layout);
  });

  it("the club website's club-map.js draws the same outlines and tags (when the site repo is next to this one)", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const file = path.resolve(here, '../../../../VADE_Cyber_Club/vade/club-map.js');
    if (!fs.existsSync(file)) return;
    const src = fs.readFileSync(file, 'utf8');
    const start = src.indexOf('  const zoneHasCells =');
    const end = src.indexOf('  const SLOTS = [');
    expect(start, 'zone helpers in club-map.js').toBeGreaterThan(0);
    const ctx: Record<string, unknown> = {};
    vm.runInNewContext(`${src.slice(start, end)}\nthis.out = { zoneOutlinePath, zoneTagPoint, zoneContainsCell };`, ctx);
    const site = ctx.out as {
      zoneOutlinePath: (z: ZoneShape, cell: number, inset: number, radius: number) => string;
      zoneTagPoint: (z: ZoneShape) => { x: number; y: number };
      zoneContainsCell: (z: ZoneShape, x: number, y: number) => boolean;
    };
    for (const [name, z] of Object.entries(SHAPES)) {
      expect(site.zoneOutlinePath(z, 60, 4, 10), name).toBe(zoneOutlinePath(z, 60, 4, 10));
      expect(site.zoneTagPoint(z), name).toEqual(zoneTagPoint(z));
      for (let x = 0; x < 4; x++) for (let y = 0; y < 3; y++) expect(site.zoneContainsCell(z, x, y), `${name} ${x},${y}`).toBe(zoneContainsCell(z, x, y));
    }
  });
});
