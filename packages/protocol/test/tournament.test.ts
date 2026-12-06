import { describe, expect, it } from 'vitest';
import {
  advanceBracketMatch,
  BYE_PARTICIPANT,
  computeTournamentStandings,
  findNextTournamentMatch,
  generateSingleEliminationBracket,
  generateTableMatches,
  resolveBracketSize,
  sanitizeTournament,
  toPublicTournament,
} from '../src';

describe('Tournament brackets (4/8/16), table standings & sanitization', () => {
  it('picks bracket sizes 4, 8, and 16 cleanly', () => {
    expect(resolveBracketSize(2)).toBe(4);
    expect(resolveBracketSize(4)).toBe(4);
    expect(resolveBracketSize(5)).toBe(8);
    expect(resolveBracketSize(8)).toBe(8);
    expect(resolveBracketSize(9)).toBe(16);
    expect(resolveBracketSize(16)).toBe(16);
  });

  it('generates and advances 4-team, 8-team, and 16-team single-elimination brackets', () => {
    for (const size of [4, 8, 16] as const) {
      const teams = Array.from({ length: size }, (_, i) => `Team ${i + 1}`);
      const pcs = Array.from({ length: size }, (_, i) => i + 1);
      let matches = generateSingleEliminationBracket(teams, pcs);

      const expectedRounds = Math.log2(size);
      const expectedMatchCount = size - 1;
      expect(matches).toHaveLength(expectedMatchCount);
      expect(Math.max(...matches.map((m) => m.round))).toBe(expectedRounds);
      expect(matches.filter((m) => m.round === 1)).toHaveLength(size / 2);
      expect(matches.filter((m) => m.round === expectedRounds)).toHaveLength(1);
      expect(matches[0].pcIds).toHaveLength(2);

      // Advance every round sequentially down to the Final champion
      for (let r = 1; r <= expectedRounds; r++) {
        const roundMatches = matches.filter((m) => m.round === r);
        for (const m of roundMatches) {
          matches = advanceBracketMatch(matches, m.id, { scoreA: 13, scoreB: 7, status: 'done' });
        }
      }
      const finalMatch = matches.find((m) => m.round === expectedRounds)!;
      expect(finalMatch.status).toBe('done');
      expect(finalMatch.winner).toBe(finalMatch.teamA);
    }
  });

  it('auto-advances BYEs for non-power-of-two participant counts (e.g. 6 teams in 8-bracket)', () => {
    const matches = generateSingleEliminationBracket(['Alpha', 'Beta', 'Gamma', 'Delta', 'Echo', 'Foxtrot']);
    expect(matches).toHaveLength(7);
    const round2 = matches.filter((m) => m.round === 2);
    // Slots 2 and 3 in Round 1 had BYEs -> Gamma and Delta auto-advanced into Round 2 slot 1 (teamA & teamB)
    expect(round2[1].teamA).toBe('Gamma');
    expect(round2[1].teamB).toBe('Delta');
    expect(matches.find((m) => m.round === 1 && m.slot === 2)?.winner).toBe('Gamma');
    expect(matches.find((m) => m.round === 1 && m.slot === 2)?.teamB).toBe(BYE_PARTICIPANT);
  });

  it('generates round-robin table matches and computes sorted standings & next match', () => {
    const teams = ['NaVi', 'FaZe', 'Vitality', 'G2'];
    let matches = generateTableMatches(teams, [1, 2, 3, 4]);
    // 4 teams -> 6 unique matches
    expect(matches).toHaveLength(6);

    const first = findNextTournamentMatch(matches);
    expect(first?.id).toBe(matches[0].id);

    matches = advanceBracketMatch(matches, matches[0].id, { scoreA: 2, scoreB: 0, status: 'done' });
    matches = advanceBracketMatch(matches, matches[1].id, { scoreA: 1, scoreB: 1, status: 'done' });
    matches = advanceBracketMatch(matches, matches[2].id, { status: 'live' });

    const live = findNextTournamentMatch(matches);
    expect(live?.id).toBe(matches[2].id);

    const standings = computeTournamentStandings(teams, matches);
    expect(standings).toHaveLength(4);
    expect(standings[0]).toMatchObject({ participant: matches[0].teamA, points: 3, wins: 1 });
  });

  it('sanitizes Tournament and strips admin-only fields in toPublicTournament', () => {
    expect(sanitizeTournament(null)).toBeNull();
    expect(sanitizeTournament({ name: '   ' })).toBeNull();

    const clean = sanitizeTournament({
      id: 'cup 2026!',
      name: 'VADE\u200B Winter Cup',
      game: 'CS2',
      startAt: '2026-12-05T19:00:00Z',
      pcIds: [1, 2, 1, -5, 1000],
      participants: ['Team A', 'Team A', 'BYE', 'Team B'],
      format: 'single_elimination',
      status: 'active',
      screenIds: ['lobby-1', '../evil'],
      previousScreenScenes: { 'lobby-1': 'map_promo', 'bad id': 'x' },
      notifiedT10: true,
      matches: [{ id: 'm1', round: 1, slot: 0, teamA: 'Team A', teamB: 'Team B', scoreA: 13, scoreB: 5, winner: 'Team A', status: 'done' }],
    });

    expect(clean?.id).toBe('cup2026');
    expect(clean?.name).toBe('VADE Winter Cup');
    expect(clean?.pcIds).toEqual([1, 2]);
    expect(clean?.participants).toEqual(['Team A', 'Team B']);
    expect(clean?.screenIds).toEqual(['lobby-1']);
    expect(clean?.previousScreenScenes).toEqual({ 'lobby-1': 'map_promo' });

    const pub = toPublicTournament(clean);
    expect(pub).not.toBeNull();
    expect('previousScreenScenes' in (pub ?? {})).toBe(false);
    expect('notifiedT10' in (pub ?? {})).toBe(false);
  });
});
