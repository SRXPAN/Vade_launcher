import { CalendarClock, Coins, Image, Layers, LoaderCircle, Lock, Monitor, Router, Send, Sparkles } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { TvDisplayConfig } from '@vade/protocol';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { useRole } from '../role';
import { SaveBar } from '../SaveBar';
import { LoadFailed } from '../ui';
import { TvBannersTab } from './TvBannersTab';
import { TvEffectsTab } from './TvEffectsTab';
import { TvPreviewPane } from './TvPreview';
import { TvPricesTab } from './TvPricesTab';
import { TvScenesTab } from './TvScenesTab';
import { TvScheduleTab } from './TvScheduleTab';
import { TvScreensTab, type TvTabId } from './TvScreensTab';
import { TvServerTab } from './TvServerTab';
import { useTvStudio, type TvStudio, type TvStudioProps } from './useTvStudio';
import './tv.css';

const TABS: Array<{ id: TvTabId; icon: typeof Monitor; label: string }> = [
  { id: 'screens', icon: Monitor, label: 'tv.tab.screens' },
  { id: 'banners', icon: Image, label: 'tv.tab.banners' },
  { id: 'scenes', icon: Layers, label: 'tv.tab.scenes' },
  { id: 'prices', icon: Coins, label: 'tv.tab.prices' },
  { id: 'schedule', icon: CalendarClock, label: 'tv.tab.schedule' },
  { id: 'effects', icon: Sparkles, label: 'tv.tab.effects' },
  { id: 'server', icon: Router, label: 'tv.tab.server' },
];

/** Tabs on the left, the state of the TVs and of the website page on the right. */
function TvPublishBar({ s, tab, setTab }: { s: TvStudio; tab: TvTabId; setTab: (tab: TvTabId) => void }) {
  const { tr } = s;
  const online = s.screens.filter((x) => x.online).length;
  const outdated = s.dirty || s.remote.publishStatus?.remote.state === 'outdated';
  return (
    <div className="section-bar">
      <nav className="section-tabs" role="tablist" aria-label={tr('tv.title')}>
        {TABS.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} className={tab === x.id ? 'active' : ''} onClick={() => setTab(x.id)}>
            <x.icon size={15} /> {tr(x.label)}
          </button>
        ))}
      </nav>
      <span className="spacer" />
      <button type="button" className={`badge ${s.serverStatus?.error ? 'st-error' : s.serverRunning ? 'st-online' : 'st-offline'}`} onClick={() => setTab('server')}>
        <span className="dot" />
        {s.serverRunning ? tr('tv.bar.online', { online, total: s.screens.length }) : tr('tv.serverOffline')}
      </button>
      {s.endpointUrl && (
        <button type="button" className="btn small" disabled={s.publishing || s.saving} title={tr(outdated ? 'tv.bar.siteOutdated' : 'tv.bar.siteOk')} onClick={s.publish}>
          {s.publishing ? <LoaderCircle size={13} className="spin" /> : <Send size={13} />}
          {s.publishing ? tr('tv.publishingBtn') : tr('tv.publishBtn')}
          {outdated && <span className="tv-dot-warn" />}
        </button>
      )}
    </div>
  );
}

function TvStudioView({ config, setConfig, ...props }: TvStudioProps & { config: TvDisplayConfig; setConfig: (cfg: TvDisplayConfig) => void }) {
  const s = useTvStudio(config, setConfig, props);
  const { isOwner, openUnlock } = useRole();
  const { tr } = s;
  const [tab, setTabState] = useState<TvTabId>('screens');
  const [previewScene, setPreviewScene] = useState<string | undefined>();
  const setTab = (next: TvTabId) => {
    setTabState(next);
    setPreviewScene(undefined);
  };

  const content: Record<TvTabId, () => ReactNode> = {
    screens: () => <TvScreensTab s={s} openTab={setTab} />,
    banners: () => <TvBannersTab s={s} />,
    scenes: () => <TvScenesTab s={s} previewScene={previewScene} onPreview={setPreviewScene} />,
    prices: () => <TvPricesTab s={s} previewScene={previewScene} onPreview={setPreviewScene} />,
    schedule: () => <TvScheduleTab s={s} />,
    effects: () => <TvEffectsTab s={s} />,
    server: () => <TvServerTab s={s} />,
  };
  const withPreview = tab !== 'screens' && tab !== 'server';

  return (
    <div className={`tv-page${s.dirty ? ' has-savebar' : ''}`}>
      <TvPublishBar s={s} tab={tab} setTab={setTab} />
      {!isOwner && (
        <div className="notice warn">
          <Lock size={15} /> <span className="tv-grow">{tr('tv.unlockHint')}</span>
          <button type="button" className="btn small" onClick={() => openUnlock(tr('tv.unlockHint'))}>
            {tr('tv.unlockBtn')}
          </button>
        </div>
      )}
      <div className={withPreview ? 'tv-split' : 'tv-single'}>
        <div className="tv-main">{content[tab]()}</div>
        {withPreview && <TvPreviewPane s={s} sceneId={previewScene && s.sceneOf(previewScene) ? previewScene : undefined} />}
      </div>
      <SaveBar dirty={s.dirty} saving={s.saving} onSave={s.save} onReset={s.reset} />
    </div>
  );
}

/**
 * TV section. Loads the config, keeps following it (announcements, tournaments and automation rules change it too) and
 * hands it to the studio, which rebases its unsaved draft on every such change.
 */
export function TvView(props: TvStudioProps) {
  const { t } = useI18n();
  const [config, setConfig] = useState<TvDisplayConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seq, setSeq] = useState(0);

  useEffect(() => {
    let alive = true;
    void api
      .getTvConfig()
      .then((cfg) => {
        if (!alive) return;
        setConfig(cfg);
        setError(null);
      })
      .catch((e) => alive && setError(errorText(e)));
    const off = api.onTvConfigChanged((cfg) => setConfig(cfg));
    return () => {
      alive = false;
      off();
    };
  }, [seq]);

  if (config) return <TvStudioView {...props} config={config} setConfig={setConfig} />;
  return error ? <LoadFailed error={error} onRetry={() => setSeq((n) => n + 1)} /> : <div className="loading">{t('app.loading')}</div>;
}
