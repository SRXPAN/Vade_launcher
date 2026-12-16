/** Screen ids and the one targeting rule of all TV content ("which TVs show this item"). */

export const DEFAULT_TV_SCREEN_ID = 'default' as const;
export const TV_SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;

/**
 * The only id of an item that no TV shows. An empty list already means "every TV" in saved configs, so "no TV" needs a
 * value of its own; kiosks that do not know it treat it as the id of a TV that does not exist, with the same result.
 */
export const TV_TARGET_NOBODY = '-' as const;

/** Returns true when `raw` is a valid kiosk screen ID (`[a-zA-Z0-9-]{1,32}`). */
export function isValidTvScreenId(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const id = raw.trim();
  return id !== TV_TARGET_NOBODY && TV_SCREEN_ID_RE.test(id);
}

/** Sanitizes a kiosk screen ID or falls back to `'default'` when invalid/empty. */
export function sanitizeTvScreenId(raw: unknown, fallback: string = DEFAULT_TV_SCREEN_ID): string {
  return isValidTvScreenId(raw) ? (raw as string).trim() : fallback;
}

/**
 * Screen ids an item is limited to (valid, unique, at most `max`); undefined = every TV. A list that had entries but no
 * valid one stays limited (no TV): an item meant for one TV must never end up on all of them.
 */
export function sanitizeScreenTargets(raw: unknown, max = 64): string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= max) break;
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!isValidTvScreenId(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out.length > 0 ? out : [TV_TARGET_NOBODY];
}

/** True when the item is shown on `screenId` (no list = every TV). */
export function isForScreen(item: { screens?: unknown } | null | undefined, screenId: string): boolean {
  if (!Array.isArray(item?.screens) || item.screens.length === 0) return true;
  return item.screens.includes(sanitizeTvScreenId(screenId));
}

/** Targets after a TV was deleted: its id is dropped; an item that was only for that TV is shown nowhere, not everywhere. */
export function removeScreenFromTargets(screens: string[] | undefined, removedId: string): string[] | undefined {
  if (!screens?.includes(removedId)) return screens;
  const rest = screens.filter((id) => id !== removedId);
  return rest.length > 0 ? rest : [TV_TARGET_NOBODY];
}
