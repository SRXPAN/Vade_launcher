/** Screens and windows of the simple "Tournaments" tab: the list, the four steps of preparing, and the results. */
import { ArrowRight, CalendarDays, Check, CircleHelp, Eye, Flag, Gamepad2, Lock, Megaphone, Minus, Monitor, Pencil, Play, Plus, PowerOff, RotateCcw, Shuffle, Smile, Swords, Trash2, Trophy, Tv, Undo2, User, UserPlus, Users, Wrench, X, CalendarClock, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { computeTournamentStandings, type PcRecord, type PcRuntime, type Tournament, type TournamentMatch } from '@vade/protocol';
import type { TvScreenStatus } from '../../shared/api';
import { zonesOf } from '../format';
import { useI18n, type I18nKey } from '../i18n';
import { parseTime } from '../siteContent/simple/hoursModel';
import { EmptyState, Modal } from '../ui';
import { bracketColumns, clockLabel, planReserve, type RoundKind, type TeamSlot } from '../viz/tournamentsPlan';
import { EasyCard, EasyNote } from './kit';
import {
  byStart,
  canUndo,
  champions,
  dayAfter,
  dayKey,
  fillSeats,
  gameChoices,
  isGame,
  isPlayed,
  matchesLeft,
  MAX_PLAYERS,
  minutesOf,
  placesOf,
  playable,
  reminder,
  scoreProblem,
  seatState,
  shuffled,
  toggleTv,
  tvTargets,
  withDay,
  withMinutes,
  type AddResult,
  type Outcome,
  type Score,
  type SeatState,
  type Step,
} from './tournamentsModel';

type Edit = (patch: Partial<Tournament>) => void;

export interface HallNow {
  pcs: PcRecord[];
  runtimes: Record<number, PcRuntime>;
  screens: TvScreenStatus[];
  /** All tournaments: another one may be running */
  list: Tournament[];
  nowMs: number;
}

/** Numbers, days and times the way people say them. */
function useWords(nowMs: number) {
  const { t, locale } = useI18n();
  const day = (d: Date) => {
    const key = dayKey(d);
    if (key === dayKey(dayAfter(nowMs, 0))) return t('ez.tournaments.today');
    if (key === dayKey(dayAfter(nowMs, 1))) return t('ez.tournaments.tomorrow');
    return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long' });
  };
  const clock = (ms: number) => new Date(ms).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  return {
    t,
    day,
    clock,
    nums: (ids: number[]) => ids.map((id) => t('ez.pcs.num', { id })).join(', '),
    when: (iso: string) => t('ez.tournaments.when', { day: day(new Date(iso)), time: clock(Date.parse(iso)) }),
    left: (ms: number) => {
      const min = Math.max(1, Math.round(ms / 60_000));
      if (min < 60) return t('trnViz.in.min', { n: min });
      return min < 48 * 60 ? t('trnViz.in.hours', { h: Math.floor(min / 60), m: min % 60 }) : t('trnViz.in.days', { n: Math.floor(min / 1440) });
    },
  };
}

/* ---------- the list ---------- */

const PAST_SHOWN = 5;

export function Home({ list, nowMs, busy, onNew, onOpen, onDelete }: { list: Tournament[]; nowMs: number; busy: boolean; onNew: () => void; onOpen: (t: Tournament) => void; onDelete: (t: Tournament) => void }) {
  const { t, when } = useWords(nowMs);
  const [all, setAll] = useState(false);
  const active = list.find((x) => x.status === 'active');
  const drafts = byStart(list.filter((x) => x.status === 'draft')).reverse();
  const past = byStart(list.filter((x) => x.status === 'finished'));
  const row = (x: Tournament, text: ReactNode, go: string, Icon: LucideIcon) => (
    <li key={x.id}>
      <div>
        <strong>{x.name}</strong>
        <span>{[x.game, when(x.startAt)].filter(Boolean).join(' · ')}</span>
        {text}
      </div>
      <button type="button" className="btn" aria-label={`${go}: ${x.name}`} onClick={() => onOpen(x)}>
        <Icon size={18} /> {go}
      </button>
      <button type="button" className="btn danger" disabled={busy} aria-label={`${t('trn.deleteBtn')}: ${x.name}`} title={t('trn.deleteBtn')} onClick={() => onDelete(x)}>
        <Trash2 size={18} />
      </button>
    </li>
  );
  return (
    <>
      {active && (
        <EasyCard icon={Trophy} tone="accent" title={t('ez.tournaments.runs', { name: active.name })} help={t('ez.tournaments.runsHelp', { n: matchesLeft(active) })}>
          <button type="button" className="ez-tournaments-main" onClick={() => onOpen(active)}>
            <Swords size={24} aria-hidden="true" /> {t('ez.tournaments.toResults')}
          </button>
        </EasyCard>
      )}
      {list.length === 0 && (
        <EmptyState icon={<Trophy size={44} />} title={t('ez.tournaments.empty')}>
          <p>{t('ez.tournaments.emptyHelp')}</p>
        </EmptyState>
      )}
      <button type="button" className={`ez-tournaments-main${active ? ' is-quiet' : ''}`} onClick={onNew}>
        <Plus size={24} aria-hidden="true" /> {t('trn.createBtn')}
      </button>
      {drafts.length > 0 && (
        <EasyCard icon={Pencil} title={t('ez.tournaments.drafts')} help={t('ez.tournaments.draftsHelp')}>
          <ul className="ez-tournaments-list">{drafts.map((x) => row(x, <span>{t('ez.tournaments.players', { n: x.participants.length })}</span>, t('ez.tournaments.goOn'), ArrowRight))}</ul>
        </EasyCard>
      )}
      {past.length > 0 && (
        <EasyCard icon={Flag} title={t('ez.tournaments.past')}>
          <ul className="ez-tournaments-list">
            {past.slice(0, all ? undefined : PAST_SHOWN).map((x) => {
              const won = champions(x);
              return row(
                x,
                won.length > 0 ? (
                  <span className="ez-tournaments-won">
                    <Trophy size={16} aria-hidden="true" /> {won.join(', ')}
                  </span>
                ) : (
                  <span>{t('ez.tournaments.noWinner')}</span>
                ),
                t('ez.tournaments.look'),
                Eye,
              );
            })}
          </ul>
          {past.length > PAST_SHOWN && !all && (
            <button type="button" className="btn" onClick={() => setAll(true)}>
              {t('ez.tournaments.showAll', { n: past.length })}
            </button>
          )}
        </EasyCard>
      )}
    </>
  );
}

/* ---------- the way: five steps ---------- */

const STEPS: Array<{ title: I18nKey; icon: LucideIcon }> = [
  { title: 'ez.tournaments.step1', icon: CalendarDays },
  { title: 'ez.tournaments.step2', icon: Users },
  { title: 'ez.tournaments.step3', icon: Monitor },
  { title: 'ez.tournaments.step4', icon: Play },
  { title: 'ez.tournaments.step5', icon: Trophy },
];

/** Steps 1-4 can be opened in any order before the start; afterwards the row only shows where we are. */
export function Path({ now, ready, onGo }: { now: number; ready: (step: number) => boolean; onGo?: (step: Step) => void }) {
  const { t } = useI18n();
  return (
    <div className="ez-steps ez-tournaments-path" role="group" aria-label={t('ez.steps')}>
      {STEPS.map(({ title, icon: Icon }, i) => {
        const n = i + 1;
        const done = n !== now && ready(n);
        return (
          <button key={title} type="button" className={`ez-step${n === now ? ' is-now' : ''}${done ? ' is-done' : ''}`} aria-current={n === now ? 'step' : undefined} disabled={n !== now && (!onGo || n === 5)} onClick={() => n !== now && onGo?.(n as Step)}>
            <span className="ez-step-num">{done ? <Check size={16} /> : n}</span>
            <strong>
              <Icon size={16} aria-hidden="true" /> {t(title)}
            </strong>
          </button>
        );
      })}
    </div>
  );
}

/* ---------- 1. name and time ---------- */

const CLOCKS = [12, 14, 16, 18, 20].map((h) => h * 60);

function StartClock({ value, onChange }: { value: number; onChange: (min: number) => void }) {
  const { t } = useI18n();
  const id = useId();
  const say = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const [text, setText] = useState(say(value));
  const [bad, setBad] = useState('');
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(say(value));
  }, [value]);
  const set = (min: number) => {
    setBad('');
    onChange(min);
  };
  const finish = () => {
    editing.current = false;
    const min = parseTime(text);
    if (min === null) setBad(text.trim());
    else set(min);
    setText(say(min === null ? value : min % 1440));
  };
  return (
    <div className="ez-tournaments-field">
      <label htmlFor={id}>{t('ez.tournaments.time')}</label>
      <div className="ez-tournaments-clock">
        <button type="button" className="btn" aria-label={t('ez.tournaments.earlier')} title={t('ez.tournaments.earlier')} onClick={() => set(value - 30)}>
          <Minus size={20} />
        </button>
        <input
          id={id}
          className="input ez-input"
          value={text}
          inputMode="numeric"
          maxLength={5}
          autoComplete="off"
          onFocus={(e) => {
            editing.current = true;
            setBad('');
            e.target.select();
          }}
          onBlur={finish}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onChange={(e) => {
            setText(e.target.value);
            const min = parseTime(e.target.value, false);
            if (min !== null) onChange(min);
          }}
        />
        <button type="button" className="btn" aria-label={t('ez.tournaments.later')} title={t('ez.tournaments.later')} onClick={() => set(value + 30)}>
          <Plus size={20} />
        </button>
      </div>
      <div className="ez-tournaments-chips" role="group" aria-label={t('ez.tournaments.time')}>
        {CLOCKS.map((min) => (
          <button key={min} type="button" className="ez-tournaments-chip" aria-pressed={min === value} onClick={() => set(min)}>
            {say(min)}
          </button>
        ))}
      </div>
      {bad && <EasyNote tone="warn">{t('ez.tournaments.badTime', { typed: bad })}</EasyNote>}
    </div>
  );
}

