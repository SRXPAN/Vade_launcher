import { CalendarClock, LoaderCircle, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PcRecord } from '@vade/protocol';
import { api, errorText } from './api';
import { useI18n } from './i18n';
import { Modal, useToast } from './ui';

export interface ReservationModalProps {
  pc: PcRecord;
  onClose: () => void;
  onSaved: (pcs: PcRecord[]) => void;
}

function toLocalInputValue(iso: string | undefined, fallbackOffsetMs: number): string {
  const ms = iso && Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : Date.now() + fallbackOffsetMs;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(val: string): string | null {
  if (!val.trim()) return null;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function ReservationModal({ pc, onClose, onSaved }: ReservationModalProps) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();

  const [fromLocal, setFromLocal] = useState(() => toLocalInputValue(pc.reservation?.from, 0));
  const [toLocal, setToLocal] = useState(() => toLocalInputValue(pc.reservation?.to, 2 * 3600_000));
  const [note, setNote] = useState(() => pc.reservation?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFromLocal(toLocalInputValue(pc.reservation?.from, 0));
    setToLocal(toLocalInputValue(pc.reservation?.to, 2 * 3600_000));
    setNote(pc.reservation?.note ?? '');
    setError(null);
  }, [pc.id, pc.reservation]);

  const save = async () => {
    if (saving) return;
    const fromIso = fromLocalInputValue(fromLocal);
    const toIso = fromLocalInputValue(toLocal);
    if (!fromIso || !toIso || Date.parse(fromIso) >= Date.parse(toIso)) {
      setError(tr('res.invalidWindow'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const next = await api.setPcReservation(pc.id, {
        from: fromIso,
        to: toIso,
        ...(note.trim() ? { note: note.trim().slice(0, 200) } : {}),
      });
      toast('ok', tr('res.savedToast', { id: pc.id }));
      onSaved(next);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const next = await api.setPcReservation(pc.id, null);
      toast('ok', tr('res.clearedToast', { id: pc.id }));
      onSaved(next);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={tr('res.modalTitle', { id: pc.id })}
      icon={<CalendarClock size={18} color="#38bdf8" />}
      onClose={onClose}
      footer={
        <>
          {pc.reservation && (
            <button type="button" className="btn danger ghost" disabled={saving} onClick={() => void clear()}>
              <Trash2 size={14} />
              {tr('res.clearBtn')}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={saving} onClick={() => void save()}>
            {saving && <LoaderCircle size={14} className="spin" />}
            {t('common.save')}
          </button>
        </>
      }
    >
      {error && <div className="errors">{error}</div>}
      <div className="form-grid">
        <div className="field">
          <label>{tr('res.fromLabel')}</label>
          <input
            type="datetime-local"
            className="input"
            value={fromLocal}
            onChange={(e) => setFromLocal(e.target.value)}
            disabled={saving}
          />
        </div>
        <div className="field">
          <label>{tr('res.toLabel')}</label>
          <input
            type="datetime-local"
            className="input"
            value={toLocal}
            onChange={(e) => setToLocal(e.target.value)}
            disabled={saving}
          />
        </div>
      </div>
      <div className="field" style={{ marginTop: 10 }}>
        <label>{tr('res.noteLabel')}</label>
        <input
          className="input"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={tr('res.notePlaceholder')}
          disabled={saving}
        />
      </div>
    </Modal>
  );
}
