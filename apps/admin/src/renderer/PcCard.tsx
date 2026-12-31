import { Clock, Cloud, LogOut, StickyNote, TimerOff, User, Wrench } from 'lucide-react';
import { memo } from 'react';
import {
  clockDriftSec,
  compareVersions,
  deriveDisplayStatus,
  diskLevel,
  evaluateHealth,
  formatGb,
  isClockDrifted,
  isReservationWindowActive,
  type AlertSettings,
  type PcRecord,
  type PcRuntime,
} from '@vade/protocol';
import {
  afterActionTitle,
  fmtAgo,
  fmtBytes,
  fmtClockDrift,
  fmtDateTime,
  fmtTime,
  occupancyOf,
  occupancyText,
  resultLabel,
  stepTitle,
} from './format';
import { useI18n } from './i18n';
import type { Anchor } from './map/MapPopups';
import { CheckBox, StatusBadge } from './ui';

interface Props {
  pc: PcRecord;
  rt: PcRuntime | undefined;
  selected: boolean;
  menuOpen?: boolean;
  runTime: string | null;
  alerts: AlertSettings;
  /** Version of the agent shipped with this admin app (older agents are highlighted) */
  latestAgentVersion: string | null;
  /** Queue or agent rollout status line while active */
  runState: string | null;
  onToggle: (id: number) => void;
  onOpenMenu: (pc: PcRecord, anchor: Anchor) => void;
  onLogs: (id: number) => void;
}

