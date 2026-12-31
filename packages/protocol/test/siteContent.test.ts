import { describe, expect, it } from 'vitest';
import {
  CLUB_TIME_ZONE,
  parseNaiveClubDateTime,
  ALLOWED_CONTENT_KEYS,
  cleanVersionNote,
  defaultSiteContent,
  deriveMapLayoutUrl,
  deriveSiteContentRollbackUrl,
  deriveTvConfigUrl,
  deriveSiteContentUrl,
  deriveSiteContentVersionsUrl,
  deriveSiteDefaultContentUrl,
  MAX_SITE_CONTENT_BYTES,
  MAX_SITE_CONTENT_VERSIONS,
  keepLocalPriceBlocks,
  mergeSiteContent,
  sanitizeHttpsUrl,
  sanitizeSiteContent,
  SITE_CONTENT_SCHEMA_VERSION,
  validateSiteContentPayload,
} from '../src/index';
import { deriveSiteEndpointUrl } from '../src/siteUrl';

describe('siteContent protocol & sanitizer', () => {
  it('exposes expected constants and defaultSiteContent()', () => {
    expect(SITE_CONTENT_SCHEMA_VERSION).toBe(1);
    expect(MAX_SITE_CONTENT_BYTES).toBe(64 * 1024);
    expect(MAX_SITE_CONTENT_VERSIONS).toBe(30);
    expect(ALLOWED_CONTENT_KEYS).toEqual([
      'hours',
      'zones',
      'packages',
      'liveStream',
      'booking',
      'games',
      'highlights',
      'gallery',
      'reviews',
      'faq',
      'socials',
      'links',
      'promoBar',
    ]);

    const def = defaultSiteContent();
    expect(def).toEqual({
      schemaVersion: 1,
      hours: { exceptions: [] },
      zones: [],
      packages: [],
      liveStream: { active: false, url: '', autoOffAt: null },
      booking: { url: '' },
      games: [],
      highlights: [],
      reviews: { url: '', writeUrl: '', quotes: [] },
      faq: [],
      socials: [],
      links: [],
      promoBar: { enabled: false, text: '', url: '', startAt: null, endAt: null },
    });
    expect(sanitizeSiteContent(def)).toEqual(def);
  });

  it('validates payload object and schemaVersion strictly', () => {
    expect(validateSiteContentPayload(null)).toMatchObject({ code: 'bad_payload', status: 400 });
    expect(validateSiteContentPayload([])).toMatchObject({ code: 'bad_payload', status: 400 });
    expect(validateSiteContentPayload('str')).toMatchObject({ code: 'bad_payload', status: 400 });

    expect(validateSiteContentPayload({})).toBeNull();
    expect(validateSiteContentPayload({ schemaVersion: 1 })).toBeNull();
    expect(validateSiteContentPayload({ schemaVersion: 2 })).toMatchObject({ code: 'bad_schema_version', status: 400 });
    expect(validateSiteContentPayload({ schemaVersion: '1' })).toMatchObject({ code: 'bad_schema_version', status: 400 });
    expect(validateSiteContentPayload({ schemaVersion: null })).toMatchObject({ code: 'bad_schema_version', status: 400 });

    expect(sanitizeSiteContent({ schemaVersion: 2 })).toBeNull();
    expect(sanitizeSiteContent({ schemaVersion: '1' })).toBeNull();
    expect(sanitizeSiteContent({})).toEqual({ schemaVersion: 1 });
  });

  it('drops non-whitelisted keys and enforces array/string limits', () => {
    const dirty = {
      junkTop: 'drop-me',
      site: { name: 'HACKED' },
      tracking: { ga4: 'G-EVIL' },
      hours: {
        mon: '12:00-00:00',
        tue: 'bad-hours',
        evilDay: '24h',
        exceptions: Array.from({ length: 40 }, (_, i) => ({
          date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
          hours: '10:00-18:00',
          note: { pl: 'Note', ua: 'Нотатка', evil: 'drop' },
        })),
      },
      zones: Array.from({ length: 20 }, (_, i) => ({
        name: `Zone ${i}`,
        price: 12.345,
        rates: Array.from({ length: 18 }, (_, j) => ({ days: `D${j}`, price: 10 })),
        specs: Array.from({ length: 15 }, (_, k) => `Spec ${k}`),
        evilProp: true,
      })),
      packages: Array.from({ length: 20 }, (_, i) => ({
        name: `Pack ${i}`,
        price: 50,
      })),
      games: Array.from({ length: 35 }, (_, i) => `G${i}-${'x'.repeat(80)}`),
      highlights: Array.from({ length: 15 }, (_, i) => `H${i}-${'y'.repeat(100)}`),
      reviews: {
        rating: 4.94,
        count: 100,
        showRatingFrom: 15,
        url: 'https://google.com/reviews',
        writeUrl: 'http://insecure.example/write',
        quotes: Array.from({ length: 25 }, (_, i) => ({
          author: `User ${i}`,
          text: 'Great club!',
          stars: 10,
          lang: 'ua',
        })),
      },
      faq: Array.from({ length: 35 }, (_, i) => ({ q: `Q${i}`, a: `A${i}` })),
      socials: Array.from({ length: 20 }, (_, i) => ({
        network: i === 0 ? 'invalid-net' : 'telegram',
        url: 'https://t.me/vade',
      })),
      links: Array.from({ length: 35 }, (_, i) => ({
        id: `link_${i}!@#`,
        type: 'link',
        icon: 'trophy',
        color: '#00ffaa',
        url: 'https://vade.club/promo',
        title: `Link ${i}`,
      })),
    };

    const clean = sanitizeSiteContent(dirty)!;
    expect(clean).not.toBeNull();
    expect((clean as unknown as Record<string, unknown>).junkTop).toBeUndefined();
    expect((clean as unknown as Record<string, unknown>).site).toBeUndefined();
    expect((clean as unknown as Record<string, unknown>).tracking).toBeUndefined();

    expect(clean.hours?.mon).toBe('12:00-00:00');
    expect(clean.hours?.tue).toBeUndefined();
    expect(clean.hours?.exceptions.length).toBeLessThanOrEqual(28);
    expect(clean.hours?.exceptions[0].note).toEqual({ pl: 'Note', uk: 'Нотатка' });

    // Max 31 unique exceptions
    const manyDates = Array.from({ length: 35 }, (_, i) => {
      const m = i < 31 ? '01' : '02';
      const d = i < 31 ? i + 1 : i - 30;
      return { date: `2026-${m}-${String(d).padStart(2, '0')}`, hours: 'closed' };
    });
    expect(sanitizeSiteContent({ hours: { exceptions: manyDates } })?.hours?.exceptions).toHaveLength(31);

    expect(clean.zones).toHaveLength(16);
    expect(clean.zones?.[0].price).toBe(12.35);
    expect(clean.zones?.[0].rates).toHaveLength(14);
    expect(clean.zones?.[0].specs).toHaveLength(12);
    expect(clean.packages).toHaveLength(16);
    expect(clean.games).toHaveLength(30);
    expect((clean.games?.[0] as string).length).toBe(60);
    expect(clean.highlights).toHaveLength(12);
    expect((clean.highlights?.[0] as string).length).toBe(80);
    expect(clean.reviews?.rating).toBe(4.9);
    expect(clean.reviews?.writeUrl).toBe('');
    expect(clean.reviews?.quotes).toHaveLength(20);
    expect(clean.reviews?.quotes[0].stars).toBe(5);
    expect(clean.reviews?.quotes[0].lang).toBe('uk');
    expect(clean.faq).toHaveLength(30);
    expect(clean.socials).toHaveLength(16);
    expect(clean.socials?.[0].url).toBe('https://t.me/vade');
    expect(clean.links).toHaveLength(30);
    expect(clean.links?.[0].id).toBe('link_0');
  });

  it('enforces https://-only URLs and strict tel: in booking and phone links', () => {
    expect(sanitizeHttpsUrl('https://vade.club/live')).toBe('https://vade.club/live');
    expect(sanitizeHttpsUrl('http://vade.club/live')).toBe('');
    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeHttpsUrl('https://vade.club/has space')).toBe('');
    expect(sanitizeHttpsUrl('https://\u200Bvade.club/ok')).toBe('https://vade.club/ok');

    const clean = sanitizeSiteContent({
      liveStream: { active: true, url: 'http://insecure.example/stream' },
      booking: { url: 'tel:+48515588475', title: 'Book' },
      links: [
        { type: 'phone', url: 'tel:+48515588475', title: 'Call' },
        { type: 'phone', url: 'javascript:alert(1)', title: 'BadCall' },
        { type: 'link', url: 'tel:+48515588475', title: 'TelNotAllowedOnLink' },
      ],
    })!;

    expect(clean.liveStream).toEqual({ active: false, url: '', autoOffAt: null });
    expect(clean.booking).toEqual({ url: 'tel:+48515588475', title: 'Book' });
    expect(clean.links).toEqual([
      { type: 'phone', url: 'tel:+48515588475', title: 'Call' },
      { type: 'phone', url: '', title: 'BadCall' },
      { type: 'link', url: '', title: 'TelNotAllowedOnLink' },
    ]);

    expect(sanitizeSiteContent({ booking: { url: 'javascript:alert(1)' } })?.booking?.url).toBe('');
  });

  it('interprets timezone-less timestamps in Europe/Warsaw (winter UTC+1 and summer UTC+2)', () => {
    const clean = sanitizeSiteContent({
      liveStream: {
        active: true,
        url: 'https://twitch.tv/vade',
        autoOffAt: '2026-12-24T12:00',
      },
      promoBar: {
        enabled: true,
        text: 'Summer Promo',
        startAt: '2026-07-15T12:00:00',
        endAt: '2026-07-15T14:00:00Z',
      },
    })!;

    expect(clean.liveStream?.autoOffAt).toBe('2026-12-24T11:00:00.000Z');
    expect(clean.promoBar?.startAt).toBe('2026-07-15T10:00:00.000Z');
    expect(clean.promoBar?.endAt).toBe('2026-07-15T14:00:00.000Z');
    expect(cleanVersionNote('  hello\x00world  ')).toBe('helloworld');

    // Non-calendar date rejected; naive timestamp with ms still uses Europe/Warsaw
    const edgeTs = sanitizeSiteContent({
      liveStream: { active: true, url: 'https://twitch.tv/vade', autoOffAt: '2026-02-31T12:00' },
      promoBar: { enabled: true, text: 'Ms', startAt: '2026-07-15T12:00:00.500' },
    })!;
    expect(edgeTs.liveStream?.autoOffAt).toBeNull();
    expect(edgeTs.promoBar?.startAt).toBe('2026-07-15T10:00:00.500Z');
  });

  it('reads date-times without zone as Europe/Warsaw like the website (winter, summer, DST days); explicit zones kept', () => {
    // Same cases as the club website's tests/site-content.test.mjs — both sanitizers must give the same output.
    const promoAt = (startAt: unknown, endAt: unknown = null) =>
      sanitizeSiteContent({ promoBar: { enabled: true, text: { pl: 'Promo' }, startAt, endAt } })!.promoBar!;
    const liveOff = (autoOffAt: unknown) =>
      sanitizeSiteContent({ liveStream: { active: true, url: 'https://twitch.tv/vade', autoOffAt } })!.liveStream!.autoOffAt;

    // Winter: CET = UTC+1
    expect(promoAt('2026-12-24T18:00').startAt).toBe('2026-12-24T17:00:00.000Z');
    expect(promoAt('2026-12-24 18:00:30').startAt).toBe('2026-12-24T17:00:30.000Z');
    expect(promoAt('2026-01-01T00:30').startAt).toBe('2025-12-31T23:30:00.000Z');
    // Summer: CEST = UTC+2
    expect(promoAt('2026-07-15T18:00').startAt).toBe('2026-07-15T16:00:00.000Z');
    expect(liveOff('2026-07-15T23:59:59.5')).toBe('2026-07-15T21:59:59.500Z');
    // DST days: 29.03.2026 02:00 CET -> 03:00 CEST; 25.10.2026 03:00 CEST -> 02:00 CET
    expect(promoAt('2026-03-29T01:30').startAt).toBe('2026-03-29T00:30:00.000Z');
    expect(promoAt('2026-03-29T03:30').startAt).toBe('2026-03-29T01:30:00.000Z');
    expect(promoAt('2026-10-25T01:30').startAt).toBe('2026-10-24T23:30:00.000Z');
    expect(promoAt('2026-10-25T04:00').startAt).toBe('2026-10-25T03:00:00.000Z');
    // Date only: midnight at the club
    expect(promoAt('2026-12-24').startAt).toBe('2026-12-23T23:00:00.000Z');

    // Explicit zone: unchanged
    expect(promoAt('2026-12-24T18:00:00Z').startAt).toBe('2026-12-24T18:00:00.000Z');
    expect(promoAt('2026-07-15T18:00+05:00').startAt).toBe('2026-07-15T13:00:00.000Z');
    expect(promoAt('2026-12-24T18:00', '2026-12-24T20:00:00-01:00').endAt).toBe('2026-12-24T21:00:00.000Z');

    // Invalid zone-less dates are dropped
    expect(promoAt('2026-02-30T10:00').startAt).toBeNull();
    expect(promoAt('2026-12-24T24:00').startAt).toBeNull();
    expect(parseNaiveClubDateTime('2026-12-24T18:00')).toBe(Date.UTC(2026, 11, 24, 17, 0));
    expect(parseNaiveClubDateTime('2026-12-24T18:00Z')).toBeNull();
    expect(CLUB_TIME_ZONE).toBe('Europe/Warsaw');
  });

  it('merges objects recursively, blocks __proto__ pollution, supports flat overlays and [] replacement', () => {
    const base = {
      schemaVersion: 1,
      hours: { mon: '12:00-00:00', fri: '12:00-06:00', exceptions: [{ date: '2026-12-24', hours: 'closed' }] },
      booking: { url: 'tel:+48515588475', title: { pl: 'Rezerwacja', en: 'Booking' } },
      games: ['CS2', 'Dota 2'],
      promoBar: { enabled: false, text: { pl: 'Stary', en: 'Old' }, url: '', startAt: null, endAt: null },
    };

    const overlay = {
      updatedAt: 1700000000000,
      evilKey: 'ignored',
      content: {
        hours: { fri: '12:00-08:00' },
        booking: { title: { en: 'Reserve PC' } },
        games: ['Valorant'],
        promoBar: { enabled: true, text: { pl: 'Nowy' }, url: 'https://vade.club/promo' },
      },
    };

    const merged = mergeSiteContent(base, overlay);
    expect((merged as unknown as Record<string, unknown>).evilKey).toBeUndefined();
    expect(merged.hours).toEqual({
      mon: '12:00-00:00',
      fri: '12:00-08:00',
      exceptions: [{ date: '2026-12-24', hours: 'closed' }],
    });
    expect(merged.booking).toEqual({
      url: 'tel:+48515588475',
      title: { pl: 'Rezerwacja', en: 'Reserve PC' },
    });
    expect(merged.games).toEqual(['Valorant']);
    expect(merged.promoBar).toEqual({
      enabled: true,
      text: { pl: 'Nowy', en: 'Old' },
      url: 'https://vade.club/promo',
      startAt: null,
      endAt: null,
    });

    // Flat overlay + array cleared to [] + JSON __proto__ payload neutralization
    const protoPayload = JSON.parse(
      '{"schemaVersion":1,"hours":{"tue":"24h","__proto__":{"sun":"24h"}},"games":[]}',
    ) as unknown;
    const flatMerged = mergeSiteContent(base, protoPayload);
    expect(flatMerged.games).toEqual([]);
    expect(flatMerged.hours?.mon).toBe('12:00-00:00');
    expect(flatMerged.hours?.tue).toBe('24h');
    expect(flatMerged.hours?.sun).toBeUndefined();
    expect(({} as Record<string, unknown>).sun).toBeUndefined();
  });

  it('derives site content API and default URLs cleanly including subpaths and trailing slashes', () => {
    const statusUrl = 'https://club.vade.gg/api/club-status?foo=bar#hash';
    expect(deriveSiteContentUrl(statusUrl)).toBe('https://club.vade.gg/api/site-content');
    expect(deriveSiteContentVersionsUrl(statusUrl)).toBe('https://club.vade.gg/api/site-content/versions');
    expect(deriveSiteContentRollbackUrl(statusUrl)).toBe('https://club.vade.gg/api/site-content/rollback');
    expect(deriveSiteDefaultContentUrl(statusUrl)).toBe('https://club.vade.gg/content.default.json');

    const subPathUrl = 'https://club.vade.gg/vade/api/club-status/';
    expect(deriveSiteContentUrl(subPathUrl)).toBe('https://club.vade.gg/vade/api/site-content');
    expect(deriveSiteDefaultContentUrl(subPathUrl)).toBe('https://club.vade.gg/vade/content.default.json');

    expect(deriveSiteContentUrl('')).toBeNull();
    expect(deriveSiteDefaultContentUrl('not-a-url')).toBeNull();
  });

  it('derives tv-config and map-layout from the same site base path as site-content (intended since task 09)', () => {
    // Everything from the /api segment on is replaced; a URL without /api is the site base (sub-path hosting).
    const cases: Array<[string, string]> = [
      ['https://vade-cyberclub.pages.dev/api/club-status', 'https://vade-cyberclub.pages.dev'],
      ['https://vade-cyberclub.pages.dev/api/club-status/', 'https://vade-cyberclub.pages.dev'],
      ['https://vade.pl', 'https://vade.pl'],
      ['https://vade.pl/', 'https://vade.pl'],
      ['https://host.example/vade/api/club-status?x=1#h', 'https://host.example/vade'],
      ['https://host.example/vade/api/club-status/', 'https://host.example/vade'],
      ['https://host.example/vade', 'https://host.example/vade'],
      ['https://host.example/vade/', 'https://host.example/vade'],
      ['http://localhost:8788/api/status', 'http://localhost:8788'],
    ];
    for (const [siteUrl, base] of cases) {
      expect(deriveTvConfigUrl(siteUrl), siteUrl).toBe(`${base}/api/tv-config`);
      expect(deriveMapLayoutUrl(siteUrl), siteUrl).toBe(`${base}/api/map-layout`);
      expect(deriveSiteContentUrl(siteUrl), siteUrl).toBe(`${base}/api/site-content`);
      expect(deriveSiteDefaultContentUrl(siteUrl), siteUrl).toBe(`${base}/content.default.json`);
    }
    expect(deriveSiteEndpointUrl('https://vade.pl/api/club-status', 'api/tv-config')).toBe('https://vade.pl/api/tv-config');
    for (const bad of ['', '   ', 'not-a-url', 'ftp://vade.pl/api/club-status', 'javascript:alert(1)']) {
      expect(deriveTvConfigUrl(bad), bad).toBeNull();
      expect(deriveMapLayoutUrl(bad), bad).toBeNull();
    }
  });
});

