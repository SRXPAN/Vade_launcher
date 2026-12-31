import { StreamEditor } from '../PromoStreamEditors';
import type { SimpleEditorProps } from './kit';
import './stream.css';

export function StreamSimple(props: SimpleEditorProps & { onSetLive: (active: boolean, hours: number) => void; liveBusy?: boolean }) {
  return <StreamEditor {...props} />;
}
