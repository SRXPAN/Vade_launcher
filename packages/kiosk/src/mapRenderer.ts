import { zoneContainsCell, zoneHasCells, zoneOutlinePath, zoneTagPoint } from '../../protocol/src/mapLayout';
import type { ExternalClubMapApi, MapLayoutV1, StatusPcItem } from './config';
import { esc } from './i18n';

const CELL = 60;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface MapLabels {
  entrance?: string;
  admin?: string;
  wc?: string;
  exit?: string;
  bar?: string;
  lounge?: string;
  console?: string;
  stairs?: string;
  playstation?: string;
  fridge?: string;
  regular?: string;
  stream?: string;
  mapAria?: string;
}

export interface MapRenderOptions {
  interactive?: boolean;
  svgClass?: string;
  labels?: MapLabels;
}

export interface IndexedPc extends StatusPcItem {
  num: number;
  state: string;
}

export interface MapRenderer {
  normState: (state: unknown) => string;
  indexPcs: (pcs: StatusPcItem[]) => Map<number, IndexedPc>;
  renderSvg: (byNum: Map<number, IndexedPc>, opts?: MapRenderOptions) => string;
  onLayoutChange: (cb: () => void) => () => void;
  loadRemoteLayout: (force?: boolean) => Promise<boolean>;
  setLayout: (raw: unknown) => boolean;
  /**
   * Settles once the first /api/map-layout attempt finished (success or failure) or any attempt applied a layout,
   * but after at most `maxWaitMs`. The first map render waits for it, so the placeholder never flashes.
   */
  whenLayoutReady: (maxWaitMs?: number) => Promise<void>;
}

/** Largest grid the kiosk draws: the local editor limit (LAN server); the website never sends more than 64. */
const MAX_LAYOUT_COLS = 80;
const MAX_LAYOUT_ROWS = 64;
const MAX_PC_ID = 99_999;

/** Normalizes raw PC status string to `free` | `busy` | `reserved` | `maintenance` | `offline`. */
export function normState(state: unknown): string {
  const s = String(state || '').toLowerCase();
  if (s === 'occupied') return 'busy';
  if (s === 'free' || s === 'busy' || s === 'reserved' || s === 'maintenance' || s === 'offline') return s;
  return 'offline';
}

