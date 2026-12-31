import type { ComponentProps } from 'react';
import { SettingsView } from '../SettingsView';
import './settings.css';

export function SettingsSimple(props: ComponentProps<typeof SettingsView>) {
  return <SettingsView {...props} />;
}
