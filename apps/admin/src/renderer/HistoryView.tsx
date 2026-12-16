import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronRight,
  History,
  List,
  Monitor,
  Search,
  Shield,
  Unlock,
  User,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AdminRole, AuditAction, AuditEntry, JobHistoryEntry, PcRecord } from '@vade/protocol';
import { api } from './api';
import { fmtDateTime, zonesOf } from './format';
import { useI18n } from './i18n';
import { Segmented } from './ui';
import { HistoryViz } from './viz/HistoryViz';

interface Props {
  pcs: PcRecord[];
}

type HistoryTab = 'jobs' | 'pcs' | 'audit';
type JobsLayout = 'flat' | 'days';
type ModeFilter = 'all' | 'scheduled' | 'manual' | 'test';
type StatusFilter = 'all' | 'ok' | 'errors' | 'cancelled';
type PcSort = 'errors' | 'duration' | 'pc' | 'updated';
type AuditGroup = 'all' | 'power' | 'maintenance' | 'repair' | 'diag' | 'deploy' | 'config' | 'shift' | 'role';
type RoleFilter = 'all' | AdminRole;

const AUDIT_ACTION_GROUP: Record<string, Exclude<AuditGroup, 'all'>> = {
  'pc.wol': 'power',
  'pc.shutdown': 'power',
  'pc.restart': 'power',
  'pc.sleep': 'power',
  'pc.hibernate': 'power',
  'pc.cancel_power': 'power',
  'pc.maintenance': 'maintenance',
  'pc.maintenance_cancel': 'maintenance',
  'pc.clean': 'maintenance',
  'pc.sync_time': 'maintenance',
  'pc.steam_login': 'maintenance',
  'queue.start': 'maintenance',
  'queue.cancel': 'maintenance',
  'games.install': 'maintenance',
  'games.uninstall': 'maintenance',
  'games.move': 'maintenance',
  'pc.repair_set': 'repair',
  'pc.repair_clear': 'repair',
  'pc.note_set': 'repair',
  'diag.kill': 'diag',
  'diag.restart_explorer': 'diag',
  'diag.screenshot': 'diag',
  'diag.notify': 'diag',
  'diag.restore_hz': 'diag',
  'diag.restart_launcher': 'diag',
  'deploy.exec': 'deploy',
  'deploy.file': 'deploy',
  'agent.update': 'deploy',
  'pc.save': 'config',
  'pc.delete': 'config',
  'settings.save': 'config',
  'settings.regen_key': 'config',
  'settings.pin_change': 'config',
  'map.save': 'config',
  'map.publish': 'config',
  'backup.export': 'config',
  'backup.import': 'config',
  'tv.save': 'config',
  'tv.video_import': 'config',
  'tv.publish': 'config',
  'tv.server_toggle': 'config',
  'tv.server_restart': 'config',
  'site.content_save': 'config',
  'tv.screen_command': 'config',
  'tv.force_scene': 'config',
  'site.content_publish': 'config',
  'site.content_rollback': 'config',
  'media.upload': 'config',
  'media.delete': 'config',
  'display.open': 'power',
  'display.reload': 'power',
  'display.power': 'power',
  'rules.save': 'config',
  'rules.trigger': 'shift',
  'rules.kill_switch': 'config',
  'rules.dry_run_toggle': 'config',
  'shift.open': 'shift',
  'shift.close': 'shift',
  'role.unlock': 'role',
  'role.lock': 'role',
};

const AUDIT_ACTION_KEY: Record<string, string> = {
  'pc.wol': 'audit.action.pc.wol',
  'pc.shutdown': 'audit.action.pc.shutdown',
  'pc.restart': 'audit.action.pc.restart',
  'pc.sleep': 'audit.action.pc.sleep',
  'pc.hibernate': 'audit.action.pc.hibernate',
  'pc.cancel_power': 'audit.action.pc.cancel_power',
  'pc.maintenance': 'audit.action.pc.maintenance',
  'pc.maintenance_cancel': 'audit.action.pc.maintenance_cancel',
  'pc.clean': 'audit.action.pc.clean',
  'pc.sync_time': 'audit.action.pc.sync_time',
  'pc.steam_login': 'audit.action.pc.steam_login',
  'pc.save': 'audit.action.pc.save',
  'pc.delete': 'audit.action.pc.delete',
  'pc.repair_set': 'audit.action.pc.repair_set',
  'pc.repair_clear': 'audit.action.pc.repair_clear',
  'pc.note_set': 'audit.action.pc.note_set',
  'diag.kill': 'audit.action.diag.kill',
  'diag.restart_explorer': 'audit.action.diag.restart_explorer',
  'diag.screenshot': 'audit.action.diag.screenshot',
  'diag.notify': 'audit.action.diag.notify',
  'diag.restore_hz': 'audit.action.diag.restore_hz',
  'diag.restart_launcher': 'audit.action.diag.restart_launcher',
  'deploy.exec': 'audit.action.deploy.exec',
  'deploy.file': 'audit.action.deploy.file',
  'agent.update': 'audit.action.agent.update',
  'queue.start': 'audit.action.queue.start',
  'queue.cancel': 'audit.action.queue.cancel',
  'settings.save': 'audit.action.settings.save',
  'settings.regen_key': 'audit.action.settings.regen_key',
  'settings.pin_change': 'audit.action.settings.pin_change',
  'map.save': 'audit.action.map.save',
  'map.publish': 'audit.action.map.publish',
  'backup.export': 'audit.action.backup.export',
  'backup.import': 'audit.action.backup.import',
  'shift.open': 'audit.action.shift.open',
  'shift.close': 'audit.action.shift.close',
  'role.unlock': 'audit.action.role.unlock',
  'role.lock': 'audit.action.role.lock',
  'games.install': 'audit.action.games.install',
  'games.uninstall': 'audit.action.games.uninstall',
  'games.move': 'audit.action.games.move',
  'tv.save': 'audit.action.tv.save',
  'tv.video_import': 'audit.action.tv.video_import',
  'tv.publish': 'audit.action.tv.publish',
  'tv.server_toggle': 'audit.action.tv.server_toggle',
  'tv.server_restart': 'audit.action.tv.server_restart',
  'site.content_save': 'audit.action.site.content_save',
  'tv.screen_command': 'audit.action.tv.screen_command',
  'tv.force_scene': 'audit.action.tv.force_scene',
  'tv.announce': 'audit.action.tv.announce',
  'tournament.start': 'audit.action.tournament.start',
  'tournament.finish': 'audit.action.tournament.finish',
  'site.content_publish': 'audit.action.site.content_publish',
  'site.content_rollback': 'audit.action.site.content_rollback',
  'media.upload': 'audit.action.media.upload',
  'media.delete': 'audit.action.media.delete',
  'display.open': 'audit.action.display.open',
  'display.reload': 'audit.action.display.reload',
  'display.power': 'audit.action.display.power',
  'rules.save': 'audit.action.rules.save',
  'rules.trigger': 'audit.action.rules.trigger',
  'rules.kill_switch': 'audit.action.rules.kill_switch',
  'rules.dry_run_toggle': 'audit.action.rules.dry_run_toggle',
};

