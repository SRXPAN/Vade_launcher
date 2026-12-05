export const WARSAW_TIMEZONE = 'Europe/Warsaw';

const CTRL_RE = /[\u0000-\u001f\u007f]/g;

/** Club time zone: date-times without a zone ("2026-12-24T18:00") are club wall time, not UTC. */
export const CLUB_TIME_ZONE = WARSAW_TIMEZONE;
const NAIVE_DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;
let clubTzFormatter: Intl.DateTimeFormat | null = null;

/** Club zone offset (ms, wall − UTC) at `utcMs`; via Intl, so DST comes from the zone data. */
function clubTzOffsetMs(utcMs: number): number {
  if (!clubTzFormatter) {
    clubTzFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: CLUB_TIME_ZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  const p: Record<string, string> = {};
  for (const part of clubTzFormatter.formatToParts(new Date(utcMs))) p[part.type] = part.value;
  const wallMs = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return wallMs - (utcMs - (((utcMs % 1000) + 1000) % 1000));
}

/**
 * "YYYY-MM-DD[THH:MM[:SS[.mmm]]]" without a zone → UTC ms of that wall time in Europe/Warsaw; null for an
 * invalid date. Same algorithm as the club website (functions/_lib/site-content.js parseNaiveClubDateTime).
 */
export function parseNaiveClubDateTime(s: string): number | null {
  const m = NAIVE_DATE_TIME_RE.exec(s);
  if (!m) return null;
  const [y, mo, d, h = 0, mi = 0, sec = 0] = m.slice(1, 7).map((x) => (x === undefined ? 0 : Number(x)));
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0;
  if (h > 23 || mi > 59 || sec > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi, sec, ms);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  // Two iterations: the offset near the wanted instant is right also around the DST switch.
  const first = wall - clubTzOffsetMs(wall);
  return wall - clubTzOffsetMs(first);
}

/**
 * Normalizes a numeric epoch timestamp or a date-time string: epoch ms (rounded down) for numbers, canonical UTC
 * ISO string for strings, null when empty or invalid. Strings without a zone are Europe/Warsaw wall time.
 */
export function sanitizeTimestamp(v: unknown): number | string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
  }
  if (typeof v === 'string') {
    const s = v.replace(CTRL_RE, '').trim().slice(0, 64);
    if (!s) return null;
    if (NAIVE_DATE_TIME_RE.test(s)) {
      const local = parseNaiveClubDateTime(s);
      return local === null ? null : new Date(local).toISOString();
    }
    // Explicit zone (Z or ±HH:MM) — as is.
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
