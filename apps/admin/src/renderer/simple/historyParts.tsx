/** Parts of the simple "history" tab: the answer for one day, the days, and who did what. Only show, never change. */
import { CalendarDays, Check, CircleHelp, DoorOpen, Gamepad2, Globe, History, LoaderCircle, Minus, Monitor, Moon, Power, Settings, Sun, Trophy, Tv, UserRound, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { occurrenceKey, type AuditEntry, type JobHistoryEntry, type PcRecord } from '@vade/protocol';
import { useI18n, type I18nKey } from '../i18n';
import { addDays, dateOf } from '../siteContent/simple/hoursModel';
import { EmptyState } from '../ui';
import { isAllPcs, logRows, repeatOffenders, spans, type Actor, type Area, type DayKind, type DayReport, type HistoryReport, type Part, type Trouble, type TroubleKind } from './historyModel';
import { EasyCard, EasyNote } from './kit';

const TROUBLE: Record<TroubleKind, { what: I18nKey; one?: I18nKey; todo: I18nKey }> = {
  login: { what: 'ez.history.login', todo: 'ez.history.loginDo' },
  space: { what: 'ez.history.space', todo: 'ez.history.spaceDo' },
  net: { what: 'ez.history.net', todo: 'ez.history.netDo' },
  games: { what: 'ez.history.gamesBad', todo: 'ez.history.gamesBadDo' },
  step: { what: 'ez.history.step', todo: 'ez.history.stepDo' },
  other: { what: 'ez.history.other', todo: 'ez.history.stepDo' },
  silent: { what: 'ez.history.silent', one: 'ez.history.silentOne', todo: 'ez.history.silentDo' },
  noWake: { what: 'ez.history.noWake', one: 'ez.history.noWakeOne', todo: 'ez.history.silentDo' },
  stopped: { what: 'ez.history.stopped', todo: 'ez.history.stoppedDo' },
  notOwned: { what: 'ez.history.notOwned', todo: 'ez.history.notOwnedDo' },
  skipped: { what: 'ez.history.skipped', todo: 'ez.history.skippedDo' },
  queue: { what: 'ez.history.queue', todo: 'ez.history.queueDo' },
  guest: { what: 'ez.history.guest', todo: 'ez.history.guestDo' },
};
const PART: Record<Part, I18nKey> = { clean: 'ez.history.partClean', update: 'ez.history.partUpdate', apps: 'ez.history.partApps' };
const LOOK: Record<DayKind, { icon: LucideIcon; word: I18nKey }> = {
  ok: { icon: Check, word: 'ez.history.dayOk' },
  look: { icon: TriangleAlert, word: 'ez.history.dayLook' },
  busy: { icon: LoaderCircle, word: 'ez.history.dayBusy' },
  empty: { icon: Minus, word: 'ez.history.dayEmpty' },
  off: { icon: Minus, word: 'ez.history.dayEmpty' },
};
const AREA: Record<Area, LucideIcon> = { pc: Monitor, power: Power, games: Gamepad2, site: Globe, tv: Tv, event: Trophy, settings: Settings, access: DoorOpen, other: CircleHelp };
const FIRST_ROWS = 12;
const MORE_ROWS = 30;

/** Numbers and dates the way people say them. */
function useWords() {
  const { t, locale } = useI18n();
  return useMemo(() => {
    const num = (id: number) => t('ez.pcs.num', { id });
    const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const date = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    return {
      list: (ids: number[]) => spans(ids).map(([a, b]) => (a === b ? num(a) : `${num(a)}–${num(b)}`)).join(', '),
      time: (ms: number) => time.format(ms),
      date: (key: string) => date.format(dateOf(key)),
    };
  }, [t, locale]);
}

function headline(r: DayReport, t: ReturnType<typeof useI18n>['t'], w: ReturnType<typeof useWords>): { main: string; sub?: string } {
  const n = r.done.length;
  if (r.kind === 'off') return { main: t('ez.history.off'), sub: t('ez.history.offText', { tab: t('nav.schedule') }) };
  if (r.kind === 'empty') return { main: t('ez.history.empty'), sub: t('ez.history.emptyText') };
  if (r.kind === 'busy') return { main: t('ez.history.busy', { n, total: r.total }), sub: t('ez.history.busyText', { list: w.list(r.pending) }) };
  if (r.kind === 'ok') return { main: r.hand || n === 1 ? t('ez.history.fewDone', { list: w.list(r.done) }) : t(r.full ? 'ez.history.allFull' : 'ez.history.allDone', { n }) };
  if (r.nobody) return { main: t('ez.history.nobody'), sub: t('ez.history.nobodyText') };
  return { main: t('ez.history.some', { n, total: r.total }), sub: t('ez.history.someList', { list: w.list(r.troubles.flatMap((x) => x.ids)) }) };
}

function TroubleRow({ trouble: x, advise }: { trouble: Trouble; advise: boolean }) {
  const { t } = useI18n();
  const w = useWords();
  const { what, one, todo } = TROUBLE[x.kind];
  return (
    <li>
      <b className="ez-history-ids">{w.list(x.ids)}</b>
      <div>
        <strong>
          {t(x.ids.length === 1 && one ? one : what)}
          {x.note && `: ${x.note}`}
        </strong>
        {x.games.length > 0 && <p>{t('ez.history.games', { list: x.games.map((g) => g || t('ez.history.gameNoName')).join(', ') })}</p>}
        {x.parts.length > 0 && <p>{t('ez.history.parts', { list: x.parts.map((p) => t(PART[p])).join(', ') })}</p>}
        {advise && (
          <p>
            <b>{t('ez.history.do')}</b> {t(todo, { full: t('ez.modeFull'), tab: t('nav.pcs'), button: t('pcs.steamLogin') })}
          </p>
        )}
      </div>
    </li>
  );
}

/** One day in words. `advise`: what to do about it; for old days it is too late, the newest answer already says it. */
export function DayAnswer({ report: r, advise, night }: { report: DayReport; advise: boolean; night: boolean }) {
  const { t } = useI18n();
  const w = useWords();
  const { icon: Icon } = LOOK[r.kind];
  const { main, sub } = headline(r, t, w);
  return (
    <div className="ez-history-answer">
      <div className={`ez-history-say is-${r.kind}`} aria-live="polite">
        <span className="ez-history-sign" aria-hidden="true">
          <Icon size={30} />
        </span>
        <div>
          <strong>{main}</strong>
          {sub && <span>{sub}</span>}
        </div>
      </div>
      {r.nobody && advise ? (
        <p className="ez-history-p">
          <b>{t('ez.history.do')}</b> {t('ez.history.nobodyDo')}
        </p>
      ) : (
        r.troubles.length > 0 &&
        !r.nobody && (
          <ul className="ez-history-troubles">
            {r.troubles.map((x) => (
              <TroubleRow key={`${x.kind}${x.ids[0]}`} trouble={x} advise={advise} />
            ))}
          </ul>
        )
      )}
      {r.fixed.length > 0 && <p className="ez-history-p">{t(night ? 'ez.history.fixed' : 'ez.history.fixedDay', { list: r.fixed.map((f) => t('ez.history.fixedAt', { pc: w.list([f.id]), time: w.time(f.at) })).join(', ') })}</p>}
      {(r.from !== null || r.repair.length > 0 || r.apart.length > 0) && (
        <p className="ez-history-p ez-small">
          {r.hand && <span>{t('ez.history.hand')}</span>}
          {r.from !== null && r.to !== null && r.kind !== 'busy' && <span>{t('ez.history.hours', { from: w.time(r.from), to: w.time(r.to) })}</span>}
          {r.repair.length > 0 && <span>{t('ez.history.repair', { list: w.list(r.repair) })}</span>}
          {r.apart.length > 0 && <span>{t('ez.history.apart', { list: w.list(r.apart) })}</span>}
        </p>
      )}
    </div>
  );
}

function Days({ reports, lead, night }: { reports: DayReport[]; lead: number; night: boolean }) {
  const { t, locale } = useI18n();
  const w = useWords();
  const [open, setOpen] = useState<string | null>(null);
  const shown = reports.find((r) => r.key === open);
  // 4 January 2021 was a Monday.
  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(dateOf(addDays('2021-01-04', i)))), [locale]);
  return (
    <EasyCard icon={CalendarDays} title={t('ez.history.days')} help={t('ez.history.daysHelp')}>
      <div className="ez-history-days">
        {week.map((d) => (
          <i key={d} aria-hidden="true">
            {d}
          </i>
        ))}
        {reports.map(({ key, kind, nobody }, i) => {
          const { icon: Icon } = LOOK[kind];
          const word = LOOK[nobody ? 'empty' : kind].word;
          return (
            <button key={key} type="button" className={`ez-history-day is-${kind}${key === open ? ' is-on' : ''}`} style={i === 0 ? { gridColumnStart: lead + 1 } : undefined} aria-pressed={key === open} aria-label={`${w.date(key)}: ${t(word)}`} onClick={() => setOpen(key === open ? null : key)}>
              <b>{Number(key.slice(8))}</b>
              <Icon size={22} aria-hidden="true" />
              <span>{t(word)}</span>
            </button>
          );
        })}
      </div>
      {shown && (
        <section className="ez-history-shown">
          <h4>{w.date(shown.key)}</h4>
          <DayAnswer report={shown} advise={false} night={night} />
        </section>
      )}
    </EasyCard>
  );
}

