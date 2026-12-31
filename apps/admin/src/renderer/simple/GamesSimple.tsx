import type { ComponentProps } from 'react';
import { GamesView } from '../GamesView';
import './games.css';

export function GamesSimple(props: ComponentProps<typeof GamesView>) {
  return <GamesView {...props} />;
}
