import { ArrowLeftRight, CalendarClock, CalendarDays, CalendarPlus, CalendarX, Check, ChevronDown, ChevronUp, DoorClosed, DoorOpen, History, Minus, Moon, Pencil, Plus, SunMoon, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { LocalizedText, SiteContentHourException } from '@vade/protocol';
import { translate, useI18n, type I18nKey } from '../../i18n';
import { ConfirmDialog } from '../../ui';
import { readLocalizedMap, resolveLocalized, warsawDateKey, WEEK_DAYS } from '../helpers';
import {
  addDays,
  addSpecial,
  axisEnd,
  clock,
  dateOf,
  dateProblem,
  duration,
  groupWeek,
  MAX_SPECIAL_DAYS,
  nextHolidays,
  parsePlan,
  parseTime,
  passesMidnight,
  pickWeek,
  planOn,
  planValue,
  rangeIssue,
  removePast,
  restoreWeek,
  samePlan,
  sameWeek,
  splitSpecial,
  stepTime,
  swapTimes,
  usualRange,
  weekdayOf,
  weekPlans,
  withTime,
  writeDays,
  type DateProblem,
  type DayKind,
  type DayPlan,
  type Range,
  type Week,
} from './hoursModel';
import { EasyCard, EasyChoice, EasyNote, EasyText, type SimpleEditorProps } from './kit';
import './hours.css';

const OPEN_AT = [10, 12, 14, 16].map((h) => h * 60);
const CLOSE_AT = [22, 24, 2, 4, 6].map((h) => h * 60);
const DATE_PROBLEM: Record<DateProblem, I18nKey> = { bad: 'ez.hours.dateBad', past: 'ez.hours.datePast', far: 'ez.hours.dateFar', taken: 'ez.hours.dateTaken' };
/** Ready notes for guests, already in four languages */
const REASONS: Array<{ key: I18nKey; ru: string }> = [
  { key: 'ez.hours.reasonHoliday', ru: '\u041f\u0440\u0430\u0437\u0434\u043d\u0438\u043a' },
  { key: 'ez.hours.reasonRepair', ru: '\u0422\u0435\u0445\u043d\u0438\u0447\u0435\u0441\u043a\u0438\u0435 \u0440\u0430\u0431\u043e\u0442\u044b' },
  { key: 'ez.hours.reasonPrivate', ru: '\u0427\u0430\u0441\u0442\u043d\u043e\u0435 \u043c\u0435\u0440\u043e\u043f\u0440\u0438\u044f\u0442\u0438\u0435' },
];

/** Names of days and hours said in words, in the language of the program. */
function useWords() {
  const { t, locale } = useI18n();
  const capital = (s: string) => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);
  const date = (ymd: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(dateOf(ymd));
  // 2024-01-01 was a Monday
  const weekday = (i: number, style: 'long' | 'short') => date(addDays('2024-01-01', i % 7), { weekday: style }).replace('.', '');
  const range = (r: Range) => t(passesMidnight(r) ? 'ez.hours.textNight' : 'ez.hours.textRange', { from: clock(r.from), to: clock(r.to) });
  const plan = (p: DayPlan) => (p.kind === 'hours' ? range(p) : t(p.kind === 'closed' ? 'ez.hours.textClosed' : p.kind === 'allDay' ? 'ez.hours.textAllDay' : 'ez.hours.textUnset'));
  const hoursLong = (min: number) => new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'long', maximumFractionDigits: 1 }).format(min / 60);
  return { capital, date, weekday, plan, hoursLong };
}

