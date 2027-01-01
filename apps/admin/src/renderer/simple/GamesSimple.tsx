import { Gamepad2, LoaderCircle, Monitor, Package, RefreshCw, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { isDisplayPc, type Tournament } from '@vade/protocol';
import { api, errorText } from '../api';
import { fmtBytes } from '../format';
import type { GamesView } from '../GamesView';
import { useI18n } from '../i18n';
import { useRole } from '../role';
import { EmptyState, useNow, useToast } from '../ui';
import { hasGamesData, isOnline, type GamesByPc } from '../viz/gamesPlan';
import { createLine, groupJobs, listGames, mayRemove, searchGames, type GamesHall } from './gamesModel';
import { ClubTile, JobBox, JobDialog, OtherRow, PcGames, PcRow, useGameName, useNums, type Ask } from './gamesParts';
import { EasyCard, EasyChoice, EasyNote } from './kit';
import './games.css';

/** Other games shown before "show all". */
const FIRST_OTHERS = 5;

const line = createLine({
  install: (pcId, appId, library) => api.installGame(pcId, appId, library),
  remove: (pcId, appId, library) => api.uninstallGame(pcId, appId, library),
  look: async () => {
    const [pcs, runtimes, tournaments, settings] = await Promise.all([api.listPcs(), api.getRuntimes(), api.listTournaments(), api.getSettings()]);
    return { pcs, runtimes: Object.fromEntries(runtimes.map((r) => [r.pcId, r])), tournaments, clubAppIds: settings.clubAppIds, nowMs: Date.now() };
  },
  errorText,
});

/** Which games the club has and where they are missing; or, the other way round, one PC with its disks and games. */
export function GamesSimple({ pcs: allPcs, runtimes, settings, onSettingsSaved }: ComponentProps<typeof GamesView>) {
  const { t } = useI18n();
  const toast = useToast();
  const { requireOwner } = useRole();
  const nums = useNums();
  const nameOf = useGameName();
  const searchId = useId();
  const nowMs = useNow(10_000).getTime();
  const jobs = useSyncExternalStore(line.subscribe, line.jobs, line.jobs);
  const [view, setView] = useState<'games' | 'pcs'>('games');
  const [query, setQuery] = useState('');
  const [allOthers, setAllOthers] = useState(false);
  const [byPc, setByPc] = useState<GamesByPc>({});
  const [loading, setLoading] = useState(0);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  // A TV player has no games.
  const pcs = useMemo(() => allPcs.filter((p) => !isDisplayPc(p, runtimes[p.id])).sort((a, b) => a.id - b.id), [allPcs, runtimes]);
  const onlineIds = pcs.filter((p) => isOnline(runtimes[p.id])).map((p) => p.id);

  /** Only asks the PCs what they have; changes nothing on them. */
  const load = useCallback(
    async (ids: number[]) => {
      if (!ids.length) return;
      setLoading((n) => n + 1);
      try {
        const list = await api.listGames(ids);
        setByPc((old) => ({ ...old, ...Object.fromEntries(list.map((r) => [r.pcId, r])) }));
      } catch (e) {
        toast('error', errorText(e));
      } finally {
        setLoading((n) => n - 1);
      }
    },
    [toast],
  );

  useEffect(() => {
    void load(onlineIds);
    // Once when the tab opens, like the detailed view; later only by the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    // Without the list a tournament PC only looks free: the line asks again before it touches a PC.
    api.listTournaments().then(
      (list) => alive && setTournaments(list),
      () => undefined,
    );
    const off = api.onTournamentsChanged(setTournaments);
    return () => {
      alive = false;
      off();
    };
  }, []);

  // A finished job changed what is on its PC.
  const finished = jobs.filter((j) => j.state === 'done' || j.state === 'failed');
  const seen = useRef(new Set(finished.map((j) => j.id)));
  useEffect(() => {
    const fresh = finished.filter((j) => !seen.current.has(j.id));
    for (const j of fresh) seen.current.add(j.id);
    void load([...new Set(fresh.map((j) => j.pcId))]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, load]);

  const hall: GamesHall = { pcs, runtimes, byPc, tournaments, clubAppIds: settings.clubAppIds, jobs, nowMs };
  const games = useMemo(() => listGames({ pcs, runtimes, byPc, clubAppIds: settings.clubAppIds }), [pcs, runtimes, byPc, settings.clubAppIds]);
  const known = pcs.filter((p) => hasGamesData(p.id, runtimes, byPc)).length;
  const offIds = pcs.filter((p) => !isOnline(runtimes[p.id])).map((p) => p.id);
  const silentIds = pcs.filter((p) => isOnline(runtimes[p.id]) && !byPc[p.id]?.ok).map((p) => p.id);
  const found = searchGames(games, query);
  const club = found.filter((g) => g.isClub);
  const others = found.filter((g) => !g.isClub);
  const shownOthers = allOthers || query.trim() ? others : others.slice(0, FIRST_OTHERS);
  const askGame = ask && games.find((g) => g.appId === ask.appId);
  // The last PC with this game went off: the window must not come back by itself when the PC does.
  const lost = !!ask && !askGame;
  useEffect(() => {
    if (lost) setAsk(null);
  }, [lost]);
  const openPc = pcs.find((p) => p.id === openId);
  const closeAsk = useCallback(() => setAsk(null), []);
  const closePc = useCallback(() => setOpenId(null), []);
  const askFromPc = (next: Ask) => {
    setOpenId(null);
    setAsk(next);
  };

  // The owner's PIN may be typed minutes after the click: the list is taken as it is by then.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const makeOurs = (appId: number, name: string) =>
    requireOwner(t('games.markClub'), () => {
      const next = structuredClone(settingsRef.current);
      if (next.clubAppIds.includes(appId)) return;
      next.clubAppIds = [...next.clubAppIds, appId];
      setSaving(true);
      api
        .saveSettings(next)
        .then((saved) => {
          onSettingsSaved(saved);
          toast('ok', t('ez.games.oursDone', { name }));
        })
        .catch((e) => toast('error', errorText(e)))
        .finally(() => setSaving(false));
    });

  if (pcs.length === 0) {
    return (
      <div className="page">
        <EmptyState icon={<Monitor size={40} />} title={t('ez.pcs.empty')} />
      </div>
    );
  }

  return (
    <div className="page ez-stack ez-games">
      {groupJobs(jobs).map((group) => (
        <JobBox
          key={group.key}
          group={group}
          nowMs={nowMs}
          canRetry={games.some((g) => g.appId === group.appId)}
          onRetry={(preselect) => setAsk({ kind: group.kind, appId: group.appId, preselect })}
          onCancel={() => line.cancelWaiting(group.kind, group.appId)}
          onClose={() => line.forget(group.kind, group.appId)}
        />
      ))}

      <EasyChoice
        label={t('ez.games.view')}
        value={view}
        onChange={setView}
        options={[
          { value: 'games', icon: Gamepad2, title: t('ez.games.byGame'), help: t('ez.games.byGameHelp') },
          { value: 'pcs', icon: Monitor, title: t('ez.games.byPc'), help: t('ez.games.byPcHelp') },
        ]}
      />

      <div className="ez-games-info">
        <div role="status">
          {loading > 0 ? (
            <span>
              <LoaderCircle size={18} className="spin" aria-hidden="true" /> {t('ez.games.loading')}
            </span>
          ) : (
            <>
              <span>{t('ez.games.checked', { n: known })}</span>
              {offIds.length > 0 && known > 0 && <span className="ez-small">{t('ez.games.offList', { list: nums(offIds) })}</span>}
              {silentIds.length > 0 && <span className="ez-small is-warn">{t('ez.games.silentList', { list: nums(silentIds) })}</span>}
            </>
          )}
        </div>
        <button type="button" className="btn" disabled={loading > 0 || onlineIds.length === 0} onClick={() => void load(onlineIds)}>
          <RefreshCw size={18} /> {t('common.refresh')}
        </button>
      </div>

      {view === 'pcs' ? (
        <EasyCard icon={Monitor} title={t('ez.games.byPc')} help={t('ez.games.pcsHelp')}>
          <div className="ez-games-pcs">
            {pcs.map((pc) => (
              <PcRow key={pc.id} pc={pc} hall={hall} games={games} alerts={settings.alerts} onOpen={() => setOpenId(pc.id)} />
            ))}
          </div>
        </EasyCard>
      ) : known === 0 ? (
        loading === 0 && <EmptyState icon={<Monitor size={40} />} title={t(onlineIds.length ? 'ez.games.nobodyAnswered' : 'ez.games.allOff')} />
      ) : (
        <>
          <div className="ez-games-search">
            <label htmlFor={searchId}>{t('ez.games.search')}</label>
            <div>
              <Search size={20} aria-hidden="true" />
              <input id={searchId} className="input ez-input" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && (
                <button type="button" className="btn" aria-label={t('ez.games.searchClear')} onClick={() => setQuery('')}>
                  <X size={18} />
                </button>
              )}
            </div>
          </div>
          {found.length === 0 && query.trim() && <EasyNote>{t('ez.games.notFound')}</EasyNote>}

          {(club.length > 0 || !query.trim()) && (
            <EasyCard icon={Gamepad2} title={t('games.groupClub')} help={t('ez.games.clubHelp')}>
              {club.length === 0 ? (
                <EasyNote>{t('ez.games.noClubList')}</EasyNote>
              ) : (
                <ul className="ez-games-grid">
                  {club.map((g) => (
                    <ClubTile key={g.appId} game={g} coming={jobs.filter((j) => j.kind === 'install' && j.appId === g.appId && (j.state === 'run' || j.state === 'wait')).map((j) => j.pcId)} onInstall={() => setAsk({ kind: 'install', appId: g.appId })} />
                  ))}
                </ul>
              )}
            </EasyCard>
          )}

          {others.length > 0 && (
            <EasyCard icon={Package} title={t('ez.games.others')} help={settings.clubAppIds.length > 0 && t('ez.games.othersHelp', { size: fmtBytes(others.reduce((sum, g) => sum + g.totalBytes, 0)) })}>
              <ul className="ez-games-list">
                {shownOthers.map((g) => (
                  <OtherRow
                    key={g.appId}
                    game={g}
                    removable={mayRemove(g.appId, settings.clubAppIds)}
                    saving={saving}
                    onOurs={() => makeOurs(g.appId, nameOf(g))}
                    onRemove={() => setAsk({ kind: 'remove', appId: g.appId })}
                  />
                ))}
              </ul>
              {shownOthers.length < others.length && (
                <button type="button" className="btn ez-games-more" onClick={() => setAllOthers(true)}>
                  {t('ez.games.showAll', { n: others.length })}
                </button>
              )}
            </EasyCard>
          )}
        </>
      )}
      <p className="ez-small">{t('ez.games.more', { full: t('ez.modeFull') })}</p>

      {openPc && (
        <PcGames
          pc={openPc}
          hall={hall}
          games={games}
          alerts={settings.alerts}
          onInstall={(g) => askFromPc({ kind: 'install', appId: g.appId, preselect: [openPc.id] })}
          onRemove={(g) => askFromPc({ kind: 'remove', appId: g.appId, preselect: [openPc.id] })}
          onClose={closePc}
        />
      )}
      {ask && askGame && (
        <JobDialog
          key={`${ask.kind}:${ask.appId}`}
          kind={ask.kind}
          game={askGame}
          preselect={ask.preselect}
          hall={hall}
          onRun={line.add}
          onOpenPc={(id) => {
            setAsk(null);
            setOpenId(id);
          }}
          onClose={closeAsk}
        />
      )}
    </div>
  );
}
