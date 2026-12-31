import { describe, expect, it } from 'vitest';
import {
  appendTvQrUtm,
  applySceneFallback,
  autoSeasonalTheme,
  DEFAULT_ANNOUNCEMENT_TEMPLATES,
  DEFAULT_TV_PORT,
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  defaultPublicTvConfig,
  defaultTvConfig,
  defaultTvScenes,
  deriveTvConfigUrl,
  deriveTvHeartbeatUrl,
  effectiveTvHud,
  encodeQrMatrix,
  filterTvConfigForScreen,
  forceTvScene,
  isForScreen,
  isSafePublicTvImageRef,
  isSafeQrText,
  isSafeTvImageRef,
  isSlideActiveAt,
  isSlideExpired,
  isSlideInDateWindow,
  isValidTvScreenId,
  isWifiQrText,
  listTvScheduleRules,
  looksLikeWifiLabel,
  merge3,
  pruneExpiredOverrides,
  removeScreenFromTargets,
  qrToSvg,
  orthodoxEaster,
  qrToSvgDataUrl,
  resolveActiveAnnouncement,
  resolvePricesView,
  resolveScreenState,
  resolveTickerLines,
  resolveTvHud,
  selectPriceItems,
  setTvScheduleRules,
  switchTvScene,
  TV_FALLBACK_SCENE_ID,
  TV_TARGET_NOBODY,
  tvZoneKey,
  sanitizeTvHud,
  TV_ANIMATED_THEMES,
  westernEaster,
  selectSceneSlides,
  resolveStreamEmbedUrl,
  sanitizeAnnouncementOverlay,
  sanitizeAnnouncementTemplates,
  sanitizePublicTvConfig,
  sanitizeQrText,
  sanitizeScenes,
  sanitizeTvConfig,
  sanitizeTvScreenId,
  sanitizeTvStreamUrl,
  SUPPORTED_TV_SCHEMA_VERSIONS,
  toPublicTvConfig,
  TV_LIMITS,
  TV_PUBLIC_MAX_BODY_BYTES,
  TV_SCENE_TYPES,
  TV_SCHEMA_VERSION,
  TV_SEASONAL_THEMES,
  validatePublicTvPayload,
} from '../src';

// Shared Wi-Fi detection table: [input, contains a Wi-Fi payload].
// Keep IDENTICAL with the club website repo (tests/api.test.mjs) so the two sanitizers cannot silently drift.
const WIFI_DETECTION_CASES = [
  ['WIFI:T:WPA;S:a;P:b;;', true],
  ['wifi:T:WPA;S:a;P:b;;', true],
  ['  WIFI:T:WPA;S:a;P:b;;', true],
  ['\u200BWIFI:T:WPA;S:a;P:b;;', true],
  ['\uFEFFWIFI:T:WPA;S:a;P:b;;', true],
  ['WI\u200BFI:T:WPA;S:a;P:b;;', true],
  ['W\u0000IFI:T:WPA;S:a;P:b;;', true],
  ['WiFi\u00A0:T:WPA;S:a;P:b;;', true],
  ['\tWIFI:T:nopass;S:Guest;;', true],
  ['Scan me: WIFI:T:WPA;S:a;P:b;;', true],
  ['https://x/?q=WIFI:abc', true],
  ['https://example.com', false],
  ['', false],
  ['WIFI', false],
  ['WIFI;T:WPA;S:a;P:b;;', false],
  ['Wi-Fi: ask the admin', false],
];

