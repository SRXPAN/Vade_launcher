/**
 * Club floor map shared across the admin dashboard, local TV server, and public website.
 *
 * Coordinates are in grid units, origin top-left:
 *  - PC slots occupy one cell: x = column, y = row (integers);
 *  - walls run along grid lines between corner points (integers);
 *  - landmarks and labels are centre points, snapped to half a cell.
 * A slot is keyed by the table number, so a slot without a PC in pcs.json is drawn as an inactive place.
 */
import { deriveSiteEndpointUrl } from './siteUrl';
import { isWifiQrText, looksLikeWifiLabel } from './tv';

export type LandmarkKind =
  | 'entrance'
  | 'reception'
  | 'wc'
  | 'extinguisher'
  | 'bar'
  | 'sofa'
  | 'console'
  | 'server'
  | 'exit'
  | 'stairs'
  | 'playstation'
  | 'pouf'
  | 'fridge';
export type Rotation = 0 | 90 | 180 | 270;

export interface MapPcSlot {
  id: number;
  x: number;
  y: number;
}

export interface MapWall {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MapLandmark {
  id: string;
  kind: LandmarkKind;
  x: number;
  y: number;
  /** Rotation in 90° clockwise steps */
  rot: Rotation;
}

export interface MapLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  /** Zone the label names: colours it like the zone tag */
  zone?: string;
}

/** A grid cell [column, row]. */
export type MapCell = [number, number];

