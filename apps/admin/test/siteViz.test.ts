import { describe, expect, it } from 'vitest';
import { defaultSiteContent, defaultTvConfig, type SiteContent, type SiteSettings } from '@vade/protocol';
import { SiteContentPublisher } from '../src/main/siteContentPublisher';
import {
  diffSiteContent,
  findTvPriceMentions,
  galleryImageUrl,
  markerIndex,
  matchLists,
  riskLevel,
  siteRisks,
  type SiteRiskInput,
} from '../src/renderer/viz/sitePlan';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const MEDIA = '/media/0123456789abcdef0123456789abcdef.webp';

function base(): SiteContent {
  return {
    ...defaultSiteContent(),
    hours: { mon: '12:00-00:00', tue: '12:00-00:00', exceptions: [] },
    zones: [
      { name: { pl: 'Regular', uk: 'Regular' }, price: 10 },
      { name: 'VIP', rates: [{ days: 'Pn-Pt', price: 14 }, { days: 'Sb-Nd', price: 16 }] },
    ],
    packages: [{ name: { pl: 'Nocny pakiet', uk: 'Нічний пакет' }, price: 12 }],
    gallery: [{ src: 'assets/hall.webp' }],
    promoBar: { enabled: true, text: { pl: 'Turniej CS2', uk: 'Турнір CS2' }, url: '', startAt: null, endAt: null },
  };
}

const opts = { lang: 'uk' as const, nowMs: NOW };

describe('site publish preview: diff of the live site and the draft', () => {
  it('finds nothing when only the key order of translations differs', () => {
    const live = base();
    const draft = base();
    draft.packages = [{ name: { uk: 'Нічний пакет', pl: 'Nocny pakiet' }, price: 12 }];
    expect(diffSiteContent(live, draft, opts).changes).toEqual([]);
  });

  it('describes a price change, a new photo and a disappearing promo bar, numbered in site order', () => {
    const live = base();
    const draft = base();
    draft.packages = [{ name: { pl: 'Nocny pakiet', uk: 'Нічний пакет' }, price: 14 }];
    draft.gallery = [{ src: MEDIA }, { src: 'assets/hall.webp' }];
    draft.promoBar = { ...draft.promoBar!, enabled: false };

    const { changes, priceRefs } = diffSiteContent(live, draft, opts);
    expect(changes.map((c) => [c.n, c.kind, c.side, c.el])).toEqual([
      [1, 'promoHidden', 'before', 'promo'],
      [2, 'photoAdded', 'after', 'gal:0'],
      [3, 'packagePrice', 'after', 'pkg:0'],
    ]);
    expect(changes[0].p.text).toBe('Турнір CS2');
    expect(changes[2].p).toEqual({ name: 'Нічний пакет', from: '12', to: '14' });
    expect(priceRefs).toEqual([{ names: ['Nocny pakiet', 'Нічний пакет'], label: 'Нічний пакет', from: '12', to: '14' }]);

    const idx = markerIndex(changes);
    expect(idx.get('before|promo')?.map((c) => c.n)).toEqual([1]);
    expect(idx.get('after|pkg:0')?.map((c) => c.n)).toEqual([3]);
  });

  it('reports rate prices, added / removed zones and a renamed zone', () => {
    const live = base();
    const draft = base();
    draft.zones = [
      { name: { pl: 'Standard', uk: 'Standard' }, price: 10 },
      { name: 'VIP', rates: [{ days: 'Pn-Pt', price: 15 }, { days: 'Sb-Nd', price: 16 }] },
      { name: 'Stream', price: 12 },
    ];
    const kinds = diffSiteContent(live, draft, opts).changes.map((c) => [c.kind, c.p]);
    expect(kinds).toEqual([
      ['zoneRenamed', { from: 'Regular', to: 'Standard' }],
      ['ratePrice', { name: 'VIP', days: 'Pn-Pt', from: '14', to: '15' }],
      ['zoneAdded', { name: 'Stream', pos: 3 }],
    ]);

    const removed = base();
    removed.zones = [removed.zones![0]];
    const gone = diffSiteContent(live, removed, opts).changes;
    expect(gone.map((c) => [c.kind, c.side, c.el])).toEqual([['zoneRemoved', 'before', 'zone:1']]);
  });

  it('compares weekly hours and only the upcoming special days', () => {
    const live = base();
    live.hours!.exceptions = [
      { date: '2026-12-01', hours: 'closed' },
      { date: '2026-12-24', hours: '12:00-18:00' },
    ];
    const draft = base();
    draft.hours = { ...draft.hours!, mon: '10:00-00:00', exceptions: [{ date: '2026-12-31', hours: '24h' }] };
    const changes = diffSiteContent(live, draft, opts).changes;
    expect(changes.map((c) => [c.kind, c.side, c.el, c.p.date ?? c.p.day])).toEqual([
      ['dayHours', 'after', 'day:mon', 'mon'],
      ['excAdded', 'after', 'exc:2026-12-31', '31.12'],
      ['excRemoved', 'before', 'exc:2026-12-24', '24.12'],
    ]);
  });

  it('marks a reordered list once and a promo text change in the visible bar', () => {
    const live = base();
    live.faq = [
      { q: 'A?', a: 'a' },
      { q: 'B?', a: 'b' },
      { q: 'Hidden?', a: '' },
    ];
    const draft = base();
    draft.faq = [
      { q: 'B?', a: 'b' },
      { q: 'A?', a: 'a' },
    ];
    draft.promoBar = { ...draft.promoBar!, text: { pl: 'Turniej Dota', uk: 'Турнір Dota' } };
    const changes = diffSiteContent(live, draft, opts).changes;
    expect(changes.map((c) => c.kind)).toEqual(['promoText', 'listOrder']);
    expect(changes[0].p).toEqual({ from: 'Турнір CS2', to: 'Турнір Dota' });
    expect(changes[1].p).toEqual({ block: 'faq' });
  });
});