describe('TV Display config contracts', () => {
  it('provides expected defaults matching TV_LIMITS and TV_SCHEMA_VERSION', () => {
    expect(TV_SCHEMA_VERSION).toBe(3);
    expect(SUPPORTED_TV_SCHEMA_VERSIONS).toEqual([1, 2, 3]);
    expect(TV_PUBLIC_MAX_BODY_BYTES).toBe(4 * 1024 * 1024);

    const cfg = defaultTvConfig();
    expect(cfg).toEqual({
      schemaVersion: 3,
      updatedAt: 0,
      lang: 'pl',
      defaultSlideDurationSec: 8,
      localServerEnabled: true,
      localServerPort: DEFAULT_TV_PORT,
      autoPublish: true,
      announcementTemplates: [...DEFAULT_ANNOUNCEMENT_TEMPLATES],
      slides: [],
      qrCards: [],
      scenes: [{ id: 'map_promo', name: 'Map + Promo', type: 'map_promo' }],
      screens: [],
    });
    expect(cfg.autoPublish).toBe(true);
    expect(DEFAULT_TV_PORT).toBe(7425);

    expect(defaultPublicTvConfig()).toEqual({
      schemaVersion: 3,
      updatedAt: 0,
      lang: 'pl',
      defaultSlideDurationSec: 8,
      slides: [],
      qrCards: [],
      scenes: [{ id: 'map_promo', type: 'map_promo' }],
      screens: [],
    });
  });

  it('sanitizes slides, QR cards, limits, IDs, ports, and unsafe image URIs', () => {
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const raw = {
      updatedAt: 1700000123.9,
      lang: 'uk',
      defaultSlideDurationSec: 999,
      localServerEnabled: false,
      localServerPort: 80,
      slides: Array.from({ length: TV_LIMITS.maxSlides + 4 }, (_, i) => ({
        id: i < 2 ? 'dup' : `s-${i}`,
        enabled: i !== 1,
        imageDataUrl: i === 0 ? validPng : i === 2 ? 'javascript:alert(1)' : '/tv-assets/0123456789abcdef.webp',
        mode: i === 0 ? 'with_text' : 'invalid',
        title: `  Banner ${i}  `,
        subtitle: '  Promo  ',
        durationSec: 2,
      })),
      qrCards: Array.from({ length: TV_LIMITS.maxQrCards + 3 }, (_, i) => ({
        id: 'card',
        enabled: true,
        label: `Card ${i}`,
        sublabel: 'Scan me',
        qrSource: i === 0 ? 'generate' : 'upload',
        qrText: 'https://vade.pl',
        qrImageDataUrl: i === 1 ? validPng : 'data:text/html;base64,PGI+',
        bgType: i === 2 ? 'image' : 'color',
        bgColor: i === 0 ? '#12AB34' : 'not-a-color',
        bgImageDataUrl: '/tv-assets/fedcba9876543210.jpg',
      })),
    };

    const clean = sanitizeTvConfig(raw);
    expect(clean.updatedAt).toBe(1700000123);
    expect(clean.lang).toBe('ua');
    expect(clean.defaultSlideDurationSec).toBe(TV_LIMITS.maxDurationSec);
    expect(clean.localServerEnabled).toBe(false);
    expect(clean.localServerPort).toBe(TV_LIMITS.minPort);
    expect(clean.autoPublish).toBe(true);

    expect(sanitizeTvConfig({ autoPublish: false }).autoPublish).toBe(false);
    expect(sanitizeTvConfig({ autoPublish: 'no' }, { ...defaultTvConfig(), autoPublish: false }).autoPublish).toBe(false);
    expect(sanitizeTvConfig({ autoPublish: true }, { ...defaultTvConfig(), autoPublish: false }).autoPublish).toBe(true);

    expect(clean.slides).toHaveLength(TV_LIMITS.maxSlides);
    expect(new Set(clean.slides.map((s) => s.id)).size).toBe(TV_LIMITS.maxSlides);
    expect(clean.slides[0].imageDataUrl).toBe(validPng);
    expect(clean.slides[0].mode).toBe('with_text');
    expect(clean.slides[0].title).toBe('Banner 0');
    expect(clean.slides[0].durationSec).toBe(TV_LIMITS.minDurationSec);
    expect(clean.slides[1].enabled).toBe(false);
    expect(clean.slides[2].imageDataUrl).toBe('');
    expect(clean.slides[3].imageDataUrl).toBe('/tv-assets/0123456789abcdef.webp');

    expect(clean.qrCards).toHaveLength(TV_LIMITS.maxQrCards);
    expect(new Set(clean.qrCards.map((c) => c.id)).size).toBe(TV_LIMITS.maxQrCards);
    expect(clean.qrCards[0].bgColor).toBe('#12ab34');
    expect(clean.qrCards[1].bgColor).toBe('#161b26');
    expect(clean.qrCards[1].qrImageDataUrl).toBe(validPng);
    expect(clean.qrCards[2].qrImageDataUrl).toBeUndefined();
    expect(clean.qrCards[2].bgImageDataUrl).toBe('/tv-assets/fedcba9876543210.jpg');
  });

  it('validates safe TV image refs strictly', () => {
    expect(isSafeTvImageRef('/tv-assets/abcdef0123456789.webp')).toBe(true);
    expect(isSafeTvImageRef('/tv-assets/../secret.png')).toBe(false);
    expect(isSafeTvImageRef('data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=')).toBe(true);
    expect(isSafeTvImageRef('https://evil.example/a.png')).toBe(false);
    expect(isSafeTvImageRef('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
  });

  it('derives /api/tv-config URL from configured club-status webhook URL', () => {
    expect(deriveTvConfigUrl('https://vade-cyberclub.pages.dev/api/club-status')).toBe('https://vade-cyberclub.pages.dev/api/tv-config');
    expect(deriveTvConfigUrl('http://localhost:8788/api/status?x=1')).toBe('http://localhost:8788/api/tv-config');
    expect(deriveTvConfigUrl('https://vade.pl')).toBe('https://vade.pl/api/tv-config');
    expect(deriveTvConfigUrl('')).toBeNull();
    expect(deriveTvConfigUrl('ftp://vade.pl/api/club-status')).toBeNull();
  });

  it('normalizes QR card scope, auto-migrates legacy Wi-Fi cards to lan, and filters public config safely', () => {
    expect(isWifiQrText('WIFI:T:WPA;S:VADE_5G;P:secret;;')).toBe(true);
    expect(isWifiQrText('  \u0007wifi:T:nopass;S:Guest;;')).toBe(true);
    expect(isWifiQrText('https://vade.pl')).toBe(false);
    expect(isWifiQrText(null)).toBe(false);

    const sanitized = sanitizeTvConfig({
      updatedAt: 1700000555,
      lang: 'ua',
      localServerEnabled: true,
      localServerPort: 7425,
      qrCards: [
        { id: 'c1', label: 'Site', qrSource: 'generate', qrText: 'https://vade.pl' },
        { id: 'c2', label: 'WiFi upper', qrSource: 'generate', qrText: 'WIFI:T:WPA;S:VADE_5G;P:Pass123;;' },
        { id: 'c3', label: 'WiFi lower', qrSource: 'generate', qrText: '  wifi:T:WPA;S:VADE_2G;P:Pass456;;', scope: 'invalid-scope' },
        { id: 'c4', label: 'Public promo', qrSource: 'generate', qrText: 'https://t.me/vade', scope: 'public' },
      ],
    });

    expect(sanitized.qrCards.map((c) => c.scope)).toEqual(['both', 'lan', 'lan', 'public']);

    // Explicitly marked 'public'/'both' non-Wi-Fi cards keep their valid scopes.
    const explicitCards = [
      { id: 'lan-only', label: 'LAN Note', qrSource: 'generate', qrText: 'Rule #1', scope: 'lan' },
      { id: 'wifi-forced-pub', label: 'WiFi pub', qrSource: 'generate', qrText: 'WIFI:T:WPA;S:ClubNet;P:Secret99;;', scope: 'public' },
      { id: 'wifi-forced-both', label: 'WiFi both', qrSource: 'generate', qrText: 'wifi:T:WEP;S:ClubLegacy;P:Secret88;;', scope: 'both' },
      { id: 'pub', label: 'Instagram', qrSource: 'generate', qrText: 'https://instagram.com/vade', scope: 'public' },
      { id: 'both', label: 'Telegram', qrSource: 'generate', qrText: 'https://t.me/vade', scope: 'both' },
    ];
    const explicitBatches = [explicitCards.slice(0, 3), explicitCards.slice(3)].map((qrCards) =>
      sanitizeTvConfig({ updatedAt: 1700000556, localServerEnabled: true, localServerPort: 7425, qrCards }),
    );
    expect(explicitBatches.flatMap((b) => b.qrCards.map((c) => [c.id, c.scope]))).toEqual([
      ['lan-only', 'lan'],
      ['wifi-forced-pub', 'public'],
      ['wifi-forced-both', 'both'],
      ['pub', 'public'],
      ['both', 'both'],
    ]);

    const explicitPub = explicitBatches.map((b) => toPublicTvConfig(b));
    for (const pub of explicitPub) {
      expect('localServerEnabled' in pub).toBe(false);
      expect('localServerPort' in pub).toBe(false);
      expect('autoPublish' in pub).toBe(false);
    }
    expect(explicitPub.flatMap((p) => p.qrCards.map((c) => c.id))).toEqual(['pub', 'both']);
    expect(explicitPub[1].qrCards.find((c) => c.id === 'both')?.scope).toBe('both');

    const pubBoth = toPublicTvConfig(
      sanitizeTvConfig({
        qrCards: [
          { id: 'lan', label: 'LAN', qrText: 'Door PIN 1234', scope: 'lan' },
          { id: 'wifi-both', label: 'WiFi', qrText: 'WIFI:T:WPA;S:ClubNet;P:Secret99;;', scope: 'both' },
          { id: 'pub', label: 'Web', qrText: 'https://vade.pl', scope: 'public' },
          { id: 'both', label: 'All', qrText: 'https://t.me/vade', scope: 'both' },
        ],
      }),
    );
    expect(pubBoth.qrCards.map((c) => c.id)).toEqual(['pub', 'both']);

    // Invisible / zero-width Unicode characters cannot bypass WIFI: detection
    const obfuscated = sanitizeTvConfig({
      qrCards: [
        { id: 'zw-prefix', label: 'ZW1', qrText: '\u200BWIFI:T:WPA;S:ClubNet;P:SecretZeroWidth;;' },
        { id: 'zw-inner', label: 'ZW2', qrText: 'W\u200B\uFEFFIFI:T:WPA;S:ClubNet;P:SecretZeroInner;;', scope: 'public' },
      ],
    });
    expect(obfuscated.schemaVersion).toBe(3);
    expect(obfuscated.qrCards[0].scope).toBe('lan');
    const obfuscatedPub = toPublicTvConfig(obfuscated);
    expect(obfuscatedPub.schemaVersion).toBe(3);
    expect(obfuscatedPub.qrCards).toEqual([]);
  });

  it('validates public raster image refs (excluding SVG) and safe QR text payloads', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const svg = qrToSvgDataUrl('https://vade.pl');

    expect(isSafeTvImageRef(svg)).toBe(true);
    expect(isSafePublicTvImageRef(svg)).toBe(false);
    expect(isSafePublicTvImageRef('/tv-assets/abcdef0123456789.svg')).toBe(false);
    expect(isSafePublicTvImageRef('/tv-assets/abcdef0123456789.webp')).toBe(true);
    expect(isSafePublicTvImageRef(png)).toBe(true);
    expect(isSafePublicTvImageRef('data:image/png;base64,' + 'A'.repeat(TV_LIMITS.maxDataUrlBytes))).toBe(false);

    expect(isSafeQrText('')).toBe(true);
    expect(isSafeQrText('  \u200B  ')).toBe(true);
    expect(isSafeQrText('https://vade.pl/book?zone=vip')).toBe(true);
    expect(isSafeQrText('WIFI:T:WPA;S:VADE;P:1234;;')).toBe(true);
    expect(isSafeQrText('javascript:alert(1)')).toBe(false);
    expect(isSafeQrText('\u00A0java\tscript:alert(1)')).toBe(false);
    expect(isSafeQrText('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeQrText('ftp://vade.pl/file')).toBe(false);
    expect(sanitizeQrText('  https://vade.pl\u200B  ')).toBe('https://vade.pl');
    expect(sanitizeQrText('javascript:alert(1)')).toBe('');
  });

  it('validates and sanitizes public TV payloads across schema versions 1 and 2', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const svg = qrToSvgDataUrl('https://vade.pl');

    expect(validatePublicTvPayload(null)).toEqual({ code: 'bad_payload', message: 'Invalid payload', status: 400 });
    expect(validatePublicTvPayload([])).toEqual({ code: 'bad_payload', message: 'Invalid payload', status: 400 });

    // Accepts omitted, 1, 2, and 3 schema versions
    expect(validatePublicTvPayload({})).toBeNull();
    expect(validatePublicTvPayload({ schemaVersion: 1 })).toBeNull();
    expect(validatePublicTvPayload({ schemaVersion: 2 })).toBeNull();
    expect(validatePublicTvPayload({ schemaVersion: 3 })).toBeNull();

    // Rejects unsupported schema versions
    for (const badVersion of [0, 4, '3', null, 1.5]) {
      expect(validatePublicTvPayload({ schemaVersion: badVersion })).toEqual({
        code: 'bad_schema_version',
        message: 'Unsupported TV schema version',
        status: 400,
      });
    }

    // Invalid streamUrl is silently dropped by sanitizeSceneOptions without returning 400
    expect(
      validatePublicTvPayload({
        scenes: [{ id: 'st', name: 'Stream', type: 'stream', options: { streamUrl: 'https://evil.example/video' } }],
      }),
    ).toBeNull();
    expect(
      validatePublicTvPayload({
        scenes: [{ id: 'st', name: 'Stream', type: 'stream', options: { streamUrl: 'https://www.twitch.tv/vade_club' } }],
      }),
    ).toBeNull();

    // Rejects SVG, unsafe QR text, and invalid bgColor
    expect(validatePublicTvPayload({ slides: [{ imageDataUrl: svg }] })).toEqual({
      code: 'bad_image',
      message: 'Unsupported image format',
      status: 400,
    });
    expect(validatePublicTvPayload({ qrCards: [{ qrImageDataUrl: '/tv-assets/0123456789abcdef.svg' }] })).toEqual({
      code: 'bad_image',
      message: 'Unsupported image format',
      status: 400,
    });
    expect(validatePublicTvPayload({ qrCards: [{ bgImageDataUrl: svg }] })).toEqual({
      code: 'bad_image',
      message: 'Unsupported image format',
      status: 400,
    });
    expect(validatePublicTvPayload({ qrCards: [{ qrText: 'java\u200Bscript:alert(1)' }] })).toEqual({
      code: 'bad_qr_text',
      message: 'Unsafe QR text',
      status: 400,
    });
    expect(validatePublicTvPayload({ qrCards: [{ qrText: '\u200Bjavascript:alert(1)' }] })).toEqual({
      code: 'bad_qr_text',
      message: 'Unsafe QR text',
      status: 400,
    });
    expect(validatePublicTvPayload({ qrCards: [{ bgColor: 'red' }] })).toEqual({
      code: 'bad_color',
      message: 'Invalid color format',
      status: 400,
    });

    // sanitizePublicTvConfig always upgrades schemaVersion to 2 and drops LAN/WIFI/SVG/localServer*
    const pub = sanitizePublicTvConfig({
      schemaVersion: 1,
      updatedAt: 0,
      lang: 'uk',
      localServerEnabled: true,
      localServerPort: 7425,
      autoPublish: false,
      slides: [
        { id: 's1', imageDataUrl: png, mode: 'with_text', title: 'Promo' },
        { id: 's2', imageDataUrl: svg, mode: 'image_only' },
      ],
      qrCards: [
        { id: 'lan', label: 'LAN', qrText: 'http://10.0.0.1', scope: 'lan' },
        { id: 'wifi', label: 'WiFi', qrText: 'W\u200BIFI:T:WPA;S:VADE;P:123;;', scope: 'public' },
        { id: 'bad', label: 'Bad', qrText: 'javascript:alert(1)', bgColor: '#AABBCC', qrImageDataUrl: svg },
        { id: 'ok', label: 'Web', qrText: 'https://vade.pl', bgColor: '#12AB34', qrImageDataUrl: png },
      ],
    }, 123456);

    expect(pub.schemaVersion).toBe(3);
    expect(pub.updatedAt).toBe(123456);
    // v1/v2 configs migrate to one map_promo scene; scene names (editor labels) never leave the LAN
    expect(pub.scenes).toEqual([{ id: 'map_promo', type: 'map_promo' }]);
    expect(pub.lang).toBe('ua');
    expect('localServerEnabled' in pub).toBe(false);
    expect('localServerPort' in pub).toBe(false);
    expect('autoPublish' in pub).toBe(false);
    expect(pub.slides.map((s) => s.imageDataUrl)).toEqual([png, '']);
    expect(pub.qrCards.map((c) => c.id)).toEqual(['bad', 'ok']);
    expect(pub.qrCards[0].qrText).toBeUndefined();
    expect(pub.qrCards[0].qrImageDataUrl).toBeUndefined();
    expect(pub.qrCards[0].bgColor).toBe('#aabbcc');
    expect(pub.qrCards[1].bgColor).toBe('#12ab34');
    expect(pub.qrCards[1].qrImageDataUrl).toBe(png);

    // toPublicTvConfig preserves updatedAt === 0 on defaultTvConfig()
    expect(toPublicTvConfig(defaultTvConfig())).toEqual(defaultPublicTvConfig());
  });

  it('shared Wi-Fi detection table matches isWifiQrText and the public filter (kept identical with the site repo)', () => {
    for (const [input, expected] of WIFI_DETECTION_CASES) {
      const name = JSON.stringify(input);
      expect(isWifiQrText(input), name).toBe(expected);
      const pub = toPublicTvConfig(sanitizeTvConfig({ qrCards: [{ id: 'c', label: 'Card', qrText: input, scope: 'public' }] }));
      expect(pub.qrCards.length, name).toBe(expected ? 0 : 1);
    }
  });

  it('detects WIFI: anywhere in the text, in any case, through zero-width / BOM / NUL characters', () => {
    expect(isWifiQrText('Guest network -> WIFI:T:WPA;S:Club;P:pw;;')).toBe(true);
    expect(isWifiQrText('wIfI:T:WPA;S:Club;P:pw;;')).toBe(true);
    expect(isWifiQrText('W\u200BI\uFEFFF\u0000I:T:WPA;S:Club;P:pw;;')).toBe(true);
    expect(isWifiQrText('https://vade.pl/wifi')).toBe(false);
    expect(isWifiQrText(42)).toBe(false);

    const clean = sanitizeTvConfig({
      qrCards: [
        { id: 'mid', label: 'Info', qrText: 'Guest network -> WIFI:T:WPA;S:Club;P:pw;;' },
        { id: 'mixed', label: 'Info', qrText: 'wIfI:T:WPA;S:Club;P:pw;;' },
        { id: 'nul', label: 'Info', qrText: 'W\u200BI\uFEFFF\u0000I:T:WPA;S:Club;P:pw;;' },
        { id: 'site', label: 'Info', qrText: 'https://vade.pl/wifi' },
      ],
    });
    expect(clean.qrCards.map((c) => [c.id, c.scope])).toEqual([
      ['mid', 'lan'],
      ['mixed', 'lan'],
      ['nul', 'lan'],
      ['site', 'both'],
    ]);
  });

  it('migrates unscoped cards with Wi-Fi-looking labels to lan, respects explicit scopes, and normalises scope case/whitespace', () => {
    expect(looksLikeWifiLabel('Wi-Fi')).toBe(true);
    expect(looksLikeWifiLabel(undefined, 'Hasło do sieci')).toBe(true);
    expect(looksLikeWifiLabel('WLAN')).toBe(true);
    expect(looksLikeWifiLabel('Пароль')).toBe(true);
    expect(looksLikeWifiLabel('Password')).toBe(true);
    expect(looksLikeWifiLabel('Wi\u200B-Fi')).toBe(true);
    expect(looksLikeWifiLabel('Instagram', 'Follow us', null, 7)).toBe(false);

    const upload = { qrSource: 'upload', qrImageDataUrl: '/tv-assets/0123456789abcdef.png' };
    const unscoped = sanitizeTvConfig({
      qrCards: [
        { ...upload, id: 'wifi-label', label: 'Wi-Fi' },
        { ...upload, id: 'haslo-sub', label: 'Internet', sublabel: 'Hasło' },
        { ...upload, id: 'bad-scope', label: 'WiFi', scope: 'everywhere' },
        { ...upload, id: 'insta', label: 'Instagram' },
      ],
    });
    expect(unscoped.qrCards.map((c) => [c.id, c.scope])).toEqual([
      ['wifi-label', 'lan'],
      ['haslo-sub', 'lan'],
      ['bad-scope', 'lan'],
      ['insta', 'both'],
    ]);
    expect(toPublicTvConfig(unscoped).qrCards.map((c) => c.id)).toEqual(['insta']);

    // The owner's explicit choice wins over the label heuristic for non-Wi-Fi payloads
    const explicit = sanitizeTvConfig({
      qrCards: [
        { ...upload, id: 'wifi-both', label: 'Wi-Fi', scope: 'both' },
        { ...upload, id: 'haslo-pub', label: 'Internet', sublabel: 'Hasło', scope: 'public' },
      ],
    });
    expect(explicit.qrCards.map((c) => c.scope)).toEqual(['both', 'public']);
    expect(toPublicTvConfig(explicit).qrCards.map((c) => c.id)).toEqual(['wifi-both', 'haslo-pub']);

    const cased = sanitizeTvConfig({
      qrCards: [
        { id: 'upper', label: 'Door', qrText: 'DOOR-1', scope: 'LAN' },
        { id: 'padded', label: 'Door', qrText: 'DOOR-2', scope: ' lan ' },
        { id: 'pub', label: 'Site', qrText: 'https://vade.pl', scope: ' Public ' },
        { id: 'both', label: 'Tg', qrText: 'https://t.me/vade', scope: 'BOTH' },
      ],
    });
    expect(cased.qrCards.map((c) => c.scope)).toEqual(['lan', 'lan', 'public', 'both']);
    expect(toPublicTvConfig(cased).qrCards.map((c) => c.id)).toEqual(['pub', 'both']);
  });

  it('stores qrText unchanged apart from trim/limit (multi-line vCard, tabs, ZWJ) while detecting Wi-Fi on the raw text', () => {
    const vcard = 'BEGIN:VCARD\nVERSION:3.0\nFN:VADE\tClub\nTEL:+48123456789\nNOTE:\u200D\u200Cok\nEND:VCARD';
    const clean = sanitizeTvConfig({
      qrCards: [
        { id: 'vcard', label: 'Contact', qrText: `  ${vcard}\n` },
        { id: 'long', label: 'Long', qrText: 'x'.repeat(520) + 'WIFI:T:WPA;S:Club;P:pw;;' },
      ],
    });
    expect(clean.qrCards[0].qrText).toBe(vcard);
    expect(clean.qrCards[0].scope).toBe('both');
    // Detection runs on the raw input: the WIFI: tail beyond the 500-char limit still forces 'lan'
    expect(clean.qrCards[1].qrText).toBe('x'.repeat(500));
    expect(clean.qrCards[1].scope).toBe('lan');

    const reloaded = sanitizeTvConfig(JSON.parse(JSON.stringify(clean)));
    expect(reloaded.qrCards[0].qrText).toBe(vcard);
    expect(toPublicTvConfig(clean).qrCards.map((c) => c.qrText)).toEqual([vcard]);
  });

  it('public config drops disabled slides/cards, Wi-Fi in card labels and blanks WIFI: slide texts', () => {
    const png = '/tv-assets/0123456789abcdef.png';
    const pub = toPublicTvConfig(
      sanitizeTvConfig({
        updatedAt: 1700000777,
        localServerEnabled: true,
        localServerPort: 7425,
        slides: [
          { id: 'off', enabled: false, imageDataUrl: png, mode: 'with_text', title: 'Hidden promo' },
          { id: 'wifi-title', enabled: true, imageDataUrl: png, mode: 'with_text', title: 'WIFI:T:WPA;S:Club;P:SlideTitlePw;;', subtitle: 'Welcome' },
          { id: 'wifi-sub', enabled: true, imageDataUrl: png, mode: 'with_text', title: 'Tournament', subtitle: 'join wifi:T:WPA;S:Club;P:SlideSubPw;;' },
        ],
        qrCards: [
          { id: 'off-card', enabled: false, label: 'Old promo', qrText: 'https://vade.pl/old', scope: 'public' },
          { id: 'sub-wifi', label: 'Internet', sublabel: 'WIFI:T:WPA;S:Club;P:SublabelPw;;', qrText: 'https://vade.pl', scope: 'public' },
          { id: 'label-wifi', label: 'W\u200BIFI:S:Club;P:LabelPw;;', qrText: 'https://vade.pl', scope: 'both' },
          { id: 'ok', label: 'Instagram', qrText: 'https://instagram.com/vade', scope: 'both' },
        ],
      }),
    );

    expect(pub.slides.map((s) => s.id)).toEqual(['wifi-title', 'wifi-sub']);
    expect(pub.slides[0]).not.toHaveProperty('title');
    expect(pub.slides[0].subtitle).toBe('Welcome');
    expect(pub.slides[1].title).toBe('Tournament');
    expect(pub.slides[1]).not.toHaveProperty('subtitle');
    expect(pub.qrCards.map((c) => c.id)).toEqual(['ok']);

    const json = JSON.stringify(pub);
    expect(json).not.toMatch(/wifi:/i);
    expect(json).not.toMatch(/localServer/);
    for (const secret of ['SlideTitlePw', 'SlideSubPw', 'SublabelPw', 'LabelPw', 'Hidden promo', 'Old promo']) {
      expect(json).not.toContain(secret);
    }
  });
});

describe('Pure-TS ISO/IEC 18004 QR encoder', () => {
  const hasFinderAt = (size: number, modules: boolean[], r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const expected = r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        if (modules[(r0 + r) * size + (c0 + c)] !== expected) return false;
      }
    }
    return true;
  };

  it('encodes short URLs into v1/v2 matrices with valid finder patterns', () => {
    const m = encodeQrMatrix('https://vade.pl');
    expect(m.size).toBe(25); // 15 bytes -> v2 (25x25) at ECC M
    expect(m.modules).toHaveLength(m.size * m.size);
    expect(hasFinderAt(m.size, m.modules, 0, 0)).toBe(true);
    expect(hasFinderAt(m.size, m.modules, 0, m.size - 7)).toBe(true);
    expect(hasFinderAt(m.size, m.modules, m.size - 7, 0)).toBe(true);
  });

  it('encodes UTF-8 and Wi-Fi credentials across larger versions and produces valid SVG data URLs', () => {
    const wifi = 'WIFI:T:WPA;S:VADE_5G_Київ;P:Super\\;Pass123;;';
    const m = encodeQrMatrix(wifi);
    expect(m.size).toBeGreaterThanOrEqual(29);
    const svg = qrToSvg(wifi);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('viewBox="0 0');
    const url = qrToSvgDataUrl(wifi);
    expect(url.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(isSafeTvImageRef(url)).toBe(true);
  });

  it('sanitizes optional startAt and endAt on TvSlide and omits them when absent/invalid', () => {
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const cfg = sanitizeTvConfig({
      slides: [
        {
          id: 'promo-1',
          imageDataUrl: validPng,
          mode: 'with_text',
          title: 'Promo',
          startAt: '2026-12-05T12:00',
          endAt: '2026-12-10T23:59:00Z',
        },
        {
          id: 'promo-bad',
          imageDataUrl: validPng,
          mode: 'image_only',
          startAt: 'not-a-date',
          endAt: null,
        },
      ],
    });
    expect(cfg.slides[0].startAt).toBe('2026-12-05T11:00:00.000Z');
    expect(cfg.slides[0].endAt).toBe('2026-12-10T23:59:00.000Z');
    expect('startAt' in cfg.slides[1]).toBe(false);
    expect('endAt' in cfg.slides[1]).toBe(false);
  });

  it('validates and sanitizes TV screen IDs, screens registry config, and heartbeat URL derivation', () => {
    expect(DEFAULT_TV_SCREEN_ID).toBe('default');
    expect(DEFAULT_TV_SCENE_ID).toBe('map_promo');

    expect(isValidTvScreenId('default')).toBe(true);
    expect(isValidTvScreenId('lobby-1')).toBe(true);
    expect(isValidTvScreenId('A'.repeat(32))).toBe(true);
    expect(isValidTvScreenId('  reception-02  ')).toBe(true);

    expect(isValidTvScreenId('')).toBe(false);
    expect(isValidTvScreenId('A'.repeat(33))).toBe(false);
    expect(isValidTvScreenId('screen_1')).toBe(false);
    expect(isValidTvScreenId('екран-1')).toBe(false);
    expect(isValidTvScreenId('../etc')).toBe(false);
    expect(isValidTvScreenId('lobby 1')).toBe(false);
    expect(isValidTvScreenId(123)).toBe(false);

    expect(sanitizeTvScreenId('  tv-bar-01  ')).toBe('tv-bar-01');
    expect(sanitizeTvScreenId('../evil')).toBe('default');
    expect(sanitizeTvScreenId('bad_id')).toBe('default');
    expect(sanitizeTvScreenId('x'.repeat(33))).toBe('default');
    expect(sanitizeTvScreenId(null)).toBe('default');

    expect(deriveTvHeartbeatUrl('https://vade.pl/api/club-status')).toBe('https://vade.pl/api/tv-heartbeat');
    expect(deriveTvHeartbeatUrl('')).toBeNull();

    const clean = sanitizeTvConfig({
      screens: [
        { id: 'lobby-1', name: '  Фойє \u200B 1  ', sceneId: 'stream' },
        { id: 'lobby-1', name: 'Duplicate should be ignored', sceneId: 'promo_only' },
        { id: 'bad_id', name: 'Dropped', sceneId: 'map_promo' },
        { id: 'bar-2', name: 'Бар', sceneId: '' },
      ],
    });
    expect(clean.screens).toEqual([
      { id: 'lobby-1', name: 'Фойє  1', sceneId: 'map_promo' },
      { id: 'bar-2', name: 'Бар', sceneId: 'map_promo' },
    ]);

    // Public payload: ids + scenes only, names never leave the LAN (review 12).
    const pub = toPublicTvConfig(clean);
    expect(pub.screens).toEqual(clean.screens.map(({ id, sceneId }) => ({ id, sceneId })));

    // Enforces TV_LIMITS.maxScreens cap
    const many = sanitizeTvConfig({
      screens: Array.from({ length: 80 }, (_, i) => ({ id: `tv-${i}`, name: `TV ${i}` })),
    });
    expect(many.screens).toHaveLength(TV_LIMITS.maxScreens);
  });

  it('migrates legacy configs, validates Twitch/YouTube stream URLs, and sanitizes all 8 scenes & slide tags', () => {
    expect(TV_SCENE_TYPES).toEqual(['map_promo', 'map_only', 'promo_full', 'prices', 'stream', 'announcement', 'night', 'tournament']);

    // Legacy v1/v2 config without scenes migrates into one default map_promo scene
    const migrated = sanitizeTvConfig({ schemaVersion: 2, updatedAt: 42, slides: [], qrCards: [] });
    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.scenes).toEqual([{ id: 'map_promo', name: 'Map + Promo', type: 'map_promo' }]);

    // Twitch & YouTube URL sanitization canonicalizes & drops query/hash params
    expect(sanitizeTvStreamUrl('https://www.twitch.tv/vade_esports?foo=bar#top')).toBe('https://www.twitch.tv/vade_esports');
    expect(sanitizeTvStreamUrl('https://player.twitch.tv/?channel=vade_esports&parent=vade.pl')).toBe('https://www.twitch.tv/vade_esports');
    expect(sanitizeTvStreamUrl('https://youtu.be/dQw4w9WgXcQ?si=track123#t=5')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(sanitizeTvStreamUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=track123')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(sanitizeTvStreamUrl('http://twitch.tv/vade')).toBe('');
    expect(sanitizeTvStreamUrl('https://evil.example/watch?v=123')).toBe('');

    const longPrefix = 'scene_with_very_long_shared_prefix_';
    const deduped = sanitizeScenes([
      { id: `${longPrefix}1`, name: 'A', type: 'map_promo' },
      { id: `${longPrefix}2`, name: 'B', type: 'prices' },
    ]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].id).toHaveLength(32);
    expect(deduped[0].id).not.toBe(deduped[1].id);
    expect(new Set(deduped.map((s) => s.id)).size).toBe(2);

    expect(resolveStreamEmbedUrl('https://twitch.tv/vade_esports', 'vade.pl', true)).toEqual({
      provider: 'twitch',
      embedUrl: 'https://player.twitch.tv/?channel=vade_esports&parent=vade.pl&muted=true&autoplay=true',
      label: 'twitch.tv/vade_esports',
      canonicalUrl: 'https://www.twitch.tv/vade_esports',
    });
    expect(resolveStreamEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'localhost', false)).toEqual({
      provider: 'youtube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=0&rel=0&modestbranding=1',
      label: 'youtube.com/watch?v=dQw4w9WgXcQ',
      canonicalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });

    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const cfg = sanitizeTvConfig({
      slides: [
        { id: 's-night', imageDataUrl: validPng, mode: 'image_only', tags: ['NIGHT', ' night ', 'bad tag!', 'vip'] },
      ],
      scenes: [
        { id: 'main', name: 'Main Hall', type: 'map_promo' },
        { id: 'lobby-map', name: 'Lobby Map', type: 'map_only' },
        { id: 'promo', name: 'Promo TV', type: 'promo_full', options: { showClock: false } },
        { id: 'pricelist', name: 'Pricelist', type: 'prices', options: { showPackages: true } },
        { id: 'live', name: 'Twitch', type: 'stream', options: { streamUrl: 'https://www.twitch.tv/vade_club', muted: false } },
        { id: 'alert', name: 'Notice', type: 'announcement', options: { title: 'Maintenance', body: 'In 10 min', severity: 'warn' } },
        { id: 'night', name: 'Night TV', type: 'night', options: { dimOpacity: 0.6, slideTag: 'NIGHT' } },
        { id: 'trn', name: 'CS2 Cup', type: 'tournament', options: { tournamentId: 'trn-1' } },
        { id: 'bad-type', name: 'Unknown', type: 'invalid_scene_type' },
      ],
      screens: [
        { id: 'lobby-1', name: 'Lobby', sceneId: 'pricelist' },
        { id: 'bar-2', name: 'Bar', sceneId: 'missing-scene' },
      ],
    });

    expect(cfg.slides[0].tags).toEqual(['night', 'vip']);
    expect(cfg.scenes.map((s) => s.type)).toEqual(['map_promo', 'map_only', 'promo_full', 'prices', 'stream', 'announcement', 'night', 'tournament']);
    expect(cfg.scenes[4].options).toEqual({ streamUrl: 'https://www.twitch.tv/vade_club', muted: false });
    expect(cfg.scenes[5].options).toEqual({ title: 'Maintenance', body: 'In 10 min', severity: 'warn' });
    expect(cfg.scenes[6].options).toEqual({ dimOpacity: 0.6, slideTag: 'night' });
    expect(cfg.scenes[7].options).toEqual({ tournamentId: 'trn-1' });
    expect(cfg.screens).toEqual([
      { id: 'lobby-1', name: 'Lobby', sceneId: 'pricelist' },
      { id: 'bar-2', name: 'Bar', sceneId: 'main' },
    ]);

    expect(sanitizeScenes([])).toEqual(defaultTvScenes());
  });

  it('resolves screen schedules across midnight, DST transitions, empty rules, and slide date/time filters', () => {
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const cfg = sanitizeTvConfig({
      seasonalTheme: 'snow',
      scenes: [
        { id: 'default-map', name: 'Main Map', type: 'map_promo', options: { largeCounters: true } },
        { id: 'prices-day', name: 'Prices', type: 'prices' },
        { id: 'night-mode', name: 'Night', type: 'night', options: { dimOpacity: 0.6, slideTag: 'night' } },
      ],
      screens: [
        {
          id: 'lobby-1',
          name: 'Lobby',
          sceneId: 'default-map',
          seasonalTheme: 'halloween',
          schedule: [
            // First rule: Friday (5) + Saturday (6) night 22:00..06:00 -> night-mode
            { days: [5, 6], from: '22:00', to: '06:00', sceneId: 'night-mode' },
            // Second overlapping rule on Saturday (should lose to first matching rule)
            { days: [6], from: '20:00', to: '23:59', sceneId: 'prices-day' },
            // Sunday afternoon rule
            { days: [0], from: '12:00', to: '16:00', sceneId: 'prices-day' },
          ],
        },
        {
          id: 'dst-screen',
          name: 'DST Screen',
          sceneId: 'default-map',
          schedule: [
            { days: [0], from: '02:15', to: '03:15', sceneId: 'prices-day' },
          ],
        },
        {
          id: 'bar-empty',
          name: 'Bar',
          sceneId: 'default-map',
        },
      ],
      slides: [
        // Banner without dates/times -> always active (unless night scene requires tag)
        { id: 'always', imageDataUrl: validPng, mode: 'image_only' },
        // Night-tagged banner inside Saturday overnight window
        { id: 'night-slide', imageDataUrl: validPng, mode: 'image_only', tags: ['night'] },
        // Bounded banner
        {
          id: 'bounded',
          imageDataUrl: validPng,
          mode: 'image_only',
          startAt: '2026-03-28T00:00:00Z',
          endAt: '2026-03-29T12:00:00Z',
          days: [6, 0],
          timeFrom: '10:00',
          timeTo: '18:00',
        },
        // Expired banner
        {
          id: 'expired',
          imageDataUrl: validPng,
          mode: 'image_only',
          endAt: '2026-01-01T00:00:00Z',
        },
      ],
    });

    expect(cfg.scenes[0].options?.largeCounters).toBe(true);
    expect(isSlideExpired(cfg.slides[3], new Date('2026-03-28T12:00:00Z'))).toBe(true);
    expect(isSlideExpired(cfg.slides[0], new Date('2026-03-28T12:00:00Z'))).toBe(false);

    const cases: Array<{
      name: string;
      screenId: string;
      iso: string;
      expectedScene: string;
      expectedSlides: string[];
      expectedTheme: string;
    }> = [
      {
        name: 'empty schedule uses default scene and global snow theme',
        screenId: 'bar-empty',
        iso: '2026-03-28T14:00:00Z', // Sat 15:00 Warsaw (CET)
        expectedScene: 'default-map',
        expectedSlides: ['always', 'night-slide', 'bounded'],
        expectedTheme: 'snow',
      },
      {
        name: 'banner without dates still shows outside bounded slide window',
        screenId: 'bar-empty',
        iso: '2026-03-27T14:00:00Z', // Fri 15:00 Warsaw
        expectedScene: 'default-map',
        expectedSlides: ['always', 'night-slide'],
        expectedTheme: 'snow',
      },
      {
        name: 'first matching overnight rule wins at Sat 22:30 Warsaw and filters night slides',
        screenId: 'lobby-1',
        iso: '2026-03-28T21:30:00Z', // Sat 22:30 Warsaw (UTC+1)
        expectedScene: 'night-mode',
        expectedSlides: ['night-slide'],
        expectedTheme: 'halloween',
      },
      {
        name: 'overnight rule carries into Sun 00:30 CET before 06:00',
        screenId: 'lobby-1',
        iso: '2026-03-28T23:30:00Z', // Sun 00:30 Warsaw (prevDay = Sat = 6!)
        expectedScene: 'night-mode',
        expectedSlides: ['night-slide'],
        expectedTheme: 'halloween',
      },
      {
        name: 'DST spring-forward 2026-03-29: 00:59Z is 01:59 CET -> overnight Sat rule still wins over 02:30 Sun rule',
        screenId: 'lobby-1',
        iso: '2026-03-29T00:59:00Z',
        expectedScene: 'night-mode',
        expectedSlides: ['night-slide'],
        expectedTheme: 'halloween',
      },
      {
        name: 'DST spring-forward 2026-03-29: 01:05Z jumps to 03:05 CEST -> overnight Sat rule still wins until 06:00',
        screenId: 'lobby-1',
        iso: '2026-03-29T01:05:00Z',
        expectedScene: 'night-mode',
        expectedSlides: ['night-slide'],
        expectedTheme: 'halloween',
      },
      {
        name: 'Monday 02:30 Warsaw does NOT match Fri/Sat overnight rule (Sun is prevDay=0)',
        screenId: 'lobby-1',
        iso: '2026-03-30T00:30:00Z', // Mon 02:30 CEST
        expectedScene: 'default-map',
        expectedSlides: ['always', 'night-slide'],
        expectedTheme: 'halloween',
      },
      {
        name: 'DST fall-back 2026-10-25: 00:30Z is 02:30 CEST Sun -> matches Sun 02:15..03:15 prices rule',
        screenId: 'dst-screen',
        iso: '2026-10-25T00:30:00Z',
        expectedScene: 'prices-day',
        expectedSlides: ['always', 'night-slide'],
        expectedTheme: 'snow',
      },
      {
        name: 'DST fall-back 2026-10-25: 01:30Z is 02:30 CET Sun (repeated hour) -> matches Sun 02:15..03:15 prices rule',
        screenId: 'dst-screen',
        iso: '2026-10-25T01:30:00Z',
        expectedScene: 'prices-day',
        expectedSlides: ['always', 'night-slide'],
        expectedTheme: 'snow',
      },
      {
        name: 'DST fall-back 2026-10-25: 02:20Z is 03:20 CET Sun -> exits 03:15 rule back to default',
        screenId: 'dst-screen',
        iso: '2026-10-25T02:20:00Z',
        expectedScene: 'default-map',
        expectedSlides: ['always', 'night-slide'],
        expectedTheme: 'snow',
      },
    ];

    for (const c of cases) {
      const resolved = resolveScreenState(cfg, c.screenId, new Date(c.iso), 'Europe/Warsaw');
      expect(resolved.scene.id, c.name).toBe(c.expectedScene);
      expect(resolved.slides.map((s) => s.id), c.name).toEqual(c.expectedSlides);
      expect(resolved.seasonalTheme, c.name).toBe(c.expectedTheme);
    }
  });

  it('clamps sanitizer ranges for crop, ticker, seasonalTheme, schedules, and appends QR UTM idempotently', () => {
    expect(TV_SEASONAL_THEMES.slice(0, 3)).toEqual(['none', 'auto', 'snow']);
    expect(TV_SEASONAL_THEMES).toContain('halloween');
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

    const clean = sanitizeTvConfig({
      seasonalTheme: 'invalid-theme',
      ticker: {
        enabled: true,
        speed: 999,
        text: { pl: '  Promocja!  ', uk: '  Знижка -20%  ', en: 'A'.repeat(500) },
      },
      slides: [
        {
          id: 'crop-clamp',
          imageDataUrl: validPng,
          mode: 'image_only',
          focusX: -20,
          focusY: 180,
          zoom: 5.5,
          days: [9, 6, 1, 6, -1],
          timeFrom: '9:05',
          timeTo: '25:99',
        },
        {
          id: 'crop-low',
          imageDataUrl: '/tv-assets/0123456789abcdef.mp4',
          mode: 'image_only',
          focusX: 42.4,
          focusY: 75.6,
          zoom: 0.4,
        },
      ],
      screens: [
        {
          id: 'tv-1',
          name: 'TV 1',
          sceneId: 'map_promo',
          seasonalTheme: 'snow',
          schedule: [
            { days: [5, 1, 5], from: '8:00', to: '18:00', sceneId: 'map_promo' },
            { days: [], from: 'bad', to: '12:00', sceneId: 'map_promo' },
            { days: [], from: '10:00', to: '12:00', sceneId: 'non-existent' },
          ],
        },
      ],
    });

    expect(clean.seasonalTheme).toBeUndefined();
    expect(clean.ticker).toEqual({
      enabled: true,
      speed: TV_LIMITS.maxTickerSpeed,
      text: {
        pl: 'Promocja!',
        ua: 'Знижка -20%',
        en: 'A'.repeat(TV_LIMITS.maxTickerTextLen),
      },
    });
    expect(clean.slides[0].focusX).toBe(0);
    expect(clean.slides[0].focusY).toBe(100);
    expect(clean.slides[0].zoom).toBe(2);
    expect(clean.slides[0].days).toEqual([1, 6]);
    expect(clean.slides[0].timeFrom).toBe('09:05');
    expect(clean.slides[0].timeTo).toBeUndefined();
    expect(clean.slides[1].imageDataUrl).toBe('/tv-assets/0123456789abcdef.mp4');
    expect(clean.slides[1].focusX).toBe(42);
    expect(clean.slides[1].focusY).toBe(76);
    expect(clean.slides[1].zoom).toBe(TV_LIMITS.minZoom); // 0.4 -> 0.5: a picture may be smaller than its frame
    expect(clean.screens[0].seasonalTheme).toBe('snow');
    expect(clean.screens[0].schedule).toEqual([{ days: [1, 5], from: '08:00', to: '18:00', sceneId: 'map_promo' }]);

    // Public sanitizer drops LAN local mp4 but retains clamped ticker & seasonalTheme & schedule
    const pub = toPublicTvConfig(clean);
    expect(pub.ticker).toEqual(clean.ticker);
    expect(pub.slides[1].imageDataUrl).toBe('');
    expect(pub.screens?.[0]?.schedule).toEqual(clean.screens[0].schedule);

    // QR UTM appending (without duplication)
    const first = appendTvQrUtm('https://vade.example.test/#booking', 'lobby-1', 'https://www.vade.example.test');
    expect(first).toBe('https://vade.example.test/?utm_source=tv&utm_medium=screen&utm_campaign=lobby-1#booking');
    expect(appendTvQrUtm(first, 'lobby-1', 'https://vade.example.test')).toBe(first);
    expect(appendTvQrUtm('https://vade.example.test/?utm_campaign=promo2026', 'lobby-1', 'https://vade.example.test')).toBe(
      'https://vade.example.test/?utm_campaign=promo2026&utm_source=tv&utm_medium=screen',
    );
    expect(appendTvQrUtm('https://instagram.com/vade', 'lobby-1', 'https://vade.example.test')).toBe('https://instagram.com/vade');
    expect(appendTvQrUtm('WIFI:T:WPA;S:VADE;P:123;;', 'lobby-1', 'https://vade.example.test')).toBe('WIFI:T:WPA;S:VADE;P:123;;');
  });
});

