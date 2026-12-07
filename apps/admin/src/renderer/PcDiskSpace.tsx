import { ArrowRight, ArrowRightLeft, ChevronDown, ChevronRight, HardDrive, LoaderCircle, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { diskLevel, formatGb, type AlertSettings, type DiskInfo, type InstalledSteamGame } from '@vade/protocol';
import { api, errorText } from './api';
import {
  driveOfPath,
  gameFlags,
  moveTargets,
  planDelete,
  planMove,
  steamUsageByDrive,
  suggestTarget,
  type DrivePlan,
} from './diskSpacePlan';
import { Modal, useToast } from './ui';

type Tr = (k: string, p?: Record<string, string | number>) => string;
type Alerts = Pick<AlertSettings, 'diskWarnGb' | 'diskCritGb'>;

interface Props {
  pcId: number;
  online: boolean;
  occupied: boolean;
  jobRunning: boolean;
  disks: DiskInfo[];
  alerts: Alerts;
  clubAppIds: number[];
  tr: Tr;
}

interface GamesData {
  games: InstalledSteamGame[];
  libraries: string[];
}

const usedPct = (free: number, total: number) => (total > 0 ? Math.min(100, Math.max(0, (1 - free / total) * 100)) : 0);

/** A drive's fill bar: solid = after the action, thin mark = before. */
function DriveChange({ plan, alerts, label, tr }: { plan: DrivePlan; alerts: Alerts; label: string; tr: Tr }) {
  const delta = plan.freeAfter - plan.freeBefore;
  return (
    <div className={`space-change ${diskLevel(plan.freeAfter, alerts)}`}>
      <div className="space-change-head">
        <span className="space-drive-letter">{plan.drive}</span>
        <span className="dim">{label}</span>
        <span className="spacer" />
        {delta !== 0 && <strong className={delta > 0 ? 's-ok' : 's-warn'}>{`${delta > 0 ? '+' : '−'}${formatGb(Math.abs(delta))}`}</strong>}
      </div>
      <div className="space-bar">
        <i style={{ width: `${usedPct(plan.freeAfter, plan.totalBytes)}%` }} />
        <b style={{ left: `${usedPct(plan.freeBefore, plan.totalBytes)}%` }} />
      </div>
      <div className="space-change-text">
        {tr('pcui.space.freeChange', { before: formatGb(plan.freeBefore), after: formatGb(plan.freeAfter), total: formatGb(plan.totalBytes) })}
      </div>
    </div>
  );
}

function MoveDialog(props: {
  game: InstalledSteamGame;
  libraries: string[];
  disks: DiskInfo[];
  alerts: Alerts;
  tr: Tr;
  onConfirm: (toLibrary: string) => void;
  onClose: () => void;
}) {
  const { game, libraries, disks, alerts, tr } = props;
  const targets = moveTargets(game, libraries);
  const [target, setTarget] = useState<string>(() => suggestTarget(game, libraries, disks) ?? targets[0] ?? '');
  const plan = target ? planMove(game, target, disks) : null;
  const minutes = plan ? Math.max(1, Math.round(plan.etaSec / 60)) : 0;
  return (
    <Modal
      wide
      title={tr('pcui.space.moveTitle', { name: game.name })}
      icon={<ArrowRightLeft size={18} color="var(--accent)" />}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>
            {tr('pcui.space.cancel')}
          </button>
          <button className="btn primary" autoFocus disabled={!plan || !plan.enoughSpace} onClick={() => props.onConfirm(target)}>
            <ArrowRightLeft size={14} /> {tr('pcui.space.moveConfirm', { drive: driveOfPath(target) })}
          </button>
        </>
      }
    >
      <div className="space-dlg">
        <div className="space-dlg-label">{tr('pcui.space.moveWhere')}</div>
        <div className="space-targets">
          {targets.map((lib) => {
            const d = driveOfPath(lib);
            const disk = disks.find((x) => x.drive.toUpperCase() === d);
            return (
              <button key={lib} type="button" className={`space-target ${lib === target ? 'active' : ''}`} onClick={() => setTarget(lib)}>
                <HardDrive size={16} />
                <strong>{d}</strong>
                <span className="mono dim space-target-path">{lib}</span>
                {disk && <span className="dim">{tr('pcui.space.freeOfTotal', { free: formatGb(disk.freeBytes), total: formatGb(disk.totalBytes) })}</span>}
              </button>
            );
          })}
        </div>
        {plan && (
          <>
            <div className="space-dlg-label">{tr('pcui.space.beforeAfter')}</div>
            <div className="space-compare">
              {plan.source ? <DriveChange plan={plan.source} alerts={alerts} label={tr('pcui.space.fromDrive')} tr={tr} /> : <div className="dim">—</div>}
              <ArrowRight size={18} className="space-compare-arrow" />
              {plan.target ? <DriveChange plan={plan.target} alerts={alerts} label={tr('pcui.space.toDrive')} tr={tr} /> : <div className="dim">—</div>}
            </div>
            <ul className="space-notes">
              {!plan.enoughSpace && plan.target && (
                <li className="err">
                  <TriangleAlert size={14} />
                  {tr('pcui.space.noteNoSpace', { need: formatGb(plan.neededBytes), free: formatGb(plan.target.freeBefore), drive: plan.target.drive })}
                </li>
              )}
              <li>{tr('pcui.space.noteSteamClosed')}</li>
              <li>{plan.sameDrive ? tr('pcui.space.noteSameDrive') : tr('pcui.space.noteCopy', { min: minutes })}</li>
              {!plan.sameDrive && <li>{tr('pcui.space.noteSafeCopy')}</li>}
              {!game.sizeOnDiskBytes && <li>{tr('pcui.space.noteSizeUnknown')}</li>}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}

function DeleteDialog(props: {
  game: InstalledSteamGame;
  disks: DiskInfo[];
  alerts: Alerts;
  isClubGame: boolean;
  tr: Tr;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { game, disks, alerts, tr } = props;
  const plan = planDelete(game, disks);
  return (
    <Modal
      title={tr('pcui.space.deleteTitle', { name: game.name })}
      icon={<TriangleAlert size={18} color="var(--err)" />}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>
            {tr('pcui.space.cancel')}
          </button>
          <button className="btn danger solid" autoFocus onClick={props.onConfirm}>
            <Trash2 size={14} /> {tr('pcui.space.deleteConfirm')}
          </button>
        </>
      }
    >
      <div className="space-dlg">
        {plan && <DriveChange plan={plan} alerts={alerts} label={tr('pcui.space.afterDelete')} tr={tr} />}
        <ul className="space-notes">
          <li className="err">
            <TriangleAlert size={14} />
            {tr('pcui.space.noteDeleteFiles', { path: game.libraryPath })}
          </li>
          {props.isClubGame && <li className="warn">{tr('pcui.space.noteClubGame')}</li>}
          <li>{tr('pcui.space.noteSteamClosed')}</li>
        </ul>
      </div>
    </Modal>
  );
}

/**
 * "Місце на дисках" in the PC drawer: drives with Steam usage, the PC's games by size,
 * flags for games on the wrong drive / not from the club list, delete and move to another drive.
 */
export function PcDiskSpace({ pcId, online, occupied, jobRunning, disks, alerts, clubAppIds, tr }: Props) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<GamesData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moveFor, setMoveFor] = useState<InstalledSteamGame | null>(null);
  const [deleteFor, setDeleteFor] = useState<InstalledSteamGame | null>(null);
  const [running, setRunning] = useState<{ appId: number; kind: 'move' | 'delete' } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [r] = await api.listGames([pcId]);
      if (r?.ok) setData({ games: r.games, libraries: r.libraries ?? [...new Set(r.games.map((g) => g.libraryPath))] });
      else setError(r?.error || tr('pcui.space.loadFailed'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
    // `tr` is rebuilt on every render of the drawer; the list only depends on the PC.
  }, [pcId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setData(null);
    setError(null);
    setOpen(false);
  }, [pcId]);

  useEffect(() => {
    if (open && online && !data && !loading && !error) void load();
  }, [open, online, data, loading, error, load]);

  const usage = useMemo(() => steamUsageByDrive(data?.games ?? []), [data]);
  const games = useMemo(() => [...(data?.games ?? [])].sort((a, b) => (b.sizeOnDiskBytes || 0) - (a.sizeOnDiskBytes || 0)), [data]);
  const libraries = data?.libraries ?? [];
  const flagged = games.filter((g) => gameFlags(g, libraries, clubAppIds).onSystemDrive).length;

  const blocked = !online
    ? tr('pcui.space.blockedOffline')
    : jobRunning
      ? tr('pcui.space.blockedJob')
      : occupied
        ? tr('pcui.space.blockedOccupied')
        : running
          ? tr('pcui.space.blockedRunning')
          : null;

  const doMove = async (game: InstalledSteamGame, toLibrary: string) => {
    setMoveFor(null);
    setRunning({ appId: game.appId, kind: 'move' });
    try {
      const r = await api.moveGame(pcId, game.appId, game.libraryPath, toLibrary);
      toast(r.ok ? 'ok' : 'error', r.ok ? tr('pcui.space.movedToast', { name: game.name, drive: driveOfPath(toLibrary) }) : r.message);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setRunning(null);
      void load();
    }
  };

  const doDelete = async (game: InstalledSteamGame) => {
    setDeleteFor(null);
    setRunning({ appId: game.appId, kind: 'delete' });
    try {
      const r = await api.uninstallGame(pcId, game.appId, game.libraryPath);
      toast(r.ok ? 'ok' : 'error', r.ok ? tr('pcui.space.deletedToast', { name: game.name }) : r.message);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setRunning(null);
      void load();
    }
  };

  if (!online || disks.length === 0) return null;

  return (
    <section className="space-box">
      <div className="space-head">
        <HardDrive size={15} />
        <strong>{tr('pcui.space.title')}</strong>
        <span className="spacer" />
        {open && (
          <button type="button" className="icon-btn" title={tr('pcui.space.refresh')} disabled={loading} onClick={() => void load()}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={() => setOpen((v) => !v)}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {tr(open ? 'pcui.space.hideGames' : 'pcui.space.showGames')}
        </button>
      </div>

      <div className="space-drives">
        {disks.map((d) => {
          const u = usage.get(d.drive.toUpperCase());
          return (
            <div key={d.drive} className={`space-drive ${diskLevel(d.freeBytes, alerts)}`}>
              <span className="space-drive-letter">{d.drive}</span>
              <div className="space-bar">
                <i style={{ width: `${usedPct(d.freeBytes, d.totalBytes)}%` }} />
              </div>
              <span className="space-drive-text">{tr('pcui.space.freeOfTotal', { free: formatGb(d.freeBytes), total: formatGb(d.totalBytes) })}</span>
              {u && <span className="dim space-drive-steam">{tr('pcui.space.steamOnDrive', { count: u.count, size: formatGb(u.bytes) })}</span>}
            </div>
          );
        })}
      </div>

      {open && (
        <div className="space-games-wrap">
          {loading && !data && (
            <div className="dim space-empty">
              <LoaderCircle size={14} className="spin" /> {tr('pcui.space.loading')}
            </div>
          )}
          {error && (
            <div className="space-error">
              <TriangleAlert size={14} /> {error}{' '}
              <button type="button" className="btn small ghost" onClick={() => void load()}>
                {tr('pcui.space.retry')}
              </button>
            </div>
          )}
          {data && (
            <>
              <div className="space-summary dim">
                {tr('pcui.space.summary', { count: games.length, size: formatGb(games.reduce((s, g) => s + (g.sizeOnDiskBytes || 0), 0)) })}
                {flagged > 0 && <span className="space-tag warn">{tr('pcui.space.flaggedSystem', { count: flagged })}</span>}
              </div>
              {blocked && <div className="space-blocked">{blocked}</div>}
              {games.length === 0 && <div className="dim space-empty">{tr('pcui.space.noGames')}</div>}
              <div className="space-games">
                {games.map((g) => {
                  const flags = gameFlags(g, libraries, clubAppIds);
                  const canMove = moveTargets(g, libraries).length > 0;
                  const isRunning = running?.appId === g.appId;
                  return (
                    <div key={`${g.libraryPath}:${g.appId}`} className={`space-game ${flags.onSystemDrive ? 'flagged' : ''}`}>
                      <div className="space-game-main">
                        <span className="space-game-name" title={g.name}>
                          {g.name}
                        </span>
                        <span className="space-game-sub">
                          <span className="mono dim">{g.appId}</span>
                          {flags.onSystemDrive && (
                            <span className="space-tag warn" title={tr('pcui.space.tagSystemHint')}>
                              {tr('pcui.space.tagSystem')}
                            </span>
                          )}
                          {flags.alien && (
                            <span className="space-tag" title={tr('pcui.space.tagAlienHint')}>
                              {tr('pcui.space.tagAlien')}
                            </span>
                          )}
                        </span>
                      </div>
                      <span className="space-game-size">{g.sizeOnDiskBytes ? formatGb(g.sizeOnDiskBytes) : '—'}</span>
                      <span className="space-drive-chip" title={g.libraryPath}>
                        {driveOfPath(g.libraryPath)}
                      </span>
                      <div className="space-game-actions">
                        {isRunning ? (
                          <span className="space-running">
                            <LoaderCircle size={13} className="spin" /> {tr(running.kind === 'move' ? 'pcui.space.moving' : 'pcui.space.deleting')}
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn small"
                              disabled={!!blocked || !canMove}
                              title={blocked ?? (canMove ? tr('pcui.space.moveHint') : tr('pcui.space.noOtherLibrary'))}
                              onClick={() => setMoveFor(g)}
                            >
                              <ArrowRightLeft size={13} /> {tr('pcui.space.moveBtn')}
                            </button>
                            <button
                              type="button"
                              className="btn small danger"
                              disabled={!!blocked}
                              title={blocked ?? tr('pcui.space.deleteHint')}
                              aria-label={tr('pcui.space.deleteHint')}
                              onClick={() => setDeleteFor(g)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {running && <div className="dim space-progress-hint">{tr('pcui.space.progressHint')}</div>}
            </>
          )}
        </div>
      )}

      {moveFor && (
        <MoveDialog
          game={moveFor}
          libraries={libraries}
          disks={disks}
          alerts={alerts}
          tr={tr}
          onConfirm={(to) => void doMove(moveFor, to)}
          onClose={() => setMoveFor(null)}
        />
      )}
      {deleteFor && (
        <DeleteDialog
          game={deleteFor}
          disks={disks}
          alerts={alerts}
          isClubGame={clubAppIds.includes(deleteFor.appId)}
          tr={tr}
          onConfirm={() => void doDelete(deleteFor)}
          onClose={() => setDeleteFor(null)}
        />
      )}
    </section>
  );
}
