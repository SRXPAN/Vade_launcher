import { Check, Download, Grid3x3, HardDrive, LayoutGrid, List, LoaderCircle, Map as MapIcon, Plus, RefreshCw, Search, Star, Trash2, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppSettings, InstalledSteamGame, PcRecord, PcRuntime } from '@vade/protocol';
import type { PcGamesResult } from '../shared/api';
import { api, errorText } from './api';
import { fmtBytes, zonesOf } from './format';
import { useI18n } from './i18n';
import { ConfirmDialog, Modal, Segmented, useToast } from './ui';
import { GamesHallViz, GamesHeatViz } from './viz/GamesViz';
import type { InstallTarget } from './viz/gamesPlan';

interface Props {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  settings: AppSettings;
  onSettingsSaved: (s: AppSettings) => void;
}

type MatrixFilter = 'all' | 'club' | 'alien' | 'missing';
/** hall / heat: visual v2 (coverage on the hall plan, heatmap game x PC); list / matrix: the tables */
type ViewMode = 'hall' | 'heat' | 'list' | 'matrix';

interface GameRow {
  appId: number;
  name: string;
  isClub: boolean;
  installedOn: Map<number, InstalledSteamGame>;
  avgBytes: number;
  totalBytes: number;
  missingCount: number;
}

const AUTO_MAX_FREE = '__auto_max_free__';

function normLibKey(p: string): string {
  return p.replace(/[\\/]+$/, '').toLowerCase();
}

function driveOfPath(p: string): string {
  const m = /^([a-zA-Z]:)/.exec(p.trim());
  return m ? m[1].toUpperCase() : '';
}

function freeBytesForDrive(rt: PcRuntime | undefined, drive: string): number | null {
  const clean = drive.replace(/:$/, '').toUpperCase();
  if (!clean) return null;
  const hit = rt?.status?.disks?.find((d) => d.drive.replace(/:$/, '').toUpperCase() === clean);
  return hit ? hit.freeBytes : null;
}

