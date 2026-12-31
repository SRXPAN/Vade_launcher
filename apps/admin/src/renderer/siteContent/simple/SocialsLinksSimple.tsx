import { SocialsLinksEditor } from '../ListsEditors';
import type { SimpleEditorProps } from './kit';
import './socialsLinks.css';

export function SocialsLinksSimple(props: SimpleEditorProps) {
  return <SocialsLinksEditor {...props} />;
}
