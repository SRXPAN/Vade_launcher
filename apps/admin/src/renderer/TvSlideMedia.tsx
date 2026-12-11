import { slideMediaStyle, type TvSlide } from '@vade/protocol';
import type { CSSProperties } from 'react';

/**
 * A banner picture (or video) framed exactly like on the TV (protocol slideMediaStyle): focus, zoom 0.5–2,
 * cover / contain; a smaller or whole picture sits over its own blurred copy. Fills its (relatively positioned,
 * overflow-hidden) parent.
 */
export function TvSlideMedia({
  slide,
  src,
  isVideo,
  alt = '',
  radius,
}: {
  slide: Pick<TvSlide, 'focusX' | 'focusY' | 'zoom' | 'fit'>;
  src: string;
  isVideo: boolean;
  alt?: string;
  radius?: number;
}) {
  const st = slideMediaStyle(slide);
  const media: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: '100%',
    objectFit: st.objectFit,
    objectPosition: st.objectPosition,
    transformOrigin: st.transformOrigin,
    transform: st.transform || undefined,
    display: 'block',
    borderRadius: radius,
  };
  return (
    <>
      {!isVideo && st.backdrop && (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            filter: 'blur(14px) brightness(0.55) saturate(1.2)',
            transform: 'scale(1.12)',
            borderRadius: radius,
          }}
        />
      )}
      {isVideo ? <video src={src} muted playsInline loop autoPlay style={media} /> : <img src={src} alt={alt} style={media} />}
    </>
  );
}
