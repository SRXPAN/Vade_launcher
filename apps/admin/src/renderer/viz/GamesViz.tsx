/**
 * "Visual v2" games screen. A: pick a game and see on the hall plan where it is, where it is missing, where it sits
 * on another drive or would not fit, then preview what installing it on the missing PCs does (before -> after)
 * before the usual install dialog opens. B: heatmap game x PC (rows = games, columns = PCs grouped by zone).
 * Read-only: every action goes through GamesView's existing install / uninstall dialogs.
 */
import { ArrowRight, CircleCheck, Download, HardDrive, Trash2, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { diskLevel, type AlertSettings, type InstalledSteamGame, type PcRecord } from '@vade/protocol';
import { driveOfPath } from '../diskSpacePlan';
import { fmtBytes } from '../format';
import { useI18n, type I18nKey } from '../i18n';
import { HallLegend, HallMini, type HallPcLook, type HallTone } from './HallMini';
import {
  gameCoverage,
  hasGamesData,
  heatRows,
  heatSummary,
  isOnline,
  libraryOptions,
  planInstall,
  sameTarget,
  tightestSteamDrive,
  zoneGroups,
  type GamesByPc,
  type HeatCell,
  type InstallBlock,
  type InstallPcPlan,
  type InstallTarget,
  type PcCover,
  type RuntimesById,
  type VizGameRow,
} from './gamesPlan';
import './games.css';

type Alerts = Pick<AlertSettings, 'diskWarnGb' | 'diskCritGb'>;
type T = ReturnType<typeof useI18n>['t'];

const LEVEL_CLASS = { ok: 'ok', warn: 'warn', crit: 'err' } as const;
const usedPct = (free: number, total: number) => (total > 0 ? Math.min(100, Math.max(0, (1 - free / total) * 100)) : 0);

/** One line about a PC's state for the game (tooltips and the PC card). */
function coverText(c: PcCover, isClub: boolean, majority: string | null, t: T): string {
  const drive = c.drive ?? '?';
  switch (c.state) {
    case 'installed':
      return isClub ? t('gamesViz.stInstalled', { drive }) : t('gamesViz.stAlien', { drive });
    case 'otherDrive':
      return t('gamesViz.stOtherDrive', { drive, major: majority ?? '?' });
    case 'noSpace':
      return t('gamesViz.stNoSpace', { drive, free: fmtBytes(c.freeBytes ?? 0) });
    case 'missing':
    case 'absent':
      return c.drive && c.freeBytes != null
        ? `${t('gamesViz.stMissing')} · ${t('games.pcFreeSpace', { drive, free: fmtBytes(c.freeBytes) })}`
        : t('gamesViz.stMissing');
    case 'offline':
      return t('gamesViz.stOffline');
    default:
      return t('gamesViz.stUnknown');
  }
}

function coverLook(c: PcCover, isClub: boolean, title: string): HallPcLook {
  switch (c.state) {
    case 'installed':
      return { tone: isClub ? 'ok' : 'violet', title };
    case 'otherDrive':
      return { tone: 'warn', badge: c.drive, badgeTone: 'warn', title };
    case 'missing':
      return { tone: 'err', dashed: true, title };
    case 'noSpace':
      return { tone: 'err', dashed: true, badge: '!', badgeTone: 'err', title };
    case 'absent':
      return { tone: 'muted', dashed: true, title };
    case 'offline':
      return { tone: 'muted', dim: true, title };
    default:
      return { tone: 'muted', badge: '?', badgeTone: 'muted', title };
  }
}

/* ---------------- A: coverage on the hall plan ---------------- */

interface HallProps<R extends VizGameRow> {
  /** Game rows after GamesView's filters (zone, club / alien, search) */
  rows: R[];
  /** PCs of the chosen zone */
  pcs: PcRecord[];
  runtimes: RuntimesById;
  byPc: GamesByPc;
  alerts: Alerts;
  selectedAppId: number | null;
  onSelectGame: (appId: number) => void;
  busy: boolean;
  /** Open the existing install dialog with these PCs and this target preselected */
  onInstall: (row: R, pcIds: number[], target: InstallTarget) => void;
  /** Open the existing install dialog for one PC */
  onInstallOne: (row: R, pcId: number) => void;
  /** Existing "delete from this PC" confirmation */
  onUninstallOne: (pcId: number, game: InstalledSteamGame) => void;
  /** Existing "delete a non-club game everywhere" confirmation */
  onUninstallEverywhere: (row: R) => void;
}

export function GamesHallViz<R extends VizGameRow>(p: HallProps<R>) {
  const { t } = useI18n();
  const [pickedPc, setPickedPc] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const row = p.rows.find((r) => r.appId === p.selectedAppId) ?? p.rows[0];
  const cover = useMemo(() => (row ? gameCoverage(row, p.pcs, p.runtimes, p.byPc) : null), [row, p.pcs, p.runtimes, p.byPc]);
  const withData = useMemo(() => p.pcs.filter((pc) => hasGamesData(pc.id, p.runtimes, p.byPc)).length, [p.pcs, p.runtimes, p.byPc]);

  if (!row || !cover) return null;

  const looks: Record<number, HallPcLook> = {};
  for (const pc of p.pcs) {
    const c = cover.pcs[pc.id];
    looks[pc.id] = coverLook(c, row.isClub, `${t('common.pcNum', { id: pc.id })} — ${coverText(c, row.isClub, cover.majorityDrive, t)}`);
  }
  const legend: Array<{ tone: HallTone; label: string; dashed?: boolean }> = row.isClub
    ? [
        { tone: 'ok', label: t('gamesViz.legInstalled') },
        { tone: 'warn', label: t('gamesViz.legOtherDrive') },
        { tone: 'err', label: t('gamesViz.legMissing'), dashed: true },
        { tone: 'err', label: t('gamesViz.legNoSpace') },
        { tone: 'muted', label: t('gamesViz.legNoData') },
      ]
    : [
        { tone: 'violet', label: t('gamesViz.legAlien') },
        { tone: 'muted', label: t('gamesViz.legMissing'), dashed: true },
        { tone: 'muted', label: t('gamesViz.legNoData') },
      ];

  const clubRows = p.rows.filter((r) => r.isClub);
  const otherRows = p.rows.filter((r) => !r.isClub);
  const have = cover.counts.installed + cover.counts.otherDrive;
  const missing = cover.missingPcIds.length;
  const noData = cover.counts.offline + cover.counts.unknown;
  const totalBytes = [...row.installedOn.values()].reduce((s, g) => s + Math.max(0, g.sizeOnDiskBytes || 0), 0);
  const picked = pickedPc != null ? cover.pcs[pickedPc] : undefined;
  const pickedPcRec = picked ? p.pcs.find((x) => x.id === picked.pcId) : undefined;

  const gameButton = (r: R) => {
    const n = r.installedOn.size;
    const pct = withData > 0 ? Math.min(100, Math.round((n / withData) * 100)) : 0;
    const tone = !r.isClub ? 'violet' : n >= withData ? 'ok' : pct >= 70 ? 'warn' : 'err';
    return (
      <button
        key={r.appId}
        type="button"
        className={`gviz-game${r.appId === row.appId ? ' active' : ''}`}
        aria-pressed={r.appId === row.appId}
        onClick={() => {
          p.onSelectGame(r.appId);
          setPickedPc(null);
        }}
      >
        <span className="gviz-game-top">
          <span className="gviz-game-name" title={r.name}>
            {r.name}
          </span>
          <span className="gviz-game-count mono">
            {n}/{withData}
          </span>
        </span>
        <span className="gviz-bar">
          <i className={tone} style={{ width: `${pct}%` }} />
        </span>
      </button>
    );
  };

  return (
    <div className="gviz gviz-hall-layout">
      <aside className="viz-card gviz-games">
        <div className="viz-card-cap">{t('gamesViz.pickGame')}</div>
        {clubRows.length > 0 && <div className="gviz-games-head">{t('games.groupClub')}</div>}
        {clubRows.map(gameButton)}
        {otherRows.length > 0 && <div className="gviz-games-head">{t('games.groupAlien')}</div>}
        {otherRows.map(gameButton)}
      </aside>

      <section className="viz-card gviz-hall-card">
        <HallMini
          looks={looks}
          selected={pickedPc != null ? [pickedPc] : []}
          onPick={(id) => cover.pcs[id] && setPickedPc((cur) => (cur === id ? null : id))}
          maxHeight="64vh"
          ariaLabel={t('gamesViz.hallAria', { name: row.name })}
        />
        <HallLegend items={legend} />
      </section>

      <aside className="gviz-side">
        <div className="viz-card">
          <div className="gviz-title-row">
            <div className="viz-card-title">{row.name}</div>
            <span className={`viz-tag ${row.isClub ? 'ok' : 'gviz-violet'}`}>{row.isClub ? t('games.badgeClub') : t('games.badgeAlien')}</span>
          </div>
          <div className="gviz-meta">
            <span className="mono">AppID {row.appId}</span>
            <span>{cover.sizeBytes > 0 ? t('gamesViz.sizeEst', { size: fmtBytes(cover.sizeBytes) }) : t('gamesViz.sizeUnknown')}</span>
            {cover.majorityDrive && <span>{t('gamesViz.majorityDrive', { drive: cover.majorityDrive })}</span>}
          </div>
          <div className="gviz-stats">
            <div className={`gviz-stat ${row.isClub ? 'ok' : 'violet'}`}>
              <strong>{have}</strong>
              <span>{t('gamesViz.statHave')}</span>
            </div>
            {row.isClub ? (
              <>
                <div className="gviz-stat err">
                  <strong>{missing}</strong>
                  <span>{t('gamesViz.statMissing')}</span>
                </div>
                <div className="gviz-stat warn">
                  <strong>{cover.counts.otherDrive}</strong>
                  <span>{t('gamesViz.statOtherDrive')}</span>
                </div>
                {cover.counts.noSpace > 0 && (
                  <div className="gviz-stat err">
                    <strong>{cover.counts.noSpace}</strong>
                    <span>{t('gamesViz.statNoSpace')}</span>
                  </div>
                )}
              </>
            ) : (
              <div className="gviz-stat">
                <strong>{fmtBytes(totalBytes)}</strong>
                <span>{t('gamesViz.statTakes')}</span>
              </div>
            )}
            {noData > 0 && (
              <div className="gviz-stat muted">
                <strong>{noData}</strong>
                <span>{t('gamesViz.statNoData')}</span>
              </div>
            )}
          </div>
        </div>

        <div className="viz-card gviz-action">
          {withData === 0 ? (
            <span className="dim">{t('gamesViz.noData')}</span>
          ) : row.isClub ? (
            missing > 0 ? (
              <>
                <div className="gviz-chips">
                  <span className="dim">{t('games.missingOnLabel')}</span>
                  {cover.missingPcIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`gviz-pc-chip ${cover.pcs[id].state === 'noSpace' ? 'err' : ''}${pickedPc === id ? ' active' : ''}`}
                      onClick={() => setPickedPc(id)}
                    >
                      №{id}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn primary" disabled={p.busy} onClick={() => setPreview(true)}>
                  <Download size={15} /> {t('gamesViz.installN', { count: missing })}
                </button>
              </>
            ) : (
              <span className="s-ok gviz-allhave">
                <CircleCheck size={15} /> {t('gamesViz.allHave')}
              </span>
            )
          ) : row.installedOn.size > 0 ? (
            <>
              <span className="dim">{t('gamesViz.alienNote', { size: fmtBytes(totalBytes), count: row.installedOn.size })}</span>
              <button type="button" className="btn danger" disabled={p.busy} onClick={() => p.onUninstallEverywhere(row)}>
                <Trash2 size={14} /> {t('games.uninstallCountBtn', { count: row.installedOn.size })}
              </button>
            </>
          ) : (
            <span className="dim">{t('gamesViz.stMissing')}</span>
          )}
        </div>

        <div className="viz-card gviz-pc-card">
          {picked && pickedPcRec ? (
            <>
              <div className="gviz-title-row">
                <strong>{t('common.pcNum', { id: picked.pcId })}</strong>
                <span className="dim">{pickedPcRec.zone}</span>
                <span className="spacer" />
                <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={() => setPickedPc(null)}>
                  <X size={14} />
                </button>
              </div>
              <span>{coverText(picked, row.isClub, cover.majorityDrive, t)}</span>
              {p.runtimes[picked.pcId]?.status?.occupancy === 'occupied' && <span className="viz-tag warn">{t('gamesViz.blkOccupied')}</span>}
              {picked.game && (
                <span className="dim mono gviz-path" title={picked.game.libraryPath}>
                  {picked.game.libraryPath}
                  {picked.game.sizeOnDiskBytes > 0 ? ` · ${fmtBytes(picked.game.sizeOnDiskBytes)}` : ''}
                </span>
              )}
              <div className="viz-actions">
                {row.isClub && (picked.state === 'missing' || picked.state === 'noSpace') && (
                  <button type="button" className="btn" disabled={p.busy} onClick={() => p.onInstallOne(row, picked.pcId)}>
                    <Download size={14} /> {t('gamesViz.installHere')}
                  </button>
                )}
                {!row.isClub && picked.game && isOnline(p.runtimes[picked.pcId]) && (
                  <button type="button" className="btn danger" disabled={p.busy} onClick={() => picked.game && p.onUninstallOne(picked.pcId, picked.game)}>
                    <Trash2 size={14} /> {t('gamesViz.deleteHere')}
                  </button>
                )}
              </div>
            </>
          ) : (
            <span className="dim">{t('gamesViz.pcPickHint')}</span>
          )}
        </div>
      </aside>

      {preview && (
        <InstallPreview
          row={row}
          pcs={p.pcs}
          runtimes={p.runtimes}
          byPc={p.byPc}
          alerts={p.alerts}
          initialTarget={cover.target}
          busy={p.busy}
          onClose={() => setPreview(false)}
          onContinue={(ids, target) => {
            setPreview(false);
            p.onInstall(row, ids, target);
          }}
        />
      )}
    </div>
  );
}

/* ---------------- A: install preview (before -> after) ---------------- */

const BLOCK_KEY: Record<Exclude<InstallBlock, 'noSpace'>, I18nKey> = {
  offline: 'gamesViz.blkOffline',
  unknown: 'gamesViz.blkUnknown',
  busy: 'gamesViz.blkBusy',
  occupied: 'gamesViz.blkOccupied',
  noLibrary: 'gamesViz.blkNoLibrary',
};

function blockText(s: InstallPcPlan, neededBytes: number, t: T): string {
  if (s.block === 'noSpace') return t('gamesViz.blkNoSpace', { drive: s.drive ?? '?', free: fmtBytes(s.freeBefore ?? 0), need: fmtBytes(neededBytes) });
  return s.block ? t(BLOCK_KEY[s.block]) : '';
}

function InstallPreview<R extends VizGameRow>(props: {
  row: R;
  pcs: PcRecord[];
  runtimes: RuntimesById;
  byPc: GamesByPc;
  alerts: Alerts;
  initialTarget: InstallTarget;
  busy: boolean;
  onClose: () => void;
  onContinue: (pcIds: number[], target: InstallTarget) => void;
}) {
  const { row, pcs, runtimes, byPc, alerts, onClose } = props;
  const { t } = useI18n();
  const [target, setTarget] = useState<InstallTarget>(props.initialTarget);
  const plan = useMemo(() => planInstall(row, pcs, runtimes, byPc, target), [row, pcs, runtimes, byPc, target]);
  const options = useMemo(() => {
    const polled = pcs.filter((pc) => hasGamesData(pc.id, runtimes, byPc)).map((pc) => pc.id);
    return libraryOptions(row, polled, byPc);
  }, [row, pcs, runtimes, byPc]);
  const shownOptions = options.filter((o, i) => i < 6 || sameTarget(target, { kind: 'library', path: o.path }));

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const looks: Record<number, HallPcLook> = {};
  for (const pc of pcs) {
    const name = t('common.pcNum', { id: pc.id });
    if (row.installedOn.has(pc.id)) looks[pc.id] = { tone: 'ok', dim: true, title: `${name} — ${t('gamesViz.pvLegHas')}` };
  }
  for (const g of plan.gets) looks[g.pcId] = { tone: 'accent', badge: '+', badgeTone: 'accent', title: `${t('common.pcNum', { id: g.pcId })} — ${t('gamesViz.pvLegGets')}` };
  for (const s of plan.skipped) {
    const title = `${t('common.pcNum', { id: s.pcId })} — ${blockText(s, plan.neededBytes, t)}`;
    looks[s.pcId] = s.block === 'offline' || s.block === 'unknown' ? { tone: 'muted', dashed: true, title } : { tone: 'err', dashed: true, badge: '!', badgeTone: 'err', title };
  }

  const sizeKnown = plan.sizeBytes > 0;
  const risks: string[] = [];
  if (plan.gets.length === 0) risks.push(t('gamesViz.pvNothing'));
  if (plan.skipped.length > 0) risks.push(t('gamesViz.pvNoteSkipped'));
  if (sizeKnown) risks.push(t('gamesViz.pvNoteEstimate'));
  const risky = plan.gets.length === 0 || plan.skipped.length > 0;

  const freeChange = (g: InstallPcPlan) =>
    g.freeBefore !== null && g.freeAfter !== null ? (
      <span className="mono gviz-pv-free">
        {g.drive} {fmtBytes(g.freeBefore)} <ArrowRight size={11} /> <strong className={`gviz-t-${LEVEL_CLASS[diskLevel(g.freeAfter, alerts)]}`}>{fmtBytes(g.freeAfter)}</strong>
      </span>
    ) : (
      <span className="dim">{g.drive ?? ''}</span>
    );

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal gviz-pv-modal" role="dialog" aria-modal="true" aria-label={t('gamesViz.pvTitle', { name: row.name })}>
        <div className="modal-head">
          <Download size={18} color="var(--accent)" />
          <h3>{t('gamesViz.pvTitle', { name: row.name })}</h3>
          <span className="spacer" />
          <button className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body gviz gviz-pv">
          <div className="gviz-pv-target">
            <div className="viz-card-cap">{t('gamesViz.pvTarget')}</div>
            <div className="gviz-pv-targets" role="radiogroup" aria-label={t('gamesViz.pvTarget')}>
              {shownOptions.map((o) => {
                const active = sameTarget(target, { kind: 'library', path: o.path });
                return (
                  <button
                    key={o.path}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`viz-chip${active ? ' active' : ''}`}
                    title={o.path}
                    onClick={() => setTarget({ kind: 'library', path: o.path })}
                  >
                    <HardDrive size={13} />
                    <strong>{o.drive}</strong>
                    <span className="mono dim gviz-chip-path">{o.path}</span>
                    <span className="dim">{t('gamesViz.pvPcs', { count: o.pcCount })}</span>
                    {o.copies > 0 && <span className="viz-tag ok">{t('games.libMajorityBadge', { count: o.copies })}</span>}
                  </button>
                );
              })}
              <button
                type="button"
                role="radio"
                aria-checked={target.kind === 'auto'}
                className={`viz-chip${target.kind === 'auto' ? ' active' : ''}`}
                title={t('games.libAutoMaxFreeDesc')}
                onClick={() => setTarget({ kind: 'auto' })}
              >
                <HardDrive size={13} /> {t('gamesViz.pvTargetAuto')}
              </button>
            </div>
          </div>

          <div className="gviz-pv-grid">
            <div className="viz-card gviz-pv-hall">
              <HallMini looks={looks} maxHeight={330} ariaLabel={t('gamesViz.hallAria', { name: row.name })} />
              <HallLegend
                items={[
                  { tone: 'accent', label: t('gamesViz.pvLegGets') },
                  { tone: 'err', label: t('gamesViz.pvLegSkip'), dashed: true },
                  { tone: 'ok', label: t('gamesViz.pvLegHas') },
                  { tone: 'muted', label: t('gamesViz.legNoData'), dashed: true },
                ]}
              />
            </div>

            <div className="gviz-pv-facts">
              <div className="viz-card">
                <div className="viz-card-cap">{t('gamesViz.pvCoverage')}</div>
                <div className="viz-ba">
                  <div className="viz-ba-side">
                    <span className="viz-ba-cap">{t('gamesViz.pvNow')}</span>
                    <span className="viz-ba-value">
                      {plan.haveBefore}/{plan.total}
                    </span>
                  </div>
                  <ArrowRight size={20} className="viz-ba-arrow" />
                  <div className="viz-ba-side after">
                    <span className="viz-ba-cap">{t('gamesViz.pvAfter')}</span>
                    <span className="viz-ba-value">
                      {plan.haveAfter}/{plan.total} {plan.gets.length > 0 && <span className="viz-delta good">+{plan.gets.length}</span>}
                    </span>
                  </div>
                </div>
              </div>

              <div className="viz-card">
                <div className="viz-card-cap">{t('gamesViz.pvDownload')}</div>
                {sizeKnown ? (
                  <>
                    <div className="viz-card-title">≈ {fmtBytes(plan.downloadBytes)}</div>
                    <span className="dim">{t('gamesViz.pvDownloadCalc', { size: fmtBytes(plan.sizeBytes), count: plan.gets.length })}</span>
                  </>
                ) : (
                  <span className="dim">{t('gamesViz.pvDownloadUnknown')}</span>
                )}
              </div>

              <div className="viz-card">
                <div className="viz-card-cap">{t('gamesViz.pvDrives')}</div>
                {plan.drives.length === 0 && <span className="dim">—</span>}
                {plan.drives.map((d) => (
                  <div key={d.drive} className="gviz-drive">
                    <div className="gviz-drive-head">
                      <span className="gviz-drive-letter">{d.drive}</span>
                      <span className="dim">{t('gamesViz.pvPcs', { count: d.pcCount })}</span>
                      <span className="spacer" />
                      {d.tightest && (
                        <span className="mono">
                          {fmtBytes(d.tightest.freeBefore)} <ArrowRight size={11} />{' '}
                          <strong className={`gviz-t-${LEVEL_CLASS[diskLevel(d.tightest.freeAfter, alerts)]}`}>{fmtBytes(d.tightest.freeAfter)}</strong>
                        </span>
                      )}
                    </div>
                    {d.tightest ? (
                      <>
                        <div className={`gviz-space-bar ${LEVEL_CLASS[diskLevel(d.tightest.freeAfter, alerts)]}`}>
                          <i style={{ width: `${usedPct(d.tightest.freeAfter, d.tightest.totalBytes)}%` }} />
                          <b style={{ left: `${usedPct(d.tightest.freeBefore, d.tightest.totalBytes)}%` }} />
                        </div>
                        <span className="dim gviz-small">{t('gamesViz.pvTightest', { pc: d.tightest.pcId, total: fmtBytes(d.tightest.totalBytes) })}</span>
                      </>
                    ) : (
                      <span className="dim gviz-small">{t('gamesViz.pvNoDiskData')}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="gviz-pv-lists">
            <div className="viz-card">
              <div className="viz-card-cap">
                {t('gamesViz.pvGets')}: {plan.gets.length}
              </div>
              <div className="gviz-pv-list">
                {plan.gets.length === 0 && <span className="dim">—</span>}
                {plan.gets.map((g) => (
                  <div key={g.pcId} className="gviz-pv-row">
                    <strong>{t('common.pcNum', { id: g.pcId })}</strong>
                    <span className="mono dim gviz-path" title={g.library ?? ''}>
                      {g.library}
                    </span>
                    {freeChange(g)}
                  </div>
                ))}
              </div>
            </div>
            <div className="viz-card">
              <div className="viz-card-cap">
                {t('gamesViz.pvSkipped')}: {plan.skipped.length}
              </div>
              <div className="gviz-pv-list">
                {plan.skipped.length === 0 && <span className="dim">—</span>}
                {plan.skipped.map((s) => (
                  <div key={s.pcId} className="gviz-pv-row">
                    <strong>{t('common.pcNum', { id: s.pcId })}</strong>
                    <span className={s.block === 'offline' || s.block === 'unknown' ? 'dim' : 'gviz-t-err'}>{blockText(s, plan.neededBytes, t)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className={`viz-risk ${plan.gets.length === 0 ? 'err' : risky ? 'warn' : 'ok'}`}>
            <div className="viz-risk-title">
              {risky ? <TriangleAlert size={13} /> : <CircleCheck size={13} />} {risky ? t('gamesViz.pvAttention') : t('gamesViz.pvSafe')}
            </div>
            {risks.map((r) => (
              <span key={r}>{r}</span>
            ))}
            <span>{t('gamesViz.pvNoteNext')}</span>
          </div>
        </div>

        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={plan.gets.length === 0 || props.busy}
            onClick={() =>
              props.onContinue(
                plan.gets.map((g) => g.pcId),
                target,
              )
            }
          >
            {t('gamesViz.pvContinue', { count: plan.gets.length })}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- B: heatmap game x PC ---------------- */

const HEAT_LEGEND: Array<{ cell: HeatCell; tone: HallTone; key: I18nKey }> = [
  { cell: 'installed', tone: 'ok', key: 'gamesViz.legInstalled' },
  { cell: 'otherDrive', tone: 'warn', key: 'gamesViz.legOtherDrive' },
  { cell: 'missing', tone: 'err', key: 'gamesViz.legMissing' },
  { cell: 'alien', tone: 'violet', key: 'gamesViz.legAlien' },
  { cell: 'unknown', tone: 'muted', key: 'gamesViz.legNoData' },
];

interface HeatProps<R extends VizGameRow> {
  rows: R[];
  pcs: PcRecord[];
  runtimes: RuntimesById;
  byPc: GamesByPc;
  clubAppIds: number[];
  alerts: Alerts;
  selectedAppId: number | null;
  /** Row click: show this game on the plan (view A) */
  onOpenGame: (appId: number) => void;
}

export function GamesHeatViz<R extends VizGameRow>(p: HeatProps<R>) {
  const { t } = useI18n();
  const groups = useMemo(() => zoneGroups(p.pcs), [p.pcs]);
  const heat = useMemo(() => heatRows(p.rows, p.pcs, p.runtimes, p.byPc, p.clubAppIds), [p.rows, p.pcs, p.runtimes, p.byPc, p.clubAppIds]);
  const sum = useMemo(() => heatSummary(heat), [heat]);
  const pcIds = groups.flatMap((g) => g.pcIds);
  const zoneStart = new Set(groups.map((g) => g.pcIds[0]));
  const zoneOf = new Map(p.pcs.map((pc) => [pc.id, pc.zone]));

  const cellText = (row: R, cell: HeatCell, pcId: number, majority: string | null): string => {
    const g = row.installedOn.get(pcId);
    const drive = g ? driveOfPath(g.libraryPath) : '?';
    const size = g && g.sizeOnDiskBytes > 0 ? ` · ${fmtBytes(g.sizeOnDiskBytes)}` : '';
    switch (cell) {
      case 'installed':
        return t('gamesViz.stInstalled', { drive }) + size;
      case 'otherDrive':
        return t('gamesViz.stOtherDrive', { drive, major: majority ?? '?' }) + size;
      case 'alien':
        return t('gamesViz.stAlien', { drive }) + size;
      case 'missing':
      case 'absent':
        return t('gamesViz.stMissing');
      default:
        return isOnline(p.runtimes[pcId]) ? t('gamesViz.stUnknown') : t('gamesViz.stOffline');
    }
  };
  const openKey = (e: KeyboardEvent, appId: number) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      p.onOpenGame(appId);
    }
  };

  return (
    <div className="gviz gviz-heat-view">
      <div className="gviz-heat-top">
        <div className="gviz-heat-sum">
          <span className={`viz-tag ${sum.clubMissing > 0 ? 'err' : 'ok'}`}>{t('gamesViz.sumMissing', { count: sum.clubMissing })}</span>
          <span className={`viz-tag ${sum.otherDrive > 0 ? 'warn' : ''}`}>{t('gamesViz.sumOtherDrive', { count: sum.otherDrive })}</span>
          {sum.alienGames > 0 && <span className="viz-tag gviz-violet">{t('gamesViz.sumAlien', { count: sum.alienGames, size: fmtBytes(sum.alienBytes) })}</span>}
        </div>
        <span className="spacer" />
        <HallLegend items={HEAT_LEGEND.map((l) => ({ tone: l.tone, label: t(l.key), dashed: l.cell === 'missing' }))} />
      </div>
      <div className="dim gviz-small">{t('gamesViz.heatHint')}</div>

      <div className="gviz-heat-wrap">
        <table className="gviz-heat">
          <thead>
            <tr className="gviz-heat-zones">
              <th className="gviz-heat-corner" rowSpan={2}>
                {t('games.colGame')}
              </th>
              {groups.map((g) => (
                <th key={g.zone} colSpan={g.pcIds.length} className="gviz-heat-zone zs" title={g.zone}>
                  {g.zone}
                </th>
              ))}
              <th className="gviz-heat-have" rowSpan={2}>
                {t('gamesViz.heatHave')}
              </th>
            </tr>
            <tr className="gviz-heat-pcs">
              {pcIds.map((id) => (
                <th
                  key={id}
                  className={`${zoneStart.has(id) ? 'zs' : ''}${isOnline(p.runtimes[id]) ? '' : ' off'}`}
                  title={`${t('common.pcNum', { id })} · ${zoneOf.get(id) ?? ''}${isOnline(p.runtimes[id]) ? '' : ` · ${t('gamesViz.stOffline')}`}`}
                >
                  {id}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {heat.map((h) => (
              <tr
                key={h.row.appId}
                className={`${h.row.isClub ? '' : 'alien'}${h.row.appId === p.selectedAppId ? ' sel' : ''}`}
                tabIndex={0}
                title={t('gamesViz.heatRowHint', { name: h.row.name })}
                onClick={() => p.onOpenGame(h.row.appId)}
                onKeyDown={(e) => openKey(e, h.row.appId)}
              >
                <th className="gviz-heat-name">
                  <span className="gviz-heat-name-text">{h.row.name}</span>
                  {!h.row.isClub && <span className="viz-tag gviz-violet">{t('games.badgeAlien')}</span>}
                </th>
                {pcIds.map((id) => {
                  const cell = h.cells[id];
                  return (
                    <td
                      key={id}
                      className={`gviz-hc ${cell}${zoneStart.has(id) ? ' zs' : ''}`}
                      title={`${t('common.pcNum', { id })} · ${h.row.name}: ${cellText(h.row, cell, id, h.majorityDrive)}`}
                    >
                      <i />
                    </td>
                  );
                })}
                <td className="gviz-heat-have mono">
                  {h.have}/{h.withData}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th className="gviz-heat-name">{t('gamesViz.heatFree')}</th>
              {pcIds.map((id) => {
                const d = isOnline(p.runtimes[id]) ? tightestSteamDrive(p.byPc[id], p.runtimes[id]) : null;
                const level = d ? LEVEL_CLASS[diskLevel(d.freeBytes, p.alerts)] : '';
                return (
                  <td
                    key={id}
                    className={`gviz-hf${zoneStart.has(id) ? ' zs' : ''}`}
                    title={
                      d
                        ? `${t('common.pcNum', { id })} · ${t('gamesViz.heatFreeTitle', { drive: d.drive, free: fmtBytes(d.freeBytes), total: fmtBytes(d.totalBytes) })}`
                        : `${t('common.pcNum', { id })} · ${t('gamesViz.stUnknown')}`
                    }
                  >
                    {d && (
                      <span className={`gviz-hf-bar ${level}`}>
                        <i style={{ height: `${usedPct(d.freeBytes, d.totalBytes)}%` }} />
                      </span>
                    )}
                  </td>
                );
              })}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