describe('TV scene schedule and banner timing (task 14)', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  it('isSlideActiveAt: one rule for dates, weekdays and daily hours (Europe/Warsaw)', () => {
    // 2026-12-04 is a Friday (5); Warsaw is UTC+1 in December, UTC+2 in summer.
    const cases: Array<{ name: string; slide: Record<string, unknown>; iso: string; active: boolean }> = [
      { name: 'banner without dates or hours', slide: {}, iso: '2026-12-04T12:00:00Z', active: true },
      { name: 'startAt is inclusive', slide: { startAt: '2026-12-04T13:00' }, iso: '2026-12-04T12:00:00Z', active: true },
      { name: 'before startAt', slide: { startAt: '2026-12-04T13:00' }, iso: '2026-12-04T11:59:59Z', active: false },
      { name: 'endAt is exclusive', slide: { endAt: '2026-12-04T13:00' }, iso: '2026-12-04T12:00:00Z', active: false },
      { name: 'just before endAt', slide: { endAt: '2026-12-04T13:00' }, iso: '2026-12-04T11:59:59Z', active: true },
      { name: 'zoned endAt is respected', slide: { endAt: '2026-12-04T13:00:00Z' }, iso: '2026-12-04T12:30:00Z', active: true },
      { name: 'weekday match', slide: { days: [5] }, iso: '2026-12-04T12:00:00Z', active: true },
      { name: 'weekday mismatch', slide: { days: [1, 2] }, iso: '2026-12-04T12:00:00Z', active: false },
      { name: 'weekday follows Warsaw, not UTC (Sat 00:30 local)', slide: { days: [6] }, iso: '2026-12-04T23:30:00Z', active: true },
      { name: 'inside hours', slide: { timeFrom: '10:00', timeTo: '18:00' }, iso: '2026-12-04T16:59:00Z', active: true },
      { name: 'timeTo is exclusive', slide: { timeFrom: '10:00', timeTo: '18:00' }, iso: '2026-12-04T17:00:00Z', active: false },
      { name: 'across midnight, evening part', slide: { days: [5], timeFrom: '22:00', timeTo: '04:00' }, iso: '2026-12-04T22:30:00Z', active: true },
      { name: 'across midnight, after midnight belongs to the start day', slide: { days: [5], timeFrom: '22:00', timeTo: '04:00' }, iso: '2026-12-05T02:00:00Z', active: true },
      { name: 'across midnight, Saturday evening is not Friday', slide: { days: [5], timeFrom: '22:00', timeTo: '04:00' }, iso: '2026-12-05T22:30:00Z', active: false },
      { name: 'only timeFrom: until midnight', slide: { timeFrom: '20:00' }, iso: '2026-12-04T22:59:00Z', active: true },
      { name: 'only timeFrom: not the next morning', slide: { timeFrom: '20:00' }, iso: '2026-12-05T05:00:00Z', active: false },
      { name: 'only timeTo: from midnight', slide: { timeTo: '09:00' }, iso: '2026-12-04T07:59:00Z', active: true },
      { name: 'only timeTo: after it', slide: { timeTo: '09:00' }, iso: '2026-12-04T08:00:00Z', active: false },
      { name: 'DST summer offset (UTC+2)', slide: { timeFrom: '10:00', timeTo: '11:00' }, iso: '2026-07-01T08:30:00Z', active: true },
      { name: 'invalid hours are ignored', slide: { timeFrom: '25:00', timeTo: 'x' }, iso: '2026-12-04T03:00:00Z', active: true },
    ];
    for (const c of cases) {
      expect(isSlideActiveAt(c.slide, new Date(c.iso)), c.name).toBe(c.active);
    }
    expect(isSlideInDateWindow({ startAt: '2026-12-04T13:00', endAt: '2026-12-04T14:00' }, Date.parse('2026-12-04T12:00:00Z'))).toBe(true);
    // isSlideExpired agrees with the exclusive end: expired exactly when it stops being shown
    expect(isSlideExpired({ endAt: '2026-12-04T13:00' }, new Date('2026-12-04T12:00:00Z'))).toBe(true);
    expect(isSlideExpired({ endAt: '2026-12-04T13:00' }, new Date('2026-12-04T11:59:59Z'))).toBe(false);
    expect(isSlideExpired({}, new Date())).toBe(false);
  });

  it('resolveScreenState table: first rule wins, empty days = every day, DST, unknown screen, public config', () => {
    const cfg = sanitizeTvConfig({
      seasonalTheme: 'snow',
      scenes: [
        { id: 'main', name: 'Main', type: 'map_promo' },
        { id: 'happy', name: 'Happy hours', type: 'prices' },
        { id: 'late', name: 'Late', type: 'night', options: { slideTag: 'late' } },
      ],
      screens: [
        {
          id: 'tv-1',
          name: 'Hall',
          sceneId: 'main',
          schedule: [
            { days: [], from: '23:00', to: '02:00', sceneId: 'late' },
            { days: [], from: '16:00', to: '18:00', sceneId: 'happy' },
            { days: [0], from: '00:00', to: '00:00', sceneId: 'happy' },
          ],
        },
        // a spring-forward rule inside the skipped hour (02:00-03:00 does not exist on 2026-03-29)
        { id: 'tv-dst', name: 'DST', sceneId: 'main', schedule: [{ days: [0], from: '02:15', to: '03:15', sceneId: 'happy' }] },
      ],
      slides: [
        { id: 'plain', imageDataUrl: png, mode: 'image_only' },
        { id: 'late-only', imageDataUrl: png, mode: 'image_only', tags: ['late'] },
        { id: 'expired', imageDataUrl: png, mode: 'image_only', endAt: '2026-01-01T00:00' },
        { id: 'off', enabled: false, imageDataUrl: png, mode: 'image_only' },
      ],
    });
    const cases: Array<{ name: string; screen: string; iso: string; scene: string; slides: string[]; rule: string | null }> = [
      { name: 'Fri 12:00: no rule -> default scene', screen: 'tv-1', iso: '2026-12-04T11:00:00Z', scene: 'main', slides: ['plain', 'late-only'], rule: null },
      { name: 'Fri 16:30: empty days = every day', screen: 'tv-1', iso: '2026-12-04T15:30:00Z', scene: 'happy', slides: ['plain', 'late-only'], rule: '16:00' },
      { name: 'Fri 23:30: overnight rule, night scene shows only its tag', screen: 'tv-1', iso: '2026-12-04T22:30:00Z', scene: 'late', slides: ['late-only'], rule: '23:00' },
      { name: 'Sat 01:59: still the overnight rule after midnight', screen: 'tv-1', iso: '2026-12-05T00:59:00Z', scene: 'late', slides: ['late-only'], rule: '23:00' },
      { name: 'Sat 02:00: overnight rule ended (to is exclusive)', screen: 'tv-1', iso: '2026-12-05T01:00:00Z', scene: 'main', slides: ['plain', 'late-only'], rule: null },
      { name: 'Sun 00:30: earlier overnight rule wins over the whole-day Sunday rule', screen: 'tv-1', iso: '2026-12-05T23:30:00Z', scene: 'late', slides: ['late-only'], rule: '23:00' },
      { name: 'Sun 12:00: from == to means the whole day', screen: 'tv-1', iso: '2026-12-06T11:00:00Z', scene: 'happy', slides: ['plain', 'late-only'], rule: '00:00' },
      { name: 'DST spring 01:59 CET: before the rule', screen: 'tv-dst', iso: '2026-03-29T00:59:00Z', scene: 'main', slides: ['plain', 'late-only'], rule: null },
      { name: 'DST spring 03:05 CEST: inside 02:15-03:15', screen: 'tv-dst', iso: '2026-03-29T01:05:00Z', scene: 'happy', slides: ['plain', 'late-only'], rule: '02:15' },
      { name: 'DST spring 03:15 CEST: rule over', screen: 'tv-dst', iso: '2026-03-29T01:15:00Z', scene: 'main', slides: ['plain', 'late-only'], rule: null },
      { name: 'DST autumn 02:30 CEST (first pass)', screen: 'tv-dst', iso: '2026-10-25T00:30:00Z', scene: 'happy', slides: ['plain', 'late-only'], rule: '02:15' },
      { name: 'DST autumn 02:30 CET (repeated hour)', screen: 'tv-dst', iso: '2026-10-25T01:30:00Z', scene: 'happy', slides: ['plain', 'late-only'], rule: '02:15' },
      { name: 'unknown screen -> first scene', screen: 'nope', iso: '2026-12-04T22:30:00Z', scene: 'main', slides: ['plain', 'late-only'], rule: null },
    ];
    const pub = toPublicTvConfig(cfg);
    for (const c of cases) {
      for (const [label, source] of [['local', cfg], ['public', pub]] as const) {
        const r = resolveScreenState(source, c.screen, c.iso);
        expect(r.scene.id, `${label}: ${c.name}`).toBe(c.scene);
        expect(r.slides.map((s) => s.id), `${label}: ${c.name}`).toEqual(c.slides);
        expect(r.matchedRule?.from ?? null, `${label}: ${c.name}`).toBe(c.rule);
        expect(r.seasonalTheme, `${label}: ${c.name}`).toBe('snow');
      }
    }
    // empty config: default map_promo scene, no slides, no theme
    const empty = resolveScreenState({}, 'tv-1', '2026-12-04T12:00:00Z');
    expect(empty).toMatchObject({ screenId: 'tv-1', scene: { id: DEFAULT_TV_SCENE_ID, type: 'map_promo' }, slides: [], seasonalTheme: 'none' });
    // selectSceneSlides is the slide half of the same rule (used by the kiosk ?scene= preview)
    expect(selectSceneSlides(cfg.slides, { type: 'night', options: { slideTag: 'late' } }, '2026-12-04T12:00:00Z').map((s) => s.id)).toEqual(['late-only']);
  });

  it('appendTvQrUtm: only club website links, never duplicated, existing UTM kept (any case)', () => {
    const site = 'https://club.example.test';
    expect(appendTvQrUtm('https://club.example.test/ceny', 'tv-1', site)).toBe(
      'https://club.example.test/ceny?utm_source=tv&utm_medium=screen&utm_campaign=tv-1',
    );
    const once = appendTvQrUtm('https://www.club.example.test/?a=1#x', 'tv-1', site);
    expect(once).toBe('https://www.club.example.test/?a=1&utm_source=tv&utm_medium=screen&utm_campaign=tv-1#x');
    expect(appendTvQrUtm(once, 'tv-1', site)).toBe(once);
    expect(appendTvQrUtm(once, 'other-screen', site)).toBe(once);
    expect(appendTvQrUtm('https://club.example.test/?UTM_SOURCE=fb', 'tv-1', site)).toBe(
      'https://club.example.test/?UTM_SOURCE=fb&utm_medium=screen&utm_campaign=tv-1',
    );
    // an invalid screen id never reaches the URL
    expect(appendTvQrUtm('https://club.example.test/', '<x>', site)).toBe(
      'https://club.example.test/?utm_source=tv&utm_medium=screen&utm_campaign=default',
    );
    // other hosts, unknown site, non-URL texts and Wi-Fi payloads stay untouched
    expect(appendTvQrUtm('https://other.example.test/', 'tv-1', site)).toBe('https://other.example.test/');
    expect(appendTvQrUtm('https://club.example.test/', 'tv-1', '')).toBe('https://club.example.test/');
    expect(appendTvQrUtm('BEGIN:VCARD', 'tv-1', site)).toBe('BEGIN:VCARD');
    expect(appendTvQrUtm('WIFI:T:WPA;S:x;P:https://club.example.test;;', 'tv-1', site)).toBe('WIFI:T:WPA;S:x;P:https://club.example.test;;');
  });

  it('sanitizes and resolves emergency announcements (expiry, 3-lang, target screens) and strips private templates on public config', () => {
    expect(sanitizeAnnouncementOverlay(null)).toBeNull();
    expect(sanitizeAnnouncementOverlay({ text: '', until: '2030-01-01T00:00:00Z' })).toBeNull();
    expect(sanitizeAnnouncementOverlay({ text: 'Hello', until: 'bad-date' })).toBeNull();

    const multi = sanitizeAnnouncementOverlay({
      text: { pl: ' Zamykamy\u200B o 00:00 ', uk: ' Закриваємо о 00:00 ', en: ' Closing at 00:00 ' },
      until: '2026-12-05T20:00:00.000Z',
      screens: ['lobby-1', '../bad', 'bar-2'],
      severity: 'warn',
    });
    expect(multi).toEqual({
      text: { pl: 'Zamykamy o 00:00', ua: 'Закриваємо о 00:00', en: 'Closing at 00:00' },
      until: '2026-12-05T20:00:00.000Z',
      screens: ['lobby-1', 'bar-2'],
      severity: 'warn',
    });

    expect(resolveActiveAnnouncement(multi, 'lobby-1', '2026-12-05T19:50:00.000Z')).toEqual(multi);
    expect(resolveActiveAnnouncement(multi, 'default', '2026-12-05T19:50:00.000Z')).toBeNull();
    expect(resolveActiveAnnouncement(multi, 'lobby-1', '2026-12-05T20:00:00.000Z')).toBeNull();

    const tpls = sanitizeAnnouncementTemplates(['  Template A  ', '', 'Template A', 'Template B']);
    expect(tpls).toEqual(['Template A', 'Template B']);

    const full = sanitizeTvConfig({
      ...defaultTvConfig(),
      announcement: multi,
      announcementTemplates: ['Custom private template'],
      activeTournament: {
        id: 't1',
        name: 'Cup',
        game: 'CS2',
        startAt: '2026-12-05T19:00:00.000Z',
        pcIds: [1, 2],
        participants: ['A', 'B'],
        format: 'single_elimination',
        matches: [],
        status: 'active',
        screenIds: ['lobby-1'],
        previousScreenScenes: { 'lobby-1': 'map_promo' },
        notifiedT10: true,
        createdAt: '2026-12-05T18:00:00.000Z',
        updatedAt: '2026-12-05T18:00:00.000Z',
      },
    });
    const pub = toPublicTvConfig(full);
    expect(pub.announcement).toEqual(multi);
    expect('announcementTemplates' in pub).toBe(false);
    expect(pub.activeTournament?.id).toBe('t1');
    expect(JSON.stringify(pub)).not.toContain('Custom private template');
    expect(JSON.stringify(pub)).not.toContain('previousScreenScenes');
    expect(JSON.stringify(pub)).not.toContain('notifiedT10');
  });
});

