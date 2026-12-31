import type { AppSettings, PcRecord, PcRuntime } from '@vade/protocol';
import { BookingGamesEditor } from '../ListsEditors';
import type { SimpleEditorProps } from './kit';
import './bookingGames.css';

export function BookingGamesSimple(props: SimpleEditorProps & { settings: AppSettings; pcs: PcRecord[]; runtimes: Record<number, PcRuntime> }) {
  return <BookingGamesEditor {...props} />;
}
