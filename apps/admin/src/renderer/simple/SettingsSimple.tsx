import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import type { AppSettings, ThemeMode, UiPalette } from '@vade/protocol';
import type { AppUpdateState, BackupStatus, RelayStatus, SiteStatus } from '../../shared/api';
import { api, errorText } from '../api';
import { useLeaveGuard } from '../draftGuard';
import { fmtDateTime } from '../format';
import { useI18n } from '../i18n';
import { useRole } from '../role';
import { SaveBar } from '../SaveBar';
import type { SettingsView } from '../SettingsView';
import { applyPaletteToDocument, type ThemePreset } from '../theme';
import { ConfirmDialog, useNow, useToast } from '../ui';
import { useDraft } from '../useDraft';
import { appLine, bridgeLine, copyLine, paletteForMode, pcsLine, siteLine, type Resolved } from './settingsModel';
import { CopyCard, HealthCard, LookCard, NewPcCard, PinCard } from './settingsParts';
import './settings.css';

const NOBODY = { pcs: [], runtimes: {} };

function resolveMode(mode: ThemeMode): Resolved {
  if (mode !== 'system') return mode;
  return typeof matchMedia !== 'function' || matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** What a worker may need from the settings: is all well, the look, a new PC, a safety copy, the PIN. The rest is in the detailed view. */
export function SettingsSimple({ settings, onSaved, info, pcs = NOBODY.pcs, runtimes = NOBODY.runtimes }: ComponentProps<typeof SettingsView>) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { requireOwner } = useRole();
  const leave = useLeaveGuard();
  const now = useNow(60_000).getTime();
  const { draft, update, dirty, reset, save, error, saving } = useDraft(settings, onSaved);
  const [relay, setRelay] = useState<RelayStatus | null>(null);
  const [site, setSite] = useState<SiteStatus | null>(null);
  const [upd, setUpd] = useState<AppUpdateState | null>(null);
  const [copies, setCopies] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState<'site' | 'check' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const [askInstall, setAskInstall] = useState(false);

  useEffect(() => {
    let alive = true;
    const read = <T,>(from: Promise<T>, set: (v: T) => void) => void from.then((v) => alive && set(v)).catch(() => undefined);
    read(api.relayStatus(), setRelay);
    read(api.getSiteStatus(), setSite);
    read(api.getAppUpdateStatus(), setUpd);
    read(api.getBackupStatus(), setCopies);
    const offs = [api.onRelayStatus(setRelay), api.onSiteStatus(setSite), api.onAppUpdateStatus(setUpd)];
    return () => {
      alive = false;
      for (const off of offs) off();
    };
  }, []);

  const full = t('ez.modeFull');
  const pcsTab = settings.ui.navLabels?.pcs?.trim() || t('nav.pcs');
  const time = (iso: string) => fmtDateTime(iso, locale, t('common.todayTime'));
  const hall = useMemo(() => pcsLine(pcs, runtimes, pcsTab), [pcs, runtimes, pcsTab]);

  /** The colours change at once and are saved by themselves, as in the detailed view. */
  const applyLook = async (mode: ThemeMode, palette: UiPalette | null | undefined) => {
    let saved: AppSettings | null = null;
    try {
      if (settings.ui.theme !== mode) saved = await api.setTheme(mode);
      if (palette !== undefined) saved = await api.setPalette(palette);
    } catch (e) {
      applyPaletteToDocument(settings.ui.palette, resolveMode(settings.ui.theme));
      toast('error', errorText(e));
    }
    if (saved) onSaved(saved);
  };
  const onPreset = (preset: ThemePreset) => {
    const palette: UiPalette = { preset: preset.id };
    applyPaletteToDocument(palette, preset.baseTheme);
    void applyLook(preset.baseTheme, palette);
  };

  const askSite = async () => {
    setBusy('site');
    try {
      const r = await api.testSite(settings.site.url, settings.site.token);
      if (r.ok) toast('ok', t('ez.settings.siteOk'));
      else toast('warn', t('ez.settings.siteStill'));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const checkUpdate = async () => {
    setBusy('check');
    try {
      setUpd(await api.checkAppUpdates());
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const install = async () => {
    try {
      const r = await api.installAppUpdate();
      if (!r.ok && r.error) toast('error', r.error);
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const saveInstaller = async () => {
    setExporting(true);
    try {
      const r = await api.exportAgentZip();
      if (r.ok) toast('ok', t('ez.settings.fileSaved'));
      else if (r.error) toast('error', r.error);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setExporting(false);
    }
  };

  const hasDir = settings.backup.dir.trim() !== '';
  const copyNow = () =>
    requireOwner(t('ez.settings.copyNow'), () => {
      void (async () => {
        setCopying(true);
        try {
          const r = await (hasDir ? api.runAutoBackupNow() : api.exportBackup());
          if (r.ok) toast('ok', t('ez.settings.copyDone'));
          else if (r.error) toast('error', r.error);
          setCopies(await api.getBackupStatus());
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setCopying(false);
        }
      })();
    });

  return (
    <div className="page ez-stack ez-settings">
      {error && <div className="errors">{error}</div>}
      <HealthCard
        lines={{ pcs: hall, bridge: bridgeLine(relay), site: siteLine(site, settings.site, time), app: appLine(upd, info?.version) }}
        busy={busy}
        onSite={() => void askSite()}
        onCheck={() => void checkUpdate()}
        onInstall={() => setAskInstall(true)}
      />
      <LookCard
        settings={settings}
        language={draft.ui.language}
        resolved={resolveMode(settings.ui.theme)}
        onLanguage={(l) => update((d) => void (d.ui.language = l))}
        onMode={(m) => m !== settings.ui.theme && void applyLook(m, paletteForMode(settings.ui.palette, resolveMode(m)))}
        onPreset={onPreset}
      />
      <NewPcCard available={info?.agentPackageAvailable} busy={exporting} tab={pcsTab} onSave={() => void saveInstaller()} />
      <CopyCard line={copyLine(copies, settings.backup, now, time, full)} busy={copying} asksWhere={!hasDir} onCopy={copyNow} />
      <PinCard settings={settings} onSaved={onSaved} />
      <p className="ez-small">{t('ez.settings.more', { full })}</p>

      <SaveBar dirty={dirty} saving={saving} onSave={save} onReset={reset} />
      {askInstall && (
        <ConfirmDialog
          title={t('ez.settings.askInstall', { next: upd?.availableVersion ?? '' })}
          text={t('ez.settings.askInstallText')}
          confirmLabel={t('ez.settings.appInstall')}
          onConfirm={() => leave(() => void install())}
          onClose={() => setAskInstall(false)}
        />
      )}
    </div>
  );
}
