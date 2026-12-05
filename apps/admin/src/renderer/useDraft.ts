import { useCallback, useEffect, useState } from 'react';
import type { AppSettings } from '@vade/protocol';
import { api, errorText } from './api';
import { useI18n } from './i18n';
import { useRole } from './role';
import { useToast } from './ui';

export interface EntityDraftOptions {
  actionLabel?: string;
  savedToast?: string;
}

/** Generic local editable copy of any persisted entity with dirty tracking, owner-gated save, and reset. */
export function useEntityDraft<T>(
  source: T,
  saveFn: (draft: T) => Promise<T>,
  onSaved: (saved: T) => void,
  opts?: EntityDraftOptions,
) {
  const { t } = useI18n();
  const toast = useToast();
  const { requireOwner } = useRole();
  const [draft, setDraft] = useState<T>(source);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(source);
  }, [source]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(source);

  const update = useCallback((fn: (d: T) => void) => {
    setDraft((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    setDraft(source);
    setError(null);
  }, [source]);

  const saveNow = useCallback(async (): Promise<T | null> => {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveFn(draft);
      onSaved(saved);
      if (opts?.savedToast !== '') {
        toast('ok', opts?.savedToast ?? t('common.savedToast'));
      }
      return saved;
    } catch (e) {
      setError(errorText(e));
      return null;
    } finally {
      setSaving(false);
    }
  }, [draft, saveFn, onSaved, opts?.savedToast, t, toast]);

  const save = useCallback(() => {
    requireOwner(opts?.actionLabel ?? t('common.save'), () => {
      void saveNow();
    });
  }, [requireOwner, opts?.actionLabel, t, saveNow]);

  return { draft, setDraft, update, dirty, reset, save, saveNow, error, saving };
}

/** Local editable copy of AppSettings with dirty tracking and save/reset. */
export function useDraft(settings: AppSettings, onSaved: (s: AppSettings) => void) {
  const saveSettings = useCallback((next: AppSettings) => api.saveSettings(next), []);
  return useEntityDraft(settings, saveSettings, onSaved);
}
