import { LoaderCircle, Lock, MonitorPlay, Plus, RefreshCw, Tv } from 'lucide-react';
import { useEffect, useState, type ComponentProps } from 'react';
import { TV_LIMITS, type TvDisplayConfig } from '@vade/protocol';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { useRole } from '../role';
import { SaveBar } from '../SaveBar';
import type { TvView } from '../tv/TvView';
import '../tv/tv.css';
import { useTvStudio, type TvStudio } from '../tv/useTvStudio';
import { tvServerErrorText } from '../tvText';
import { LoadFailed, useNow } from '../ui';
import { EasyCard, EasyNote } from './kit';
import './tv.css';
import { freeScreenId } from './tvModel';
import { BannersCard, PicturePanel, TvAddress, TvCard } from './tvParts';

type Props = ComponentProps<typeof TvView>;

/** Troubles that concern every TV. Quiet when all is well. */
function Troubles({ s }: { s: TvStudio }) {
  const { t, serverStatus: server } = s;
  const { isOwner, openUnlock } = useRole();
  const overInternet = s.screens.some((x) => x.online && x.source === 'site');
  return (
    <>
      {!isOwner && (
        <div className="ez-tv-locked">
          <Lock size={18} aria-hidden="true" />
          <span>{t('ez.tv.locked')}</span>
          <button type="button" className="btn" onClick={() => openUnlock(t('ez.tv.locked'))}>
            {t('tv.unlockBtn')}
          </button>
        </div>
      )}
      {server?.error && !server.running && (
        <>
          <EasyNote tone="warn">
            {t('ez.tv.serverBroken')} <span className="ez-small">({tvServerErrorText(t, server)})</span>
          </EasyNote>
          <button type="button" className="btn primary ez-tv-retry" disabled={s.restartingServer} onClick={s.restartServer}>
            {s.restartingServer ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />} {t('common.retry')}
          </button>
        </>
      )}
      {server && !server.error && !server.running && !overInternet && <EasyNote tone="warn">{t('ez.tv.serverOff', { tab: t('tv.tab.server') })}</EasyNote>}
      {s.screensRemoteError && !s.screensLoading && s.screens.some((x) => !x.online) && <EasyNote>{t('ez.tv.siteUnknown')}</EasyNote>}
    </>
  );
}

/** Three steps to connect one more TV, with an address no other TV uses. */
function NewTv({ s, first }: { s: TvStudio; first: boolean }) {
  const { t } = s;
  const [open, setOpen] = useState(false);
  const url = s.tvUrl(freeScreenId(s.screens.map((x) => x.id)));
  return (
    <EasyCard
      icon={first ? Tv : Plus}
      tone={first ? 'accent' : undefined}
      title={t(first ? 'ez.tv.firstTitle' : 'ez.tv.newTitle')}
      help={t('ez.tv.newHelp')}
      action={
        !first && (
          <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {t(open ? 'common.close' : 'ez.tv.newShow')}
          </button>
        )
      }
    >
      {(first || open) && (
        <ol className="ez-tv-steps">
          <li>{t('ez.tv.new1')}</li>
          <li>
            {t('ez.tv.new2')}
            {url ? <TvAddress s={s} url={url} /> : <span className="ez-small is-warn">{t('ez.tv.noAddress')}</span>}
          </li>
          <li>{t('ez.tv.new3')}</li>
        </ol>
      )}
    </EasyCard>
  );
}

function TvEveryday({ config, setConfig, ...props }: Props & { config: TvDisplayConfig; setConfig: (cfg: TvDisplayConfig) => void }) {
  const s = useTvStudio(config, setConfig, props);
  const { t } = s;
  const now = useNow(30_000);
  const [open, setOpen] = useState<string | null>(null);
  const none = s.screens.length === 0;

  return (
    <div className={`page ez-stack ez-tv-page${s.dirty ? ' has-savebar' : ''}`}>
      <Troubles s={s} />
      {none ? (
        <NewTv s={s} first />
      ) : (
        <EasyCard icon={MonitorPlay} title={t('ez.tv.wallTitle')} help={t('ez.tv.wallHelp')}>
          <div className="ez-tv-wall">
            {s.screens.flatMap((tv) => {
              const isOpen = open === tv.id;
              const card = <TvCard key={tv.id} s={s} tv={tv} now={now} open={isOpen} onToggle={() => setOpen(isOpen ? null : tv.id)} />;
              return isOpen ? [card, <PicturePanel key={`${tv.id}:panel`} s={s} tv={tv} now={now} />] : [card];
            })}
          </div>
        </EasyCard>
      )}
      <BannersCard s={s} now={now} />
      {!none && s.screens.length < TV_LIMITS.maxScreens && <NewTv s={s} first={false} />}
      <EasyNote>{t('ez.tv.rest')}</EasyNote>
      <SaveBar dirty={s.dirty} saving={s.saving} onSave={s.save} onReset={s.reset} />
    </div>
  );
}

/** Everyday view of the TVs: what each one shows, another picture in one click, and the club's banners. */
export function TvSimple(props: Props) {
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

  if (config) return <TvEveryday {...props} config={config} setConfig={setConfig} />;
  return error ? <LoadFailed error={error} onRetry={() => setSeq((n) => n + 1)} /> : <div className="loading">{t('app.loading')}</div>;
}
