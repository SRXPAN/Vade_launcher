import { useEffect, useState, type KeyboardEvent } from 'react';
import type { MapLayout } from '@vade/protocol';
import { api } from '../api';
import { useI18n } from '../i18n';
import { CELL, LabelGlyph, LandmarkGlyph, ZoneBoxGlyph } from '../map/MapGlyphs';
import './viz.css';

/**
 * Shared read-only 2D hall for the "visual v2" screens: the club's real floor plan (map_layout.json) with every
 * PC drawn in a look the screen chooses (colour, badge, dimmed, dashed, selected). No editing, no pan/zoom: it
 * scales to the width of its box. Use it wherever a screen answers "which PCs does this touch?".
 */

export type HallTone = 'free' | 'busy' | 'off' | 'ok' | 'warn' | 'err' | 'accent' | 'violet' | 'muted';

export const HALL_TONE_COLOR: Record<HallTone, string> = {
  free: 'var(--tone-free)',
  busy: 'var(--tone-busy)',
  off: 'var(--text-3)',
  ok: 'var(--ok)',
  warn: 'var(--warn)',
  err: 'var(--err)',
  accent: 'var(--accent)',
  violet: '#a78bfa',
  muted: 'var(--text-3)',
};

export interface HallPcLook {
  tone?: HallTone;
  /** Overrides the tone colour (any CSS colour) */
  color?: string;
  /** Short text in a bubble at the top-right corner (1–4 characters reads best) */
  badge?: string;
  badgeTone?: HallTone;
  /** Faded: "not affected" */
  dim?: boolean;
  /** Dashed outline: "skipped / not there" */
  dashed?: boolean;
  /** Tooltip; defaults to "PC N" */
  title?: string;
}

let cachedLayout: MapLayout | null = null;

/** The club's floor plan; the last one fetched is shown at once while a fresh copy loads. */
export function useHallLayout(enabled = true): MapLayout | null {
  const [layout, setLayout] = useState<MapLayout | null>(cachedLayout);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api
      .getMapLayout()
      .then((l) => {
        cachedLayout = l;
        if (alive) setLayout(l);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [enabled]);
  return layout;
}

interface Props {
  /** Look per PC id; PCs without an entry are drawn muted */
  looks: Record<number, HallPcLook>;
  selected?: number[];
  onPick?: (pcId: number) => void;
  /** Pass a layout to skip loading it */
  layout?: MapLayout | null;
  /** CSS max-height of the drawing (it keeps its aspect ratio) */
  maxHeight?: number | string;
  ariaLabel?: string;
  className?: string;
}

export function HallMini({ looks, selected = [], onPick, layout: given, maxHeight, ariaLabel, className }: Props) {
  const { t } = useI18n();
  const fetched = useHallLayout(given === undefined);
  const layout = given ?? fetched;
  if (!layout) return <div className="viz-hall-loading">{t('viz.hall.loading')}</div>;

  const W = layout.cols * CELL;
  const H = layout.rows * CELL;
  const pad = 8;
  const keyPick = (e: KeyboardEvent, id: number) => {
    if (onPick && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onPick(id);
    }
  };

  return (
    <svg
      className={`viz-hall ${className ?? ''}`}
      viewBox={`${-pad} ${-pad} ${W + pad * 2} ${H + pad * 2}`}
      role="group"
      aria-label={ariaLabel ?? t('viz.hall.aria')}
      style={maxHeight !== undefined ? { maxHeight } : undefined}
    >
      <rect className="map-floor" x={0} y={0} width={W} height={H} rx={10} />
      {layout.zones.map((z) => (
        <ZoneBoxGlyph key={z.id} z={z} />
      ))}
      {layout.walls.map((w) => (
        <line key={`${w.x1},${w.y1},${w.x2},${w.y2}`} className="wall-line" x1={w.x1 * CELL} y1={w.y1 * CELL} x2={w.x2 * CELL} y2={w.y2 * CELL} />
      ))}
      {layout.labels.map((l) => (
        <LabelGlyph key={l.id} t={l} />
      ))}
      {layout.landmarks.map((m) => (
        <LandmarkGlyph key={m.id} m={m} />
      ))}
      {layout.pcs.map((s) => {
        const look = looks[s.id] ?? { tone: 'muted', dim: true };
        const color = look.color ?? HALL_TONE_COLOR[look.tone ?? 'muted'];
        const isSel = selected.includes(s.id);
        const label = look.title ?? t('viz.hall.pc', { id: s.id });
        return (
          <g
            key={s.id}
            className={`viz-hall-pc${onPick ? ' pickable' : ''}${isSel ? ' sel' : ''}`}
            transform={`translate(${s.x * CELL} ${s.y * CELL})`}
            role={onPick ? 'button' : 'img'}
            tabIndex={onPick ? 0 : undefined}
            aria-label={label}
            aria-pressed={onPick ? isSel : undefined}
            onClick={onPick ? () => onPick(s.id) : undefined}
            onKeyDown={onPick ? (e) => keyPick(e, s.id) : undefined}
            opacity={look.dim && !isSel ? 0.38 : 1}
          >
            <title>{label}</title>
            {isSel && <rect className="viz-hall-sel" x={1} y={1} width={CELL - 2} height={CELL - 2} rx={11} />}
            <rect
              x={5}
              y={5}
              width={CELL - 10}
              height={CELL - 10}
              rx={8}
              style={{ fill: `color-mix(in srgb, ${color} 16%, transparent)`, stroke: color }}
              strokeWidth={2}
              strokeDasharray={look.dashed ? '5 4' : undefined}
            />
            <text className="viz-hall-num" x={CELL / 2} y={CELL / 2 + 5} textAnchor="middle">
              {s.id}
            </text>
            {look.badge && (
              <g className="viz-hall-badge" transform={`translate(${CELL - 7} 5)`}>
                <rect
                  x={-Math.max(11, look.badge.length * 4.6 + 6)}
                  y={-11}
                  width={Math.max(22, look.badge.length * 9.2 + 12)}
                  height={22}
                  rx={11}
                  style={{ fill: HALL_TONE_COLOR[look.badgeTone ?? look.tone ?? 'accent'] }}
                />
                <text x={0} y={5} textAnchor="middle">
                  {look.badge}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Colour key under a hall: one swatch per tone the screen uses. */
export function HallLegend({ items }: { items: Array<{ tone: HallTone; label: string; dashed?: boolean }> }) {
  return (
    <div className="viz-legend">
      {items.map((it) => (
        <span key={`${it.tone}:${it.label}`}>
          <i className={it.dashed ? 'dashed' : ''} style={{ borderColor: HALL_TONE_COLOR[it.tone], background: it.dashed ? 'transparent' : HALL_TONE_COLOR[it.tone] }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}
