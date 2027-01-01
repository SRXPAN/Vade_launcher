import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { findNextTournamentMatch, sanitizeTournament, type AgentStatus, type AppLanguage, type PcRecord, type PcRuntime, type Tournament } from '@vade/protocol';
import type { TvScreenStatus } from '../src/shared/api';

const { api } = vi.hoisted(() => {
  const api = { listTournaments: vi.fn(), listTvScreens: vi.fn(), saveTournament: vi.fn(), startTournament: vi.fn(), finishTournament: vi.fn(), deleteTournament: vi.fn() };
  (globalThis as { window?: unknown }).window = { vade: api };
  return { api };
});

import { I18nProvider } from '../src/renderer/i18n';
import {
  addPlayers,
  canUndo,
  champions,
  fillSeats,
  firstOpenStep,
  firstStart,
  freshMatches,
  gameChoices,
  losesResults,
  matchesLeft,
  minutesOf,
  newTournament,
  placesOf,
  playable,
  reminder,
  scoreProblem,
  seatState,
  shuffled,
  toggleTv,
  tvTargets,
  withDay,
  withMatches,
  withMinutes,
  withoutResult,
  withResult,
  type Outcome,
} from '../src/renderer/simple/tournamentsModel';
import { FinishDialog, GoStep, Home, NameStep, PcsStep, PlayersStep, Results, StartDialog, WhoWon, type HallNow } from '../src/renderer/simple/tournamentsParts';
import { TournamentsSimple } from '../src/renderer/simple/TournamentsSimple';

const at = (h: number, m = 0) => new Date(2026, 11, 7, h, m).getTime();
const NOW = at(17);
const NO_SCORE = { a: null, b: null };
const NAMES = ['Ann', 'Bob', 'Cid', 'Dan', 'Eve', 'Fox', 'Gus', 'Hal'];

const trn = (over: Partial<Tournament> = {}): Tournament => ({ ...newTournament('Cup', [], NOW), startAt: new Date(at(18)).toISOString(), ...over });
const ready = (n: number, over: Partial<Tournament> = {}) => withMatches(trn({ participants: NAMES.slice(0, n), pcIds: [1, 2, 3, 4], ...over }));
const running = (n: number, over: Partial<Tournament> = {}) => ready(n, { status: 'active', ...over });
const play = (t: Tournament, id: string, outcome: Outcome = 'a', score: { a: number | null; b: number | null } = NO_SCORE): Tournament => ({ ...t, matches: withResult(t, id, outcome, score) });
const match = (t: Tournament, id: string) => t.matches.find((m) => m.id === id)!;
const stored = (t: Tournament) => sanitizeTournament(JSON.parse(JSON.stringify(t)));
const plain = (t: Tournament) => JSON.parse(JSON.stringify(t)) as Tournament;

const pc = (id: number, over: Partial<PcRecord> = {}): PcRecord => ({ id, ip: `10.0.0.${id}`, mac: `00:00:00:00:00:0${id}`, zone: 'Regular', ...over });
const rt = (id: number, occupancy: AgentStatus['occupancy'] | null): PcRuntime =>
  ({ pcId: id, link: occupancy ? 'online' : 'offline', status: occupancy ? { state: 'idle', job: null, occupancy } : null, sleeping: false, lastSeen: null, info: null, lastError: null, wolSentAt: null }) as unknown as PcRuntime;
const tv = (id: string, over: Partial<TvScreenStatus> = {}): TvScreenStatus => ({ id, name: `TV ${id}`, sceneId: 'x', source: 'lan', online: true, tabCount: 1, width: 1, height: 1, lastSeen: null, ...over });
const PCS = [pc(1), pc(2), pc(3, { serviceNote: { outOfService: true, text: '', updatedAt: NOW } }), pc(4), pc(5, { reservation: { from: new Date(at(18)).toISOString(), to: new Date(at(20)).toISOString() } }), pc(6), pc(7)];
const RUNTIMES = { 1: rt(1, 'free'), 2: rt(2, 'occupied'), 3: rt(3, 'free'), 4: rt(4, null), 5: rt(5, 'free'), 6: rt(6, 'free'), 7: rt(7, 'unknown') };
const hall = (over: Partial<HallNow> = {}): HallNow => ({ pcs: PCS, runtimes: RUNTIMES, screens: [tv('bar'), tv('hall')], list: [], nowMs: NOW, ...over });

