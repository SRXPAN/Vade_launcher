import { ArrowDown, ArrowUp, ChevronDown, EyeOff, HelpCircle, Languages, MessageSquarePlus, MessageSquareQuote, MessagesSquare, Minus, Plus, Star, Trash2, TrendingUp } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { LocalizedText, SiteContentFaqItem, SiteContentLang, SiteContentReviewQuote } from '@vade/protocol';
import { QUESTION_IDEAS } from '../../i18n/simple/reviewsFaq';
import { useI18n, type I18nKey } from '../../i18n';
import { ConfirmDialog } from '../../ui';
import { moveListItem, resolveLocalized, SITE_CONTENT_LANGS } from '../helpers';
import { EasyCard, EasyChoice, EasyNote, EasyText, type SimpleEditorProps } from './kit';
import {
  addQuestion,
  addReview,
  atLimit,
  canBeOriginal,
  cleanText,
  codesIn,
  EMPTY_REVIEW,
  guessLang,
  guessRating,
  hasQuestion,
  hasWords,
  isRepeated,
  LIMITS,
  missingParts,
  oneLine,
  originalOf,
  ratingState,
  readAuthor,
  readCount,
  readRating,
  readReviewText,
  readTranslation,
  readWords,
  writeLang,
  writeNumber,
  writeOriginal,
  writeTranslation,
  type CountProblem,
  type NewReview,
  type RatingProblem,
  type Read,
  type ReviewPart,
  type SiteCode,
} from './reviewsFaqModel';
import './reviewsFaq.css';

const LANG_NAMES: Record<SiteContentLang, I18nKey> = { pl: 'ez.reviewsFaq.pl', uk: 'ez.reviewsFaq.uk', en: 'ez.reviewsFaq.en', ru: 'ez.reviewsFaq.ru' };
const RATING_PROBLEMS: Record<Exclude<RatingProblem, 'empty'>, I18nKey> = { high: 'ez.reviewsFaq.ratingHigh', low: 'ez.reviewsFaq.ratingLow', digits: 'ez.reviewsFaq.ratingDigits', bad: 'ez.reviewsFaq.ratingBad' };
const COUNT_PROBLEMS: Record<Exclude<CountProblem, 'empty'>, I18nKey> = { rating: 'ez.reviewsFaq.countRating', bad: 'ez.reviewsFaq.countBad' };
const NEEDS: Record<ReviewPart, I18nKey> = { text: 'ez.reviewsFaq.needText', author: 'ez.reviewsFaq.needAuthor', stars: 'ez.reviewsFaq.needStars', lang: 'ez.reviewsFaq.needLang' };
const CODE_HELP: Record<SiteCode, I18nKey> = { phone: 'ez.reviewsFaq.codePhone', address: 'ez.reviewsFaq.codeAddress', priceFrom: 'ez.reviewsFaq.codePrice', name: 'ez.reviewsFaq.codeName' };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A field that keeps what is typed on the screen but lets only a correct value into the draft. While the text is wrong,
 * the draft holds the value from before typing, not the last half-typed one. An emptied field gets its old text back.
 */
