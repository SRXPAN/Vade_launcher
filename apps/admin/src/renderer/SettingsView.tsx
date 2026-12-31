import {
  Archive,
  Check,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  Monitor,
  Network,
  Package,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppLanguage, AppSettings, HealthThresholds, PcRecord, PcRuntime, ThemeMode, UiPalette } from '@vade/protocol';
import type { AppInfo, AppUpdateState, BackupStatus } from '../shared/api';
import { api, errorText } from './api';
import { fmtDateTime } from './format';
import { LANGUAGE_LABELS, useI18n, type I18nKey } from './i18n';
import { RelayStatusLine } from './RelayStatusLine';
import { useRole } from './role';
import { SaveBar } from './SaveBar';
import {
  ACCENT_SWATCHES,
  applyPaletteToDocument,
  DEFAULT_NAV_ITEMS,
  findPreset,
  isValidHex,
  PALETTE_COLOR_FIELDS,
  resolvePaletteColors,
  THEME_PRESETS,
  type PaletteColorField,
  type ThemePreset,
} from './theme';
import { ConfirmDialog, Option, Segmented, useToast } from './ui';
import { useDraft } from './useDraft';
import { ClubKeyRegenDialog, ImpactSaveChip, SettingsImpactPanel } from './viz/SettingsImpactViz';
import { planRegenImpact, planSettingsImpacts, revertImpact, type SettingImpact } from './viz/settingsPlan';

interface Props {
  settings: AppSettings;
  onSaved: (s: AppSettings) => void;
  onRestored?: (res: { settings?: AppSettings; pcs?: PcRecord[] }) => void;
  info: AppInfo | null;
  /** All PCs and their runtimes: the impact panel shows which of them an unsaved change touches */
  pcs?: PcRecord[];
  runtimes?: Record<number, PcRuntime>;
}

const NO_PCS: PcRecord[] = [];
const NO_RUNTIMES: Record<number, PcRuntime> = {};

type SettingsCategory = 'appearance' | 'app' | 'network' | 'health' | 'security' | 'backup';

const COLOR_FIELD_LABEL_KEYS: Record<PaletteColorField, string> = {
  sidebarBg: 'appearance.color.sidebarBg',
  appBg: 'appearance.color.appBg',
  surfaceBg: 'appearance.color.surfaceBg',
  elevatedBg: 'appearance.color.elevatedBg',
  borderColor: 'appearance.color.borderColor',
  accent: 'appearance.color.accent',
  textPrimary: 'appearance.color.textPrimary',
  textSecondary: 'appearance.color.textSecondary',
};

function getSystemDark(): boolean {
  return typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : true;
}

function resolveThemeMode(mode: ThemeMode): 'dark' | 'light' {
  return mode === 'system' ? (getSystemDark() ? 'dark' : 'light') : mode;
}

function formatUpdateMessage(
  appUpd: AppUpdateState | null,
  currentVersion: string | undefined,
  t: (k: I18nKey, p?: Record<string, string | number>) => string,
  tr: (k: string, p?: Record<string, string | number>) => string,
): string {
  if (!appUpd || appUpd.phase === 'idle') {
    return t('settings.currentVersion', { version: currentVersion ?? '—' });
  }
  switch (appUpd.phase) {
    case 'checking':
      return tr('siteset.updChecking');
    case 'available':
      return tr('siteset.updAvailable', { version: appUpd.availableVersion ?? '' });
    case 'downloading': {
      const base = tr('siteset.updDownloading', { version: appUpd.availableVersion ?? '' });
      return appUpd.percent != null ? `${base} (${appUpd.percent}%)` : base;
    }
    case 'downloaded':
      return tr('siteset.updDownloaded', { version: appUpd.availableVersion ?? '' });
    case 'not-available':
      return tr('siteset.updNotAvailable');
    case 'error':
      return tr('siteset.updError');
  }
}

