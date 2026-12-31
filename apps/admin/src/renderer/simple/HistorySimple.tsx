import type { ComponentProps } from 'react';
import { HistoryView } from '../HistoryView';
import './history.css';

export function HistorySimple(props: ComponentProps<typeof HistoryView>) {
  return <HistoryView {...props} />;
}