function WhoDidWhat({ audit, pcs, pin, today, yesterday }: { audit: AuditEntry[]; pcs: PcRecord[]; pin: boolean; today: string; yesterday: string }) {
  const { t } = useI18n();
  const w = useWords();
  const [count, setCount] = useState(FIRST_ROWS);
  const rows = useMemo(() => logRows(audit), [audit]);
  const shown = rows.slice(0, count);
  // Without a PIN everybody works in the owner's mode, so the role says nothing about the person.
  const who = (a: Actor) => {
    if (a.kind === 'name') return a.name;
    if (a.kind === 'self') return t('ez.history.self');
    return pin ? t(a.kind === 'owner' ? 'audit.roleOwner' : 'audit.roleOperator') : t('ez.history.noName');
  };
  const days = shown.map((r) => r.day).filter((d, i, all) => d !== all[i - 1]);
  return (
    <EasyCard icon={History} title={t('ez.history.log')} help={t('ez.history.logHelp')}>
      {rows.length === 0 && <p className="ez-history-p">{t('ez.history.logEmpty')}</p>}
      {days.map((day) => (
        <Fragment key={day}>
          <h4 className="ez-history-date">
            {day === today ? `${t('history.today')}, ` : day === yesterday ? `${t('history.yesterday')}, ` : ''}
            {w.date(day)}
          </h4>
          <ul className="ez-history-log">
            {shown
              .filter((r) => r.day === day)
              .map((r) => {
                const Icon = AREA[r.area];
                const from = w.time(r.from);
                const to = w.time(r.to);
                const about = r.name ?? (r.pcs.length === 0 ? '' : isAllPcs(r.pcs, pcs) ? t('ez.history.allPcs') : w.list(r.pcs));
                return (
                  <li key={r.id}>
                    <b>{from === to ? to : `${from}–${to}`}</b>
                    <Icon size={18} aria-hidden="true" />
                    <span>
                      {t(r.text)}
                      {about && `: ${about}`}
                    </span>
                    <span className="ez-history-who">
                      {r.actor.kind !== 'self' && <UserRound size={14} aria-hidden="true" />} {who(r.actor)}
                    </span>
                  </li>
                );
              })}
          </ul>
        </Fragment>
      ))}
      {rows.length > count && (
        <button type="button" className="btn ez-history-more" onClick={() => setCount(count + MORE_ROWS)}>
          {t('ez.history.more')}
        </button>
      )}
      {shown.some((r) => r.actor.kind === 'owner' || r.actor.kind === 'operator') && <EasyNote>{t('ez.history.nameHint', { button: t('role.setOperator') })}</EasyNote>}
    </EasyCard>
  );
}