export function NameStep({ draft, edit, list, nowMs }: { draft: Tournament; edit: Edit; list: Tournament[]; nowMs: number }) {
  const { t, day, when, left } = useWords(nowMs);
  const id = useId();
  const start = Date.parse(draft.startAt);
  const chosen = dayKey(new Date(start));
  const days = Array.from({ length: 7 }, (_, i) => dayAfter(nowMs, i));
  return (
    <>
      <EasyCard icon={Trophy} title={t('ez.tournaments.nameTitle')} help={t('ez.tournaments.nameHelp')}>
        <div className="ez-tournaments-field">
          <label htmlFor={`${id}n`}>{t('trn.nameLabel')}</label>
          <input id={`${id}n`} className="input ez-input" maxLength={100} value={draft.name} onChange={(e) => edit({ name: e.target.value })} />
          {!draft.name.trim() && <EasyNote tone="warn">{t('ez.tournaments.needName')}</EasyNote>}
        </div>
        <div className="ez-tournaments-field">
          <label htmlFor={`${id}g`}>{t('trn.gameLabel')}</label>
          <div className="ez-tournaments-chips" role="group" aria-label={t('trn.gameLabel')}>
            {gameChoices(list).map((g) => (
              <button key={g} type="button" className="ez-tournaments-chip" aria-pressed={g === draft.game} onClick={() => edit({ game: g })}>
                <Gamepad2 size={16} aria-hidden="true" /> {g}
              </button>
            ))}
          </div>
          <input id={`${id}g`} className="input ez-input" maxLength={80} placeholder={t('ez.tournaments.otherGame')} value={draft.game} onChange={(e) => edit({ game: e.target.value })} />
        </div>
      </EasyCard>
      <EasyCard icon={CalendarDays} title={t('ez.tournaments.timeTitle')} help={t('ez.tournaments.timeHelp')}>
        <div className="ez-tournaments-chips" role="group" aria-label={t('ez.tournaments.day')}>
          {days.map((d) => (
            <button key={dayKey(d)} type="button" className="ez-tournaments-chip" aria-pressed={dayKey(d) === chosen} onClick={() => edit({ startAt: withDay(draft.startAt, dayKey(d)) })}>
              {day(d)}
            </button>
          ))}
          <label className="ez-tournaments-date">
            {t('ez.tournaments.otherDay')}
            <input type="date" className="input ez-input" value={chosen} onChange={(e) => edit({ startAt: withDay(draft.startAt, e.target.value) })} />
          </label>
        </div>
        <StartClock value={minutesOf(draft.startAt)} onChange={(min) => edit({ startAt: withMinutes(draft.startAt, min) })} />
        {start > nowMs ? (
          <p className="ez-tournaments-big" aria-live="polite">
            {t('ez.tournaments.startsIn', { when: when(draft.startAt), left: left(start - nowMs) })}
          </p>
        ) : (
          <EasyNote tone="warn">{t('ez.tournaments.startPast', { when: when(draft.startAt) })}</EasyNote>
        )}
      </EasyCard>
    </>
  );
}

