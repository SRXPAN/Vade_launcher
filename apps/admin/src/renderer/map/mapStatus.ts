import {
  deriveDisplayStatus,
  isClockDrifted,
  worstDiskLevel,
  worstHealthLevel,
  type AlertSettings,
  type DiskLevel,
  type PcRuntime,
} from '@vade/protocol';
import { occupancyOf } from '../format';

/**
 * Colour of a PC on the club map.
 *  free / online: agent online, nobody at the PC (online = the detector cannot tell)
 *  busy:    a player is at the PC
 *  work:    cleaning / updating / SteamCMD login (animated)
 *  error:   last maintenance failed, wrong club key or incompatible agent
 *  sleep:   sent to sleep / hibernation by the admin app
 *  offline: agent not connected
 *  empty:   table number on the map that is not in pcs.json yet
 */
export type MapTone = 'free' | 'online' | 'busy' | 'work' | 'error' | 'sleep' | 'offline' | 'empty';

export const TONE_COLOR: Record<MapTone, string> = {
  free: 'var(--tone-free)',
  online: 'var(--tone-online)',
  busy: 'var(--tone-busy)',
  work: 'var(--tone-work)',
  error: 'var(--tone-error)',
  sleep: 'var(--tone-sleep)',
  offline: 'var(--tone-offline)',
  empty: 'var(--tone-empty)',
};

export type MapTranslator = (key: string, params?: Record<string, string | number>) => string;

export const TONE_LABEL_KEY: Record<MapTone, string> = {
  free: 'mapui.toneFree',
  online: 'mapui.toneOnline',
  busy: 'mapui.toneBusy',
  work: 'mapui.toneWork',
  error: 'mapui.toneError',
  sleep: 'mapui.toneSleep',
  offline: 'status.offline',
  empty: 'mapui.toneEmpty',
};

const TONE_FALLBACK: Record<MapTone, string> = {
  free: 'Online · Free',
  online: 'Online · occupancy unknown',
  busy: 'Online · Occupied',
  work: 'Maintenance',
  error: 'Error',
  sleep: 'Sleeping',
  offline: 'Offline',
  empty: 'Not in database',
};

export function toneLabel(tone: MapTone, tr?: MapTranslator): string {
  return tr ? tr(TONE_LABEL_KEY[tone]) : TONE_FALLBACK[tone];
}

/** Legend under the map, in the order a glance needs it. */
const LEGEND_ITEMS: Array<{ tone: MapTone; key: string; fallback: string }> = [
  { tone: 'free', key: 'occ.free', fallback: 'Free' },
  { tone: 'busy', key: 'occ.occupied', fallback: 'Occupied' },
  { tone: 'work', key: 'mapui.legendWork', fallback: 'Cleaning / Updating' },
  { tone: 'error', key: 'mapui.toneError', fallback: 'Error' },
  { tone: 'sleep', key: 'mapui.toneSleep', fallback: 'Sleeping' },
  { tone: 'offline', key: 'status.offline', fallback: 'Offline' },
  { tone: 'empty', key: 'mapui.legendEmpty', fallback: 'Not added' },
];

export function getLegend(tr?: MapTranslator): Array<{ tone: MapTone; label: string }> {
  return LEGEND_ITEMS.map((item) => ({
    tone: item.tone,
    label: tr ? tr(item.key) : item.fallback,
  }));
}

export function mapTone(rt: PcRuntime | undefined, exists: boolean): MapTone {
  if (!exists) return 'empty';
  switch (deriveDisplayStatus(rt)) {
    case 'cleaning':
    case 'updating':
      return 'work';
    case 'error':
      return 'error';
    case 'sleeping':
      return 'sleep';
    case 'offline':
      return 'offline';
    default: {
      const occ = occupancyOf(rt);
      return occ === 'occupied' ? 'busy' : occ === 'free' ? 'free' : 'online';
    }
  }
}

/** Worst disk of an online PC, 'ok' when unknown. */
export function diskAlert(rt: PcRuntime | undefined, alerts: AlertSettings): DiskLevel {
  return rt?.link === 'online' ? worstDiskLevel(rt.status?.disks, alerts) : 'ok';
}

/** Combined alert indicator for the PC map icon (disks, hardware health, and clock drift). */
export function pcAlertLevel(rt: PcRuntime | undefined, alerts: AlertSettings, zone?: string): DiskLevel {
  if (rt?.link !== 'online') return 'ok';
  const disk = worstDiskLevel(rt.status?.disks, alerts);
  if (disk === 'crit') return 'crit';
  const hw = worstHealthLevel(rt.status?.health, alerts, zone);
  if (hw === 'crit') return 'crit';
  if (disk === 'warn' || hw === 'warn' || isClockDrifted(rt.status?.agentTimeMs)) return 'warn';
  return 'ok';
}

/** Download progress 0..1 of a running update, null when there is none. */
export function jobProgress(rt: PcRuntime | undefined): number | null {
  const p = rt?.link === 'online' ? rt.status?.job?.progress : null;
  return p ? Math.min(1, Math.max(0, p.pct / 100)) : null;
}
