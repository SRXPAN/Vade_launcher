import { describe, expect, it } from 'vitest';
import { defaultSiteContent, sanitizeSiteContent, type SiteContent } from '@vade/protocol';
import { bestBlock, blockHours, hasZonePrice, parsePrice, perHour, rateIssues, startPricing, writePrice } from '../src/renderer/siteContent/simple/pricingModel';

const content = (): SiteContent => ({
  ...defaultSiteContent(),
  zones: [
    { name: 'Standard', rates: [{ days: 'Pn – Czw', hours: '06:00', price: 16, blocks: [{ h: 3, price: 39 }] }, { days: 'Pt – Nd', price: 18 }] },
    { name: 'PS5', price: '' },
    { name: 'VR', price: 40 },
  ],
});

describe('simple price editor', () => {
  it('reads what people type', () => {
    expect(['39', ' 12,5 ', '12.50', '39 zł', '1 000'].map(parsePrice)).toEqual([39, 12.5, 12.5, 39, 1000]);
    expect(['', '0', '-5', 'abc', '1,2,3', '3 h', '999999'].map(parsePrice)).toEqual(Array(7).fill(null));
  });

  it('offers 3 and 5 hours until the club has columns of its own', () => {
    expect(blockHours(undefined)).toEqual([3, 5]);
    expect(blockHours(content().zones)).toEqual([3, 5]);
    const zones = [{ name: 'A', rates: [{ days: 'x', price: 1, blocks: [{ h: 10, price: 5 }, { h: 2, price: 2 }] }] }];
    expect(blockHours(zones)).toEqual([2, 10]);
  });

  it('writes one cell and leaves the rest alone', () => {
    const c = content();
    writePrice(c, { zone: 0, rate: 0, h: 5 }, 55);
    writePrice(c, { zone: 0, rate: 0, h: 3 }, 40);
    writePrice(c, { zone: 0, rate: 1, h: 1 }, 19);
    writePrice(c, { zone: 0, rate: 1, h: 1 }, null); // the price of one hour cannot be emptied by accident
    expect(c.zones![0].rates).toEqual([{ days: 'Pn – Czw', hours: '06:00', price: 16, blocks: [{ h: 3, price: 40 }, { h: 5, price: 55 }] }, { days: 'Pt – Nd', price: 19 }]);
    writePrice(c, { zone: 0, rate: 0, h: 3 }, null);
    writePrice(c, { zone: 0, rate: 0, h: 5 }, null);
    expect(c.zones![0].rates![0]).not.toHaveProperty('blocks');
    writePrice(c, { zone: 2, rate: 0, h: 1 }, 45);
    expect(c.zones![2].price).toBe(45);
    writePrice(c, { zone: 9, rate: 0, h: 1 }, 1);
  });

  it('notices the usual slips', () => {
    const r = (price: number, three?: number, five?: number) => rateIssues({ price, blocks: [...(three ? [{ h: 3, price: three }] : []), ...(five ? [{ h: 5, price: five }] : [])] });
    const none = { hourly: false, high: false, dear: [] };
    expect(r(16, 39, 55)).toEqual(none);
    expect(r(16)).toEqual(none);
    expect(r(13, 39, 55)).toEqual({ ...none, hourly: true }); // the per-hour price of the 3 h block typed as the 1 h price
    expect(r(11, 39, 55)).toEqual({ ...none, hourly: true });
    expect(r(16, 93, 55)).toEqual({ ...none, dear: [3] });
    expect(r(160, 39, 55)).toEqual({ ...none, high: true });
  });

  it('knows the best deal and the price of one hour', () => {
    expect(bestBlock({ price: 16, blocks: [{ h: 3, price: 39 }, { h: 5, price: 55 }] })).toBe(5);
    expect(bestBlock({ price: 13, blocks: [{ h: 3, price: 39 }] })).toBeNull();
    expect(perHour(64, 3)).toBe(21.33);
  });

  it('the first price of a zone makes weekday and weekend tariffs named like the others', () => {
    const c = content();
    expect(c.zones!.map(hasZonePrice)).toEqual([true, false, true]);
    startPricing(c, 1, 25);
    expect(c.zones![1]).toEqual({ name: 'PS5', rates: [{ days: 'Pn – Czw', hours: '06:00', price: 25 }, { days: 'Pt – Nd', price: 25 }] });
    startPricing(c, 1, 99);
    expect(c.zones![1].rates![0].price).toBe(25);
    const alone: SiteContent = { ...defaultSiteContent(), zones: [{ name: 'PS5', price: '' }] };
    startPricing(alone, 0, 25);
    expect(sanitizeSiteContent(alone)?.zones?.[0].rates).toHaveLength(2);
  });
});
