/**
 * Pure logic for the tournaments "visual v2" screen: bracket columns from the saved matches, and the
 * "before -> after" plan of reserving the tournament's PCs (who sits there now, clashes, where players could move).
 * No React, no IPC: TournamentsViz feeds it real data (tournament, PC records, runtimes) and renders the result.
 */
import {
  BYE_PARTICIPANT,
  type PcRecord,
  type PcReservation,
  type PcRuntime,
  type Tournament,
  type TournamentMatch,
} from '@vade/protocol';
import type { HallPcLook } from './HallMini';

export type Tr = (k: string, p?: Record<string, string | number>) => string;

/* ------------------------------------------------------------------ */
/* Bracket                                                             */
/* ------------------------------------------------------------------ */

export type RoundKind = 'final' | 'semi' | 'quarter' | 'eighth' | 'round';

/** One side of a match card: a team, a bye, the winner of an earlier match, or not known yet. */
export type TeamSlot =
  | { kind: 'team'; name: string }
  | { kind: 'bye' }
  | { kind: 'winnerOf'; n: number }
  | { kind: 'tbd' };

/** When a match is played, as far as the model knows (matches have no own time, only the tournament start). */
export type MatchWhen =
  | { kind: 'done' }
  | { kind: 'bye' }
  | { kind: 'live' }
  | { kind: 'start'; iso: string }
  | { kind: 'after'; a?: number; b?: number }
  | { kind: 'afterRound'; round: number };

export interface BracketMatchView {
  match: TournamentMatch;
  /** 1-based number across the tournament (by round, then slot) */
  number: number;
  a: TeamSlot;
  b: TeamSlot;
  when: MatchWhen;
}

export interface BracketColumn {
  round: number;
  kind: RoundKind;
  matches: BracketMatchView[];
}

const isBye = (name: string | undefined) => (name ?? '').toUpperCase() === BYE_PARTICIPANT;

/** Rounds as columns. Bracket rounds are named from the end (final, semi-finals, ...); table rounds are numbered. */
export function bracketColumns(t: Pick<Tournament, 'format' | 'matches' | 'startAt'>): BracketColumn[] {
  const sorted = [...t.matches].sort((x, y) => x.round - y.round || x.slot - y.slot);
  const numberOf = new Map<string, number>();
  sorted.forEach((m, i) => numberOf.set(m.id, i + 1));
  const at = (round: number, slot: number) => sorted.find((m) => m.round === round && m.slot === slot);
  const rounds = [...new Set(sorted.map((m) => m.round))].sort((x, y) => x - y);
  const firstRound = rounds[0] ?? 1;
  const lastRound = rounds[rounds.length - 1] ?? 1;
  const bracket = t.format === 'single_elimination';

  const kindOf = (round: number): RoundKind => {
    if (!bracket) return 'round';
    const fromEnd = lastRound - round;
    if (fromEnd === 0) return 'final';
    if (fromEnd === 1) return 'semi';
    if (fromEnd === 2) return 'quarter';
    if (fromEnd === 3) return 'eighth';
    return 'round';
  };

  return rounds.map((round) => ({
    round,
    kind: kindOf(round),
    matches: sorted
      .filter((m) => m.round === round)
      .map((m) => {
        const feedA = bracket && round > firstRound ? at(round - 1, m.slot * 2) : undefined;
        const feedB = bracket && round > firstRound ? at(round - 1, m.slot * 2 + 1) : undefined;
        const slotOf = (name: string, feed: TournamentMatch | undefined): TeamSlot => {
          if (isBye(name)) return { kind: 'bye' };
          if (name) return { kind: 'team', name };
          if (feed) return { kind: 'winnerOf', n: numberOf.get(feed.id) ?? 0 };
          return { kind: 'tbd' };
        };
        let when: MatchWhen;
        if (m.status === 'done') when = isBye(m.teamA) || isBye(m.teamB) ? { kind: 'bye' } : { kind: 'done' };
        else if (m.status === 'live') when = { kind: 'live' };
        else if (round === firstRound) when = { kind: 'start', iso: t.startAt };
        else if (bracket) when = { kind: 'after', a: feedA ? numberOf.get(feedA.id) : undefined, b: feedB ? numberOf.get(feedB.id) : undefined };
        else when = { kind: 'afterRound', round: round - 1 };
        return { match: m, number: numberOf.get(m.id) ?? 0, a: slotOf(m.teamA, feedA), b: slotOf(m.teamB, feedB), when };
      }),
  }));
}

