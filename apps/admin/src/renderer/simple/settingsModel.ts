import { isDisplayPc, isSecureTokenUrl, type AppSettings, type PcRecord, type PcRuntime, type SiteSettings, type UiPalette } from '@vade/protocol';
import type { AppUpdateState, BackupStatus, RelayStatus, SiteStatus } from '../../shared/api';
import type { I18nKey } from '../i18n';
import { findPreset, isValidHex, PALETTE_COLOR_FIELDS, resolvePaletteColors, THEME_PRESETS, type ThemePreset } from '../theme';

export interface Msg {
  key: I18nKey;
  params?: Record<string, string | number>;
}
/** ok: works. idle: at rest, nothing to do. new: something good waits. warn: a person should look. wait: not known yet. */
export type Look = 'ok' | 'idle' | 'new' | 'warn' | 'wait';
export interface Line {
  look: Look;
  say: Msg;
  notes: Msg[];
  /** The one button that helps */
  act?: 'site' | 'check' | 'install';
}

const line = (look: Look, key: I18nKey, params?: Msg['params'], notes: Msg[] = [], act?: Line['act']): Line => ({ look, say: { key, params }, notes, ...(act ? { act } : {}) });
const WAIT = line('wait', 'ez.settings.wait');

/* ---------- is everything connected ---------- */

/** Gaming PCs only: a TV computer in the list is not a place for a guest. `tab` is the name of the PCs tab. */
export function pcsLine(pcs: PcRecord[], runtimes: Record<number, PcRuntime>, tab: string): Line {
  const hall = pcs.filter((p) => !isDisplayPc(p, runtimes[p.id]));
  const online = hall.filter((p) => runtimes[p.id]?.link === 'online');
  const bridge = online.filter((p) => runtimes[p.id]?.via === 'relay').length;
  if (hall.length === 0) return line('idle', 'ez.settings.pcsNone');
  if (online.length === 0) return line('idle', 'ez.settings.pcsZero', undefined, [{ key: 'ez.settings.pcsZeroDo' }]);
  const notes: Msg[] = [];
  if (bridge > 0) notes.push({ key: 'ez.settings.pcsBridge', params: { n: bridge } });
  if (online.length < hall.length) notes.push({ key: 'ez.settings.pcsRest', params: { tab } });
  return line('ok', 'ez.settings.pcsOnline', { n: online.length, total: hall.length }, notes);
}

export function bridgeLine(s: RelayStatus | null): Line {
  if (!s) return WAIT;
  const what: Msg = { key: 'ez.settings.bridgeWhat' };
  if (!s.enabled) return line('idle', 'ez.settings.bridgeOff', undefined, [what]);
  if (s.limited) return line('warn', 'ez.settings.bridgeLimit', undefined, [{ key: 'ez.settings.bridgeLimitDo' }]);
  return s.connected ? line('ok', 'ez.settings.bridgeOn', undefined, [what]) : line('idle', 'ez.settings.bridgeRest', undefined, [what]);
}

/** `time` turns an ISO time into words. */
export function siteLine(s: SiteStatus | null, site: Pick<SiteSettings, 'url'>, time: (iso: string) => string): Line {
  if (!s) return WAIT;
  if (!s.enabled) return line('idle', 'ez.settings.siteOff');
  if (!isSecureTokenUrl(site.url.trim())) return line('warn', 'ez.settings.siteUnset', undefined, [{ key: 'ez.settings.tellOwner' }]);
  if (s.limitReached) return line('warn', 'ez.settings.siteLimit', undefined, [{ key: 'ez.settings.siteLimitDo' }]);
  const last = s.lastAttempt;
  if (!last) return line('idle', 'ez.settings.siteSoon');
  if (last.ok) return line('ok', 'ez.settings.siteOk', undefined, [{ key: 'ez.settings.siteLast', params: { time: time(last.at) } }]);
  const why: I18nKey = last.status === 401 || last.status === 403 ? 'ez.settings.siteKey' : last.status ? 'ez.settings.siteBroken' : 'ez.settings.siteNoNet';
  return line('warn', 'ez.settings.siteBad', { time: time(last.at) }, [{ key: why }], 'site');
}