/** Extracts numeric table ID from either LAN (`{ id: 1, pos: { x, y } }`) or site (`{ id: "vade:1", pos: 1 }`) payloads. */
export function extractNum(pc: StatusPcItem | null | undefined): number | null {
  if (!pc) return null;
  if (typeof pc.pos === 'number' && Number.isInteger(pc.pos) && pc.pos > 0) return pc.pos;
  if (typeof pc.id === 'number' && Number.isInteger(pc.id) && pc.id > 0) return pc.id;
  const m = String(pc.id ?? '').match(/(\d+)$/) || String(pc.name ?? '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

function defaultIndexPcs(pcs: StatusPcItem[]): Map<number, IndexedPc> {
  const map = new Map<number, IndexedPc>();
  if (!Array.isArray(pcs)) return map;
  for (const pc of pcs) {
    const n = extractNum(pc);
    if (n != null && !map.has(n)) {
      map.set(n, { ...pc, num: n, state: normState(pc.state) });
    }
  }
  return map;
}

function isValidLayout(raw: unknown): raw is MapLayoutV1 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return false;
  if (typeof obj.cols !== 'number' || !Number.isInteger(obj.cols) || obj.cols < 6 || obj.cols > MAX_LAYOUT_COLS) return false;
  if (typeof obj.rows !== 'number' || !Number.isInteger(obj.rows) || obj.rows < 4 || obj.rows > MAX_LAYOUT_ROWS) return false;
  if (!Array.isArray(obj.pcs) || obj.pcs.length > 500) return false;
  for (const p of obj.pcs) {
    if (!p || typeof p !== 'object') return false;
    const slot = p as Record<string, unknown>;
    if (
      typeof slot.id !== 'number' ||
      !Number.isInteger(slot.id) ||
      slot.id <= 0 ||
      slot.id > MAX_PC_ID ||
      typeof slot.x !== 'number' ||
      !Number.isFinite(slot.x) ||
      typeof slot.y !== 'number' ||
      !Number.isFinite(slot.y)
    ) {
      return false;
    }
  }
  if (obj.walls !== undefined && (!Array.isArray(obj.walls) || obj.walls.length > 2000)) return false;
  if (obj.landmarks !== undefined && (!Array.isArray(obj.landmarks) || obj.landmarks.length > 200)) return false;
  if (obj.labels !== undefined && (!Array.isArray(obj.labels) || obj.labels.length > 200)) return false;
  if (obj.zones !== undefined && (!Array.isArray(obj.zones) || obj.zones.length > 50)) return false;
  return true;
}

/** Keeps only the fields needed to draw (no element ids), like the website's club-map.js. */
function normalizeLayout(raw: MapLayoutV1): MapLayoutV1 {
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  return {
    version: 1,
    cols: raw.cols,
    rows: raw.rows,
    pcs: raw.pcs.map((p) => ({ id: p.id, x: p.x, y: p.y })),
    walls: (raw.walls || [])
      .filter((w) => w && Number.isFinite(w.x1) && Number.isFinite(w.y1) && Number.isFinite(w.x2) && Number.isFinite(w.y2))
      .map((w) => ({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 })),
    landmarks: (raw.landmarks || [])
      .filter((m) => m && typeof m.kind === 'string' && Number.isFinite(m.x) && Number.isFinite(m.y))
      .map((m) => ({ kind: m.kind, x: m.x, y: m.y, rot: m.rot })),
    labels: (raw.labels || [])
      .filter((l) => l && typeof l.text === 'string' && l.text.trim() && Number.isFinite(l.x) && Number.isFinite(l.y))
      .map((l) => ({ text: l.text, x: l.x, y: l.y, zone: str(l.zone) })),
    zones: (raw.zones || [])
      .filter((z) => z && Number.isFinite(z.x) && Number.isFinite(z.y) && Number.isFinite(z.w) && Number.isFinite(z.h))
      .map((z) => {
        const cells = Array.isArray(z.cells)
          ? z.cells.filter((c): c is [number, number] => Array.isArray(c) && Number.isInteger(c[0]) && Number.isInteger(c[1])).slice(0, 1024)
          : [];
        const tag = Number.isFinite(z.tagX) && Number.isFinite(z.tagY) ? { tagX: z.tagX, tagY: z.tagY } : {};
        return { name: str(z.name), x: z.x, y: z.y, w: z.w, h: z.h, color: str(z.color), ...(cells.length ? { cells } : {}), ...tag };
      }),
  };
}

/**
 * Picks the layout out of a /api/map-layout response: `{ ok, updatedAt, layout: MapLayout | null }`
 * or the old flat MapLayout (edge cache, LAN server). `undefined` = not a valid response.
 */
export function pickLayout(data: unknown): MapLayoutV1 | null | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const obj = data as Record<string, unknown>;
  if (obj.layout === null) return null;
  if (obj.layout && typeof obj.layout === 'object') return isValidLayout(obj.layout) ? obj.layout : undefined;
  if (obj.version === 1 && isValidLayout(obj)) return obj;
  return undefined;
}

