import { ReviewsFaqEditor } from '../ListsEditors';
import type { SimpleEditorProps } from './kit';
import './reviewsFaq.css';

export function ReviewsFaqSimple(props: SimpleEditorProps) {
  return <ReviewsFaqEditor {...props} />;
}