/** One big clock: − and + by half an hour, typing, and the most usual times as buttons. */
function TimeField({ side, range, disabled, below, onChange }: { side: keyof Range; range: Range; disabled: boolean; below?: string; onChange: (r: Range) => void }) {
  const { t } = useI18n();
  const id = useId();
  const value = clock(range[side]);
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<{ typed: string; same: boolean } | null>(null);
  useEffect(() => {
    if (!editing) setText(value);
  }, [value, editing]);
  const label = t(side === 'from' ? 'ez.hours.opens' : 'ez.hours.closes');
  const set = (min: number) => {
    const next = withTime(range, side, min);
    setProblem(next ? null : { typed: clock(min), same: true });
    if (next) onChange(next);
  };
  const step = (by: number) => {
    setProblem(null);
    onChange(stepTime(range, side, by));
  };
  const finish = () => {
    setEditing(false);
    if (!text.trim() || text === value) return;
    const min = parseTime(text);
    if (min === null) setProblem({ typed: text.trim(), same: false });
    else set(min);
  };
  return (
    <div className={`ez-hours-time${problem ? ' is-bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <div className="ez-hours-clock">
        <button type="button" aria-label={t('ez.hours.earlier', { what: label })} disabled={disabled} onClick={() => step(-30)}>
          <Minus size={20} />
        </button>
        <input
          id={id}
          value={text}
          disabled={disabled}
          inputMode="numeric"
          maxLength={5}
          autoComplete="off"
          onFocus={(e) => {
            setEditing(true);
            setProblem(null);
            e.target.select();
          }}
          onBlur={finish}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onChange={(e) => {
            setText(e.target.value);
            const min = parseTime(e.target.value, false);
            const next = min === null ? null : withTime(range, side, min);
            if (next) onChange(next);
          }}
        />
        <button type="button" aria-label={t('ez.hours.later', { what: label })} disabled={disabled} onClick={() => step(30)}>
          <Plus size={20} />
        </button>
      </div>
      <div className="ez-hours-chips" role="group" aria-label={label}>
        {(side === 'from' ? OPEN_AT : CLOSE_AT).map((min) => (
          <button key={min} type="button" className={`ez-hours-chip${range[side] === min ? ' is-on' : ''}`} aria-pressed={range[side] === min} disabled={disabled} onClick={() => set(min)}>
            {clock(min)}
          </button>
        ))}
      </div>
      {below && <span className="ez-hours-below">{below}</span>}
      {problem && <EasyNote tone="warn">{problem.same ? t('ez.hours.badSame', { time: problem.typed, value }) : t('ez.hours.badTime', { typed: problem.typed, value })}</EasyNote>}
    </div>
  );
}

/** Closed, round the clock or from – to: the same controls for a day of the week and for a special day. */
function DayEditor({ plan, start, nextDay, label, readOnly, onChange }: { plan: DayPlan; start: Range; nextDay: string; label: string; readOnly: boolean; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const words = useWords();
  /** Hours to come back to after trying "closed" */
  const last = useRef<Range | null>(null);
  if (plan.kind === 'hours') last.current = { from: plan.from, to: plan.to };
  const write = (p: DayPlan) => {
    const value = planValue(p);
    if (value) onChange(value);
  };
  const issue = plan.kind === 'hours' ? rangeIssue(plan) : null;
  return (
    <>
      <EasyChoice<DayKind>
        label={label}
        value={plan.kind}
        disabled={readOnly}
        options={[
          { value: 'hours', icon: DoorOpen, title: t('ez.hours.kindHours'), help: t('ez.hours.kindHoursHelp') },
          { value: 'allDay', icon: SunMoon, title: t('ez.hours.kindAllDay'), help: t('ez.hours.kindAllDayHelp') },
          { value: 'closed', icon: DoorClosed, title: t('ez.hours.kindClosed'), help: t('ez.hours.kindClosedHelp') },
        ]}
        onChange={(kind) => {
          if (kind === plan.kind) return;
          const back = last.current && rangeIssue(last.current) !== 'same' ? last.current : start;
          write(kind === 'hours' ? { kind, ...back } : { kind });
        }}
      />
      {plan.kind === 'hours' && (
        <>
          <div className="ez-hours-times">
            <TimeField side="from" range={plan} disabled={readOnly} onChange={(r) => write({ kind: 'hours', ...r })} />
            <TimeField side="to" range={plan} disabled={readOnly} below={issue !== 'same' && passesMidnight(plan) ? t('ez.hours.nextDay', { day: nextDay }) : undefined} onChange={(r) => write({ kind: 'hours', ...r })} />
          </div>
          {issue === 'same' && <EasyNote tone="warn">{t('ez.hours.warnSame')}</EasyNote>}
          {issue === 'short' && <EasyNote tone="warn">{t('ez.hours.warnShort', { hours: words.hoursLong(duration(plan)) })}</EasyNote>}
          {issue === 'long' && <EasyNote tone="warn">{t('ez.hours.warnLong', { hours: words.hoursLong(duration(plan)) })}</EasyNote>}
          {issue === 'early' && (
            <EasyNote tone="warn">
              {t('ez.hours.warnEarly', { time: clock(plan.from) })}{' '}
              <button type="button" className="btn ez-hours-btn" disabled={readOnly} onClick={() => write({ kind: 'hours', ...swapTimes(plan) })}>
                <ArrowLeftRight size={15} /> {t('ez.hours.swap')}
              </button>
            </EasyNote>
          )}
        </>
      )}
    </>
  );
}

/** A date by one press (today, tomorrow, holidays) or from the calendar. */
function DatePick({ list, today, self, confirm, onPick }: { list: SiteContentHourException[]; today: string; self?: number; confirm: string; onPick: (date: string) => void }) {
  const { t } = useI18n();
  const words = useWords();
  const id = useId();
  const [date, setDate] = useState('');
  const [problem, setProblem] = useState<DateProblem | null>(null);
  const near = [today, addDays(today, 1)];
  const offers = [...near, ...nextHolidays(today, 6).filter((d) => !near.includes(d))].filter((d) => !dateProblem(list, d, today)).slice(0, 6);
  const name = (d: string) => (d === today ? t('ez.hours.pickToday') : d === near[1] ? t('ez.hours.pickTomorrow') : words.date(d, { day: 'numeric', month: 'long' }));
  const pick = (d: string) => {
    const bad = dateProblem(list, d, today, self);
    setProblem(bad);
    if (!bad) onPick(d);
  };
  return (
    <div className="ez-hours-pick">
      <strong>{t('ez.hours.pickTitle')}</strong>
      <div className="ez-hours-chips">
        {offers.map((d) => (
          <button key={d} type="button" className="ez-hours-chip is-date" onClick={() => pick(d)}>
            {name(d)}
            <small>{words.date(d, { weekday: 'long' })}</small>
          </button>
        ))}
      </div>
      <form
        className="ez-hours-calendar"
        onSubmit={(e) => {
          e.preventDefault();
          pick(date);
        }}
      >
        <label htmlFor={id}>{t('ez.hours.pickOther')}</label>
        <input
          id={id}
          type="date"
          className="input ez-input"
          value={date}
          min={today}
          onChange={(e) => {
            setDate(e.target.value);
            setProblem(null);
          }}
        />
        <button type="submit" formNoValidate className="btn primary ez-hours-btn" disabled={!date}>
          <Check size={16} /> {confirm}
        </button>
      </form>
      {problem && <EasyNote tone="warn">{t(DATE_PROBLEM[problem])}</EasyNote>}
    </div>
  );
}

/** Opening hours as a picture of the week, and special days. Order of special days and raw texts live in the detailed view. */
export function HoursSimple({ draft, mutate, readOnly }: SimpleEditorProps) {
  const { t, lang } = useI18n();
  const words = useWords();
  const [openDay, setOpenDay] = useState<number | null>(null);
  const [undo, setUndo] = useState<{ before: Week; after: Week } | null>(null);
  const [adding, setAdding] = useState<'closed' | 'hours' | null>(null);
  const [openSpecial, setOpenSpecial] = useState<number | null>(null);
  const [moving, setMoving] = useState(false);
  const [confirm, setConfirm] = useState<{ remove: number } | 'past' | null>(null);

  const hours = draft.hours;
  const list = hours?.exceptions ?? [];
  const today = warsawDateKey();
  const plans = weekPlans(hours);
  const end = axisEnd(plans);
  const tick = end > 36 * 60 ? 720 : 360;
  const now = planOn(hours, today);
  const { upcoming, past } = splitSpecial(list, today);
  const full = list.length >= MAX_SPECIAL_DAYS;
  const dayRange = (first: number, last: number) => {
    if (last - first === 6) return t('ez.hours.everyDay');
    const name = (i: number) => words.capital(words.weekday(i, first === last ? 'long' : 'short'));
    return first === last ? name(first) : `${name(first)} – ${name(last)}`;
  };

  const copyTo = (from: number, to: number[]) => {
    const value = planValue(plans[from]);
    if (!value) return;
    const days = to.map((i) => WEEK_DAYS[i]);
    const before = pickWeek(hours);
    setUndo({ before, after: { ...before, ...Object.fromEntries(days.map((d) => [d, value])) } });
    mutate((d) => writeDays(d, days, value));
  };
  const showSpecial = (idx: number | null) => {
    setOpenSpecial(idx);
    setMoving(false);
  };
  const add = (date: string) => {
    const usual = parsePlan(hours?.[WEEK_DAYS[weekdayOf(date)]]);
    const range = usual.kind === 'hours' && rangeIssue(usual) !== 'same' ? usual : usualRange(plans);
    const value = adding === 'closed' ? 'closed' : planValue({ kind: 'hours', from: range.from, to: range.to });
    if (value) mutate((d) => addSpecial(d, date, value));
    setAdding(null);
    showSpecial(list.length);
  };
  const editSpecial = (idx: number, fn: (ex: SiteContentHourException) => void) =>
    mutate((d) => {
      const ex = d.hours?.exceptions?.[idx];
      if (ex) fn(ex);
    });
  const setNote = (idx: number, note: LocalizedText) =>
    editSpecial(idx, (ex) => {
      if (Object.values(readLocalizedMap(note)).some((s) => s.trim())) ex.note = note;
      else delete ex.note;
    });
  const dateName = (ymd: string) => words.date(ymd, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="ez-stack">
      <div className="ez-hours-say" aria-live="polite">
        {t('ez.hours.today', { day: words.weekday(weekdayOf(today), 'long') })} <strong>{words.plan(now.plan)}</strong>
        {now.special && <span> ({t('ez.hours.todaySpecial')})</span>}
      </div>

      <EasyCard icon={CalendarDays} title={t('ez.hours.weekTitle')} help={t('ez.hours.weekHelp')}>
        <div className="ez-hours-week">
          <div className="ez-hours-row is-axis" aria-hidden="true">
            <span />
            <span className="ez-hours-axis">
              {Array.from({ length: Math.floor(end / tick) + 1 }, (_, i) => i * tick).map((m) => (
                <i key={m} style={{ left: `${(m / end) * 100}%` }}>
                  {clock(m > 1440 ? m - 1440 : m)}
                </i>
              ))}
            </span>
          </div>
          {plans.map((plan, i) => {
            const isOpen = openDay === i;
            const others = WEEK_DAYS.map((_, d) => d).filter((d) => d !== i);
            const canCopy = planValue(plan) !== null;
            const check = plan.kind === 'unset' || (plan.kind === 'hours' && rangeIssue(plan) !== null);
            const long = words.capital(words.weekday(i, 'long'));
            const bar = plan.kind === 'hours' ? { from: plan.from, len: duration(plan) } : plan.kind === 'allDay' ? { from: 0, len: 1440 } : null;
            const copies: Array<{ key: I18nKey; days: number[] }> = [
              { key: 'ez.hours.copyAll', days: others },
              { key: 'ez.hours.copyWork', days: others.filter((d) => d < 5) },
              { key: 'ez.hours.copyWeekend', days: others.filter((d) => d >= 5) },
            ];
            return (
              <div key={WEEK_DAYS[i]} className={`ez-hours-day${isOpen ? ' is-open' : ''}`}>
                <button type="button" className="ez-hours-row" aria-expanded={isOpen} aria-label={`${long}: ${words.plan(plan)}${check ? `. ${t('ez.hours.check')}` : ''}`} onClick={() => setOpenDay(isOpen ? null : i)}>
                  <strong>{words.capital(words.weekday(i, 'short'))}</strong>
                  <span className="ez-hours-track">
                    {end > 1440 && <span className="ez-hours-night" style={{ left: `${(1440 / end) * 100}%` }} />}
                    {bar && <span className={`ez-hours-bar${plan.kind === 'allDay' ? ' is-all' : ''}`} style={{ left: `${(bar.from / end) * 100}%`, width: `${(bar.len / end) * 100}%` }} />}
                  </span>
                  <span className={`ez-hours-text${bar ? '' : ' is-none'}`}>
                    {plan.kind === 'hours' && passesMidnight(plan) && <Moon size={14} />}
                    {plan.kind === 'hours' ? `${clock(plan.from)} – ${clock(plan.to)}` : t(plan.kind === 'closed' ? 'ez.hours.kindClosed' : plan.kind === 'allDay' ? 'ez.hours.kindAllDay' : 'ez.hours.unset')}
                  </span>
                  {isOpen ? <ChevronUp size={18} /> : check ? <TriangleAlert size={18} className="ez-hours-check" /> : <Pencil size={16} />}
                </button>
                {isOpen && (
                  <div className="ez-hours-edit">
                    <DayEditor
                      plan={plan}
                      start={usualRange(plans)}
                      nextDay={words.weekday(i + 1, 'long')}
                      label={long}
                      readOnly={readOnly}
                      onChange={(value) => mutate((d) => writeDays(d, [WEEK_DAYS[i]], value))}
                    />
                    {canCopy && (
                      <div className="ez-hours-copy">
                        <strong>{t('ez.hours.copyTitle')}</strong>
                        <div className="ez-hours-chips">
                          {copies.map(({ key, days }) => (
                            <button key={key} type="button" className="ez-hours-chip" disabled={readOnly || days.every((d) => samePlan(plans[d], plan))} onClick={() => copyTo(i, days)}>
                              {t(key)}
                            </button>
                          ))}
                        </div>
                        <div className="ez-hours-chips">
                          {others.map((d) => {
                            const same = samePlan(plans[d], plan);
                            return (
                              <button key={d} type="button" className={`ez-hours-chip${same ? ' is-on' : ''}`} aria-pressed={same} aria-label={words.weekday(d, 'long')} disabled={readOnly || same} onClick={() => copyTo(i, [d])}>
                                {same && <Check size={14} />} {words.capital(words.weekday(d, 'short'))}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {undo && sameWeek(undo.after, pickWeek(hours)) && (
          <button
            type="button"
            className="btn ez-hours-btn ez-hours-undo"
            disabled={readOnly}
            onClick={() => {
              mutate((d) => restoreWeek(d, undo.before));
              setUndo(null);
            }}
          >
            <Undo2 size={16} /> {t('ez.hours.undo')}
          </button>
        )}
        {plans.every((p) => p.kind === 'closed') && <EasyNote tone="warn">{t('ez.hours.warnAllClosed')}</EasyNote>}
        <div className="ez-hours-sum">
          <strong>{t('ez.hours.sumTitle')}</strong>
          <ul>
            {groupWeek(plans).map((g) => (
              <li key={g.first}>
                {dayRange(g.first, g.last)}: {words.plan(g.plan)}
              </li>
            ))}
          </ul>
        </div>
      </EasyCard>

      <EasyCard icon={CalendarClock} title={t('ez.hours.specialTitle')} help={t('ez.hours.specialHelp')}>
        <div className="ez-hours-add">
          <button type="button" className={`ez-hours-addbtn${adding === 'closed' ? ' is-on' : ''}`} aria-expanded={adding === 'closed'} disabled={readOnly || full} onClick={() => setAdding(adding === 'closed' ? null : 'closed')}>
            <CalendarX size={24} aria-hidden="true" /> {t('ez.hours.addClosed')}
          </button>
          <button type="button" className={`ez-hours-addbtn${adding === 'hours' ? ' is-on' : ''}`} aria-expanded={adding === 'hours'} disabled={readOnly || full} onClick={() => setAdding(adding === 'hours' ? null : 'hours')}>
            <CalendarPlus size={24} aria-hidden="true" /> {t('ez.hours.addHours')}
          </button>
        </div>
        {full && <EasyNote tone="warn">{t(past.length > 0 ? 'ez.hours.fullPast' : 'ez.hours.full', { max: MAX_SPECIAL_DAYS })}</EasyNote>}
        {adding && !full && !readOnly && <DatePick list={list} today={today} confirm={t('ez.hours.pickAdd')} onPick={add} />}

        {upcoming.length === 0 && !adding && <p className="ez-hours-empty">{t('ez.hours.none')}</p>}
        {upcoming.map(({ idx, ex, lost }) => {
          const plan = parsePlan(ex.hours);
          const known = lost !== 'noDate';
          const isOpen = openSpecial === idx;
          const usual = known ? parsePlan(hours?.[WEEK_DAYS[weekdayOf(ex.date)]]) : null;
          const before = known ? planOn(hours, addDays(ex.date, -1)).plan : null;
          const note = resolveLocalized(ex.note, lang);
          const title = known ? words.capital(dateName(ex.date)) : t('ez.hours.noDate');
          return (
            <div key={idx} className={`ez-hours-special${isOpen ? ' is-open' : ''}`}>
              <div className="ez-hours-shead">
                <span className={`ez-hours-leaf${plan.kind === 'closed' ? ' is-closed' : ''}`} aria-hidden="true">
                  <small>{known ? words.date(ex.date, { month: 'short' }).replace('.', '') : ''}</small>
                  <b>{known ? Number(ex.date.slice(8)) : '?'}</b>
                </span>
                <div className="ez-hours-swhat">
                  <strong>{title}</strong>
                  <span>{words.capital(words.plan(plan))}</span>
                  {note && <span className="ez-small">{note}</span>}
                </div>
                <button type="button" className="btn ez-hours-btn" aria-expanded={isOpen} aria-label={`${t(isOpen ? 'ez.hours.done' : 'ez.hours.edit')}: ${title}`} onClick={() => showSpecial(isOpen ? null : idx)}>
                  {isOpen ? <Check size={16} /> : <Pencil size={16} />} {t(isOpen ? 'ez.hours.done' : 'ez.hours.edit')}
                </button>
                <button type="button" className="btn danger ez-hours-btn" aria-label={`${t('ez.hours.remove')}: ${title}`} title={t('ez.hours.remove')} disabled={readOnly} onClick={() => setConfirm({ remove: idx })}>
                  <Trash2 size={18} />
                </button>
              </div>
              {lost && <EasyNote tone="warn">{t(lost === 'noDate' ? 'ez.hours.lostNoDate' : lost === 'twice' ? 'ez.hours.lostTwice' : 'ez.hours.lostNoHours')}</EasyNote>}
              {usual && plan.kind !== 'unset' && samePlan(usual, plan) && <EasyNote>{t('ez.hours.asUsual')}</EasyNote>}
              {plan.kind === 'closed' && before?.kind === 'hours' && passesMidnight(before) && <EasyNote>{t('ez.hours.nightBefore', { date: words.date(addDays(ex.date, -1), { day: 'numeric', month: 'long' }), time: clock(before.to) })}</EasyNote>}
              {isOpen && (
                <div className="ez-hours-edit">
                  <DayEditor
                    plan={plan}
                    start={usual?.kind === 'hours' && rangeIssue(usual) !== 'same' ? usual : usualRange(plans)}
                    nextDay={known ? dateName(addDays(ex.date, 1)) : '?'}
                    label={title}
                    readOnly={readOnly}
                    onChange={(value) => editSpecial(idx, (e) => (e.hours = value))}
                  />
                  <EasyText label={t('ez.hours.note')} value={ex.note} disabled={readOnly} maxLength={120} placeholder={t('ez.hours.notePlaceholder')} onChange={(v) => setNote(idx, v)} />
                  {!note && (
                    <div className="ez-hours-chips" role="group" aria-label={t('ez.hours.note')}>
                      {REASONS.map(({ key, ru }) => (
                        <button key={key} type="button" className="ez-hours-chip" disabled={readOnly} onClick={() => setNote(idx, { pl: translate('pl', key), uk: translate('uk', key), en: translate('en', key), ru })}>
                          {t(key)}
                        </button>
                      ))}
                    </div>
                  )}
                  {moving && !readOnly ? (
                    <DatePick
                      list={list}
                      today={today}
                      self={idx}
                      confirm={t('ez.hours.moveDone')}
                      onPick={(date) => {
                        editSpecial(idx, (e) => (e.date = date));
                        setMoving(false);
                      }}
                    />
                  ) : (
                    <button type="button" className="btn ez-hours-btn ez-hours-undo" disabled={readOnly} onClick={() => setMoving(true)}>
                      <CalendarDays size={16} /> {t('ez.hours.move')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {past.length > 0 && (
          <details className="ez-hours-past">
            <summary>
              <History size={16} aria-hidden="true" /> {t('ez.hours.past', { n: past.length })} <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <ul>
              {past.map(({ idx, ex }) => (
                <li key={idx}>
                  {words.date(ex.date, { day: 'numeric', month: 'long', year: 'numeric' })}: {words.plan(parsePlan(ex.hours))}
                </li>
              ))}
            </ul>
            <button type="button" className="btn ez-hours-btn" disabled={readOnly} onClick={() => setConfirm('past')}>
              <Trash2 size={16} /> {t('ez.hours.pastRemove')}
            </button>
          </details>
        )}
      </EasyCard>

      {confirm && (
        <ConfirmDialog
          title={t(confirm === 'past' ? 'ez.hours.pastRemove' : 'ez.hours.remove')}
          text={confirm === 'past' ? t('ez.hours.pastConfirm', { n: past.length }) : t('ez.hours.removeConfirm')}
          confirmLabel={t('ez.hours.removeYes')}
          danger
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm === 'past') mutate((d) => removePast(d, today));
            else
              mutate((d) => {
                if (d.hours) d.hours.exceptions = d.hours.exceptions.filter((_, i) => i !== confirm.remove);
              });
            showSpecial(null);
          }}
        />
      )}
    </div>
  );
}
