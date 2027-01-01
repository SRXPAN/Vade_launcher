import { ArrowUpRight, CalendarCheck, Check, ChevronLeft, ChevronRight, Gamepad2, Globe, HelpCircle, Languages, LoaderCircle, MonitorDown, Pencil, PhoneCall, Plus, Trophy, Undo2, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AppSettings, LocalizedText, PcRecord, PcRuntime } from '@vade/protocol';
import { api } from '../../api';
import { useI18n, type I18nKey } from '../../i18n';
import { moveListItem, resolveClubGameNames, resolveLocalized } from '../helpers';
import {
  addNames,
  asShared,
  bookingMode,
  fillTitle,
  findTwin,
  formatPhone,
  GAMES_LIMIT,
  hasBrokenCode,
  hasCyrillic,
  hasText,
  HIGHLIGHTS_LIMIT,
  pageName,
  parsePage,
  parsePhone,
  PHONE_CODE,
  phoneInText,
  POPULAR_GAMES,
  putPhone,
  splitNames,
  startTranslation,
  SUBTITLE_LEN,
  tidyText,
  TITLE_LEN,
  writeBooking,
  type BookingMode,
} from './bookingGamesModel';
import { EasyCard, EasyChoice, EasyNote, EasyText, type SimpleEditorProps } from './kit';
import './bookingGames.css';

/** EasyText that never stores an empty text (unless `optional`) and never splits a shared text into languages. */
function SafeText({ label, value, optional, disabled, maxLength, onChange }: { label: string; value: LocalizedText | undefined; optional?: boolean; disabled: boolean; maxLength: number; onChange: (v: LocalizedText | undefined) => void }) {
  const { t, lang } = useI18n();
  /** The emptied field, shown until something is typed or the field is left */
  const [blank, setBlank] = useState<LocalizedText | null>(null);
  const [shared, setShared] = useState(false);
  const change = (v: LocalizedText) => {
    const stay = shared || (typeof value === 'string' && value !== '');
    const next = stay ? asShared(v) : v;
    const tidy = tidyText(next);
    setShared(stay);
    setBlank(tidy === undefined ? next : null);
    if (tidy !== undefined || optional) onChange(tidy);
  };
  return (
    <div
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setBlank(null);
        setShared(false);
      }}
    >
      <EasyText label={label} value={blank ?? value} disabled={disabled} maxLength={maxLength} onChange={change} />
      {blank !== null && !optional && hasText(value) && <EasyNote tone="warn">{t('ez.bookingGames.keepOld', { old: resolveLocalized(value, lang) })}</EasyNote>}
    </div>
  );
}

type TargetProblem = 'letters' | 'short' | 'long' | 'code' | 'link' | 'phone' | 'bad';
const PROBLEM_TEXT: Record<TargetProblem, I18nKey> = {
  letters: 'ez.bookingGames.badLetters',
  short: 'ez.bookingGames.badShort',
  long: 'ez.bookingGames.badLong',
  code: 'ez.bookingGames.badCode',
  link: 'ez.bookingGames.badLink',
  phone: 'ez.bookingGames.badPhone',
  bad: 'ez.bookingGames.badPage',
};