describe('site publish preview: helpers', () => {
  it('pairs renamed items at the same place only when asked', () => {
    expect(matchLists(['a', 'b'], ['x', 'b'], (s) => s)).toEqual([
      { ai: 0, bi: 0 },
      { ai: 1, bi: 1 },
    ]);
    expect(matchLists(['a', 'b'], ['x', 'b'], (s) => s, false)).toEqual([
      { ai: 0, bi: null },
      { ai: 1, bi: 1 },
      { ai: null, bi: 0 },
    ]);
  });

  it('resolves gallery sources the way the site loads them', () => {
    const site = 'https://club.example.dev/api/club-status';
    expect(galleryImageUrl(MEDIA, site)).toBe(`https://club.example.dev${MEDIA}`);
    expect(galleryImageUrl('assets/hall.webp', site)).toBe('https://club.example.dev/assets/hall.webp');
    expect(galleryImageUrl('https://cdn.example.dev/a.jpg', site)).toBe('https://cdn.example.dev/a.jpg');
    expect(galleryImageUrl('assets/hall.webp', '')).toBeNull();
  });

  it('finds TV slides and the ticker that still show the old price', () => {
    const tv = defaultTvConfig();
    tv.slides = [
      { id: 's1', enabled: true, imageDataUrl: '', mode: 'with_text', title: 'Nocny pakiet', subtitle: '22-08 · 12 zł' },
      { id: 's2', enabled: true, imageDataUrl: '', mode: 'with_text', title: 'Nocny pakiet 14 zł (było 12)' },
      { id: 's3', enabled: false, imageDataUrl: '', mode: 'with_text', title: 'Nocny pakiet 12 zł' },
      { id: 's4', enabled: true, imageDataUrl: '', mode: 'with_text', title: 'VIP 12 zł' },
    ];
    tv.ticker = { enabled: true, speed: 1, text: { ua: 'Нічний пакет — 12,00 zł' } };
    const refs = [{ names: ['Nocny pakiet', 'Нічний пакет'], label: 'Нічний пакет', from: '12', to: '14' }];
    expect(findTvPriceMentions(refs, tv)).toEqual([
      { where: 'slide', label: 'Nocny pakiet', name: 'Нічний пакет', price: '12' },
      { where: 'ticker', label: '', name: 'Нічний пакет', price: '12' },
    ]);
    expect(findTvPriceMentions(refs, null)).toEqual([]);
  });

  it('lists what to watch out for, most serious first', () => {
    const live = base();
    const draft = base();
    draft.zones = [];
    draft.packages = [];
    draft.gallery = [{ src: 'not a url' }, { src: MEDIA }];
    draft.promoBar = { ...draft.promoBar!, endAt: '2026-12-01T00:00:00Z' };
    const input: SiteRiskInput = {
      draft,
      live,
      remoteError: null,
      nowMs: NOW,
      hasSiteUrl: true,
      baselinePulled: false,
      overLimit: null,
      missingTranslations: 3,
      dirty: true,
      tvMentions: [],
      failedNewImages: [2],
    };
    const risks = siteRisks(input);
    expect(risks.map((r) => r.kind)).toEqual([
      'needsPull',
      'droppedGallery',
      'imageFailed',
      'promoExpired',
      'pricesEmpty',
      'missingTranslations',
      'dirty',
    ]);
    expect(riskLevel(risks)).toBe('err');
    expect(riskLevel(siteRisks({ ...input, draft: base(), baselinePulled: true, missingTranslations: 0, dirty: false, failedNewImages: [] }))).toBe('ok');
  });
});