function renderPcStation(
  slotNum: number,
  x: number,
  y: number,
  pc: IndexedPc | undefined,
  isStream: boolean,
): string {
  if (!pc) {
    return `
          <g class="map-pc-inactive" transform="translate(${x}, ${y})" aria-hidden="true">
            <rect class="map-pc-inactive__screen" x="-22" y="-17" width="44" height="26" rx="5"/>
            <text class="map-pc-inactive__num" x="0" y="-4" text-anchor="middle" dominant-baseline="central">${slotNum}</text>
            <rect class="map-pc-inactive__neck" x="-4" y="9" width="8" height="3.5" rx="1"/>
            <rect class="map-pc-inactive__led" x="-13" y="13.5" width="26" height="3.2" rx="1.6"/>
          </g>`;
  }
  const state = normState(pc.state);
  const cls = `map-pc map-pc--${state}${isStream ? ' map-pc--stream' : ''}`;
  return `
          <g class="${cls}" data-pc-num="${slotNum}" transform="translate(${x}, ${y})">
            <rect class="map-pc__screen" x="-22" y="-17" width="44" height="26" rx="5"/>
            <line class="map-pc__glint" x1="-16" y1="-13" x2="16" y2="-13"/>
            <text class="map-pc__num" x="0" y="-3.5" text-anchor="middle" dominant-baseline="central">${slotNum}</text>
            <rect class="map-pc__neck" x="-4" y="9" width="8" height="3.5" rx="1"/>
            <rect class="map-pc__led" x="-14" y="13.5" width="28" height="3.5" rx="1.75"/>
          </g>`;
}

function renderLandmark(
  m: MapLayoutV1['landmarks'][number],
  labels: MapLabels,
): string {
  const mx = m.x * CELL;
  const my = m.y * CELL;
  const rot = m.rot === 90 || m.rot === 180 || m.rot === 270 ? m.rot : 0;
  const rotAttr = rot ? ` transform="rotate(${rot})"` : '';
  // Captions come only from the localized labels; without one the landmark is drawn as an icon.
  const caption = (key: keyof MapLabels): string => (typeof labels[key] === 'string' ? (labels[key] as string) : '');

  let glyph = '';
  let textLabel = '';
  let textAccent = false;

  switch (m.kind) {
    case 'entrance':
      glyph = `
          <line x1="-20" y1="-18" x2="20" y2="-18" class="map-entrance-glow"/>
          <path d="M 0 -12 V 9 M -7 2 L 0 9 L 7 2" class="map-entrance-arrow"/>`;
      textLabel = caption('entrance');
      textAccent = true;
      break;
    case 'exit':
      glyph = `
          <rect x="-11" y="-13" width="14" height="20" rx="2" class="map-landmark__ico"/>
          <path d="M 3 -3 H 15 M 11 -7 L 15 -3 L 11 1" class="map-entrance-arrow"/>`;
      textLabel = caption('exit');
      break;
    case 'reception':
      glyph = `
          <g class="map-landmark__ico">
            <circle cx="0" cy="-9" r="4"/>
            <path d="M -8 2 A 8 7 0 0 1 8 2"/>
            <path d="M -12 4 H 12 M -9 4 V 10 M 9 4 V 10"/>
          </g>`;
      textLabel = caption('admin');
      break;
    case 'wc':
      glyph = `
          <g class="map-landmark__ico">
            <circle cx="-8" cy="-8" r="2.6"/>
            <path d="M -11.5 5 V -1 A 3.5 3.5 0 0 1 -4.5 -1 V 5"/>
            <line x1="0" y1="-10" x2="0" y2="6" stroke-opacity="0.4"/>
            <circle cx="8" cy="-8" r="2.6"/>
            <path d="M 4.5 5 L 6.3 -2.5 H 9.7 L 11.5 5"/>
          </g>`;
      textLabel = caption('wc');
      break;
    case 'bar':
      glyph = `
          <g class="map-landmark__ico">
            <path d="M -7 -6 H 7 L 5 9 H -5 Z"/>
            <path d="M 0 -6 L 4 -13"/>
          </g>`;
      textLabel = caption('bar');
      break;
    case 'sofa':
      glyph = `
          <g class="map-landmark__ico">
            <rect x="-13" y="-6" width="26" height="12" rx="3"/>
            <path d="M -10 -6 V -10 H 10 V -6 M -13 0 H 13"/>
          </g>`;
      textLabel = caption('lounge');
      break;
    case 'console':
      glyph = `
          <g class="map-landmark__ico">
            <rect x="-12" y="-7" width="24" height="14" rx="5"/>
            <path d="M -7 -2 V 2 M -9 0 H -5"/>
            <circle cx="6" cy="-1.5" r="1"/>
            <circle cx="8.5" cy="1.5" r="1"/>
          </g>`;
      textLabel = caption('console');
      break;
    case 'extinguisher':
      glyph = `
          <g class="map-extinguisher">
            <rect x="-5" y="-5" width="10" height="16" rx="3"/>
            <path d="M 0 -5 V -9 M -3 -9 H 4 M 2 -7 C 7 -7 8 -3 8 1"/>
          </g>`;
      break;
    case 'stairs':
      glyph = `
          <g class="map-landmark__ico">
            <path d="M -12 12 H -6 V 6 H 0 V 0 H 6 V -6 H 12"/>
            <path d="M -12 12 V -12 H 12" stroke-opacity="0.35"/>
          </g>`;
      textLabel = caption('stairs');
      break;
    case 'playstation':
      glyph = `
          <g class="map-landmark__ico">
            <rect x="-13" y="-12" width="26" height="15" rx="2.5"/>
            <path d="M -5 7 H 5"/>
            <path d="M -2 -8 L 3 -4.5 L -2 -1 Z"/>
          </g>`;
      textLabel = caption('playstation');
      break;
    case 'pouf':
      glyph = `
          <g class="map-landmark__ico">
            <ellipse cx="0" cy="-5" rx="9" ry="3.5"/>
            <path d="M -9 -5 V 6 A 9 3.5 0 0 0 9 6 V -5"/>
          </g>`;
      break;
    case 'fridge':
      glyph = `
          <g class="map-landmark__ico">
            <rect x="-8" y="-13" width="16" height="26" rx="2.5"/>
            <path d="M -8 -3 H 8 M -4 -9 V -6 M -4 1 V 6"/>
          </g>`;
      break;
    default:
      // Unknown kinds (including 'server', never shown on a TV in the hall) are not drawn
      return '';
  }

  return `
      <g class="map-landmark map-landmark--${esc(m.kind)}" transform="translate(${mx}, ${my})" aria-hidden="true">
        <g${rotAttr}>${glyph}</g>
        ${textLabel ? `<text x="0" y="${rot === 180 ? -24 : 22}" text-anchor="middle" class="map-landmark__label${textAccent ? ' map-landmark__label--accent' : ''}">${esc(textLabel)}</text>` : ''}
      </g>`;
}