export function SettingsView({ settings, onSaved, onRestored, info, pcs = NO_PCS, runtimes = NO_RUNTIMES }: Props) {
  const { t, locale } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();
  const { requireOwner } = useRole();
  const { draft, update, dirty, reset, save, error, saving } = useDraft(settings, onSaved);
  const impacts = useMemo(() => planSettingsImpacts(settings, draft, { pcs, runtimes }), [settings, draft, pcs, runtimes]);
  const [impactRevealTick, setImpactRevealTick] = useState(0);
  const revertChange = (imp: SettingImpact) => update((d) => revertImpact(imp, d, settings));

  const [cat, setCat] = useState<SettingsCategory>('appearance');
  const [livePalette, setLivePalette] = useState<UiPalette | undefined>(() => settings.ui.palette);
  const [hexInputs, setHexInputs] = useState<Partial<Record<PaletteColorField, string>>>({});
  const paletteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [liveNavLabels, setLiveNavLabels] = useState<Record<string, string>>(() => settings.ui.navLabels ?? {});
  const navLabelsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [showKey, setShowKey] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [confirmImportBackup, setConfirmImportBackup] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [exportingDiag, setExportingDiag] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [appUpd, setAppUpd] = useState<AppUpdateState | null>(null);
  const [checkingUpd, setCheckingUpd] = useState(false);

  const n = draft.network;
  const hasPin = !!(settings.security.pinHash ?? '').trim();
  const resolvedTheme = resolveThemeMode(settings.ui.theme);

  useEffect(() => {
    setLivePalette(settings.ui.palette);
    setHexInputs({});
  }, [settings.ui.palette]);

  useEffect(() => {
    setLiveNavLabels(settings.ui.navLabels ?? {});
  }, [settings.ui.navLabels]);

  useEffect(() => {
    void api.getAppUpdateStatus().then(setAppUpd);
    void api.getBackupStatus().then(setBackupStatus).catch(() => undefined);
    return api.onAppUpdateStatus(setAppUpd);
  }, []);

  useEffect(() => {
    return () => {
      if (paletteTimerRef.current) clearTimeout(paletteTimerRef.current);
      if (navLabelsTimerRef.current) clearTimeout(navLabelsTimerRef.current);
    };
  }, []);

  const currentColors = useMemo(() => resolvePaletteColors(livePalette, resolvedTheme), [livePalette, resolvedTheme]);

  const activePresetId = useMemo(() => {
    if (livePalette?.preset) {
      const p = findPreset(livePalette.preset);
      if (p && p.baseTheme === resolvedTheme) {
        const matchesAll = PALETTE_COLOR_FIELDS.every((k) => currentColors[k] === p.colors[k]);
        if (matchesAll) return p.id;
      }
      return undefined;
    }
    if (!livePalette) {
      return resolvedTheme === 'light' ? 'light-cyan' : 'discord-cyan';
    }
    return undefined;
  }, [livePalette, resolvedTheme, currentColors]);

  const flushPaletteTimer = () => {
    if (paletteTimerRef.current) {
      clearTimeout(paletteTimerRef.current);
      paletteTimerRef.current = null;
    }
  };

  const flushNavLabelsTimer = () => {
    if (navLabelsTimerRef.current) {
      clearTimeout(navLabelsTimerRef.current);
      navLabelsTimerRef.current = null;
    }
  };

  const commitNavLabels = (nextMap: Record<string, string>, immediate: boolean) => {
    setLiveNavLabels(nextMap);
    flushNavLabelsTimer();
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(nextMap)) {
      const clean = v.trim().slice(0, 36);
      if (clean) cleaned[k] = clean;
    }
    const payload = Object.keys(cleaned).length > 0 ? cleaned : null;
    if (immediate) {
      void api
        .setNavLabels(payload)
        .then(onSaved)
        .catch((e) => toast('error', errorText(e)));
    } else {
      navLabelsTimerRef.current = setTimeout(() => {
        navLabelsTimerRef.current = null;
        void api
          .setNavLabels(payload)
          .then(onSaved)
          .catch((e) => toast('error', errorText(e)));
      }, 200);
    }
  };

  const commitPaletteNow = async (next: UiPalette | null, targetTheme: 'dark' | 'light' = resolvedTheme) => {
    flushPaletteTimer();
    const val = next ?? undefined;
    setLivePalette(val);
    setHexInputs({});
    applyPaletteToDocument(val, targetTheme);
    try {
      const saved = await api.setPalette(next);
      onSaved(saved);
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const applyThemeImmediate = async (mode: ThemeMode) => {
    flushPaletteTimer();
    const nextResolved = resolveThemeMode(mode);
    const curPreset = findPreset(livePalette?.preset);
    const hasCustomSurface = Boolean(
      livePalette &&
        (livePalette.sidebarBg ||
          livePalette.appBg ||
          livePalette.surfaceBg ||
          livePalette.elevatedBg ||
          livePalette.borderColor ||
          livePalette.textPrimary ||
          livePalette.textSecondary),
    );
    const needsPaletteReset = Boolean(livePalette && ((curPreset && curPreset.baseTheme !== nextResolved) || hasCustomSurface));
    const nextPalette = needsPaletteReset
      ? livePalette?.accent
        ? { preset: nextResolved === 'light' ? 'light-cyan' : 'discord-cyan', accent: livePalette.accent }
        : null
      : undefined;

    try {
      let saved = await api.setTheme(mode);
      if (nextPalette !== undefined) {
        saved = await api.setPalette(nextPalette);
        setLivePalette(nextPalette ?? undefined);
      }
      onSaved(saved);
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const applyPreset = async (preset: ThemePreset) => {
    flushPaletteTimer();
    const nextPalette: UiPalette = { preset: preset.id };
    setLivePalette(nextPalette);
    setHexInputs({});
    applyPaletteToDocument(nextPalette, preset.baseTheme);
    try {
      let saved = settings;
      if (settings.ui.theme !== preset.baseTheme) {
        saved = await api.setTheme(preset.baseTheme);
      }
      saved = await api.setPalette(nextPalette);
      onSaved(saved);
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const handleColorPick = (field: PaletteColorField, hex: string, immediate: boolean) => {
    const clean = hex.trim().toLowerCase();
    if (!isValidHex(clean)) return;
    const basePreset = findPreset(livePalette?.preset);
    const nextPalette: UiPalette = {
      ...(livePalette ?? {}),
      preset: basePreset && basePreset.baseTheme === resolvedTheme ? basePreset.id : resolvedTheme === 'light' ? 'light-cyan' : 'discord-cyan',
      [field]: clean,
    };
    setLivePalette(nextPalette);
    applyPaletteToDocument(nextPalette, resolvedTheme);
    flushPaletteTimer();
    if (immediate) {
      void api
        .setPalette(nextPalette)
        .then(onSaved)
        .catch((e) => toast('error', errorText(e)));
    } else {
      paletteTimerRef.current = setTimeout(() => {
        paletteTimerRef.current = null;
        void api
          .setPalette(nextPalette)
          .then(onSaved)
          .catch((e) => toast('error', errorText(e)));
      }, 150);
    }
  };

  const regen = () => {
    requireOwner(tr('settings.regenKey'), () => {
      void (async () => {
        try {
          onSaved(await api.regenerateClubKey());
          toast('warn', tr('siteset.clubKeyRegeneratedToast'));
        } catch (e) {
          toast('error', errorText(e));
        }
      })();
    });
  };

  const exportPkg = async () => {
    setExporting(true);
    try {
      const r = await api.exportAgentPackage();
      if (r.ok) toast('ok', t('settings.pkgSaved', { path: r.path ?? '' }));
      else if (r.error) toast('error', r.error);
    } finally {
      setExporting(false);
    }
  };

  const exportUsbZip = async () => {
    setExportingZip(true);
    try {
      const r = await api.exportAgentZip();
      if (r.ok) toast('ok', t('settings.zipSaved', { path: r.path ?? '' }));
      else if (r.error) toast('error', r.error);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setExportingZip(false);
    }
  };

  const savePin = (disable = false) => {
    if (!disable) {
      if (newPin.trim().length < 4) {
        toast('error', t('settings.pinMinLen'));
        return;
      }
      if (newPin !== confirmPin) {
        toast('error', t('settings.pinMismatch'));
        return;
      }
    }
    const execSavePin = async () => {
      setPinBusy(true);
      try {
        const res = await api.setPin(hasPin ? currentPin : undefined, disable ? null : newPin);
        if (!res.ok) {
          toast('error', res.error ?? t('settings.pinError'));
          return;
        }
        if (res.settings) onSaved(res.settings);
        setCurrentPin('');
        setNewPin('');
        setConfirmPin('');
        toast('ok', disable ? t('settings.pinStatusOff') : t('settings.pinStatusOn'));
      } catch (e) {
        toast('error', errorText(e));
      } finally {
        setPinBusy(false);
      }
    };
    if (hasPin) requireOwner(t('settings.pinSection'), () => void execSavePin());
    else void execSavePin();
  };

  const exportBackup = () => {
    requireOwner(tr('backup.exportBtn'), () => {
      void (async () => {
        setBackupBusy(true);
        try {
          const r = await api.exportBackup();
          if (r.ok) toast('ok', tr('backup.exportedToast', { path: r.path ?? '' }));
          else if (r.error) toast('error', r.error);
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setBackupBusy(false);
        }
      })();
    });
  };

  const importBackup = () => {
    requireOwner(tr('backup.importBtn'), () => {
      void (async () => {
        setBackupBusy(true);
        try {
          const r = await api.importBackup();
          if (r.ok) {
            onRestored?.({ settings: r.settings, pcs: r.pcs });
            toast('ok', tr('backup.importedToast', { dir: r.preBackupDir ?? '' }));
            void api.getBackupStatus().then(setBackupStatus).catch(() => undefined);
          } else if (r.error) {
            toast('error', r.error);
          }
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setBackupBusy(false);
        }
      })();
    });
  };

  const runBackupNow = () => {
    requireOwner(tr('backup.runNowBtn'), () => {
      void (async () => {
        setBackupBusy(true);
        try {
          const r = await api.runAutoBackupNow();
          if (r.ok) {
            toast('ok', tr('backup.exportedToast', { path: r.path ?? '' }));
            void api.getBackupStatus().then(setBackupStatus).catch(() => undefined);
          } else if (r.error) {
            toast('error', r.error);
          }
        } catch (e) {
          toast('error', errorText(e));
        } finally {
          setBackupBusy(false);
        }
      })();
    });
  };

  const pickBackupDir = async () => {
    try {
      const picked = await api.pickBackupDir();
      if (picked) update((d) => void (d.backup.dir = picked));
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const checkUpdates = async () => {
    setCheckingUpd(true);
    try {
      setAppUpd(await api.checkAppUpdates());
    } finally {
      setCheckingUpd(false);
    }
  };

  const exportDiag = async () => {
    setExportingDiag(true);
    try {
      const r = await api.exportDiagnosticsZip();
      if (r.ok) toast('ok', t('settings.diagSaved', { path: r.path ?? '' }));
      else if (r.error) toast('error', r.error);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setExportingDiag(false);
    }
  };

  const categories: Array<{ id: SettingsCategory; label: string; icon: ReactNode }> = [
    { id: 'appearance', label: tr('settings.cat.appearance'), icon: <Palette size={15} /> },
    { id: 'app', label: tr('settings.cat.app'), icon: <Monitor size={15} /> },
    { id: 'network', label: tr('settings.cat.network'), icon: <Network size={15} /> },
    { id: 'health', label: tr('settings.cat.health'), icon: <Cpu size={15} /> },
    { id: 'security', label: tr('settings.cat.security'), icon: <Lock size={15} /> },
    { id: 'backup', label: tr('settings.cat.backup'), icon: <Archive size={15} /> },
  ];

  return (
    <div className={`settings-layout${impacts.length > 0 ? ' sviz-on' : ''}`}>
      <aside className="settings-nav">
        <div className="settings-nav-head">{t('settings.title')}</div>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`settings-nav-item ${cat === c.id ? 'active' : ''}`}
            onClick={() => setCat(c.id)}
          >
            {c.icon}
            <span>{c.label}</span>
          </button>
        ))}
        {info && <div className="settings-nav-ver">{t('settings.version', { version: info.version })}</div>}
      </aside>

      <div className="settings-body">
        {error && <div className="errors">{error}</div>}

        {cat === 'appearance' && (
          <>
            <div className="settings-cat-head">
              <div>
                <h1>{tr('appearance.title')}</h1>
                <p className="settings-cat-sub">{tr('appearance.subtitle')}</p>
              </div>
              {livePalette && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    void commitPaletteNow(null).then(() => toast('ok', tr('appearance.resetDone')));
                  }}
                >
                  <RotateCcw size={13} /> {tr('appearance.resetBtn')}
                </button>
              )}
            </div>

            <section className="section">
              <h2>{tr('appearance.baseThemeTitle')}</h2>
              <div className="opt" style={{ borderTop: 0, paddingTop: 2 }}>
                <div className="opt-text">
                  <div className="opt-title">{t('settings.themeLabel')}</div>
                  <div className="opt-desc">{t('settings.themeDesc')}</div>
                </div>
                <Segmented<ThemeMode>
                  value={settings.ui.theme}
                  onChange={(v) => void applyThemeImmediate(v)}
                  options={[
                    { value: 'light', label: t('settings.themeLight') },
                    { value: 'dark', label: t('settings.themeDark') },
                    { value: 'system', label: t('settings.themeSystem') },
                  ]}
                />
              </div>
            </section>

            <section className="section">
              <h2>{tr('appearance.presetsTitle')}</h2>
              <div className="hint">{tr('appearance.presetsHint')}</div>
              <div className="preset-grid">
                {THEME_PRESETS.map((preset) => {
                  const isActive = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`preset-card ${isActive ? 'active' : ''}`}
                      onClick={() => void applyPreset(preset)}
                    >
                      <div className="preset-preview" style={{ background: preset.colors.appBg }}>
                        <div className="preset-preview-side" style={{ background: preset.colors.sidebarBg }}>
                          <span className="preset-preview-dot" style={{ background: preset.colors.accent }} />
                          <span className="preset-preview-dot" style={{ background: preset.colors.borderColor }} />
                          <span className="preset-preview-dot" style={{ background: preset.colors.borderColor }} />
                        </div>
                        <div className="preset-preview-main">
                          <div
                            className="preset-preview-card"
                            style={{ background: preset.colors.surfaceBg, borderColor: preset.colors.borderColor }}
                          >
                            <span className="preset-preview-dot" style={{ width: '48%', background: preset.colors.textPrimary }} />
                          </div>
                          <span className="preset-preview-btn" style={{ background: preset.colors.accent }} />
                        </div>
                      </div>
                      <div className="preset-meta">
                        <span>{tr(preset.labelKey)}</span>
                        {isActive && <Check size={14} className="preset-check" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="section">
              <h2>{tr('appearance.accentTitle')}</h2>
              <div className="hint">{tr('appearance.accentHint')}</div>
              <div className="accent-swatches">
                {ACCENT_SWATCHES.map((hex) => {
                  const active = currentColors.accent.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      className={`accent-swatch ${active ? 'active' : ''}`}
                      style={{ background: hex }}
                      title={hex.toUpperCase()}
                      onClick={() => handleColorPick('accent', hex, true)}
                    >
                      {active ? <Check size={14} /> : null}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="section">
              <h2>{tr('appearance.customTitle')}</h2>
              <div className="hint">{tr('appearance.customHint')}</div>
              <div className="color-grid">
                {PALETTE_COLOR_FIELDS.map((field) => {
                  const currentHex = currentColors[field];
                  const textVal = hexInputs[field] ?? currentHex;
                  const invalid = hexInputs[field] !== undefined && !isValidHex(hexInputs[field]);
                  const labelText = tr(COLOR_FIELD_LABEL_KEYS[field]);
                  return (
                    <div key={field} className="color-row">
                      <span className="color-row-label">{labelText}</span>
                      <div className="color-row-controls">
                        <input
                          type="color"
                          className="color-swatch-input"
                          value={currentHex}
                          aria-label={labelText}
                          onChange={(e) => {
                            setHexInputs((prev) => {
                              if (!(field in prev)) return prev;
                              const next = { ...prev };
                              delete next[field];
                              return next;
                            });
                            handleColorPick(field, e.target.value, false);
                          }}
                        />
                        <input
                          type="text"
                          className={`input color-hex-input ${invalid ? 'invalid' : ''}`}
                          maxLength={7}
                          spellCheck={false}
                          value={textVal}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setHexInputs((prev) => ({ ...prev, [field]: raw }));
                            if (isValidHex(raw)) {
                              handleColorPick(field, raw, true);
                            }
                          }}
                          onBlur={() => {
                            const raw = hexInputs[field];
                            if (raw !== undefined && isValidHex(raw)) {
                              handleColorPick(field, raw, true);
                            }
                            setHexInputs((prev) => {
                              if (!(field in prev)) return prev;
                              const next = { ...prev };
                              delete next[field];
                              return next;
                            });
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="section">
              <h2>{tr('appearance.previewTitle')}</h2>
              <div className="appearance-preview">
                <span className="appearance-preview-nav">{tr('appearance.previewActiveNav')}</span>
                <button type="button" className="btn small primary">
                  {tr('appearance.previewPrimaryBtn')}
                </button>
                <button type="button" className="btn small">
                  {tr('appearance.previewSecondaryBtn')}
                </button>
                <input
                  type="text"
                  className="input appearance-preview-input"
                  readOnly
                  value={tr('appearance.previewInputPlaceholder')}
                />
                <span className="badge st-online">
                  <span className="dot" /> {tr('appearance.previewOnline')}
                </span>
              </div>
            </section>

            <section className="section">
              <div className="nav-labels-head">
                <div>
                  <h2>{tr('appearance.navLabelsTitle')}</h2>
                  <div className="hint" style={{ marginBottom: 0 }}>
                    {tr('appearance.navLabelsHint')}
                  </div>
                </div>
                {Object.values(liveNavLabels).some((v) => v.trim()) && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      commitNavLabels({}, true);
                      toast('ok', tr('appearance.navLabelsResetDone'));
                    }}
                  >
                    <RotateCcw size={13} /> {tr('appearance.navLabelsReset')}
                  </button>
                )}
              </div>
              <div className="nav-labels-grid">
                {DEFAULT_NAV_ITEMS.map((item) => (
                  <div key={item.id} className="nav-label-row">
                    <span className="nav-label-default">{tr(item.labelKey)}</span>
                    <input
                      type="text"
                      className="input"
                      maxLength={36}
                      value={liveNavLabels[item.id] ?? ''}
                      placeholder={tr(item.labelKey)}
                      onChange={(e) => commitNavLabels({ ...liveNavLabels, [item.id]: e.target.value }, false)}
                      onBlur={() => commitNavLabels(liveNavLabels, true)}
                    />
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {cat === 'app' && (
          <>
            <div className="settings-cat-head">
              <div>
                <h1>{t('settings.appSection')}</h1>
              </div>
            </div>
            <section className="section">
              <div className="opt" style={{ borderTop: 0, paddingTop: 2 }}>
                <div className="opt-text">
                  <div className="opt-title">{t('settings.langLabel')}</div>
                </div>
                <Segmented<AppLanguage>
                  value={draft.ui.language}
                  onChange={(v) => update((d) => void (d.ui.language = v))}
                  options={(['uk', 'pl', 'en'] as AppLanguage[]).map((l) => ({ value: l, label: LANGUAGE_LABELS[l] }))}
                />
              </div>
              <Option
                title={t('settings.autostartTitle')}
                desc={t('settings.autostartDesc')}
                on={draft.ui.autostart}
                onChange={(v) => update((d) => void (d.ui.autostart = v))}
              />
              <Option
                title={t('settings.trayTitle')}
                desc={t('settings.trayDesc')}
                on={draft.ui.closeToTray}
                onChange={(v) => update((d) => void (d.ui.closeToTray = v))}
              />
              <div className="opt">
                <div className="opt-text">
                  <div className="opt-title">{t('settings.historyDaysTitle')}</div>
                  <div className="opt-desc">{t('settings.historyDaysDesc')}</div>
                </div>
                <input
                  className="input"
                  style={{ width: 82 }}
                  type="number"
                  min={1}
                  max={365}
                  value={draft.ui.historyRetentionDays}
                  onChange={(e) => update((d) => void (d.ui.historyRetentionDays = Number(e.target.value)))}
                />
              </div>
              <div className="opt">
                <div className="opt-text">
                  <div className="opt-title">{t('settings.updatesLabel')}</div>
                  <div className="opt-desc">
                    {formatUpdateMessage(appUpd, info?.version, t, tr)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn small" disabled={checkingUpd} onClick={() => void checkUpdates()}>
                    <RefreshCw size={13} className={checkingUpd ? 'spin' : undefined} /> {t('settings.checkUpdates')}
                  </button>
                  {appUpd?.phase === 'downloaded' && appUpd.availableVersion && (
                    <button className="btn small primary" onClick={() => void api.installAppUpdate()}>
                      <Download size={13} /> {t('settings.installUpdate', { version: appUpd.availableVersion })}
                    </button>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                <button className="btn small" disabled={exportingDiag} onClick={() => void exportDiag()}>
                  <FileArchive size={14} /> {t('settings.collectDiag')}
                </button>
                <button className="btn small" onClick={() => void api.openDataDir()}>
                  <FolderOpen size={14} /> {t('settings.dataDir')}
                </button>
                <span className="dim mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {info?.dataDir}
                </span>
              </div>
            </section>
          </>
        )}

        {cat === 'network' && (
          <>
            <div className="settings-cat-head">
              <div>
                <h1>{tr('settings.cat.network')}</h1>
              </div>
            </div>
            <section className="section">
              <h2>
                <Network size={17} /> {t('settings.network')}
              </h2>
              <div className="hint">{tr('siteset.networkHint', { ips: info?.localIps.join(', ') || '—' })}</div>
              <div className="form-grid">
                <div className="field">
                  <label>{tr('siteset.subnetLabel')}</label>
                  <input className="input mono" value={n.subnet} onChange={(e) => update((d) => void (d.network.subnet = e.target.value))} />
                </div>
                <div className="field">
                  <label>{tr('siteset.broadcastLabel')}</label>
                  <input className="input mono" value={n.broadcast} onChange={(e) => update((d) => void (d.network.broadcast = e.target.value))} />
                </div>
                <div className="field">
                  <label>{tr('siteset.agentPortLabel')}</label>
                  <input className="input" type="number" value={n.agentPort} onChange={(e) => update((d) => void (d.network.agentPort = Number(e.target.value)))} />
                </div>
                <div className="field">
                  <label>{tr('siteset.wolPortLabel')}</label>
                  <input className="input" type="number" value={n.wolPort} onChange={(e) => update((d) => void (d.network.wolPort = Number(e.target.value)))} />
                </div>
              </div>
              <div style={{ marginTop: 10 }}>
                <Option
                  title={tr('siteset.discoveryTitle')}
                  desc={tr('siteset.discoveryDesc')}
                  on={n.discoveryEnabled}
                  onChange={(v) => update((d) => void (d.network.discoveryEnabled = v))}
                >
                  <div className="inline-fields">
                    <div className="field">
                      <label>{tr('siteset.discoveryPortLabel')}</label>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={65535}
                        value={n.discoveryPort}
                        onChange={(e) => update((d) => void (d.network.discoveryPort = Number(e.target.value)))}
                      />
                    </div>
                  </div>
                </Option>
                <Option title={tr('relay.title')} desc={tr('relay.desc')} on={draft.relay.enabled} onChange={(v) => update((d) => void (d.relay.enabled = v))}>
                  <div className="field">
                    <label>{tr('relay.urlLabel')}</label>
                    <input
                      className="input mono"
                      maxLength={300}
                      spellCheck={false}
                      placeholder="https://…"
                      value={draft.relay.url}
                      onChange={(e) => update((d) => void (d.relay.url = e.target.value))}
                    />
                    <div className="hint" style={{ marginTop: 4 }}>
                      {tr('relay.urlHint')}
                    </div>
                  </div>
                </Option>
                <RelayStatusLine />
              </div>
            </section>

            <section className="section">
              <h2>
                <Package size={17} /> {t('settings.agentSection')}
              </h2>
              <div className="hint">{tr('siteset.agentHint')}</div>
              <ol className="muted" style={{ margin: '4px 0 12px', paddingLeft: 20, lineHeight: 1.7 }}>
                <li>{tr('siteset.agentStep1')}</li>
                <li>{tr('siteset.agentStep2')}</li>
                <li>{tr('siteset.agentStep3')}</li>
              </ol>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn primary" disabled={exportingZip || !info?.agentPackageAvailable} onClick={() => void exportUsbZip()}>
                  <FileArchive size={15} /> {t('settings.exportZip')}
                </button>
                <button className="btn" disabled={exporting || !info?.agentPackageAvailable} onClick={() => void exportPkg()}>
                  <Package size={15} /> {t('settings.exportDir')}
                </button>
              </div>
              {info && !info.agentPackageAvailable && <div className="hint" style={{ marginTop: 8 }}>{tr('siteset.agentNotBuilt')}</div>}
              <div className="hint" style={{ marginTop: 10 }}>
                {tr('siteset.agentInstallerHint')}
              </div>
            </section>
          </>
        )}

        {cat === 'health' && (
          <>
            <div className="settings-cat-head">
              <div>
                <h1>{tr('settings.cat.health')}</h1>
              </div>
            </div>
            <section className="section">
              <h2>
                <HardDrive size={17} /> {t('settings.disks')}
              </h2>
              <div className="hint">{tr('siteset.disksHint')}</div>
              <div className="form-grid">
                <div className="field">
                  <label>
                    <span style={{ color: 'var(--warn)' }}>{tr('siteset.diskWarnColor')}</span>{tr('siteset.diskThresholdSuffix')}
                  </label>
                  <input className="input" type="number" min={1} value={draft.alerts.diskWarnGb} onChange={(e) => update((d) => void (d.alerts.diskWarnGb = Number(e.target.value)))} />
                </div>
                <div className="field">
                  <label>
                    <span style={{ color: 'var(--err)' }}>{tr('siteset.diskCritColor')}</span>{tr('siteset.diskThresholdSuffix')}
                  </label>
                  <input className="input" type="number" min={1} value={draft.alerts.diskCritGb} onChange={(e) => update((d) => void (d.alerts.diskCritGb = Number(e.target.value)))} />
                </div>
              </div>
            </section>

            <section className="section">
              <h2>
                <Cpu size={17} /> {t('settings.hardware')}
              </h2>
              <div className="hint">
                {tr('siteset.hardwareHint')}
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>{tr('siteset.minRamLabel')}</label>
                  <input className="input" type="number" min={0} max={1024} value={draft.alerts.minRamGb} onChange={(e) => update((d) => void (d.alerts.minRamGb = Number(e.target.value)))} />
                </div>
                <div className="field">
                  <label>{tr('siteset.minHzLabel')}</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={1000}
                    value={draft.alerts.minRefreshRateHz}
                    onChange={(e) => update((d) => void (d.alerts.minRefreshRateHz = Number(e.target.value)))}
                  />
                </div>
                <div className="field">
                  <label>{tr('siteset.maxGpuTempLabel')}</label>
                  <input className="input" type="number" min={0} max={120} value={draft.alerts.maxGpuTempC} onChange={(e) => update((d) => void (d.alerts.maxGpuTempC = Number(e.target.value)))} />
                </div>
                <div className="field">
                  <label>{tr('siteset.maxSsdWearLabel')}</label>
                  <input className="input" type="number" min={0} max={100} value={draft.alerts.maxSsdWearPct} onChange={(e) => update((d) => void (d.alerts.maxSsdWearPct = Number(e.target.value)))} />
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <div className="label" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)', marginBottom: 6 }}>
                  {tr('siteset.zoneThresholdsTitle')}
                </div>
                {Object.entries(draft.alerts.zoneThresholds ?? {}).map(([zoneName, ov]) => {
                  const setZoneField = (k: keyof HealthThresholds, val: string) =>
                    update((d) => {
                      const map = (d.alerts.zoneThresholds ??= {});
                      const cur = (map[zoneName] ??= {});
                      if (val.trim() === '') delete cur[k];
                      else cur[k] = Number(val);
                    });
                  return (
                    <div key={zoneName} className="extra-app-row" style={{ marginBottom: 8 }}>
                      <div className="extra-app-top">
                        <span className={`tag zone-${zoneName}`}>{zoneName}</span>
                        <span className="spacer" />
                        <button
                          type="button"
                          className="btn small ghost danger"
                          onClick={() =>
                            update((d) => {
                              if (d.alerts.zoneThresholds) delete d.alerts.zoneThresholds[zoneName];
                            })
                          }
                        >
                          {t('common.remove')}
                        </button>
                      </div>
                      <div className="inline-fields">
                        <div className="field" style={{ width: 105 }}>
                          <label>{tr('siteset.zoneRamLabel')}</label>
                          <input className="input" type="number" placeholder={String(draft.alerts.minRamGb)} value={ov.minRamGb ?? ''} onChange={(e) => setZoneField('minRamGb', e.target.value)} />
                        </div>
                        <div className="field" style={{ width: 105 }}>
                          <label>{tr('siteset.zoneHzLabel')}</label>
                          <input className="input" type="number" placeholder={String(draft.alerts.minRefreshRateHz)} value={ov.minRefreshRateHz ?? ''} onChange={(e) => setZoneField('minRefreshRateHz', e.target.value)} />
                        </div>
                        <div className="field" style={{ width: 105 }}>
                          <label>GPU ≤ °C</label>
                          <input className="input" type="number" placeholder={String(draft.alerts.maxGpuTempC)} value={ov.maxGpuTempC ?? ''} onChange={(e) => setZoneField('maxGpuTempC', e.target.value)} />
                        </div>
                        <div className="field" style={{ width: 105 }}>
                          <label>SSD ≤ %</label>
                          <input className="input" type="number" placeholder={String(draft.alerts.maxSsdWearPct)} value={ov.maxSsdWearPct ?? ''} onChange={(e) => setZoneField('maxSsdWearPct', e.target.value)} />
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {['Stream', 'VIP', 'Regular'].map((z) =>
                    draft.alerts.zoneThresholds?.[z] ? null : (
                      <button
                        key={z}
                        type="button"
                        className="btn small"
                        onClick={() =>
                          update((d) => {
                            (d.alerts.zoneThresholds ??= {})[z] = {};
                          })
                        }
                      >
                        {tr('siteset.addZoneThreshold', { zone: z })}
                      </button>
                    ),
                  )}
                </div>
              </div>
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <Option
                  title={tr('health.enabledTitle')}
                  desc={tr('health.enabledDesc')}
                  on={draft.health.enabled}
                  onChange={(v) => update((d) => void (d.health.enabled = v))}
                >
                  <div className="field" style={{ maxWidth: 200, marginBottom: 8 }}>
                    <label>{tr('health.pollIntervalLabel')}</label>
                    <input
                      className="input"
                      type="number"
                      min={30}
                      max={600}
                      value={draft.health.pollIntervalSec}
                      onChange={(e) => update((d) => void (d.health.pollIntervalSec = Number(e.target.value)))}
                    />
                  </div>
                  <Option
                    title={tr('health.collectTempsTitle')}
                    desc={tr('health.collectTempsDesc')}
                    on={draft.health.collectTemps}
                    onChange={(v) => update((d) => void (d.health.collectTemps = v))}
                  />
                  <Option
                    title={tr('health.collectSmartTitle')}
                    desc={tr('health.collectSmartDesc')}
                    on={draft.health.collectSmart}
                    onChange={(v) => update((d) => void (d.health.collectSmart = v))}
                  />
                </Option>
              </div>
            </section>
          </>
        )}

        {cat === 'security' && (
          <>
            <div className="settings-cat-head">
              <div>
                <h1>{tr('settings.cat.security')}</h1>
              </div>
            </div>
            <section className="section">
              <h2>
                <Lock size={17} /> {t('settings.pinSection')}
              </h2>
              <div className="hint">{t('settings.pinHint')}</div>
              <div style={{ marginBottom: 10 }}>
                <span className={`badge ${hasPin ? 'st-online' : 'st-offline'}`}>
                  {hasPin ? t('settings.pinStatusOn') : t('settings.pinStatusOff')}
                </span>
              </div>
              <div className="form-grid">
                {hasPin && (
                  <div className="field full">
                    <label>{t('settings.pinCurrent')}</label>
                    <input className="input mono" type="password" value={currentPin} onChange={(e) => setCurrentPin(e.target.value)} />
                  </div>
                )}
                <div className="field">
                  <label>{t('settings.pinNew')}</label>
                  <input className="input mono" type="password" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
                </div>
                <div className="field">
                  <label>{t('settings.pinConfirm')}</label>
                  <input className="input mono" type="password" value={confirmPin} onChange={(e) => setConfirmPin(e.target.value)} />
                </div>
                <div className="field full">
                  <label>{tr('settings.ownerSessionMin')}</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={240}
                    style={{ maxWidth: 140 }}
                    value={draft.security.ownerSessionMin}
                    onChange={(e) => update((d) => void (d.security.ownerSessionMin = Number(e.target.value)))}
                  />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn small primary" disabled={pinBusy || !newPin.trim()} onClick={() => savePin(false)}>
                  {t('settings.pinSave')}
                </button>
                {hasPin && (
                  <button className="btn small danger" disabled={pinBusy || !currentPin.trim()} onClick={() => savePin(true)}>
                    {t('settings.pinDisable')}
                  </button>
                )}
              </div>
            </section>

            <section className="section">
              <h2>
                <KeyRound size={17} /> {t('settings.clubKey')}
              </h2>
              <div className="hint">
                {tr('siteset.clubKeyHint')}
              </div>
              <div className="key-row">
                <input
                  className="input"
                  type={showKey ? 'text' : 'password'}
                  value={draft.security.clubKey}
                  onChange={(e) => update((d) => void (d.security.clubKey = e.target.value))}
                  spellCheck={false}
                />
                <button className="icon-btn" style={{ width: 32, height: 32 }} title={showKey ? tr('siteset.hide') : tr('siteset.show')} onClick={() => setShowKey((v) => !v)}>
                  {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
                <button
                  className="icon-btn"
                  style={{ width: 32, height: 32 }}
                  title={tr('siteset.copy')}
                  onClick={() => void navigator.clipboard.writeText(draft.security.clubKey).then(() => toast('ok', tr('siteset.clubKeyCopied')))}
                >
                  <Copy size={15} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn danger small" onClick={() => setConfirmRegen(true)}>
                  <RefreshCw size={14} /> {tr('siteset.regenKeyBtn')}
                </button>
              </div>
              <div className="notice warn" style={{ marginTop: 12 }}>
                <TriangleAlert size={16} />
                <span>{tr('siteset.clubKeyRegenWarn')}</span>
              </div>
            </section>
          </>
        )}

        {cat === 'backup' && (
          <>
            <div className="settings-cat-head">
              <div>
                <h1>{tr('settings.cat.backup')}</h1>
              </div>
            </div>
            <section className="section">
              <h2>
                <Archive size={17} /> {tr('backup.sectionTitle')}
              </h2>
              <div className="hint">{tr('backup.sectionHint')}</div>
              <div className="backup-box">
                <div className="backup-actions">
                  <button type="button" className="btn small primary" disabled={backupBusy} onClick={exportBackup}>
                    <Save size={14} /> {tr('backup.exportBtn')}
                  </button>
                  <button type="button" className="btn small" disabled={backupBusy} onClick={() => requireOwner(tr('backup.importBtn'), () => setConfirmImportBackup(true))}>
                    <Upload size={14} /> {tr('backup.importBtn')}
                  </button>
                </div>
                <Option
                  title={tr('backup.autoTitle')}
                  desc={tr('backup.autoDesc')}
                  on={draft.backup.autoEnabled}
                  onChange={(v) => update((d) => void (d.backup.autoEnabled = v))}
                >
                  <div className="form-grid" style={{ marginTop: 6 }}>
                    <div className="field full">
                      <label>{tr('backup.dirLabel')}</label>
                      <div className="key-row">
                        <input
                          className="input mono"
                          value={draft.backup.dir}
                          placeholder={tr('backup.dirPlaceholder')}
                          onChange={(e) => update((d) => void (d.backup.dir = e.target.value))}
                        />
                        <button type="button" className="btn small" onClick={() => void pickBackupDir()}>
                          <FolderOpen size={14} /> {tr('backup.pickDirBtn')}
                        </button>
                      </div>
                    </div>
                    <div className="field">
                      <label>{tr('backup.keepCountLabel')}</label>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={30}
                        value={draft.backup.keepCount}
                        onChange={(e) => update((d) => void (d.backup.keepCount = Number(e.target.value)))}
                      />
                    </div>
                    <div className="field" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" className="btn small" disabled={backupBusy || !draft.backup.dir.trim()} onClick={runBackupNow}>
                        <RefreshCw size={13} /> {tr('backup.runNowBtn')}
                      </button>
                    </div>
                  </div>
                  {(draft.backup.lastAutoBackupAt || backupStatus?.lastAutoBackupAt) && (
                    <div className="hint" style={{ marginTop: 6 }}>
                      {tr('backup.lastAutoAt', {
                        time: fmtDateTime((backupStatus?.lastAutoBackupAt ?? draft.backup.lastAutoBackupAt)!, locale, t('common.todayTime')),
                      })}
                    </div>
                  )}
                  {backupStatus?.lastError && (
                    <div className="s-error" style={{ fontSize: 12, marginTop: 4 }}>
                      {backupStatus.lastError}
                    </div>
                  )}
                </Option>
              </div>
            </section>
          </>
        )}
      </div>

      {impacts.length > 0 && (
        <SettingsImpactPanel
          impacts={impacts}
          pcs={pcs}
          saving={saving}
          onSave={save}
          onRevert={revertChange}
          revealTick={impactRevealTick}
        />
      )}

      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={save}
        onReset={reset}
        extra={<ImpactSaveChip impacts={impacts} onClick={() => setImpactRevealTick((n) => n + 1)} />}
      />
      {confirmRegen && (
        <ClubKeyRegenDialog
          impact={planRegenImpact(settings, { pcs, runtimes })}
          pcs={pcs}
          dirty={dirty}
          onConfirm={regen}
          onClose={() => setConfirmRegen(false)}
        />
      )}
      {confirmImportBackup && (
        <ConfirmDialog
          title={tr('backup.confirmImportTitle')}
          text={tr('backup.confirmImportText')}
          confirmLabel={tr('backup.importBtn')}
          danger
          onConfirm={importBackup}
          onClose={() => setConfirmImportBackup(false)}
        />
      )}
    </div>
  );
}
