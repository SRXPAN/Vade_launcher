/**
 * Building blocks of the simple website editors: big targets, one thought per card, a picture before words.
 * Every section uses these, so the page reads the same everywhere. See docs/SIMPLE_EDITOR_PROMPT.md.
 */
import { Check, Globe, Lightbulb, LoaderCircle, Pencil, Save, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { LocalizedText, SiteContent, SiteContentLang } from '@vade/protocol';
import { useI18n } from '../../i18n';
import { isSharedLocalized, readLocalizedMap, SITE_CONTENT_LANG_LABELS, SITE_CONTENT_LANGS } from '../helpers';
import './simple.css';

/** Props of every simple section editor. `mutate` edits a draft copy; nothing is saved before "Save". */
export interface SimpleEditorProps {
  draft: SiteContent;
  mutate: (fn: (d: SiteContent) => void) => void;
  readOnly: boolean;
}

/** One thing to do: an icon, a short name, one sentence of help and the controls. */
export function EasyCard({ icon: Icon, title, help, tone, action, children }: { icon: LucideIcon; title: ReactNode; help?: ReactNode; tone?: 'accent' | 'night'; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className={`ez-card${tone ? ` is-${tone}` : ''}`}>
      <header className="ez-card-head">
        <span className="ez-card-ico" aria-hidden="true">
          <Icon size={22} />
        </span>
        <div className="ez-card-title">
          <h3>{title}</h3>
          {help && <p>{help}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** A friendly hint, or a warning about a likely slip. Always says what to do next. */
export function EasyNote({ tone = 'tip', children }: { tone?: 'tip' | 'warn'; children: ReactNode }) {
  const Icon = tone === 'warn' ? TriangleAlert : Lightbulb;
  return (
    <div className={`ez-note is-${tone}`} role={tone === 'warn' ? 'alert' : undefined}>
      <Icon size={18} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** Two to four big picture buttons instead of a dropdown or a switch. */
export function EasyChoice<T extends string>({ value, options, onChange, disabled, label }: { value: T; options: Array<{ value: T; icon: LucideIcon; title: string; help?: string }>; onChange: (v: T) => void; disabled?: boolean; label: string }) {
  return (
    <div className="ez-choice" role="radiogroup" aria-label={label}>
      {options.map(({ value: v, icon: Icon, title, help }) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={`ez-choice-btn${v === value ? ' is-on' : ''}`} disabled={disabled} onClick={() => onChange(v)}>
          <Icon size={26} aria-hidden="true" />
          <strong>{title}</strong>
          {help && <span>{help}</span>}
          {v === value && <Check size={16} className="ez-choice-check" aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** A text in four languages shown as one big field; the round buttons switch the language and show which are empty. */
export function EasyText({ label, value, onChange, disabled, maxLength, placeholder, multiline }: { label: string; value: LocalizedText | undefined; onChange: (v: LocalizedText) => void; disabled?: boolean; maxLength?: number; placeholder?: string; multiline?: boolean }) {
  const { t } = useI18n();
  const id = useId();
  const [lang, setLang] = useState<SiteContentLang>('pl');
  const shared = isSharedLocalized(value);
  const map = readLocalizedMap(value);
  const empty = SITE_CONTENT_LANGS.filter((l) => !map[l].trim());
  const started = empty.length < SITE_CONTENT_LANGS.length;
  const set = (text: string) => {
    if (shared && value) return onChange(text);
    // An empty language is left out: the website then shows the Polish text instead of nothing.
    const filled = Object.entries({ ...map, [lang]: text }).filter(([, v]) => v !== '');
    onChange(filled.length > 0 ? Object.fromEntries(filled) : '');
  };
  const props = { id, value: map[lang], disabled, maxLength, placeholder, className: 'input ez-input' };
  return (
    <div className="ez-text">
      <div className="ez-text-head">
        <label htmlFor={id}>{label}</label>
        {!(shared && value) && (
          <div className="ez-langs" role="group" aria-label={t('ez.langs')}>
            <Globe size={14} aria-hidden="true" />
            {SITE_CONTENT_LANGS.map((l) => (
              <button key={l} type="button" aria-pressed={l === lang} className={`ez-lang${l === lang ? ' is-on' : ''}${started && empty.includes(l) ? ' is-empty' : ''}`} title={started && empty.includes(l) ? t('ez.langEmpty') : undefined} onClick={() => setLang(l)}>
                {SITE_CONTENT_LANG_LABELS[l]}
              </button>
            ))}
          </div>
        )}
      </div>
      {multiline ? <textarea rows={3} {...props} onChange={(e) => set(e.target.value)} /> : <input {...props} onChange={(e) => set(e.target.value)} />}
      {started && empty.length > 0 && !shared && <span className="ez-small is-warn">{t('ez.langMissing', { list: empty.map((l) => SITE_CONTENT_LANG_LABELS[l]).join(', ') })}</span>}
    </div>
  );
}

/** Where am I: change, save (TVs), publish (website). The step to do next is the lit one. */
export function StepsBar({ dirty, saving, published, publishing, canSave, canPublish, onSave, onPublish }: { dirty: boolean; saving: boolean; published: boolean; publishing: boolean; canSave: boolean; canPublish: boolean; onSave: () => void; onPublish: () => void }) {
  const { t } = useI18n();
  const now = dirty ? 2 : published ? 0 : 3;
  const cls = (n: number) => `ez-step${now === n ? ' is-now' : ''}${(n === 1 && (dirty || !published)) || (n === 2 && !dirty) || (n === 3 && now === 0) ? ' is-done' : ''}`;
  const mark = (n: number) => <span className="ez-step-num">{cls(n).includes('is-done') ? <Check size={16} /> : n}</span>;
  return (
    <div className="ez-steps" role="group" aria-label={t('ez.steps')}>
      <div className={cls(1)}>
        {mark(1)}
        <div>
          <strong>
            <Pencil size={14} /> {t('ez.step1')}
          </strong>
          <span>{t('ez.step1Help')}</span>
        </div>
      </div>
      <button type="button" className={cls(2)} disabled={!dirty || saving || !canSave} onClick={onSave}>
        {mark(2)}
        <div>
          <strong>
            {saving ? <LoaderCircle size={14} className="spin" /> : <Save size={14} />} {t('ez.step2')}
          </strong>
          <span>{t('ez.step2Help')}</span>
        </div>
      </button>
      <button type="button" className={cls(3)} disabled={dirty || publishing || !canPublish} onClick={onPublish}>
        {mark(3)}
        <div>
          <strong>
            {publishing ? <LoaderCircle size={14} className="spin" /> : <Globe size={14} />} {t('ez.step3')}
          </strong>
          <span>{t(now === 0 ? 'ez.step3Done' : 'ez.step3Help')}</span>
        </div>
      </button>
    </div>
  );
}
