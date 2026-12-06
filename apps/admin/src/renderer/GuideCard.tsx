import { BookOpen, Check, ChevronDown, ChevronUp, Pencil, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppSettings } from '@vade/protocol';
import { api, errorText } from './api';
import { useI18n } from './i18n';
import { useToast } from './ui';

interface Props {
  guideKey: string;
  defaultText: string;
  settings: AppSettings;
  onSaved: (s: AppSettings) => void;
}

export function GuideCard({ guideKey, defaultText, settings, onSaved }: Props) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();

  const customText = settings.ui.sectionGuides?.[guideKey];
  const isCustom = Boolean(customText?.trim());
  const displayText = isCustom ? customText! : defaultText;

  const [collapsed, setCollapsed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState(displayText);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEditing(false);
    setDraftText(isCustom ? customText! : defaultText);
  }, [guideKey, isCustom, customText, defaultText]);

  const startEdit = () => {
    setCollapsed(false);
    setDraftText(displayText);
    setEditing(true);
  };

  const persistGuides = async (nextMap: Record<string, string>, toastMsg: string) => {
    setSaving(true);
    try {
      const payload = Object.keys(nextMap).length > 0 ? nextMap : null;
      const saved = await api.setSectionGuides(payload);
      onSaved(saved);
      setEditing(false);
      toast('ok', toastMsg);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    const clean = draftText.trim();
    const nextMap: Record<string, string> = { ...(settings.ui.sectionGuides ?? {}) };
    if (!clean || clean === defaultText.trim()) {
      delete nextMap[guideKey];
      void persistGuides(nextMap, tr('guide.resetToast'));
    } else {
      nextMap[guideKey] = clean;
      void persistGuides(nextMap, tr('guide.savedToast'));
    }
  };

  const handleReset = () => {
    const nextMap: Record<string, string> = { ...(settings.ui.sectionGuides ?? {}) };
    delete nextMap[guideKey];
    void persistGuides(nextMap, tr('guide.resetToast'));
  };

  const lines = displayText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  return (
    <div className={`guide-card ${collapsed && !editing ? 'is-collapsed' : ''}`}>
      <div className="guide-head">
        <div className="guide-title">
          <BookOpen size={14} />
          <span>{tr('guide.title')}</span>
          {isCustom && <span className="guide-badge">{tr('guide.edited')}</span>}
        </div>
        <span className="spacer" />
        <div className="guide-actions">
          {!editing && (
            <button type="button" className="btn small ghost" onClick={startEdit}>
              <Pencil size={13} /> {tr('guide.edit')}
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? tr('guide.expand') : tr('guide.collapse')}
            aria-label={collapsed ? tr('guide.expand') : tr('guide.collapse')}
          >
            {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
        </div>
      </div>

      {editing ? (
        <div className="guide-body">
          <textarea
            className="input guide-textarea"
            rows={6}
            value={draftText}
            placeholder={tr('guide.placeholder')}
            onChange={(e) => setDraftText(e.target.value)}
          />
          <div className="guide-edit-actions">
            <button type="button" className="btn small primary" disabled={saving} onClick={handleSave}>
              <Check size={13} /> {tr('guide.save')}
            </button>
            <button type="button" className="btn small" disabled={saving} onClick={() => setEditing(false)}>
              {tr('guide.cancel')}
            </button>
            {isCustom && (
              <button type="button" className="btn small ghost" disabled={saving} onClick={handleReset} style={{ marginLeft: 'auto' }}>
                <RotateCcw size={13} /> {tr('guide.reset')}
              </button>
            )}
          </div>
        </div>
      ) : (
        !collapsed && (
          <div className="guide-body">
            {lines.map((line, idx) => {
              const trimmed = line.trimStart();
              if (trimmed.startsWith('• ') || trimmed.startsWith('- ')) {
                return (
                  <div key={idx} className="guide-bullet">
                    <span className="guide-dot">•</span>
                    <span>{trimmed.slice(2)}</span>
                  </div>
                );
              }
              return (
                <div key={idx} className="guide-line">
                  {line}
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