/** The phone number or the page address. A wrong text stays in the field with an explanation; the button keeps its last good value. */
function TargetField({ mode, url, disabled, onUrl }: { mode: BookingMode; url: string; disabled: boolean; onUrl: (url: string) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  /** The address before typing: it returns when the text turns out to be wrong halfway */
  const before = useRef(url);
  const read = mode === 'call' ? parsePhone : parsePage;
  const result = text === null ? null : read(text);
  const problem = result && result.kind !== 'ok' && result.kind !== 'empty' ? result.kind : null;
  // An unfinished number is not a mistake yet
  const shown = problem && !(focused && (problem === 'short' || problem === 'bad')) ? problem : null;
  const stored = bookingMode(url) !== mode ? '' : mode === 'call' ? formatPhone(url) : url;
  return (
    <div className="ez-bookingGames-target">
      <label>
        <span>{t(mode === 'call' ? 'ez.bookingGames.phoneLabel' : 'ez.bookingGames.pageLabel')}</span>
        <input
          className={`input ez-input${shown ? ' is-bad' : ''}`}
          type={mode === 'call' ? 'tel' : 'text'}
          maxLength={mode === 'call' ? 60 : 500}
          spellCheck={false}
          value={text ?? stored}
          disabled={disabled}
          aria-invalid={shown ? true : undefined}
          placeholder={t(mode === 'call' ? 'ez.bookingGames.phonePlaceholder' : 'ez.bookingGames.pagePlaceholder')}
          onFocus={(e) => {
            before.current = url;
            setFocused(true);
            e.target.select();
          }}
          onBlur={() => {
            setFocused(false);
            if (!problem) setText(null);
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onChange={(e) => {
            setText(e.target.value);
            const next = read(e.target.value);
            const good = next.kind === 'ok' ? next.url : before.current;
            if (good !== url) onUrl(good);
          }}
        />
      </label>
      {shown && <EasyNote tone="warn">{t(PROBLEM_TEXT[shown])}</EasyNote>}
      {result !== null && 'added' in result && result.added === true && <EasyNote>{t('ez.bookingGames.added')}</EasyNote>}
    </div>
  );
}

function BookingCards({ draft, mutate, readOnly }: SimpleEditorProps) {
  const { t } = useI18n();
  const booking = draft.booking ?? { url: '' };
  const kind = bookingMode(booking.url);
  const [chosen, setChosen] = useState<BookingMode | null>(null);
  const mode = chosen ?? kind ?? 'call';
  /** The last good phone and address: choosing the other answer and coming back loses nothing */
  const last = useRef<Record<BookingMode, string>>({ call: '', page: '' });
  useEffect(() => {
    if (kind) last.current[kind] = booking.url;
  }, [kind, booking.url]);
  const setUrl = (url: string) => mutate((d) => writeBooking(d, { url }));
  const choose = (next: BookingMode) => {
    setChosen(next);
    if (next !== kind && last.current[next]) setUrl(last.current[next]);
  };
  const phone = phoneInText(booking.subtitle, booking.url);
  const { subtitle } = booking;

  return (
    <>
      <EasyCard icon={CalendarCheck} title={t('ez.bookingGames.button')} help={t('ez.bookingGames.buttonHelp')}>
        <div className="ez-bookingGames-btn">
          <CalendarCheck className="ez-bookingGames-ico" size={34} aria-hidden="true" />
          <div className="ez-bookingGames-words">
            <SafeText label={t('ez.bookingGames.big')} value={booking.title} disabled={readOnly} maxLength={TITLE_LEN} onChange={(title) => mutate((d) => writeBooking(d, { title }))} />
            <SafeText label={t('ez.bookingGames.small')} value={subtitle} optional disabled={readOnly} maxLength={SUBTITLE_LEN} onChange={(v) => mutate((d) => writeBooking(d, { subtitle: v }))} />
          </div>
          <ArrowUpRight size={26} aria-hidden="true" />
        </div>
        {!hasText(booking.title) && (
          <EasyNote tone="warn">
            {t('ez.bookingGames.noTitle')}
            <button type="button" className="btn ez-bookingGames-big" disabled={readOnly} onClick={() => mutate(fillTitle)}>
              {t('ez.bookingGames.fillTitle')}
            </button>
          </EasyNote>
        )}
        {kind === 'call' && subtitle && (phone === 'code' || phone === 'other') && (
          <EasyNote tone={phone === 'other' ? 'warn' : 'tip'}>
            {phone === 'other' ? t('ez.bookingGames.otherNumber') : t('ez.bookingGames.codeTip', { code: PHONE_CODE })}
            <button type="button" className="btn ez-bookingGames-big" disabled={readOnly} onClick={() => mutate((d) => writeBooking(d, { subtitle: putPhone(subtitle, booking.url) }))}>
              {t('ez.bookingGames.putNumber', { number: formatPhone(booking.url) })}
            </button>
          </EasyNote>
        )}
        {(hasBrokenCode(booking.title) || hasBrokenCode(subtitle)) && <EasyNote tone="warn">{t('ez.bookingGames.brokenCode', { code: PHONE_CODE })}</EasyNote>}
        {kind === 'page' && phone !== 'none' && <EasyNote tone="warn">{t('ez.bookingGames.phoneOnPage')}</EasyNote>}
      </EasyCard>

      <EasyCard icon={HelpCircle} title={t('ez.bookingGames.question')}>
        <EasyChoice
          label={t('ez.bookingGames.question')}
          value={mode}
          disabled={readOnly}
          onChange={choose}
          options={[
            { value: 'call', icon: PhoneCall, title: t('ez.bookingGames.call'), help: t('ez.bookingGames.callHelp') },
            { value: 'page', icon: Globe, title: t('ez.bookingGames.page'), help: t('ez.bookingGames.pageHelp') },
          ]}
        />
        <TargetField key={mode} mode={mode} url={booking.url} disabled={readOnly} onUrl={setUrl} />
        <div className="ez-bookingGames-result" aria-live="polite">
          {kind === null ? (
            <EasyNote tone="warn">{t('ez.bookingGames.nothing')}</EasyNote>
          ) : (
            <EasyNote>{kind === 'call' ? t('ez.bookingGames.willCall', { number: formatPhone(booking.url) }) : t('ez.bookingGames.willOpen', { site: pageName(booking.url) })}</EasyNote>
          )}
        </div>
      </EasyCard>
    </>
  );
}

type StepKind = 'added' | 'removed' | 'moved' | 'edited';
const STEP_TEXT: Record<StepKind, I18nKey> = {
  added: 'ez.bookingGames.addedOne',
  removed: 'ez.bookingGames.removed',
  moved: 'ez.bookingGames.moved',
  edited: 'ez.bookingGames.edited',
};
interface Step {
  kind: StepKind;
  name: string;
  at: number;
  before: LocalizedText[];
  /** JSON of the list after the step: when the draft differs (reset, pull), the step can no longer be undone */
  after: string;
}

/** A list of the draft where every step can be taken back. */
function useUndoList(items: LocalizedText[], write: (next: LocalizedText[]) => void) {
  const [steps, setSteps] = useState<Step[]>([]);
  const now = JSON.stringify(items);
  const last = steps.at(-1);
  const step = last?.after === now ? last : null;
  return {
    items,
    step,
    apply(next: LocalizedText[], kind: StepKind, name: string, at = -1) {
      const past = step ? steps : [];
      const typing = kind === 'edited' && step?.kind === 'edited' && step.at === at;
      const entry: Step = { kind, name, at, before: typing ? step.before : items, after: JSON.stringify(next) };
      setSteps([...(typing ? past.slice(0, -1) : past), entry].slice(-30));
      write(next);
    },
    undo() {
      if (!step) return;
      setSteps(steps.slice(0, -1));
      write(step.before);
    },
  };
}
type UndoList = ReturnType<typeof useUndoList>;

/** A wall of tiles: type to add, cross to remove, arrows to move, press the name to change it. */
function TileCard({ icon: Icon, title, help, label, placeholder, list, limit, readOnly, several, translatable, popular = [], children }: { icon: LucideIcon; title: string; help: string; label: string; placeholder: string; list: UndoList; limit: { max: number; len: number }; readOnly: boolean; several?: boolean; translatable?: boolean; popular?: readonly string[]; children?: ReactNode }) {
  const { t, lang } = useI18n();
  const { items, step, apply, undo } = list;
  const box = useRef<HTMLDivElement>(null);
  /** What gets the focus after the list is redrawn: the pressed button may be gone or somewhere else */
  const focusNext = useRef<string | null>(null);
  const [text, setText] = useState('');
  const [twin, setTwin] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    box.current?.querySelector<HTMLElement>(focusNext.current)?.focus({ preventScroll: true });
    focusNext.current = null;
  });

  const nameOf = (item: LocalizedText) => resolveLocalized(item, lang).trim() || t('ez.bookingGames.noName');
  const full = items.length >= limit.max;
  const offers = popular.filter((name) => findTwin(items, name) < 0);
  const opened = open !== null ? items[open] : undefined;

  const add = (names: string[]) => {
    const res = addNames(items, names, limit);
    setTwin(res.twin);
    if (res.added.length > 0) {
      apply(res.next, 'added', res.added.join(', '));
      // A text only some guests can read: show at once where the other languages are typed
      setOpen(translatable && res.added.some(hasCyrillic) ? res.next.length - 1 : null);
    }
    return res;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const res = add(several ? splitNames(text) : [text]);
    setText(res.left.join(', '));
    focusNext.current = 'form input';
  };
  const remove = (i: number) => {
    setOpen(null);
    setTwin(null);
    focusNext.current = '[data-undo]';
    apply(items.filter((_, n) => n !== i), 'removed', nameOf(items[i]));
  };
  const move = (i: number, by: -1 | 1) => {
    const to = i + by;
    setOpen(null);
    const arrow = by < 0 ? 'earlier' : 'later';
    focusNext.current = to === 0 || to === items.length - 1 ? `[data-tile="${to}"] [data-name]` : `[data-tile="${to}"] [data-${arrow}]`;
    apply(moveListItem(items, i, to), 'moved', nameOf(items[i]));
  };
  const edit = (i: number, value: LocalizedText) => apply(items.map((item, n) => (n === i ? value : item)), 'edited', nameOf(value), i);
  const toggle = (i: number) => {
    setOpen(open === i ? null : i);
    if (open !== i) focusNext.current = `[data-tile="${i}"] + li input`;
  };
  const close = (i: number) => {
    setOpen(null);
    focusNext.current = `[data-tile="${i}"] [data-name]`;
  };

  return (
    <EasyCard icon={Icon} title={title} help={help} action={<span className="ez-bookingGames-count">{t('ez.bookingGames.count', { n: items.length, max: limit.max })}</span>}>
      <div className="ez-bookingGames-box" ref={box}>
        <form className="ez-bookingGames-add" onSubmit={submit}>
          <input
            className="input ez-input"
            aria-label={label}
            placeholder={placeholder}
            maxLength={several ? 300 : limit.len}
            value={text}
            disabled={readOnly || full}
            onChange={(e) => {
              setText(e.target.value);
              setTwin(null);
            }}
          />
          <button type="submit" className="btn primary ez-bookingGames-big" disabled={readOnly || full || !text.trim()}>
            <Plus size={18} aria-hidden="true" /> {t('ez.bookingGames.add')}
          </button>
        </form>
        {twin && <EasyNote tone="warn">{t('ez.bookingGames.twin', { name: twin })}</EasyNote>}
        {items.length > limit.max ? <EasyNote tone="warn">{t('ez.bookingGames.tooMany', { max: limit.max })}</EasyNote> : full && <EasyNote>{t('ez.bookingGames.full', { max: limit.max })}</EasyNote>}

        {items.length === 0 ? (
          <p className="ez-bookingGames-empty">{t('ez.bookingGames.empty')}</p>
        ) : (
          <ul className="ez-bookingGames-wall">
            {items.flatMap((item, i) => {
              const name = nameOf(item);
              const tile = (
                <li key={i} data-tile={i} className={`ez-bookingGames-tile${open === i ? ' is-open' : ''}${i >= limit.max ? ' is-over' : ''}`}>
                  <button type="button" data-name className="ez-bookingGames-name" disabled={readOnly} aria-expanded={open === i} aria-label={t('ez.bookingGames.edit', { name })} title={t('ez.bookingGames.edit', { name })} onClick={() => toggle(i)}>
                    <span>{name}</span>
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                  <div className="ez-bookingGames-tools">
                    <button type="button" data-earlier disabled={readOnly || i === 0} aria-label={t('ez.bookingGames.earlier', { name })} title={t('ez.bookingGames.earlier', { name })} onClick={() => move(i, -1)}>
                      <ChevronLeft size={20} />
                    </button>
                    <button type="button" data-later disabled={readOnly || i === items.length - 1} aria-label={t('ez.bookingGames.later', { name })} title={t('ez.bookingGames.later', { name })} onClick={() => move(i, 1)}>
                      <ChevronRight size={20} />
                    </button>
                    <button type="button" className="is-remove" disabled={readOnly} aria-label={t('ez.bookingGames.remove', { name })} title={t('ez.bookingGames.remove', { name })} onClick={() => remove(i)}>
                      <X size={20} />
                    </button>
                  </div>
                </li>
              );
              if (open !== i || opened === undefined) return [tile];
              return [
                tile,
                <li key="edit" className="ez-bookingGames-edit">
                  <SafeText key={typeof opened} label={label} value={opened} disabled={readOnly} maxLength={limit.len} onChange={(v) => v !== undefined && edit(i, v)} />
                  {findTwin(items, opened, i) >= 0 && <EasyNote tone="warn">{t('ez.bookingGames.twin', { name })}</EasyNote>}
                  {translatable && hasCyrillic(opened) && <EasyNote tone="warn">{t('ez.bookingGames.sharedCyrillic')}</EasyNote>}
                  <div className="ez-bookingGames-row">
                    {translatable && typeof opened === 'string' && opened.trim() !== '' && (
                      <button type="button" className="btn ez-bookingGames-big" disabled={readOnly} onClick={() => edit(i, startTranslation(opened))}>
                        <Languages size={18} aria-hidden="true" /> {t('ez.bookingGames.translate')}
                      </button>
                    )}
                    <button type="button" className="btn primary ez-bookingGames-big" onClick={() => close(i)}>
                      <Check size={18} aria-hidden="true" /> {t('ez.bookingGames.done')}
                    </button>
                  </div>
                </li>,
              ];
            })}
          </ul>
        )}

        <div className="ez-bookingGames-undo" role="status">
          {step && !readOnly && (
            <div>
              <span>{t(STEP_TEXT[step.kind], { name: step.name })}</span>
              <button
                type="button"
                data-undo
                className="btn ez-bookingGames-big"
                onClick={() => {
                  setOpen(null);
                  setTwin(null);
                  focusNext.current = 'form input';
                  undo();
                }}
              >
                <Undo2 size={18} aria-hidden="true" /> {t('ez.bookingGames.undo')}
              </button>
            </div>
          )}
        </div>

        {offers.length > 0 && !full && (
          <div className="ez-bookingGames-popular" role="group" aria-label={t('ez.bookingGames.popular')}>
            <strong>{t('ez.bookingGames.popular')}</strong>
            <div className="ez-bookingGames-row">
              {offers.map((name, i) => (
                <button
                  key={name}
                  type="button"
                  data-offer={i}
                  className="btn ez-bookingGames-big"
                  aria-label={t('ez.bookingGames.addGame', { name })}
                  disabled={readOnly}
                  onClick={() => {
                    focusNext.current = `[data-offer="${Math.min(i, offers.length - 2)}"]`;
                    add([name]);
                  }}
                >
                  <Plus size={16} aria-hidden="true" /> {name}
                </button>
              ))}
            </div>
          </div>
        )}
        {children}
      </div>
    </EasyCard>
  );
}

type PcsAnswer = 'pcsOff' | 'pcsNoList' | 'pcsFail' | 'pcsNothing' | 'pcsSame';
const PCS_TEXT: Record<PcsAnswer, I18nKey> = {
  pcsOff: 'ez.bookingGames.pcsOff',
  pcsNoList: 'ez.bookingGames.pcsNoList',
  pcsFail: 'ez.bookingGames.pcsFail',
  pcsNothing: 'ez.bookingGames.pcsNothing',
  pcsSame: 'ez.bookingGames.pcsSame',
};

/** Adds the club's games installed on the PCs. The PCs are asked only when the button is pressed. */
function GamesFromPcs({ list, readOnly, settings, pcs, runtimes }: { list: UndoList; readOnly: boolean; settings: AppSettings; pcs: PcRecord[]; runtimes: Record<number, PcRuntime> }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<PcsAnswer | null>(null);
  /** The list may change while the PCs answer; null when the page is closed */
  const latest = useRef<UndoList | null>(list);
  useEffect(() => {
    latest.current = list;
  });
  useEffect(
    () => () => {
      latest.current = null;
    },
    [],
  );
  const take = async (): Promise<PcsAnswer | null> => {
    const online = pcs.filter((p) => runtimes[p.id]?.link === 'online').map((p) => p.id);
    if (settings.clubAppIds.length === 0) return 'pcsNoList';
    if (online.length === 0) return 'pcsOff';
    try {
      const answers = await api.listGames(online);
      if (!answers.some((a) => a.ok)) return 'pcsFail';
      const names = resolveClubGameNames(settings.clubAppIds, answers);
      if (names.length === 0) return 'pcsNothing';
      const now = latest.current;
      if (!now) return null;
      const res = addNames(now.items, names, GAMES_LIMIT);
      if (res.added.length > 0) now.apply(res.next, 'added', res.added.join(', '));
      return res.added.length === 0 && res.left.length === 0 ? 'pcsSame' : null;
    } catch {
      return 'pcsFail';
    }
  };
  const press = async () => {
    setAsking(true);
    setAnswer(null);
    const result = await take();
    setAnswer(result);
    setAsking(false);
  };
  return (
    <>
      <button type="button" className="btn ez-bookingGames-big ez-bookingGames-pcs" disabled={readOnly || asking || list.items.length >= GAMES_LIMIT.max} onClick={() => void press()}>
        {asking ? <LoaderCircle size={20} className="spin" aria-hidden="true" /> : <MonitorDown size={20} aria-hidden="true" />}
        {t(asking ? 'ez.bookingGames.asking' : 'ez.bookingGames.fromPcs')}
      </button>
      {answer && <EasyNote tone={answer === 'pcsSame' ? 'tip' : 'warn'}>{t(PCS_TEXT[answer], { section: t('nav.games') })}</EasyNote>}
    </>
  );
}

/** The booking button, the games and the short facts, as a guest sees them. The gallery lives in the detailed view. */
export function BookingGamesSimple({ draft, mutate, readOnly, settings, pcs, runtimes }: SimpleEditorProps & { settings: AppSettings; pcs: PcRecord[]; runtimes: Record<number, PcRuntime> }) {
  const { t } = useI18n();
  const games = useUndoList(draft.games ?? [], (next) =>
    mutate((d) => {
      d.games = next;
    }),
  );
  const highlights = useUndoList(draft.highlights ?? [], (next) =>
    mutate((d) => {
      d.highlights = next;
    }),
  );
  return (
    <div className="ez-stack">
      <BookingCards draft={draft} mutate={mutate} readOnly={readOnly} />
      <TileCard icon={Gamepad2} title={t('ez.bookingGames.games')} help={t('ez.bookingGames.gamesHelp')} label={t('ez.bookingGames.gameLabel')} placeholder={t('ez.bookingGames.gamePlaceholder')} list={games} limit={GAMES_LIMIT} readOnly={readOnly} several popular={POPULAR_GAMES}>
        <GamesFromPcs list={games} readOnly={readOnly} settings={settings} pcs={pcs} runtimes={runtimes} />
      </TileCard>
      <TileCard icon={Trophy} title={t('ez.bookingGames.facts')} help={t('ez.bookingGames.factsHelp')} label={t('ez.bookingGames.factLabel')} placeholder={t('ez.bookingGames.factPlaceholder')} list={highlights} limit={HIGHLIGHTS_LIMIT} readOnly={readOnly} translatable />
    </div>
  );
}
