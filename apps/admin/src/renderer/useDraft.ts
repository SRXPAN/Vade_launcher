import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { jsonEqual, merge3, type AppSettings } from '@vade/protocol';
import { api, errorText } from './api';
import { useI18n } from './i18n';
import { useRole } from './role';
import { useToast } from './ui';

export interface EntityDraftOptions {
  actionLabel?: string;
  savedToast?: string;
}

/**
 * Generic local editable copy of any persisted entity with dirty tracking, owner-gated save, and reset.
 * When `source` changes underneath (theme switch, announcement, tournament, automation rule), unsaved edits are kept and
 * applied on top of the new version; they used to be dropped without a word.
 */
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
  /** The version the draft was made from */
  const baseRef = useRef<T>(source);

  useEffect(() => {
    const base = baseRef.current;
    if (base === source) return;
    baseRef.current = source;
    setDraft((cur) => (cur === base ? source : merge3(base, cur, source)));
  }, [source]);

  const dirty = useMemo(() => !jsonEqual(draft, source), [draft, source]);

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

  /** Drops the draft in favour of `next` (pull, rollback, restore). Set the same object as the new `source`. */
  const replaceDraft = useCallback((next: T) => {
    baseRef.current = next;
    setDraft(next);
    setError(null);
  }, []);

  const saveNow = useCallback(async (): Promise<T | null> => {
    setSaving(true);
    setError(null);
    try {
      const sent = draft;
      const saved = await saveFn(sent);
      baseRef.current = saved;
      // Edits typed while the request was running stay unsaved edits.
      setDraft((cur) => (cur === sent ? saved : merge3(sent, cur, saved)));
      onSaved(saved);
      if (opts?.savedToast !== '') {
        toast('ok', opts?.savedToast ?? t('common.savedToast'));
      }
      return saved;
    } catch (e) {
      const text = errorText(e);
      setError(text);
      toast('error', text);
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

  return { draft, setDraft, update, dirty, reset, replaceDraft, save, saveNow, error, saving };
}

/** Local editable copy of AppSettings with dirty tracking and save/reset. */
export function useDraft(settings: AppSettings, onSaved: (s: AppSettings) => void) {
  const saveSettings = useCallback((next: AppSettings) => api.saveSettings(next), []);
  return useEntityDraft(settings, saveSettings, onSaved);
}