/** A match's PCs split into the two teams: the first half plays for team A, the rest for team B (as the generator assigns them). */
export function splitTeams(pcIds: number[] | undefined): { a: number[]; b: number[] } {
  const ids = pcIds ?? [];
  const half = Math.ceil(ids.length / 2);
  return { a: ids.slice(0, half), b: ids.slice(half) };
}

/** The match the screen opens on: the live one, else the next playable one. */
export function defaultMatchId(matches: TournamentMatch[]): string | null {
  const playable = (m: TournamentMatch) => Boolean(m.teamA && m.teamB && !isBye(m.teamA) && !isBye(m.teamB));
  const live = matches.find((m) => m.status === 'live' && playable(m));
  if (live) return live.id;
  const next = matches.filter((m) => m.status === 'pending' && playable(m)).sort((a, b) => a.round - b.round || a.slot - b.slot)[0];
  return next?.id ?? null;
}

/** The match that uses a PC (live first, then upcoming, then played), for picking a match by clicking the hall. */
export function matchOfPc(matches: TournamentMatch[], pcId: number): string | null {
  const order = { live: 0, pending: 1, done: 2 } as const;
  const hit = matches
    .filter((m) => (m.pcIds ?? []).includes(pcId))
    .sort((a, b) => order[a.status] - order[b.status] || a.round - b.round || a.slot - b.slot)[0];
  return hit?.id ?? null;
}

/* ------------------------------------------------------------------ */
/* Reserve plan                                                        */
/* ------------------------------------------------------------------ */

/** What a PC is doing right now. */
export type PcNow = 'free' | 'occupied' | 'unknown' | 'offline' | 'service' | 'missing';

export function pcNow(pc: PcRecord | undefined, rt: PcRuntime | undefined): PcNow {
  if (!pc) return 'missing';
  if (pc.serviceNote?.outOfService) return 'service';
  if (!rt || rt.link !== 'online' || !rt.status) return 'offline';
  return rt.status.occupancy ?? 'unknown';
}

