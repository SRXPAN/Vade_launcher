/** SVG pieces of the club map. One grid cell = CELL world units. */
import {
  ArrowBigDown,
  ConciergeBell,
  CupSoda,
  Cylinder,
  DoorOpen,
  FireExtinguisher,
  Gamepad2,
  Refrigerator,
  Server,
  Sofa,
  TvMinimalPlay,
} from 'lucide-react';
import { memo } from 'react';
import { zoneHasCells, zoneOutlinePath, zoneTagPoint, type DiskLevel, type LandmarkKind, type MapLabel, type MapLandmark, type MapZoneBox } from '@vade/protocol';
import { useI18n } from '../i18n';
import type { ZoneHandle } from './mapEdit';
import { TONE_COLOR, type MapTone } from './mapStatus';

export const CELL = 48;

/** "#3ccf82", 0.2 -> "rgba(60, 207, 130, 0.2)" */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

const DISK_COLOR: Record<DiskLevel, string> = { ok: 'transparent', warn: 'var(--warn)', crit: 'var(--err)' };

interface PcGlyphProps {
  id: number;
  x: number;
  y: number;
  tone: MapTone;
  selected: boolean;
  /** Selected in edit mode (group move / delete) */
  editSelected?: boolean;
  /** Filtered out by the zone / search filter */
  dim: boolean;
  disk: DiskLevel;
  /** 0..1 while SteamCMD downloads, otherwise null */
  progress: number | null;
  /** PC is marked out of service / in repair */
  outOfService?: boolean;
  /** PC has an active desk note */
  hasNote?: boolean;
  /** Online through the cloud relay, not the LAN */
  cloud?: boolean;
  /** Rendered under the pointer while dragging / placing */
  ghost?: boolean;
  /** Highlight invalid drop cell during group drag */
  conflict?: boolean;
}

function PcGlyphImpl({ id, x, y, tone, selected, editSelected, dim, disk, progress, outOfService, hasNote, cloud, ghost, conflict }: PcGlyphProps) {
  const c = TONE_COLOR[tone];
  const empty = tone === 'empty';
  const muted = empty || tone === 'offline';
  const bodyFill = muted ? 'transparent' : `color-mix(in srgb, ${c} 15%, transparent)`;
  const bodyStroke = empty ? 'var(--map-pc-empty-stroke)' : `color-mix(in srgb, ${c} ${muted ? 60 : 82}%, transparent)`;

  return (
    <g
      className={`map-pc tone-${tone}${dim ? ' dim' : ''}${ghost ? ' ghost' : ''}${conflict ? ' conflict' : ''}${selected ? ' selected' : ''}${editSelected ? ' edit-sel' : ''}`}
      data-pc={ghost ? undefined : id}
      transform={`translate(${x * CELL} ${y * CELL})`}
    >
      <rect className="pc-hit" x={1} y={1} width={46} height={46} rx={9} />
      {(selected || editSelected) && <rect className="pc-sel" x={1.5} y={1.5} width={45} height={45} rx={9} />}
      <path d="M21 32h6l1.2 5h-8.4z" fill="var(--map-pc-stand)" />
      <rect x={15} y={37} width={18} height={3} rx={1.5} fill="var(--map-pc-stand)" />
      <rect x={6} y={5} width={36} height={27} rx={4} fill={muted ? 'var(--map-pc-screen-dim)' : 'var(--map-pc-screen)'} />
      <rect
        className="pc-body"
        x={6}
        y={5}
        width={36}
        height={27}
        rx={4}
        fill={bodyFill}
        stroke={bodyStroke}
        strokeWidth={1.6}
        strokeDasharray={empty ? '3 3' : undefined}
      />
      <text
        x={24}
        y={17.5}
        className="pc-num"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={id >= 100 ? 11 : 14}
        fill={muted ? 'var(--map-pc-num-dim)' : 'var(--map-pc-num)'}
      >
        {id}
      </text>
      {!empty &&
        (progress == null ? (
          <rect className="pc-strip" x={9} y={26} width={30} height={3.5} rx={1.75} fill={c} />
        ) : (
          <>
            <rect x={9} y={26} width={30} height={3.5} rx={1.75} fill={`color-mix(in srgb, ${c} 28%, transparent)`} />
            <rect className="pc-strip" x={9} y={26} width={Math.max(3.5, 30 * progress)} height={3.5} rx={1.75} fill={c} />
          </>
        ))}
      {disk !== 'ok' && <circle cx={40} cy={7} r={4.2} fill={DISK_COLOR[disk]} stroke="var(--map-floor)" strokeWidth={2} />}
      {outOfService && (
        <>
          <rect
            className="pc-repair-ring"
            x={3.5}
            y={3.5}
            width={41}
            height={31}
            rx={6}
            fill="none"
            stroke="var(--occ)"
            strokeWidth={1.8}
            strokeDasharray="3.5 2.5"
          />
          <g className="pc-repair-badge">
            <circle cx={39.5} cy={39.5} r={6.5} fill="var(--occ)" stroke="var(--map-floor)" strokeWidth={1.5} />
            <g transform="translate(39.5 39.5) scale(0.35) translate(-12 -12)">
              <path
                d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
                fill="none"
                stroke="#fff"
                strokeWidth={3}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          </g>
        </>
      )}
      {!outOfService && hasNote && (
        <g className="pc-note-badge">
          <circle cx={39.5} cy={39.5} r={5.8} fill="var(--warn)" stroke="var(--map-floor)" strokeWidth={1.5} />
          <path
            d="M37 37.6h5M37 39.6h5M37 41.6h3.2"
            fill="none"
            stroke="#fff"
            strokeWidth={1.35}
            strokeLinecap="round"
          />
        </g>
      )}
      {cloud && (
        <g className="pc-cloud-badge">
          <circle cx={8.5} cy={39.5} r={6} fill="var(--accent)" stroke="var(--map-floor)" strokeWidth={1.5} />
          <path
            d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"
            transform="translate(8.5 39.5) scale(0.33) translate(-12 -12)"
            fill="none"
            stroke="#fff"
            strokeWidth={3}
            strokeLinejoin="round"
          />
        </g>
      )}
      {selected && (
        <g className="pc-check">
          <circle cx={7.5} cy={7.5} r={6} />
          <path d="M4.8 7.6l1.9 1.9 3.6-3.7" />
        </g>
      )}
    </g>
  );
}