describe('TV screen HUD (clock / counters) and animations', () => {
  const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

  it('knows every animation; none / auto are not drawn themselves', () => {
    expect(TV_ANIMATED_THEMES).not.toContain('none');
    expect(TV_ANIMATED_THEMES).not.toContain('auto');
    expect([...TV_ANIMATED_THEMES]).toEqual(TV_SEASONAL_THEMES.filter((t) => t !== 'none' && t !== 'auto'));
    for (const th of ['christmas', 'newyear', 'valentine', 'womensday', 'easter', 'spring', 'summer', 'autumn', 'ukraine', 'poland', 'confetti', 'balloons', 'lanterns', 'stars', 'cyber']) {
      expect(TV_ANIMATED_THEMES).toContain(th);
    }
  });

  it('keeps known themes, drops unknown ones and a global "none"', () => {
    const clean = sanitizeTvConfig({ seasonalTheme: 'newyear', screens: [{ id: 'tv-1', sceneId: 'map_promo', seasonalTheme: 'auto' }, { id: 'tv-2', sceneId: 'map_promo', seasonalTheme: 'fireworks' }] });
    expect(clean.seasonalTheme).toBe('newyear');
    expect(clean.screens[0].seasonalTheme).toBe('auto');
    expect(clean.screens[1].seasonalTheme).toBeUndefined();
    expect(sanitizeTvConfig({ seasonalTheme: 'none' }).seasonalTheme).toBeUndefined();
    expect(sanitizeTvConfig({ seasonalTheme: 'fireworks' }).seasonalTheme).toBeUndefined();
    expect(sanitizePublicTvConfig({ seasonalTheme: 'auto' }).seasonalTheme).toBe('auto');
  });

  it('computes Western and Orthodox Easter', () => {
    expect(westernEaster(2024)).toEqual({ month: 3, day: 31 });
    expect(westernEaster(2025)).toEqual({ month: 4, day: 20 });
    expect(westernEaster(2026)).toEqual({ month: 4, day: 5 });
    expect(westernEaster(2027)).toEqual({ month: 3, day: 28 });
    expect(orthodoxEaster(2024)).toEqual({ month: 5, day: 5 });
    expect(orthodoxEaster(2025)).toEqual({ month: 4, day: 20 });
    expect(orthodoxEaster(2026)).toEqual({ month: 4, day: 12 });
    expect(orthodoxEaster(2027)).toEqual({ month: 5, day: 2 });
  });

  it('auto: holidays first, otherwise the season (club time zone)', () => {
    const cases: Array<[string, string]> = [
      ['2026-12-24', 'christmas'],
      ['2026-12-31', 'newyear'],
      ['2027-01-02', 'newyear'],
      ['2027-01-03', 'snow'],
      ['2027-02-14', 'valentine'],
      ['2027-03-08', 'womensday'],
      ['2026-04-03', 'easter'],
      ['2026-04-06', 'easter'],
      ['2026-04-07', 'spring'],
      ['2026-04-10', 'easter'],
      ['2026-05-03', 'poland'],
      ['2026-11-11', 'poland'],
      ['2026-08-24', 'ukraine'],
      ['2026-06-01', 'balloons'],
      ['2026-07-15', 'summer'],
      ['2026-10-31', 'halloween'],
      ['2026-11-01', 'autumn'],
    ];
    for (const [day, theme] of cases) expect(autoSeasonalTheme(at(day)), day).toBe(theme);
    // 29.12 23:30 UTC is already 30.12 in Warsaw
    expect(autoSeasonalTheme(new Date('2026-12-29T23:30:00Z'))).toBe('newyear');
    expect(autoSeasonalTheme(new Date('2026-12-29T23:30:00Z'), 'UTC')).toBe('christmas');
  });

  it('resolveScreenState turns auto into the animation of the day; a screen can override it', () => {
    const cfg = {
      seasonalTheme: 'auto' as const,
      screens: [
        { id: 'tv-1', sceneId: 'map_promo' },
        { id: 'tv-2', sceneId: 'map_promo', seasonalTheme: 'none' as const },
        { id: 'tv-3', sceneId: 'map_promo', seasonalTheme: 'cyber' as const },
      ],
    };
    expect(resolveScreenState(cfg, 'tv-1', at('2026-12-24')).seasonalTheme).toBe('christmas');
    expect(resolveScreenState(cfg, 'tv-2', at('2026-12-24')).seasonalTheme).toBe('none');
    expect(resolveScreenState(cfg, 'tv-3', at('2026-12-24')).seasonalTheme).toBe('cyber');
  });

  it('HUD: no clock unless switched on; old configs keep their large counters', () => {
    expect(sanitizeTvHud(undefined)).toBeUndefined();
    expect(sanitizeTvHud('yes')).toBeUndefined();
    expect(sanitizeTvHud({ showClock: 'yes', showFreeCount: true })).toEqual({ showClock: false, showFreeCount: true, showBusyCount: false });

    expect(resolveTvHud({}, {})).toEqual({ clock: false, free: false, busy: false });
    expect(resolveTvHud({}, { options: { largeCounters: true } })).toEqual({ clock: false, free: true, busy: true });
    expect(resolveTvHud({ hud: { showClock: true } }, { options: { largeCounters: true } })).toEqual({ clock: true, free: false, busy: false });
    expect(effectiveTvHud({ scenes: [{}, { options: { largeCounters: true } }] })).toEqual({ showClock: false, showFreeCount: true, showBusyCount: true });
    expect(effectiveTvHud({ hud: { showBusyCount: true }, scenes: [{ options: { largeCounters: true } }] })).toEqual({ showClock: false, showFreeCount: false, showBusyCount: true });
  });

  it('HUD is stored and published as three booleans only', () => {
    const clean = sanitizeTvConfig({ hud: { showClock: true, showFreeCount: true, extra: 'x' } });
    expect(clean.hud).toEqual({ showClock: true, showFreeCount: true, showBusyCount: false });
    expect(sanitizeTvConfig({}).hud).toBeUndefined();
    expect(sanitizeTvConfig({ hud: null }, clean).hud).toBeUndefined();
    const pub = toPublicTvConfig(clean);
    expect(pub.hud).toEqual({ showClock: true, showFreeCount: true, showBusyCount: false });
    expect(sanitizePublicTvConfig({ hud: { showClock: 'true', note: 'private' } }).hud).toEqual({ showClock: false, showFreeCount: false, showBusyCount: false });
  });
});