function useTyped<Raw, T, P extends string>(value: T, show: (v: T) => Raw, read: (raw: Raw) => Read<NonNullable<T>, P>, write: (v: T) => void) {
  const [raw, setRaw] = useState(() => show(value));
  const before = useRef(value);
  const written = useRef(value);
  useEffect(() => {
    if (same(value, written.current)) return;
    written.current = value;
    before.current = value;
    setRaw(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const result = read(raw);
  const problem = 'problem' in result ? result.problem : null;
  return {
    raw,
    problem,
    type: (next: Raw) => {
      setRaw(next);
      const r = read(next);
      const v = 'value' in r ? r.value : before.current;
      if (same(v, written.current)) return;
      written.current = v;
      write(v);
    },
    enter: () => {
      if (!problem) before.current = value;
    },
    leave: () => {
      if (problem === 'empty') setRaw(show(value));
    },
  };
}

function NumberField<P extends string>({ label, value, step, max, digits, read, disabled, placeholder, onChange, problemNote }: { label: string; value: number | undefined; step: number; max: number; digits: number; read: (s: string) => Read<number, P>; disabled: boolean; placeholder: string; onChange: (v: number | undefined) => void; problemNote: (problem: P, raw: string, use: (text: string) => void) => ReactNode }) {
  const { t, locale } = useI18n();
  const id = useId();
  const show = (v: number | undefined) => (v === undefined ? '' : v.toLocaleString(locale, { useGrouping: false, minimumFractionDigits: digits }));
  const field = useTyped(value, show, read, onChange);
  const wrong = field.problem !== null && field.problem !== 'empty';
  const by = (delta: number) => {
    const next = Math.round(((value ?? 0) + delta) * 10) / 10;
    if (next >= step && next <= max) field.type(show(next));
  };
  return (
    <div className="ez-reviewsFaq-field">
      <label htmlFor={id}>{label}</label>
      <div className={`ez-reviewsFaq-num${wrong ? ' is-bad' : ''}`}>
        <button type="button" tabIndex={-1} aria-label={t('ez.reviewsFaq.less', { what: label })} disabled={disabled || value === undefined || value <= (digits ? 1 : step)} onClick={() => by(-step)}>
          <Minus size={18} />
        </button>
        <input id={id} inputMode="decimal" value={field.raw} disabled={disabled} placeholder={placeholder} aria-invalid={wrong || undefined} onFocus={(e) => { field.enter(); e.target.select(); }} onBlur={field.leave} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onChange={(e) => field.type(e.target.value)} />
        <button type="button" tabIndex={-1} aria-label={t('ez.reviewsFaq.more', { what: label })} disabled={disabled || (digits > 0 && value === undefined) || (value ?? 0) >= max} onClick={() => by(step)}>
          <Plus size={18} />
        </button>
      </div>
      {field.problem !== null && wrong && problemNote(field.problem, field.raw, field.type)}
    </div>
  );
}

/** Five stars to click. With a keyboard: arrows. Nothing is chosen until the worker chooses it. */
function Stars({ value, disabled, onChange }: { value: number | undefined; disabled: boolean; onChange: (n: number) => void }) {
  const { t } = useI18n();
  const keys = (e: KeyboardEvent<HTMLButtonElement>, n: number) => {
    const to = { ArrowRight: n + 1, ArrowUp: n + 1, ArrowLeft: n - 1, ArrowDown: n - 1, Home: 1, End: 5 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = Math.min(5, Math.max(1, to));
    onChange(next);
    (e.currentTarget.parentElement?.children[next - 1] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="ez-reviewsFaq-stars">
      <div role="radiogroup" aria-label={t('ez.reviewsFaq.stars')}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={n === value} aria-label={t('ez.reviewsFaq.starsN', { n })} tabIndex={n === (value ?? 1) ? 0 : -1} disabled={disabled} className={n <= (value ?? 0) ? 'is-on' : ''} onClick={() => onChange(n)} onKeyDown={(e) => keys(e, n)}>
            <Star size={28} aria-hidden="true" />
          </button>
        ))}
      </div>
      <span className="ez-small">{value ? t('ez.reviewsFaq.starsN', { n: value }) : t('ez.reviewsFaq.starsNone')}</span>
    </div>
  );
}

function LangPick({ value, can, disabled, onChange }: { value: SiteContentLang | null; can?: (l: SiteContentLang) => boolean; disabled: boolean; onChange: (l: SiteContentLang) => void }) {
  const { t } = useI18n();
  return (
    <div className="ez-reviewsFaq-field">
      <strong>{t('ez.reviewsFaq.lang')}</strong>
      <div className="ez-reviewsFaq-langs" role="group" aria-label={t('ez.reviewsFaq.lang')}>
        {SITE_CONTENT_LANGS.map((l) => (
          <button key={l} type="button" className="btn ez-reviewsFaq-btn" aria-pressed={l === value} disabled={disabled || can?.(l) === false} onClick={() => onChange(l)}>
            {t(LANG_NAMES[l])}
          </button>
        ))}
      </div>
    </div>
  );
}

function LongText({ label, field, disabled, placeholder }: { label: string; field: { raw: string; problem: string | null; type: (s: string) => void; enter?: () => void; leave?: () => void }; disabled: boolean; placeholder?: string }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="ez-reviewsFaq-field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} className="input ez-input" rows={3} value={field.raw} disabled={disabled} placeholder={placeholder} aria-invalid={field.problem === 'long' || undefined} onFocus={field.enter} onBlur={field.leave} onChange={(e) => field.type(e.target.value)} />
      {field.problem === 'long' && <EasyNote tone="warn">{t('ez.reviewsFaq.long', { n: oneLine(field.raw).length - LIMITS.review })}</EasyNote>}
    </div>
  );
}

function Translation({ quote, lang, disabled, onChange }: { quote: SiteContentReviewQuote; lang: SiteContentLang; disabled: boolean; onChange: (text: string) => void }) {
  const { t } = useI18n();
  const text = typeof quote.text === 'string' ? '' : (quote.text[lang] ?? '');
  const field = useTyped(text, (v) => v, readTranslation, onChange);
  const note = text ? resolveLocalized(quote.translated, lang) : '';
  return (
    <div>
      <LongText label={t('ez.reviewsFaq.translation', { lang: t(LANG_NAMES[lang]) })} field={field} disabled={disabled} />
      {note && <span className="ez-small">{t('ez.reviewsFaq.translationNote', { note })}</span>}
    </div>
  );
}

function ReviewCard({ quote, index, total, open, disabled, onOpen, onEdit, onMove, onRemove }: { quote: SiteContentReviewQuote; index: number; total: number; open: boolean; disabled: boolean; onOpen: (open: boolean) => void; onEdit: (fn: (q: SiteContentReviewQuote) => void) => void; onMove: (by: -1 | 1) => void; onRemove: () => void }) {
  const { t } = useI18n();
  const original = originalOf(quote);
  const author = useTyped(quote.author, (v) => v, readAuthor, (v) => onEdit((q) => { q.author = v; }));
  const words = useTyped(original.text, (v) => v, readReviewText, (v) => onEdit((q) => writeOriginal(q, v)));
  const translations = original.filled.filter((l) => l !== original.lang).length;
  const details = open || !original.known;
  return (
    <article className="ez-reviewsFaq-review" data-item={index} aria-label={quote.author}>
      <div className="ez-reviewsFaq-by">
        <span className="ez-reviewsFaq-face" aria-hidden="true">
          {[...quote.author][0]?.toUpperCase()}
        </span>
        <input className="input ez-input" aria-label={t('ez.reviewsFaq.author')} maxLength={LIMITS.author} value={author.raw} disabled={disabled} onFocus={author.enter} onBlur={author.leave} onChange={(e) => author.type(e.target.value)} />
        <span className="ez-small">Google</span>
        <Stars value={quote.stars} disabled={disabled} onChange={(n) => onEdit((q) => { q.stars = n; })} />
      </div>
      <LongText label={t('ez.reviewsFaq.reviewText')} field={words} disabled={disabled} />
      {(author.problem === 'empty' || words.problem === 'empty') && <EasyNote>{t('ez.reviewsFaq.keepOld')}</EasyNote>}
      {details && (
        <div className="ez-reviewsFaq-more">
          <LangPick value={original.known ? original.lang : null} can={(l) => canBeOriginal(quote, l)} disabled={disabled} onChange={(l) => { onOpen(true); onEdit((q) => writeLang(q, l)); }} />
          {!original.known && <EasyNote tone="warn">{t('ez.reviewsFaq.langPick')}</EasyNote>}
          {original.known && (
            <>
              <p className="ez-small">{t('ez.reviewsFaq.translations')}</p>
              {SITE_CONTENT_LANGS.filter((l) => l !== original.lang).map((l) => (
                <Translation key={l} quote={quote} lang={l} disabled={disabled} onChange={(text) => onEdit((q) => writeTranslation(q, l, text))} />
              ))}
            </>
          )}
        </div>
      )}
      <div className="ez-reviewsFaq-tools">
        {original.known && original.lang && (
          <button type="button" className="btn ez-reviewsFaq-btn" aria-expanded={open} onClick={() => onOpen(!open)}>
            <Languages size={18} /> {t('ez.reviewsFaq.langsButton')}
          </button>
        )}
        {original.known && original.lang && !open && <span className="ez-small">{t('ez.reviewsFaq.langsIs', { lang: t(LANG_NAMES[original.lang]), n: translations })}</span>}
        <span className="ez-reviewsFaq-gap" />
        <div className="ez-reviewsFaq-moves">
          <button type="button" className="btn ez-reviewsFaq-btn" data-dir="-1" disabled={disabled || index === 0} onClick={() => onMove(-1)}>
            <ArrowUp size={18} /> {t('ez.reviewsFaq.up')}
          </button>
          <button type="button" className="btn ez-reviewsFaq-btn" data-dir="1" disabled={disabled || index === total - 1} onClick={() => onMove(1)}>
            <ArrowDown size={18} /> {t('ez.reviewsFaq.down')}
          </button>
          <button type="button" className="btn danger ez-reviewsFaq-btn" disabled={disabled} onClick={onRemove}>
            <Trash2 size={18} /> {t('ez.reviewsFaq.remove')}
          </button>
        </div>
      </div>
    </article>
  );
}

/** The review stays here, not in the draft, until it is complete: saving would throw away one without a name or a text. */
function NewReviewForm({ review, quotes, disabled, onChange, onAdd, onClose }: { review: NewReview; quotes: SiteContentReviewQuote[]; disabled: boolean; onChange: (r: NewReview) => void; onAdd: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const read = readReviewText(review.text);
  const missing = missingParts(review);
  const guess = guessLang(review.text);
  const repeated = isRepeated(quotes, review.text);
  return (
    <form
      className="ez-reviewsFaq-review is-new"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd();
      }}
    >
      <EasyNote>{t('ez.reviewsFaq.copyHow')}</EasyNote>
      <LongText label={t('ez.reviewsFaq.reviewText')} placeholder={t('ez.reviewsFaq.reviewTextHint')} disabled={disabled} field={{ raw: review.text, problem: 'problem' in read ? read.problem : null, type: (text) => onChange({ ...review, text }) }} />
      {repeated && <EasyNote tone="warn">{t('ez.reviewsFaq.repeated')}</EasyNote>}
      <div className="ez-reviewsFaq-field">
        <label htmlFor={id}>{t('ez.reviewsFaq.author')}</label>
        <input id={id} className="input ez-input" maxLength={LIMITS.author} value={review.author} disabled={disabled} onChange={(e) => onChange({ ...review, author: e.target.value })} />
      </div>
      <div className="ez-reviewsFaq-field">
        <strong>{t('ez.reviewsFaq.stars')}</strong>
        <Stars value={review.stars} disabled={disabled} onChange={(stars) => onChange({ ...review, stars })} />
      </div>
      <div>
        <LangPick value={review.lang ?? guess} disabled={disabled} onChange={(lang) => onChange({ ...review, lang })} />
        {!review.lang && guess && <span className="ez-small">{t('ez.reviewsFaq.langGuess')}</span>}
      </div>
      <div className="ez-reviewsFaq-tools">
        <button type="submit" className="btn primary ez-reviewsFaq-btn" disabled={disabled || missing.length > 0 || 'problem' in read || repeated}>
          <Plus size={18} /> {t('ez.reviewsFaq.putReview')}
        </button>
        <button type="button" className="btn ez-reviewsFaq-btn" onClick={onClose}>
          {t('common.cancel')}
        </button>
        {missing.length > 0 && <span className="ez-small">{t('ez.reviewsFaq.missing', { list: missing.map((p) => t(NEEDS[p])).join(', ') })}</span>}
      </div>
    </form>
  );
}

