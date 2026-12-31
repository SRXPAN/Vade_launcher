/** Logic of the simple "Tournaments" tab: players, pairs, computers, results and their correction. No React, no IPC. */
import {
  advanceBracketMatch,
  BYE_PARTICIPANT,
  computeTournamentStandings,
  generateSingleEliminationBracket,
  generateTableMatches,
  jsonEqual,
  resolveBracketSize,
  sanitizeTournament,
  type PcRecord,
  type PcRuntime,
  type Tournament,
  type TournamentMatch,
} from '@vade/protocol';
import type { TvScreenStatus } from '../../shared/api';
import { bookingClashes, pcNow, type PcNow } from '../viz/tournamentsPlan';

export type Step = 1 | 2 | 3 | 4;
/** The most the data format keeps. */
export const MAX_PLAYERS = 16;
const MIN = 60_000;
const DAY_MIN = 24 * 60;

/* ---------- a new tournament ---------- */

const GAMES = ['CS2', 'Dota 2', 'Valorant', 'PUBG', 'EA FC'];

/** Games as buttons: those the club has already played first. */
export function gameChoices(list: Tournament[]): string[] {
  const seen = new Set<string>();
  return [...byStart(list).map((x) => x.game), ...GAMES].filter((g) => g && !seen.has(g.toLowerCase()) && seen.add(g.toLowerCase())).slice(0, 6);
}

/** The next full hour, at least half an hour from now: there is time to write the players down. */
export function firstStart(nowMs: number): string {
  const d = new Date(nowMs + 90 * MIN - 1);
  d.setMinutes(0, 0, 0);
  return d.toISOString();
}

/** Nothing is chosen for the worker except the TVs: an empty list would mean "every TV" anyway. */
export function newTournament(name: string, list: Tournament[], nowMs: number): Tournament {
  const iso = new Date(nowMs).toISOString();
  return {
    id: `trn-${nowMs.toString(36)}`,
    name,
    game: gameChoices(list)[0],
    startAt: firstStart(nowMs),
    pcIds: [],
    participants: [],
    format: 'single_elimination',
    matches: [],
    status: 'draft',
    screenIds: [],
    createdAt: iso,
    updatedAt: iso,
  };
}

/** Where to go on with a tournament that is being prepared: the first step that is not finished. */
export function firstOpenStep(t: Tournament): Step {
  if (!t.name.trim()) return 1;
  if (t.participants.length < 2) return 2;
  return t.pcIds.length === 0 ? 3 : 4;
}

/* ---------- start time (the clock of this PC, as in the detailed view) ---------- */

const pad = (n: number) => String(n).padStart(2, '0');
const at = (iso: string) => new Date(iso);

/** "2026-12-07" */
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const minutesOf = (iso: string) => at(iso).getHours() * 60 + at(iso).getMinutes();

export function dayAfter(nowMs: number, n: number): Date {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** The same time on another day; an unreadable day changes nothing. */
export function withDay(iso: string, key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const next = new Date(y, m - 1, d, at(iso).getHours(), at(iso).getMinutes());
  return y >= 2000 && Number.isFinite(next.getTime()) ? next.toISOString() : iso;
}

/** Another time on the same day. */
export function withMinutes(iso: string, minutes: number): string {
  const d = at(iso);
  const min = (minutes + DAY_MIN) % DAY_MIN;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(min / 60), min % 60).toISOString();
}

/** The 10-minute reminder of the main process: when it comes, or why it will not. */
export function reminder(t: Tournament, nowMs: number): { kind: 'at'; ms: number } | { kind: 'now' | 'past' | 'none' } {
  if (t.pcIds.length === 0 || t.notifiedT10) return { kind: 'none' };
  const start = Date.parse(t.startAt);
  if (start <= nowMs) return { kind: 'past' };
  return start - 10 * MIN <= nowMs ? { kind: 'now' } : { kind: 'at', ms: start - 10 * MIN };
}

/* ---------- players ---------- */

export interface AddResult {
  players: string[];
  added: string[];
  /** Already in the list */
  twice: string[];
  /** Did not fit */
  noRoom: string[];
  /** Names the program keeps for itself ("BYE") */
  bad: string[];
}

/** A name exactly as it will be stored; '' when it cannot be stored. */
const cleanName = (raw: string) => sanitizeTournament({ name: 'x', participants: [raw] })?.participants[0] ?? '';