export function GamesView({ pcs, runtimes, settings, onSettingsSaved }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const [viewMode, setViewMode] = useState<ViewMode>('hall');
  const [vizAppId, setVizAppId] = useState<number | null>(null);
  const [zone, setZone] = useState('all');
  const [filter, setFilter] = useState<MatrixFilter>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [byPc, setByPc] = useState<Record<number, PcGamesResult>>({});
  const [newClubId, setNewClubId] = useState('');
  const [confirmUninstall, setConfirmUninstall] = useState<{ pcId: number; game: InstalledSteamGame } | null>(null);
  const [bulkAlienRow, setBulkAlienRow] = useState<GameRow | null>(null);
  const [installModal, setInstallModal] = useState<{
    appId: number;
    name: string;
    avgBytes: number;
    selectedPcs: Set<number>;
    targetLibrary: string;
  } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const zones = useMemo(() => zonesOf(pcs), [pcs]);
  const visiblePcs = useMemo(
    () => pcs.filter((p) => zone === 'all' || p.zone === zone),
    [pcs, zone],
  );
  const onlinePcs = useMemo(
    () => visiblePcs.filter((p) => runtimes[p.id]?.link === 'online'),
    [visiblePcs, runtimes],
  );
  const polledOnlinePcs = useMemo(
    () => visiblePcs.filter((p) => runtimes[p.id]?.link === 'online' && byPc[p.id]?.ok),
    [visiblePcs, runtimes, byPc],
  );
  const polledCount = polledOnlinePcs.length;

  const refresh = useCallback(async () => {
    const ids = pcs.filter((p) => runtimes[p.id]?.link === 'online').map((p) => p.id);
    if (ids.length === 0) {
      setByPc({});
      return;
    }
    setLoading(true);
    try {
      const list = await api.listGames(ids);
      setByPc(Object.fromEntries(list.map((r) => [r.pcId, r])));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setLoading(false);
    }
  }, [pcs, runtimes, toast]);

  useEffect(() => {
    void refresh();
    // Load once when opening tab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clubSet = useMemo(() => new Set(settings.clubAppIds), [settings.clubAppIds]);

  const pcLibrariesOf = useCallback(
    (pcId: number): string[] => {
      const r = byPc[pcId];
      if (!r?.ok) return [];
      const seen = new Set<string>();
      const out: string[] = [];
      for (const raw of [...(r.libraries ?? []), ...r.games.map((g) => g.libraryPath)]) {
        const clean = raw.replace(/[\\/]+$/, '');
        if (!clean) continue;
        const k = normLibKey(clean);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(clean);
      }
      return out;
    },
    [byPc],
  );

  const pickBestAutoLibrary = useCallback(
    (pcId: number): string | undefined => {
      const libs = pcLibrariesOf(pcId);
      if (libs.length === 0) return undefined;
      let best = libs[0];
      let bestFree = -1;
      let bestNonC = -1;
      for (const lib of libs) {
        const drv = driveOfPath(lib);
        const free = drv ? (freeBytesForDrive(runtimes[pcId], drv) ?? -1) : -1;
        const nonC = drv && drv !== 'C:' ? 1 : 0;
        if (free > bestFree || (free === bestFree && nonC > bestNonC)) {
          best = lib;
          bestFree = free;
          bestNonC = nonC;
        }
      }
      return best;
    },
    [pcLibrariesOf, runtimes],
  );

  const rows = useMemo<GameRow[]>(() => {
    const map = new Map<number, { name: string; installedOn: Map<number, InstalledSteamGame> }>();
    for (const id of settings.clubAppIds) {
      map.set(id, { name: `App ${id}`, installedOn: new Map() });
    }
    for (const p of visiblePcs) {
      const r = byPc[p.id];
      if (!r?.ok) continue;
      for (const g of r.games) {
        let entry = map.get(g.appId);
        if (!entry) {
          entry = { name: g.name, installedOn: new Map() };
          map.set(g.appId, entry);
        } else if (entry.name.startsWith('App ') && g.name && !g.name.startsWith('App ')) {
          entry.name = g.name;
        }
        entry.installedOn.set(p.id, g);
      }
    }
    const out: GameRow[] = [];
    for (const [appId, data] of map) {
      const sizes = [...data.installedOn.values()].map((g) => g.sizeOnDiskBytes).filter((n) => n > 0);
      const totalBytes = sizes.reduce((a, b) => a + b, 0);
      const avgBytes = sizes.length ? Math.round(totalBytes / sizes.length) : 0;
      const isClub = clubSet.has(appId);
      const missingCount = isClub ? Math.max(0, polledCount - data.installedOn.size) : 0;
      out.push({ appId, name: data.name, isClub, installedOn: data.installedOn, avgBytes, totalBytes, missingCount });
    }
    return out.sort((a, b) => {
      if (a.isClub !== b.isClub) return a.isClub ? -1 : 1;
      if (a.isClub) {
        return b.missingCount - a.missingCount || a.name.localeCompare(b.name);
      }
      return b.installedOn.size - a.installedOn.size || b.totalBytes - a.totalBytes || a.name.localeCompare(b.name);
    });
  }, [settings.clubAppIds, visiblePcs, byPc, clubSet, polledCount]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      club: rows.filter((r) => r.isClub).length,
      alien: rows.filter((r) => !r.isClub).length,
      missing: rows.filter((r) => r.isClub && r.missingCount > 0).length,
    }),
    [rows],
  );

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'club' && !r.isClub) return false;
      if (filter === 'alien' && r.isClub) return false;
      if (filter === 'missing' && !(r.isClub && r.missingCount > 0)) return false;
      if (!q) return true;
      return r.name.toLowerCase().includes(q) || String(r.appId).includes(q);
    });
  }, [rows, filter, query]);

  const listSections = useMemo(() => {
    if (filter !== 'all') {
      return [{ key: filter, title: null as string | null, totalBytes: 0, rows: filteredRows }];
    }
    const clubRows = filteredRows.filter((r) => r.isClub);
    const alienRows = filteredRows.filter((r) => !r.isClub);
    const sections: Array<{ key: string; title: string | null; totalBytes: number; rows: GameRow[] }> = [];
    if (clubRows.length > 0) {
      sections.push({ key: 'club', title: t('games.groupClub'), totalBytes: 0, rows: clubRows });
    }
    if (alienRows.length > 0) {
      const alienBytes = alienRows.reduce((sum, r) => sum + r.totalBytes, 0);
      sections.push({ key: 'alien', title: t('games.groupAlien'), totalBytes: alienBytes, rows: alienRows });
    }
    return sections;
  }, [filter, filteredRows, t]);

  const toggleClubApp = async (appId: number) => {
    const next = structuredClone(settings);
    if (next.clubAppIds.includes(appId)) {
      next.clubAppIds = next.clubAppIds.filter((x) => x !== appId);
    } else {
      next.clubAppIds = [...next.clubAppIds, appId];
    }
    try {
      onSettingsSaved(await api.saveSettings(next));
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const addClubAppById = async () => {
    const id = Number(newClubId.trim());
    if (!Number.isInteger(id) || id <= 0) return;
    setNewClubId('');
    if (!settings.clubAppIds.includes(id)) {
      await toggleClubApp(id);
    }
  };

  const uninstallOne = async (pcId: number, g: InstalledSteamGame) => {
    setBusyKey(`un:${pcId}:${g.appId}`);
    try {
      const res = await api.uninstallGame(pcId, g.appId, g.libraryPath);
      toast(res.ok ? 'ok' : 'warn', `${t('common.pcNum', { id: pcId })}: ${res.message}`);
      await refresh();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusyKey(null);
    }
  };

  const uninstallAlienEverywhere = async (row: GameRow) => {
    const targets = [...row.installedOn.entries()];
    setBulkAlienRow(null);
    setBusyKey(`bulk-un:${row.appId}`);
    let ok = 0;
    let err = 0;
    for (const [pcId, g] of targets) {
      try {
        const res = await api.uninstallGame(pcId, g.appId, g.libraryPath);
        if (res.ok) ok++;
        else err++;
      } catch {
        err++;
      }
    }
    setBusyKey(null);
    toast(err ? 'warn' : 'ok', t('games.bulkUninstallDone', { name: row.name, ok, err }));
    await refresh();
  };

  const startInstallOnSelected = async () => {
    if (!installModal) return;
    const { appId, name, selectedPcs, targetLibrary } = installModal;
    const ids = [...selectedPcs];
    setInstallModal(null);
    setBusyKey(`in:${appId}`);
    let ok = 0;
    for (const pcId of ids) {
      try {
        const libToSend = targetLibrary === AUTO_MAX_FREE ? pickBestAutoLibrary(pcId) : targetLibrary;
        const res = await api.installGame(pcId, appId, libToSend);
        if (res.ok) ok++;
        else toast('error', `${t('common.pcNum', { id: pcId })} (${name}): ${res.message}`);
      } catch (e) {
        toast('error', `${t('common.pcNum', { id: pcId })} (${name}): ${errorText(e)}`);
      }
    }
    setBusyKey(null);
    if (ok > 0) toast('ok', t('games.installDone', { name, ok, total: ids.length }));
    await refresh();
  };

  /** `preset`: PCs and target library already chosen in the visual install preview */
  const openInstallModal = (row: GameRow, singlePcId?: number, preset?: { pcIds: number[]; target: InstallTarget }) => {
    const targets = preset
      ? new Set(preset.pcIds)
      : singlePcId != null
        ? new Set([singlePcId])
        : new Set(onlinePcs.filter((p) => !row.installedOn.has(p.id)).map((p) => p.id));

    // Collect candidate library paths and existing installs to preselect the safest target drive.
    const existingCounts = new Map<string, { path: string; count: number }>();
    for (const inst of row.installedOn.values()) {
      const clean = inst.libraryPath.replace(/[\\/]+$/, '');
      if (!clean) continue;
      const k = normLibKey(clean);
      const cur = existingCounts.get(k);
      if (cur) cur.count++;
      else existingCounts.set(k, { path: clean, count: 1 });
    }

    let defaultTarget = AUTO_MAX_FREE;
    if (existingCounts.size > 0) {
      defaultTarget = [...existingCounts.values()].sort((a, b) => b.count - a.count)[0].path;
    } else {
      const targetIds = targets.size > 0 ? [...targets] : onlinePcs.map((p) => p.id);
      const libStats = new Map<string, { path: string; count: number; minFree: number; nonC: number }>();
      for (const pcId of targetIds) {
        for (const lib of pcLibrariesOf(pcId)) {
          const k = normLibKey(lib);
          const drv = driveOfPath(lib);
          const free = drv ? (freeBytesForDrive(runtimes[pcId], drv) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
          const nonC = drv && drv !== 'C:' ? 1 : 0;
          const entry = libStats.get(k);
          if (!entry) libStats.set(k, { path: lib, count: 1, minFree: free, nonC });
          else {
            entry.count++;
            entry.minFree = Math.min(entry.minFree, free);
          }
        }
      }
      const candidates = [...libStats.values()].filter((x) => x.count === targetIds.length);
      const pool = candidates.length > 0 ? candidates : [];
      if (pool.length > 0) {
        pool.sort((a, b) => b.nonC - a.nonC || b.minFree - a.minFree);
        defaultTarget = pool[0].path;
      }
    }
    if (preset) defaultTarget = preset.target.kind === 'auto' ? AUTO_MAX_FREE : preset.target.path;

    setInstallModal({ appId: row.appId, name: row.name, avgBytes: row.avgBytes, selectedPcs: targets, targetLibrary: defaultTarget });
  };

  const renderListRow = (row: GameRow) => {
    const rowBusy = busyKey?.endsWith(`:${row.appId}`);
    const pct = polledCount > 0 ? Math.min(100, Math.round((row.installedOn.size / polledCount) * 100)) : 0;
    const installedEntries = [...row.installedOn.entries()].sort((a, b) => a[0] - b[0]);
    const missingPcs = row.isClub ? polledOnlinePcs.filter((p) => !row.installedOn.has(p.id)) : [];
    const drives = [...new Set([...row.installedOn.values()].map((g) => driveOfPath(g.libraryPath)).filter(Boolean))].sort();

    return (
      <div key={row.appId} className={`games-list-row ${row.isClub ? 'is-club' : 'is-alien'}`}>
        <div className="games-row-main">
          <button
            type="button"
            className={`icon-btn matrix-star ${row.isClub ? 'on' : ''}`}
            title={row.isClub ? t('games.unmarkClub') : t('games.markClub')}
            onClick={() => void toggleClubApp(row.appId)}
          >
            <Star size={13} fill={row.isClub ? 'currentColor' : 'none'} />
          </button>
          <div style={{ minWidth: 0 }}>
            <div className="games-row-title">
              <span className="games-row-name" title={row.name}>
                {row.name}
              </span>
              <span className={`games-pill ${row.isClub ? 'club' : 'alien'}`}>
                {row.isClub ? t('games.badgeClub') : t('games.badgeAlien')}
              </span>
            </div>
            <div className="matrix-game-meta mono" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span>AppID {row.appId}</span>
              {drives.length === 1 && (
                <span className="games-drive-pill">{t('games.driveBadge', { drive: drives[0] })}</span>
              )}
              {drives.length > 1 && (
                <span className="games-drive-pill mixed">{t('games.drivesMixedBadge', { drives: drives.join(', ') })}</span>
              )}
            </div>
          </div>
        </div>

        <div className="games-cov">
          <div className="games-cov-top mono">
            <span>
              {row.installedOn.size}/{polledCount}
            </span>
            <span className="dim">{row.avgBytes > 0 ? fmtBytes(row.avgBytes) : '—'}</span>
          </div>
          <div className="games-bar">
            <div
              className={`games-bar-fill ${row.isClub && row.missingCount === 0 ? 'ok' : 'warn'}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          {row.installedOn.size > 1 && row.totalBytes > 0 && (
            <div className="matrix-game-meta mono">Σ {fmtBytes(row.totalBytes)}</div>
          )}
        </div>

        <div className="games-pcs-col">
          {!row.isClub ? (
            installedEntries.length > 0 ? (
              installedEntries.map(([pcId, inst]) => (
                <button
                  key={pcId}
                  type="button"
                  className="pc-chip alien"
                  disabled={!!busyKey}
                  title={`${inst.name} (${fmtBytes(inst.sizeOnDiskBytes)}) — ${inst.libraryPath}`}
                  onClick={() => setConfirmUninstall({ pcId, game: inst })}
                >
                  <span>№{pcId}</span>
                  {inst.sizeOnDiskBytes > 0 && <span className="pc-chip-size">{fmtBytes(inst.sizeOnDiskBytes)}</span>}
                  <X size={11} className="pc-chip-x" />
                </button>
              ))
            ) : (
              <span className="dim">—</span>
            )
          ) : polledCount === 0 ? (
            <span className="dim">—</span>
          ) : row.missingCount === 0 ? (
            <span className="pc-chip ok">
              <Check size={12} /> {t('games.allPcsInstalled', { count: row.installedOn.size })}
            </span>
          ) : (
            <>
              <span className="games-chip-label">{t('games.missingOnLabel')}</span>
              {missingPcs.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="pc-chip missing"
                  disabled={!!busyKey}
                  title={t('games.installMissingBtn')}
                  onClick={() => openInstallModal(row, p.id)}
                >
                  №{p.id}
                </button>
              ))}
              {row.installedOn.size > 0 && (
                <span className="pc-chip ok subtle">
                  <Check size={11} /> {row.installedOn.size}/{polledCount}
                </span>
              )}
            </>
          )}
        </div>

        <div className="games-actions-col">
          {!row.isClub && row.installedOn.size > 0 && (
            <button
              type="button"
              className="btn small danger"
              disabled={!!busyKey}
              title={t('games.uninstallBtn')}
              onClick={() => setBulkAlienRow(row)}
            >
              {rowBusy ? <LoaderCircle size={13} className="spin" /> : <Trash2 size={13} />}
              {t('games.uninstallCountBtn', { count: row.installedOn.size })}
            </button>
          )}
          {row.isClub && row.missingCount > 0 && (
            <button
              type="button"
              className="btn small"
              disabled={!!busyKey}
              title={t('games.installMissingBtn')}
              onClick={() => openInstallModal(row)}
            >
              {rowBusy ? <LoaderCircle size={13} className="spin" /> : <Download size={13} />}
              {t('games.installCountBtn', { count: row.missingCount })}
            </button>
          )}
          {row.isClub && row.missingCount === 0 && polledCount > 0 && (
            <span className="games-ok-mark" title={t('games.allPcsInstalled', { count: row.installedOn.size })}>
              <Check size={14} /> OK
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="games-view">
      <div className="toolbar">
        <div className="toolbar-row">
          <Segmented<ViewMode>
            value={viewMode}
            onChange={setViewMode}
            options={[
              {
                value: 'hall',
                label: (
                  <span className="seg-icon">
                    <MapIcon size={14} /> {t('gamesViz.viewHall')}
                  </span>
                ),
              },
              {
                value: 'heat',
                label: (
                  <span className="seg-icon">
                    <LayoutGrid size={14} /> {t('gamesViz.viewHeat')}
                  </span>
                ),
              },
              {
                value: 'list',
                label: (
                  <span className="seg-icon">
                    <List size={14} /> {t('games.viewList')}
                  </span>
                ),
              },
              {
                value: 'matrix',
                label: (
                  <span className="seg-icon">
                    <Grid3x3 size={14} /> {t('games.viewMatrix')}
                  </span>
                ),
              },
            ]}
          />
          <Segmented
            value={zone}
            onChange={setZone}
            options={[
              { value: 'all', label: `${t('pcs.all')} (${pcs.length})` },
              ...zones.map((z) => ({ value: z, label: `${z} (${pcs.filter((p) => p.zone === z).length})` })),
            ]}
          />
          <Segmented<MatrixFilter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('games.filterAll', { count: counts.all }) },
              { value: 'club', label: t('games.filterClub', { count: counts.club }) },
              { value: 'alien', label: t('games.filterAlien', { count: counts.alien }) },
              { value: 'missing', label: t('games.filterMissing', { count: counts.missing }) },
            ]}
          />
          <div className="search">
            <Search size={14} />
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('games.search')} />
          </div>
          <span className="spacer" />
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input mono"
              style={{ width: 162 }}
              value={newClubId}
              placeholder={t('games.addClubPlaceholder')}
              onChange={(e) => setNewClubId(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addClubAppById()}
            />
            <button type="button" className="btn small" onClick={() => void addClubAppById()}>
              <Plus size={14} /> {t('games.addClubBtn')}
            </button>
          </div>
          <button type="button" className="btn primary small" disabled={loading || onlinePcs.length === 0} onClick={() => void refresh()}>
            {loading ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
            {t('common.refresh')}
          </button>
        </div>
      </div>

      <div className="games-body">
        {onlinePcs.length === 0 ? (
          <div className="empty" style={{ padding: '32px 12px' }}>
            {t('games.noOnlinePcs')}
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="empty" style={{ padding: '32px 12px' }}>
            {t('games.empty')}
          </div>
        ) : viewMode === 'hall' ? (
          <GamesHallViz
            rows={filteredRows}
            pcs={visiblePcs}
            runtimes={runtimes}
            byPc={byPc}
            alerts={settings.alerts}
            selectedAppId={vizAppId}
            onSelectGame={setVizAppId}
            busy={!!busyKey}
            onInstall={(row, pcIds, target) => openInstallModal(row, undefined, { pcIds, target })}
            onInstallOne={(row, pcId) => openInstallModal(row, pcId)}
            onUninstallOne={(pcId, game) => setConfirmUninstall({ pcId, game })}
            onUninstallEverywhere={(row) => setBulkAlienRow(row)}
          />
        ) : viewMode === 'heat' ? (
          <GamesHeatViz
            rows={filteredRows}
            pcs={visiblePcs}
            runtimes={runtimes}
            byPc={byPc}
            clubAppIds={settings.clubAppIds}
            alerts={settings.alerts}
            selectedAppId={vizAppId}
            onOpenGame={(appId) => {
              setVizAppId(appId);
              setViewMode('hall');
            }}
          />
        ) : viewMode === 'list' ? (
          listSections.map((sec) => (
            <div key={sec.key} className="games-group">
              {sec.title && (
                <div className="games-group-head">
                  <span>{sec.title}</span>
                  <span className="games-group-count mono">{sec.rows.length}</span>
                  {sec.totalBytes > 0 && <span className="games-group-bytes mono">Σ {fmtBytes(sec.totalBytes)}</span>}
                </div>
              )}
              <div className="games-list">
                <div className="games-list-head">
                  <span>{t('games.colGame')}</span>
                  <span>
                    {t('games.colCoverage')} · {t('games.colSize')}
                  </span>
                  <span>{t('games.colPcs')}</span>
                  <span style={{ textAlign: 'right' }}>{t('games.colActions')}</span>
                </div>
                {sec.rows.map(renderListRow)}
              </div>
            </div>
          ))
        ) : (
          <div className="matrix-wrap">
            <table className="matrix-table">
              <thead>
                <tr>
                  <th className="matrix-sticky">{t('games.colGame')}</th>
                  <th>{t('games.colCoverage')}</th>
                  <th>{t('games.colSize')}</th>
                  <th>{t('games.colActions')}</th>
                  {visiblePcs.map((p) => {
                    const isOnline = runtimes[p.id]?.link === 'online';
                    return (
                      <th key={p.id} className={`matrix-pc-head ${isOnline ? '' : 'dim'}`} title={`${p.zone} · ${p.ip}`}>
                        №{p.id}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => {
                  const rowBusy = busyKey?.endsWith(`:${row.appId}`);
                  return (
                    <tr key={row.appId} className={row.isClub ? '' : 'matrix-row-alien'}>
                      <td className="matrix-sticky">
                        <div className="matrix-game-cell">
                          <button
                            type="button"
                            className={`icon-btn matrix-star ${row.isClub ? 'on' : ''}`}
                            title={row.isClub ? t('games.unmarkClub') : t('games.markClub')}
                            onClick={() => void toggleClubApp(row.appId)}
                          >
                            <Star size={13} fill={row.isClub ? 'currentColor' : 'none'} />
                          </button>
                          <div style={{ minWidth: 0 }}>
                            <div className="matrix-game-name">{row.name}</div>
                            <div className="matrix-game-meta mono">
                              AppID {row.appId} ·{' '}
                              <span className={row.isClub ? 's-ok' : 's-warn'}>{row.isClub ? t('games.badgeClub') : t('games.badgeAlien')}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="mono">
                        {row.installedOn.size}/{polledCount}
                      </td>
                      <td className="mono dim">{row.avgBytes > 0 ? fmtBytes(row.avgBytes) : '—'}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {!row.isClub && row.installedOn.size > 0 && (
                            <button
                              type="button"
                              className="btn small danger"
                              disabled={!!busyKey}
                              title={t('games.uninstallBtn')}
                              onClick={() => setBulkAlienRow(row)}
                            >
                              {rowBusy ? <LoaderCircle size={13} className="spin" /> : <Trash2 size={13} />}
                            </button>
                          )}
                          {row.isClub && row.missingCount > 0 && (
                            <button
                              type="button"
                              className="btn small"
                              disabled={!!busyKey}
                              title={t('games.installMissingBtn')}
                              onClick={() => openInstallModal(row)}
                            >
                              {rowBusy ? <LoaderCircle size={13} className="spin" /> : <Download size={13} />}
                            </button>
                          )}
                        </div>
                      </td>
                      {visiblePcs.map((p) => {
                        const r = byPc[p.id];
                        const isOnline = runtimes[p.id]?.link === 'online';
                        if (!isOnline || !r?.ok) {
                          return (
                            <td key={p.id} className="matrix-cell dim">
                              ·
                            </td>
                          );
                        }
                        const inst = row.installedOn.get(p.id);
                        if (inst) {
                          if (!row.isClub) {
                            return (
                              <td
                                key={p.id}
                                className="matrix-cell alien"
                                title={`${inst.name} (${fmtBytes(inst.sizeOnDiskBytes)}) — ${inst.libraryPath}`}
                                onClick={() => setConfirmUninstall({ pcId: p.id, game: inst })}
                              >
                                {inst.sizeOnDiskBytes > 0 ? fmtBytes(inst.sizeOnDiskBytes) : '✓'}
                              </td>
                            );
                          }
                          return (
                            <td key={p.id} className="matrix-cell ok" title={inst.libraryPath}>
                              ✓
                            </td>
                          );
                        }
                        if (row.isClub) {
                          return (
                            <td
                              key={p.id}
                              className="matrix-cell missing"
                              title={t('games.installMissingBtn')}
                              onClick={() => openInstallModal(row, p.id)}
                            >
                              —
                            </td>
                          );
                        }
                        return <td key={p.id} className="matrix-cell" />;
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmUninstall && (
        <ConfirmDialog
          title={t('games.uninstallOne', { pcId: confirmUninstall.pcId })}
          text={t('games.uninstallConfirm', {
            name: confirmUninstall.game.name,
            appId: confirmUninstall.game.appId,
            lib: confirmUninstall.game.libraryPath,
            pcId: confirmUninstall.pcId,
          })}
          confirmLabel={t('common.delete')}
          danger
          onConfirm={() => void uninstallOne(confirmUninstall.pcId, confirmUninstall.game)}
          onClose={() => setConfirmUninstall(null)}
        />
      )}

      {bulkAlienRow && (
        <ConfirmDialog
          title={`${t('games.uninstallBtn')}: ${bulkAlienRow.name}`}
          text={t('games.bulkUninstallConfirm', { name: bulkAlienRow.name, appId: bulkAlienRow.appId, count: bulkAlienRow.installedOn.size })}
          confirmLabel={t('common.delete')}
          danger
          onConfirm={() => void uninstallAlienEverywhere(bulkAlienRow)}
          onClose={() => setBulkAlienRow(null)}
        />
      )}

      {installModal && (() => {
        const libMap = new Map<
          string,
          { path: string; normKey: string; drive: string; haveCount: number; freeValues: number[]; installedHereCount: number }
        >();
        for (const p of onlinePcs) {
          const libs = pcLibrariesOf(p.id);
          const existing = byPc[p.id]?.games.find((g) => g.appId === installModal.appId);
          for (const lib of libs) {
            const k = normLibKey(lib);
            const drv = driveOfPath(lib);
            const free = drv ? freeBytesForDrive(runtimes[p.id], drv) : null;
            let entry = libMap.get(k);
            if (!entry) {
              entry = { path: lib, normKey: k, drive: drv || '?', haveCount: 0, freeValues: [], installedHereCount: 0 };
              libMap.set(k, entry);
            }
            entry.haveCount++;
            if (free !== null) entry.freeValues.push(free);
            if (existing && normLibKey(existing.libraryPath) === k) entry.installedHereCount++;
          }
        }
        const libOptions = [...libMap.values()].sort((a, b) => {
          if (b.installedHereCount !== a.installedHereCount) return b.installedHereCount - a.installedHereCount;
          const aNonC = a.drive !== 'C:' ? 1 : 0;
          const bNonC = b.drive !== 'C:' ? 1 : 0;
          if (bNonC !== aNonC) return bNonC - aNonC;
          if (b.haveCount !== a.haveCount) return b.haveCount - a.haveCount;
          const aMin = a.freeValues.length ? Math.min(...a.freeValues) : -1;
          const bMin = b.freeValues.length ? Math.min(...b.freeValues) : -1;
          return bMin - aMin;
        });

        const neededBytes = installModal.avgBytes > 0 ? installModal.avgBytes + 5 * 1024 ** 3 : 10 * 1024 ** 3;
        const pcRows = onlinePcs.map((p) => {
          const checked = installModal.selectedPcs.has(p.id);
          const pcLibs = pcLibrariesOf(p.id);
          const targetKey = normLibKey(installModal.targetLibrary);
          const resolvedLib =
            installModal.targetLibrary === AUTO_MAX_FREE
              ? pickBestAutoLibrary(p.id)
              : pcLibs.length === 0
                ? installModal.targetLibrary
                : pcLibs.find((l) => normLibKey(l) === targetKey);
          const missingLib = installModal.targetLibrary !== AUTO_MAX_FREE && pcLibs.length > 0 && !resolvedLib;
          const existing = byPc[p.id]?.games.find((g) => g.appId === installModal.appId);
          const otherDriveConflict = Boolean(
            existing && resolvedLib && normLibKey(existing.libraryPath) !== normLibKey(resolvedLib),
          );
          const alreadyOnDrive = Boolean(existing && (!resolvedLib || normLibKey(existing.libraryPath) === normLibKey(resolvedLib)));
          const targetDrive = resolvedLib ? driveOfPath(resolvedLib) : driveOfPath(installModal.targetLibrary);
          const freeBytes = targetDrive ? freeBytesForDrive(runtimes[p.id], targetDrive) : null;
          const lowSpace = !existing && freeBytes !== null && freeBytes < neededBytes;
          return {
            p,
            checked,
            resolvedLib,
            missingLib,
            existing,
            otherDriveConflict,
            alreadyOnDrive,
            targetDrive,
            freeBytes,
            lowSpace,
          };
        });
        const blockedSelectedCount = pcRows.filter((r) => r.checked && (r.missingLib || r.otherDriveConflict)).length;
        const topRecommendedKey = libOptions.length > 0 ? libOptions[0].normKey : '';

        return (
        <Modal
          wide
          title={t('games.installModalTitle', { name: installModal.name, appId: installModal.appId })}
          icon={<Download size={18} color="var(--accent)" />}
          onClose={() => setInstallModal(null)}
          footer={
            <>
              <button className="btn" onClick={() => setInstallModal(null)}>
                {t('common.cancel')}
              </button>
              <button
                className="btn primary"
                disabled={installModal.selectedPcs.size === 0 || blockedSelectedCount > 0}
                onClick={() => void startInstallOnSelected()}
              >
                {t('games.installStart', { count: installModal.selectedPcs.size })}
              </button>
            </>
          }
        >
          <div className="games-lib-picker">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <strong style={{ fontSize: 13 }}>{t('games.targetLibraryLabel')}</strong>
              <span className="hint" style={{ margin: 0 }}>{t('games.targetLibraryHint')}</span>
            </div>

            <div className="games-lib-list">
              {libOptions.map((opt) => {
                const selected = normLibKey(installModal.targetLibrary) === opt.normKey;
                const minFree = opt.freeValues.length ? Math.min(...opt.freeValues) : null;
                const maxFree = opt.freeValues.length ? Math.max(...opt.freeValues) : null;
                const freeText =
                  minFree === null || maxFree === null
                    ? null
                    : maxFree - minFree < 2 * 1024 ** 3
                      ? t('games.libFreeSingle', { val: fmtBytes(minFree) })
                      : t('games.libFreeRange', { min: fmtBytes(minFree), max: fmtBytes(maxFree) });
                return (
                  <label key={opt.normKey} className={`games-lib-opt${selected ? ' active' : ''}`}>
                    <input
                      type="radio"
                      name="targetLibrary"
                      checked={selected}
                      onChange={() => setInstallModal({ ...installModal, targetLibrary: opt.path })}
                    />
                    <span className="games-lib-drive mono">
                      <HardDrive size={13} /> {opt.drive}
                    </span>
                    <span className="games-lib-path mono">{opt.path}</span>
                    <span className="games-lib-meta">
                      <span className="pill">{t('games.libCoverage', { have: opt.haveCount, total: onlinePcs.length })}</span>
                      {freeText && <span className="pill mono">{freeText}</span>}
                      {opt.installedHereCount > 0 ? (
                        <span className="pill" style={{ color: 'var(--ok)' }}>
                          {t('games.libMajorityBadge', { count: opt.installedHereCount })}
                        </span>
                      ) : opt.normKey === topRecommendedKey ? (
                        <span className="pill" style={{ color: 'var(--accent)' }}>
                          {t('games.libRecommendedBadge')}
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}

              <label className={`games-lib-opt${installModal.targetLibrary === AUTO_MAX_FREE ? ' active' : ''}`}>
                <input
                  type="radio"
                  name="targetLibrary"
                  checked={installModal.targetLibrary === AUTO_MAX_FREE}
                  onChange={() => setInstallModal({ ...installModal, targetLibrary: AUTO_MAX_FREE })}
                />
                <span className="games-lib-drive">
                  <HardDrive size={13} />
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                  <strong style={{ fontSize: 12.5 }}>{t('games.libAutoMaxFree')}</strong>
                  <span className="dim" style={{ fontSize: 11.5 }}>{t('games.libAutoMaxFreeDesc')}</span>
                </div>
              </label>
            </div>
          </div>

          {blockedSelectedCount > 0 && (
            <div className="notice warn" style={{ marginTop: 10, marginBottom: 10 }}>
              <TriangleAlert size={16} />
              <span>{t('games.installBlockedWarn')}</span>
            </div>
          )}

          <div className="games-pc-install-list">
            {pcRows.map((row) => {
              const hasWarn = row.missingLib || row.otherDriveConflict || row.lowSpace;
              const existingDrive = row.existing ? driveOfPath(row.existing.libraryPath) || row.existing.libraryPath : '';
              return (
                <label key={row.p.id} className={`games-pc-install-row${row.checked && hasWarn ? ' has-warn' : ''}`}>
                  <input
                    type="checkbox"
                    checked={row.checked}
                    onChange={(e) => {
                      const next = new Set(installModal.selectedPcs);
                      if (e.target.checked) next.add(row.p.id);
                      else next.delete(row.p.id);
                      setInstallModal({ ...installModal, selectedPcs: next });
                    }}
                  />
                  <strong>{t('common.pcNum', { id: row.p.id })}</strong>
                  <span className="dim">({row.p.zone})</span>
                  {row.freeBytes !== null && row.targetDrive && (
                    <span className="pill mono">{t('games.pcFreeSpace', { drive: row.targetDrive, free: fmtBytes(row.freeBytes) })}</span>
                  )}
                  <span className="spacer" />
                  {row.missingLib ? (
                    <span className="pill" style={{ color: 'var(--err)' }}>{t('games.pcNoLibraryWarn')}</span>
                  ) : row.otherDriveConflict ? (
                    <span className="pill" style={{ color: 'var(--err)' }}>
                      {t('games.pcOtherDriveWarn', { drive: existingDrive })}
                    </span>
                  ) : row.alreadyOnDrive ? (
                    <span className="dim">
                      {existingDrive ? t('games.pcAlreadyOnDrive', { drive: existingDrive }) : t('games.alreadyInstalled')}
                    </span>
                  ) : row.lowSpace ? (
                    <span className="pill" style={{ color: 'var(--warn)' }}>
                      {t('games.pcLowSpaceWarn', { need: fmtBytes(neededBytes) })}
                    </span>
                  ) : (
                    <span className="s-warn">{t('games.missingLabel')}</span>
                  )}
                </label>
              );
            })}
          </div>
        </Modal>
        );
      })()}
    </div>
  );
}