export const PcGlyph = memo(PcGlyphImpl);

const LANDMARK_COLOR: Record<LandmarkKind, string> = {
  entrance: 'var(--map-lm-icon)',
  exit: 'var(--ok)',
  reception: 'var(--map-lm-icon)',
  wc: 'var(--map-lm-icon)',
  bar: 'var(--warn)',
  sofa: 'var(--upd)',
  console: 'var(--sleep)',
  server: 'var(--accent)',
  extinguisher: 'var(--err)',
  stairs: 'var(--map-lm-icon)',
  playstation: 'var(--sleep)',
  pouf: 'var(--upd)',
  fridge: 'var(--accent)',
};

/** Steps seen from above, in a 24×24 box like the lucide icons (lucide has no stairs icon). */
export function StairsIcon({ x, y, size, color }: { x: number; y: number; size: number; color: string }) {
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21h5v-5h5v-5h5V6h3" />
      <path d="M3 21V3h18" strokeOpacity={0.35} />
    </svg>
  );
}

const LANDMARK_CAPTION_KEY: Record<LandmarkKind, string> = {
  entrance: 'mapui.lmCapEntrance',
  exit: 'mapui.lmCapExit',
  reception: 'mapui.lmCapReception',
  wc: '',
  bar: 'mapui.lmCapBar',
  sofa: 'mapui.lmCapSofa',
  console: '',
  server: 'mapui.lmCapServer',
  extinguisher: '',
  stairs: 'mapui.lmCapStairs',
  playstation: '',
  pouf: '',
  fridge: '',
};

