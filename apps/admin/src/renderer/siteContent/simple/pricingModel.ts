import type { LocalizedText, SiteContent, SiteContentZone, SiteContentZoneRate } from '@vade/protocol';
import { SITE_CONTENT_LIMITS } from '@vade/protocol';

/** Columns after "1 hour": what the club already sells, or 3 and 5 hours to start with. */
export function blockHours(zones: SiteContentZone[] | undefined): number[] {
  const used = new Set<number>();
  for (const z of zones ?? []) for (const r of z.rates ?? []) for (const b of r.blocks ?? []) used.add(b.h);
  if (used.size < 2) for (const h of [3, 5]) used.add(h);
  return [...used].sort((a, b) => a - b).slice(0, SITE_CONTENT_LIMITS.rateBlocks);
}

/** "39", "12,5" -> number; anything that is not a price above zero -> null. */
export function parsePrice(text: string): number | null {
  const clean = text.replace(/\s|zł|pln/gi, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const n = Math.round(Number(clean) * 100) / 100;
  return n > 0 && n <= 100_000 ? n : null;
}

export const perHour = (price: number, h: number): number => Math.round((price / h) * 100) / 100;

/**
 * Typical slips. `hourly`: one hour costs no more than an hour inside a longer block, so the price of one hour was
 * probably mixed up with the "per hour" figure of the block. `dear`: that block costs more than the same hours one by one.
 * `high`: one hour costs several times more than inside a block, a digit too many.
 */
export function rateIssues(rate: Pick<SiteContentZoneRate, 'price' | 'blocks'>): { hourly: boolean; high: boolean; dear: number[] } {
  const blocks = (rate.blocks ?? []).filter((b) => b.price > 0);
  if (!(rate.price > 0)) return { hourly: false, high: false, dear: [] };
  const dear = blocks.filter((b) => b.price > rate.price * b.h).map((b) => b.h);
  const hourly = blocks.length > 0 && (blocks.every((b) => b.price >= rate.price * b.h) || blocks.some((b) => b.price === rate.price * b.h));
  const high = blocks.length > 0 && blocks.every((b) => rate.price > (3 * b.price) / b.h);
  return { hourly, high, dear: hourly ? [] : dear };
}

/** The longer block with the cheapest hour, if it really is cheaper than one hour. */
export function bestBlock(rate: Pick<SiteContentZoneRate, 'price' | 'blocks'>): number | null {
  let best: { h: number; each: number } | null = null;
  for (const b of rate.blocks ?? []) if (b.price > 0 && (!best || b.price / b.h < best.each)) best = { h: b.h, each: b.price / b.h };
  return best && best.each < rate.price ? best.h : null;
}

export type PriceSpot = { zone: number; rate: number; h: number };

/** Writes one cell of the table; `null` empties a longer block. The price of one hour cannot be emptied here. */
export function writePrice(content: SiteContent, spot: PriceSpot, price: number | null): void {
  const zone = content.zones?.[spot.zone];
  if (!zone) return;
  const rate = zone.rates?.[spot.rate];
  if (!rate) {
    if (spot.h === 1 && price !== null) zone.price = price;
    return;
  }
  if (spot.h === 1) {
    if (price !== null) rate.price = price;
    return;
  }
  const rest = (rate.blocks ?? []).filter((b) => b.h !== spot.h);
  if (price !== null) rest.push({ h: spot.h, price });
  if (rest.length > 0) rate.blocks = rest.sort((a, b) => a.h - b.h);
  else delete rate.blocks;
}

const WEEKDAYS: LocalizedText = { pl: 'Pn – Czw', en: 'Mon – Thu', uk: '\u041f\u043d \u2013 \u0427\u0442', ru: '\u041f\u043d \u2013 \u0427\u0442' };
const WEEKEND: LocalizedText = { pl: 'Pt – Nd', en: 'Fri – Sun', uk: '\u041f\u0442 \u2013 \u041d\u0434', ru: '\u041f\u0442 \u2013 \u0412\u0441' };

/** The first price of a zone that had none: weekday and weekend tariffs named like in the other zones. */
export function startPricing(content: SiteContent, zoneIdx: number, price: number): void {
  const zone = content.zones?.[zoneIdx];
  if (!zone || (zone.rates?.length ?? 0) > 0) return;
  const like = content.zones?.find((z) => z.rates?.length === 2)?.rates;
  const names = like ? like.map(({ days, hours }) => ({ days, hours })) : [{ days: WEEKDAYS }, { days: WEEKEND }];
  zone.rates = names.map((n) => ({ ...structuredClone(n), price }));
  delete zone.price;
}

export const hasZonePrice = (z: SiteContentZone): boolean => (z.rates?.length ?? 0) > 0 || (typeof z.price === 'number' && z.price > 0);
