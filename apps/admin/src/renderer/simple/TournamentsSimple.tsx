import type { ComponentProps } from 'react';
import { TournamentsView } from '../TournamentsView';
import './tournaments.css';

export function TournamentsSimple(props: ComponentProps<typeof TournamentsView>) {
  return <TournamentsView {...props} />;
}
