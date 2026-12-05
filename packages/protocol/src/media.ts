import { deriveSiteEndpointUrl } from './siteUrl';

export const MEDIA_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024;

export const MEDIA_KEY_RE = /^[a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm)$/i;
export const MEDIA_URL_RE = /^\/media\/([a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm))$/i;
export const MEDIA_IMAGE_URL_RE = /^\/media\/([a-f0-9]{16,64}\.(?:webp|jpg|png))$/i;

export type MediaExt = 'webp' | 'jpg' | 'png' | 'mp4' | 'webm';
export type MediaKind = 'image' | 'video';

export interface MediaSignatureInfo {
  ext: MediaExt;
  contentType: 'image/webp' | 'image/jpeg' | 'image/png' | 'video/mp4' | 'video/webm';
  kind: MediaKind;
  maxBytes: number;
}

export interface MediaItem {
  key: string;
  url: string;
  contentType: string;
  kind: MediaKind;
  size: number;
  uploadedAt: string;
  etag?: string;
}

const MP4_BRANDS = new Set<string>([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'avc1',
  'mp41',
  'mp42',
  'M4V ',
  'dash',
  'msnv',
  'qt  ',
]);

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/** Validates real magic bytes / container headers for WebP, JPEG, PNG, MP4, and WebM. */
export function detectMediaSignature(bytes: Uint8Array): MediaSignatureInfo | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: 'png', contentType: 'image/png', kind: 'image', maxBytes: MEDIA_MAX_IMAGE_BYTES };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg', kind: 'image', maxBytes: MEDIA_MAX_IMAGE_BYTES };
  }

  // WebP: "RIFF" <4 bytes> "WEBP"
  if (asciiSlice(bytes, 0, 4) === 'RIFF' && asciiSlice(bytes, 8, 12) === 'WEBP') {
    return { ext: 'webp', contentType: 'image/webp', kind: 'image', maxBytes: MEDIA_MAX_IMAGE_BYTES };
  }

  // WebM / EBML: 1A 45 DF A3 + "webm" DocType inside header
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const header = asciiSlice(bytes, 0, Math.min(bytes.length, 64)).toLowerCase();
    if (header.includes('webm')) {
      return { ext: 'webm', contentType: 'video/webm', kind: 'video', maxBytes: MEDIA_MAX_VIDEO_BYTES };
    }
    return null;
  }

  // ISO BMFF / MP4: size >= 12 (or 0 for rest), type == "ftyp", known brand at 8..12
  if (asciiSlice(bytes, 4, 8) === 'ftyp') {
    const boxSize =
      ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    const brand = asciiSlice(bytes, 8, 12);
    if (boxSize >= 12 && boxSize <= bytes.length && MP4_BRANDS.has(brand)) {
      return { ext: 'mp4', contentType: 'video/mp4', kind: 'video', maxBytes: MEDIA_MAX_VIDEO_BYTES };
    }
  }

  return null;
}

/** Checks whether a string is a canonical `/media/<hash>.<ext>` reference. */
export function isSafeMediaUrl(v: unknown): boolean {
  return typeof v === 'string' && MEDIA_URL_RE.test(v.trim());
}

/** Checks whether a string is a canonical `/media/<hash>.<webp|jpg|png>` image reference. */
export function isSafeMediaImageUrl(v: unknown): boolean {
  return typeof v === 'string' && MEDIA_IMAGE_URL_RE.test(v.trim());
}

/** Extracts normalized lowercase `<hash>.<ext>` key from `/media/<key>` or a bare key. */
export function extractMediaKey(urlOrKey: string): string | null {
  if (typeof urlOrKey !== 'string') return null;
  const trimmed = urlOrKey.trim();
  const urlMatch = MEDIA_URL_RE.exec(trimmed);
  if (urlMatch) return urlMatch[1].toLowerCase();
  return MEDIA_KEY_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** Derives the club website's `/api/media` endpoint from `site.url`. */
export function deriveMediaApiUrl(siteUrl: string): string | null {
  return deriveSiteEndpointUrl(siteUrl, '/api/media');
}

/** Derives the full public URL `/media/<key>` from `site.url` and a validated media key. */
export function deriveMediaFileUrl(siteUrl: string, key: string): string | null {
  const cleanKey = extractMediaKey(key);
  if (!cleanKey) return null;
  return deriveSiteEndpointUrl(siteUrl, `/media/${cleanKey}`);
}