describe('price blocks (several hours together)', () => {
  const content = (blocks?: unknown, days = 'Pn – Czw') =>
    sanitizeSiteContent({ schemaVersion: 1, zones: [{ name: { pl: 'Standard', uk: 'Стандарт' }, rates: [{ days: { pl: days }, price: 16, blocks }] }] })!;
  const blocksOf = (c: ReturnType<typeof content>) => c.zones?.[0].rates?.[0].blocks;

  it('keeps whole hours from 2 to 24 with a price, one per length, shortest first', () => {
    expect(blocksOf(content([{ h: 5, price: 55 }, { h: 3, price: 39.126 }, { h: 3, price: 1 }, { h: 1, price: 9 }, { h: 25, price: 9 }, { h: 4, price: 0 }, { h: '6', price: 9 }, null]))).toEqual([
      { h: 3, price: 39.13 },
      { h: 5, price: 55 },
    ]);
    expect(blocksOf(content(Array.from({ length: 9 }, (_, i) => ({ h: i + 2, price: 10 }))))).toHaveLength(4);
    for (const none of [undefined, [], 'x', [{ h: 3 }]]) expect(content(none).zones?.[0].rates?.[0]).not.toHaveProperty('blocks');
  });

  it('a website that cannot store them does not wipe them; its other prices win', () => {
    const local = content([{ h: 3, price: 39 }]);
    const remote = content();
    remote.zones![0].rates![0].price = 17;
    const kept = keepLocalPriceBlocks(remote, local);
    expect(kept.zones?.[0].rates?.[0]).toMatchObject({ price: 17, blocks: [{ h: 3, price: 39 }] });
    expect(blocksOf(remote)).toBeUndefined();
    expect(blocksOf(keepLocalPriceBlocks(content(undefined, 'Pt – Nd'), local))).toBeUndefined();
    const newer = content([{ h: 3, price: 40 }]);
    expect(keepLocalPriceBlocks(newer, local)).toBe(newer);
    expect(keepLocalPriceBlocks(remote, null)).toBe(remote);
  });
});
