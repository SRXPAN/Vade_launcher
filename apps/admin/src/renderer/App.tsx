import {
  CalendarClock,
  Download,
  FileText,
  Gamepad2,
  Globe,
  HardDrive,
  History,
  Images,
  Megaphone,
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
import { useEffect, useMemo, useState } from 'react';
import {
  defaultRulesConfig,
  defaultTvConfig,
  deriveDisplayStatus,
  isDisplayPc,
  resolveActiveAnnouncement,
  worstDiskLevel,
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
import { I18nProvider, useI18n } from './i18n';
import { MediaView } from './MediaView';
import { PcsView } from './PcsView';
import { RoleControls, RoleProvider, useRole } from './role';
import { RulesView } from './RulesView';
import { ScheduleView } from './ScheduleView';
import { SettingsView } from './SettingsView';
import { SiteContentView } from './SiteContentView';
import { SiteView } from './SiteView';
import { TournamentsView } from './TournamentsView';
import { TvView } from './TvView';
import { ToastProvider, useNow, useToast } from './ui';

type Tab = 'pcs' | 'games' | 'schedule' | 'history' | 'site' | 'site-content' | 'media' | 'tv' | 'tournaments' | 'rules' | 'settings';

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
  const [tab, setTab] = useState<Tab>('pcs');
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

  const installAppUpdate = async () => {
    const r = await api.installAppUpdate();
    if (!r.ok && r.error) toast('error', r.error);
  };

  return (
    <div className={`app ${showUpdateBanner ? 'has-banner' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">V</div>
          {t('app.name')}
        </div>
        <nav className="tabs">
          <button className={`tab ${tab === 'pcs' ? 'active' : ''}`} onClick={() => setTab('pcs')}>
            <Monitor size={16} /> {t('nav.pcs')}
          </button>
          <button className={`tab ${tab === 'games' ? 'active' : ''}`} onClick={() => setTab('games')}>
            <Gamepad2 size={16} /> {t('nav.games')}
          </button>
          <button className={`tab ${tab === 'schedule' ? 'active' : ''}`} onClick={() => setTab('schedule')}>
            <CalendarClock size={16} /> {t('nav.schedule')}
          </button>
          <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
            <History size={16} /> {t('nav.history')}
          </button>
          <button className={`tab ${tab === 'site' ? 'active' : ''}`} onClick={() => setTab('site')}>
            <Globe size={16} /> {t('nav.site')}
          </button>
          <button className={`tab ${tab === 'site-content' ? 'active' : ''}`} onClick={() => setTab('site-content')}>
            <FileText size={16} /> {t('nav.siteContent')}
          </button>
          <button className={`tab ${tab === 'media' ? 'active' : ''}`} onClick={() => setTab('media')}>
            <Images size={16} /> {t('nav.media')}
          </button>
          <button className={`tab ${tab === 'tv' ? 'active' : ''}`} onClick={() => setTab('tv')}>
            <Tv size={16} /> {t('nav.tv')}
          </button>
          <button className={`tab ${tab === 'tournaments' ? 'active' : ''}`} onClick={() => setTab('tournaments')}>
            <Trophy size={16} /> {t('nav.tournaments')}
          </button>
          <button className={`tab ${tab === 'rules' ? 'active' : ''}`} onClick={() => setTab('rules')}>
            <Zap size={16} /> {t('nav.rules')}
          </button>
          <button className={`tab ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>
            <Settings size={16} /> {t('nav.settings')}
          </button>
        </nav>
        <span className="spacer" />
        <button
          type="button"
          className={`btn small ${rulesConfig.stopped ? 'danger solid' : 'danger'}`}
          onClick={toggleKillSwitch}
          title={rulesConfig.stopped ? t('rules.agentStoppedBtn') : t('rules.stopAgentBtn')}
        >
          {rulesConfig.stopped ? <ShieldAlert size={14} /> : <ShieldOff size={14} />}
          {rulesConfig.stopped ? t('rules.agentStoppedBtn') : t('rules.stopAgentBtn')}
        </button>
        <button
          type="button"
          className={`btn small announce-top-btn ${hasActiveAnnouncement ? 'is-live' : ''}`}
          onClick={() => {
            void api.getTvConfig().then(setTvConfig).catch(() => undefined);
            void api.listTvScreens(false).then((res) => setTvScreens(res.screens)).catch(() => undefined);
            setAnnounceOpen(true);
          }}
          title={hasActiveAnnouncement ? t('announce.headerBtnActive') : t('announce.headerBtn')}
        >
          <Megaphone size={14} />
          {hasActiveAnnouncement ? t('announce.headerBtnActive') : t('announce.headerBtn')}
        </button>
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
        <RoleControls />
        <button
          type="button"
          className="icon-btn theme-btn"
          onClick={() => void toggleTheme()}
          title={resolvedTheme === 'dark' ? t('theme.toLight') : t('theme.toDark')}
          aria-label={resolvedTheme === 'dark' ? t('settings.themeLight') : t('settings.themeDark')}
        >
          {resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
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
      <main className="content">
        {tab === 'pcs' && <PcsView pcs={pcs} setPcs={setPcs} runtimes={runtimes} settings={settings} onSettingsSaved={setSettings} />}
        {tab === 'games' && <GamesView pcs={gamingPcs} runtimes={runtimes} settings={settings} onSettingsSaved={setSettings} />}
        {tab === 'schedule' && <ScheduleView settings={settings} onSaved={setSettings} pcs={gamingPcs} setPcs={setPcs} />}
        {tab === 'history' && <HistoryView pcs={pcs} />}
        {tab === 'site' && <SiteView settings={settings} onSaved={setSettings} pcs={gamingPcs} runtimes={runtimes} />}
        {tab === 'site-content' && (
          <SiteContentView
            settings={settings}
            pcs={gamingPcs}
            runtimes={runtimes}
            onOpenSiteTab={() => setTab('site')}
            onOpenTvTab={() => setTab('tv')}
          />
        )}
        {tab === 'media' && <MediaView settings={settings} onOpenSiteTab={() => setTab('site')} />}
        {tab === 'tv' && <TvView settings={settings} pcs={pcs} setPcs={setPcs} runtimes={runtimes} onOpenSiteTab={() => setTab('site')} />}
        {tab === 'tournaments' && <TournamentsView pcs={gamingPcs} settings={settings} />}
        {tab === 'rules' && <RulesView pcs={pcs} settings={settings} />}
        {tab === 'settings' && (
          <SettingsView
            settings={settings}
            onSaved={setSettings}
            onRestored={(res) => {
              if (res.settings) setSettings(res.settings);
              if (res.pcs) setPcs(res.pcs);
            }}
            info={info}
          />
        )}
      </main>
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
  const systemDark = useSystemDark();

  const themePref: ThemeMode = settings?.ui.theme ?? 'system';
  const resolvedTheme: 'dark' | 'light' = themePref === 'system' ? (systemDark ? 'dark' : 'light') : themePref;

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  const toggleTheme = async () => {
    if (!settings) return;
    const nextTheme: ThemeMode = resolvedTheme === 'dark' ? 'light' : 'dark';
    const next: AppSettings = { ...settings, ui: { ...settings.ui, theme: nextTheme } };
    setSettings(next);
    try {
      setSettings(await api.setTheme(nextTheme));
    } catch {
      setSettings(settings);
    }
  };

  useEffect(() => {
    const toMap = (list: PcRuntime[]) => Object.fromEntries(list.map((r) => [r.pcId, r]));
    void Promise.all([api.getSettings(), api.listPcs(), api.getRuntimes(), api.getAppInfo()]).then(([s, p, r, i]) => {
      setSettings(s);
      setPcs(p);
      setRuntimes(toMap(r));
      setInfo(i);
    });
    const offRt = api.onRuntimes((list) => setRuntimes(toMap(list)));
    const offPcs = api.onPcsChanged(setPcs);
    return () => {
      offRt();
      offPcs();
    };
  }, []);

  if (!settings) return <div className="loading">Завантаження…</div>;

  return (
    <I18nProvider lang={settings.ui.language ?? 'uk'}>
      <ToastProvider>
        <RoleProvider>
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
        </RoleProvider>
      </ToastProvider>
    </I18nProvider>
  );
}
