import { TriangleAlert } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { Modal } from './ui';

interface OpenDraft {
  /** Saves the draft; the guard continues when the draft is no longer dirty. Without it only discarding is offered. */
  save?: () => void;
}

interface DraftGuardValue {
  report: (id: symbol, draft: OpenDraft | null) => void;
  /** Runs `go` at once, or asks first when something is not saved. */
  leave: (go: () => void) => void;
}

const DraftGuardContext = createContext<DraftGuardValue>({ report: () => undefined, leave: (go) => go() });

/**
 * Switching the section unmounts its editor, and the unsaved draft with it. Editors report their drafts here (SaveBar does
 * it for them), and leaving asks: stay, save and go on, or go without saving.
 */
export function DraftGuardProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const drafts = useRef(new Map<symbol, OpenDraft>());
  const [count, setCount] = useState(0);
  const [pending, setPending] = useState<{ go: () => void; saving: boolean } | null>(null);

  const report = useCallback((id: symbol, draft: OpenDraft | null) => {
    if (draft) drafts.current.set(id, draft);
    else drafts.current.delete(id);
    setCount(drafts.current.size);
  }, []);

  const leave = useCallback((go: () => void) => {
    if (drafts.current.size === 0) go();
    else setPending({ go, saving: false });
  }, []);

  useEffect(() => {
    void api.setDraftState(count > 0);
  }, [count]);

  // "Save and go on": the draft is saved by its own editor (PIN question, validation); go when nothing is left.
  useEffect(() => {
    if (!pending?.saving || count > 0) return;
    setPending(null);
    pending.go();
  }, [pending, count]);

  // The save did not happen (PIN question closed, server error shown by the editor): forget the planned move.
  useEffect(() => {
    if (!pending?.saving) return;
    const timer = setTimeout(() => setPending(null), 15_000);
    return () => clearTimeout(timer);
  }, [pending]);

  const value = useMemo(() => ({ report, leave }), [report, leave]);
  const canSave = [...drafts.current.values()].every((d) => d.save);

  return (
    <DraftGuardContext.Provider value={value}>
      {children}
      {pending && !pending.saving && (
        <Modal
          title={t('draft.leaveTitle')}
          icon={<TriangleAlert size={18} color="var(--warn)" />}
          onClose={() => setPending(null)}
          footer={
            <>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  const { go } = pending;
                  drafts.current.clear();
                  setCount(0);
                  setPending(null);
                  go();
                }}
              >
                {t('draft.leaveDiscard')}
              </button>
              <span className="spacer" />
              <button type="button" className="btn" onClick={() => setPending(null)}>
                {t('draft.leaveStay')}
              </button>
              {canSave && (
                <button
                  type="button"
                  className="btn primary"
                  autoFocus
                  onClick={() => {
                    setPending({ ...pending, saving: true });
                    for (const d of drafts.current.values()) d.save?.();
                  }}
                >
                  {t('draft.leaveSave')}
                </button>
              )}
            </>
          }
        >
          <div className="muted">{t('draft.leaveText')}</div>
        </Modal>
      )}
    </DraftGuardContext.Provider>
  );
}

/** Reports an editor's unsaved draft while `dirty` (and the component is mounted). */
export function useDraftGuard(dirty: boolean, save?: () => void): void {
  const { report } = useContext(DraftGuardContext);
  const id = useRef(Symbol('draft'));
  const saveRef = useRef(save);
  saveRef.current = save;
  const canSave = Boolean(save);
  useEffect(() => {
    if (!dirty) return;
    const key = id.current;
    report(key, canSave ? { save: () => saveRef.current?.() } : {});
    return () => report(key, null);
  }, [dirty, canSave, report]);
}

export function useLeaveGuard(): (go: () => void) => void {
  return useContext(DraftGuardContext).leave;
}
