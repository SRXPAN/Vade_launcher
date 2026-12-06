import { isSlideInDateWindow } from '../../protocol/src/tv';

/**
 * Whether a TV slide is shown at `nowMs` by its date window: no dates = always; shown from `startAt` (inclusive)
 * until `endAt` (exclusive); zone-less date-times are Europe/Warsaw wall time. One implementation for the launcher,
 * the LAN kiosk and the website: this re-exports `isSlideInDateWindow` from @vade/protocol.
 */
export function isSlideInWindow(slide: { startAt?: unknown; endAt?: unknown }, nowMs: number): boolean {
  return isSlideInDateWindow(slide, nowMs);
}
