import { esc } from '../i18n';
import type { KioskRenderState } from './types';

const NO_HUD: KioskRenderState['hud'] = { clock: false, free: false, busy: false };

/** The state's HUD switches; a state built without them (older embedders, tests) shows none. */
export function hudOf(state: Pick<KioskRenderState, 'hud'>): KioskRenderState['hud'] {
  return state.hud ?? NO_HUD;
}

/** Part of a scene signature: re-render when the clock / counters are switched on or off. */
export function hudSig(state: Pick<KioskRenderState, 'hud'>): string {
  const hud = hudOf(state);
  return `hud:${hud.clock ? 1 : 0}${hud.free ? 1 : 0}${hud.busy ? 1 : 0}`;
}

/** Club time in `cls`, or '' when the clock is switched off (the default: guests should not watch the time). */
export function clockHtml(state: KioskRenderState, cls = 'tv-clock'): string {
  if (!hudOf(state).clock) return '';
  return `<div class="${esc(cls)}" aria-live="off">${esc(state.i18n.formatClubTime(state.now))}</div>`;
}

/** Free and busy PCs of the whole hall (null counts until the first status arrives). */
export function hallCounts(state: KioskRenderState): { free: number | null; busy: number | null } {
  const pcs = state.status && Array.isArray(state.status.pcs) ? state.status.pcs : [];
  if (!pcs.length) return { free: null, busy: null };
  let free = 0;
  let busy = 0;
  for (const pc of pcs) {
    const st = state.mapRenderer.normState(pc.state);
    if (st === 'free') free++;
    else if (st === 'busy') busy++;
  }
  return { free, busy };
}

/** Large "free" / "busy" counters that are switched on, or '' when both are off. */
export function countersHtml(state: KioskRenderState, rowClass = 'tv-kpi-row'): string {
  const hud = hudOf(state);
  if (!hud.free && !hud.busy) return '';
  const { free, busy } = hallCounts(state);
  const kpi = (cls: 'free' | 'busy', n: number | null) =>
    `<span class="tv-kpi tv-kpi--${cls}"><b>${n === null ? '—' : esc(n)}</b><small>${esc(state.i18n.ui(`availability.state.${cls}`))}</small></span>`;
  return `<div class="${esc(rowClass)}">${hud.free ? kpi('free', free) : ''}${hud.busy ? kpi('busy', busy) : ''}</div>`;
}

/** "Updated at HH:MM" is a clock too: with the clock off only the loading text is shown. */
export function updatedText(state: KioskRenderState, updated: Date | null): string {
  if (!updated) return state.i18n.ui('availability.tv.loading');
  return hudOf(state).clock ? state.i18n.ui('availability.updated', { time: state.i18n.formatClubTime(updated) }) : '';
}