function renderDynamicSvg(layout: MapLayoutV1, byNum: Map<number, IndexedPc>, opts: MapRenderOptions = {}): string {
  const svgClass = opts.svgClass || 'tv-map__svg';
  const labels = opts.labels || {};
  const mapAria = labels.mapAria || 'VADE hall map';

  const W = layout.cols * CELL;
  const H = layout.rows * CELL;
  const viewBox = `-16 -16 ${W + 32} ${H + 32}`;

  const zonesHtml = layout.zones
    .map((z) => {
      const rawColor = typeof z.color === 'string' ? z.color.trim() : '';
      const color = HEX_COLOR_RE.test(rawColor) ? rawColor.toLowerCase() : '#4f8cff';
      const zx = z.x * CELL + 4;
      const zy = z.y * CELL + 4;
      const zw = Math.max(CELL - 8, z.w * CELL - 8);
      const zh = Math.max(CELL - 8, z.h * CELL - 8);
      // Any shape: one path around the zone's cells; a plain rectangle keeps the rounded rect.
      const paint = `fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-opacity="0.65" stroke-width="1.5"`;
      const shape = zoneHasCells(z)
        ? `<path class="map-zbox__dyn-rect" d="${zoneOutlinePath(z, CELL, 4, 10)}" fill-rule="evenodd" ${paint}/>`
        : `<rect class="map-zbox__dyn-rect" x="${zx}" y="${zy}" width="${zw}" height="${zh}" rx="10" ${paint}/>`;
      // The name sits where the admin put it (default: the zone's first cell).
      const tag = zoneTagPoint(z);
      const tx = tag.x * CELL + 4;
      const ty = tag.y * CELL + 4;
      return `
          <g class="map-zbox map-zbox--dyn" aria-hidden="true">
            ${shape}
            ${z.name ? `<text class="map-zbox__dyn-label" x="${tx + 10}" y="${ty + 16}" fill="${color}">${esc(z.name)}</text>` : ''}
          </g>`;
    })
    .join('');

  const wallsHtml = layout.walls
    .map(
      (w) =>
        `<line class="map-wall" x1="${w.x1 * CELL}" y1="${w.y1 * CELL}" x2="${w.x2 * CELL}" y2="${w.y2 * CELL}"/>`,
    )
    .join('');

  const labelsHtml = layout.labels
    .map((l) => {
      const isStream = /stream/i.test(l.zone || l.text || '');
      return `<text class="map-dyn-label${isStream ? ' map-dyn-label--stream' : ''}" x="${l.x * CELL}" y="${l.y * CELL}" text-anchor="middle" dominant-baseline="central">${esc(l.text)}</text>`;
    })
    .join('');

  const landmarksHtml = layout.landmarks.map((m) => renderLandmark(m, labels)).join('');

  const stationsHtml = layout.pcs
    .map((slot) => {
      const pc = byNum.get(slot.id);
      const inStreamZone = layout.zones.some((z) => /stream/i.test(z.name || '') && zoneContainsCell(z, slot.x, slot.y));
      const isStream = inStreamZone || /stream/i.test(pc?.zone || '');
      return renderPcStation(slot.id, slot.x * CELL + CELL / 2, slot.y * CELL + CELL / 2, pc, isStream);
    })
    .join('');

  return `
      <svg class="${esc(svgClass)}" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(mapAria)}">
        <defs>
          <pattern id="vadeMapGrid" width="30" height="30" patternUnits="userSpaceOnUse">
            <path d="M 30 0 L 0 0 0 30" fill="none" stroke="rgba(148,163,184,0.045)" stroke-width="1"/>
          </pattern>
        </defs>
        <rect class="map-floor" x="0" y="0" width="${W}" height="${H}" rx="10"/>
        <rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="url(#vadeMapGrid)"/>
        <g class="map-zones">${zonesHtml}</g>
        <g class="map-walls">${wallsHtml}</g>
        <g class="map-labels">${labelsHtml}</g>
        <g class="map-landmarks">${landmarksHtml}</g>
        <g class="map-pcs">${stationsHtml}</g>
      </svg>`;
}