/** Adds one name or a pasted list. "1. Name" loses its number when the whole list is numbered. */
export function addPlayers(current: string[], text: string): AddResult {
  const lines = text.split(/[\r\n\t;,]+/).map((s) => s.trim()).filter(Boolean);
  const numbered = lines.length > 1 && lines.every((s) => /^\d{1,2}[.)]\s*\S/.test(s));
  const res: AddResult = { players: [...current], added: [], twice: [], noRoom: [], bad: [] };
  for (const line of lines) {
    const raw = numbered ? line.replace(/^\d{1,2}[.)]\s*/, '') : line;
    const name = cleanName(raw);
    if (!name) res.bad.push(raw);
    else if (res.players.some((p) => p.toLowerCase() === name.toLowerCase())) res.twice.push(name);
    else if (res.players.length >= MAX_PLAYERS) res.noRoom.push(name);
    else {
      res.players.push(name);
      res.added.push(name);
    }
  }
  return res;
}

/** Another order = other pairs. */
export function shuffled(names: string[], random: () => number = Math.random): string[] {
  const out = [...names];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Places of the bracket: 4, 8 or 16. A table has as many as there are players. */
export const placesOf = (t: Tournament) => (t.format === 'table' ? t.participants.length : resolveBracketSize(t.participants.length));

/* ---------- pairs ---------- */

const isBye = (name: string) => name.toUpperCase() === BYE_PARTICIPANT;
/** Both players are known and real. */
export const isGame = (m: TournamentMatch) => Boolean(m.teamA && m.teamB) && !isBye(m.teamA) && !isBye(m.teamB);
export const isPlayed = (m: TournamentMatch) => m.status === 'done' && isGame(m);

export function freshMatches(t: Tournament): TournamentMatch[] {
  if (t.participants.length < 2) return [];
  return t.format === 'table' ? generateTableMatches(t.participants, t.pcIds) : generateSingleEliminationBracket(t.participants, t.pcIds);
}

/** Who meets whom at the beginning. */
const pairsOf = (t: Tournament, matches: TournamentMatch[]) =>
  matches
    .filter((m) => t.format === 'table' || m.round === 1)
    .map((m) => [m.id, m.teamA, m.teamB].join('\n'))
    .sort();

/**
 * The tournament with pairs that fit its players and computers, so that nobody has to press "generate". Pairs that still
 * fit are kept with everything entered in the detailed view; `saved` tells whether the computers were changed here.
 */
export function withMatches(t: Tournament, saved?: Tournament): Tournament {
  const fresh = freshMatches(t);
  if (!jsonEqual(pairsOf(t, fresh), pairsOf(t, t.matches))) return { ...t, matches: fresh };
  const used = t.matches.flatMap((m) => m.pcIds ?? []);
  const seated = used.every((id) => t.pcIds.includes(id)) && (used.length > 0 || t.pcIds.length === 0);
  if (seated && (!saved || jsonEqual(saved.pcIds, t.pcIds))) return t;
  return {
    ...t,
    matches: t.matches.map((m) => {
      if (isPlayed(m)) return m;
      const { pcIds: _old, ...rest } = m;
      const seats = fresh.find((x) => x.id === m.id)?.pcIds;
      return seats ? { ...rest, pcIds: seats } : rest;
    }),
  };
}

/** New pairs would throw away results somebody has entered. */
export const losesResults = (before: Tournament, after: Tournament) => before.matches.some(isPlayed) && !jsonEqual(pairsOf(before, before.matches), pairsOf(after, after.matches));

/* ---------- computers ---------- */

export type SeatState = PcNow | 'booked';

/** What is going on at a PC, for a choice of computers for `startAt`. */
export function seatState(pc: PcRecord | undefined, rt: PcRuntime | undefined, startAt: string, nowMs: number): SeatState {
  const now = pcNow(pc, rt);
  return (now === 'free' || now === 'offline') && bookingClashes(pc?.reservation, Date.parse(startAt), nowMs) ? 'booked' : now;
}

/** Fills the choice up to `count` with PCs nobody needs: free ones first, then those that are off. */
export function fillSeats(t: Tournament, count: number, pcs: PcRecord[], runtimes: Record<number, PcRuntime>, nowMs: number): number[] {
  const rank = (s: SeatState) => (s === 'free' ? 0 : s === 'offline' ? 1 : 2);
  const more = pcs
    .filter((p) => !t.pcIds.includes(p.id))
    .map((p) => ({ id: p.id, rank: rank(seatState(p, runtimes[p.id], t.startAt, nowMs)) }))
    .filter((p) => p.rank < 2)
    .sort((a, b) => a.rank - b.rank || a.id - b.id)
    .slice(0, Math.max(0, count - t.pcIds.length));
  return [...t.pcIds, ...more.map((p) => p.id)].sort((a, b) => a - b);
}

/* ---------- TVs ---------- */

export interface TvTarget {
  id: string;
  name: string;
  online: boolean;
  /** It says itself that it shows something else than the tournament */
  other: boolean;
}

/** The TVs of the tournament. No choice means all of them: that is how the start works. */
export function tvTargets(t: Tournament, screens: TvScreenStatus[]): TvTarget[] {
  const ids = t.screenIds.length > 0 ? t.screenIds : screens.map((s) => s.id);
  return ids.map((id) => {
    const s = screens.find((x) => x.id === id);
    return { id, name: s?.name || id, online: !!s?.online, other: !!s?.online && !!s.shown && s.shown.type !== 'tournament' };
  });
}

/** One TV on or off; null = the last one, which cannot be taken away. */
export function toggleTv(t: Tournament, id: string, screens: TvScreenStatus[]): string[] | null {
  const now = tvTargets(t, screens).map((x) => x.id);
  const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
  return next.length > 0 ? next : null;
}

/* ---------- results ---------- */

export type Outcome = 'a' | 'b' | 'draw';
export interface Score {
  a: number | null;
  b: number | null;
}

/** Why the score does not fit the pressed button; null = it fits (or there is no score). */
export function scoreProblem(outcome: Outcome, { a, b }: Score, table: boolean): 'half' | 'other' | 'equal' | 'notEqual' | null {
  if (a === null && b === null) return null;
  if (a === null || b === null) return 'half';
  if (outcome === 'draw') return a === b ? null : 'notEqual';
  // A bracket match may end 1:1 and be decided by penalties; a table has a draw for that.
  if (a === b) return table ? 'equal' : null;
  return a > b === (outcome === 'a') ? null : 'other';
}

export function withResult(t: Tournament, matchId: string, outcome: Outcome, score: Score): TournamentMatch[] {
  if (t.format !== 'table') {
    const m = t.matches.find((x) => x.id === matchId);
    // Not a number = no score: a score left from before must not stay under another winner.
    return advanceBracketMatch(t.matches, matchId, { scoreA: score.a ?? NaN, scoreB: score.b ?? NaN, winner: outcome === 'a' ? m?.teamA : m?.teamB, status: 'done' });
  }
  // advanceBracketMatch would write the winner into the next round, and a table has no next round to win.
  return t.matches.map((m) => {
    if (m.id !== matchId) return m;
    const { winner: _w, scoreA: _a, scoreB: _b, ...rest } = m;
    // Only an equal score makes a draw in the standings.
    const a = score.a ?? (outcome === 'draw' ? 0 : null);
    const b = score.b ?? (outcome === 'draw' ? 0 : null);
    return { ...rest, ...(a !== null && b !== null ? { scoreA: a, scoreB: b } : {}), ...(outcome === 'draw' ? {} : { winner: outcome === 'a' ? m.teamA : m.teamB }), status: 'done' as const };
  });
}

const nextOf = (t: Tournament, m: TournamentMatch) => (t.format === 'table' ? undefined : t.matches.find((x) => x.round === m.round + 1 && x.slot === Math.floor(m.slot / 2)));

/** 'later': the winner has already played the next match, so that one has to be corrected first. */
export function canUndo(t: Tournament, m: TournamentMatch): 'yes' | 'later' | 'no' {
  if (!isPlayed(m)) return 'no';
  return nextOf(t, m)?.status === 'done' ? 'later' : 'yes';
}

/** The match is to be played again, and its winner leaves the next round. */
export function withoutResult(t: Tournament, matchId: string): TournamentMatch[] {
  const target = t.matches.find((m) => m.id === matchId);
  if (!target || canUndo(t, target) !== 'yes') return t.matches;
  const next = nextOf(t, target);
  return t.matches.map((m) => {
    if (m.id !== matchId && m.id !== next?.id) return m;
    const { winner: _w, scoreA: _a, scoreB: _b, ...rest } = m;
    const open = { ...rest, status: 'pending' as const };
    if (m.id === matchId) return open;
    return target.slot % 2 === 0 ? { ...open, teamA: '' } : { ...open, teamB: '' };
  });
}

/** Matches that can be played now: the running one, then by round. */
export const playable = (t: Tournament) =>
  t.matches.filter((m) => m.status !== 'done' && isGame(m)).sort((x, y) => Number(y.status === 'live') - Number(x.status === 'live') || x.round - y.round || x.slot - y.slot);

export const matchesLeft = (t: Tournament) => t.matches.filter((m) => m.status !== 'done').length;

/** Who won. Several names: a table that ended equal. Empty: not decided. */
export function champions(t: Tournament): string[] {
  if (t.matches.length === 0) return [];
  if (t.format === 'table') {
    if (matchesLeft(t) > 0) return [];
    const rows = computeTournamentStandings(t.participants, t.matches);
    const key = (r: (typeof rows)[number]) => [r.points, r.wins, r.scoreFor - r.scoreAgainst].join();
    return rows.filter((r) => key(r) === key(rows[0])).map((r) => r.participant);
  }
  const last = Math.max(...t.matches.map((m) => m.round));
  const final = t.matches.find((m) => m.round === last);
  return final && isPlayed(final) && final.winner ? [final.winner] : [];
}

/** The newest first. */
export function byStart(list: Tournament[]): Tournament[] {
  return [...list].sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));
}
