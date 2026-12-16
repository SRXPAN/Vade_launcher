/**
 * Tournaments, visual v2: the bracket as round columns plus the club's real hall. Picking a match shows its PCs on
 * the plan (team A violet, team B blue, everything else faded), who is sitting at them right now, where those
 * players could move, and a "before -> after" card for reserving the PCs. The reserve button is the existing
 * Start action of TournamentsView (same handler, nothing new is sent); with clashes it asks first.
 */
import { ArrowRight, CalendarClock, CircleCheck, LoaderCircle, Lock, Square, TriangleAlert, Trophy, Tv, Users } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { PcRecord, PcRuntime, Tournament } from '@vade/protocol';
import type { TvScreenStatus } from '../../shared/api';
import { useI18n } from '../i18n';
import { ConfirmDialog, useNow } from '../ui';
import { HallLegend, HallMini, type HallTone } from './HallMini';
import {
  bracketColumns,
  clockLabel,
  defaultMatchId,
  hallLooks,
  matchOfPc,
  planReserve,
  type BracketColumn,
  type BracketMatchView,
  type MatchWhen,
  type PcNow,
  type ReservePlan,
  type RoundKind,
  type TeamSlot,
  type Tr,
} from './tournamentsPlan';
import { VizPanel } from './VizPanel';
import './tournaments.css';

export interface TournamentsVizProps {
  /** The tournament as edited on screen (unsaved edits included: Start saves them first) */
  tournament: Tournament;
  tournaments: Tournament[];
  /** Gaming PCs */
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  screens: TvScreenStatus[];
  busy: boolean;
  /** TournamentsView's Start: saves, holds the PCs, switches the TVs */
  onReserve: () => void;
  /** TournamentsView's Finish: releases the PCs, restores the TVs */
  onFinish: () => void;
}

const ROUND_KEY: Record<Exclude<RoundKind, 'round'>, string> = {
  final: 'trnViz.round.final',
  semi: 'trnViz.round.semi',
  quarter: 'trnViz.round.quarter',
  eighth: 'trnViz.round.eighth',
};

const NOW_TAG: Array<{ now: PcNow; key: string; cls: string }> = [
  { now: 'free', key: 'trnViz.tag.free', cls: 'ok' },
  { now: 'occupied', key: 'trnViz.tag.occupied', cls: 'err' },
  { now: 'unknown', key: 'trnViz.tag.unknown', cls: '' },
  { now: 'offline', key: 'trnViz.tag.offline', cls: '' },
  { now: 'service', key: 'trnViz.tag.service', cls: 'err' },
  { now: 'missing', key: 'trnViz.tag.missing', cls: 'warn' },
];

function roundTitle(col: Pick<BracketColumn, 'kind' | 'round'>, tr: Tr): string {
  return col.kind === 'round' ? tr('trnViz.round.n', { round: col.round }) : tr(ROUND_KEY[col.kind]);
}

function teamText(slot: TeamSlot, tr: Tr): string {
  if (slot.kind === 'team') return slot.name;
  if (slot.kind === 'bye') return tr('trnViz.bye');
  if (slot.kind === 'winnerOf') return tr('trnViz.winnerOf', { n: slot.n });
  return tr('trnViz.tbd');
}

function statusTag(when: MatchWhen, tr: Tr): { cls: string; text: string } {
  if (when.kind === 'done') return { cls: 'ok', text: tr('trn.matchStatus.done') };
  if (when.kind === 'bye') return { cls: '', text: tr('trnViz.byeTag') };
  if (when.kind === 'live') return { cls: 'warn', text: tr('trn.matchStatus.live') };
  return { cls: '', text: tr('trn.matchStatus.pending') };
}

function whenText(when: MatchWhen, tr: Tr, nowMs: number): string | null {
  if (when.kind === 'start') return tr('trnViz.when.start', { time: clockLabel(when.iso, nowMs) });
  if (when.kind === 'after') return when.a && when.b ? tr('trnViz.when.after', { a: when.a, b: when.b }) : null;
  if (when.kind === 'afterRound') return tr('trnViz.when.afterRound', { round: when.round });
  return null;
}

function inText(ms: number, tr: Tr): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return tr('trnViz.in.min', { n: mins });
  if (mins < 24 * 60) return tr('trnViz.in.hours', { h: Math.floor(mins / 60), m: mins % 60 });
  return tr('trnViz.in.days', { n: Math.floor(mins / (24 * 60)) });
}