describe('SiteContentPublisher.fetchRemote (read-only, for the preview)', () => {
  const site: SiteSettings = {
    enabled: true,
    url: 'https://club.example.dev/api/club-status',
    token: 'secret',
    heartbeatSec: 600,
    debounceSec: 2,
    dailyLimit: 900,
  };

  it('returns the merged public content without saving it or touching the sync state', async () => {
    let saved = 0;
    const methods: string[] = [];
    const publisher = new SiteContentPublisher({
      getSiteSettings: () => site,
      getContent: () => defaultSiteContent(),
      saveContent: (c) => {
        saved += 1;
        return c;
      },
      userAgent: 'test',
      fetchImpl: async (input, init) => {
        methods.push(`${init?.method ?? 'GET'} ${String(input)}`);
        if (String(input).endsWith('/content.default.json')) {
          return new Response(JSON.stringify({ schemaVersion: 1, games: ['CS2'] }), { status: 200 });
        }
        return new Response(JSON.stringify({ schemaVersion: 1, updatedAt: 42, packages: [{ name: 'Noc', price: 12 }] }), { status: 200 });
      },
    });
    const before = publisher.status().syncState;
    const res = await publisher.fetchRemote();
    expect(res.ok).toBe(true);
    expect(res.updatedAt).toBe(42);
    expect(res.content?.games).toEqual(['CS2']);
    expect(res.content?.packages).toEqual([{ name: 'Noc', price: 12 }]);
    expect(saved).toBe(0);
    expect(publisher.status().syncState).toBe(before);
    expect(methods.every((m) => m.startsWith('GET '))).toBe(true);
  });

  it('reports no_site_url and HTTP failures without throwing', async () => {
    const noUrl = new SiteContentPublisher({
      getSiteSettings: () => ({ ...site, url: '' }),
      getContent: () => defaultSiteContent(),
      saveContent: (c) => c,
      userAgent: 'test',
      fetchImpl: async () => new Response('{}', { status: 200 }),
    });
    expect((await noUrl.fetchRemote()).code).toBe('no_site_url');

    const down = new SiteContentPublisher({
      getSiteSettings: () => site,
      getContent: () => defaultSiteContent(),
      saveContent: (c) => c,
      userAgent: 'test',
      fetchImpl: async () => new Response('nope', { status: 503, statusText: 'Unavailable' }),
    });
    const res = await down.fetchRemote();
    expect(res.ok).toBe(false);
    expect(res.code).toBe('http_503');
  });
});
