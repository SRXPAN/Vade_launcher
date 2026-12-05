import type {
  PublicTournament,
  Tournament,
  TournamentFormat,
  TournamentMatch,
  TournamentMatchStatus,
  TournamentStanding,
  TournamentStatus,
} from './types';
import { sanitizeTimestampIso } from './warsawTime';

export const SUPPORTED_BRACKET_SIZES = [4, 8, 16] as const;
export const BYE_PARTICIPANT = 'BYE';

const CONTROL_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(CONTROL_RE, '').trim().slice(0, maxLen);
}

function cleanId(raw: unknown, fallback: string): string {
  const cleaned = cleanText(raw, 48).replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || fallback;
}

function cleanPcIds(raw: unknown, max = 64): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    if (out.length >= max) break;
    const n = Number(item);
    if (!Number.isInteger(n) || n < 1 || n > 999 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

function cleanParticipants(raw: unknown, max = 16): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= max) break;
    const name = cleanText(item, 60);
    if (!name || name.toUpperCase() === BYE_PARTICIPANT) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Chooses the smallest supported bracket size (`4`, `8`, or `16`) that fits `participantCount`. */
export function resolveBracketSize(participantCount: number): 4 | 8 | 16 {
  if (participantCount <= 4) return 4;
  if (participantCount <= 8) return 8;
  return 16;
}

/**
 * Generates a single-elimination bracket for `4`, `8`, or `16` slots.
 * Automatically propagates Round-1 `BYE` victories into Round 2.
 */
export function generateSingleEliminationBracket(participants: string[], pcIds: number[] = []): TournamentMatch[] {
  const clean = cleanParticipants(participants, 16);
  const cleanPcs = cleanPcIds(pcIds, 64);
  const size = resolveBracketSize(clean.length);
  const roundsTotal = Math.round(Math.log2(size));
  const round1MatchCount = size / 2;

  // Spread teams across teamA first, then teamB, so single byes land cleanly without BYE-vs-BYE when >= size/2 teams exist.
  const firstRoundPairs: Array<{ teamA: string; teamB: string }> = [];
  for (let slot = 0; slot < round1MatchCount; slot++) {
    const teamA = clean[slot] ?? BYE_PARTICIPANT;
    const teamB = clean[slot + round1MatchCount] ?? BYE_PARTICIPANT;
    firstRoundPairs.push({ teamA, teamB });
  }

  let matches: TournamentMatch[] = [];
  let pcCursor = 0;

  for (let round = 1; round <= roundsTotal; round++) {
    const count = size / 2 ** round;
    for (let slot = 0; slot < count; slot++) {
      const pair = round === 1 ? firstRoundPairs[slot] : { teamA: '', teamB: '' };
      let matchPcs: number[] | undefined;
      if (round === 1 && pair.teamA !== BYE_PARTICIPANT && pair.teamB !== BYE_PARTICIPANT && cleanPcs.length >= 2) {
        const a = cleanPcs[pcCursor % cleanPcs.length];
        const b = cleanPcs[(pcCursor + 1) % cleanPcs.length];
        matchPcs = a === b ? [a] : [a, b];
        pcCursor += 2;
      } else if (round === 1 && pair.teamA !== BYE_PARTICIPANT && pair.teamB !== BYE_PARTICIPANT && cleanPcs.length === 1) {
        matchPcs = [cleanPcs[0]];
      }
      matches.push({
        id: `r${round}-m${slot + 1}`,
        round,
        slot,
        teamA: pair.teamA,
        teamB: pair.teamB,
        ...(matchPcs ? { pcIds: matchPcs } : {}),
        status: 'pending',
      });
    }
  }

  // Auto-advance Round-1 BYE matches into Round 2.
  for (let slot = 0; slot < round1MatchCount; slot++) {
    const m = matches.find((x) => x.round === 1 && x.slot === slot);
    if (!m) continue;
    if (m.teamA !== BYE_PARTICIPANT && m.teamB === BYE_PARTICIPANT) {
      matches = advanceBracketMatch(matches, m.id, { winner: m.teamA, status: 'done' });
    } else if (m.teamB !== BYE_PARTICIPANT && m.teamA === BYE_PARTICIPANT) {
      matches = advanceBracketMatch(matches, m.id, { winner: m.teamB, status: 'done' });
    } else if (m.teamA === BYE_PARTICIPANT && m.teamB === BYE_PARTICIPANT) {
      matches = advanceBracketMatch(matches, m.id, { winner: BYE_PARTICIPANT, status: 'done' });
    }
  }

  return matches;
}