export function LandmarkGlyph({ m, ghost, editSelected }: { m: MapLandmark; ghost?: boolean; editSelected?: boolean }) {
  const { t } = useI18n();
  const captionKey = LANDMARK_CAPTION_KEY[m.kind];
  const caption = captionKey ? t(captionKey as never) : m.kind === 'console' ? 'PS5' : m.kind === 'playstation' ? 'PS' : '';
  const color = LANDMARK_COLOR[m.kind];
  const small = m.kind === 'extinguisher' || m.kind === 'pouf';
  const r = small ? 12 : 16;
  return (
    <g
      className={`map-landmark${ghost ? ' ghost' : ''}${editSelected ? ' edit-sel' : ''}`}
      data-landmark={ghost ? undefined : m.id}
      transform={`translate(${m.x * CELL} ${m.y * CELL})`}
    >
      <rect
        className="lm-box"
        x={-r}
        y={-r}
        width={r * 2}
        height={r * 2}
        rx={small ? 6 : 8}
        fill="var(--map-lm-bg)"
        stroke={`color-mix(in srgb, ${color} 45%, transparent)`}
        strokeWidth={1.3}
      />
      {m.kind === 'wc' ? (
        <text x={0} y={0.5} textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight={800} fill={color} letterSpacing={0.5}>
          WC
        </text>
      ) : (
        <g transform={`rotate(${m.rot})`}>
          {m.kind === 'entrance' && <ArrowBigDown x={-11} y={-11} width={22} height={22} color={color} strokeWidth={2} />}
          {m.kind === 'exit' && <DoorOpen x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
          {m.kind === 'reception' && <ConciergeBell x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
          {m.kind === 'bar' && <CupSoda x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
          {m.kind === 'sofa' && <Sofa x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
          {m.kind === 'console' && <Gamepad2 x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
          {m.kind === 'server' && <Server x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
          {m.kind === 'extinguisher' && <FireExtinguisher x={-8} y={-8} width={16} height={16} color={color} strokeWidth={2} />}
          {m.kind === 'stairs' && <StairsIcon x={-10} y={-10} size={20} color={color} />}
          {m.kind === 'playstation' && <TvMinimalPlay x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
          {m.kind === 'pouf' && <Cylinder x={-8} y={-8} width={16} height={16} color={color} strokeWidth={2} />}
          {m.kind === 'fridge' && <Refrigerator x={-10} y={-10} width={20} height={20} color={color} strokeWidth={2} />}
        </g>
      )}
      {caption && (
        <text className="lm-caption" x={0} y={r + 11} textAnchor="middle" fontSize={9.5} fontWeight={700} letterSpacing={1.1}>
          {caption}
        </text>
      )}
    </g>
  );
}

const ZONE_LABEL_COLOR: Record<string, string> = {
  Stream: 'var(--map-label-stream)',
  Regular: 'var(--map-label-regular)',
};

export function LabelGlyph({ t, ghost, editSelected }: { t: MapLabel; ghost?: boolean; editSelected?: boolean }) {
  const width = t.text.length * 10.5 + 22;
  return (
    <g
      className={`map-label${ghost ? ' ghost' : ''}${editSelected ? ' edit-sel' : ''}`}
      data-label={ghost ? undefined : t.id}
      transform={`translate(${t.x * CELL} ${t.y * CELL})`}
    >
      <rect className="lbl-hit" x={-width / 2} y={-12} width={width} height={24} rx={6} />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={13}
        fontWeight={750}
        letterSpacing={3}
        fill={ZONE_LABEL_COLOR[t.zone ?? ''] ?? 'var(--map-label-default)'}
      >
        {t.text.toUpperCase()}
      </text>
    </g>
  );
}

const HANDLES: Array<{ h: ZoneHandle; fx: number; fy: number }> = [
  { h: 'nw', fx: 0, fy: 0 },
  { h: 'n', fx: 0.5, fy: 0 },
  { h: 'ne', fx: 1, fy: 0 },
  { h: 'e', fx: 1, fy: 0.5 },
  { h: 'se', fx: 1, fy: 1 },
  { h: 's', fx: 0.5, fy: 1 },
  { h: 'sw', fx: 0, fy: 1 },
  { h: 'w', fx: 0, fy: 0.5 },
];

export function ZoneBoxGlyph({
  z,
  ghost,
  editSelected,
  showHandles,
}: {
  z: MapZoneBox;
  ghost?: boolean;
  editSelected?: boolean;
  showHandles?: boolean;
}) {
  const px = z.x * CELL;
  const py = z.y * CELL;
  const pw = z.w * CELL;
  const ph = z.h * CELL;
  const hasCells = zoneHasCells(z);
  const ownTag = typeof z.tagX === 'number' && typeof z.tagY === 'number';
  const tag = zoneTagPoint(z);
  const tx = tag.x * CELL;
  const ty = tag.y * CELL;
  const naturalW = Math.max(46, z.name.length * 8.2 + 18);
  // A tag at its default spot fits the zone's width; a moved tag keeps its natural width.
  const badgeW = ownTag || hasCells ? naturalW : Math.min(pw - 12, naturalW);
  // Any shape: one path around the cells; a plain rectangle keeps the rounded rect.
  const outline = hasCells ? zoneOutlinePath(z, CELL, 2, 8) : null;
  const shapeProps = outline
    ? { d: outline, fillRule: 'evenodd' as const }
    : { x: px + 2, y: py + 2, width: Math.max(4, pw - 4), height: Math.max(4, ph - 4), rx: 8 };
  const shape = (props: Record<string, unknown>) => (outline ? <path {...shapeProps} {...props} /> : <rect {...shapeProps} {...props} />);

  return (
    <g className={`map-zone${ghost ? ' ghost' : ''}${editSelected ? ' edit-sel' : ''}`}>
      {shape({ className: 'zone-fill', fill: alpha(z.color, 0.12) })}
      {shape({
        className: 'zone-border',
        fill: 'none',
        stroke: alpha(z.color, editSelected ? 0.95 : 0.58),
        strokeWidth: editSelected ? 2.5 : 1.75,
        strokeDasharray: editSelected ? undefined : '7 4',
      })}
      {!ghost && shape({ className: 'zone-hit', 'data-zone': z.id })}
      {badgeW >= 32 && (
        <g data-zone={ghost ? undefined : z.id} data-zone-tag={ghost ? undefined : z.id} className="zone-badge-hit">
          <rect
            x={tx + 8}
            y={ty + 7}
            width={badgeW}
            height={20}
            rx={6}
            fill="var(--map-floor)"
            fillOpacity={0.86}
            stroke={alpha(z.color, 0.55)}
            strokeWidth={1}
          />
          <text
            x={tx + 16}
            y={ty + 17.5}
            dominantBaseline="central"
            fontSize={11}
            fontWeight={750}
            letterSpacing={0.9}
            fill={z.color}
            style={{ pointerEvents: 'none' }}
          >
            {z.name.toUpperCase()}
          </text>
        </g>
      )}
      {showHandles && !ghost && !hasCells &&
        HANDLES.map(({ h, fx, fy }) => (
          <rect
            key={h}
            className={`zone-handle zone-handle-${h}`}
            data-zone={z.id}
            data-zone-handle={h}
            x={px + fx * pw - 5}
            y={py + fy * ph - 5}
            width={10}
            height={10}
            rx={2.5}
          />
        ))}
    </g>
  );
}