export interface MapZoneBox {
  id: string;
  name: string;
  /** Bounding box in cells; the whole zone when it has no `cells` */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Hex colour (#rrggbb) for the translucent zone fill and border */
  color: string;
  /**
   * Any shape: the cells of the zone (inside x/y/w/h, which is then their bounding box). Missing = the full rectangle.
   * Older kiosks / site pages that do not know it draw the bounding box.
   */
  cells?: MapCell[];
  /** Where the zone name tag sits (its top-left corner, grid units, half-cell steps). Missing = the zone's first cell. */
  tagX?: number;
  tagY?: number;
}

export interface MapLayout {
  version: 1;
  cols: number;
  rows: number;
  pcs: MapPcSlot[];
  walls: MapWall[];
  landmarks: MapLandmark[];
  labels: MapLabel[];
  zones: MapZoneBox[];
}

export const LANDMARK_KINDS: LandmarkKind[] = [
  'entrance',
  'exit',
  'reception',
  'wc',
  'stairs',
  'bar',
  'fridge',
  'sofa',
  'pouf',
  'console',
  'playstation',
  'server',
  'extinguisher',
];

export const LANDMARK_TITLES: Record<LandmarkKind, string> = {
  entrance: 'Вхід',
  exit: 'Вихід / Двері',
  reception: 'Рецепція / адмін',
  wc: 'Туалет (WC)',
  bar: 'Бар',
  fridge: 'Холодильник',
  stairs: 'Сходи',
  pouf: 'Пуфік',
  playstation: 'PlayStation',
  sofa: 'Диван / Зона очікування',
  console: 'Консольна зона (PS5)',
  server: 'Серверна / Роутер',
  extinguisher: 'Вогнегасник',
};

export const ZONE_COLORS = [
  { label: 'Синій', value: '#4f8cff' },
  { label: 'Фіолетовий', value: '#9a8bff' },
  { label: 'Золотий (VIP)', value: '#eab308' },
  { label: 'Смарагдовий', value: '#10b981' },
  { label: 'Помаранчевий', value: '#f97316' },
  { label: 'Червоний', value: '#ef4444' },
  { label: 'Бірюзовий', value: '#06b6d4' },
  { label: 'Сірий', value: '#64748b' },
] as const;

export const MAX_MAP_LAYOUT_BYTES = 256 * 1024;

/**
 * Local editor / storage limits. Never make these stricter than a released version:
 * saved map_layout.json files and backups are clamped to them on load, so a tighter limit drops PCs and walls.
 */
export const MAP_LIMITS = {
  minCols: 6,
  maxCols: 80,
  minRows: 4,
  maxRows: 64,
  maxPcs: 500,
  maxWalls: 2000,
  maxLandmarks: 200,
  maxLabels: 200,
  maxZones: 50,
  maxZoneCells: 1024,
  maxLabelLength: 40,
  maxZoneNameLength: 40,
} as const;

/**
 * Limits of the public website map (/api/map-layout); used only when publishing and by the website sanitizer
 * (`sanitizePublicMapLayout`, generated into the site's functions/_lib/map-schema.js). Keep in sync with the club website.
 */
export const PUBLIC_MAP_LIMITS = {
  minCols: 6,
  maxCols: 64,
  minRows: 4,
  maxRows: 64,
  maxPcs: 500,
  maxPcId: 99_999,
  maxWalls: 2000,
  maxLandmarks: 200,
  maxLabels: 200,
  maxZones: 50,
  maxZoneCells: 1024,
  maxLabelLength: 40,
  maxZoneNameLength: 40,
} as const;

/** The website shows live status for at most this many PCs. */
export const PUBLIC_MAP_STATUS_CAP = 100;

/* ------------------------------------------------------------------ */
/* Seed: the real club hall                                            */
/* ------------------------------------------------------------------ */

const row = (ids: number[], x0: number, y: number): MapPcSlot[] => ids.map((id, i) => ({ id, x: x0 + i, y }));
const column = (ids: number[], x: number, y0: number): MapPcSlot[] => ids.map((id, i) => ({ id, x, y: y0 + i }));
const w = (x1: number, y1: number, x2: number, y2: number): MapWall => ({ x1, y1, x2, y2 });

/**
 * 24×14 cells. Left: entrance (top) and reception; bottom-left block 6–9 / 12–17;
 * centre: column 1–5 with the WC to its left, pair 10–11 at the bottom;
 * centre-right: Stream booths 18 and 19; middle-right room 21 22 / 20 / 24 23; far right: column 25–29.
 */
export function defaultMapLayout(): MapLayout {
  return {
    version: 1,
    cols: 24,
    rows: 14,
    pcs: [
      ...column([1, 2, 3, 4, 5], 10, 1),
      ...row([6, 7, 8, 9], 1, 10),
      ...row([12, 13, 14, 15, 16, 17], 1, 12),
      ...row([10, 11], 9, 12),
      { id: 18, x: 13, y: 6 },
      { id: 19, x: 13, y: 9 },
      ...row([21, 22], 17, 2),
      { id: 20, x: 17, y: 3 },
      ...row([24, 23], 17, 8),
      ...column([25, 26, 27, 28, 29], 22, 2),
    ],
    walls: [
      // outer walls, entrance gap at the top-left (x 1..3)
      w(0, 0, 1, 0),
      w(3, 0, 24, 0),
      w(24, 0, 24, 14),
      w(0, 14, 24, 14),
      w(0, 0, 0, 14),
      // WC, door on the left
      w(7, 4, 9, 4),
      w(9, 4, 9, 7),
      w(7, 7, 9, 7),
      w(7, 4, 7, 5),
      w(7, 6, 7, 7),
      // Stream booths (18 above, 19 below), doors on the left
      w(12, 5, 15, 5),
      w(12, 8, 15, 8),
      w(12, 11, 15, 11),
      w(15, 5, 15, 11),
      w(12, 5, 12, 6),
      w(12, 7, 12, 9),
      w(12, 10, 12, 11),
      // middle-right room, door on the left (y 2..4)
      w(15, 0, 15, 2),
      w(15, 4, 15, 5),
      w(15, 11, 20, 11),
      w(20, 0, 20, 11),
    ],
    landmarks: [
      { id: 'entrance', kind: 'entrance', x: 2, y: 1, rot: 0 },
      { id: 'reception', kind: 'reception', x: 1.5, y: 6, rot: 0 },
      { id: 'wc', kind: 'wc', x: 8, y: 5.5, rot: 0 },
      { id: 'extinguisher-1', kind: 'extinguisher', x: 11.5, y: 0.5, rot: 0 },
      { id: 'extinguisher-2', kind: 'extinguisher', x: 23.5, y: 13.5, rot: 0 },
    ],
    labels: [
      { id: 'zone-hall', text: 'Regular', x: 3, y: 9.5, zone: 'Regular' },
      { id: 'zone-stream', text: 'Stream', x: 13.5, y: 4.5, zone: 'Stream' },
      { id: 'zone-room', text: 'Regular', x: 18, y: 5.5, zone: 'Regular' },
      { id: 'zone-right', text: 'Regular', x: 22.5, y: 1.5, zone: 'Regular' },
    ],
    zones: [],
  };
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const half = (v: number) => Math.round(v * 2) / 2;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/* ------------------------------------------------------------------ */
/* Zone shapes                                                         */
/* ------------------------------------------------------------------ */

/** The geometry fields of a zone (local or public). */
export interface ZoneShape {
  x: number;
  y: number;
  w: number;
  h: number;
  cells?: ReadonlyArray<readonly [number, number]> | null;
  tagX?: number;
  tagY?: number;
}

const cellKey = (x: number, y: number) => `${x},${y}`;

/** True when the zone has its own cell list (any shape) rather than the plain rectangle. */
export function zoneHasCells(z: Pick<ZoneShape, 'cells'>): boolean {
  return Array.isArray(z.cells) && z.cells.length > 0;
}

/** The cells of a zone: its own `cells`, or every cell of its rectangle (row by row). */
export function zoneCells(z: ZoneShape): MapCell[] {
  if (zoneHasCells(z)) return z.cells!.map(([x, y]) => [x, y] as MapCell);
  const out: MapCell[] = [];
  for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) out.push([x, y]);
  return out;
}

/** True when grid cell (x, y) belongs to the zone. */
export function zoneContainsCell(z: ZoneShape, x: number, y: number): boolean {
  if (x < z.x || x >= z.x + z.w || y < z.y || y >= z.y + z.h) return false;
  if (!zoneHasCells(z)) return true;
  return z.cells!.some(([cx, cy]) => cx === x && cy === y);
}

/**
 * Cleans a cell list: integer cells inside the grid, no duplicates, at most `max`, row by row. Returns the bounding
 * box, plus `cells` only when they do not fill it (a full rectangle needs no list). null = no valid cell.
 */
export function normalizeZoneCells(
  raw: unknown,
  cols: number,
  rows: number,
  max: number = MAP_LIMITS.maxZoneCells,
): { x: number; y: number; w: number; h: number; cells?: MapCell[] } | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const cells: MapCell[] = [];
  for (const c of raw) {
    if (!Array.isArray(c) || c.length < 2) continue;
    const x = num(c[0]);
    const y = num(c[1]);
    if (x === null || y === null || !Number.isInteger(x) || !Number.isInteger(y)) continue;
    if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
    const k = cellKey(x, y);
    if (seen.has(k)) continue;
    seen.add(k);
    cells.push([x, y]);
    if (cells.length >= max) break;
  }
  if (!cells.length) return null;
  cells.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of cells) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  return cells.length === box.w * box.h ? box : { ...box, cells };
}