describe('players', () => {
  it('adds one name or a whole pasted list', () => {
    expect(addPlayers([], '  Ann ').players).toEqual(['Ann']);
    expect(addPlayers(['Ann'], '1. Bob\r\n2) Cid\n\n3.Dan').players).toEqual(['Ann', 'Bob', 'Cid', 'Dan']);
    expect(addPlayers([], 'Ann, Bob; Cid').players).toEqual(['Ann', 'Bob', 'Cid']);
    // A number that belongs to the name stays.
    expect(addPlayers([], '1. FC Koeln').players).toEqual(['1. FC Koeln']);
  });

  it('catches the same name, empty and reserved ones, and too many', () => {
    const res = addPlayers(['Ann'], 'ann\n \nBYE\nBob\nBOB');
    expect(res).toMatchObject({ players: ['Ann', 'Bob'], added: ['Bob'], twice: ['ann', 'BOB'], bad: ['BYE'], noRoom: [] });
    expect(addPlayers([], ' \n\u200B').players).toEqual([]);
    const many = addPlayers([], Array.from({ length: 18 }, (_, i) => `P${i}`).join('\n'));
    expect(many.players).toHaveLength(16);
    expect(many.noRoom).toEqual(['P16', 'P17']);
  });

  it('keeps names exactly as they will be stored', () => {
    const { players } = addPlayers([], `${'x'.repeat(80)}\nBo\u200Bb`);
    expect(players).toEqual(['x'.repeat(60), 'Bob']);
    expect(stored(trn({ participants: players }))?.participants).toEqual(players);
  });

  it('knows the places and mixes the pairs without losing anybody', () => {
    expect([0, 2, 4, 5, 8, 9, 16].map((n) => placesOf(trn({ participants: Array.from({ length: n }, (_, i) => `P${i}`) })))).toEqual([4, 4, 4, 8, 8, 16, 16]);
    const mixed = shuffled(NAMES, () => 0);
    expect(mixed).not.toEqual(NAMES);
    expect([...mixed].sort()).toEqual(NAMES);
  });
});

describe('name and time', () => {
  it('starts a new one with a sensible time and the usual game', () => {
    expect(minutesOf(firstStart(at(17)))).toBe(18 * 60);
    expect(minutesOf(firstStart(at(17, 31)))).toBe(19 * 60);
    expect(new Date(firstStart(at(23, 10))).getDate()).toBe(8);
    const old = [trn({ game: 'Tekken', startAt: new Date(at(1)).toISOString() }), trn({ game: 'cs2', startAt: new Date(at(2)).toISOString() })];
    expect(gameChoices(old)).toEqual(['cs2', 'Tekken', 'Dota 2', 'Valorant', 'PUBG', 'EA FC']);
    expect(plain(newTournament('Cup', old, NOW))).toEqual({ ...stored(newTournament('Cup', old, NOW)) });
  });

  it('changes the day and the time apart', () => {
    const iso = new Date(at(18, 30)).toISOString();
    expect(new Date(withDay(iso, '2027-01-02')).getTime()).toBe(new Date(2027, 0, 2, 18, 30).getTime());
    expect(withDay(iso, '')).toBe(iso);
    expect(withDay(iso, '0002-01-01')).toBe(iso);
    expect(withMinutes(iso, 1440)).toBe(new Date(at(0)).toISOString());
    expect(minutesOf(withMinutes(iso, -30))).toBe(23 * 60 + 30);
  });

  it('says when the reminder comes, as the main process sends it', () => {
    const t = ready(4);
    expect(reminder(t, NOW)).toEqual({ kind: 'at', ms: at(17, 50) });
    expect(reminder(t, at(17, 55)).kind).toBe('now');
    expect(reminder(t, at(18)).kind).toBe('past');
    expect(reminder({ ...t, notifiedT10: true }, NOW).kind).toBe('none');
    expect(reminder({ ...t, pcIds: [] }, NOW).kind).toBe('none');
  });

  it('continues where the work stopped', () => {
    expect(firstOpenStep(trn())).toBe(2);
    expect(firstOpenStep(trn({ participants: ['A', 'B'] }))).toBe(3);
    expect(firstOpenStep(ready(4))).toBe(4);
  });
});

