import { ArrowUpRight, CalendarCheck, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Clock, Eye, EyeOff, Flag, Infinity as Endless, Megaphone, MousePointerClick, PartyPopper, Play, Sun, Tag, Tv, Type } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { EasyCard, EasyChoice, EasyNote, EasyText, type SimpleEditorProps } from './kit';
import {
  addDays,
  addMonths,
  daysFromToday,
  edgeParts,
  edgeValue,
  firstDay,
  hasWords,
  monthCells,
  parseLink,
  parseTime,
  pickDay,
  pickTime,
  presetWindow,
  promoState,
  readPromo,
  windowKind,
  writePromo,
  writePromoText,
  type PromoEdge,
  type PromoPreset,
  type PromoWindow,
} from './promoModel';
import './promo.css';

/** Days are formatted from their calendar date, so the PC's own time zone cannot shift them. */
const dayDate = (day: string) => new Date(`${day}T12:00:00Z`);

/** The current minute: "shown now" has to become "ended" while the page stays open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** "tomorrow, 18:00" or "Fri, 2 January, 18:00" on the club clock. */
function useMoment(now: number): (v: number | string) => string {
  const { t, locale } = useI18n();
  return (v) => {
    const parts = edgeParts({ startAt: v, endAt: null }, 'start');
    if (!parts) return '';
    const away = daysFromToday(v, now);
    const near = away === 0 ? t('ez.promo.today') : away === 1 ? t('ez.promo.tomorrow') : away === -1 ? t('ez.promo.yesterday') : null;
    const day = near ?? new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'long', ...(Math.abs(away) > 180 ? { year: 'numeric' } : {}) }).format(dayDate(parts.day));
    return `${day}, ${parts.time}`;
  };
}