function Question({ item, index, total, open, disabled, onToggle, onEdit, onMove, onRemove }: { item: SiteContentFaqItem; index: number; total: number; open: boolean; disabled: boolean; onToggle: () => void; onEdit: (fn: (f: SiteContentFaqItem) => void) => void; onMove: (by: -1 | 1) => void; onRemove: () => void }) {
  const { t, lang } = useI18n();
  const id = useId();
  const question = useTyped<LocalizedText, LocalizedText, 'empty'>(item.q, (v) => v, readWords, (v) => onEdit((f) => { f.q = v; }));
  const answer = useTyped<LocalizedText, LocalizedText, never>(item.a, (v) => v, (v) => ({ value: cleanText(v) }), (v) => onEdit((f) => { f.a = v; }));
  const answered = hasWords(item.a);
  const { codes, broken } = codesIn(item);
  const name = resolveLocalized(item.q, lang);
  return (
    <div className={`ez-reviewsFaq-q${open ? ' is-open' : ''}`} data-item={index}>
      <div className="ez-reviewsFaq-row">
        <button type="button" className="ez-reviewsFaq-ask" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <strong>{name}</strong>
          {!answered && (
            <span className="ez-reviewsFaq-none">
              <EyeOff size={15} aria-hidden="true" /> {t('ez.reviewsFaq.noAnswer')}
            </span>
          )}
          <ChevronDown size={22} className="ez-reviewsFaq-chev" aria-hidden="true" />
        </button>
        <button type="button" className="btn ez-reviewsFaq-btn is-icon" data-dir="-1" title={t('ez.reviewsFaq.up')} aria-label={`${t('ez.reviewsFaq.up')}: ${name}`} disabled={disabled || index === 0} onClick={() => onMove(-1)}>
          <ArrowUp size={20} />
        </button>
        <button type="button" className="btn ez-reviewsFaq-btn is-icon" data-dir="1" title={t('ez.reviewsFaq.down')} aria-label={`${t('ez.reviewsFaq.down')}: ${name}`} disabled={disabled || index === total - 1} onClick={() => onMove(1)}>
          <ArrowDown size={20} />
        </button>
      </div>
      {open && (
        <div className="ez-reviewsFaq-answer" id={id}>
          <div
            onFocus={question.enter}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) question.leave();
            }}
          >
            <EasyText label={t('ez.reviewsFaq.question')} value={question.raw} maxLength={LIMITS.question} disabled={disabled} onChange={question.type} />
          </div>
          {question.problem === 'empty' && <EasyNote>{t('ez.reviewsFaq.keepOld')}</EasyNote>}
          <EasyText multiline label={t('ez.reviewsFaq.answer')} value={answer.raw} maxLength={LIMITS.answer} placeholder={t('ez.reviewsFaq.answerHint')} disabled={disabled} onChange={answer.type} />
          {(atLimit(question.raw, LIMITS.question) || atLimit(answer.raw, LIMITS.answer)) && <EasyNote tone="warn">{t('ez.reviewsFaq.limit')}</EasyNote>}
          {!answered && <EasyNote tone="warn">{t('ez.reviewsFaq.noAnswerHelp')}</EasyNote>}
          {codes.map((c) => (
            <EasyNote key={c}>{t(CODE_HELP[c], { code: `{${c}}` })}</EasyNote>
          ))}
          {broken && <EasyNote tone="warn">{t('ez.reviewsFaq.codeBroken')}</EasyNote>}
          <div className="ez-reviewsFaq-tools">
            <span className="ez-reviewsFaq-gap" />
            <button type="button" className="btn danger ez-reviewsFaq-btn" disabled={disabled} onClick={onRemove}>
              <Trash2 size={18} /> {t('ez.reviewsFaq.remove')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Reviews look like reviews and questions open like on the website; both are changed in place. */
export function ReviewsFaqSimple({ draft, mutate, readOnly }: SimpleEditorProps) {
  const { t, lang, locale } = useI18n();
  const [tab, setTab] = useState<'reviews' | 'faq'>('reviews');
  const [adding, setAdding] = useState(false);
  const [review, setReview] = useState<NewReview>(EMPTY_REVIEW);
  const [added, setAdded] = useState(false);
  /** The review whose language and translations are open */
  const [openR, setOpenR] = useState<number | null>(null);
  const [openQ, setOpenQ] = useState<number | null>(null);
  const [ownQ, setOwnQ] = useState<LocalizedText>('');
  const [removing, setRemoving] = useState<{ list: 'quotes' | 'faq'; index: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /** Where the focus goes after the list has changed: the first of these that exists */
  const goTo = useRef<string[]>([]);
  useEffect(() => {
    for (const selector of goTo.current) {
      const el = root.current?.querySelector<HTMLElement>(selector);
      if (!el) continue;
      goTo.current = [];
      el.focus();
      return;
    }
  });

  const reviews = draft.reviews;
  const quotes = reviews?.quotes ?? [];
  const faq = draft.faq ?? [];
  const unanswered = faq.filter((f) => !hasWords(f.a)).length;
  const { state, need } = ratingState(reviews);
  const ratingText = (v: number) => v.toLocaleString(locale, { minimumFractionDigits: 1 });
  const countText = (n: number) => {
    const form = new Intl.PluralRules(locale).select(n);
    return t(form === 'one' ? 'ez.reviewsFaq.countOne' : form === 'few' ? 'ez.reviewsFaq.countFew' : 'ez.reviewsFaq.countMany', { n: n.toLocaleString(locale) });
  };
  const ratingSay: Record<typeof state, string> = {
    shown: t('ez.reviewsFaq.shown'),
    few: t('ez.reviewsFaq.few', { need }),
    noRating: t('ez.reviewsFaq.noRating'),
    noCount: t('ez.reviewsFaq.noCount'),
    noUrl: t('ez.reviewsFaq.noUrl'),
  };
  const follow = (to: number, by: -1 | 1) => {
    goTo.current = [by, -by].map((dir) => `[data-item="${to}"] [data-dir="${dir}"]:not(:disabled)`);
  };
  const ask = (q: LocalizedText) => {
    if (faq.length >= LIMITS.faq || !hasWords(q)) return;
    goTo.current = [`[data-item="${faq.length}"] textarea`];
    setOpenQ(faq.length);
    mutate((d) => void addQuestion(d, q));
  };
  const ideas = QUESTION_IDEAS.filter((q) => !hasQuestion(faq, q));
  const ownRepeated = hasQuestion(faq, ownQ);
  const removed = removing && (removing.list === 'quotes' ? quotes[removing.index]?.author : resolveLocalized(faq[removing.index]?.q, lang));

  return (
    <div className="ez-stack" ref={root}>
      <EasyChoice
        label={t('ez.reviewsFaq.what')}
        value={tab}
        options={[
          { value: 'reviews', icon: MessageSquareQuote, title: t('ez.reviewsFaq.tabReviews'), help: t('ez.reviewsFaq.inList', { n: quotes.length }) },
          { value: 'faq', icon: MessagesSquare, title: t('ez.reviewsFaq.tabFaq'), help: unanswered > 0 ? t('ez.reviewsFaq.noAnswerCount', { n: unanswered }) : t('ez.reviewsFaq.inList', { n: faq.length }) },
        ]}
        onChange={setTab}
      />

      {tab === 'reviews' && (
        <>
          <EasyCard icon={TrendingUp} title={t('ez.reviewsFaq.rating')} help={t('ez.reviewsFaq.ratingHelp')}>
            <div className="ez-reviewsFaq-rating">
              <NumberField
                label={t('ez.reviewsFaq.ratingLabel')}
                value={reviews?.rating}
                step={0.1}
                max={5}
                digits={1}
                read={readRating}
                disabled={readOnly}
                placeholder={ratingText(4.8)}
                onChange={(v) => mutate((d) => writeNumber(d, 'rating', v))}
                problemNote={(problem, raw, use) => {
                  if (problem === 'empty') return null;
                  const guess = problem === 'high' ? guessRating(raw) : null;
                  return (
                    <>
                      <EasyNote tone="warn">{t(guess ? 'ez.reviewsFaq.ratingGuess' : RATING_PROBLEMS[problem])}</EasyNote>
                      {guess && (
                        <button type="button" className="btn ez-reviewsFaq-btn" onClick={() => use(ratingText(guess))}>
                          {t('ez.reviewsFaq.useGuess', { value: ratingText(guess) })}
                        </button>
                      )}
                    </>
                  );
                }}
              />
              <NumberField
                label={t('ez.reviewsFaq.countLabel')}
                value={reviews?.count}
                step={1}
                max={1_000_000}
                digits={0}
                read={readCount}
                disabled={readOnly}
                placeholder="123"
                onChange={(v) => mutate((d) => writeNumber(d, 'count', v))}
                problemNote={(problem) => (problem === 'empty' ? null : <EasyNote tone="warn">{t(COUNT_PROBLEMS[problem])}</EasyNote>)}
              />
            </div>
            <div className={`ez-reviewsFaq-say${state === 'shown' ? ' is-shown' : ''}`} role="status">
              {reviews?.rating && reviews.count !== undefined ? (
                <strong className="ez-reviewsFaq-chip">
                  <Star size={18} aria-hidden="true" /> {ratingText(reviews.rating)} · {countText(reviews.count)}
                </strong>
              ) : null}
              <span>{ratingSay[state]}</span>
            </div>
          </EasyCard>

          <EasyCard icon={MessageSquareQuote} title={t('ez.reviewsFaq.reviews')} help={t('ez.reviewsFaq.reviewsHelp')}>
            {quotes.length >= LIMITS.quotes ? (
              <EasyNote>{t('ez.reviewsFaq.fullReviews', { n: LIMITS.quotes })}</EasyNote>
            ) : adding ? (
              <NewReviewForm
                review={review}
                quotes={quotes}
                disabled={readOnly}
                onChange={setReview}
                onClose={() => setAdding(false)}
                onAdd={() => {
                  mutate((d) => void addReview(d, review));
                  setReview(EMPTY_REVIEW);
                  setAdding(false);
                  setAdded(true);
                  setOpenR(null);
                  goTo.current = ['.ez-reviewsFaq-add'];
                }}
              />
            ) : (
              <button
                type="button"
                className="ez-reviewsFaq-add"
                disabled={readOnly}
                onClick={() => {
                  setAdded(false);
                  setAdding(true);
                  goTo.current = ['.ez-reviewsFaq-review.is-new textarea'];
                }}
              >
                <MessageSquarePlus size={26} aria-hidden="true" /> {t('ez.reviewsFaq.addReview')}
              </button>
            )}
            <div role="status">{added && !adding && <EasyNote>{t('ez.reviewsFaq.added')}</EasyNote>}</div>
            {quotes.length === 0 && !adding && <p className="ez-small">{t('ez.reviewsFaq.noReviews')}</p>}
            {quotes.map((q, i) => (
              <ReviewCard
                key={i}
                quote={q}
                index={i}
                total={quotes.length}
                open={openR === i}
                disabled={readOnly}
                onOpen={(open) => setOpenR(open ? i : null)}
                onEdit={(fn) =>
                  mutate((d) => {
                    const target = d.reviews?.quotes?.[i];
                    if (target) fn(target);
                  })
                }
                onMove={(by) => {
                  follow(i + by, by);
                  if (openR === i) setOpenR(i + by);
                  else if (openR === i + by) setOpenR(i);
                  mutate((d) => {
                    if (d.reviews) d.reviews.quotes = moveListItem(d.reviews.quotes ?? [], i, i + by);
                  });
                }}
                onRemove={() => setRemoving({ list: 'quotes', index: i })}
              />
            ))}
          </EasyCard>
        </>
      )}

      {tab === 'faq' && (
        <>
          <EasyCard icon={HelpCircle} title={t('ez.reviewsFaq.faq')} help={t('ez.reviewsFaq.faqHelp')}>
            {faq.length === 0 && <p className="ez-small">{t('ez.reviewsFaq.noFaq')}</p>}
            <div className="ez-reviewsFaq-list">
              {faq.map((item, i) => (
                <Question
                  key={i}
                  item={item}
                  index={i}
                  total={faq.length}
                  open={openQ === i}
                  disabled={readOnly}
                  onToggle={() => setOpenQ(openQ === i ? null : i)}
                  onEdit={(fn) =>
                    mutate((d) => {
                      const target = d.faq?.[i];
                      if (target) fn(target);
                    })
                  }
                  onMove={(by) => {
                    follow(i + by, by);
                    if (openQ === i) setOpenQ(i + by);
                    else if (openQ === i + by) setOpenQ(i);
                    mutate((d) => {
                      d.faq = moveListItem(d.faq ?? [], i, i + by);
                    });
                  }}
                  onRemove={() => setRemoving({ list: 'faq', index: i })}
                />
              ))}
            </div>
          </EasyCard>

          {faq.length >= LIMITS.faq ? (
            <EasyNote>{t('ez.reviewsFaq.fullFaq', { n: LIMITS.faq })}</EasyNote>
          ) : (
            <EasyCard icon={Plus} title={t('ez.reviewsFaq.addQuestion')} help={t('ez.reviewsFaq.addQuestionHelp')}>
              <div className="ez-reviewsFaq-ideas">
                {ideas.map((q) => (
                  <button key={q.pl} type="button" className="btn ez-reviewsFaq-btn" disabled={readOnly} onClick={() => ask(q)}>
                    <Plus size={18} aria-hidden="true" /> {resolveLocalized(q, lang)}
                  </button>
                ))}
              </div>
              <form
                className="ez-reviewsFaq-own"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (ownRepeated || !hasWords(ownQ)) return;
                  ask(ownQ);
                  setOwnQ('');
                }}
              >
                <EasyText label={t('ez.reviewsFaq.own')} value={ownQ} maxLength={LIMITS.question} disabled={readOnly} onChange={setOwnQ} />
                {ownRepeated && <EasyNote tone="warn">{t('ez.reviewsFaq.repeatedQuestion')}</EasyNote>}
                <button type="submit" className="btn primary ez-reviewsFaq-btn" disabled={readOnly || ownRepeated || !hasWords(ownQ)}>
                  <Plus size={18} /> {t('ez.reviewsFaq.putQuestion')}
                </button>
              </form>
            </EasyCard>
          )}
        </>
      )}

      {removing && (
        <ConfirmDialog
          danger
          title={t(removing.list === 'quotes' ? 'ez.reviewsFaq.removeReview' : 'ez.reviewsFaq.removeQuestion')}
          text={t(removing.list === 'quotes' ? 'ez.reviewsFaq.removeReviewText' : 'ez.reviewsFaq.removeQuestionText', { name: removed ?? '' })}
          confirmLabel={t('ez.reviewsFaq.remove')}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            const { list, index } = removing;
            if (list === 'faq') setOpenQ(null);
            else setOpenR(null);
            setAdded(false);
            mutate((d) => {
              if (list === 'quotes') d.reviews?.quotes?.splice(index, 1);
              else d.faq?.splice(index, 1);
            });
          }}
        />
      )}
    </div>
  );
}