/* ---------- 2. players ---------- */

export interface Typed {
  text: string;
  last: AddResult | null;
}

export function PlayersStep({ draft, edit, typed, setTyped, onAdd }: { draft: Tournament; edit: Edit; typed: Typed; setTyped: (v: Typed) => void; onAdd: (text: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  const [gone, setGone] = useState<{ name: string; at: number } | null>(null);
  const names = draft.participants;
  const table = draft.format === 'table';
  const places = Math.max(placesOf(draft), names.length);
  const free = places - names.length;
  const { last } = typed;
  const put = (participants: string[]) => {
    setGone(null);
    edit({ participants });
  };
  return (
    <EasyCard icon={Users} title={t('ez.tournaments.playersTitle')} help={t('ez.tournaments.playersHelp')}>
      <form
        className="ez-tournaments-add"
        onSubmit={(e) => {
          e.preventDefault();
          setGone(null);
          onAdd(typed.text);
        }}
      >
        <label htmlFor={id}>{t('ez.tournaments.playerName')}</label>
        <input
          id={id}
          className="input ez-input"
          autoFocus
          autoComplete="off"
          value={typed.text}
          disabled={names.length >= MAX_PLAYERS}
          placeholder={t('ez.tournaments.playerPlaceholder')}
          onChange={(e) => setTyped({ text: e.target.value, last: null })}
          onPaste={(e) => {
            // An input would glue the lines together.
            const text = e.clipboardData.getData('text');
            if (!/[\r\n]/.test(text.trim())) return;
            e.preventDefault();
            setGone(null);
            onAdd(text);
          }}
        />
        <button type="submit" className="btn primary" disabled={!typed.text.trim()}>
          <UserPlus size={20} /> {t('ez.tournaments.add')}
        </button>
      </form>
      <div className="ez-tournaments-field" aria-live="polite">
        {last && last.added.length > 1 && <EasyNote>{t('ez.tournaments.addedMany', { n: last.added.length })}</EasyNote>}
        {last && last.twice.length > 0 && <EasyNote tone="warn">{t('ez.tournaments.twice', { list: last.twice.join(', ') })}</EasyNote>}
        {last && last.bad.length > 0 && <EasyNote tone="warn">{t('ez.tournaments.badName', { list: last.bad.join(', ') })}</EasyNote>}
        {last && last.noRoom.length > 0 && <EasyNote tone="warn">{t('ez.tournaments.noRoom', { max: MAX_PLAYERS, list: last.noRoom.join(', ') })}</EasyNote>}
        {gone && (
          <div className="ez-tournaments-undo">
            {t('ez.tournaments.removed', { name: gone.name })}
            <button type="button" className="btn" onClick={() => put([...names.slice(0, gone.at), gone.name, ...names.slice(gone.at)].slice(0, MAX_PLAYERS))}>
              <Undo2 size={18} /> {t('ez.tournaments.putBack')}
            </button>
          </div>
        )}
      </div>
      <div className="ez-tournaments-count">
        <strong>{t('ez.tournaments.players', { n: names.length })}</strong>
        {names.length > 2 && (
          <button type="button" className="btn" onClick={() => put(shuffled(names))}>
            <Shuffle size={18} /> {t('ez.tournaments.shuffle')}
          </button>
        )}
      </div>
      <ol className="ez-tournaments-places">
        {names.map((name, i) => (
          <li key={name}>
            <b aria-hidden="true">{i + 1}</b>
            <span>{name}</span>
            <button
              type="button"
              className="btn"
              aria-label={t('ez.tournaments.remove', { name })}
              title={t('ez.tournaments.remove', { name })}
              onClick={() => {
                edit({ participants: names.filter((x) => x !== name) });
                setGone({ name, at: i });
              }}
            >
              <X size={18} />
            </button>
          </li>
        ))}
        {Array.from({ length: free }, (_, i) => (
          <li key={`free${i}`} className="is-free">
            <b aria-hidden="true">{names.length + i + 1}</b>
            <span>{t('ez.tournaments.freePlace')}</span>
          </li>
        ))}
      </ol>
      {names.length < 2 ? (
        <EasyNote>{t('ez.tournaments.needTwo')}</EasyNote>
      ) : table ? (
        <EasyNote>{t('ez.tournaments.tableNote')}</EasyNote>
      ) : names.length === 2 ? (
        <EasyNote>{t('ez.tournaments.onlyFinal')}</EasyNote>
      ) : free > 0 ? (
        <EasyNote>{t('ez.tournaments.someSkip', { places, free })}</EasyNote>
      ) : (
        <EasyNote>{t('ez.tournaments.full', { places })}</EasyNote>
      )}
    </EasyCard>
  );
}

/* ---------- 3. computers ---------- */

const SEAT_LOOK: Record<SeatState, { icon: LucideIcon; word: I18nKey }> = {
  free: { icon: Smile, word: 'ez.pcs.free' },
  occupied: { icon: User, word: 'ez.pcs.busy' },
  unknown: { icon: CircleHelp, word: 'ez.pcs.maybe' },
  offline: { icon: PowerOff, word: 'ez.pcs.off' },
  service: { icon: Wrench, word: 'ez.pcs.repair' },
  booked: { icon: CalendarClock, word: 'ez.pcs.reserved' },
  missing: { icon: CircleHelp, word: 'ez.tournaments.pcMissing' },
};

/** What is wrong with the chosen computers right now, the same findings as on the hall plan of the detailed view. */
export function useWarnings(draft: Tournament, hall: HallNow): string[] {
  const { t, nums, left } = useWords(hall.nowMs);
  const plan = planReserve({ tournament: draft, matchId: null, pcs: hall.pcs, runtimes: hall.runtimes, nowMs: hall.nowMs, all: hall.list });
  const clock = (iso: string | number) => clockLabel(iso, hall.nowMs);
  const out: string[] = [];
  if (plan.playerClash.length > 0) {
    const pcs = nums(plan.playerClash);
    out.push(plan.started ? t('ez.tournaments.playNow', { pcs }) : t('ez.tournaments.playSoon', { pcs, left: left(plan.startMs - hall.nowMs) }));
    for (const m of plan.moves) out.push(m.to === null ? t('ez.tournaments.noSeat', { from: m.from }) : t('ez.tournaments.move', { from: m.from, to: m.to }));
  }
  if (plan.service.length > 0) out.push(t('ez.tournaments.service', { pcs: nums(plan.service) }));
  for (const r of plan.rows) if (r.booking) out.push(t('ez.tournaments.booked', { pc: r.id, from: clock(r.booking.from), to: clock(r.booking.to) }));
  if (plan.unknown.length > 0) out.push(t('ez.tournaments.unknown', { pcs: nums(plan.unknown) }));
  if (plan.offline.length > 0) out.push(t('ez.tournaments.offline', { pcs: nums(plan.offline) }));
  if (plan.missing.length > 0) out.push(t('ez.tournaments.missing', { pcs: nums(plan.missing) }));
  return out;
}

function Warnings({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <EasyNote tone="warn">
      <span className="ez-tournaments-lines">
        {lines.map((x) => (
          <span key={x}>{x}</span>
        ))}
      </span>
    </EasyNote>
  );
}

export function PcsStep({ draft, edit, hall }: { draft: Tournament; edit: Edit; hall: HallNow }) {
  const { t, nums } = useWords(hall.nowMs);
  const lines = useWarnings(draft, hall);
  const need = draft.participants.length;
  const chosen = draft.pcIds;
  const filled = fillSeats(draft, need, hall.pcs, hall.runtimes, hall.nowMs);
  const more = filled.length - chosen.length;
  const lost = chosen.filter((id) => !hall.pcs.some((p) => p.id === id));
  const zones = [...zonesOf(hall.pcs).map((zone) => ({ zone, ids: hall.pcs.filter((p) => p.zone === zone).map((p) => p.id) })), { zone: '', ids: lost }].filter((z) => z.ids.length > 0);
  return (
    <EasyCard icon={Monitor} title={t('ez.tournaments.pcsTitle')} help={t('ez.tournaments.pcsHelp')}>
      <div className="ez-tournaments-count">
        <strong aria-live="polite">{t('ez.tournaments.pcsCount', { n: chosen.length, players: need })}</strong>
        {more > 0 && (
          <button type="button" className="btn primary" onClick={() => edit({ pcIds: filled })}>
            <Plus size={18} /> {t('ez.tournaments.fill', { n: more })}
          </button>
        )}
        {chosen.length > 0 && (
          <button type="button" className="btn" onClick={() => edit({ pcIds: [] })}>
            <X size={18} /> {t('ez.pcs.pickNone')}
          </button>
        )}
      </div>
      {zones.map(({ zone, ids }) => (
        <div key={zone} className="ez-tournaments-zone">
          {zones.length > 1 && zone && <h4>{zone}</h4>}
          <div className="ez-tournaments-pcs" role="group" aria-label={zone || t('ez.tournaments.pcsTitle')}>
            {ids.map((id) => {
              const state = seatState(
                hall.pcs.find((p) => p.id === id),
                hall.runtimes[id],
                draft.startAt,
                hall.nowMs,
              );
              const { icon: Icon, word } = SEAT_LOOK[state];
              const on = chosen.includes(id);
              return (
                <button key={id} type="button" className={`is-${state}`} aria-pressed={on} aria-label={`${t('common.pcNum', { id })}, ${t(word)}`} onClick={() => edit({ pcIds: on ? chosen.filter((x) => x !== id) : [...chosen, id].sort((a, b) => a - b) })}>
                  {on && <Check size={18} className="ez-tournaments-tick" aria-hidden="true" />}
                  <strong>{id}</strong>
                  <span>
                    <Icon size={14} aria-hidden="true" /> {t(word)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {hall.pcs.length === 0 && <EasyNote tone="warn">{t('ez.tournaments.noPcsAtAll')}</EasyNote>}
      <EasyNote>{chosen.length > 0 ? t('ez.tournaments.holdNote', { pcs: nums(chosen) }) : t('ez.tournaments.noPcs')}</EasyNote>
      <Warnings lines={lines} />
    </EasyCard>
  );
}

/* ---------- 4. go ---------- */

/** What the start does, in words: the computers, the guests, the TVs, the reminder. */
function StartEffects({ draft, hall }: { draft: Tournament; hall: HallNow }) {
  const { t, nums, clock } = useWords(hall.nowMs);
  const tvs = tvTargets(draft, hall.screens);
  const remind = reminder(draft, hall.nowMs);
  const line = (Icon: LucideIcon, text: string) => (
    <li>
      <Icon size={20} aria-hidden="true" /> <span>{text}</span>
    </li>
  );
  return (
    <ul className="ez-tournaments-effects">
      {draft.pcIds.length > 0 ? line(Lock, t('ez.tournaments.willHold', { pcs: nums(draft.pcIds) })) : line(Lock, t('ez.tournaments.willHoldNone'))}
      {draft.pcIds.length > 0 && line(Smile, t('ez.tournaments.willNotKick'))}
      {line(Tv, tvs.length > 0 ? t('ez.tournaments.willShow', { tvs: tvs.map((x) => x.name).join(', ') }) : t('ez.tournaments.willShowNone'))}
      {remind.kind === 'at' && line(Megaphone, t('ez.tournaments.willRemind', { time: clock(remind.ms) }))}
      {remind.kind === 'now' && line(Megaphone, t('ez.tournaments.willRemindNow'))}
      {remind.kind === 'past' && line(Megaphone, t('ez.tournaments.willRemindNot'))}
    </ul>
  );
}

export function GoStep({ draft, edit, hall, busy, onStep, onStart, onOpenOther }: { draft: Tournament; edit: Edit; hall: HallNow; busy: boolean; onStep: (s: Step) => void; onStart: () => void; onOpenOther: (t: Tournament) => void }) {
  const { t, nums, when } = useWords(hall.nowMs);
  const [lastTv, setLastTv] = useState(false);
  const lines = useWarnings(draft, hall);
  const other = hall.list.find((x) => x.status === 'active' && x.id !== draft.id);
  const few = draft.participants.length < 2;
  const targets = tvTargets(draft, hall.screens);
  const known = [...hall.screens.map((s) => ({ id: s.id, name: s.name || s.id, online: s.online })), ...targets.filter((x) => !hall.screens.some((s) => s.id === x.id))];
  const first = draft.matches.filter((m) => m.round === 1 && isGame(m));
  const fact = (step: Step, Icon: LucideIcon, title: string, text: string) => (
    <li>
      <Icon size={22} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        <span>{text}</span>
      </div>
      <button type="button" className="btn" aria-label={`${t('ez.tournaments.change')}: ${title}`} onClick={() => onStep(step)}>
        <Pencil size={16} /> {t('ez.tournaments.change')}
      </button>
    </li>
  );
  return (
    <>
      <EasyCard icon={Eye} title={t('ez.tournaments.checkTitle')} help={t('ez.tournaments.checkHelp')}>
        <ul className="ez-tournaments-facts">
          {fact(1, Trophy, draft.name, [draft.game, when(draft.startAt)].filter(Boolean).join(' · '))}
          {fact(2, Users, t('ez.tournaments.players', { n: draft.participants.length }), draft.participants.join(', ') || t('ez.tournaments.needTwo'))}
          {fact(3, Monitor, t('ez.tournaments.step3'), nums(draft.pcIds) || t('ez.tournaments.noPcs'))}
        </ul>
        {first.length > 0 && (
          <div className="ez-tournaments-field">
            <strong>{t('ez.tournaments.firstPairs')}</strong>
            <ul className="ez-tournaments-pairs">
              {first.map((m) => (
                <li key={m.id}>
                  <strong>{m.teamA}</strong> <Swords size={16} aria-label={t('ez.tournaments.versus')} /> <strong>{m.teamB}</strong>
                  {m.pcIds && <span>{t('ez.tournaments.atPcs', { pcs: nums(m.pcIds) })}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </EasyCard>
      {known.length > 0 && (
        <EasyCard icon={Tv} title={t('ez.tournaments.tvTitle')} help={t('ez.tournaments.tvHelp')}>
          <div className="ez-tournaments-chips" role="group" aria-label={t('ez.tournaments.tvTitle')}>
            {known.map((tv) => {
              const on = targets.some((x) => x.id === tv.id);
              return (
                <button
                  key={tv.id}
                  type="button"
                  className="ez-tournaments-chip"
                  aria-pressed={on}
                  onClick={() => {
                    const next = toggleTv(draft, tv.id, hall.screens);
                    setLastTv(!next);
                    if (next) edit({ screenIds: next });
                  }}
                >
                  {on ? <Check size={18} aria-hidden="true" /> : <Tv size={18} aria-hidden="true" />} {tv.name}
                  {!tv.online && <small>{t('ez.tournaments.tvOff')}</small>}
                </button>
              );
            })}
          </div>
          {lastTv && <EasyNote tone="warn">{t('ez.tournaments.tvLast')}</EasyNote>}
        </EasyCard>
      )}
      <EasyCard icon={Play} tone="accent" title={t('ez.tournaments.goTitle')}>
        <StartEffects draft={draft} hall={hall} />
        <Warnings lines={lines} />
        {few && <EasyNote tone="warn">{t('ez.tournaments.needTwo')}</EasyNote>}
        {other && (
          <>
            <EasyNote tone="warn">{t('trnViz.risk.otherActive', { name: other.name })}</EasyNote>
            <button type="button" className="btn" onClick={() => onOpenOther(other)}>
              <ArrowRight size={18} /> {t('ez.tournaments.openOther')}
            </button>
          </>
        )}
        <button type="button" className="ez-tournaments-main" disabled={busy || few || !!other || !draft.name.trim()} onClick={onStart}>
          <Play size={24} aria-hidden="true" /> {t('ez.tournaments.start')}
        </button>
      </EasyCard>
    </>
  );
}

/* ---------- questions before something that cannot be taken back easily ---------- */

export function AskDialog({ title, icon: Icon, yes, danger, disabled, onYes, onClose, children }: { title: string; icon: LucideIcon; yes: string; danger?: boolean; disabled?: boolean; onYes: () => void; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Modal
      wide
      title={title}
      icon={<Icon size={20} color={danger ? 'var(--err)' : 'var(--accent-text)'} />}
      onClose={onClose}
      footer={
        <div className="ez-tournaments-foot">
          <button type="button" className="btn" autoFocus onClick={onClose}>
            {t('ez.pcs.nothing')}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'danger solid' : 'primary'}`}
            disabled={disabled}
            onClick={() => {
              onClose();
              onYes();
            }}
          >
            <Icon size={18} /> {yes}
          </button>
        </div>
      }
    >
      <div className="ez-stack">{children}</div>
    </Modal>
  );
}

export function StartDialog({ draft, hall, busy, onYes, onClose }: { draft: Tournament; hall: HallNow; busy: boolean; onYes: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const lines = useWarnings(draft, hall);
  const blocked = busy || hall.list.some((x) => x.status === 'active' && x.id !== draft.id);
  return (
    <AskDialog title={t('ez.tournaments.askStart', { name: draft.name })} icon={Play} yes={t('ez.tournaments.yesStart')} disabled={blocked} onYes={onYes} onClose={onClose}>
      <StartEffects draft={draft} hall={hall} />
      <Warnings lines={lines} />
    </AskDialog>
  );
}

export function FinishDialog({ trn, hall, busy, onYes, onClose }: { trn: Tournament; hall: HallNow; busy: boolean; onYes: () => void; onClose: () => void }) {
  const { t, nums } = useWords(hall.nowMs);
  const left = matchesLeft(trn);
  const won = champions(trn);
  return (
    <AskDialog title={t('ez.tournaments.askFinish', { name: trn.name })} icon={Flag} yes={t('ez.tournaments.yesFinish')} danger={left > 0} disabled={busy} onYes={onYes} onClose={onClose}>
      {left > 0 && <EasyNote tone="warn">{t('ez.tournaments.finishEarly', { n: left })}</EasyNote>}
      {won.length > 0 && <p className="ez-tournaments-big">{t('ez.tournaments.winner', { name: won.join(', ') })}</p>}
      <ul className="ez-tournaments-effects">
        {trn.pcIds.length > 0 && (
          <li>
            <Monitor size={20} aria-hidden="true" /> <span>{t('ez.tournaments.willFree', { pcs: nums(trn.pcIds) })}</span>
          </li>
        )}
        <li>
          <Tv size={20} aria-hidden="true" /> <span>{t('ez.tournaments.willRestore')}</span>
        </li>
        <li>
          <Trophy size={20} aria-hidden="true" /> <span>{t('ez.tournaments.willKeep')}</span>
        </li>
      </ul>
    </AskDialog>
  );
}

/* ---------- 5. results ---------- */

function ScoreField({ label, value, disabled, onChange }: { label: string; value: number | null; disabled: boolean; onChange: (v: number | null) => void }) {
  const { t } = useI18n();
  const name = t('ez.tournaments.scoreOf', { name: label });
  return (
    <div className="ez-tournaments-score" role="group" aria-label={name}>
      <button type="button" className="btn" disabled={disabled || !value} aria-label={`${name}: −1`} onClick={() => onChange(Math.max(0, (value ?? 0) - 1))}>
        <Minus size={18} />
      </button>
      <input
        className="input ez-input"
        inputMode="numeric"
        maxLength={4}
        autoComplete="off"
        placeholder="–"
        aria-label={name}
        disabled={disabled}
        value={value ?? ''}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '');
          onChange(digits ? Number(digits) : null);
        }}
      />
      <button type="button" className="btn" disabled={disabled || (value ?? 0) >= 9999} aria-label={`${name}: +1`} onClick={() => onChange((value ?? 0) + 1)}>
        <Plus size={18} />
      </button>
    </div>
  );
}

const SCORE_TEXT: Record<NonNullable<ReturnType<typeof scoreProblem>>, I18nKey> = {
  half: 'ez.tournaments.scoreHalf',
  other: 'ez.tournaments.scoreOther',
  equal: 'ez.tournaments.scoreEqual',
  notEqual: 'ez.tournaments.scoreNotEqual',
};

/** The question of the evening: two big buttons with the names, the score above them if somebody counts it. */
export function WhoWon({ trn, match, busy, onResult, onTyped }: { trn: Tournament; match: TournamentMatch; busy: boolean; onResult: (outcome: Outcome, score: Score) => void; onTyped: (typed: boolean) => void }) {
  const { t, nums } = useWords(0);
  const saved: Score = { a: match.scoreA ?? null, b: match.scoreB ?? null };
  const [score, setScore] = useState<Score>(saved);
  const [problem, setProblem] = useState<ReturnType<typeof scoreProblem>>(null);
  const table = trn.format === 'table';
  const change = (next: Score) => {
    setScore(next);
    setProblem(null);
    onTyped(next.a !== saved.a || next.b !== saved.b);
  };
  const typedRef = useRef(onTyped);
  typedRef.current = onTyped;
  // Another match on top: the score typed for this one is gone.
  useEffect(() => () => typedRef.current(false), []);
  const press = (outcome: Outcome) => {
    const bad = scoreProblem(outcome, score, table);
    setProblem(bad);
    if (!bad) onResult(outcome, score);
  };
  const side = (outcome: 'a' | 'b', name: string) => (
    <div className="ez-tournaments-side">
      <ScoreField label={name} value={score[outcome]} disabled={busy} onChange={(v) => change({ ...score, [outcome]: v })} />
      <button type="button" className="ez-tournaments-win" disabled={busy} onClick={() => press(outcome)}>
        <Trophy size={30} aria-hidden="true" />
        <strong>{name}</strong>
        <span>{t('ez.tournaments.pressWin')}</span>
      </button>
    </div>
  );
  return (
    <>
      {match.pcIds && <p className="ez-tournaments-seats">{t('ez.tournaments.atPcs', { pcs: nums(match.pcIds) })}</p>}
      <div className="ez-tournaments-duel">
        {side('a', match.teamA)}
        <Swords size={26} aria-label={t('ez.tournaments.versus')} />
        {side('b', match.teamB)}
      </div>
      {table && (
        <button type="button" className="btn ez-tournaments-draw" disabled={busy} onClick={() => press('draw')}>
          {t('ez.tournaments.draw')}
        </button>
      )}
      {problem ? <EasyNote tone="warn">{t(SCORE_TEXT[problem])}</EasyNote> : <p className="ez-small">{t('ez.tournaments.scoreHelp')}</p>}
    </>
  );
}

const ROUND: Record<Exclude<RoundKind, 'round'>, I18nKey> = {
  final: 'trnViz.round.final',
  semi: 'trnViz.round.semi',
  quarter: 'trnViz.round.quarter',
  eighth: 'trnViz.round.eighth',
};

/** The whole bracket, with a button on every match something can be done with. */
function Bracket({ trn, current, busy, onPick, onFix }: { trn: Tournament; current?: string; busy: boolean; onPick?: (id: string) => void; onFix?: (m: TournamentMatch) => void }) {
  const { t, nums } = useWords(0);
  const slot = (s: TeamSlot) => (s.kind === 'team' ? s.name : s.kind === 'bye' ? t('trnViz.bye') : s.kind === 'winnerOf' ? t('trnViz.winnerOf', { n: s.n }) : t('trnViz.tbd'));
  return (
    <div className="ez-tournaments-bracket" tabIndex={0} role="group" aria-label={t('ez.tournaments.bracket')}>
      {bracketColumns(trn).map((col) => (
        <div key={col.round} className="ez-tournaments-col">
          <h4>{col.kind === 'round' ? t('trnViz.round.n', { round: col.round }) : t(ROUND[col.kind])}</h4>
          {col.matches.map(({ match: m, number, a, b }) => {
            const line = (s: TeamSlot, won: boolean, score?: number) => (
              <div className={won ? 'is-won' : s.kind === 'team' ? '' : 'is-ghost'}>
                {won && <Trophy size={14} aria-label={t('ez.tournaments.won')} />}
                <span>{slot(s)}</span>
                <b>{score ?? ''}</b>
              </div>
            );
            return (
              <div key={m.id} className={`ez-tournaments-match${m.id === current ? ' is-current' : ''}`}>
                <small>
                  #{number}
                  {m.pcIds && m.status !== 'done' && ` · ${t('ez.tournaments.atPcs', { pcs: nums(m.pcIds) })}`}
                </small>
                {line(a, !!m.winner && m.winner === m.teamA && isPlayed(m), m.scoreA)}
                {line(b, !!m.winner && m.winner === m.teamB && isPlayed(m), m.scoreB)}
                {onPick && m.status !== 'done' && isGame(m) && m.id !== current && (
                  <button type="button" className="btn" aria-label={`${t('ez.tournaments.enter')}: ${m.teamA} – ${m.teamB}`} onClick={() => onPick(m.id)}>
                    <Trophy size={16} /> {t('ez.tournaments.enter')}
                  </button>
                )}
                {onFix && canUndo(trn, m) === 'yes' && (
                  <button type="button" className="btn" disabled={busy} aria-label={`${t('ez.tournaments.fix')}: ${m.teamA} – ${m.teamB}`} onClick={() => onFix(m)}>
                    <Undo2 size={16} /> {t('ez.tournaments.fix')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Standings({ trn }: { trn: Tournament }) {
  const { t } = useI18n();
  return (
    <ol className="ez-tournaments-places">
      {computeTournamentStandings(trn.participants, trn.matches).map((r, i) => (
        <li key={r.participant}>
          <b aria-hidden="true">{i + 1}</b>
          <span>{r.participant}</span>
          <em>{t('ez.tournaments.points', { n: r.points, wins: r.wins })}</em>
        </li>
      ))}
    </ol>
  );
}

export interface ResultsProps {
  trn: Tournament;
  hall: HallNow;
  busy: boolean;
  /** true = saved */
  onResult: (match: TournamentMatch, outcome: Outcome, score: Score) => Promise<boolean>;
  onUndo: (match: TournamentMatch) => void;
  onFix: (match: TournamentMatch) => void;
  onMakePairs: () => void;
  onReset: () => void;
  onFinish: () => void;
  onTyped: (typed: boolean) => void;
  /** Asks about a typed score that is not saved yet */
  leave: (go: () => void) => void;
}

export function Results({ trn, hall, busy, onResult, onUndo, onFix, onMakePairs, onReset, onFinish, onTyped, leave }: ResultsProps) {
  const { t } = useWords(hall.nowMs);
  const [picked, setPicked] = useState<string | null>(null);
  const [lastId, setLastId] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const running = trn.status === 'active';
  const games = playable(trn);
  const match = games.find((m) => m.id === picked) ?? games[0];
  const last = trn.matches.find((m) => m.id === lastId && isPlayed(m));
  const won = champions(trn);
  const table = trn.format === 'table';
  const tvs = tvTargets(trn, hall.screens);
  const wrong = tvs.filter((x) => x.other);
  const played = trn.matches.some(isPlayed);
  const correct = (m: TournamentMatch, go: (m: TournamentMatch) => void) =>
    leave(() => {
      setPicked(m.id);
      go(m);
    });
  const crown = won.length > 0 && (
    <div className="ez-tournaments-champion">
      <Trophy size={52} aria-hidden="true" />
      <span>{t(won.length > 1 ? 'ez.tournaments.championsEqual' : 'ez.tournaments.champion')}</span>
      <strong>{won.join(', ')}</strong>
    </div>
  );
  return (
    <div className="ez-stack" ref={top}>
      {running && (
        <div aria-live="polite">
          {last && (
            <div className="ez-tournaments-undo is-ok">
              <Check size={20} aria-hidden="true" />
              {last.winner ? t('ez.tournaments.recorded', { name: last.winner }) : t('ez.tournaments.recordedDraw', { a: last.teamA, b: last.teamB })}
              {canUndo(trn, last) === 'yes' && (
                <button type="button" className="btn" disabled={busy} onClick={() => correct(last, onUndo)}>
                  <Undo2 size={18} /> {t('ez.tournaments.undo')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {crown}
      {running && match && (
        <EasyCard icon={Swords} tone="accent" title={t('ez.tournaments.whoWon')} help={t('ez.tournaments.whoWonHelp', { n: matchesLeft(trn) })}>
          <WhoWon
            key={match.id}
            trn={trn}
            match={match}
            busy={busy}
            onTyped={onTyped}
            onResult={(outcome, score) => {
              void onResult(match, outcome, score).then((ok) => {
                if (!ok) return;
                setLastId(match.id);
                setPicked(null);
              });
            }}
          />
        </EasyCard>
      )}
      {running && trn.matches.length === 0 && (
        <EasyCard icon={Swords} title={t('ez.tournaments.noPairs')} help={t(trn.participants.length < 2 ? 'ez.tournaments.noPairsFew' : 'ez.tournaments.noPairsHelp')}>
          {trn.participants.length >= 2 && (
            <button type="button" className="ez-tournaments-main" disabled={busy} onClick={onMakePairs}>
              <Swords size={24} aria-hidden="true" /> {t('ez.tournaments.makePairs')}
            </button>
          )}
        </EasyCard>
      )}
      {running && won.length > 0 && (
        <button type="button" className="ez-tournaments-main" disabled={busy} onClick={onFinish}>
          <Flag size={24} aria-hidden="true" /> {t('ez.tournaments.finish')}
        </button>
      )}
      {running && wrong.length > 0 && <EasyNote tone="warn">{t('ez.tournaments.tvWrong', { tvs: wrong.map((x) => x.name).join(', '), tab: t('nav.tv') })}</EasyNote>}
      {table && trn.matches.length > 0 && (
        <EasyCard icon={Trophy} title={t('trn.standingsTitle')} help={t('ez.tournaments.pointsHelp')}>
          <Standings trn={trn} />
        </EasyCard>
      )}
      {trn.matches.length > 0 && (
        <EasyCard icon={Users} title={t(table ? 'ez.tournaments.allMatches' : 'ez.tournaments.bracket')} help={running ? t('ez.tournaments.bracketHelp') : undefined}>
          <Bracket
            trn={trn}
            busy={busy}
            current={running ? match?.id : undefined}
            onPick={
              running
                ? (id) =>
                    leave(() => {
                      setPicked(id);
                      top.current?.scrollIntoView({ block: 'start' });
                    })
                : undefined
            }
            onFix={running ? (m) => correct(m, onFix) : undefined}
          />
          {running && trn.matches.some((m) => canUndo(trn, m) === 'later') && <p className="ez-small">{t('ez.tournaments.fixLater')}</p>}
        </EasyCard>
      )}
      {running && (
        <div className="ez-tournaments-foot">
          {played && (
            <button type="button" className="btn" disabled={busy} onClick={onReset}>
              <RotateCcw size={18} /> {t('ez.tournaments.reset')}
            </button>
          )}
          {won.length === 0 && (
            <button type="button" className="btn" disabled={busy} onClick={onFinish}>
              <Flag size={18} /> {t('ez.tournaments.finish')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