const list = (ids: number[]) => ids.join(', ');

function MatchCard({ view, active, tr, nowMs, onPick }: { view: BracketMatchView; active: boolean; tr: Tr; nowMs: number; onPick: () => void }) {
  const m = view.match;
  const tag = statusTag(view.when, tr);
  const when = whenText(view.when, tr, nowMs);
  const winA = Boolean(m.winner && m.winner === m.teamA);
  const winB = Boolean(m.winner && m.winner === m.teamB);
  const pcsCount = m.pcIds?.length ?? 0;
  return (
    <button type="button" className={`trnv-match ${view.when.kind}${active ? ' active' : ''}`} aria-pressed={active} onClick={onPick}>
      <span className="trnv-match-top">
        <span className="trnv-match-no">#{view.number}</span>
        <span className={`viz-tag ${tag.cls}`}>{tag.text}</span>
      </span>
      <span className={`trnv-team${winA ? ' win' : m.winner ? ' lose' : ''}${view.a.kind === 'team' ? '' : ' ghost'}`}>
        <span className="trnv-team-name">{teamText(view.a, tr)}</span>
        <b>{m.scoreA ?? ''}</b>
      </span>
      <span className={`trnv-team${winB ? ' win' : m.winner ? ' lose' : ''}${view.b.kind === 'team' ? '' : ' ghost'}`}>
        <span className="trnv-team-name">{teamText(view.b, tr)}</span>
        <b>{m.scoreB ?? ''}</b>
      </span>
      <span className="trnv-match-foot">
        {when && <span className="trnv-when">{when}</span>}
        {pcsCount > 0 && <span className="dim">{tr('trnViz.pcsCount', { count: pcsCount })}</span>}
      </span>
    </button>
  );
}

function riskTitle(plan: ReservePlan, tr: Tr): string {
  if (plan.level === 'ok') return tr('trnViz.risk.okTitle');
  if (plan.playerClash.length > 0) return tr('trnViz.risk.clashTitle');
  return tr(plan.level === 'err' ? 'trnViz.risk.errTitle' : 'trnViz.risk.warnTitle');
}

/** The bracket on the hall plan, closed until asked for; clashes with players are named on the closed panel too. */
export function TournamentsViz(p: TournamentsVizProps) {
  const { t } = useI18n();
  const tr: Tr = (k, params) => t(k as never, params);
  const nowMs = useNow(30_000).getTime();
  const plan = useMemo(
    () => planReserve({ tournament: p.tournament, matchId: null, pcs: p.pcs, runtimes: p.runtimes, nowMs, all: p.tournaments }),
    [p.tournament, p.pcs, p.runtimes, nowMs, p.tournaments],
  );
  const waiting = p.tournament.status !== 'finished';
  return (
    <VizPanel
      id="tournaments"
      icon={<Trophy size={17} />}
      title={tr('trnViz.title')}
      hint={tr('trnViz.panelHint')}
      badge={waiting && plan.level !== 'ok' && <span className={`viz-tag ${plan.level}`}>{riskTitle(plan, tr)}</span>}
    >
      {() => <TournamentPlan {...p} />}
    </VizPanel>
  );
}