describe('content targeting by screen', () => {
  const IMG = '/media/0123456789abcdef01234567.webp';
  const build = (over: Record<string, unknown> = {}) =>
    sanitizeTvConfig({
      updatedAt: 5,
      slides: [
        { id: 'all', imageDataUrl: IMG },
        { id: 'one', imageDataUrl: IMG, screens: ['tv-1', 'tv-2'] },
        { id: 'three', imageDataUrl: IMG, screens: ['tv-3'] },
      ],
      qrCards: [
        { id: 'q-all', label: 'A', qrText: 'https://a.pl' },
        { id: 'q-1', label: 'B', qrText: 'https://b.pl', screens: ['tv-1'] },
      ],
      scenes: [
        { id: 'map', name: 'Map', type: 'map_promo' },
        { id: 'promo', name: 'Promo', type: 'promo_full' },
        { id: 'vip', name: 'VIP prices', type: 'prices', screens: ['tv-3'] },
      ],
      screens: [
        { id: 'tv-1', name: 'One', sceneId: 'map' },
        { id: 'tv-2', name: 'Two', sceneId: 'promo' },
        { id: 'tv-3', name: 'Three', sceneId: 'vip' },
      ],
      ticker: {
        enabled: true,
        speed: 70,
        text: { pl: 'common', ua: 'спільний' },
        items: [
          { id: 'l1', text: { pl: 'only one' }, screens: ['tv-1'] },
          { id: 'l2', text: { pl: 'off' }, enabled: false },
        ],
      },
      schedule: [
        { days: [], from: '10:00', to: '12:00', sceneId: 'promo', screens: ['tv-1', 'tv-3'] },
        { days: [], from: '10:00', to: '12:00', sceneId: 'map' },
      ],
      ...over,
    });

  it('configs saved before targeting existed mean "every TV"', () => {
    const old = sanitizeTvConfig({
      slides: [{ id: 'a', imageDataUrl: IMG }],
      qrCards: [{ id: 'q', label: 'x', qrText: 'https://a.pl' }],
      scenes: [{ id: 'map', name: 'Map', type: 'map_promo' }],
      screens: [{ id: 'tv-1', name: '', sceneId: 'map' }],
      ticker: { enabled: true, speed: 70, text: { pl: 'hej' } },
    });
    expect(old.ticker).toEqual({ enabled: true, speed: 70, text: { pl: 'hej' } });
    for (const item of [old.slides[0], old.qrCards[0], old.scenes[0], old.ticker!]) {
      expect(item).not.toHaveProperty('screens');
      expect(isForScreen(item, 'anything')).toBe(true);
    }
    expect(old).not.toHaveProperty('schedule');
    expect(sanitizeTvConfig(JSON.parse(JSON.stringify(old)))).toEqual(old);
  });

  it('a list without one valid id shows the item nowhere, never everywhere', () => {
    const cfg = sanitizeTvConfig({ slides: [{ id: 'a', imageDataUrl: IMG, screens: ['bad id!', 7] }, { id: 'b', imageDataUrl: IMG, screens: [] }] });
    expect(cfg.slides[0].screens).toEqual([TV_TARGET_NOBODY]);
    expect(isForScreen(cfg.slides[0], 'default')).toBe(false);
    expect(isForScreen(cfg.slides[0], TV_TARGET_NOBODY)).toBe(false);
    expect(sanitizeTvConfig(cfg).slides[0].screens).toEqual([TV_TARGET_NOBODY]);
    expect(cfg.slides[1]).not.toHaveProperty('screens');
    expect(isValidTvScreenId(TV_TARGET_NOBODY)).toBe(false);
  });

  it('a deleted TV leaves the lists; an item made only for it is shown nowhere', () => {
    expect(removeScreenFromTargets(undefined, 'tv-1')).toBeUndefined();
    expect(removeScreenFromTargets(['tv-1', 'tv-2'], 'tv-1')).toEqual(['tv-2']);
    expect(removeScreenFromTargets(['tv-1'], 'tv-1')).toEqual([TV_TARGET_NOBODY]);
  });

  it('filterTvConfigForScreen: a TV receives only its own banners, scenes, cards, ticker lines, rules and record', () => {
    const cfg = build();
    const one = filterTvConfigForScreen(cfg, 'tv-1');
    expect(one.slides.map((s) => s.id)).toEqual(['all', 'one']);
    expect(one.qrCards.map((c) => c.id)).toEqual(['q-all', 'q-1']);
    expect(one.scenes.map((s) => s.id)).toEqual(['map', 'promo']);
    expect(one.screens.map((s) => s.id)).toEqual(['tv-1']);
    expect(one.screens[0].schedule?.map((r) => r.sceneId)).toEqual(['promo', 'map']);
    expect(one).not.toHaveProperty('schedule');
    expect(resolveTickerLines(one.ticker, 'tv-1', 'pl')).toEqual(['common', 'only one']);

    const three = filterTvConfigForScreen(cfg, 'tv-3');
    expect(three.slides.map((s) => s.id)).toEqual(['all', 'three']);
    expect(three.scenes.map((s) => s.id)).toEqual(['map', 'promo', 'vip']);
    expect(resolveTickerLines(three.ticker, 'tv-3', 'uk')).toEqual(['спільний']);

    // a TV nobody registered gets the common content and the rules made for every TV
    const unknown = filterTvConfigForScreen(cfg, 'new-tv');
    expect(unknown.slides.map((s) => s.id)).toEqual(['all']);
    expect(unknown.screens).toEqual([{ id: 'new-tv', name: '', sceneId: 'map', schedule: [{ days: [], from: '10:00', to: '12:00', sceneId: 'map' }] }]);
    expect(cfg).toEqual(build());
  });

  it('filtering first gives the same picture as filtering in the kiosk', () => {
    const cfg = build();
    for (const at of ['2026-12-15T10:30:00Z', '2026-12-15T15:00:00Z']) {
      for (const id of ['tv-1', 'tv-2', 'tv-3', 'new-tv']) {
        const whole = resolveScreenState(cfg, id, at);
        const own = resolveScreenState(filterTvConfigForScreen(cfg, id), id, at);
        expect(own.scene.id).toBe(whole.scene.id);
        expect(own.slides.map((s) => s.id)).toEqual(whole.slides.map((s) => s.id));
      }
    }
  });

  it('a scene meant for other TVs is skipped, in the schedule and as the main scene', () => {
    const cfg = build({ screens: [{ id: 'tv-1', name: '', sceneId: 'vip' }], schedule: [{ days: [], from: '00:00', to: '00:00', sceneId: 'vip' }] });
    expect(resolveScreenState(cfg, 'tv-1').scene.id).toBe('map');
    expect(resolveScreenState(cfg, 'tv-3').scene.id).toBe('vip');
  });

  it('the website gets targets, forced scenes and each screen with its full schedule, but no shared list or names', () => {
    const cfg = build();
    forceTvScene(cfg, 'tv-2', 'map', null);
    const pub = toPublicTvConfig(cfg);
    expect(pub).not.toHaveProperty('schedule');
    expect(pub.screens?.find((s) => s.id === 'tv-1')?.schedule).toHaveLength(2);
    expect(pub.screens?.find((s) => s.id === 'tv-2')).toMatchObject({ override: { sceneId: 'map', until: null } });
    expect(pub.scenes?.find((s) => s.id === 'vip')?.screens).toEqual(['tv-3']);
    expect(pub.qrCards.find((c) => c.id === 'q-1')?.screens).toEqual(['tv-1']);
    expect(pub.ticker?.items).toEqual([{ id: 'l1', enabled: true, text: { pl: 'only one' }, screens: ['tv-1'] }]);
    expect(JSON.stringify(pub)).not.toMatch(/One|Two|VIP prices/);
    expect(sanitizePublicTvConfig(pub)).toEqual(pub);
  });

  it('ticker lines with Wi-Fi details never leave the hall', () => {
    const cfg = build({ ticker: { enabled: true, speed: 70, text: {}, items: [{ id: 'w', text: { pl: 'WIFI:T:WPA;S:a;P:b;;', en: 'Wi-Fi password: 123' } }] } });
    expect(resolveTickerLines(cfg.ticker, 'tv-1', 'pl')).toHaveLength(1);
    expect(toPublicTvConfig(cfg).ticker).toEqual({ enabled: true, speed: 70, text: {} });
  });

  it('a screen can have its own clock and counters', () => {
    const cfg = build({ hud: { showClock: true }, screens: [{ id: 'tv-1', sceneId: 'map', hud: { showFreeCount: true } }, { id: 'tv-2', sceneId: 'map' }] });
    expect(resolveTvHud(cfg, null, 'tv-1')).toEqual({ clock: false, free: true, busy: false });
    expect(resolveTvHud(cfg, null, 'tv-2')).toEqual({ clock: true, free: false, busy: false });
    expect(toPublicTvConfig(cfg).screens?.[0].hud).toEqual({ showClock: false, showFreeCount: true, showBusyCount: false });
  });

  it('one schedule list: own rules of the screens and shared rules, stored without duplicates', () => {
    const cfg = build({ screens: [{ id: 'tv-1', name: '', sceneId: 'map', schedule: [{ days: [1], from: '08:00', to: '09:00', sceneId: 'promo' }] }], schedule: [{ days: [], from: '20:00', to: '21:00', sceneId: 'promo' }] });
    const rules = listTvScheduleRules(cfg);
    expect(rules.map((r) => r.screens)).toEqual([['tv-1'], undefined]);
    setTvScheduleRules(cfg, rules);
    expect(cfg.screens[0]).not.toHaveProperty('schedule');
    expect(listTvScheduleRules(sanitizeTvConfig(cfg))).toEqual(rules);
    setTvScheduleRules(cfg, []);
    expect(cfg).not.toHaveProperty('schedule');
  });
});