const AUDIT_GROUP_OPTIONS: Array<{ value: AuditGroup; labelKey: string }> = [
  { value: 'all', labelKey: 'audit.groupAll' },
  { value: 'power', labelKey: 'audit.groupPower' },
  { value: 'maintenance', labelKey: 'audit.groupMaintenance' },
  { value: 'repair', labelKey: 'audit.groupRepair' },
  { value: 'diag', labelKey: 'audit.groupDiag' },
  { value: 'deploy', labelKey: 'audit.groupDeploy' },
  { value: 'config', labelKey: 'audit.groupConfig' },
  { value: 'shift', labelKey: 'audit.groupShift' },
  { value: 'role', labelKey: 'audit.groupRole' },
];

function auditActionGroup(action: AuditAction): Exclude<AuditGroup, 'all'> {
  const mapped = AUDIT_ACTION_GROUP[action];
  if (mapped) return mapped;
  if (action.startsWith('diag.')) return 'diag';
  if (action.startsWith('deploy.')) return 'deploy';
  if (action.startsWith('shift.')) return 'shift';
  if (action.startsWith('role.')) return 'role';
  if (action.startsWith('queue.') || action.startsWith('games.')) return 'maintenance';
  return 'config';
}

function targetMatchesPc(target: string, pcIdStr: string): boolean {
  const clean = target.trim();
  if (clean === pcIdStr) return true;
  const match = /^(?:pc\s*)?(?:#|\u2116)?(\d+)$/i.exec(clean);
  return match ? match[1] === pcIdStr : false;
}

const MODE_KEYS: Record<JobHistoryEntry['mode'], string> = {
  scheduled: 'hist.modeScheduled',
  manual: 'hist.modeManual',
  test: 'hist.modeTest',
};

function fmtDuration(sec: number, tr: (key: string, params?: Record<string, string | number>) => string): string {
  const sClean = Math.max(0, Math.round(sec));
  if (sClean < 60) return tr('hist.durSec', { s: sClean });
  const m = Math.floor(sClean / 60);
  const s = sClean % 60;
  return s ? tr('hist.durMinSec', { m, s }) : tr('hist.durMin', { m });
}

function localDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '0000-00-00';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtHHMM(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function jobKey(e: JobHistoryEntry): string {
  return `${e.pcId}:${e.id}`;
}

export function HistoryView({ pcs }: Props) {
  const { t, locale } = useI18n();
  const tr = (key: string, params?: Record<string, string | number>) => t(key as never, params);
  const fmtDur = (sec: number) => fmtDuration(sec, tr);

  const [tab, setTab] = useState<HistoryTab>('jobs');
  const [entries, setEntries] = useState<JobHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [jobsLayout, setJobsLayout] = useState<JobsLayout>('flat');
  const [pcFilter, setPcFilter] = useState<string>('all');
  const [daysFilter, setDaysFilter] = useState<number>(14);
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});
  const [selectedJobKey, setSelectedJobKey] = useState<string | null>(null);

  const [pcZone, setPcZone] = useState<string>('all');
  const [pcSort, setPcSort] = useState<PcSort>('errors');

  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(true);
  const [auditGroup, setAuditGroup] = useState<AuditGroup>('all');
  const [auditPcFilter, setAuditPcFilter] = useState<string>('all');
  const [auditRoleFilter, setAuditRoleFilter] = useState<RoleFilter>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void api.listHistory().then((list) => {
      if (alive) {
        setEntries(list);
        setLoading(false);
      }
    });
    const off = api.onHistoryChanged((list) => setEntries(list));
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void api.listAudit().then((list) => {
      if (alive) {
        setAuditEntries(list);
        setAuditLoading(false);
      }
    });
    const off = api.onAuditChanged((list) => setAuditEntries(list));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const pcById = useMemo(() => new Map(pcs.map((p) => [p.id, p])), [pcs]);
  const zones = useMemo(() => zonesOf(pcs), [pcs]);

  const problemPcs = useMemo(() => {
    const cutoff = Date.now() - 7 * 86_400_000;
    const map = new Map<number, { count: number; lastErrorAt: string; lastMs: number; apps: Set<string> }>();
    for (const e of entries) {
      if (e.result !== 'errors') continue;
      const ms = Date.parse(e.finishedAt || e.startedAt);
      if (!Number.isFinite(ms) || ms < cutoff) continue;
      let bucket = map.get(e.pcId);
      if (!bucket) {
        bucket = { count: 0, lastErrorAt: e.finishedAt || e.startedAt, lastMs: ms, apps: new Set() };
        map.set(e.pcId, bucket);
      }
      bucket.count++;
      if (ms > bucket.lastMs) {
        bucket.lastMs = ms;
        bucket.lastErrorAt = e.finishedAt || e.startedAt;
      }
      for (const a of e.errorApps) bucket.apps.add(a.name ? `${a.name} (${a.appId})` : String(a.appId));
    }
    return [...map.entries()]
      .filter(([, v]) => v.count >= 2)
      .map(([pcId, v]) => ({ pcId, errorCount: v.count, lastErrorAt: v.lastErrorAt, failedApps: [...v.apps] }))
      .sort((a, b) => b.errorCount - a.errorCount || a.pcId - b.pcId);
  }, [entries]);

  const periodEntries = useMemo(() => {
    const cutoff = daysFilter > 0 ? Date.now() - daysFilter * 86_400_000 : 0;
    if (cutoff <= 0) return entries;
    return entries.filter((e) => {
      const ms = Date.parse(e.finishedAt || e.startedAt);
      return Number.isFinite(ms) && ms >= cutoff;
    });
  }, [entries, daysFilter]);

  const filtered = useMemo(() => {
    return periodEntries.filter((e) => {
      if (pcFilter !== 'all' && e.pcId !== Number(pcFilter)) return false;
      if (modeFilter !== 'all' && e.mode !== modeFilter) return false;
      if (statusFilter !== 'all' && e.result !== statusFilter) return false;
      return true;
    });
  }, [periodEntries, pcFilter, modeFilter, statusFilter]);

  const jobStats = useMemo(() => {
    const src = tab === 'pcs' ? periodEntries : filtered;
    const total = src.length;
    let okCount = 0;
    let errCount = 0;
    let cancelCount = 0;
    let updatedSum = 0;
    let durSum = 0;
    let maxEntry: JobHistoryEntry | null = null;
    let latestAt: string | null = null;
    let latestMs = -1;

    for (const e of src) {
      if (e.result === 'ok') okCount++;
      else if (e.result === 'errors') errCount++;
      else cancelCount++;
      updatedSum += e.updatedApps;
      durSum += e.durationSec;
      if (!maxEntry || e.durationSec > maxEntry.durationSec) maxEntry = e;
      const ms = Date.parse(e.finishedAt || e.startedAt);
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latestAt = e.finishedAt || e.startedAt;
      }
    }
    const successPct = total > 0 ? Math.round((okCount / total) * 100) : 0;
    const avgDurSec = total > 0 ? Math.round(durSum / total) : 0;
    return { total, okCount, errCount, cancelCount, successPct, updatedSum, avgDurSec, maxEntry, latestAt };
  }, [tab, periodEntries, filtered]);

  const dayGroups = useMemo(() => {
    const todayKey = localDateKey(new Date().toISOString());
    const yestDate = new Date(Date.now() - 86_400_000);
    const yesterdayKey = localDateKey(yestDate.toISOString());

    const byDay = new Map<string, JobHistoryEntry[]>();
    for (const e of filtered) {
      const k = localDateKey(e.finishedAt || e.startedAt);
      let list = byDay.get(k);
      if (!list) {
        list = [];
        byDay.set(k, list);
      }
      list.push(e);
    }

    return [...byDay.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([dateKey, items]) => {
        let okCount = 0;
        let errCount = 0;
        let cancelCount = 0;
        let updatedSum = 0;
        let durSum = 0;
        let minMs = Infinity;
        let maxMs = -Infinity;
        let minIso = items[0]?.startedAt ?? '';
        let maxIso = items[0]?.finishedAt ?? '';

        for (const e of items) {
          if (e.result === 'ok') okCount++;
          else if (e.result === 'errors') errCount++;
          else cancelCount++;
          updatedSum += e.updatedApps;
          durSum += e.durationSec;
          const sMs = Date.parse(e.startedAt || e.finishedAt);
          const fMs = Date.parse(e.finishedAt || e.startedAt);
          if (Number.isFinite(sMs) && sMs < minMs) {
            minMs = sMs;
            minIso = e.startedAt || e.finishedAt;
          }
          if (Number.isFinite(fMs) && fMs > maxMs) {
            maxMs = fMs;
            maxIso = e.finishedAt || e.startedAt;
          }
        }

        let label = dateKey;
        if (dateKey === todayKey) label = tr('history.today');
        else if (dateKey === yesterdayKey) label = tr('history.yesterday');
        else {
          const parsed = new Date(`${dateKey}T12:00:00`);
          if (!Number.isNaN(parsed.getTime())) {
            label = parsed.toLocaleDateString(locale, { day: 'numeric', month: 'short', weekday: 'short' });
          }
        }

        return {
          dateKey,
          label,
          items,
          okCount,
          errCount,
          cancelCount,
          updatedSum,
          avgDurSec: items.length > 0 ? Math.round(durSum / items.length) : 0,
          timeWindow: Number.isFinite(minMs) && Number.isFinite(maxMs) ? `${fmtHHMM(minIso)} – ${fmtHHMM(maxIso)}` : '—',
        };
      });
  }, [filtered, locale, t]);

  const pcSummaries = useMemo(() => {
    const map = new Map<number, JobHistoryEntry[]>();
    for (const e of periodEntries) {
      let arr = map.get(e.pcId);
      if (!arr) {
        arr = [];
        map.set(e.pcId, arr);
      }
      arr.push(e);
    }

    const scopedPcs = pcs.filter((p) => pcZone === 'all' || p.zone === pcZone);
    const list = scopedPcs.map((pc) => {
      const items = map.get(pc.id) ?? [];
      let okCount = 0;
      let errCount = 0;
      let cancelCount = 0;
      let durSum = 0;
      let maxDurSec = 0;
      let updatedSum = 0;
      let lastEntry: JobHistoryEntry | null = null;
      let lastMs = -1;

      for (const e of items) {
        if (e.result === 'ok') okCount++;
        else if (e.result === 'errors') errCount++;
        else cancelCount++;
        durSum += e.durationSec;
        if (e.durationSec > maxDurSec) maxDurSec = e.durationSec;
        updatedSum += e.updatedApps;
        const ms = Date.parse(e.finishedAt || e.startedAt);
        if (Number.isFinite(ms) && ms > lastMs) {
          lastMs = ms;
          lastEntry = e;
        }
      }

      const total = items.length;
      const successPct = total > 0 ? Math.round((okCount / total) * 100) : -1;
      const avgDurSec = total > 0 ? Math.round(durSum / total) : 0;

      return {
        pc,
        total,
        okCount,
        errCount,
        cancelCount,
        successPct,
        avgDurSec,
        maxDurSec,
        updatedSum,
        lastEntry,
      };
    });

    return list.sort((a, b) => {
      if (pcSort === 'errors') {
        return b.errCount - a.errCount || a.pc.id - b.pc.id;
      }
      if (pcSort === 'duration') {
        return b.avgDurSec - a.avgDurSec || a.pc.id - b.pc.id;
      }
      if (pcSort === 'updated') {
        return b.updatedSum - a.updatedSum || a.pc.id - b.pc.id;
      }
      return a.pc.id - b.pc.id;
    });
  }, [pcs, pcZone, periodEntries, pcSort]);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditEntries.filter((e) => {
      if (auditGroup !== 'all' && auditActionGroup(e.action) !== auditGroup) return false;
      if (auditRoleFilter !== 'all' && e.role !== auditRoleFilter) return false;
      if (auditPcFilter !== 'all' && !e.targets.some((tgt) => targetMatchesPc(tgt, auditPcFilter))) return false;
      if (q) {
        const actionKey = AUDIT_ACTION_KEY[e.action];
        const actionLabel = actionKey ? tr(actionKey).toLowerCase() : '';
        const matches =
          (e.operatorName ?? '').toLowerCase().includes(q) ||
          e.action.toLowerCase().includes(q) ||
          actionLabel.includes(q) ||
          e.targets.some((tgt) => tgt.toLowerCase().includes(q)) ||
          (e.details ?? '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [auditEntries, auditGroup, auditPcFilter, auditRoleFilter, auditSearch, t]);

  const auditStats = useMemo(() => {
    let ownerCount = 0;
    let operatorCount = 0;
    const actors = new Set<string>();
    let latestTs: string | null = null;
    let latestMs = -1;

    for (const e of filteredAudit) {
      if (e.role === 'owner') ownerCount++;
      else operatorCount++;
      if (e.operatorName?.trim()) actors.add(e.operatorName.trim());
      const ms = Date.parse(e.ts);
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latestTs = e.ts;
      }
    }
    return {
      total: filteredAudit.length,
      ownerCount,
      operatorCount,
      actorsCount: actors.size,
      latestTs,
    };
  }, [filteredAudit]);

  const selectedJob = useMemo(
    () => (selectedJobKey ? filtered.find((e) => jobKey(e) === selectedJobKey) ?? null : null),
    [filtered, selectedJobKey],
  );

  const selectedAudit = useMemo(
    () => (selectedAuditId ? filteredAudit.find((e) => e.id === selectedAuditId) ?? null : null),
    [filteredAudit, selectedAuditId],
  );

  const renderJobRow = (e: JobHistoryEntry) => {
    const rec = pcById.get(e.pcId);
    const key = jobKey(e);
    const isSel = selectedJobKey === key;
    return (
      <tr
        key={key}
        className={`history-row-click ${isSel ? 'is-selected' : ''}`}
        onClick={() => setSelectedJobKey((prev) => (prev === key ? null : key))}
      >
        <td className="mono">{fmtDateTime(e.finishedAt, locale, t('common.todayTime'))}</td>
        <td>
          <strong>№{e.pcId}</strong> {rec ? <span className={`tag zone-${rec.zone}`}>{rec.zone}</span> : null}
        </td>
        <td>{tr(MODE_KEYS[e.mode])}</td>
        <td className="mono">{fmtDur(e.durationSec)}</td>
        <td>
          <span className={`badge ${e.result === 'ok' ? 'st-online' : e.result === 'errors' ? 'st-error' : 'st-offline'}`}>
            {e.result === 'ok' ? tr('history.statusOk') : e.result === 'errors' ? `${tr('history.statusErrors')}: ${e.errors}` : tr('history.statusCancelled')}
          </span>
        </td>
        <td className="mono">{e.updatedApps}</td>
        <td className="history-details-cell">
          {e.errorApps.length > 0 ? (
            <span className="s-error" style={{ fontSize: 12 }}>
              {e.errorApps.map((a) => `${a.name ?? a.appId}${a.message ? ` (${a.message})` : ''}`).join('; ')}
            </span>
          ) : e.result === 'errors' ? (
            <span className="dim" style={{ fontSize: 12 }}>
              {tr('hist.stepError')}
            </span>
          ) : (
            <span className="dim">—</span>
          )}
        </td>
      </tr>
    );
  };

  return (
    <div className="history-view">
      <div className="toolbar">
        <div className="toolbar-row">
          <Segmented<HistoryTab>
            value={tab}
            onChange={(next) => {
              setTab(next);
              setSelectedJobKey(null);
              setSelectedAuditId(null);
            }}
            options={[
              {
                value: 'jobs',
                label: (
                  <span className="seg-icon">
                    <History size={14} /> {tr('history.tabJobs')}
                  </span>
                ),
              },
              {
                value: 'pcs',
                label: (
                  <span className="seg-icon">
                    <Monitor size={14} /> {tr('history.tabPcs')}
                  </span>
                ),
              },
              {
                value: 'audit',
                label: (
                  <span className="seg-icon">
                    <Shield size={14} /> {tr('history.tabAudit')}
                  </span>
                ),
              },
            ]}
          />

          {tab === 'jobs' && (
            <>
              <Segmented<JobsLayout>
                value={jobsLayout}
                onChange={setJobsLayout}
                options={[
                  {
                    value: 'flat',
                    label: (
                      <span className="seg-icon">
                        <List size={14} /> {tr('history.viewFlat')}
                      </span>
                    ),
                  },
                  {
                    value: 'days',
                    label: (
                      <span className="seg-icon">
                        <Calendar size={14} /> {tr('history.viewDays')}
                      </span>
                    ),
                  },
                ]}
              />
              <select className="input" value={pcFilter} onChange={(e) => setPcFilter(e.target.value)}>
                <option value="all">{tr('hist.allPcsCount', { count: entries.length })}</option>
                {pcs.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {t('common.pcNum', { id: p.id })} ({p.zone})
                  </option>
                ))}
              </select>
              <select className="input" value={daysFilter} onChange={(e) => setDaysFilter(Number(e.target.value))}>
                <option value={1}>{tr('hist.period24h')}</option>
                <option value={3}>{tr('hist.period3d')}</option>
                <option value={7}>{tr('hist.period7d')}</option>
                <option value={14}>{tr('hist.period14d')}</option>
                <option value={0}>{tr('hist.periodAll')}</option>
              </select>
              <select className="input" value={modeFilter} onChange={(e) => setModeFilter(e.target.value as ModeFilter)}>
                <option value="all">{tr('history.allModes')}</option>
                <option value="scheduled">{tr(MODE_KEYS.scheduled)}</option>
                <option value="manual">{tr(MODE_KEYS.manual)}</option>
                <option value="test">{tr(MODE_KEYS.test)}</option>
              </select>
              <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
                <option value="all">{tr('history.allStatuses')}</option>
                <option value="ok">{tr('history.statusOk')}</option>
                <option value="errors">{tr('history.statusErrors')}</option>
                <option value="cancelled">{tr('history.statusCancelled')}</option>
              </select>
              <span className="spacer" />
              <span className="dim mono" style={{ fontSize: 12 }}>
                {t('audit.shownCount', { count: filtered.length })}
              </span>
            </>
          )}

          {tab === 'pcs' && (
            <>
              <Segmented
                value={pcZone}
                onChange={setPcZone}
                options={[
                  { value: 'all', label: `${t('pcs.all')} (${pcs.length})` },
                  ...zones.map((z) => ({ value: z, label: `${z} (${pcs.filter((p) => p.zone === z).length})` })),
                ]}
              />
              <select className="input" value={daysFilter} onChange={(e) => setDaysFilter(Number(e.target.value))}>
                <option value={1}>{tr('hist.period24h')}</option>
                <option value={3}>{tr('hist.period3d')}</option>
                <option value={7}>{tr('hist.period7d')}</option>
                <option value={14}>{tr('hist.period14d')}</option>
                <option value={0}>{tr('hist.periodAll')}</option>
              </select>
              <select className="input" value={pcSort} onChange={(e) => setPcSort(e.target.value as PcSort)}>
                <option value="errors">{tr('history.sortErrors')}</option>
                <option value="duration">{tr('history.sortDuration')}</option>
                <option value="updated">{tr('history.sortUpdated')}</option>
                <option value="pc">{tr('history.sortPc')}</option>
              </select>
              <span className="spacer" />
              <span className="dim mono" style={{ fontSize: 12 }}>
                {t('common.pcsCount', { count: pcSummaries.length })}
              </span>
            </>
          )}

          {tab === 'audit' && (
            <>
              <select className="input" value={auditGroup} onChange={(e) => setAuditGroup(e.target.value as AuditGroup)}>
                {AUDIT_GROUP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {tr(opt.labelKey)}
                  </option>
                ))}
              </select>
              <select className="input" value={auditPcFilter} onChange={(e) => setAuditPcFilter(e.target.value)}>
                <option value="all">{tr('audit.allPcs')}</option>
                {pcs.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {t('common.pcNum', { id: p.id })} ({p.zone})
                  </option>
                ))}
              </select>
              <select className="input" value={auditRoleFilter} onChange={(e) => setAuditRoleFilter(e.target.value as RoleFilter)}>
                <option value="all">{tr('audit.allRoles')}</option>
                <option value="operator">{tr('audit.roleOperator')}</option>
                <option value="owner">{tr('audit.roleOwner')}</option>
              </select>
              <div className="search" style={{ minWidth: 210, flex: '1 1 220px', maxWidth: 320 }}>
                <Search size={14} />
                <input
                  type="search"
                  className="input"
                  style={{ width: '100%' }}
                  value={auditSearch}
                  placeholder={tr('audit.searchPlaceholder')}
                  onChange={(e) => setAuditSearch(e.target.value)}
                />
              </div>
              <span className="spacer" />
              <span className="dim mono" style={{ fontSize: 12 }}>
                {tr('audit.shownCount', { count: filteredAudit.length })}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="history-body">
        {tab !== 'audit' && (
          <HistoryViz
            entries={entries}
            pcs={pcs}
            loading={loading}
            onShowPcJobs={(pcId) => {
              setTab('jobs');
              setJobsLayout('flat');
              setPcFilter(String(pcId));
              setModeFilter('all');
              setStatusFilter('all');
              setSelectedJobKey(null);
            }}
          />
        )}

        {tab === 'audit' ? (
          <div className="history-kpi-row">
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.auditKpiTotal')}</div>
              <div className="history-kpi-val">{auditStats.total}</div>
              <div className="history-kpi-sub">{tr('audit.title')}</div>
            </div>
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.auditKpiRoles')}</div>
              <div className="history-kpi-val">
                {auditStats.ownerCount} / {auditStats.operatorCount}
              </div>
              <div className="history-kpi-sub">
                {tr('audit.roleOwner')} · {tr('audit.roleOperator')}
              </div>
            </div>
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.auditKpiActors')}</div>
              <div className="history-kpi-val">{auditStats.actorsCount}</div>
              <div className="history-kpi-sub">
                {auditStats.actorsCount > 0 ? tr('audit.roleOperator') : tr('audit.unnamedOperator')}
              </div>
            </div>
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.auditKpiLast')}</div>
              <div className="history-kpi-val" style={{ fontSize: 16 }}>
                {auditStats.latestTs ? fmtDateTime(auditStats.latestTs, locale, t('common.todayTime')) : '—'}
              </div>
              <div className="history-kpi-sub">{tr('audit.shownCount', { count: auditStats.total })}</div>
            </div>
          </div>
        ) : (
          <div className="history-kpi-row">
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.kpiSuccess')}</div>
              <div className={`history-kpi-val ${jobStats.errCount > 0 ? 's-warn' : 's-ok'}`}>
                {jobStats.total > 0 ? `${jobStats.successPct}%` : '—'}
              </div>
              <div className="history-kpi-sub">
                {jobStats.okCount} OK · {jobStats.errCount} {tr('history.statusErrors').toLowerCase()} · {jobStats.cancelCount}{' '}
                {tr('history.statusCancelled').toLowerCase()}
              </div>
            </div>
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.kpiUpdated')}</div>
              <div className="history-kpi-val">{jobStats.updatedSum}</div>
              <div className="history-kpi-sub">{tr('history.kpiRunsSub', { count: jobStats.total })}</div>
            </div>
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.kpiDuration')}</div>
              <div className="history-kpi-val">{jobStats.total > 0 ? fmtDur(jobStats.avgDurSec) : '—'}</div>
              <div className="history-kpi-sub">
                {jobStats.maxEntry
                  ? tr('history.kpiMaxSub', { dur: fmtDur(jobStats.maxEntry.durationSec), pcId: jobStats.maxEntry.pcId })
                  : '—'}
              </div>
            </div>
            <div className="history-kpi">
              <div className="history-kpi-label">{tr('history.kpiProblems')}</div>
              <div className={`history-kpi-val ${problemPcs.length > 0 ? 's-error' : 's-ok'}`}>
                {problemPcs.length}
              </div>
              <div className="history-kpi-sub">
                {problemPcs.length > 0
                  ? `${problemPcs.map((p) => `№${p.pcId}`).slice(0, 4).join(', ')}`
                  : jobStats.latestAt
                    ? tr('history.kpiLastRun', { time: fmtDateTime(jobStats.latestAt, locale, t('common.todayTime')) })
                    : tr('history.kpiStable')}
              </div>
            </div>
          </div>
        )}

        {tab !== 'audit' && problemPcs.length > 0 && (
          <div className="problem-grid" style={{ marginTop: 0 }}>
            {problemPcs.map((p) => {
              const rec = pcById.get(p.pcId);
              return (
                <button
                  key={p.pcId}
                  type="button"
                  className="problem-card"
                  onClick={() => {
                    setTab('jobs');
                    setJobsLayout('flat');
                    setPcFilter(String(p.pcId));
                    setStatusFilter('errors');
                  }}
                  title={tr('hist.filterByPcTitle')}
                >
                  <div className="problem-card-head">
                    <AlertTriangle size={14} color="var(--err)" />
                    <strong>{t('common.pcNum', { id: p.pcId })}</strong>
                    {rec && <span className={`tag zone-${rec.zone}`}>{rec.zone}</span>}
                    <span className="spacer" />
                    <span className="badge st-error">{p.errorCount}</span>
                  </div>
                  <div className="dim" style={{ fontSize: 12 }}>
                    {tr('hist.lastSeenError', { time: fmtDateTime(p.lastErrorAt, locale, t('common.todayTime')) })}
                  </div>
                  {p.failedApps.length > 0 && (
                    <div className="problem-apps" title={p.failedApps.join(', ')}>
                      {p.failedApps.slice(0, 3).join(', ')}
                      {p.failedApps.length > 3 ? ` (+${p.failedApps.length - 3})` : ''}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="history-stage">
          <div className="history-main">
            {tab === 'jobs' && (
              <>
                {loading ? (
                  <div className="empty">{t('app.loading')}</div>
                ) : filtered.length === 0 ? (
                  <div className="empty">{tr('hist.emptyJobs')}</div>
                ) : jobsLayout === 'flat' ? (
                  <div className="history-table-card">
                    <table className="plan history-table">
                      <thead>
                        <tr>
                          <th>{t('history.detailFinished')}</th>
                          <th>{tr('hist.colPc')}</th>
                          <th>{tr('hist.colMode')}</th>
                          <th>{tr('hist.colDuration')}</th>
                          <th>{tr('hist.colStatus')}</th>
                          <th>{t('history.kpiUpdated')}</th>
                          <th>{tr('hist.colErrorsDetails')}</th>
                        </tr>
                      </thead>
                      <tbody>{filtered.map(renderJobRow)}</tbody>
                    </table>
                  </div>
                ) : (
                  dayGroups.map((g, idx) => {
                    const isOpen = expandedDays[g.dateKey] ?? idx === 0;
                    return (
                      <div key={g.dateKey} className="history-day-card">
                        <button
                          type="button"
                          className="history-day-head"
                          onClick={() => setExpandedDays((prev) => ({ ...prev, [g.dateKey]: !isOpen }))}
                        >
                          {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                          <strong className="history-day-title">{g.label}</strong>
                          <span className="dim mono" style={{ fontSize: 12 }}>
                            {g.dateKey}
                          </span>
                          <span className="history-day-pill mono">{tr('history.dayRuns', { count: g.items.length })}</span>
                          {g.okCount > 0 && <span className="badge st-online">{g.okCount} OK</span>}
                          {g.errCount > 0 && (
                            <span className="badge st-error">
                              {g.errCount} {tr('history.statusErrors').toLowerCase()}
                            </span>
                          )}
                          {g.cancelCount > 0 && (
                            <span className="badge st-offline">
                              {g.cancelCount} {tr('history.statusCancelled').toLowerCase()}
                            </span>
                          )}
                          <span className="spacer" />
                          <span className="history-day-meta mono">
                            {tr('history.dayGames', { count: g.updatedSum })} · ~{fmtDur(g.avgDurSec)} · {g.timeWindow}
                          </span>
                        </button>
                        {isOpen && (
                          <div className="history-day-body">
                            <table className="plan history-table">
                              <thead>
                                <tr>
                                  <th>{t('history.detailFinished')}</th>
                                  <th>{tr('hist.colPc')}</th>
                                  <th>{tr('hist.colMode')}</th>
                                  <th>{tr('hist.colDuration')}</th>
                                  <th>{tr('hist.colStatus')}</th>
                                  <th>{t('history.kpiUpdated')}</th>
                                  <th>{tr('hist.colErrorsDetails')}</th>
                                </tr>
                              </thead>
                              <tbody>{g.items.map(renderJobRow)}</tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </>
            )}

            {tab === 'pcs' && (
              <div className="history-table-card">
                <table className="plan history-table">
                  <thead>
                    <tr>
                      <th>{tr('hist.colPc')}</th>
                      <th>{tr('history.colRuns')}</th>
                      <th>{tr('history.colSuccessRate')}</th>
                      <th>{tr('history.colBreakdown')}</th>
                      <th>{tr('history.colAvgTime')}</th>
                      <th>{tr('history.colMaxTime')}</th>
                      <th>{t('history.kpiUpdated')}</th>
                      <th>{tr('history.colLastRun')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pcSummaries.map((row) => {
                      const rateTone = row.successPct < 0 ? '' : row.successPct >= 90 ? 'ok' : row.successPct >= 70 ? 'warn' : 'err';
                      return (
                        <tr
                          key={row.pc.id}
                          className="history-row-click"
                          onClick={() => {
                            setTab('jobs');
                            setJobsLayout('flat');
                            setPcFilter(String(row.pc.id));
                            setModeFilter('all');
                            setStatusFilter('all');
                          }}
                        >
                          <td>
                            <strong>№{row.pc.id}</strong> <span className={`tag zone-${row.pc.zone}`}>{row.pc.zone}</span>
                          </td>
                          <td className="mono">{row.total}</td>
                          <td>
                            {row.total > 0 ? (
                              <div className="history-rate">
                                <span className="mono" style={{ minWidth: 34 }}>
                                  {row.successPct}%
                                </span>
                                <div className="history-rate-bar">
                                  <div className={`history-rate-fill ${rateTone}`} style={{ width: `${row.successPct}%` }} />
                                </div>
                              </div>
                            ) : (
                              <span className="dim">—</span>
                            )}
                          </td>
                          <td className="mono">
                            <span className="s-ok">{row.okCount}</span> /{' '}
                            <span className={row.errCount > 0 ? 's-error' : 'dim'}>{row.errCount}</span> /{' '}
                            <span className="dim">{row.cancelCount}</span>
                          </td>
                          <td className="mono">{row.total > 0 ? fmtDur(row.avgDurSec) : '—'}</td>
                          <td className="mono">{row.total > 0 ? fmtDur(row.maxDurSec) : '—'}</td>
                          <td className="mono">{row.updatedSum}</td>
                          <td>
                            {row.lastEntry ? (
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <span className="mono">{fmtDateTime(row.lastEntry.finishedAt, locale, t('common.todayTime'))}</span>
                                <span
                                  className={`badge ${row.lastEntry.result === 'ok' ? 'st-online' : row.lastEntry.result === 'errors' ? 'st-error' : 'st-offline'}`}
                                >
                                  {row.lastEntry.result === 'ok'
                                    ? tr('history.statusOk')
                                    : row.lastEntry.result === 'errors'
                                      ? tr('history.statusErrors')
                                      : tr('history.statusCancelled')}
                                </span>
                              </div>
                            ) : (
                              <span className="dim">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'audit' && (
              <>
                {auditLoading ? (
                  <div className="empty">{tr('audit.loading')}</div>
                ) : filteredAudit.length === 0 ? (
                  <div className="empty">{tr('audit.empty')}</div>
                ) : (
                  <div className="history-table-card">
                    <table className="plan history-table">
                      <thead>
                        <tr>
                          <th>{tr('audit.colTime')}</th>
                          <th>{tr('audit.colActor')}</th>
                          <th>{tr('audit.colAction')}</th>
                          <th>{tr('audit.colTargets')}</th>
                          <th>{tr('audit.colDetails')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAudit.map((e) => {
                          const actionKey = AUDIT_ACTION_KEY[e.action];
                          const actionLabel = actionKey ? tr(actionKey) : e.action;
                          const isOwnerEntry = e.role === 'owner';
                          const isSel = selectedAuditId === e.id;
                          return (
                            <tr
                              key={e.id}
                              className={`history-row-click ${isSel ? 'is-selected' : ''}`}
                              onClick={() => setSelectedAuditId((prev) => (prev === e.id ? null : e.id))}
                            >
                              <td className="mono" title={new Date(e.ts).toLocaleString(locale)}>
                                {fmtDateTime(e.ts, locale, t('common.todayTime'))}
                              </td>
                              <td>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                  <span
                                    className="badge"
                                    style={
                                      isOwnerEntry
                                        ? { color: 'var(--warn)', background: 'var(--warn-soft)' }
                                        : { color: 'var(--accent)', background: 'var(--accent-soft)' }
                                    }
                                  >
                                    {isOwnerEntry ? <Unlock size={11} /> : <User size={11} />}
                                    {isOwnerEntry ? tr('audit.roleOwner') : tr('audit.roleOperator')}
                                  </span>
                                  {e.operatorName ? <span>{e.operatorName}</span> : <span className="dim">{tr('audit.unnamedOperator')}</span>}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                                  <span>{actionLabel}</span>
                                  <span className="mono dim" style={{ fontSize: 11 }}>
                                    {e.action}
                                  </span>
                                </div>
                              </td>
                              <td>
                                {e.targets.length === 0 ? (
                                  <span className="dim">-</span>
                                ) : (
                                  <div style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                                    {e.targets.map((tgt, idx) => {
                                      const numericId = Number(tgt);
                                      const rec = Number.isInteger(numericId) ? pcById.get(numericId) : undefined;
                                      return (
                                        <span
                                          key={`${tgt}:${idx}`}
                                          className={`tag ${rec ? `zone-${rec.zone}` : 'mono'}`}
                                          title={rec?.name ? `${rec.name} (${rec.zone})` : rec?.zone}
                                        >
                                          {rec ? t('common.pcNum', { id: rec.id }) : tgt}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </td>
                              <td className="history-details-cell">{e.details ? <span>{e.details}</span> : <span className="dim">-</span>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {tab === 'jobs' && selectedJob && (
            <aside className="history-detail">
              <div className="history-detail-head">
                <div>
                  <div className="history-detail-title">{tr('history.detailTitleJob')}</div>
                  <div className="dim mono" style={{ fontSize: 12 }}>
                    {t('common.pcNum', { id: selectedJob.pcId })}
                    {pcById.get(selectedJob.pcId) ? ` · ${pcById.get(selectedJob.pcId)!.zone}` : ''}
                  </div>
                </div>
                <button type="button" className="icon-btn" onClick={() => setSelectedJobKey(null)}>
                  <X size={15} />
                </button>
              </div>

              <div className="history-detail-grid">
                <div>
                  <span className="dim">{tr('history.detailStarted')}</span>
                  <strong className="mono">{fmtDateTime(selectedJob.startedAt, locale, t('common.todayTime'))}</strong>
                </div>
                <div>
                  <span className="dim">{tr('history.detailFinished')}</span>
                  <strong className="mono">{fmtDateTime(selectedJob.finishedAt, locale, t('common.todayTime'))}</strong>
                </div>
                <div>
                  <span className="dim">{tr('hist.colMode')}</span>
                  <strong>{tr(MODE_KEYS[selectedJob.mode])}</strong>
                </div>
                <div>
                  <span className="dim">{tr('hist.colDuration')}</span>
                  <strong className="mono">{fmtDur(selectedJob.durationSec)}</strong>
                </div>
                <div>
                  <span className="dim">{tr('hist.colStatus')}</span>
                  <span
                    className={`badge ${selectedJob.result === 'ok' ? 'st-online' : selectedJob.result === 'errors' ? 'st-error' : 'st-offline'}`}
                  >
                    {selectedJob.result === 'ok'
                      ? tr('history.statusOk')
                      : selectedJob.result === 'errors'
                        ? `${tr('history.statusErrors')}: ${selectedJob.errors}`
                        : tr('history.statusCancelled')}
                  </span>
                </div>
                <div>
                  <span className="dim">{t('history.kpiUpdated')}</span>
                  <strong className="mono">{selectedJob.updatedApps}</strong>
                </div>
              </div>

              <div className="history-detail-box">
                <div className="history-detail-sub">{tr('hist.colErrorsDetails')}</div>
                {selectedJob.errorApps.length > 0 ? (
                  <div className="history-detail-apps">
                    {selectedJob.errorApps.map((a, idx) => (
                      <div key={`${a.appId}:${idx}`} className="history-detail-app">
                        <div style={{ fontWeight: 600 }}>
                          {a.name ?? `App ${a.appId}`} <span className="mono dim">({a.appId})</span>
                        </div>
                        {a.message && <div className="s-error">{a.message}</div>}
                      </div>
                    ))}
                  </div>
                ) : selectedJob.result === 'errors' ? (
                  <div className="s-error" style={{ fontSize: 12.5 }}>
                    {tr('hist.stepError')}
                  </div>
                ) : (
                  <div className="dim" style={{ fontSize: 12.5 }}>
                    {tr('history.detailNoErrors')}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setPcFilter(String(selectedJob.pcId));
                  setModeFilter('all');
                  setStatusFilter('all');
                }}
              >
                {tr('history.detailShowAllPc', { pcId: selectedJob.pcId })}
              </button>
            </aside>
          )}

          {tab === 'audit' && selectedAudit && (
            <aside className="history-detail">
              <div className="history-detail-head">
                <div>
                  <div className="history-detail-title">{tr('history.detailTitleAudit')}</div>
                  <div className="dim mono" style={{ fontSize: 11.5 }}>
                    {selectedAudit.action}
                  </div>
                </div>
                <button type="button" className="icon-btn" onClick={() => setSelectedAuditId(null)}>
                  <X size={15} />
                </button>
              </div>

              <div className="history-detail-grid">
                <div>
                  <span className="dim">{tr('audit.colTime')}</span>
                  <strong className="mono">{new Date(selectedAudit.ts).toLocaleString(locale)}</strong>
                </div>
                <div>
                  <span className="dim">{tr('audit.colActor')}</span>
                  <strong>
                    {selectedAudit.role === 'owner' ? tr('audit.roleOwner') : tr('audit.roleOperator')}
                    {selectedAudit.operatorName ? ` · ${selectedAudit.operatorName}` : ''}
                  </strong>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <span className="dim">{tr('audit.colAction')}</span>
                  <strong>{AUDIT_ACTION_KEY[selectedAudit.action] ? tr(AUDIT_ACTION_KEY[selectedAudit.action]) : selectedAudit.action}</strong>
                </div>
              </div>

              <div className="history-detail-box">
                <div className="history-detail-sub">{tr('audit.colTargets')}</div>
                {selectedAudit.targets.length > 0 ? (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {selectedAudit.targets.map((tgt, idx) => {
                      const numericId = Number(tgt);
                      const rec = Number.isInteger(numericId) ? pcById.get(numericId) : undefined;
                      return (
                        <span key={`${tgt}:${idx}`} className={`tag ${rec ? `zone-${rec.zone}` : 'mono'}`}>
                          {rec ? t('common.pcNum', { id: rec.id }) : tgt}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <div className="dim">—</div>
                )}
              </div>

              <div className="history-detail-box">
                <div className="history-detail-sub">{tr('audit.colDetails')}</div>
                <div className="history-detail-pre">{selectedAudit.details || '—'}</div>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