/** A separate booking (ReservationModal) that is still ahead and reaches into the tournament's time. */
export function bookingClashes(res: PcReservation | null | undefined, holdFromMs: number, nowMs: number): boolean {
  if (!res) return false;
  const from = Date.parse(res.from);
  const to = Date.parse(res.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return false;
  return to > Math.max(holdFromMs, nowMs);
}

/** Any booking that is not over yet: such a PC is no good for moving a player to. */
function bookingPending(res: PcReservation | null | undefined, nowMs: number): boolean {
  if (!res) return false;
  const to = Date.parse(res.to);
  return Number.isFinite(to) && to > nowMs;
}

export type SeatRole = 'a' | 'b' | 't' | 'other';
export type SeatClash = 'player' | 'booking' | 'service';

export interface SeatRow {
  id: number;
  role: SeatRole;
  now: PcNow;
  zone: string | null;
  /** The separate booking that reaches into the tournament's time */
  booking: PcReservation | null;
  clash: SeatClash | null;
}

export interface SeatMove {
  from: number;
  /** Free PC the player could move to; null when there is none */
  to: number | null;
  zone: string | null;
  sameZone: boolean;
}

export interface ReservePlan {
  /** 'reserve': Start would hold the PCs; 'held': the tournament is active and already holds them */
  mode: 'reserve' | 'held';
  match: TournamentMatch | null;
  matchDone: boolean;
  /** The selected match has PCs of its own (otherwise the whole tournament is in focus) */
  matchHasPcs: boolean;
  /** PCs in focus: the match's PCs, or the tournament's */
  scope: number[];
  /** Scope rows first, then the tournament's other PCs (role 'other') */
  rows: SeatRow[];
  counts: Record<PcNow, number>;
  playerClash: number[];
  bookingClash: number[];
  service: number[];
  offline: number[];
  unknown: number[];
  missing: number[];
  /** Match PCs that are not in the tournament's list: Start will not hold them */
  notInTournament: number[];
  /** PCs Start holds: the tournament's list */
  heldCount: number;
  startMs: number;
  /** The tournament's start time has come */
  started: boolean;
  /** When the T-10 min reminder fires (it fires at once if that moment has passed) */
  notifyAtMs: number;
  moves: SeatMove[];
  otherActive: Tournament | null;
  level: 'ok' | 'warn' | 'err';
}

export interface PlanInput {
  tournament: Tournament;
  /** Selected match; null = the whole tournament */
  matchId: string | null;
  /** Gaming PCs (display PCs excluded) */
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  nowMs: number;
  /** All tournaments, to see whether another one is running */
  all?: Tournament[];
}

const T10_MS = 10 * 60_000;
const uniq = (ids: number[]) => [...new Set(ids)];

/** Free PCs players on clashing PCs could move to: same zone first, then the nearest number. Each PC is offered once. */
export function suggestMoves(
  clashIds: number[],
  pcs: PcRecord[],
  runtimes: Record<number, PcRuntime>,
  excluded: Set<number>,
  nowMs: number,
): SeatMove[] {
  const byId = new Map(pcs.map((p) => [p.id, p]));
  const taken = new Set<number>();
  const pool = pcs.filter((p) => !excluded.has(p.id) && pcNow(p, runtimes[p.id]) === 'free' && !bookingPending(p.reservation, nowMs));
  return clashIds.map((from) => {
    const zone = byId.get(from)?.zone ?? null;
    const best = pool
      .filter((p) => !taken.has(p.id))
      .sort((x, y) => {
        const sx = x.zone === zone ? 0 : 1;
        const sy = y.zone === zone ? 0 : 1;
        return sx - sy || Math.abs(x.id - from) - Math.abs(y.id - from) || x.id - y.id;
      })[0];
    if (!best) return { from, to: null, zone: null, sameZone: false };
    taken.add(best.id);
    return { from, to: best.id, zone: best.zone ?? null, sameZone: best.zone === zone };
  });
}

export function planReserve(input: PlanInput): ReservePlan {
  const { tournament: t, pcs, runtimes, nowMs } = input;
  const byId = new Map(pcs.map((p) => [p.id, p]));
  const match = input.matchId ? (t.matches.find((m) => m.id === input.matchId) ?? null) : null;
  const matchPcs = uniq(match?.pcIds ?? []);
  const matchHasPcs = matchPcs.length > 0;
  const tournamentPcs = uniq(t.pcIds);
  const teams = splitTeams(matchPcs);
  const scope = matchHasPcs ? matchPcs : tournamentPcs;
  const matchDone = match?.status === 'done';
  const mode: ReservePlan['mode'] = t.status === 'active' ? 'held' : 'reserve';
  const startMs = Number.isFinite(Date.parse(t.startAt)) ? Date.parse(t.startAt) : nowMs;
  const started = nowMs >= startMs;

  const rowOf = (id: number, role: SeatRole): SeatRow => {
    const pc = byId.get(id);
    const now = pcNow(pc, runtimes[id]);
    const booking = pc && bookingClashes(pc.reservation, startMs, nowMs) ? (pc.reservation ?? null) : null;
    let clash: SeatClash | null = null;
    if (role !== 'other' && !matchDone) {
      if (now === 'occupied') clash = 'player';
      else if (now === 'service') clash = 'service';
      else if (booking) clash = 'booking';
    }
    return { id, role, now, zone: pc?.zone ?? null, booking, clash };
  };

  const scopeRows = scope.map((id) => rowOf(id, matchHasPcs ? (teams.a.includes(id) ? 'a' : 'b') : 't'));
  const otherRows = matchHasPcs ? tournamentPcs.filter((id) => !scope.includes(id)).map((id) => rowOf(id, 'other')) : [];
  const rows = [...scopeRows, ...otherRows];

  const counts: Record<PcNow, number> = { free: 0, occupied: 0, unknown: 0, offline: 0, service: 0, missing: 0 };
  for (const r of scopeRows) counts[r.now] += 1;
  const pick = (f: (r: SeatRow) => boolean) => scopeRows.filter(f).map((r) => r.id);

  const playerClash = pick((r) => r.clash === 'player');
  const bookingClash = pick((r) => r.clash === 'booking' || (r.clash !== null && r.booking !== null));
  const service = pick((r) => r.clash === 'service');
  const offline = matchDone ? [] : pick((r) => r.now === 'offline');
  const unknown = matchDone ? [] : pick((r) => r.now === 'unknown');
  const missing = pick((r) => r.now === 'missing');
  const notInTournament = matchHasPcs ? matchPcs.filter((id) => !tournamentPcs.includes(id)) : [];
  const excluded = new Set<number>([...tournamentPcs, ...scope]);
  const moves = suggestMoves(playerClash, pcs, runtimes, excluded, nowMs);
  const otherActive = (input.all ?? []).find((x) => x.status === 'active' && x.id !== t.id) ?? null;

  let level: ReservePlan['level'] = 'ok';
  if (
    bookingClash.length > 0 ||
    playerClash.length > 0 ||
    offline.length > 0 ||
    unknown.length > 0 ||
    missing.length > 0 ||
    notInTournament.length > 0
  ) {
    level = 'warn';
  }
  if (
    (mode === 'reserve' && otherActive) ||
    tournamentPcs.length === 0 ||
    service.length > 0 ||
    (playerClash.length > 0 && (started || mode === 'held'))
  ) {
    level = 'err';
  }

  return {
    mode,
    match,
    matchDone,
    matchHasPcs,
    scope,
    rows,
    counts,
    playerClash,
    bookingClash,
    service,
    offline,
    unknown,
    missing,
    notInTournament,
    heldCount: tournamentPcs.length,
    startMs,
    started,
    notifyAtMs: startMs - T10_MS,
    moves,
    otherActive,
    level,
  };
}

/* ------------------------------------------------------------------ */
/* Hall looks                                                          */
/* ------------------------------------------------------------------ */

const ROLE_TITLE_KEY: Record<SeatRole, string> = {
  a: 'trnViz.pc.a',
  b: 'trnViz.pc.b',
  t: 'trnViz.pc.t',
  other: 'trnViz.pc.other',
};

const NOW_KEY: Record<PcNow, string> = {
  free: 'trnViz.now.free',
  occupied: 'trnViz.now.occupied',
  unknown: 'trnViz.now.unknown',
  offline: 'trnViz.now.offline',
  service: 'trnViz.now.service',
  missing: 'trnViz.now.missing',
};

/** "HH:MM" today, "DD.MM HH:MM" on another day (24-hour clock, local time). */
export function clockLabel(iso: string | number, nowMs: number): string {
  const ms = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date(nowMs).toDateString() ? time : `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${time}`;
}

/** Per-PC look on the hall: team A violet, team B accent, clashes red/amber with "!", free move targets green. */
export function hallLooks(plan: ReservePlan, tr: Tr, nowMs: number): Record<number, HallPcLook> {
  const looks: Record<number, HallPcLook> = {};
  for (const r of plan.rows) {
    const base = tr(ROLE_TITLE_KEY[r.role], { id: r.id });
    const state = r.booking
      ? `${tr(NOW_KEY[r.now])}; ${tr('trnViz.now.booking', { from: clockLabel(r.booking.from, nowMs), to: clockLabel(r.booking.to, nowMs) })}`
      : tr(NOW_KEY[r.now]);
    const look: HallPcLook = {
      tone: r.role === 'a' ? 'violet' : 'accent',
      badge: r.role === 'a' ? 'A' : r.role === 'b' ? 'B' : undefined,
      dim: r.role === 'other',
      dashed: r.now === 'offline' || r.now === 'missing',
      title: `${base} · ${state}`,
    };
    if (r.clash === 'player' || r.clash === 'service') {
      look.tone = 'err';
      look.badge = '!';
      look.badgeTone = 'err';
    } else if (r.clash === 'booking') {
      look.tone = 'warn';
      look.badge = '!';
      look.badgeTone = 'warn';
    }
    looks[r.id] = look;
  }
  for (const m of plan.moves) {
    if (m.to === null || looks[m.to]) continue;
    looks[m.to] = { tone: 'ok', title: tr('trnViz.pc.move', { id: m.to, from: m.from }) };
  }
  return looks;
}