describe('forced scenes and the safe fallback', () => {
  const NOW = Date.parse('2026-12-15T10:30:00Z'); // 11:30 in Warsaw
  const IMG = '/media/0123456789abcdef01234567.webp';
  const build = () =>
    sanitizeTvConfig({
      scenes: [
        { id: 'map', name: 'Map', type: 'map_promo' },
        { id: 'price', name: 'Prices', type: 'prices' },
        { id: 'promo', name: 'Promo', type: 'promo_full' },
        { id: 'cup', name: 'Cup', type: 'tournament' },
        { id: 'other', name: 'Other TV', type: 'map_only', screens: ['tv-2'] },
      ],
      screens: [{ id: 'tv-1', name: '', sceneId: 'map', schedule: [{ days: [], from: '11:00', to: '13:00', sceneId: 'price' }] }],
    });

  it('a forced scene wins over the schedule until its time, then the schedule is back', () => {
    const cfg = build();
    expect(resolveScreenState(cfg, 'tv-1', NOW).scene.id).toBe('price');
    expect(forceTvScene(cfg, 'tv-1', 'cup', 30, NOW)).toBe(true);
    const forced = resolveScreenState(cfg, 'tv-1', NOW);
    expect(forced.scene.id).toBe('cup');
    expect(forced.override?.until).toBe('2026-12-15T11:00:00.000Z');
    expect(resolveScreenState(cfg, 'tv-1', NOW + 31 * 60_000).scene.id).toBe('price');
    pruneExpiredOverrides(cfg.screens, NOW + 31 * 60_000);
    expect(cfg.screens[0]).not.toHaveProperty('override');
  });

  it('refuses unknown scenes and scenes of other TVs; registers a new TV; clears', () => {
    const cfg = build();
    expect(forceTvScene(cfg, 'tv-1', 'nope', null)).toBe(false);
    expect(forceTvScene(cfg, 'tv-1', 'other', null)).toBe(false);
    expect(forceTvScene(cfg, 'tv-9', 'promo', null)).toBe(true);
    expect(cfg.screens.map((s) => s.id)).toEqual(['tv-1', 'tv-9']);
    expect(forceTvScene(cfg, 'tv-9', null, null)).toBe(true);
    expect(forceTvScene(cfg, 'tv-9', null, null)).toBe(false);
  });

  it('an override with an unreadable end is dropped, not kept forever', () => {
    const raw = (until: unknown) => sanitizeTvConfig({ ...build(), screens: [{ id: 'tv-1', sceneId: 'map', override: { sceneId: 'cup', until } }] }).screens[0].override;
    expect(raw('soon')).toBeUndefined();
    expect(raw(null)).toEqual({ sceneId: 'cup', until: null });
  });

  it('switchTvScene makes the new scene visible now and hands over to the next rule', () => {
    const cfg = build();
    expect(switchTvScene(cfg, 'tv-1', 'promo', NOW)).toBe(true);
    expect(cfg.screens[0]).toMatchObject({ sceneId: 'promo', override: { sceneId: 'promo', until: '2026-12-15T12:00:00.000Z' } });
    // outside the schedule no force is needed
    const later = Date.parse('2026-12-15T14:00:00Z');
    expect(switchTvScene(cfg, 'tv-1', 'map', later)).toBe(true);
    expect(cfg.screens[0]).not.toHaveProperty('override');
  });

  it('an empty scene is replaced by one with content, at the end by the hall map', () => {
    const cfg = build();
    cfg.screens[0] = { id: 'tv-1', name: '', sceneId: 'promo' };
    const at = (facts = {}, c = cfg) => applySceneFallback(c, resolveScreenState(c, 'tv-1', NOW), facts, NOW);
    expect(at()).toMatchObject({ scene: { id: 'map' }, emptyScene: { id: 'promo' } });
    cfg.slides.push({ id: 's', enabled: true, imageDataUrl: IMG, mode: 'image_only', screens: ['tv-2'] });
    expect(at().scene.id).toBe('map');
    cfg.slides[0].screens = ['tv-1'];
    expect(at()).toMatchObject({ scene: { id: 'promo' }, emptyScene: null });

    cfg.screens[0].sceneId = 'cup';
    expect(at().emptyScene).toBeNull(); // not known yet: no jump while the page loads
    expect(at({ hasTournament: false }).scene.id).toBe('map');

    const only = sanitizeTvConfig({ scenes: [{ id: 'live', name: 'Live', type: 'stream' }], screens: [{ id: 'tv-1', sceneId: 'live' }] });
    expect(at({ hasStream: false }, only).scene).toEqual({ id: TV_FALLBACK_SCENE_ID, type: 'map_only' });
    const prices = sanitizeTvConfig({ scenes: [{ id: 'p', name: 'P', type: 'prices' }] });
    expect(at({ content: null }, prices).scene.id).toBe(TV_FALLBACK_SCENE_ID);
    expect(at({ content: { packages: [{ name: 'Night' }] } }, prices).emptyScene).toBeNull();
  });

  it('price lists: view, zone filter, and a filter that matches nothing any more', () => {
    const content = { zones: [{ name: { pl: ' Standard ', uk: 'Стандарт' } }, { name: 'VIP  Room' }], packages: [{ name: 'Night' }] };
    const names = (o: object) => selectPriceItems<{ name: unknown }, { name: unknown }>(content, o);
    expect(tvZoneKey(content.zones[0].name)).toBe('standard');
    expect(names({}).zones).toHaveLength(2);
    expect(names({ priceZones: ['vip room'] }).zones).toEqual([content.zones[1]]);
    expect(names({ priceZones: ['gone'] }).zones).toHaveLength(2);
    expect(names({ pricesView: 'packages' })).toEqual({ zones: [], packages: content.packages });
    expect(names({ showPackages: false }).packages).toEqual([]);
    expect(resolvePricesView({ showPackages: false, pricesView: 'all' })).toBe('zones');
    const scene = sanitizeScenes([{ id: 'p', name: 'P', type: 'prices', options: { pricesView: 'packages', priceZones: [' VIP  Room ', 'vip room', ''] } }])[0];
    expect(scene.options).toEqual({ pricesView: 'packages', priceZones: ['vip room'] });
    const layout = (pricesLayout: unknown) => sanitizeScenes([{ id: 'p', name: 'P', type: 'prices', options: { pricesLayout } }])[0].options;
    expect(layout('table')).toEqual({ pricesLayout: 'table' });
    for (const other of ['cards', 'x', 1, null]) expect(layout(other)).toBeUndefined();
  });
});

