import { describe, expect, it } from 'vitest';
import {
  deriveMediaApiUrl,
  deriveMediaFileUrl,
  detectMediaSignature,
  extractMediaKey,
  isSafeMediaImageUrl,
  isSafeMediaUrl,
  isSafePublicTvImageRef,
  isSafeTvImageRef,
  MEDIA_MAX_IMAGE_BYTES,
  MEDIA_MAX_VIDEO_BYTES,
  sanitizePublicTvConfig,
  sanitizeSiteContent,
  sanitizeTvConfig,
} from '../src';

function makePngBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function makeJpegBytes(): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
}

function makeWebpBytes(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x12, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  ]);
}

function makeMp4Bytes(brand = 'isom'): Uint8Array {
  const b = new Uint8Array(24);
  b[3] = 24;
  b.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
  for (let i = 0; i < 4; i++) b[8 + i] = brand.charCodeAt(i);
  return b;
}

function makeWebmBytes(): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  b.set([0x42, 0x82, 0x84], 4);
  b.set([0x77, 0x65, 0x62, 0x6d], 7); // "webm"
  return b;
}

describe('R2 Media contract & Tv/SiteContent /media/ integration', () => {
  it('detects magic-byte signatures for PNG, JPEG, WebP, MP4, WebM and rejects invalid files', () => {
    expect(MEDIA_MAX_IMAGE_BYTES).toBe(2 * 1024 * 1024);
    expect(MEDIA_MAX_VIDEO_BYTES).toBe(30 * 1024 * 1024);

    expect(detectMediaSignature(makePngBytes())).toEqual({
      ext: 'png',
      contentType: 'image/png',
      kind: 'image',
      maxBytes: MEDIA_MAX_IMAGE_BYTES,
    });
    expect(detectMediaSignature(makeJpegBytes())?.ext).toBe('jpg');
    expect(detectMediaSignature(makeWebpBytes())?.ext).toBe('webp');
    expect(detectMediaSignature(makeMp4Bytes())?.ext).toBe('mp4');
    expect(detectMediaSignature(makeWebmBytes())?.ext).toBe('webm');

    expect(detectMediaSignature(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(detectMediaSignature(new TextEncoder().encode('<html>hello</html>'))).toBeNull();
    expect(detectMediaSignature(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]))).toBeNull(); // GIF
    expect(detectMediaSignature(new Uint8Array([0x89, 0x50, 0x4e]))).toBeNull();
  });

  it('validates /media/<hash>.<ext> URLs, extracts keys, and derives endpoints', () => {
    const imgUrl = '/media/0123456789abcdef01234567.webp';
    const vidUrl = '/media/0123456789abcdef01234567.mp4';

    expect(isSafeMediaUrl(imgUrl)).toBe(true);
    expect(isSafeMediaUrl(vidUrl)).toBe(true);
    expect(isSafeMediaImageUrl(imgUrl)).toBe(true);
    expect(isSafeMediaImageUrl(vidUrl)).toBe(false);
    expect(isSafeMediaUrl('/media/../etc/passwd')).toBe(false);
    expect(isSafeMediaUrl('/media/0123456789abcdef01234567.svg')).toBe(false);

    expect(extractMediaKey(imgUrl)).toBe('0123456789abcdef01234567.webp');
    expect(deriveMediaApiUrl('https://vade.club/api/club-status')).toBe('https://vade.club/api/media');
    expect(deriveMediaFileUrl('https://vade.club/api/club-status', imgUrl)).toBe(
      'https://vade.club/media/0123456789abcdef01234567.webp',
    );
  });

  it('allows /media/… and legacy base64 in TvConfig while blocking videos on QR cards', () => {
    const validPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const imgUrl = '/media/0123456789abcdef01234567.png';
    const vidUrl = '/media/0123456789abcdef01234567.mp4';

    expect(isSafeTvImageRef(validPng)).toBe(true);
    expect(isSafeTvImageRef(imgUrl)).toBe(true);
    expect(isSafeTvImageRef(vidUrl)).toBe(true);
    expect(isSafePublicTvImageRef(validPng)).toBe(true);
    expect(isSafePublicTvImageRef(vidUrl)).toBe(true);

    const cfg = sanitizeTvConfig({
      slides: [
        { id: 's1', imageDataUrl: vidUrl, mode: 'image_only' },
        { id: 's2', imageDataUrl: validPng, mode: 'image_only' },
      ],
      qrCards: [
        { id: 'q1', label: 'Good', bgType: 'image', bgImageDataUrl: imgUrl },
        { id: 'q2', label: 'BadVid', bgType: 'image', bgImageDataUrl: vidUrl },
      ],
    });
    expect(cfg.slides.map((s) => s.imageDataUrl)).toEqual([vidUrl, validPng]);
    expect(cfg.qrCards[0].bgImageDataUrl).toBe(imgUrl);
    expect(cfg.qrCards[1].bgImageDataUrl).toBeUndefined();

    const pub = sanitizePublicTvConfig(cfg);
    expect(pub.slides[0].imageDataUrl).toBe(vidUrl);
    expect(pub.qrCards[0].bgImageDataUrl).toBe(imgUrl);
  });

  it('sanitizes SiteContent.gallery accepting /media/… and https:// URLs only', () => {
    const clean = sanitizeSiteContent({
      schemaVersion: 1,
      gallery: [
        { src: '/media/abcdef0123456789abcdef01.mp4', caption: { pl: 'Turniej' } },
        { src: 'https://i.imgur.com/test.webp', caption: 'Photo' },
        { src: 'javascript:alert(1)', caption: 'Drop' },
      ],
    });
    expect(clean?.gallery).toEqual([
      { src: '/media/abcdef0123456789abcdef01.mp4', caption: { pl: 'Turniej' }, isVideo: true },
      { src: 'https://i.imgur.com/test.webp', caption: 'Photo' },
    ]);
  });
});
