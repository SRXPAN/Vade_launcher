import { describe, expect, it } from 'vitest';
import {
  generateSingleEliminationBracket,
  generateTableMatches,
  type PcRecord,
  type PcRuntime,
  type Tournament,
} from '@vade/protocol';
import {
  bookingClashes,
  bracketColumns,
  clockLabel,
  defaultMatchId,
  hallLooks,
  matchOfPc,
  pcNow,
  planReserve,
  splitTeams,
  suggestMoves,
} from '../src/renderer/viz/tournamentsPlan';

const NOW = Date.parse('2026-12-07T16:00:00Z');
const START = '2026-12-07T17:30:00Z';

const pc = (id: number, zone = 'Regular', over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: '00:00:00:00:00:00', zone, ...over });
const rt = (id: number, occupancy: 'free' | 'occupied' | 'unknown' | null): PcRuntime => ({
  pcId: id,
  link: occupancy === null ? 'offline' : 'online',
  info: null,
  status:
    occupancy === null
      ? null
      : {
          state: 'idle',
          job: null,
          lastJob: null,
          nextRunAt: null,
          pendingPower: null,
          configRev: null,
          steamcmdInstalled: true,
          dryRun: false,
          occupancy,
        },
  sleeping: false,
  lastSeen: null,
  lastError: null,
  wolSentAt: null,
});

const tourney = (over: Partial<Tournament> = {}): Tournament => {
  const participants = ['Wolves', 'Owls', 'Bears', 'Rush'];
  const pcIds = [1, 2, 3, 4];
  return {
    id: 'trn-1',
    name: 'Cup',
    game: 'CS2',
    startAt: START,
    pcIds,
    participants,
    format: 'single_elimination',
    matches: generateSingleEliminationBracket(participants, pcIds),
    status: 'draft',
    screenIds: [],
    createdAt: START,
    updatedAt: START,
    ...over,
  };
};

const tr = (k: string, p?: Record<string, string | number>) => (p ? `${k}${JSON.stringify(p)}` : k);

describe('tournaments viz: bracket columns', () => {
  it('names bracket rounds from the end and links later matches to the matches that feed them', () => {
    const cols = bracketColumns(tourney());
    expect(cols.map((c) => c.kind)).toEqual(['semi', 'final']);
    expect(cols[0].matches.map((m) => m.number)).toEqual([1, 2]);
    const final = cols[1].matches[0];
    expect(final.a).toEqual({ kind: 'winnerOf', n: 1 });
    expect(final.b).toEqual({ kind: 'winnerOf', n: 2 });
    expect(final.when).toEqual({ kind: 'after', a: 1, b: 2 });
    expect(cols[0].matches[0].when).toEqual({ kind: 'start', iso: START });
  });

  it('marks bye matches, 8-team quarter-finals and numbered table rounds', () => {
    const eight = bracketColumns(tourney({ participants: ['A', 'B', 'C', 'D', 'E'], matches: generateSingleEliminationBracket(['A', 'B', 'C', 'D', 'E']) }));
    expect(eight.map((c) => c.kind)).toEqual(['quarter', 'semi', 'final']);
    const byes = eight[0].matches.filter((m) => m.when.kind === 'bye');
    expect(byes.length).toBe(3);
    expect(byes[0].b).toEqual({ kind: 'bye' });

    const table = bracketColumns(tourney({ format: 'table', matches: generateTableMatches(['A', 'B', 'C', 'D']) }));
    expect(table.map((c) => c.kind)).toEqual(['round', 'round', 'round']);
    expect(table[1].matches[0].when).toEqual({ kind: 'afterRound', round: 1 });
  });

  it('splits match PCs into teams and picks the default / clicked match', () => {
    expect(splitTeams([5, 6])).toEqual({ a: [5], b: [6] });
    expect(splitTeams([1, 2, 3, 4, 5])).toEqual({ a: [1, 2, 3], b: [4, 5] });
    expect(splitTeams(undefined)).toEqual({ a: [], b: [] });
    const t = tourney();
    expect(defaultMatchId(t.matches)).toBe('r1-m1');
    const live = t.matches.map((m) => (m.id === 'r1-m2' ? { ...m, status: 'live' as const } : m));
    expect(defaultMatchId(live)).toBe('r1-m2');
    expect(matchOfPc(t.matches, 3)).toBe('r1-m2');
    expect(matchOfPc(t.matches, 9)).toBeNull();
  });
});