describe('merge3 (editor draft over a changed config)', () => {
  it('keeps both sides, item by item, and the editor wins a real conflict', () => {
    const base = { lang: 'pl', ann: null as string | null, slides: [{ id: 'a', t: 1 }, { id: 'b', t: 1 }, { id: 'c', t: 1 }], hud: { x: 1, y: 1 } };
    const mine = { ...base, lang: 'en', slides: [{ id: 'b', t: 5 }, { id: 'a', t: 1 }, { id: 'n', t: 9 }], hud: { x: 2, y: 1 } };
    const theirs = { ...base, lang: 'ua', ann: 'Fire drill', slides: [{ id: 'a', t: 7 }, { id: 'b', t: 1 }, { id: 'c', t: 1 }, { id: 'z', t: 3 }], hud: { x: 1, y: 3 } };
    expect(merge3(base, mine, theirs)).toEqual({
      lang: 'en',
      ann: 'Fire drill',
      slides: [{ id: 'b', t: 5 }, { id: 'a', t: 7 }, { id: 'n', t: 9 }, { id: 'z', t: 3 }],
      hud: { x: 2, y: 3 },
    });
    expect(merge3(base, base, theirs)).toBe(theirs);
    expect(merge3(base, mine, base)).toBe(mine);
  });

  it('an item edited here survives its deletion there; an untouched one goes; removed fields stay removed', () => {
    const base = { l: [{ id: 1, v: 1 }, { id: 2, v: 1 }], opt: { a: 1 } as { a?: number } };
    expect(merge3(base, { ...base, l: [{ id: 1, v: 2 }, { id: 2, v: 1 }] }, { ...base, l: [] }).l).toEqual([{ id: 1, v: 2 }]);
    expect(merge3(base, { ...base, opt: {} }, { ...base, l: [] })).toEqual({ l: [], opt: {} });
  });
});