/** Everything the screen says, from data that is already here. */
export function HistoryScreen({ report, entries, pcs, now, audit, pin }: { report: HistoryReport; entries: JobHistoryEntry[]; pcs: PcRecord[]; now: Date; audit: AuditEntry[]; pin: boolean }) {
  const { t } = useI18n();
  const w = useWords();
  const { days, lead, night } = report;
  const last = days[days.length - 1];
  const again = repeatOffenders(entries, now);
  const today = occurrenceKey(now);
  return (
    <div className="page ez-stack">
      {pcs.length === 0 ? (
        <EmptyState icon={<Monitor size={28} />} title={t('ez.history.noPcs', { tab: t('nav.pcs') })} />
      ) : (
        <>
          <EasyCard icon={night ? Moon : Sun} tone={night ? 'night' : undefined} title={t(night ? 'ez.history.night' : 'ez.history.morning', { date: w.date(last.key) })} help={t(night ? 'ez.history.nightHelp' : 'ez.history.morningHelp')}>
            <DayAnswer report={last} advise night={night} />
            {again.length > 0 && <EasyNote tone="warn">{t('ez.history.repeat', { list: w.list(again) })}</EasyNote>}
          </EasyCard>
          <Days reports={days} lead={lead} night={night} />
        </>
      )}
      <WhoDidWhat audit={audit} pcs={pcs} pin={pin} today={today} yesterday={addDays(today, -1)} />
      <p className="ez-small">{t('ez.history.full', { full: t('ez.modeFull') })}</p>
    </div>
  );
}