describe('tournaments viz: reserve plan', () => {
  const pcs = [pc(1), pc(2), pc(3), pc(4), pc(5), pc(6, 'VIP'), pc(7), pc(8, 'Regular', { serviceNote: { outOfService: true, text: 'x', updatedAt: 0 } })];
  const runtimes: Record<number, PcRuntime> = {
    1: rt(1, 'occupied'),
    2: rt(2, 'free'),
    3: rt(3, 'free'),
    4: rt(4, null),
    5: rt(5, 'free'),
    6: rt(6, 'free'),
    7: rt(7, 'occupied'),
    8: rt(8, 'free'),
  };

  it('reads the PC state now from service notes and runtimes', () => {
    expect(pcNow(undefined, undefined)).toBe('missing');
    expect(pcNow(pcs[7], runtimes[8])).toBe('service');
    expect(pcNow(pcs[3], runtimes[4])).toBe('offline');
    expect(pcNow(pcs[0], runtimes[1])).toBe('occupied');
    expect(pcNow(pcs[1], { ...runtimes[2], status: { ...runtimes[2].status!, occupancy: undefined } })).toBe('unknown');
  });

  it('flags the player on a match PC, teams the PCs and suggests a free seat in the same zone', () => {
    const plan = planReserve({ tournament: tourney(), matchId: 'r1-m1', pcs, runtimes, nowMs: NOW });
    expect(plan.mode).toBe('reserve');
    expect(plan.scope).toEqual([1, 2]);
    expect(plan.rows.map((r) => [r.id, r.role])).toEqual([
      [1, 'a'],
      [2, 'b'],
      [3, 'other'],
      [4, 'other'],
    ]);
    expect(plan.playerClash).toEqual([1]);
    expect(plan.counts.occupied).toBe(1);
    expect(plan.counts.free).toBe(1);
    // 2..4 are tournament PCs, 6 is another zone, 8 is out of service: 5 is the nearest free Regular PC
    expect(plan.moves).toEqual([{ from: 1, to: 5, zone: 'Regular', sameZone: true }]);
    expect(plan.heldCount).toBe(4);
    expect(plan.started).toBe(false);
    expect(plan.level).toBe('warn');
    expect(plan.notifyAtMs).toBe(Date.parse(START) - 10 * 60_000);
  });

  it('turns a player clash red once the start time has come or the tournament holds the PCs', () => {
    const late = planReserve({ tournament: tourney(), matchId: 'r1-m1', pcs, runtimes, nowMs: Date.parse(START) + 60_000 });
    expect(late.started).toBe(true);
    expect(late.level).toBe('err');
    const held = planReserve({ tournament: tourney({ status: 'active' }), matchId: null, pcs, runtimes, nowMs: NOW });
    expect(held.mode).toBe('held');
    expect(held.scope).toEqual([1, 2, 3, 4]);
    expect(held.offline).toEqual([4]);
    expect(held.level).toBe('err');
  });

  it('skips clashes for played matches and reports PCs outside the tournament list', () => {
    const t = tourney();
    t.matches = t.matches.map((m) => (m.id === 'r1-m1' ? { ...m, status: 'done' as const, winner: m.teamA } : m.id === 'r1-m2' ? { ...m, pcIds: [3, 7, 8, 42] } : m));
    const done = planReserve({ tournament: t, matchId: 'r1-m1', pcs, runtimes, nowMs: NOW });
    expect(done.matchDone).toBe(true);
    expect(done.playerClash).toEqual([]);
    expect(done.level).toBe('ok');

    const odd = planReserve({ tournament: t, matchId: 'r1-m2', pcs, runtimes, nowMs: NOW });
    expect(odd.notInTournament).toEqual([7, 8, 42]);
    expect(odd.missing).toEqual([42]);
    expect(odd.service).toEqual([8]);
    expect(odd.playerClash).toEqual([7]);
    expect(odd.level).toBe('err');
  });

  it('blocks reserving while another tournament runs and when the tournament has no PCs', () => {
    const other = tourney({ id: 'trn-2', name: 'Other', status: 'active' });
    const plan = planReserve({ tournament: tourney(), matchId: null, pcs, runtimes, nowMs: NOW, all: [other] });
    expect(plan.otherActive?.id).toBe('trn-2');
    expect(plan.level).toBe('err');
    const empty = planReserve({ tournament: tourney({ pcIds: [], matches: [] }), matchId: null, pcs, runtimes, nowMs: NOW });
    expect(empty.heldCount).toBe(0);
    expect(empty.level).toBe('err');
  });

  it('treats a separate booking that reaches into the tournament as a clash', () => {
    const booked = { from: '2026-12-07T17:00:00Z', to: '2026-12-07T19:00:00Z' };
    expect(bookingClashes(booked, Date.parse(START), NOW)).toBe(true);
    expect(bookingClashes({ from: '2026-12-07T15:00:00Z', to: '2026-12-07T17:00:00Z' }, Date.parse(START), NOW)).toBe(false);
    expect(bookingClashes(null, Date.parse(START), NOW)).toBe(false);
    const withBooking = pcs.map((p) => (p.id === 2 ? { ...p, reservation: booked } : p));
    const plan = planReserve({ tournament: tourney(), matchId: 'r1-m1', pcs: withBooking, runtimes, nowMs: NOW });
    expect(plan.bookingClash).toEqual([2]);
    expect(plan.rows.find((r) => r.id === 2)?.clash).toBe('booking');
  });

  it('offers each free PC once and none when nothing is free', () => {
    const moves = suggestMoves([1, 7], pcs, runtimes, new Set([1, 2, 3, 4]), NOW);
    expect(moves.map((m) => m.to)).toEqual([5, 6]);
    expect(moves[1].sameZone).toBe(false);
    expect(suggestMoves([1], [pc(1)], { 1: rt(1, 'occupied') }, new Set([1]), NOW)).toEqual([{ from: 1, to: null, zone: null, sameZone: false }]);
  });
});

