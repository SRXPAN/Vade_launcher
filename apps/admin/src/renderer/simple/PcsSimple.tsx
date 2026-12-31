import type { ComponentProps } from 'react';
import { PcsView } from '../PcsView';
import './pcs.css';

export function PcsSimple(props: ComponentProps<typeof PcsView>) {
  return <PcsView {...props} />;
}