function TimeField({ value, edge, window: w, now, disabled, onWindow }: { value: string; edge: PromoEdge; window: PromoWindow; now: number; disabled: boolean; onWindow: (w: PromoWindow) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  /** The dates before typing: they return when the text turns out to be wrong halfway */
  const before = useRef(w);
  useEffect(() => {
    if (!editing) setText(value);
  }, [value, editing]);
  const read = (s: string): { window: PromoWindow } | { problem: 'order' | 'past' | 'unclear' | null } => {
    const time = parseTime(s, edge);
    return time ? pickTime(before.current, edge, time, now) : { problem: s.trim() ? 'unclear' : null };
  };
  const result = editing ? read(text) : null;
  const problem = result && 'problem' in result ? result.problem : null;
  return (
    <div className="ez-promo-time">
      <label>
        <Clock size={18} aria-hidden="true" />
        <span>{t(edge === 'start' ? 'ez.promo.timeStart' : 'ez.promo.timeEnd')}</span>
        <input
          className={`input ez-input${problem ? ' is-bad' : ''}`}
          inputMode="numeric"
          maxLength={5}
          value={text}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          onFocus={(e) => {
            before.current = w;
            setEditing(true);
            e.target.select();
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onChange={(e) => {
            setText(e.target.value);
            const next = read(e.target.value);
            onWindow('window' in next ? next.window : before.current);
          }}
        />
      </label>
      <div className="ez-promo-quick">
        {(edge === 'start' ? ['00:00', '12:00', '18:00'] : ['18:00', '22:00', '23:59']).map((time) => {
          const next = pickTime(w, edge, time, now);
          return (
            <button key={time} type="button" className="btn" aria-pressed={value === time} disabled={disabled || 'problem' in next} onClick={() => 'window' in next && onWindow(next.window)}>
              {time}
            </button>
          );
        })}
      </div>
      {problem && <EasyNote tone="warn">{t(problem === 'order' ? 'ez.promo.badOrder' : problem === 'past' ? 'ez.promo.badPast' : 'ez.promo.badTime')}</EasyNote>}
    </div>
  );
}

/** First and last day clicked in one calendar; the days between them are filled in. */
function DatePicker({ window: w, now, disabled, onWindow }: { window: PromoWindow; now: number; disabled: boolean; onWindow: (w: PromoWindow) => void }) {
  const { t, locale } = useI18n();
  const moment = useMoment(now);
  const [edge, setEdge] = useState<PromoEdge>('start');
  const min = firstDay(w, edge, now);
  const start = edgeParts(w, 'start');
  const end = edgeParts(w, 'end');
  const active = edge === 'start' ? start : end;
  const monthOf = (day: string | undefined, floor: string) => (day && day > floor ? day : floor).slice(0, 7);
  const [month, setMonth] = useState(() => monthOf(start?.day, min));
  const cells = monthCells(month);
  const show = (next: PromoEdge) => {
    setEdge(next);
    setMonth(monthOf(edgeParts(w, next)?.day, firstDay(w, next, now)));
  };
  const from = start?.day ?? firstDay(w, 'start', now);
  const inside = (day: string) => day >= from && (end ? day <= end.day : true);
  const edges: Array<{ id: PromoEdge; icon: typeof Play; title: string; open: string }> = [
    { id: 'start', icon: Play, title: t('ez.promo.first'), open: t('ez.promo.atOnce') },
    { id: 'end', icon: Flag, title: t('ez.promo.last'), open: t('ez.promo.untilOff') },
  ];
  return (
    <div className="ez-promo-dates">
      <div className="ez-promo-edges" role="group" aria-label={t('ez.promo.when')}>
        {edges.map(({ id, icon: Icon, title, open }) => {
          const value = edgeValue(w, id);
          return (
            <button key={id} type="button" className={`ez-promo-edge${edge === id ? ' is-on' : ''}`} aria-pressed={edge === id} onClick={() => show(id)}>
              <Icon size={20} aria-hidden="true" />
              <span>{title}</span>
              <strong>{(value !== null && moment(value)) || open}</strong>
            </button>
          );
        })}
      </div>
      <div className="ez-promo-ask">
        <strong>{t(edge === 'start' ? 'ez.promo.askFirst' : 'ez.promo.askLast')}</strong>
        <button type="button" className="btn" disabled={disabled || !active} onClick={() => onWindow(edge === 'start' ? { ...w, startAt: null } : { ...w, endAt: null })}>
          {edge === 'start' ? <Play size={16} /> : <Endless size={16} />} {t(edge === 'start' ? 'ez.promo.setAtOnce' : 'ez.promo.setUntilOff')}
        </button>
      </div>
      <div className="ez-promo-cal">
        <div className="ez-promo-month">
          <button type="button" className="btn" aria-label={t('ez.promo.prevMonth')} disabled={month <= min.slice(0, 7)} onClick={() => setMonth(addMonths(month, -1))}>
            <ChevronLeft size={20} />
          </button>
          <strong aria-live="polite">{new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(dayDate(`${month}-01`))}</strong>
          <button type="button" className="btn" aria-label={t('ez.promo.nextMonth')} onClick={() => setMonth(addMonths(month, 1))}>
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="ez-promo-days">
          {/* 5 January 2026 is a Monday */}
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} aria-hidden="true">
              {new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' }).format(dayDate(addDays('2026-01-05', i)))}
            </span>
          ))}
          {cells.map((day, i) =>
            day === null ? (
              <span key={`e${i}`} aria-hidden="true" />
            ) : (
              <button
                key={day}
                type="button"
                className={`ez-promo-day${inside(day) ? ' is-in' : ''}${day === start?.day || day === end?.day ? ' is-edge' : ''}`}
                aria-pressed={day === active?.day}
                aria-label={new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(dayDate(day))}
                disabled={disabled || day < min}
                onClick={() => {
                  onWindow(pickDay(w, edge, day, now));
                  if (edge === 'start') setEdge('end');
                }}
              >
                {Number(day.slice(8))}
              </button>
            ),
          )}
        </div>
      </div>
      {start && <TimeField value={start.time} edge="start" window={w} now={now} disabled={disabled} onWindow={onWindow} />}
      {end && <TimeField value={end.time} edge="end" window={w} now={now} disabled={disabled} onWindow={onWindow} />}
    </div>
  );
}

