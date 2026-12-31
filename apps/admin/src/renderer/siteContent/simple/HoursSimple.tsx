import { HoursEditor } from '../HoursPricingEditors';
import type { SimpleEditorProps } from './kit';
import './hours.css';

export function HoursSimple(props: SimpleEditorProps) {
  return <HoursEditor {...props} />;
}
