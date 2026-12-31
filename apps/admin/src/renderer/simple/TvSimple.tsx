import type { ComponentProps } from 'react';
import { TvView } from '../tv/TvView';
import './tv.css';

export function TvSimple(props: ComponentProps<typeof TvView>) {
  return <TvView {...props} />;
}
