import { sanitizeTimestampIso } from '../../protocol/src/warsawTime';

/**
 * Whether a TV slide is shown at `nowMs`: no dates = always; shown from `startAt` (inclusive) until `endAt`
 * (exclusive). Date-times without a zone are Europe/Warsaw wall time (same rule as @vade/protocol and the website);
 * an unreadable date is ignored, as the sanitizers drop it.
 */
export function isSlideInWindow(slide: { startAt?: unknown; endAt?: unknown }, nowMs: number): boolean {
  const start = sanitizeTimestampIso(slide.startAt);
  const end = sanitizeTimestampIso(slide.endAt);
  if (start !== null && nowMs < Date.parse(start)) return false;
  if (end !== null && nowMs >= Date.parse(end)) return false;
  return true;
}