function TournamentPlan(p: TournamentsVizProps) {
  const { t } = useI18n();
  const tr: Tr = (k, params) => t(k as never, params);
  const nowMs = useNow(30_000).getTime();
  const trn = p.tournament;

  // TournamentsView mounts this with key={tournament.id}, so another tournament opens on its own next match.
  const [sel, setSel] = useState<string | null>(() => defaultMatchId(trn.matches));
  const [confirming, setConfirming] = useState(false);
  // Regenerated matches get new ids: fall back to the whole tournament.
  const matchId = sel && trn.matches.some((m) => m.id === sel) ? sel : null;

  const columns = useMemo(() => bracketColumns(trn), [trn]);
  const view = useMemo(() => columns.flatMap((c) => c.matches.map((v) => ({ v, col: c }))).find((x) => x.v.match.id === matchId) ?? null, [columns, matchId]);
  const plan = useMemo(
    () => planReserve({ tournament: trn, matchId, pcs: p.pcs, runtimes: p.runtimes, nowMs, all: p.tournaments }),
    [trn, matchId, p.pcs, p.runtimes, nowMs, p.tournaments],
  );
  const looks = hallLooks(plan, tr, nowMs);

  const startLabel = clockLabel(trn.startAt, nowMs);
  const teamAName = view ? teamText(view.v.a, tr) : '';
  const teamBName = view ? teamText(view.v.b, tr) : '';

  // Hall legend: only what is on the plan.
  const legend: Array<{ tone: HallTone; label: string; dashed?: boolean }> = [];
  if (plan.matchHasPcs) {
    legend.push({ tone: 'violet', label: tr('trnViz.legend.teamA', { name: teamAName }) });
    if (plan.rows.some((r) => r.role === 'b')) legend.push({ tone: 'accent', label: tr('trnViz.legend.teamB', { name: teamBName }) });
    if (plan.rows.some((r) => r.role === 'other')) legend.push({ tone: 'muted', label: tr('trnViz.legend.otherTournament') });
  } else if (plan.scope.length > 0) {
    legend.push({ tone: 'accent', label: tr('trnViz.legend.tournament') });
  }
  if (plan.playerClash.length > 0 || plan.service.length > 0) legend.push({ tone: 'err', label: tr('trnViz.legend.clash') });
  if (plan.rows.some((r) => r.clash === 'booking')) legend.push({ tone: 'warn', label: tr('trnViz.legend.booking') });
  if (plan.rows.some((r) => r.now === 'offline' || r.now === 'missing')) legend.push({ tone: 'muted', label: tr('trnViz.legend.offline'), dashed: true });
  if (plan.moves.some((m) => m.to !== null)) legend.push({ tone: 'ok', label: tr('trnViz.legend.move') });

  // Risks, worst first.
  const risks: Array<{ lvl: 'err' | 'warn' | 'info'; text: string }> = [];
  if (plan.mode === 'reserve' && plan.otherActive) risks.push({ lvl: 'err', text: tr('trnViz.risk.otherActive', { name: plan.otherActive.name }) });
  if (plan.heldCount === 0) risks.push({ lvl: 'err', text: tr('trnViz.risk.noPcs') });
  if (plan.playerClash.length > 0) {
    const pcs = list(plan.playerClash);
    if (plan.mode === 'held') risks.push({ lvl: 'err', text: tr('trnViz.risk.playersHeld', { pcs }) });
    else if (plan.started) risks.push({ lvl: 'err', text: tr('trnViz.risk.playersStarted', { pcs, time: startLabel }) });
    else risks.push({ lvl: 'warn', text: tr('trnViz.risk.playersSoon', { pcs, time: startLabel, in: inText(plan.startMs - nowMs, tr) }) });
    for (const mv of plan.moves) {
      if (mv.to === null) risks.push({ lvl: 'warn', text: tr('trnViz.risk.noSeat', { from: mv.from }) });
      else if (mv.sameZone || !mv.zone) risks.push({ lvl: 'info', text: tr('trnViz.risk.move', { from: mv.from, to: mv.to }) });
      else risks.push({ lvl: 'info', text: tr('trnViz.risk.moveOtherZone', { from: mv.from, to: mv.to, zone: mv.zone }) });
    }
  }
  if (plan.service.length > 0) risks.push({ lvl: 'err', text: tr('trnViz.risk.service', { pcs: list(plan.service) }) });
  for (const id of plan.bookingClash) {
    const b = plan.rows.find((r) => r.id === id)?.booking;
    if (b) risks.push({ lvl: 'warn', text: tr('trnViz.risk.booking', { pc: id, from: clockLabel(b.from, nowMs), to: clockLabel(b.to, nowMs) }) });
  }
  if (plan.offline.length > 0) risks.push({ lvl: 'warn', text: tr('trnViz.risk.offline', { pcs: list(plan.offline) }) });
  if (plan.unknown.length > 0) risks.push({ lvl: 'warn', text: tr('trnViz.risk.unknown', { pcs: list(plan.unknown) }) });
  if (plan.missing.length > 0) risks.push({ lvl: 'warn', text: tr('trnViz.risk.missing', { pcs: list(plan.missing) }) });
  if (plan.notInTournament.length > 0) risks.push({ lvl: 'warn', text: tr('trnViz.risk.notInTournament', { pcs: list(plan.notInTournament) }) });
  if (plan.match && !plan.matchHasPcs) risks.push({ lvl: 'info', text: tr('trnViz.risk.matchNoPcs') });
  if (plan.matchDone) risks.push({ lvl: 'info', text: tr('trnViz.risk.done') });

  // What the action does (the real Start / Finish of the tournament).
  const tvNames = trn.screenIds.map((id) => {
    const s = p.screens.find((x) => x.id === id);
    return s?.name ? `${s.name} (${id})` : id;
  });
  const afterNotes: Array<{ icon: ReactNode; text: string }> = [];
  if (plan.mode === 'reserve') {
    afterNotes.push({ icon: <Lock size={14} />, text: tr('trnViz.after.immediately', { time: startLabel }) });
    afterNotes.push({
      icon: <Tv size={14} />,
      text: tvNames.length > 0 ? tr('trnViz.after.tv', { screens: tvNames.join(', ') }) : tr('trnViz.after.tvAll'),
    });
    if (plan.heldCount > 0) {
      afterNotes.push({
        icon: <Users size={14} />,
        text:
          plan.notifyAtMs > nowMs
            ? tr('trnViz.after.notify', { time: clockLabel(plan.notifyAtMs, nowMs) })
            : tr('trnViz.after.notifyNow'),
      });
      afterNotes.push({ icon: <CalendarClock size={14} />, text: tr('trnViz.after.queue') });
    }
  } else {
    afterNotes.push({ icon: <Tv size={14} />, text: tr('trnViz.after.tvRestore') });
  }

  const inMatch = plan.matchHasPcs ? plan.scope.filter((id) => trn.pcIds.includes(id)).length : 0;
  const blocked = p.busy || plan.heldCount === 0 || Boolean(plan.otherActive);
  const needsConfirm = plan.playerClash.length > 0 || plan.service.length > 0 || plan.bookingClash.length > 0;
  const reserve = () => (needsConfirm ? setConfirming(true) : p.onReserve());

  const pickPc = (pcId: number) => {
    const id = matchOfPc(trn.matches, pcId);
    if (id) setSel(id);
  };

  return (
    <div className="trnv">
      <div className="viz-card trnv-bracket-card">
        <div className="trnv-head">
          <span className="dim trnv-start">{tr('trnViz.startAt', { time: startLabel })}</span>
          <span className="spacer" />
          <button type="button" className={`viz-chip${matchId === null ? ' active' : ''}`} aria-pressed={matchId === null} onClick={() => setSel(null)}>
            {tr('trnViz.wholeTournament')}
          </button>
        </div>
        <div className="hint trnv-hint">{tr('trnViz.hint')}</div>
        {columns.length === 0 ? (
          <div className="muted trnv-empty">{tr('trnViz.noMatches')}</div>
        ) : (
          <div className="trnv-bracket">
            {columns.map((col) => (
              <div key={col.round} className="trnv-col">
                <div className="trnv-col-title">{roundTitle(col, tr)}</div>
                <div className="trnv-col-body">
                  {col.matches.map((v) => (
                    <MatchCard key={v.match.id} view={v} active={v.match.id === matchId} tr={tr} nowMs={nowMs} onPick={() => setSel(v.match.id)} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="trnv-body">
        <div className="viz-card trnv-hall">
          {legend.length > 0 && <HallLegend items={legend} />}
          <HallMini looks={looks} onPick={pickPc} maxHeight={480} ariaLabel={tr('trnViz.hallAria')} />
        </div>

        <div className="trnv-side">
          <div className="viz-card">
            {view ? (
              <>
                <div className="viz-card-cap">
                  {roundTitle(view.col, tr)} · {tr('trnViz.matchNo', { n: view.v.number })}
                </div>
                <div className="viz-card-title">
                  {teamAName} — {teamBName}
                </div>
                <div className="trnv-sub">
                  <span className={`viz-tag ${statusTag(view.v.when, tr).cls}`}>{statusTag(view.v.when, tr).text}</span>
                  {whenText(view.v.when, tr, nowMs) && <span>{whenText(view.v.when, tr, nowMs)}</span>}
                  {plan.matchHasPcs && <span>{tr('trnViz.pcsCount', { count: plan.scope.length })}</span>}
                </div>
              </>
            ) : (
              <>
                <div className="viz-card-cap">{tr('trnViz.wholeTournament')}</div>
                <div className="viz-card-title">{trn.name}</div>
                <div className="trnv-sub">
                  {trn.game && <span>{trn.game}</span>}
                  <span>{tr('trnViz.startAt', { time: startLabel })}</span>
                  <span>{tr('trnViz.pcsCount', { count: trn.pcIds.length })}</span>
                </div>
              </>
            )}
          </div>

          <div className="viz-card">
            <div className="viz-card-cap">{tr('trnViz.ba.title')}</div>
            <div className="viz-ba">
              <div className="viz-ba-side">
                <span className="viz-ba-cap">{tr('trnViz.ba.now')}</span>
                <span className="viz-ba-value">{tr('trnViz.pcsCount', { count: plan.scope.length })}</span>
                {plan.mode === 'held' && <span className="trnv-ba-text">{tr('trnViz.ba.heldSince', { time: startLabel })}</span>}
                <span className="trnv-tags">
                  {NOW_TAG.filter((x) => plan.counts[x.now] > 0).map((x) => (
                    <span key={x.now} className={`viz-tag ${x.cls}`}>
                      {tr(x.key, { count: plan.counts[x.now] })}
                    </span>
                  ))}
                  {plan.bookingClash.length > 0 && <span className="viz-tag warn">{tr('trnViz.tag.booking', { count: plan.bookingClash.length })}</span>}
                </span>
              </div>
              <ArrowRight size={22} className="viz-ba-arrow" />
              <div className="viz-ba-side after">
                <span className="viz-ba-cap">{plan.mode === 'held' ? tr('trnViz.ba.afterFinish') : tr('trnViz.ba.after')}</span>
                <span className="viz-ba-value">{tr('trnViz.pcsCount', { count: plan.heldCount })}</span>
                <span className="trnv-ba-text">{plan.mode === 'held' ? tr('trnViz.ba.released') : tr('trnViz.ba.heldFrom', { time: startLabel })}</span>
                {plan.mode === 'reserve' && plan.matchHasPcs && <span className="trnv-ba-text dim">{tr('trnViz.ba.ofThem', { count: inMatch })}</span>}
              </div>
            </div>
            <ul className="trnv-notes">
              {afterNotes.map((n) => (
                <li key={n.text}>
                  {n.icon}
                  <span>{n.text}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className={`viz-risk ${plan.level}`}>
            <div className="viz-risk-title">
              {plan.level === 'ok' ? <CircleCheck size={13} /> : <TriangleAlert size={13} />} {riskTitle(plan, tr)}
            </div>
            {risks.length > 0 ? (
              <ul className="trnv-risks">
                {risks.map((r) => (
                  <li key={r.text} className={r.lvl}>
                    {r.text}
                  </li>
                ))}
              </ul>
            ) : (
              <span>{tr('trnViz.risk.none')}</span>
            )}
            <div className="viz-actions">
              {plan.mode === 'reserve' ? (
                <button type="button" className={`btn ${plan.level === 'ok' ? 'primary' : 'warn-solid'}`} disabled={blocked} onClick={reserve}>
                  {p.busy ? <LoaderCircle size={14} className="spin" /> : <Lock size={14} />}
                  {tr('trnViz.reserveBtn', { count: plan.heldCount })}
                </button>
              ) : (
                <button type="button" className="btn danger" disabled={p.busy} onClick={p.onFinish}>
                  {p.busy ? <LoaderCircle size={14} className="spin" /> : <Square size={14} />}
                  {tr('trn.finishBtn')}
                </button>
              )}
            </div>
            <span className="dim trnv-action-hint">{plan.mode === 'reserve' ? tr('trnViz.reserveHint') : tr('trnViz.finishHint')}</span>
          </div>
        </div>
      </div>

      {confirming && (
        <ConfirmDialog
          title={tr('trnViz.confirmTitle')}
          text={
            <ul className="trnv-risks">
              {risks
                .filter((r) => r.lvl !== 'info')
                .map((r) => (
                  <li key={r.text} className={r.lvl}>
                    {r.text}
                  </li>
                ))}
            </ul>
          }
          confirmLabel={tr('trnViz.confirmBtn', { count: plan.heldCount })}
          onConfirm={p.onReserve}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
