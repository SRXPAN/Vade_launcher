export const WARSAW_TIMEZONE = 'Europe/Warsaw';

const CTRL_RE = /[\u0000-\u001f\u007f]/g;

/** Converts wall-clock date/time components in `timeZone` (default `Europe/Warsaw`) to UTC epoch milliseconds. */
export function zonedWallTimeToMs(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss: number,
  timeZone = WARSAW_TIMEZONE,
): number {
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, ss);
  try {
    const fmtParts = (ms: number) => {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(ms));
      const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
      return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    };
    const candidate = utcGuess - (fmtParts(utcGuess) - utcGuess);
    return utcGuess - (fmtParts(candidate) - candidate);
  } catch {
    return utcGuess;
  }
}

/**
 * Normalizes a numeric epoch timestamp or ISO/Europe-Warsaw wall-clock datetime string.
 * Returns epoch milliseconds (rounded down) for numbers, canonical UTC ISO string for strings, or `null` when invalid.
 */
export function sanitizeTimestamp(v: unknown): number | string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
  }
  if (typeof v === 'string') {
    const s = v.replace(CTRL_RE, '').trim().slice(0, 64);
    if (!s) return null;
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      const ms = Date.parse(s);
      return Number.isNaN(ms) ? null : new Date(ms).toISOString();
    }
    const naive = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/);
    if (naive) {
      const y = Number(naive[1]);
      const m = Number(naive[2]);
      const d = Number(naive[3]);
      const hh = Number(naive[4] ?? '0');
      const mm = Number(naive[5] ?? '0');
      const ss = Number(naive[6] ?? '0');
      const msPart = Number((naive[7] ?? '0').padEnd(3, '0'));
      const calCheck = new Date(Date.UTC(y, m - 1, d));
      if (
        m >= 1 &&
        m <= 12 &&
        d >= 1 &&
        d <= 31 &&
        calCheck.getUTCFullYear() === y &&
        calCheck.getUTCMonth() === m - 1 &&
        calCheck.getUTCDate() === d &&
        hh <= 23 &&
        mm <= 59 &&
        ss <= 59
      ) {
        return new Date(zonedWallTimeToMs(y, m, d, hh, mm, ss, WARSAW_TIMEZONE) + msPart).toISOString();
      }
      return null;
    }
    const ms = Date.parse(s);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  return null;
}

/** Normalizes a timestamp into an ISO-8601 UTC string (`null` if empty or invalid). */
export function sanitizeTimestampIso(v: unknown): string | null {
  const ts = sanitizeTimestamp(v);
  if (ts === null) return null;
  return typeof ts === 'number' ? new Date(ts).toISOString() : ts;
}