describe('pairs', () => {
  it('are made by themselves and kept while they fit', () => {
    const t = ready(4);
    expect(t.matches).toHaveLength(3);
    expect(plain(t)).toEqual({ ...stored(t) });
    expect(withMatches(t, t)).toBe(t);
    expect(withMatches({ ...t, participants: ['Ann'] }).matches).toEqual([]);
    const five = withMatches({ ...t, participants: NAMES.slice(0, 5) }, t);
    expect(five.matches).toHaveLength(7);
  });

  it('get new computers without losing results', () => {
    const played = play(ready(4), 'r1-m1', 'a', { a: 2, b: 0 });
    const next = withMatches({ ...played, pcIds: [6, 7] }, played);
    expect(match(next, 'r1-m1')).toMatchObject({ winner: 'Ann', scoreA: 2, pcIds: [1, 2] });
    expect(match(next, 'r1-m2').pcIds).toEqual([6, 7]);
    expect(match(next, 'r2-m1').teamA).toBe('Ann');
    expect(match(withMatches({ ...played, pcIds: [] }, played), 'r1-m2').pcIds).toBeUndefined();
    expect(losesResults(played, next)).toBe(false);
    expect(losesResults(played, withMatches({ ...played, participants: NAMES }, played))).toBe(true);
    // Free passes are not results.
    expect(losesResults(ready(3), ready(4))).toBe(false);
  });

  it('keeps the seats set by hand in the detailed view', () => {
    const t = ready(4);
    const own = { ...t, matches: t.matches.map((m) => (m.id === 'r1-m1' ? { ...m, pcIds: [4, 3] } : m)) };
    expect(withMatches({ ...own, name: 'New name' }, own).matches).toEqual(own.matches);
  });
});

