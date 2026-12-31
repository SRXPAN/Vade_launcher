import type { ComponentProps } from 'react';
import { MediaView } from '../MediaView';
import './media.css';

export function MediaSimple(props: ComponentProps<typeof MediaView>) {
  return <MediaView {...props} />;
}
