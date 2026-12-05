import { extractMediaKey, type SiteContent, type TvDisplayConfig } from '@vade/protocol';

export interface MediaUsageRef {
  area: 'tv-slide' | 'tv-qr' | 'site-gallery';
  index: number;
  label?: string;
}

/** Collects all references to `/media/<key>` across TV slides, TV QR cards, and website gallery items. */
export function collectMediaUsage(
  tvConfig: TvDisplayConfig,
  siteContent: SiteContent,
): Record<string, MediaUsageRef[]> {
  const usage: Record<string, MediaUsageRef[]> = {};
  const add = (rawUrl: string | undefined, ref: MediaUsageRef) => {
    if (!rawUrl) return;
    const key = extractMediaKey(rawUrl);
    if (!key) return;
    if (!usage[key]) usage[key] = [];
    usage[key].push(ref);
  };

  tvConfig.slides.forEach((slide, i) => {
    add(slide.imageDataUrl, {
      area: 'tv-slide',
      index: i + 1,
      ...(slide.title ? { label: slide.title } : {}),
    });
  });

  tvConfig.qrCards.forEach((card, i) => {
    add(card.qrImageDataUrl, {
      area: 'tv-qr',
      index: i + 1,
      ...(card.label ? { label: card.label } : {}),
    });
    add(card.bgImageDataUrl, {
      area: 'tv-qr',
      index: i + 1,
      ...(card.label ? { label: card.label } : {}),
    });
  });

  (siteContent.gallery ?? []).forEach((item, i) => {
    const caption =
      typeof item.caption === 'string'
        ? item.caption
        : item.caption?.pl || item.caption?.uk || item.caption?.en || item.caption?.ru || undefined;
    add(item.src, {
      area: 'site-gallery',
      index: i + 1,
      ...(caption ? { label: caption } : {}),
    });
  });

  return usage;
}