export function appLine(u: AppUpdateState | null, version: string | undefined): Line {
  const v = version ?? u?.currentVersion ?? '';
  const next = u?.availableVersion ?? '';
  switch (u?.phase) {
    case undefined:
      return WAIT;
    case 'idle':
      return line('idle', 'ez.settings.appVersion', { v }, [{ key: 'ez.settings.appIdle' }], 'check');
    case 'checking':
      return line('wait', 'ez.settings.appVersion', { v }, [{ key: 'ez.settings.appChecking' }]);
    case 'available':
    case 'downloading':
      return line('wait', 'ez.settings.appLoading', { next }, [...(u?.percent == null ? [] : [{ key: 'ez.settings.appPercent' as const, params: { n: u.percent } }]), { key: 'ez.settings.appLoadingDo' }]);
    case 'downloaded':
      return line('new', 'ez.settings.appReady', { next }, [{ key: 'ez.settings.appReadyDo', params: { v } }], 'install');
    case 'not-available':
      return line('ok', 'ez.settings.appLatest', { v }, [], 'check');
    case 'error':
      return line('warn', 'ez.settings.appVersion', { v }, [{ key: 'ez.settings.appError' }], 'check');
  }
}

/* ---------- safety copy ---------- */

/** A copy is made every day while the program runs; two missed days are worth a look. */
const OLD_COPY_MS = 2 * 24 * 60 * 60_000;

export function copyLine(status: BackupStatus | null, backup: AppSettings['backup'], nowMs: number, time: (iso: string) => string, full: string): Line {
  const last = status?.lastAutoBackupAt ?? backup.lastAutoBackupAt ?? null;
  const say: Msg = last ? { key: 'ez.settings.copyLast', params: { time: time(last) } } : { key: 'ez.settings.copyNone' };
  const auto = backup.autoEnabled && backup.dir.trim() !== '';
  if (status?.lastError) return { look: 'warn', say, notes: [{ key: 'ez.settings.copyFailed' }] };
  if (!auto) return { look: 'warn', say, notes: [{ key: 'ez.settings.copyOff', params: { full } }] };
  if (!last) return { look: 'idle', say, notes: [{ key: 'ez.settings.copySoon' }] };
  return nowMs - Date.parse(last) > OLD_COPY_MS ? { look: 'warn', say, notes: [{ key: 'ez.settings.copyOld' }] } : { look: 'ok', say, notes: [{ key: 'ez.settings.copyDaily' }] };
}

/* ---------- look of the program: the same rules as in the detailed view ---------- */

export type Resolved = 'dark' | 'light';

/** The ready theme in use, or null when somebody mixed their own colours. */
export function activePreset(palette: UiPalette | undefined, resolved: Resolved): string | null {
  if (!palette) return resolved === 'light' ? 'light-cyan' : 'discord-cyan';
  const preset = findPreset(palette.preset);
  if (!preset || preset.baseTheme !== resolved) return null;
  const now = resolvePaletteColors(palette, resolved);
  return PALETTE_COLOR_FIELDS.every((k) => now[k] === preset.colors[k]) ? preset.id : null;
}

export const presetsFor = (resolved: Resolved): ThemePreset[] => THEME_PRESETS.filter((p) => p.baseTheme === resolved);

export const hasOwnColors = (palette: UiPalette | undefined, resolved: Resolved): boolean => !!palette && activePreset(palette, resolved) === null && PALETTE_COLOR_FIELDS.some((k) => isValidHex(palette[k]));

/** Colours made for a dark window are unreadable in a light one. undefined: keep the palette; null: back to the standard one. */
export function paletteForMode(palette: UiPalette | undefined, next: Resolved): UiPalette | null | undefined {
  if (!palette) return undefined;
  const preset = findPreset(palette.preset);
  const surfaces = PALETTE_COLOR_FIELDS.some((k) => k !== 'accent' && palette[k]);
  if (!(preset && preset.baseTheme !== next) && !surfaces) return undefined;
  return palette.accent ? { preset: next === 'light' ? 'light-cyan' : 'discord-cyan', accent: palette.accent } : null;
}

/* ---------- PIN ---------- */

/** What is wrong with the typed PINs, before anything is sent. The current PIN itself is checked by the program. */
export function pinProblem(form: 'set' | 'off', hasPin: boolean, typed: { cur: string; next: string; again: string }): I18nKey | null {
  if (hasPin && !typed.cur.trim()) return 'ez.settings.pinNeedCur';
  if (form === 'off') return null;
  const length = typed.next.trim().length;
  if (length < 4) return 'settings.pinMinLen';
  if (length > 32) return 'ez.settings.pinLong';
  return typed.next === typed.again ? null : 'settings.pinMismatch';
}
