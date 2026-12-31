import {
  CalendarClock,
  Download,
  Gamepad2,
  Globe,
  HardDrive,
  History,
  Images,
  LoaderCircle,
  Monitor,
  Moon,
  Settings,
  ShieldAlert,
  ShieldOff,
  Sun,
  Trophy,
  Tv,
  User,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  defaultRulesConfig,
  defaultTvConfig,
  deriveDisplayStatus,
  isDisplayPc,
  resolveActiveAnnouncement,
  worstDiskLevel,
  type AppLanguage,
  type AppSettings,
  type PcRecord,
  type PcRuntime,
  type RulesConfig,
  type ThemeMode,
  type TvDisplayConfig,
} from '@vade/protocol';
import type { AppInfo, AppUpdateState, TvScreenStatus } from '../shared/api';
import { AnnounceModal } from './AnnounceModal';
import { api, errorText } from './api';
import { occupancyOf, STATUS_ORDER } from './format';
import { GamesView } from './GamesView';
import { HistoryView } from './HistoryView';
import { I18nProvider, translate, useI18n, type I18nKey } from './i18n';
import { MediaView } from './MediaView';
import { PcsView } from './PcsView';
import { DraftGuardProvider, useLeaveGuard } from './draftGuard';
import { RoleControls, RoleProvider, useRole } from './role';
import { RulesView } from './RulesView';
import { ScheduleView } from './ScheduleView';
import { SettingsView } from './SettingsView';
import type { ContentSectionId } from './siteContent/helpers';
import { SiteHub, type SiteSection } from './SiteHub';
import { GamesSimple } from './simple/GamesSimple';
import { HistorySimple } from './simple/HistorySimple';
import { MediaSimple } from './simple/MediaSimple';
import { PcsSimple } from './simple/PcsSimple';
import { RulesSimple } from './simple/RulesSimple';
import { ScheduleSimple } from './simple/ScheduleSimple';
import { SettingsSimple } from './simple/SettingsSimple';
import { TournamentsSimple } from './simple/TournamentsSimple';
import { TvSimple } from './simple/TvSimple';
import { TournamentsView } from './TournamentsView';
import { TvView } from './tv/TvView';
import { LoadFailed, Segmented, ToastProvider, useNow, useToast } from './ui';
import { useViewMode, ViewModeProvider, type ViewMode } from './viewMode';
import { applyPaletteToDocument, findPreset } from './theme';

type Tab = 'pcs' | 'games' | 'schedule' | 'history' | 'site' | 'media' | 'tv' | 'tournaments' | 'rules' | 'settings';

interface NavItemDef {
  id: Tab;
  labelKey: I18nKey;
  icon: ReactNode;
}

interface NavGroupDef {
  labelKey: I18nKey;
  items: NavItemDef[];
}

const NAV_GROUPS: NavGroupDef[] = [
  {
    labelKey: 'nav.groupHall',
    items: [
      { id: 'pcs', labelKey: 'nav.pcs', icon: <Monitor size={16} /> },
      { id: 'games', labelKey: 'nav.games', icon: <Gamepad2 size={16} /> },
    ],
  },
  {
    labelKey: 'nav.groupScreensSite',
    items: [
      { id: 'tv', labelKey: 'nav.tv', icon: <Tv size={16} /> },
      { id: 'media', labelKey: 'nav.media', icon: <Images size={16} /> },
      { id: 'site', labelKey: 'nav.site', icon: <Globe size={16} /> },
    ],
  },
  {
    labelKey: 'nav.groupEventsAuto',
    items: [
      { id: 'schedule', labelKey: 'nav.schedule', icon: <CalendarClock size={16} /> },
      { id: 'rules', labelKey: 'nav.rules', icon: <Zap size={16} /> },
      { id: 'tournaments', labelKey: 'nav.tournaments', icon: <Trophy size={16} /> },
    ],
  },
  {
    labelKey: 'nav.groupSystem',
    items: [
      { id: 'history', labelKey: 'nav.history', icon: <History size={16} /> },
      { id: 'settings', labelKey: 'nav.settings', icon: <Settings size={16} /> },
    ],
  },
];

