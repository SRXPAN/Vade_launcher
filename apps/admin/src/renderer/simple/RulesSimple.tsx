import type { ComponentProps } from 'react';
import { RulesView } from '../RulesView';
import './rules.css';

export function RulesSimple(props: ComponentProps<typeof RulesView>) {
  return <RulesView {...props} />;
}