/** Creates the map renderer: delegates to `window.VADE_CLUB_MAP` on the site, or renders `MapLayout v1` directly in LAN mode. */
export function createMapRenderer(layoutUrl: string, externalMap?: ExternalClubMapApi): MapRenderer {
  if (externalMap) {
    return {
      normState: (s) => (typeof externalMap.normState === 'function' ? externalMap.normState(s) : normState(s)),
      indexPcs: (pcs) => externalMap.indexPcs(pcs) as Map<number, IndexedPc>,
      renderSvg: (byNum, opts = {}) => externalMap.renderSvg(byNum, opts as Record<string, unknown>),
      onLayoutChange: (cb) => (typeof externalMap.onLayoutChange === 'function' ? externalMap.onLayoutChange(cb) : () => {}),
      loadRemoteLayout: (force = false) =>
        typeof externalMap.loadRemoteLayout === 'function' ? externalMap.loadRemoteLayout(force) : Promise.resolve(false),
      setLayout: (raw) => (typeof externalMap.setLayout === 'function' ? externalMap.setLayout(raw) : false),
      whenLayoutReady: (maxWaitMs = 1500) =>
        typeof externalMap.whenLayoutReady === 'function'
          ? Promise.resolve(externalMap.whenLayoutReady(maxWaitMs)).then(
              () => undefined,
              () => undefined,
            )
          : Promise.resolve(),
    };
  }

  let remoteLayout: MapLayoutV1 | null = null;
  let lastLayoutSig = '';
  let loadSeq = 0;
  let appliedSeq = 0;
  let resolveLayoutReady: () => void = () => {};
  const layoutReady = new Promise<void>((resolve) => {
    resolveLayoutReady = () => resolve();
  });
  const layoutListeners = new Set<() => void>();

  const notifyListeners = () => {
    for (const cb of layoutListeners) {
      try {
        cb();
      } catch {
        // Ignore subscriber errors
      }
    }
  };

  const setLayout = (raw: unknown): boolean => {
    if (raw === null || raw === undefined) {
      if (remoteLayout === null) return false;
      remoteLayout = null;
      lastLayoutSig = '';
      notifyListeners();
      return true;
    }
    if (!isValidLayout(raw)) return false;
    const clean = normalizeLayout(raw);
    const sig = JSON.stringify(clean);
    if (sig === lastLayoutSig) return false;
    remoteLayout = clean;
    lastLayoutSig = sig;
    notifyListeners();
    return true;
  };

  const onLayoutChange = (cb: () => void): (() => void) => {
    if (typeof cb !== 'function') return () => {};
    layoutListeners.add(cb);
    return () => {
      layoutListeners.delete(cb);
    };
  };

  // The latest SUCCESSFUL response wins: an older success is dropped only when a newer request has already been
  // applied (if the newer one failed or hung, the older good result is kept).
  const loadRemoteLayout = async (force = false): Promise<boolean> => {
    if (typeof fetch !== 'function') {
      resolveLayoutReady();
      return false;
    }
    const seq = ++loadSeq;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
      const res = await fetch(layoutUrl, {
        cache: force ? 'no-store' : 'default',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res || !res.ok || typeof res.json !== 'function') return false;
      const candidate = pickLayout(await res.json());
      if (candidate === undefined) return false;
      if (seq < appliedSeq) return false;
      appliedSeq = seq;
      const changed = setLayout(candidate);
      resolveLayoutReady();
      return changed;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
      // The first attempt settles layoutReady even when it failed: the map then renders without waiting further.
      if (seq === 1) resolveLayoutReady();
    }
  };

  const whenLayoutReady = (maxWaitMs = 1500): Promise<void> => {
    const ms = Number.isFinite(maxWaitMs) && maxWaitMs >= 0 ? maxWaitMs : 1500;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cap = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    return Promise.race([layoutReady, cap]).then(() => {
      if (timer !== null) clearTimeout(timer);
    });
  };

  // A layout pushed by the LAN server (SSE) also counts as ready.
  const applyLayout = (raw: unknown): boolean => {
    const changed = setLayout(raw);
    if (raw === null || isValidLayout(raw)) resolveLayoutReady();
    return changed;
  };

  return {
    normState,
    indexPcs: defaultIndexPcs,
    renderSvg: (byNum, opts = {}) => {
      const map = byNum instanceof Map ? byNum : new Map<number, IndexedPc>();
      if (remoteLayout) {
        return renderDynamicSvg(remoteLayout, map, opts);
      }
      const svgClass = opts.svgClass || 'tv-map__svg';
      const mapAria = opts.labels?.mapAria || 'VADE hall map';
      return `<svg class="${esc(svgClass)}" viewBox="0 0 1440 840" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(mapAria)}"></svg>`;
    },
    onLayoutChange,
    loadRemoteLayout,
    setLayout: applyLayout,
    whenLayoutReady,
  };
}