const NAV_BY_ID = new Map<Tab, NavItemDef>(NAV_GROUPS.flatMap((g) => g.items).map((item) => [item.id, item]));

function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => (typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : true));
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    setDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return dark;
}

function AppShell(props: {
  settings: AppSettings;
  setSettings: (s: AppSettings) => void;
  pcs: PcRecord[];
  setPcs: (p: PcRecord[]) => void;
  runtimes: Record<number, PcRuntime>;
  info: AppInfo | null;
  resolvedTheme: 'dark' | 'light';
  toggleTheme: () => Promise<void>;
}) {
  const { settings, setSettings, pcs, setPcs, runtimes, info, resolvedTheme, toggleTheme } = props;
  const { t, locale } = useI18n();
  const toast = useToast();
  const { requireOwner } = useRole();
  const { mode, simple, setMode } = useViewMode();
  const [tab, setTabNow] = useState<Tab>('pcs');
  const leave = useLeaveGuard();
  const setTab = (next: Tab) => {
    if (next !== tab) leave(() => setTabNow(next));
  };
  /** The other view of a tab starts from the saved state; only the website editor keeps its draft in both. */
  const changeMode = (next: ViewMode) => {
    if (next === mode) return;
    if (tab === 'site') setMode(next);
    else leave(() => setMode(next));
  };
  const [siteSection, setSiteSection] = useState<SiteSection>('content');
  const [contentSection, setContentSection] = useState<ContentSectionId | undefined>();
  /** Opens the website section on its content (optionally on one editor) or on the connection settings. */
  const openSite = (section: SiteSection, editor?: ContentSectionId) =>
    leave(() => {
      setSiteSection(section);
      setContentSection(editor);
      setTabNow('site');
    });
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [tvConfig, setTvConfig] = useState<TvDisplayConfig>(() => defaultTvConfig());
  const [tvScreens, setTvScreens] = useState<TvScreenStatus[]>([]);
  const [rulesConfig, setRulesConfig] = useState<RulesConfig>(() => defaultRulesConfig());
  const now = useNow(1000);

  useEffect(() => {
    void api.getAppUpdateStatus().then(setUpdateState);
    void api.getTvConfig().then(setTvConfig).catch(() => undefined);
    void api.listTvScreens(false).then((res) => setTvScreens(res.screens)).catch(() => undefined);
    void api.getRulesConfig().then(setRulesConfig).catch(() => undefined);
    const offUpd = api.onAppUpdateStatus(setUpdateState);
    const offTvCfg = api.onTvConfigChanged(setTvConfig);
    const offScreens = api.onTvScreens(setTvScreens);
    const offRules = api.onRulesConfigChanged(setRulesConfig);
    const offAlert = api.onRulesAlert((al) => {
      toast(al.level === 'crit' ? 'error' : al.level === 'warn' ? 'warn' : 'ok', `${al.title}: ${al.message}`);
    });
    return () => {
      offUpd();
      offTvCfg();
      offScreens();
      offRules();
      offAlert();
    };
  }, [toast]);

  const toggleKillSwitch = () => {
    if (!rulesConfig.stopped) {
      void api
        .setRulesStopped(true)
        .then((saved) => {
          setRulesConfig(saved);
          toast('warn', t('rules.stoppedToast'));
        })
        .catch((e) => toast('error', errorText(e)));
      return;
    }
    // The simple tab first shows what the rules would do to the PCs right now.
    if (simple) return setTab('rules');
    requireOwner(t('rules.unlockHint'), () => {
      void api
        .setRulesStopped(false)
        .then((saved) => {
          setRulesConfig(saved);
          toast('ok', t('rules.resumedToast'));
        })
        .catch((e) => toast('error', errorText(e)));
    });
  };

  const hasActiveAnnouncement = useMemo(() => {
    const ann = tvConfig.announcement;
    if (!ann) return false;
    const ms = Date.parse(ann.until);
    return Number.isFinite(ms) && ms > now.getTime() && Boolean(resolveActiveAnnouncement(ann, ann.screens?.[0] ?? 'default', now) || ann);
  }, [tvConfig.announcement, now]);

  const openAnnounce = () => {
    void api.getTvConfig().then(setTvConfig).catch(() => undefined);
    void api.listTvScreens(false).then((res) => setTvScreens(res.screens)).catch(() => undefined);
    setAnnounceOpen(true);
  };

  const gamingPcs = useMemo(
    () => pcs.filter((p) => !isDisplayPc(p, runtimes[p.id])),
    [pcs, runtimes],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of gamingPcs) {
      const s = deriveDisplayStatus(runtimes[p.id]);
      c[s] = (c[s] ?? 0) + 1;
      if (occupancyOf(runtimes[p.id]) === 'occupied') c.occupied = (c.occupied ?? 0) + 1;
      const rt = runtimes[p.id];
      if (rt?.link === 'online' && worstDiskLevel(rt.status?.disks, settings.alerts) === 'crit') c.diskCrit = (c.diskCrit ?? 0) + 1;
    }
    return c;
  }, [gamingPcs, runtimes, settings]);

  const showUpdateBanner = updateState?.phase === 'downloaded' && !!updateState.availableVersion;
  const updateDownloading = updateState?.phase === 'downloading' && !!updateState.availableVersion;

  const installAppUpdate = async () => {
    const r = await api.installAppUpdate();
    if (!r.ok && r.error) toast('error', r.error);
  };

  const activeNavItem = NAV_BY_ID.get(tab);
  const tabLabel = (item: NavItemDef) => settings.ui.navLabels?.[item.id]?.trim() || t(item.labelKey);
  const showRulesPauseBtn = rulesConfig.stopped || rulesConfig.rules.some((r) => r.enabled);

  const PcsTab = simple ? PcsSimple : PcsView;
  const GamesTab = simple ? GamesSimple : GamesView;
  const ScheduleTab = simple ? ScheduleSimple : ScheduleView;
  const HistoryTab = simple ? HistorySimple : HistoryView;
  const MediaTab = simple ? MediaSimple : MediaView;
  const TvTab = simple ? TvSimple : TvView;
  const TournamentsTab = simple ? TournamentsSimple : TournamentsView;
  const RulesTab = simple ? RulesSimple : RulesView;
  const SettingsTab = simple ? SettingsSimple : SettingsView;

  return (
    <div className={`app ${showUpdateBanner ? 'has-banner' : ''}`}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand">
            <div className="brand-logo">V</div>
            <span>{t('app.name')}</span>
          </div>
        </div>
        <nav className="sidebar-nav" aria-label={t('app.name')}>
          {NAV_GROUPS.map((group) => (
            <div key={group.labelKey} className="nav-group">
              <div className="nav-group-label">{t(group.labelKey)}</div>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${tab === item.id ? 'active' : ''}`}
                  onClick={() => setTab(item.id)}
                >
                  {item.icon}
                  <span>{tabLabel(item)}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <RoleControls />
          <button
            type="button"
            className="icon-btn theme-btn"
            onClick={() => void toggleTheme()}
            title={resolvedTheme === 'dark' ? t('theme.toLight') : t('theme.toDark')}
            aria-label={resolvedTheme === 'dark' ? t('settings.themeLight') : t('settings.themeDark')}
          >
            {resolvedTheme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </aside>
      <div className="main-col">
        <header className="workspace-header">
          <div className="workspace-title">
            {activeNavItem?.icon}
            <span>{activeNavItem ? tabLabel(activeNavItem) : t('app.name')}</span>
          </div>
          <span className="spacer" />
          <div className="summary">
            {counts.diskCrit ? (
              <span className="badge st-error" title={t('badge.lowDiskTitle', { gb: settings.alerts.diskCritGb })}>
                <HardDrive size={12} strokeWidth={2.5} /> {t('badge.lowDisk', { count: counts.diskCrit })}
              </span>
            ) : null}
            {counts.occupied ? (
              <span className="badge st-occ" title={t('badge.occupiedTitle')}>
                <User size={12} strokeWidth={2.5} /> {t('badge.occupied', { count: counts.occupied })}
              </span>
            ) : null}
            {STATUS_ORDER.filter((s) => counts[s]).map((s) => (
              <span key={s} className={`badge st-${s}`}>
                <span className="dot" />
                {t(`status.${s}`)} {counts[s]}
              </span>
            ))}
          </div>
          {showRulesPauseBtn && (
            <button
              type="button"
              className={`btn small ${rulesConfig.stopped ? 'danger solid' : 'danger'}`}
              onClick={toggleKillSwitch}
              title={t('rules.stopAgentTooltip')}
            >
              {rulesConfig.stopped ? <ShieldAlert size={14} /> : <ShieldOff size={14} />}
              {rulesConfig.stopped ? t('rules.agentStoppedBtn') : t('rules.stopAgentBtn')}
            </button>
          )}
          <Segmented<ViewMode>
            value={mode}
            options={[
              { value: 'simple', label: t('ez.modeSimple') },
              { value: 'full', label: t('ez.modeFull') },
            ]}
            onChange={changeMode}
          />
          <span className="clock">{now.toLocaleTimeString(locale)}</span>
        </header>
        {showUpdateBanner && (
          <div className="update-banner">
            <Download size={15} color="var(--ok)" />
            <span>{t('updateBanner.ready', { version: updateState!.availableVersion! })}</span>
            <button className="btn small primary" onClick={() => void installAppUpdate()}>
              {t('updateBanner.installBtn')}
            </button>
          </div>
        )}
        {!showUpdateBanner && updateDownloading && (
          <div className="update-banner downloading">
            <LoaderCircle size={15} className="spin" />
            <span>
              {t('updateBanner.downloading', { version: updateState!.availableVersion!, percent: updateState!.percent ?? 0 })}
            </span>
          </div>
        )}
        <main className="content">
          {tab === 'pcs' && (
            <PcsTab
              pcs={pcs}
              setPcs={setPcs}
              runtimes={runtimes}
              settings={settings}
              onSettingsSaved={setSettings}
              hasActiveAnnouncement={hasActiveAnnouncement}
              onOpenAnnounce={openAnnounce}
            />
          )}
          {tab === 'games' && <GamesTab pcs={gamingPcs} runtimes={runtimes} settings={settings} onSettingsSaved={setSettings} />}
          {tab === 'schedule' && <ScheduleTab settings={settings} onSaved={setSettings} pcs={gamingPcs} setPcs={setPcs} />}
          {tab === 'history' && <HistoryTab pcs={pcs} />}
          {tab === 'site' && (
            <SiteHub
              section={siteSection}
              onSection={setSiteSection}
              contentSection={contentSection}
              settings={settings}
              onSaved={setSettings}
              pcs={gamingPcs}
              runtimes={runtimes}
              onOpenTvTab={() => setTab('tv')}
            />
          )}
          {tab === 'media' && (
            <MediaTab
              settings={settings}
              onOpenSiteTab={() => openSite('connection')}
              onOpenTvTab={() => setTab('tv')}
              onOpenSiteContentTab={() => openSite('content')}
            />
          )}
          {tab === 'tv' && (
            <TvTab
              settings={settings}
              onSettingsSaved={setSettings}
              pcs={pcs}
              setPcs={setPcs}
              runtimes={runtimes}
              onOpenSiteTab={() => openSite('connection')}
              onOpenPricesEditor={() => openSite('content', 'pricing')}
            />
          )}
          {tab === 'tournaments' && <TournamentsTab pcs={gamingPcs} settings={settings} runtimes={runtimes} />}
          {tab === 'rules' && <RulesTab pcs={pcs} settings={settings} runtimes={runtimes} />}
          {tab === 'settings' && (
            <SettingsTab
              settings={settings}
              onSaved={setSettings}
              onRestored={(res) => {
                if (res.settings) setSettings(res.settings);
                if (res.pcs) setPcs(res.pcs);
              }}
              info={info}
              pcs={pcs}
              runtimes={runtimes}
            />
          )}
        </main>
      </div>
      {announceOpen && (
        <AnnounceModal
          pcs={gamingPcs}
          runtimes={runtimes}
          tvConfig={tvConfig}
          screens={tvScreens}
          onConfigUpdated={setTvConfig}
          onClose={() => setAnnounceOpen(false)}
        />
      )}
    </div>
  );
}

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [pcs, setPcs] = useState<PcRecord[]>([]);
  const [runtimes, setRuntimes] = useState<Record<number, PcRuntime>>({});
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const systemDark = useSystemDark();

  const themePref: ThemeMode = settings?.ui.theme ?? 'system';
  const resolvedTheme: 'dark' | 'light' = themePref === 'system' ? (systemDark ? 'dark' : 'light') : themePref;

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    applyPaletteToDocument(settings?.ui.palette, resolvedTheme);
  }, [settings?.ui.palette, resolvedTheme]);

  const toggleTheme = async () => {
    if (!settings) return;
    const nextTheme: ThemeMode = resolvedTheme === 'dark' ? 'light' : 'dark';
    const curPalette = settings.ui.palette;
    const curPreset = findPreset(curPalette?.preset);
    const hasCustomSurface = Boolean(
      curPalette &&
        (curPalette.sidebarBg || curPalette.appBg || curPalette.surfaceBg || curPalette.elevatedBg || curPalette.borderColor || curPalette.textPrimary || curPalette.textSecondary),
    );
    const needsPaletteUpdate = Boolean(curPalette && ((curPreset && curPreset.baseTheme !== nextTheme) || hasCustomSurface));
    const nextPalette = needsPaletteUpdate
      ? curPalette?.accent
        ? { preset: nextTheme === 'light' ? 'light-cyan' : 'discord-cyan', accent: curPalette.accent }
        : null
      : undefined;

    const nextUi = { ...settings.ui, theme: nextTheme };
    if (nextPalette === null) delete nextUi.palette;
    else if (nextPalette) nextUi.palette = nextPalette;

    const next: AppSettings = { ...settings, ui: nextUi };
    setSettings(next);
    try {
      let saved = await api.setTheme(nextTheme);
      if (nextPalette !== undefined) {
        saved = await api.setPalette(nextPalette);
      }
      setSettings(saved);
    } catch {
      setSettings(settings);
    }
  };

  useEffect(() => {
    const toMap = (list: PcRuntime[]) => Object.fromEntries(list.map((r) => [r.pcId, r]));
    void Promise.all([api.getSettings(), api.listPcs(), api.getRuntimes(), api.getAppInfo()])
      .then(([s, p, r, i]) => {
        setSettings(s);
        setPcs(p);
        setRuntimes(toMap(r));
        setInfo(i);
      })
      .catch((e) => setLoadError(errorText(e)));
    const offRt = api.onRuntimes((list) => setRuntimes(toMap(list)));
    const offPcs = api.onPcsChanged(setPcs);
    return () => {
      offRt();
      offPcs();
    };
  }, []);

  if (!settings) {
    const navLang = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : '';
    const fallbackLang: AppLanguage = navLang.startsWith('pl') ? 'pl' : navLang.startsWith('en') ? 'en' : 'uk';
    if (loadError) {
      return (
        <I18nProvider lang={fallbackLang}>
          <LoadFailed error={loadError} onRetry={() => window.location.reload()} />
        </I18nProvider>
      );
    }
    return <div className="loading">{translate(fallbackLang, 'app.loading')}</div>;
  }

  return (
    <I18nProvider lang={settings.ui.language ?? 'uk'}>
      <ToastProvider>
        <RoleProvider>
          <DraftGuardProvider>
            <ViewModeProvider>
            <AppShell
              settings={settings}
              setSettings={setSettings}
              pcs={pcs}
              setPcs={setPcs}
              runtimes={runtimes}
              info={info}
              resolvedTheme={resolvedTheme}
              toggleTheme={toggleTheme}
            />
            </ViewModeProvider>
          </DraftGuardProvider>
        </RoleProvider>
      </ToastProvider>
    </I18nProvider>
  );
}