/**
 * Updates a match's scores/status/winner and propagates `winner` into the next bracket round cleanly.
 */
export function advanceBracketMatch(
  matches: TournamentMatch[],
  matchId: string,
  update: {
    scoreA?: number;
    scoreB?: number;
    winner?: string;
    status?: TournamentMatchStatus;
    pcIds?: number[];
  },
): TournamentMatch[] {
  const next = matches.map((m) => ({ ...m, ...(m.pcIds ? { pcIds: [...m.pcIds] } : {}) }));
  const target = next.find((m) => m.id === matchId);
  if (!target) return next;

  if (update.scoreA !== undefined) {
    target.scoreA = Number.isFinite(update.scoreA) ? Math.max(0, Math.round(update.scoreA)) : undefined;
  }
  if (update.scoreB !== undefined) {
    target.scoreB = Number.isFinite(update.scoreB) ? Math.max(0, Math.round(update.scoreB)) : undefined;
  }
  if (update.pcIds !== undefined) {
    const cleanPcs = cleanPcIds(update.pcIds, 16);
    if (cleanPcs.length > 0) target.pcIds = cleanPcs;
    else delete target.pcIds;
  }

  let resolvedWinner = update.winner !== undefined ? cleanText(update.winner, 60) : target.winner;
  if (
    update.winner === undefined &&
    (update.status === 'done' || target.status === 'done') &&
    typeof target.scoreA === 'number' &&
    typeof target.scoreB === 'number' &&
    target.scoreA !== target.scoreB
  ) {
    resolvedWinner = target.scoreA > target.scoreB ? target.teamA : target.teamB;
  }
  if (resolvedWinner) target.winner = resolvedWinner;
  else if (update.winner === '') delete target.winner;

  if (update.status) {
    target.status = update.status;
  } else if (resolvedWinner && resolvedWinner !== '') {
    target.status = 'done';
  }

  // Propagate winner into next round slot.
  const nextRound = target.round + 1;
  const nextSlot = Math.floor(target.slot / 2);
  const feedInto = next.find((m) => m.round === nextRound && m.slot === nextSlot);
  if (feedInto && target.status === 'done' && target.winner) {
    if (target.slot % 2 === 0) feedInto.teamA = target.winner;
    else feedInto.teamB = target.winner;
  }

  return next;
}

/** Generates round-robin matches (`format === 'table'`) for up to 16 participants. */
export function generateTableMatches(participants: string[], pcIds: number[] = []): TournamentMatch[] {
  const clean = cleanParticipants(participants, 16);
  const cleanPcs = cleanPcIds(pcIds, 64);
  if (clean.length < 2) return [];

  const list = clean.length % 2 === 0 ? [...clean] : [...clean, BYE_PARTICIPANT];
  const n = list.length;
  const rounds = n - 1;
  const matches: TournamentMatch[] = [];
  let pcCursor = 0;

  for (let r = 0; r < rounds; r++) {
    let slot = 0;
    for (let i = 0; i < n / 2; i++) {
      const teamA = list[i];
      const teamB = list[n - 1 - i];
      if (teamA === BYE_PARTICIPANT || teamB === BYE_PARTICIPANT) continue;
      let matchPcs: number[] | undefined;
      if (cleanPcs.length >= 2) {
        const a = cleanPcs[pcCursor % cleanPcs.length];
        const b = cleanPcs[(pcCursor + 1) % cleanPcs.length];
        matchPcs = a === b ? [a] : [a, b];
        pcCursor += 2;
      } else if (cleanPcs.length === 1) {
        matchPcs = [cleanPcs[0]];
      }
      matches.push({
        id: `t-r${r + 1}-m${slot + 1}`,
        round: r + 1,
        slot,
        teamA,
        teamB,
        ...(matchPcs ? { pcIds: matchPcs } : {}),
        status: 'pending',
      });
      slot += 1;
    }
    const last = list.pop()!;
    list.splice(1, 0, last);
  }

  return matches;
}

