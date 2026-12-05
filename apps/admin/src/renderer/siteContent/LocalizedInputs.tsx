import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import type { LocalizedText, SiteContentLang } from '@vade/protocol';
import { useI18n } from '../i18n';
import {
  getMissingLangs,
  isSharedLocalized,
  readLocalizedMap,
  SITE_CONTENT_LANG_LABELS,
  SITE_CONTENT_LANGS,
} from './helpers';

interface LocalizedInputsProps {
  label: string;
  value: LocalizedText | undefined;
  onChange: (next: LocalizedText) => void;
  multiline?: boolean;
  allowShared?: boolean;
  requireAll?: boolean;
  maxLength?: number;
  disabled?: boolean;
  placeholder?: string;
}

/** Side-by-side 4-language (`pl / uk / en / ru`) editor highlighting empty translations when partially filled or required. */
export function LocalizedInputs({
  label,
  value,
  onChange,
  multiline = false,
  allowShared = false,
  requireAll = false,
  maxLength,
  disabled = false,
  placeholder,
}: LocalizedInputsProps) {
  const { t } = useI18n();
  const shared = allowShared && isSharedLocalized(value);
  const map = readLocalizedMap(value);
  const missingSet = new Set(getMissingLangs(value, requireAll));

  const setLangValue = (lang: SiteContentLang, text: string) => {
    const next: Partial<Record<SiteContentLang, string>> = { ...map, [lang]: text };
    onChange(next);
  };

  const toggleShared = () => {
    if (shared) {
      const base = typeof value === 'string' ? value : '';
      onChange({ pl: base, uk: base, en: base, ru: base });
    } else {
      const first = map.pl || map.uk || map.en || map.ru || '';
      onChange(first);
    }
  };

  return (
    <div className="sc-loc-field">
      <div className="sc-loc-head">
        <span className="sc-loc-label">{label}</span>
        {missingSet.size > 0 && !shared && (
          <span className="sc-missing-pill" title={t('siteContent.missingTranslationsHint')}>
            {t('siteContent.missingCount', { count: missingSet.size })}
          </span>
        )}
        <span className="spacer" />
        {allowShared && (
          <button
            type="button"
            className="btn small ghost"
            disabled={disabled}
            onClick={toggleShared}
          >
            {shared ? t('siteContent.splitByLang') : t('siteContent.sameForAllLangs')}
          </button>
        )}
      </div>

      {shared ? (
        <input
          className={`input ${requireAll && !(typeof value === 'string' && value.trim()) ? 'sc-lang-missing' : ''}`}
          value={typeof value === 'string' ? value : ''}
          maxLength={maxLength}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <div className="sc-lang-grid">
          {SITE_CONTENT_LANGS.map((lang) => {
            const isMissing = missingSet.has(lang);
            const tag = SITE_CONTENT_LANG_LABELS[lang];
            return (
              <label key={lang} className={`sc-lang-cell ${isMissing ? 'is-missing' : ''}`}>
                <span className="sc-lang-chip">{tag}</span>
                {multiline ? (
                  <textarea
                    className={`input sc-textarea ${isMissing ? 'sc-lang-missing' : ''}`}
                    rows={2}
                    value={map[lang]}
                    maxLength={maxLength}
                    disabled={disabled}
                    placeholder={placeholder}
                    onChange={(e) => setLangValue(lang, e.target.value)}
                  />
                ) : (
                  <input
                    className={`input ${isMissing ? 'sc-lang-missing' : ''}`}
                    value={map[lang]}
                    maxLength={maxLength}
                    disabled={disabled}
                    placeholder={placeholder}
                    onChange={(e) => setLangValue(lang, e.target.value)}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface ListItemToolbarProps {
  title: string;
  index: number;
  total: number;
  disabled?: boolean;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}

/** Compact reorder (`↑`, `↓`) and delete toolbar for list item cards. */
export function ListItemToolbar({
  title,
  index,
  total,
  disabled = false,
  onMove,
  onRemove,
}: ListItemToolbarProps) {
  const { t } = useI18n();
  return (
    <div className="sc-list-head">
      <strong className="sc-list-title">{title}</strong>
      <span className="spacer" />
      <button
        type="button"
        className="icon-btn sc-btn-xs"
        title={t('siteContent.moveUp')}
        aria-label={t('siteContent.moveUp')}
        disabled={disabled || index <= 0}
        onClick={() => onMove(-1)}
      >
        <ArrowUp size={13} />
      </button>
      <button
        type="button"
        className="icon-btn sc-btn-xs"
        title={t('siteContent.moveDown')}
        aria-label={t('siteContent.moveDown')}
        disabled={disabled || index >= total - 1}
        onClick={() => onMove(1)}
      >
        <ArrowDown size={13} />
      </button>
      <button
        type="button"
        className="icon-btn sc-btn-xs sc-btn-danger"
        title={t('common.delete')}
        aria-label={t('common.delete')}
        disabled={disabled}
        onClick={onRemove}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}
