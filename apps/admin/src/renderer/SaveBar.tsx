import { Save, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useDraftGuard } from './draftGuard';
import { useI18n } from './i18n';

export function SaveBar({
  dirty,
  saving,
  onSave,
  onReset,
  extra,
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onReset: () => void;
  /** Optional extra element between the "unsaved" note and the buttons */
  extra?: ReactNode;
}) {
  const { t } = useI18n();
  useDraftGuard(dirty, onSave);
  if (!dirty) return null;
  return (
    <div className="savebar">
      <div className="savebar-inner">
        <span className="muted">{t('common.unsaved')}</span>
        {extra}
        <button className="btn" onClick={onReset}>
          <Undo2 size={15} /> {t('common.cancel')}
        </button>
        <button className="btn primary" disabled={saving} onClick={onSave}>
          <Save size={15} /> {t('common.save')}
        </button>
      </div>
    </div>
  );
}