/** Computes sorted standings from participants and completed matches (3 pts win, 1 pt draw, 0 pt loss). */
export function computeTournamentStandings(participants: string[], matches: TournamentMatch[]): TournamentStanding[] {
  const byName = new Map<string, TournamentStanding>();
  const ensure = (name: string): TournamentStanding | null => {
    if (!name || name === BYE_PARTICIPANT) return null;
    const existing = byName.get(name);
    if (existing) return existing;
    const created: TournamentStanding = {
      participant: name,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      scoreFor: 0,
      scoreAgainst: 0,
      points: 0,
    };
    byName.set(name, created);
    return created;
  };

  for (const p of cleanParticipants(participants, 16)) ensure(p);

  for (const m of matches) {
    if (m.status !== 'done') continue;
    if (!m.teamA || !m.teamB || m.teamA === BYE_PARTICIPANT || m.teamB === BYE_PARTICIPANT) continue;
    const a = ensure(m.teamA);
    const b = ensure(m.teamB);
    if (!a || !b) continue;

    a.played += 1;
    b.played += 1;

    const sA = typeof m.scoreA === 'number' && Number.isFinite(m.scoreA) ? m.scoreA : null;
    const sB = typeof m.scoreB === 'number' && Number.isFinite(m.scoreB) ? m.scoreB : null;
    if (sA !== null && sB !== null) {
      a.scoreFor += sA;
      a.scoreAgainst += sB;
      b.scoreFor += sB;
      b.scoreAgainst += sA;
    }

    if (m.winner && m.winner === m.teamA) {
      a.wins += 1;
      a.points += 3;
      b.losses += 1;
    } else if (m.winner && m.winner === m.teamB) {
      b.wins += 1;
      b.points += 3;
      a.losses += 1;
    } else if (sA !== null && sB !== null) {
      if (sA > sB) {
        a.wins += 1;
        a.points += 3;
        b.losses += 1;
      } else if (sB > sA) {
        b.wins += 1;
        b.points += 3;
        a.losses += 1;
      } else {
        a.draws += 1;
        b.draws += 1;
        a.points += 1;
        b.points += 1;
      }
    }
  }

  return [...byName.values()].sort((x, y) => {
    if (y.points !== x.points) return y.points - x.points;
    if (y.wins !== x.wins) return y.wins - x.wins;
    const diffY = y.scoreFor - y.scoreAgainst;
    const diffX = x.scoreFor - x.scoreAgainst;
    if (diffY !== diffX) return diffY - diffX;
    return x.participant.localeCompare(y.participant);
  });
}

/** Picks the current live match or the next playable pending match. */
export function findNextTournamentMatch(matches: TournamentMatch[]): TournamentMatch | null {
  const playable = (m: TournamentMatch) =>
    Boolean(m.teamA && m.teamB && m.teamA !== BYE_PARTICIPANT && m.teamB !== BYE_PARTICIPANT);
  const live = matches.find((m) => m.status === 'live' && playable(m));
  if (live) return live;
  const pending = matches
    .filter((m) => m.status === 'pending' && playable(m))
    .sort((a, b) => a.round - b.round || a.slot - b.slot);
  return pending[0] ?? null;
}

