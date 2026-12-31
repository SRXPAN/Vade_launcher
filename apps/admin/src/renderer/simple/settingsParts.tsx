/** Cards of the simple "settings" tab. What they say is decided in settingsModel.ts. */
import {
  Archive,
  Check,
  CircleCheck,
  CircleMinus,
  Cloud,
  Download,
  FileArchive,
  Globe,
  HeartPulse,
  Languages,
  LoaderCircle,
  Lock,
  LockOpen,
  Monitor,
  MonitorCog,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Rocket,
  Sparkles,
  Sun,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { AppLanguage, AppSettings, ThemeMode } from '@vade/protocol';
import { api, errorText } from '../api';
import { LANGUAGE_LABELS, useI18n } from '../i18n';
import { useRole } from '../role';
import type { ThemePreset } from '../theme';
import { useToast } from '../ui';
import { EasyCard, EasyChoice, EasyNote } from './kit';
import { activePreset, hasOwnColors, pinProblem, presetsFor, type Line, type Look, type Msg, type Resolved } from './settingsModel';

const LOOK: Record<Look, LucideIcon> = { ok: CircleCheck, idle: CircleMinus, new: Sparkles, warn: TriangleAlert, wait: LoaderCircle };

function Say({ msg }: { msg: Msg }) {
  const { t } = useI18n();
  return <>{t(msg.key, msg.params)}</>;
}

function StateLine({ line, icon: Icon, title, children }: { line: Line; icon?: LucideIcon; title?: string; children?: ReactNode }) {
  const Mark = LOOK[line.look];
  return (
    <div className={`ez-settings-line is-${line.look}`}>
      <Mark size={26} className={line.look === 'wait' ? 'ez-settings-mark spin' : 'ez-settings-mark'} aria-hidden="true" />
      <div>
        {title && (
          <span className="ez-settings-what">
            {Icon && <Icon size={15} aria-hidden="true" />} {title}
          </span>
        )}
        <strong>
          <Say msg={line.say} />
        </strong>
        {line.notes.map((n) => (
          <p key={n.key}>
            <Say msg={n} />
          </p>
        ))}
      </div>
      {children}
    </div>
  );
}

export interface HealthLines {
  pcs: Line;
  bridge: Line;
  site: Line;
  app: Line;
}

export function HealthCard({ lines, busy, onSite, onCheck, onInstall }: { lines: HealthLines; busy: 'site' | 'check' | null; onSite: () => void; onCheck: () => void; onInstall: () => void }) {
  const { t } = useI18n();
  const button = (act: Line['act']) => {
    if (act === 'install')
      return (
        <button type="button" className="btn primary ez-settings-btn" onClick={onInstall}>
          <Download size={18} aria-hidden="true" /> {t('ez.settings.appInstall')}
        </button>
      );
    if (!act) return null;
    return (
      <button type="button" className="btn ez-settings-btn" disabled={busy === act} onClick={act === 'site' ? onSite : onCheck}>
        <RefreshCw size={18} className={busy === act ? 'spin' : undefined} aria-hidden="true" /> {t(act === 'site' ? 'ez.settings.siteCheck' : 'ez.settings.appCheck')}
      </button>
    );
  };
  return (
    <EasyCard icon={HeartPulse} title={t('ez.settings.health')} help={t('ez.settings.healthHelp')}>
      <div className="ez-settings-lines" aria-live="polite">
        <StateLine line={lines.pcs} icon={Monitor} title={t('ez.settings.pcs')} />
        <StateLine line={lines.site} icon={Globe} title={t('ez.settings.site')}>
          {button(lines.site.act)}
        </StateLine>
        <StateLine line={lines.bridge} icon={Cloud} title={t('ez.settings.bridge')} />
        <StateLine line={lines.app} icon={Rocket} title={t('ez.settings.app')}>
          {button(lines.app.act)}
        </StateLine>
      </div>
    </EasyCard>
  );
}

const LANGS: AppLanguage[] = ['uk', 'pl', 'en'];

export function LookCard({ settings, language, resolved, onLanguage, onMode, onPreset }: { settings: AppSettings; language: AppLanguage; resolved: Resolved; onLanguage: (l: AppLanguage) => void; onMode: (m: ThemeMode) => void; onPreset: (p: ThemePreset) => void }) {
  const { t } = useI18n();
  const { theme, palette } = settings.ui;
  const active = activePreset(palette, resolved);
  return (
    <EasyCard icon={Palette} title={t('ez.settings.look')} help={t('ez.settings.lookHelp')}>
      <h4 className="ez-settings-h">{t('ez.settings.lang')}</h4>
      <EasyChoice<AppLanguage> label={t('ez.settings.lang')} value={language} onChange={onLanguage} options={LANGS.map((l) => ({ value: l, icon: Languages, title: LANGUAGE_LABELS[l] }))} />
      {language !== settings.ui.language && <EasyNote>{t('ez.settings.langSave', { save: t('common.save'), lang: LANGUAGE_LABELS[language] })}</EasyNote>}

      <h4 className="ez-settings-h">{t('ez.settings.mode')}</h4>
      <EasyChoice<ThemeMode>
        label={t('ez.settings.mode')}
        value={theme}
        onChange={onMode}
        options={[
          { value: 'light', icon: Sun, title: t('settings.themeLight') },
          { value: 'dark', icon: Moon, title: t('settings.themeDark') },
          { value: 'system', icon: MonitorCog, title: t('ez.settings.likeWindows'), help: t('ez.settings.likeWindowsHelp') },
        ]}
      />

      <h4 className="ez-settings-h">{t('ez.settings.colors')}</h4>
      {hasOwnColors(palette, resolved) && <EasyNote>{t('ez.settings.ownColors', { full: t('ez.modeFull') })}</EasyNote>}
      <div className="preset-grid" role="radiogroup" aria-label={t('ez.settings.colors')}>
        {presetsFor(resolved).map((p) => {
          const on = p.id === active;
          return (
            <button key={p.id} type="button" role="radio" aria-checked={on} className={`preset-card ez-settings-preset${on ? ' active' : ''}`} onClick={() => onPreset(p)}>
              <span className="preset-preview" style={{ background: p.colors.appBg }} aria-hidden="true">
                <span className="preset-preview-side" style={{ background: p.colors.sidebarBg }}>
                  <span className="preset-preview-dot" style={{ background: p.colors.accent }} />
                  <span className="preset-preview-dot" style={{ background: p.colors.borderColor }} />
                </span>
                <span className="preset-preview-main">
                  <span className="preset-preview-card" style={{ background: p.colors.surfaceBg, borderColor: p.colors.borderColor }}>
                    <span className="preset-preview-dot" style={{ width: '48%', background: p.colors.textPrimary }} />
                  </span>
                  <span className="preset-preview-btn" style={{ background: p.colors.accent }} />
                </span>
              </span>
              <span className="preset-meta">
                {t(p.labelKey as never)}
                {on && <Check size={18} className="preset-check" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
      </div>
      {theme === 'system' && <p className="ez-small ez-settings-p">{t('ez.settings.colorsSystem', { mode: t(resolved === 'dark' ? 'settings.themeDark' : 'settings.themeLight') })}</p>}
    </EasyCard>
  );
}

export function NewPcCard({ available, busy, tab, onSave }: { available: boolean | undefined; busy: boolean; tab: string; onSave: () => void }) {
  const { t } = useI18n();
  return (
    <EasyCard icon={Plus} title={t('ez.settings.newPc')} help={t('ez.settings.newPcHelp')}>
      <ol className="ez-settings-steps">
        <li>
          <div>
            <strong>{t('ez.settings.step1')}</strong>
            <p>{t('ez.settings.step1Help')}</p>
            <button type="button" className="btn primary ez-settings-btn" disabled={busy || !available} onClick={onSave}>
              <FileArchive size={18} aria-hidden="true" /> {t('ez.settings.saveFile')}
            </button>
            {available === false && <EasyNote tone="warn">{t('ez.settings.noFile')}</EasyNote>}
          </div>
        </li>
        <li>
          <div>
            <strong>{t('ez.settings.step2')}</strong>
            <p>{t('ez.settings.step2Help')}</p>
          </div>
        </li>
        <li>
          <div>
            <strong>{t('ez.settings.step3')}</strong>
            <p>{t('ez.settings.step3Help', { tab, full: t('ez.modeFull'), scan: t('pcs.scanNetwork'), add: t('pcui.scan.addBtn' as never) })}</p>
            <p>{t('ez.settings.step3Games', { login: t('pcs.steamLogin') })}</p>
          </div>
        </li>
      </ol>
      <EasyNote tone="warn">{t('ez.settings.fileKey')}</EasyNote>
    </EasyCard>
  );
}

export function CopyCard({ line, busy, asksWhere, onCopy }: { line: Line; busy: boolean; asksWhere: boolean; onCopy: () => void }) {
  const { t } = useI18n();
  return (
    <EasyCard icon={Archive} title={t('ez.settings.copy')} help={t('ez.settings.copyHelp')}>
      <StateLine line={line}>
        <button type="button" className="btn primary ez-settings-btn" disabled={busy} onClick={onCopy}>
          {busy ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <Archive size={18} aria-hidden="true" />} {t('ez.settings.copyNow')}
        </button>
      </StateLine>
      {asksWhere && <p className="ez-small ez-settings-p">{t('ez.settings.copyAsks')}</p>}
      <p className="ez-small ez-settings-p">{t('ez.settings.copyMore', { full: t('ez.modeFull') })}</p>
    </EasyCard>
  );
}

const NO_PINS = { cur: '', next: '', again: '' };

export function PinCard({ settings, onSaved }: { settings: AppSettings; onSaved: (s: AppSettings) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { requireOwner } = useRole();
  const id = useId();
  const hasPin = !!(settings.security.pinHash ?? '').trim();
  const [form, setForm] = useState<'set' | 'off' | null>(null);
  const [typed, setTyped] = useState(NO_PINS);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = (next: typeof form) => {
    setForm(next);
    setTyped(NO_PINS);
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !form) return;
    const wrong = pinProblem(form, hasPin, typed);
    if (wrong) return setError(t(wrong));
    const run = async () => {
      setBusy(true);
      setError(null);
      try {
        const res = await api.setPin(hasPin ? typed.cur : undefined, form === 'off' ? null : typed.next);
        if (!res.ok) return setError(res.error ?? t('settings.pinError'));
        if (res.settings) onSaved(res.settings);
        open(null);
        toast('ok', form === 'off' ? t('settings.pinStatusOff') : t('settings.pinStatusOn'));
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(false);
      }
    };
    if (hasPin) requireOwner(t('settings.pinSection'), () => void run());
    else void run();
  };

  const field = (name: keyof typeof NO_PINS, label: string, first = false) => (
    <div className="ez-settings-field">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <input
        id={`${id}-${name}`}
        className="input ez-input"
        type="password"
        autoComplete="new-password"
        autoFocus={first}
        value={typed[name]}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => {
          setTyped({ ...typed, [name]: e.target.value });
          setError(null);
        }}
      />
    </div>
  );

  const Mark = hasPin ? Lock : LockOpen;
  return (
    <EasyCard icon={Lock} title={t('ez.settings.pin')} help={t('ez.settings.pinHelp')}>
      <div className={`ez-settings-line is-${hasPin ? 'ok' : 'warn'}`}>
        <Mark size={26} className="ez-settings-mark" aria-hidden="true" />
        <div>
          <strong>{t(hasPin ? 'ez.settings.pinOn' : 'ez.settings.pinOff')}</strong>
          <p>{hasPin ? t('ez.settings.pinOnHelp', { n: settings.security.ownerSessionMin }) : t('ez.settings.pinOffHelp')}</p>
        </div>
        {!form && (
          <div className="ez-settings-acts">
            <button type="button" className={`btn ez-settings-btn${hasPin ? '' : ' primary'}`} onClick={() => open('set')}>
              {t(hasPin ? 'ez.settings.pinChange' : 'ez.settings.pinSet')}
            </button>
            {hasPin && (
              <button type="button" className="btn ez-settings-btn" onClick={() => open('off')}>
                {t('settings.pinDisable')}
              </button>
            )}
          </div>
        )}
      </div>
      {form && (
        <form className="ez-settings-pin" onSubmit={submit}>
          {hasPin && field('cur', t('settings.pinCurrent'), true)}
          {form === 'set' && field('next', t('settings.pinNew'), !hasPin)}
          {form === 'set' && field('again', t('settings.pinConfirm'))}
          {form === 'off' && <p className="ez-settings-p">{t('ez.settings.pinOffWill')}</p>}
          {error && (
            <div id={`${id}-error`}>
              <EasyNote tone="warn">{error}</EasyNote>
            </div>
          )}
          <div className="ez-settings-acts">
            <button type="submit" className={`btn ez-settings-btn ${form === 'off' ? 'danger' : 'primary'}`} disabled={busy}>
              {t(form === 'off' ? 'settings.pinDisable' : 'settings.pinSave')}
            </button>
            <button type="button" className="btn ez-settings-btn" disabled={busy} onClick={() => open(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}
      <EasyNote tone={form === 'set' ? 'warn' : 'tip'}>{t('ez.settings.pinForgot')}</EasyNote>
    </EasyCard>
  );
}