describe('results', () => {
  it('leads to the winner', () => {
    let t = running(4);
    expect(playable(t).map((m) => m.id)).toEqual(['r1-m1', 'r1-m2']);
    t = play(t, 'r1-m1', 'b', { a: 1, b: 3 });
    t = play(t, 'r1-m2');
    expect(match(t, 'r2-m1')).toMatchObject({ teamA: 'Cid', teamB: 'Bob', status: 'pending' });
    expect(matchesLeft(t)).toBe(1);
    expect(champions(t)).toEqual([]);
    t = play(t, 'r2-m1', 'b');
    expect(champions(t)).toEqual(['Bob']);
    expect(playable(t)).toEqual([]);
    expect(stored(t)).toEqual(plain(t));
  });

  it('puts the same match on top as the TVs', () => {
    const t = running(8);
    expect(playable(t)[0].id).toBe(findNextTournamentMatch(t.matches)?.id);
    const live = { ...t, matches: t.matches.map((m) => (m.id === 'r1-m3' ? { ...m, status: 'live' as const } : m)) };
    expect(playable(live)[0].id).toBe('r1-m3');
  });

  it('takes a result back exactly', () => {
    const before = running(4);
    for (const id of ['r1-m1', 'r1-m2']) {
      const after = play(before, id, 'b', { a: 0, b: 2 });
      expect(canUndo(after, match(after, id))).toBe('yes');
      expect(plain({ ...after, matches: withoutResult(after, id) })).toEqual(plain(before));
    }
  });

  it('does not take back a match whose winner has played on', () => {
    let t = play(play(running(4), 'r1-m1'), 'r1-m2');
    t = play(t, 'r2-m1');
    expect(canUndo(t, match(t, 'r1-m1'))).toBe('later');
    expect(withoutResult(t, 'r1-m1')).toBe(t.matches);
    expect(canUndo(t, match(t, 'r2-m1'))).toBe('yes');
    const bye = running(3);
    expect(canUndo(bye, match(bye, 'r1-m2'))).toBe('no');
  });

  it('a second entry leaves no old score behind', () => {
    const t = play(play(running(4), 'r1-m1', 'a', { a: 2, b: 0 }), 'r1-m1', 'b');
    expect(plain(t).matches[0]).toMatchObject({ winner: 'Cid' });
    expect(plain(t).matches[0]).not.toHaveProperty('scoreA');
    expect(match(t, 'r2-m1').teamA).toBe('Cid');
  });

  it('writes a table result without touching other matches', () => {
    let t = running(3, { format: 'table' });
    const [first, ...rest] = t.matches;
    t = play(t, first.id, 'a', { a: 3, b: 1 });
    expect(t.matches.slice(1)).toEqual(rest);
    expect(champions(t)).toEqual([]);
    t = play(t, rest[0].id, 'draw');
    expect(match(t, rest[0].id)).toMatchObject({ scoreA: 0, scoreB: 0, status: 'done' });
    expect(match(t, rest[0].id).winner).toBeUndefined();
    expect(canUndo(t, match(t, first.id))).toBe('yes');
    expect(plain({ ...t, matches: withoutResult(t, first.id) }).matches[0]).toEqual(plain({ ...t, matches: [first] }).matches[0]);
    let equal = running(3, { format: 'table' });
    for (const m of equal.matches) equal = play(equal, m.id, 'draw');
    expect(champions(equal)).toHaveLength(3);
    expect(stored(equal)).toEqual(plain(equal));
  });

  it('checks the score against the button', () => {
    expect(scoreProblem('a', NO_SCORE, false)).toBeNull();
    expect(scoreProblem('a', { a: 2, b: 1 }, false)).toBeNull();
    expect(scoreProblem('b', { a: 2, b: 1 }, false)).toBe('other');
    expect(scoreProblem('a', { a: 2, b: null }, false)).toBe('half');
    expect(scoreProblem('a', { a: 1, b: 1 }, false)).toBeNull();
    expect(scoreProblem('a', { a: 1, b: 1 }, true)).toBe('equal');
    expect(scoreProblem('draw', { a: 1, b: 2 }, true)).toBe('notEqual');
  });

  it('survives odd data', () => {
    expect(champions(trn())).toEqual([]);
    expect(playable(trn({ status: 'active' }))).toEqual([]);
    expect(withoutResult(running(4), 'nope')).toHaveLength(3);
    expect(freshMatches(trn({ participants: ['A'] }))).toEqual([]);
  });
});

describe('computers and TVs', () => {
  it('offers only PCs nobody needs', () => {
    const start = trn().startAt;
    expect(PCS.map((p) => seatState(p, RUNTIMES[p.id as 1], start, NOW))).toEqual(['free', 'occupied', 'service', 'offline', 'booked', 'free', 'unknown']);
    expect(fillSeats(trn(), 2, PCS, RUNTIMES, NOW)).toEqual([1, 6]);
    expect(fillSeats(trn(), 8, PCS, RUNTIMES, NOW)).toEqual([1, 4, 6]);
    // The worker's own choice stays.
    expect(fillSeats(trn({ pcIds: [2] }), 2, PCS, RUNTIMES, NOW)).toEqual([1, 2]);
    expect(fillSeats(trn({ pcIds: [2, 3] }), 1, PCS, RUNTIMES, NOW)).toEqual([2, 3]);
  });

  it('always keeps one TV, because no TV means all of them', () => {
    const screens = [tv('bar'), tv('hall', { shown: { sceneId: 'p', type: 'prices' } })];
    expect(tvTargets(trn(), screens).map((x) => [x.name, x.other])).toEqual([
      ['TV bar', false],
      ['TV hall', true],
    ]);
    expect(toggleTv(trn(), 'bar', screens)).toEqual(['hall']);
    expect(toggleTv(trn({ screenIds: ['hall'] }), 'hall', screens)).toBeNull();
    expect(toggleTv(trn({ screenIds: ['hall'] }), 'bar', screens)).toEqual(['hall', 'bar']);
  });
});