function sanitizeMatch(raw: unknown, idx: number): TournamentMatch | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = cleanId(r.id, `m-${idx + 1}`);
  const round = Math.min(8, Math.max(1, Math.round(Number(r.round) || 1)));
  const slot = Math.min(64, Math.max(0, Math.round(Number(r.slot) || 0)));
  const teamA = cleanText(r.teamA, 60);
  const teamB = cleanText(r.teamB, 60);
  const status: TournamentMatchStatus =
    r.status === 'live' || r.status === 'done' || r.status === 'pending' ? r.status : 'pending';
  const scoreA =
    r.scoreA !== undefined && r.scoreA !== null && r.scoreA !== '' && Number.isFinite(Number(r.scoreA))
      ? Math.max(0, Math.min(9999, Math.round(Number(r.scoreA))))
      : undefined;
  const scoreB =
    r.scoreB !== undefined && r.scoreB !== null && r.scoreB !== '' && Number.isFinite(Number(r.scoreB))
      ? Math.max(0, Math.min(9999, Math.round(Number(r.scoreB))))
      : undefined;
  const winner = cleanText(r.winner, 60);
  const pcIds = cleanPcIds(r.pcIds, 16);
  return {
    id,
    round,
    slot,
    teamA,
    teamB,
    ...(scoreA !== undefined ? { scoreA } : {}),
    ...(scoreB !== undefined ? { scoreB } : {}),
    ...(winner ? { winner } : {}),
    ...(pcIds.length > 0 ? { pcIds } : {}),
    status,
  };
}

function sanitizeScreenIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= 64) break;
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!SCREEN_ID_RE.test(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/** Validates and bounds an untrusted `Tournament` object; returns `null` when missing required identity/name. */
export function sanitizeTournament(raw: unknown): Tournament | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = cleanText(r.name, 100);
  if (!name) return null;

  const nowIso = new Date().toISOString();
  const id = cleanId(r.id, `trn-${Date.now()}`);
  const game = cleanText(r.game, 80);
  const startAt = sanitizeTimestampIso(r.startAt) ?? nowIso;
  const pcIds = cleanPcIds(r.pcIds, 64);
  const participants = cleanParticipants(r.participants, 16);
  const format: TournamentFormat = r.format === 'table' ? 'table' : 'single_elimination';
  const status: TournamentStatus =
    r.status === 'active' || r.status === 'finished' || r.status === 'draft' ? r.status : 'draft';
  const screenIds = sanitizeScreenIds(r.screenIds);

  const rawMatches = Array.isArray(r.matches) ? r.matches.slice(0, 120) : [];
  const matches: TournamentMatch[] = [];
  for (let i = 0; i < rawMatches.length; i++) {
    const m = sanitizeMatch(rawMatches[i], i);
    if (m) matches.push(m);
  }

  let previousScreenScenes: Record<string, string> | undefined;
  if (r.previousScreenScenes && typeof r.previousScreenScenes === 'object' && !Array.isArray(r.previousScreenScenes)) {
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.previousScreenScenes as Record<string, unknown>)) {
      if (SCREEN_ID_RE.test(k) && typeof v === 'string' && cleanText(v, 48)) {
        map[k] = cleanText(v, 48);
      }
    }
    if (Object.keys(map).length > 0) previousScreenScenes = map;
  }

  const createdAt = sanitizeTimestampIso(r.createdAt) ?? nowIso;
  const updatedAt = sanitizeTimestampIso(r.updatedAt) ?? nowIso;

  return {
    id,
    name,
    game,
    startAt,
    pcIds,
    participants,
    format,
    matches,
    status,
    screenIds,
    ...(previousScreenScenes ? { previousScreenScenes } : {}),
    ...(typeof r.notifiedT10 === 'boolean' ? { notifiedT10: r.notifiedT10 } : {}),
    createdAt,
    updatedAt,
  };
}

/** Strips admin-only scheduling/previous-scene fields before sending tournament state to TVs/site. */
export function toPublicTournament(raw: unknown): PublicTournament | null {
  const clean = sanitizeTournament(raw);
  if (!clean) return null;
  const { previousScreenScenes: _prev, notifiedT10: _notified, ...pub } = clean;
  return pub;
}