function LinkField({ url, disabled, onChange }: { url: string; disabled: boolean; onChange: (url: string) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState(url);
  const before = useRef(url);
  const written = useRef(url);
  useEffect(() => {
    if (url === written.current) return;
    written.current = url;
    setText(url);
  }, [url]);
  const write = (next: string) => {
    written.current = next;
    if (next !== url) onChange(next);
  };
  const link = parseLink(text);
  return (
    <div className="ez-text">
      <div className="ez-text-head">
        <label htmlFor="ez-promo-link">{t('ez.promo.linkLabel')}</label>
      </div>
      <input
        id="ez-promo-link"
        className="input ez-input"
        inputMode="url"
        value={text}
        disabled={disabled}
        placeholder="https://"
        aria-invalid={link.kind === 'bad' || link.kind === 'contact' ? true : undefined}
        onFocus={() => {
          before.current = url;
        }}
        onChange={(e) => {
          setText(e.target.value);
          const next = parseLink(e.target.value);
          write(next.kind === 'ok' ? next.url : before.current);
        }}
        onBlur={() => {
          if (link.kind === 'ok') {
            setText(link.url);
            write(link.url);
          } else if (link.kind === 'empty') setText(url);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      {link.kind === 'ok' && <span className="ez-small ez-promo-opens">{t('ez.promo.linkOpens', { url: link.url })}</span>}
      {link.kind === 'empty' && <span className="ez-small">{t('ez.promo.linkHow')}</span>}
      {link.kind === 'contact' && <EasyNote tone="warn">{t('ez.promo.linkContact')}</EasyNote>}
      {link.kind === 'bad' && <EasyNote tone="warn">{t('ez.promo.linkBad')}</EasyNote>}
    </div>
  );
}

/** The promo bar as guests see it, with the words typed into it, and the days it is shown on. */
export function PromoSimple({ draft, mutate, readOnly, onOpenTvTab }: SimpleEditorProps & { onOpenTvTab?: () => void }) {
  const { t } = useI18n();
  const now = useNow();
  const moment = useMoment(now);
  const promo = readPromo(draft);
  /** "Show" chosen before there are words: the bar turns on with the first of them */
  const [wanted, setWanted] = useState(false);
  const [picking, setPicking] = useState(false);
  /** Hand-picked dates and the link stay at hand after another button is tried */
  const [keptDates, setKeptDates] = useState<PromoWindow | null>(null);
  const [keptUrl, setKeptUrl] = useState('');
  const [linkOpen, setLinkOpen] = useState(false);

  const words = hasWords(promo.text);
  const shown = promo.enabled || (wanted && !words);
  const state = promoState({ ...promo, enabled: shown }, now);
  const win: PromoWindow = { startAt: promo.startAt, endAt: promo.endAt };
  const kind = windowKind(win, now);
  const setWindow = (next: PromoWindow) => mutate((d) => writePromo(d, { startAt: next.startAt, endAt: next.endAt }));
  const until = promo.endAt !== null ? t('ez.promo.hidesAt', { when: moment(promo.endAt) }) : t('ez.promo.hidesNever');
  const say = {
    off: { title: t('ez.promo.sayOff'), more: t('ez.promo.sayOffMore') },
    noText: { title: t('ez.promo.sayNoText'), more: t('ez.promo.sayNoTextMore') },
    mixed: { title: t('ez.promo.sayMixed'), more: t('ez.promo.pickNew') },
    ended: { title: t('ez.promo.sayEnded', { when: moment(promo.endAt ?? now) }), more: t('ez.promo.pickNew') },
    later: { title: t('ez.promo.sayLater', { when: moment(promo.startAt ?? now) }), more: until },
    live: { title: t('ez.promo.sayLive'), more: until },
  }[state];
  const SayIcon = state === 'live' ? Eye : state === 'later' ? Clock : EyeOff;
  const weekend = presetWindow('weekend', now);
  const endOf = (preset: PromoPreset) => moment(presetWindow(preset, now).endAt ?? now);
  const hasLink = linkOpen || promo.url !== '';

  return (
    <div className="ez-stack">
      <EasyCard icon={Megaphone} title={t('ez.promo.ask')} help={t('ez.promo.askHelp')}>
        <EasyChoice
          label={t('ez.promo.ask')}
          value={shown ? 'show' : 'hide'}
          disabled={readOnly}
          options={[
            { value: 'show', icon: Eye, title: t('ez.promo.show'), help: t('ez.promo.showHelp') },
            { value: 'hide', icon: EyeOff, title: t('ez.promo.hide'), help: t('ez.promo.hideHelp') },
          ]}
          onChange={(v) => {
            setWanted(v === 'show');
            mutate((d) => writePromo(d, { enabled: v === 'show' && hasWords(d.promoBar?.text) }));
          }}
        />
        <div className={`ez-promo-say is-${state}`} role="status">
          <SayIcon size={26} aria-hidden="true" />
          <div>
            <strong>{say.title}</strong>
            <span>{say.more}</span>
          </div>
        </div>
      </EasyCard>

      <EasyCard icon={Type} title={t('ez.promo.text')} help={t('ez.promo.textHelp')}>
        <div className={`sc-preview ez-promo-stage${state === 'live' ? '' : ' is-dim'}`}>
          <div className="ez-promo-frame" aria-hidden="true" />
          <span className="sc-pv-promo-badge ez-promo-badge" aria-hidden="true">
            <Tag size={14} /> {t('siteset.previewPromoBadge')}
          </span>
          <EasyText
            multiline
            label={t('ez.promo.textLabel')}
            value={promo.text}
            maxLength={180}
            disabled={readOnly}
            placeholder={t('ez.promo.textExample')}
            onChange={(text) => {
              setWanted(shown);
              mutate((d) => writePromoText(d, text, shown));
            }}
          />
          {parseLink(promo.url).kind === 'ok' && <ArrowUpRight size={20} className="ez-promo-arrow" aria-hidden="true" />}
        </div>
      </EasyCard>

      <EasyCard icon={CalendarDays} title={t('ez.promo.when')} help={t('ez.promo.whenHelp')}>
        <div className="ez-promo-when">
          <EasyChoice<PromoPreset | 'dates'>
            label={t('ez.promo.when')}
            value={picking ? 'dates' : kind}
            disabled={readOnly}
            options={[
              { value: 'always', icon: Endless, title: t('ez.promo.always'), help: t('ez.promo.alwaysHelp') },
              { value: 'today', icon: Sun, title: t('ez.promo.onlyToday'), help: t('ez.promo.until', { when: endOf('today') }) },
              { value: 'weekend', icon: PartyPopper, title: t('ez.promo.weekend'), help: t('ez.promo.fromTo', { from: moment(weekend.startAt ?? now), to: moment(weekend.endAt ?? now) }) },
              { value: 'week', icon: CalendarCheck, title: t('ez.promo.week'), help: t('ez.promo.until', { when: endOf('week') }) },
              { value: 'dates', icon: CalendarRange, title: t('ez.promo.dates'), help: t('ez.promo.datesHelp') },
            ]}
            onChange={(v) => {
              if (v === 'dates') {
                setPicking(true);
                if (!picking && kind !== 'dates' && keptDates) setWindow(keptDates);
                return;
              }
              if (picking || kind === 'dates') setKeptDates(win);
              setPicking(false);
              setWindow(presetWindow(v, now));
            }}
          />
        </div>
        {(picking || kind === 'dates') && <DatePicker window={win} now={now} disabled={readOnly} onWindow={setWindow} />}
      </EasyCard>

      <EasyCard icon={MousePointerClick} title={t('ez.promo.click')} help={t('ez.promo.clickHelp')}>
        <EasyChoice
          label={t('ez.promo.click')}
          value={hasLink ? 'page' : 'none'}
          disabled={readOnly}
          options={[
            { value: 'none', icon: Type, title: t('ez.promo.clickNone'), help: t('ez.promo.clickNoneHelp') },
            { value: 'page', icon: ArrowUpRight, title: t('ez.promo.clickPage'), help: t('ez.promo.clickPageHelp') },
          ]}
          onChange={(v) => {
            setLinkOpen(v === 'page');
            if (v === 'none' && promo.url) {
              setKeptUrl(promo.url);
              mutate((d) => writePromo(d, { url: '' }));
            } else if (v === 'page' && !promo.url && keptUrl) mutate((d) => writePromo(d, { url: keptUrl }));
          }}
        />
        {hasLink && <LinkField url={promo.url} disabled={readOnly} onChange={(url) => mutate((d) => writePromo(d, { url }))} />}
      </EasyCard>

      {onOpenTvTab && (
        <EasyCard
          icon={Tv}
          title={t('ez.promo.tv')}
          help={t('ez.promo.tvHelp')}
          action={
            <button type="button" className="btn ez-promo-tv" onClick={onOpenTvTab}>
              {t('ez.promo.tvOpen')} <ChevronRight size={16} />
            </button>
          }
        />
      )}
    </div>
  );
}