/* ---------- what a person reads ---------- */

const htmlOf = (el: ReactElement, lang: AppLanguage = 'en') => renderToStaticMarkup(createElement(I18nProvider, { lang, children: el }));
const textOf = (el: ReactElement, lang: AppLanguage = 'en') =>
  htmlOf(el, lang)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
const noop = () => undefined;
const home = (list: Tournament[]) => createElement(Home, { list, nowMs: NOW, busy: false, onNew: noop, onOpen: noop, onDelete: noop });
const players = (draft: Tournament, last = addPlayers([], '')) => createElement(PlayersStep, { draft, edit: noop, typed: { text: '', last }, setTyped: noop, onAdd: noop });
const go = (draft: Tournament, h = hall()) => createElement(GoStep, { draft, edit: noop, hall: h, busy: false, onStep: noop, onStart: noop, onOpenOther: noop });
const results = (t: Tournament, h = hall()) =>
  createElement(Results, { trn: t, hall: h, busy: false, onResult: async () => true, onUndo: noop, onFix: noop, onMakePairs: noop, onReset: noop, onFinish: noop, onTyped: noop, leave: (f) => f() });
const START_OFF = /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Start the tournament/;

describe('screens', () => {
  it('open without sending anything', () => {
    expect(textOf(createElement(TournamentsSimple, { pcs: PCS, runtimes: RUNTIMES, settings: {} as never }))).toBeTruthy();
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it('list: empty, a usual day, a past winner', () => {
    expect(textOf(home([]))).toMatch(/No tournaments yet.*New tournament/);
    const done = play(play(play(ready(4, { status: 'finished', name: 'Old' }), 'r1-m1'), 'r1-m2'), 'r2-m1');
    const said = textOf(home([running(4, { id: 'a', name: 'Live' }), ready(4, { id: 'b', name: 'Soon' }), { ...done, id: 'c' }, ready(4, { id: 'd', status: 'finished' })]));
    expect(said).toMatch(/Running now: Live.*Matches left: 3.*Enter a result.*New tournament.*Being prepared.*Soon.*Continue.*Past tournaments.*Ann.*No winner written down/);
    expect(textOf(home(Array.from({ length: 7 }, (_, i) => ready(4, { id: `x${i}`, status: 'finished' }))))).toContain('Show all (7)');
  });

  it('name and time say when it starts', () => {
    expect(textOf(createElement(NameStep, { draft: trn(), edit: noop, list: [], nowMs: NOW }))).toContain('Starts today at 18:00. That is in 1 h 0 min.');
    const bad = textOf(createElement(NameStep, { draft: trn({ name: ' ' }), edit: noop, list: [], nowMs: at(19) }));
    expect(bad).toContain('Write a name');
    expect(bad).toContain('already passed');
  });

  it('players: free places and slips', () => {
    expect(textOf(players(trn()))).toContain('At least two players are needed');
    expect(textOf(players(ready(3)))).toMatch(/4 free place.*has 4 places, free: 1/);
    expect(textOf(players(ready(2)))).toContain('straight to the final');
    expect(textOf(players(ready(4)))).toContain('The bracket is full');
    const slips = addPlayers(['Ann'], 'ANN\nbye');
    expect(textOf(players(ready(3), slips))).toMatch(/Already in the list: ANN.*cannot be used: bye/);
  });

  it('computers: who sits there and what to do about it', () => {
    const said = textOf(createElement(PcsStep, { draft: trn({ participants: NAMES, pcIds: [1, 2, 3, 4, 5, 99] }), edit: noop, hall: hall() }));
    expect(said).toMatch(/Playing now: #2\. Until the tournament: 1 h 0 min.*PC #2 can move to the free #6.*Under repair: #3.*PC #5 is already booked from 18:00 to 20:00.*Off now: #4.*no longer in the club: #99/);
    expect(textOf(createElement(PcsStep, { draft: trn(), edit: noop, hall: hall({ pcs: [], runtimes: {} }) }))).toContain('There are no PCs in the program yet');
  });

  it('start: says everything that will happen', () => {
    const said = textOf(createElement(StartDialog, { draft: ready(4, { pcIds: [1, 6], screenIds: ['bar'] }), hall: hall(), busy: false, onYes: noop, onClose: noop }));
    expect(said).toMatch(/Start "Cup"\?.*Booked at once: #1, #6\..*No PC turns off.*usual picture: TV bar\. At 17:50.*Do nothing.*Yes, start/);
    expect(textOf(go(ready(4)))).toMatch(/They play first: Ann.*Cid.*PC: #1, #2.*Which TVs.*TV bar.*TV hall/);
    expect(htmlOf(go(ready(4)))).not.toMatch(START_OFF);
    expect(textOf(go(ready(4, { pcIds: [] }), hall({ screens: [] })))).toMatch(/nothing will be booked\..*every TV of the club/);
  });

  it('start is closed while another tournament runs or players are missing', () => {
    const other = running(4, { id: 'other', name: 'First' });
    const blocked = go(ready(4), hall({ list: [other] }));
    expect(textOf(blocked)).toMatch(/"First" is already running.*Open that tournament/);
    expect(htmlOf(blocked)).toMatch(START_OFF);
    expect(htmlOf(go(ready(1)))).toMatch(START_OFF);
    expect(htmlOf(createElement(StartDialog, { draft: ready(4), hall: hall({ list: [other] }), busy: false, onYes: noop, onClose: noop }))).toMatch(/disabled=""[^>]*>(?:(?!<\/button>).)*Yes, start/);
  });

  it('results: the next match on top, the winner at the end', () => {
    expect(textOf(results(running(4)))).toMatch(/^Who won\? Press the winner\. Matches left: 3 PC: #1, #2 Ann Press if this one won Cid/);
    const almost = play(play(running(4), 'r1-m1'), 'r1-m2');
    const end = textOf(results(play(almost, 'r2-m1')));
    expect(end).toMatch(/^Winner of the tournament Ann Finish the tournament/);
    expect(end).toContain('To correct an earlier match');
    expect(textOf(results(running(4), hall({ screens: [tv('bar', { shown: { sceneId: 'p', type: 'prices' } })] })))).toContain('No bracket right now on: TV bar');
    expect(textOf(results(running(1)))).toMatch(/No pairs yet.*too few players/);
    expect(textOf(results({ ...running(4), matches: [] }))).toContain('Make the pairs');
    const old = textOf(results({ ...almost, status: 'finished' }));
    expect(old).not.toMatch(/Who won|Correct|Erase|Finish the/);
  });

  it('a table has a draw, a bracket has none', () => {
    const who = (t: Tournament) => textOf(createElement(WhoWon, { trn: t, match: t.matches[0], busy: false, onResult: noop, onTyped: noop }));
    expect(who(running(3, { format: 'table' }))).toContain('Draw');
    expect(who(running(4))).not.toContain('Draw');
    expect(textOf(results(running(3, { format: 'table' })))).toContain('Points: 0, wins: 0');
  });

  it('finish: warns about matches that were not played', () => {
    const ask = (t: Tournament) => textOf(createElement(FinishDialog, { trn: t, hall: hall(), busy: false, onYes: noop, onClose: noop }));
    expect(ask(running(4))).toMatch(/Matches not played yet: 3.*guests may sit there: #1, #2, #3, #4.*TVs go back/);
    const done = ask(play(play(play(running(4), 'r1-m1'), 'r1-m2'), 'r2-m1'));
    expect(done).toContain('Winner: Ann');
    expect(done).not.toContain('not played');
  });

  it('has no holes in any language', () => {
    const t = running(5);
    for (const lang of ['uk', 'pl', 'en'] as const)
      for (const el of [home([t]), players(ready(5)), go(ready(5)), results(play(t, 'r1-m1')), createElement(PcsStep, { draft: ready(5), edit: noop, hall: hall() })]) expect(textOf(el, lang)).not.toMatch(/ez\.|trnViz\.|\{\w+\}|undefined|NaN/);
  });
});