function PcCardImpl({
  pc,
  rt,
  selected,
  menuOpen,
  runTime,
  alerts,
  latestAgentVersion,
  runState,
  onToggle,
  onOpenMenu,
  onLogs,
}: Props) {
  const { t, locale } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const status = deriveDisplayStatus(rt);
  const occ = occupancyOf(rt);
  const online = rt?.link === 'online';
  const st = online ? rt?.status : null;
  const job = st?.job ?? null;
  const running = job?.steps.find((s) => s.status === 'running');
  const progress = job?.progress;
  const last = st?.lastJob ?? rt?.status?.lastJob ?? null;
  const wolRecent = rt?.wolSentAt && Date.now() - new Date(rt.wolSentAt).getTime() < 5 * 60_000;
  const subtitle =
    pc.name ||
    rt?.info?.hostname ||
    (rt?.lastSeen ? tr('pcui.pcCard.wasOnline', { ago: fmtAgo(rt.lastSeen, tr, locale, t('common.todayTime')) }) : tr('pcui.pcCard.neverConnected'));
  const version = rt?.info?.version;
  const outdated = !!version && !!latestAgentVersion && compareVersions(version, latestAgentVersion) < 0;
  const health = online ? st?.health : null;
  const hwIssues = health ? evaluateHealth(health, alerts, pc.zone) : [];
  const drift = online ? clockDriftSec(st?.agentTimeMs) : null;
  const drifted = online && isClockDrifted(st?.agentTimeMs);
  const worstSsdWear = health?.ssd.reduce<number | null>((acc, d) => (d.wearPct != null && (acc == null || d.wearPct > acc) ? d.wearPct : acc), null) ?? null;

  const hasNoteText = Boolean(pc.serviceNote?.text?.trim());
  const outOfService = Boolean(pc.serviceNote?.outOfService);
  const reservationActive = isReservationWindowActive(pc.reservation);
  const reservedFromLabel = reservationActive && pc.reservation ? fmtTime(pc.reservation.from, locale) : '';

  const pendingPowerLabel = st?.pendingPower
    ? st.pendingPower.action === 'restart'
      ? tr('pcui.pcCard.powerRestart')
      : afterActionTitle(st.pendingPower.action, tr)
    : '';

  return (
    <div
      className={`card status-${status} occ-${occ ?? 'none'}${selected ? ' selected' : ''}${menuOpen ? ' menu-open' : ''}${outOfService ? ' out-of-service' : ''}`}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey) {
          onToggle(pc.id);
          return;
        }
        onOpenMenu(pc, { left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onOpenMenu(pc, { left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY });
      }}
      onDoubleClick={() => onLogs(pc.id)}
    >
      <div className="card-head">
        <button
          type="button"
          className="card-check-btn"
          title={selected ? t('pcs.clearSelection') : t('pcs.selectAll')}
          onClick={(e) => {
            e.stopPropagation();
            onToggle(pc.id);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <CheckBox state={selected ? 'on' : 'off'} />
        </button>
        <span className="card-num">{pc.id}</span>
        <span className={`tag zone-${pc.zone}`}>{pc.zone}</span>
        <span className="spacer" />
        <StatusBadge status={status} />
      </div>
      <div className="card-sub-row">
        <div className="card-sub" title={subtitle}>
          {subtitle}
          {version && online ? (
            <span className={outdated ? 'ver-old' : 'dim'} title={outdated ? tr('pcui.pcCard.agentUpdateAvail', { version: latestAgentVersion ?? '' }) : undefined}>
              {' '}
              · v{version}
            </span>
          ) : null}
          {st?.dryRun ? <span className="dim"> · dry-run</span> : null}
        </div>
        {rt?.via === 'relay' && (
          <span className="via-cloud" title={tr('relay.badgeTitle')}>
            <Cloud size={12} /> {tr('relay.badge')}
          </span>
        )}
        {occ && (
          <span className={`occ occ-${occ}`} title={occupancyText(rt, tr)}>
            {occ === 'occupied' && <User size={11} strokeWidth={3} />}
            {t(`occ.${occ}`)}
          </span>
        )}
      </div>
      {(outOfService || hasNoteText || reservationActive) && (
        <div className="pc-service-strip">
          {reservationActive && (
            <span className="reserved-badge" title={pc.reservation?.note}>
              <Clock size={11} />
              {tr('res.badgeFrom', { time: reservedFromLabel })}
            </span>
          )}
          {outOfService && (
            <span className="repair-badge">
              <Wrench size={11} />
              {tr('note.repairBadge')}
            </span>
          )}
          {hasNoteText && (
            <div
              className="note-chip"
              title={pc.serviceNote?.author ? `${pc.serviceNote.text.trim()} — ${pc.serviceNote.author}` : pc.serviceNote?.text.trim()}
            >
              <StickyNote size={12} className="note-chip-icon" />
              <span>
                {pc.serviceNote?.text.trim()}
                {pc.serviceNote?.author ? <span className="dim"> · {pc.serviceNote.author}</span> : null}
              </span>
            </div>
          )}
        </div>
      )}
      <dl className="kv">
        <dt>IP</dt>
        <dd>{pc.ip}</dd>
        <dt>MAC</dt>
        <dd>{pc.mac}</dd>
      </dl>
      {online && st?.disks && st.disks.length > 0 && (
        <div className="disks">
          {st.disks.map((d) => (
            <span
              key={d.drive}
              className={`disk ${diskLevel(d.freeBytes, alerts)}`}
              title={tr('pcui.pcCard.diskFreeTitle', { drive: d.drive, free: formatGb(d.freeBytes), total: formatGb(d.totalBytes) })}
            >
              {d.drive} {formatGb(d.freeBytes)}
            </span>
          ))}
        </div>
      )}
      {online && health && (
        <div className="hw-chips">
          <span className={`hw-chip ${hwIssues.find((i) => i.kind === 'ram')?.level ?? ''}`} title={tr('pcui.pcCard.ramTitle')}>
            {tr('pcui.pcCard.ramValue', { gb: health.ramTotalGb })}
          </span>
          {health.refreshRateHz != null && (
            <span className={`hw-chip ${hwIssues.find((i) => i.kind === 'refreshRate')?.level ?? ''}`} title={tr('pcui.pcCard.hzTitle')}>
              {tr('pcui.pcCard.hzValue', { hz: health.refreshRateHz })}
            </span>
          )}
          {health.gpuTempC != null && (
            <span className={`hw-chip ${hwIssues.find((i) => i.kind === 'gpuTemp')?.level ?? ''}`} title={tr('pcui.pcCard.gpuTempTitle')}>
              GPU {health.gpuTempC}°C
            </span>
          )}
          {worstSsdWear != null && (
            <span className={`hw-chip ${hwIssues.find((i) => i.kind === 'ssdWear' || i.kind === 'ssdHealth')?.level ?? ''}`} title={tr('pcui.pcCard.ssdWearTitle')}>
              SSD {worstSsdWear}%
            </span>
          )}
        </div>
      )}
      <div className="card-info">
        {job ? (
          <>
            <div className="row">
              {running ? stepTitle(running.id, tr) : t('log.maintenance')}
              {progress && (
                <span className="dim">
                  · {progress.appId} {progress.pct.toFixed(0)}%
                </span>
              )}
            </div>
            <div className={`progress ${progress ? '' : 'indeterminate'}`}>
              <i style={{ width: `${progress?.pct ?? 0}%` }} />
            </div>
            {progress && progress.totalBytes > 0 && (
              <div className="dim">
                {progress.phase} {fmtBytes(progress.doneBytes)} / {fmtBytes(progress.totalBytes)}
              </div>
            )}
          </>
        ) : st?.state === 'steam-login' ? (
          <div className="row">{tr('pcui.pcCard.steamLoginProgress')}</div>
        ) : (
          <>
            {st?.pendingPower && (
              <div className="row warn">
                <TimerOff size={13} /> {tr('pcui.pcCard.pendingPower', { action: pendingPowerLabel, time: fmtTime(st.pendingPower.at, locale) })}
              </div>
            )}
            {st?.quickCleanAt && (
              <div className="row warn">
                <LogOut size={13} /> {tr('pcui.pcCard.quickCleanAt', { time: new Date(st.quickCleanAt).toLocaleTimeString(locale) })}
              </div>
            )}
            {last && (
              <div className={`row ${last.result === 'errors' ? 'err' : ''}`}>
                {tr('pcui.pcCard.lastJob', {
                  result: last.result ? resultLabel(last.result, tr) : '—',
                  time: fmtDateTime(last.finishedAt ?? last.startedAt, locale, t('common.todayTime')),
                })}
              </div>
            )}
            <div className="row dim">{runTime ? tr('pcui.pcCard.scheduleAt', { time: runTime }) : tr('pcui.pcCard.notInSchedule')}</div>
            {!online && wolRecent && <div className="row dim">{tr('pcui.pcCard.wolSentAt', { time: fmtTime(rt!.wolSentAt, locale) })}</div>}
            {drifted && drift != null && (
              <div className="row warn">
                <Clock size={13} /> {tr('pcui.pcCard.clockDrift', { drift: fmtClockDrift(drift, tr) })}
              </div>
            )}
            {(rt?.link === 'auth-failed' || rt?.link === 'incompatible') && rt.lastError && <div className="row err">{rt.lastError}</div>}
          </>
        )}
        {runState && <div className="row runstate">{runState}</div>}
      </div>
    </div>
  );
}

export const PcCard = memo(PcCardImpl);
