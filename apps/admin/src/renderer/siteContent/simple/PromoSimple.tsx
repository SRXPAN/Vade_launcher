import { PromoEditor } from '../PromoStreamEditors';
import type { SimpleEditorProps } from './kit';
import './promo.css';

export function PromoSimple(props: SimpleEditorProps & { onOpenTvTab?: () => void }) {
  return <PromoEditor {...props} />;
}