describe('tournaments viz: hall looks and clock', () => {
  it('colours teams, marks clashes with "!" and shows the move target', () => {
    const pcs = [pc(1), pc(2), pc(3), pc(4), pc(5)];
    const runtimes = { 1: rt(1, 'occupied'), 2: rt(2, 'free'), 3: rt(3, 'free'), 4: rt(4, null), 5: rt(5, 'free') };
    const plan = planReserve({ tournament: tourney(), matchId: 'r1-m1', pcs, runtimes, nowMs: NOW });
    const looks = hallLooks(plan, tr, NOW);
    expect(looks[1]).toMatchObject({ tone: 'err', badge: '!' });
    expect(looks[2]).toMatchObject({ tone: 'accent', badge: 'B', dim: false });
    expect(looks[3]).toMatchObject({ dim: true });
    expect(looks[4]).toMatchObject({ dim: true, dashed: true });
    expect(looks[5]).toMatchObject({ tone: 'ok' });
    expect(looks[5].title).toContain('trnViz.pc.move');
  });

  it('prints the time alone today and with the date on another day', () => {
    const today = new Date(NOW);
    today.setHours(18, 5, 0, 0);
    expect(clockLabel(today.toISOString(), today.getTime())).toBe('18:05');
    const tomorrow = new Date(today.getTime() + 24 * 3600_000);
    expect(clockLabel(tomorrow.getTime(), today.getTime())).toMatch(/^\d\d\.\d\d 18:05$/);
    expect(clockLabel('bad', NOW)).toBe('—');
  });
});