/** Top-left of the zone's name tag in grid units: tagX / tagY, else the zone's first cell (top row, leftmost). */
export function zoneTagPoint(z: ZoneShape): { x: number; y: number } {
  if (typeof z.tagX === 'number' && typeof z.tagY === 'number' && Number.isFinite(z.tagX) && Number.isFinite(z.tagY)) {
    return { x: z.tagX, y: z.tagY };
  }
  if (zoneHasCells(z)) {
    let best = z.cells![0];
    for (const c of z.cells!) if (c[1] < best[1] || (c[1] === best[1] && c[0] < best[0])) best = c;
    return { x: best[0], y: best[1] };
  }
  return { x: z.x, y: z.y };
}

type Pt = [number, number];
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * SVG path (px; `cell` px per grid cell) around the zone's cells, `inset` px inside the cell edges, corners rounded by
 * `radius` px. Any shape works: holes and separate pieces become extra sub-paths (draw with fill-rule="evenodd").
 */
export function zoneOutlinePath(z: ZoneShape, cell: number, inset = 4, radius = 10): string {
  const cells = zoneCells(z);
  const set = new Set(cells.map(([x, y]) => cellKey(x, y)));
  const has = (x: number, y: number) => set.has(cellKey(x, y));
  // Boundary edges, walked with the zone on the right-hand side (screen coordinates, y down).
  const outs = new Map<string, Pt[]>();
  const add = (a: Pt, b: Pt) => {
    const k = cellKey(a[0], a[1]);
    const list = outs.get(k);
    if (list) list.push(b);
    else outs.set(k, [b]);
  };
  for (const [x, y] of cells) {
    if (!has(x, y - 1)) add([x, y], [x + 1, y]);
    if (!has(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
    if (!has(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
    if (!has(x - 1, y)) add([x, y + 1], [x, y]);
  }
  const dirOf = (a: Pt, b: Pt): Pt => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
  const loops: Pt[][] = [];
  for (;;) {
    let startKey: string | null = null;
    for (const [k, list] of outs) {
      if (list.length) {
        startKey = k;
        break;
      }
    }
    if (startKey === null) break;
    const start = startKey.split(',').map(Number) as Pt;
    const loop: Pt[] = [start];
    let cur = start;
    let prev: Pt | null = null;
    for (let guard = 0; guard < 100_000; guard++) {
      const list = outs.get(cellKey(cur[0], cur[1]));
      if (!list || !list.length) break;
      let idx = 0;
      if (list.length > 1 && prev) {
        // Where two cells touch only at a corner, turn right: each piece keeps its own outline.
        const right: Pt = [-prev[1], prev[0]];
        const found = list.findIndex((p) => {
          const d = dirOf(cur, p);
          return d[0] === right[0] && d[1] === right[1];
        });
        if (found >= 0) idx = found;
      }
      const next = list.splice(idx, 1)[0];
      prev = dirOf(cur, next);
      cur = next;
      if (cur[0] === start[0] && cur[1] === start[1]) break;
      loop.push(cur);
    }
    // Drop points in the middle of a straight run.
    const simple = loop.filter((v, i) => {
      const p = loop[(i - 1 + loop.length) % loop.length];
      const q = loop[(i + 1) % loop.length];
      const a = dirOf(p, v);
      const b = dirOf(v, q);
      return a[0] !== b[0] || a[1] !== b[1];
    });
    if (simple.length >= 4) loops.push(simple);
  }

  let d = '';
  for (const loop of loops) {
    const n = loop.length;
    // Move every corner `inset` px inwards (sum of the right-hand normals of its two edges).
    const pts: Pt[] = loop.map((v, i) => {
      const din = dirOf(loop[(i - 1 + n) % n], v);
      const dout = dirOf(v, loop[(i + 1) % n]);
      return [v[0] * cell + inset * (-din[1] - dout[1]), v[1] * cell + inset * (din[0] + dout[0])];
    });
    pts.forEach((v, i) => {
      const p = pts[(i - 1 + n) % n];
      const q = pts[(i + 1) % n];
      const lin = Math.hypot(v[0] - p[0], v[1] - p[1]);
      const lout = Math.hypot(q[0] - v[0], q[1] - v[1]);
      const r = Math.max(0, Math.min(radius, lin / 2, lout / 2));
      const a: Pt = [v[0] - ((v[0] - p[0]) / (lin || 1)) * r, v[1] - ((v[1] - p[1]) / (lin || 1)) * r];
      const b: Pt = [v[0] + ((q[0] - v[0]) / (lout || 1)) * r, v[1] + ((q[1] - v[1]) / (lout || 1)) * r];
      d += `${i === 0 ? 'M' : 'L'}${round2(a[0])} ${round2(a[1])}Q${round2(v[0])} ${round2(v[1])} ${round2(b[0])} ${round2(b[1])}`;
    });
    d += 'Z';
  }
  return d;
}

/** Smallest grid that still contains every element (the editor never shrinks below it). */
export function minGridSize(l: {
  pcs: readonly MapPcSlot[];
  walls: readonly MapWall[];
  landmarks: readonly (MapLandmark | PublicMapLandmark)[];
  labels: readonly (MapLabel | PublicMapLabel)[];
  zones?: readonly (MapZoneBox | PublicMapZoneBox)[];
}): { cols: number; rows: number } {
  let cols: number = MAP_LIMITS.minCols;
  let rows: number = MAP_LIMITS.minRows;
  for (const p of l.pcs) {
    cols = Math.max(cols, p.x + 1);
    rows = Math.max(rows, p.y + 1);
  }
  for (const s of l.walls) {
    cols = Math.max(cols, s.x1, s.x2);
    rows = Math.max(rows, s.y1, s.y2);
  }
  for (const m of [...l.landmarks, ...l.labels]) {
    cols = Math.max(cols, Math.ceil(m.x + 0.5));
    rows = Math.max(rows, Math.ceil(m.y + 0.5));
  }
  for (const z of l.zones ?? []) {
    cols = Math.max(cols, z.x + z.w);
    rows = Math.max(rows, z.y + z.h);
  }
  return { cols, rows };
}

function cleanId(v: unknown, used: Set<string>, prefix: string): string {
  let id = typeof v === 'string' ? v.trim().slice(0, 40) : '';
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`)) n++;
    id = `${prefix}-${n}`;
  }
  used.add(id);
  return id;
}

/**
 * Normalises a layout from disk or from the renderer: drops broken entries, duplicate table numbers,
 * two slots in one cell, zero-length or diagonal walls; clamps everything into the grid.
 * Throws only when the input is not a layout object at all.
 */
export function sanitizeMapLayout(input: unknown): MapLayout {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Некоректна карта клубу');
  const src = input as Record<string, unknown>;
  const arr = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];

  const cols = Math.round(clamp(num(src.cols) ?? 24, MAP_LIMITS.minCols, MAP_LIMITS.maxCols));
  const rows = Math.round(clamp(num(src.rows) ?? 14, MAP_LIMITS.minRows, MAP_LIMITS.maxRows));

  const pcs: MapPcSlot[] = [];
  const ids = new Set<number>();
  const cells = new Set<string>();
  for (const p of arr(src.pcs)) {
    const id = num(p.id);
    const x = num(p.x);
    const y = num(p.y);
    if (id == null || x == null || y == null || !Number.isInteger(id) || id <= 0 || ids.has(id)) continue;
    const cx = Math.round(clamp(x, 0, cols - 1));
    const cy = Math.round(clamp(y, 0, rows - 1));
    if (cells.has(`${cx},${cy}`)) continue;
    ids.add(id);
    cells.add(`${cx},${cy}`);
    pcs.push({ id, x: cx, y: cy });
    if (pcs.length >= MAP_LIMITS.maxPcs) break;
  }

  const walls: MapWall[] = [];
  const seen = new Set<string>();
  for (const s of arr(src.walls)) {
    const c = [s.x1, s.y1, s.x2, s.y2].map(num);
    if (c.some((v) => v == null)) continue;
    let [x1, y1, x2, y2] = c.map((v, i) => Math.round(clamp(v!, 0, i % 2 ? rows : cols)));
    if (x1 !== x2 && y1 !== y2) continue; // walls are horizontal or vertical
    if (x1 === x2 && y1 === y2) continue;
    if (x1 > x2 || y1 > y2) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const key = `${x1},${y1},${x2},${y2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    walls.push({ x1, y1, x2, y2 });
    if (walls.length >= MAP_LIMITS.maxWalls) break;
  }

  const landmarkIds = new Set<string>();
  const landmarks: MapLandmark[] = [];
  for (const m of arr(src.landmarks)) {
    const kind = m.kind as LandmarkKind;
    const x = num(m.x);
    const y = num(m.y);
    if (!LANDMARK_KINDS.includes(kind) || x == null || y == null) continue;
    const rot = ([0, 90, 180, 270] as const).find((r) => r === m.rot) ?? 0;
    landmarks.push({ id: cleanId(m.id, landmarkIds, kind), kind, x: half(clamp(x, 0.5, cols - 0.5)), y: half(clamp(y, 0.5, rows - 0.5)), rot });
    if (landmarks.length >= MAP_LIMITS.maxLandmarks) break;
  }

  const labelIds = new Set<string>();
  const labels: MapLabel[] = [];
  for (const t of arr(src.labels)) {
    const text = typeof t.text === 'string' ? t.text.trim().slice(0, MAP_LIMITS.maxLabelLength) : '';
    const x = num(t.x);
    const y = num(t.y);
    if (!text || x == null || y == null) continue;
    const label: MapLabel = { id: cleanId(t.id, labelIds, 'label'), text, x: half(clamp(x, 0, cols)), y: half(clamp(y, 0, rows)) };
    if (typeof t.zone === 'string' && t.zone.trim()) label.zone = t.zone.trim().slice(0, MAP_LIMITS.maxZoneNameLength);
    labels.push(label);
    if (labels.length >= MAP_LIMITS.maxLabels) break;
  }

  const zoneIds = new Set<string>();
  const zones: MapZoneBox[] = [];
  for (const z of arr(src.zones)) {
    const shape = zoneShapeOf(z, cols, rows, MAP_LIMITS.maxZoneCells);
    if (!shape) continue;
    const name = typeof z.name === 'string' && z.name.trim() ? z.name.trim().slice(0, MAP_LIMITS.maxZoneNameLength) : 'Зона';
    const color = typeof z.color === 'string' && HEX_COLOR.test(z.color.trim()) ? z.color.trim().toLowerCase() : ZONE_COLORS[0].value;
    zones.push({ id: cleanId(z.id, zoneIds, 'zone'), name, ...shape, color, ...zoneTagOf(z, cols, rows) });
    if (zones.length >= MAP_LIMITS.maxZones) break;
  }

  return { version: 1, cols, rows, pcs, walls, landmarks, labels, zones };
}

/** Zone geometry from untrusted input: `cells` when valid (bounding box from them), else the x/y/w/h rectangle. */
function zoneShapeOf(
  z: Record<string, unknown>,
  cols: number,
  rows: number,
  maxCells: number,
): { x: number; y: number; w: number; h: number; cells?: MapCell[] } | null {
  const fromCells = z.cells !== undefined ? normalizeZoneCells(z.cells, cols, rows, maxCells) : null;
  if (fromCells) return fromCells;
  const x = num(z.x);
  const y = num(z.y);
  const w = num(z.w);
  const h = num(z.h);
  if (x === null || y === null || w === null || h === null) return null;
  const zx = Math.round(clamp(x, 0, cols - 1));
  const zy = Math.round(clamp(y, 0, rows - 1));
  return { x: zx, y: zy, w: Math.round(clamp(w, 1, cols - zx)), h: Math.round(clamp(h, 1, rows - zy)) };
}

/** Name tag position: both coordinates or none, half-cell steps, inside the grid. */
function zoneTagOf(z: Record<string, unknown>, cols: number, rows: number): { tagX?: number; tagY?: number } {
  const tx = num(z.tagX);
  const ty = num(z.tagY);
  if (tx === null || ty === null) return {};
  return { tagX: half(clamp(tx, 0, cols - 1)), tagY: half(clamp(ty, 0, rows - 0.5)) };
}

/* ------------------------------------------------------------------ */
/* Public website map                                                  */
/* ------------------------------------------------------------------ */

export type PublicMapLandmark = Omit<MapLandmark, 'id'>;
export type PublicMapLabel = Omit<MapLabel, 'id'>;
export type PublicMapZoneBox = Omit<MapZoneBox, 'id'>;

/** The map as the public website sees it: geometry and table numbers only, no element ids. */
export interface PublicMapLayout {
  version: 1;
  cols: number;
  rows: number;
  pcs: MapPcSlot[];
  walls: MapWall[];
  landmarks: PublicMapLandmark[];
  labels: PublicMapLabel[];
  zones: PublicMapZoneBox[];
}

export type PublicMapErrorCode = 'map_too_large';
export type PublicMapResult = { ok: true; layout: PublicMapLayout } | { ok: false; code: PublicMapErrorCode };

/** Control, zero-width and bidi characters removed from public map texts. Keep in sync with the club website. */
const PUBLIC_TEXT_STRIP_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const PUBLIC_TEXT_MAX = 40;

/** Strips control / zero-width / bidi characters, trims and caps a public map text at 40 characters. */
export function cleanPublicMapText(v: unknown): string {
  return typeof v === 'string' ? v.replace(PUBLIC_TEXT_STRIP_RE, '').trim().slice(0, PUBLIC_TEXT_MAX) : '';
}

const looksLikeWifi = (v: unknown): boolean => looksLikeWifiLabel(v) || isWifiQrText(v);

const PUBLIC_LANDMARK_KINDS: ReadonlySet<string> = new Set(LANDMARK_KINDS.filter((k) => k !== 'server'));
const ROTATIONS: ReadonlySet<unknown> = new Set([0, 90, 180, 270]);

/**
 * Builds the public map for the club website from the local layout. The output is exactly what
 * `sanitizePublicMapLayout` (the website's sanitizer) returns for it, so the site stores it unchanged.
 * A grid larger than PUBLIC_MAP_LIMITS is shrunk when the content fits into it; otherwise the result is
 * `{ ok: false, code: 'map_too_large' }` and nothing should be published (content is never clamped away).
 */
export function toPublicMapLayout(input: unknown): PublicMapResult {
  const src = sanitizeMapLayout(input);
  const pcs = src.pcs.filter((p) => p.id >= 1 && p.id <= PUBLIC_MAP_LIMITS.maxPcId);
  if (pcs.length > PUBLIC_MAP_LIMITS.maxPcs) return { ok: false, code: 'map_too_large' };

  let { cols, rows } = src;
  if (cols > PUBLIC_MAP_LIMITS.maxCols || rows > PUBLIC_MAP_LIMITS.maxRows) {
    const need = minGridSize({
      pcs,
      walls: src.walls,
      landmarks: src.landmarks.filter((m) => PUBLIC_LANDMARK_KINDS.has(m.kind)),
      labels: src.labels.filter((l) => cleanPublicMapText(l.text) && !looksLikeWifi(l.text) && !looksLikeWifi(l.zone)),
      zones: src.zones,
    });
    if (need.cols > PUBLIC_MAP_LIMITS.maxCols || need.rows > PUBLIC_MAP_LIMITS.maxRows) return { ok: false, code: 'map_too_large' };
    cols = Math.min(cols, PUBLIC_MAP_LIMITS.maxCols);
    rows = Math.min(rows, PUBLIC_MAP_LIMITS.maxRows);
  }

  const layout = sanitizePublicMapLayout({ ...src, cols, rows });
  return layout ? { ok: true, layout } : { ok: false, code: 'map_too_large' };
}

/**
 * The club website's map sanitizer (POST and GET of /api/map-layout), generated into the site's
 * functions/_lib/map-schema.js. Rules:
 *  - the grid is clamped to PUBLIC_MAP_LIMITS (6..64 × 4..64); everything is clamped into the grid;
 *  - pcs keep only { id, x, y }; ids must be integers 1..99999; duplicates and two pcs in one cell are dropped;
 *  - walls / landmarks / labels / zones carry no `id`; 'server' landmarks are dropped;
 *  - texts lose control / zero-width / bidi characters, are trimmed and capped at 40 characters;
 *    a label whose raw text or zone mentions Wi-Fi / a password is dropped; such a zone keeps its box with an
 *    empty name; a blank zone name stays empty (the site does not caption it);
 *  - colours are #rrggbb (lower case), anything else becomes the default blue.
 * Returns null for non-objects, arrays and versions other than 1. Idempotent; never mutates the input.
 */
export function sanitizePublicMapLayout(input: unknown): PublicMapLayout | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const src = input as Record<string, unknown>;
  if (src.version !== undefined && src.version !== 1) return null;
  const L = PUBLIC_MAP_LIMITS;
  const arr = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : [];

  const cols = Math.round(clamp(num(src.cols) ?? 24, L.minCols, L.maxCols));
  const rows = Math.round(clamp(num(src.rows) ?? 14, L.minRows, L.maxRows));

  const pcs: MapPcSlot[] = [];
  const pcIds = new Set<number>();
  const cells = new Set<string>();
  for (const p of arr(src.pcs)) {
    const id = num(p.id);
    const x = num(p.x);
    const y = num(p.y);
    if (id === null || x === null || y === null || !Number.isInteger(id) || id < 1 || id > L.maxPcId || pcIds.has(id)) continue;
    const cx = Math.round(clamp(x, 0, cols - 1));
    const cy = Math.round(clamp(y, 0, rows - 1));
    const cellKey = `${cx},${cy}`;
    if (cells.has(cellKey)) continue;
    pcIds.add(id);
    cells.add(cellKey);
    pcs.push({ id, x: cx, y: cy });
    if (pcs.length >= L.maxPcs) break;
  }

  const walls: MapWall[] = [];
  const wallKeys = new Set<string>();
  for (const s of arr(src.walls)) {
    const c = [num(s.x1), num(s.y1), num(s.x2), num(s.y2)];
    if (c.some((v) => v === null)) continue;
    let [x1, y1, x2, y2] = c.map((v, i) => Math.round(clamp(v!, 0, i % 2 ? rows : cols)));
    if (x1 !== x2 && y1 !== y2) continue;
    if (x1 === x2 && y1 === y2) continue;
    if (x1 > x2 || y1 > y2) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const key = `${x1},${y1},${x2},${y2}`;
    if (wallKeys.has(key)) continue;
    wallKeys.add(key);
    walls.push({ x1, y1, x2, y2 });
    if (walls.length >= L.maxWalls) break;
  }

  const landmarks: PublicMapLandmark[] = [];
  for (const m of arr(src.landmarks)) {
    const kind = typeof m.kind === 'string' ? m.kind : '';
    const x = num(m.x);
    const y = num(m.y);
    if (!PUBLIC_LANDMARK_KINDS.has(kind) || x === null || y === null) continue;
    const rot = (ROTATIONS.has(m.rot) ? m.rot : 0) as Rotation;
    landmarks.push({ kind: kind as LandmarkKind, x: half(clamp(x, 0.5, cols - 0.5)), y: half(clamp(y, 0.5, rows - 0.5)), rot });
    if (landmarks.length >= L.maxLandmarks) break;
  }

  const labels: PublicMapLabel[] = [];
  for (const t of arr(src.labels)) {
    if (looksLikeWifi(t.text) || looksLikeWifi(t.zone)) continue;
    const text = cleanPublicMapText(t.text);
    const x = num(t.x);
    const y = num(t.y);
    if (!text || x === null || y === null) continue;
    const label: PublicMapLabel = { text, x: half(clamp(x, 0, cols)), y: half(clamp(y, 0, rows)) };
    const zone = cleanPublicMapText(t.zone);
    if (zone) label.zone = zone;
    labels.push(label);
    if (labels.length >= L.maxLabels) break;
  }

  const zones: PublicMapZoneBox[] = [];
  for (const z of arr(src.zones)) {
    const shape = zoneShapeOf(z, cols, rows, L.maxZoneCells);
    if (!shape) continue;
    const name = looksLikeWifi(z.name) ? '' : cleanPublicMapText(z.name);
    const color = typeof z.color === 'string' && HEX_COLOR.test(z.color.trim()) ? z.color.trim().toLowerCase() : ZONE_COLORS[0].value;
    zones.push({ name, ...shape, color, ...zoneTagOf(z, cols, rows) });
    if (zones.length >= L.maxZones) break;
  }

  return { version: 1, cols, rows, pcs, walls, landmarks, labels, zones };
}

/** Derives the club website map layout endpoint (/api/map-layout) from the configured site webhook URL. */
export function deriveMapLayoutUrl(siteStatusUrl: string): string | null {
  return deriveSiteEndpointUrl(siteStatusUrl, '/api/map-layout');
}
