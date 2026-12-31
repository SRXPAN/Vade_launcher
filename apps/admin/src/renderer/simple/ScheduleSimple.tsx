import { AlarmClock, Brush, Check, Clock, Download, ListChecks, Minus, Monitor, MonitorCheck, Moon, MoonStar, Plus, Power, SlidersHorizontal, Sparkles, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ComponentProps } from 'react';
import { formatHHMM, isPcScheduled, parseHHMM, type AfterAction, type AppSettings, type JobHistoryEntry, type PcRecord, type PcRuntime, type SiteContentHours } from '@vade/protocol';
import { api, errorText } from '../api';
import { useI18n, type I18nKey } from '../i18n';
import { useRole } from '../role';
import { SaveBar } from '../SaveBar';
import type { ScheduleView } from '../ScheduleView';
import { dateOf, parseTime, weekdayOf } from '../siteContent/simple/hoursModel';
import { ConfirmDialog } from '../ui';
import { useDraft } from '../useDraft';
import { estimateDurations } from '../viz/schedPlan';
import { EasyCard, EasyChoice, EasyNote } from './kit';
import { clashes, hoursKnown, isDaytime, maskSpans, nextNight, openMinutes, ownSettings, suggestStart, updateKind, windowStart, withNightWork, type ClashKind, type Night, type Span, type StoryKind } from './scheduleModel';
import './schedule.css';

const START_AT = [1, 2, 3, 4, 5, 6, 7].map((h) => h * 60);
const SOON_MIN = 15;
const AFTER: Record<AfterAction, { icon: LucideIcon; title: I18nKey; help: I18nKey; end: I18nKey }> = {
  sleep: { icon: Moon, title: 'ez.schedule.sleep', help: 'ez.schedule.sleepHelp', end: 'ez.schedule.endSleep' },
  hibernate: { icon: MoonStar, title: 'ez.schedule.hibernate', help: 'ez.schedule.hibernateHelp', end: 'ez.schedule.endHibernate' },
  shutdown: { icon: Power, title: 'ez.schedule.shutdown', help: 'ez.schedule.shutdownHelp', end: 'ez.schedule.endShutdown' },
  none: { icon: Monitor, title: 'ez.schedule.none', help: 'ez.schedule.noneHelp', end: 'ez.schedule.endNone' },
};
const CLASH: Record<ClashKind, I18nKey> = { open: 'ez.schedule.clashOpen', late: 'ez.schedule.clashLate' };
const numbers = (ids: number[]) => ids.map((id) => `№${id}`).join(', ');

/** What the plan is counted from, the same sources as the timeline of the detailed view. Only reads. */
function useFacts() {
  const [runtimes, setRuntimes] = useState<Record<number, PcRuntime>>({});
  const [history, setHistory] = useState<JobHistoryEntry[]>([]);
  const [hours, setHours] = useState<SiteContentHours | undefined>();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let alive = true;
    const onRuntimes = (list: PcRuntime[]) => alive && setRuntimes(Object.fromEntries(list.map((r) => [r.pcId, r])));
    const onHistory = (list: JobHistoryEntry[]) => alive && setHistory(list);
    void api.getRuntimes().then(onRuntimes).catch(() => undefined);
    void api.listHistory().then(onHistory).catch(() => undefined);
    // Before the first download from the website reading the content would start one; then there are no hours to know yet.
    void api
      .siteContentStatus()
      .then((s) => (s.baselinePulledAt ? api.siteContentGet() : null))
      .then((c) => alive && setHours(c?.hours))
      .catch(() => undefined);
    const offRuntimes = api.onRuntimes(onRuntimes);
    const offHistory = api.onHistoryChanged(onHistory);
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      alive = false;
      offRuntimes();
      offHistory();
      clearInterval(timer);
    };
  }, []);
  return { runtimes, history, hours, now };
}

/** One big clock: half an hour less or more, typing, and the usual times as buttons. */
function StartTime({ value, onChange }: { value: number; onChange: (min: number) => void }) {
  const { t } = useI18n();
  const id = useId();
  const shown = formatHHMM(value);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => {
    if (!editing) setText(shown);
  }, [shown, editing]);
  const set = (min: number) => {
    setBad(null);
    onChange((min + 1440) % 1440);
  };
  const finish = () => {
    setEditing(false);
    if (!text.trim() || text === shown) return;
    const min = parseTime(text);
    if (min === null) setBad(text.trim());
    else set(min);
  };
  return (
    <div className={`ez-schedule-time${bad ? ' is-bad' : ''}`}>
      <label htmlFor={id}>{t('ez.schedule.timeLabel')}</label>
      <div className="ez-schedule-clock">
        <button type="button" aria-label={t('ez.schedule.earlier')} title={t('ez.schedule.earlier')} onClick={() => set(value - 30)}>
          <Minus size={22} />
        </button>
        <input
          id={id}
          value={text}
          inputMode="numeric"
          maxLength={5}
          autoComplete="off"
          onFocus={(e) => {
            setEditing(true);
            setBad(null);
            e.target.select();
          }}
          onBlur={finish}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onChange={(e) => {
            setText(e.target.value);
            const min = parseTime(e.target.value, false);
            if (min !== null) set(min);
          }}
        />
        <button type="button" aria-label={t('ez.schedule.later')} title={t('ez.schedule.later')} onClick={() => set(value + 30)}>
          <Plus size={22} />
        </button>
      </div>
      <div className="ez-schedule-chips" role="group" aria-label={t('ez.schedule.timeLabel')}>
        {START_AT.map((min) => (
          <button key={min} type="button" className={`ez-schedule-chip${min === value ? ' is-on' : ''}`} aria-pressed={min === value} onClick={() => set(min)}>
            {formatHHMM(min)}
          </button>
        ))}
      </div>
      {bad && <EasyNote tone="warn">{t('ez.schedule.badTime', { typed: bad, value: shown })}</EasyNote>}
    </div>
  );
}

/** Evening to evening: the work of the PCs against the opening hours. */
function DayPicture({ night, open }: { night: Night; open: boolean[] }) {
  const { t } = useI18n();
  const lo = windowStart(night.from);
  const hi = lo + 1440;
  // A plan just after midnight may be counted from the day before.
  const shift = Math.floor(night.from / 1440) * 1440;
  const place = ({ from, to }: Span) => ({ left: `${((from - lo) / 1440) * 100}%`, width: `${((Math.min(to, hi) - from) / 1440) * 100}%` });
  const spans = maskSpans(open, lo);
  const work = `${formatHHMM(night.from)} – ${formatHHMM(night.to)}`;
  return (
    <div className="ez-schedule-day" role="img" aria-label={`${t('ez.schedule.picLabel')}. ${t('ez.schedule.picWork')}: ${work}. ${t('ez.schedule.picOpen')}: ${spans.map((s) => `${formatHHMM(s.from)} – ${formatHHMM(s.to)}`).join(', ')}`}>
      <div className="ez-schedule-axis">
        {[0, 6, 12, 18, 24].map((h) => (
          <i key={h} style={{ left: `${(h / 24) * 100}%` }}>
            {formatHHMM(lo + h * 60)}
          </i>
        ))}
      </div>
      <div className="ez-schedule-track">
        {spans.map((s) => (
          <span key={s.from} className="ez-schedule-open" style={place(s)} />
        ))}
        <span className="ez-schedule-work" style={place({ from: night.from - shift, to: night.to - shift })} />
      </div>
      <div className="ez-schedule-legend">
        <span>
          <i className="is-work" /> {t('ez.schedule.picWork')}
        </span>
        {spans.length > 0 && (
          <span>
            <i className="is-open" /> {t('ez.schedule.picOpen')}
          </span>
        )}
      </div>
    </div>
  );
}

/** The night as pictures: wake up, clean, update, sleep. */
function Story({ night, settings, pcs }: { night: Night; settings: AppSettings; pcs: PcRecord[] }) {
  const { t } = useI18n();
  const m = settings.maintenance;
  const update = updateKind(settings, pcs);
  const removed = [
    (m.cleanTemp || m.cleanSteamCache || m.workshop.enabled) && t('ez.schedule.cleanFiles'),
    m.cleanSteamLogins && t('ez.schedule.cleanLogins'),
    m.cleanUserdata && t('ez.schedule.cleanData'),
  ].filter(Boolean);
  const looks: Record<StoryKind, { icon: LucideIcon; title: string; help: string }> = {
    wake: { icon: AlarmClock, title: t('ez.schedule.wake'), help: t('ez.schedule.wakeHelp') },
    clean: removed.length > 0 ? { icon: Brush, title: t('ez.schedule.clean'), help: t('ez.schedule.cleanHelp', { list: removed.join(', ') }) } : { icon: Brush, title: t('ez.schedule.prepare'), help: t('ez.schedule.prepareHelp') },
    update: update.steam ? { icon: Download, title: t('ez.schedule.update'), help: t('ez.schedule.updateHelp') } : { icon: Download, title: t('ez.schedule.updateApps'), help: t('ez.schedule.updateAppsHelp') },
    after: { icon: AFTER[night.after].icon, title: t(AFTER[night.after].end), help: t('ez.schedule.endHelp') },
  };
  return (
    <ol className="ez-schedule-story">
      {night.steps.map(({ kind, at, about }) => {
        const { icon: Icon, title, help } = looks[kind];
        return (
          <li key={kind} className={`is-${kind}`}>
            <span className="ez-schedule-ico" aria-hidden="true">
              <Icon size={26} />
            </span>
            <b>{about ? t('ez.schedule.about', { time: formatHHMM(at) }) : formatHHMM(at)}</b>
            <strong>{title}</strong>
            <span>{help}</span>
            {kind === 'after' && night.apart.length > 0 && <span>{t('ez.schedule.endApart', { list: numbers(night.apart) })}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** What the PCs do by themselves: is it on, when, and what comes after. Cleaning, games and the queue live in the detailed view. */
export function ScheduleSimple({ settings, onSaved, pcs, setPcs }: ComponentProps<typeof ScheduleView>) {
  const { t, locale } = useI18n();
  const { requireOwner } = useRole();
  const { draft, update, dirty, reset, save, error, saving } = useDraft(settings, onSaved);
  const { runtimes, history, hours, now } = useFacts();
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [done, setDone] = useState<{ ok: string | null; fail: string | null }>({ ok: null, fail: null });
  /** The PIN question may stay open for a while: the change goes on top of the newest list */
  const latest = useRef(pcs);
  latest.current = pcs;

  const s = draft.schedule;
  const m = draft.maintenance;
  const start = parseHHMM(s.startTime) ?? 0;
  const durations = useMemo(() => estimateDurations(pcs.map((p) => p.id), history, runtimes), [pcs, history, runtimes]);
  const night = useMemo(() => nextNight(draft, pcs, durations, now), [draft, pcs, durations, now]);
  const list = pcs.filter((p) => p.role !== 'display');
  const isIn = (p: PcRecord) => p.overrides?.scheduleEnabled !== false;
  const out = list.filter((p) => !isIn(p));
  const own = ownSettings(list);
  const updating = updateKind(draft, pcs);
  const full = t('ez.modeFull');

  const date = night?.date;
  const open = useMemo(() => (date && hoursKnown(hours, date) ? openMinutes(hours, date) : null), [hours, date]);
  const hits = night && open && hours ? clashes(hours, night) : [];
  const allDay = open !== null && open.every(Boolean);
  const better = night && open && hits.length > 0 ? suggestStart(open, Math.max(1, Math.ceil(night.to - start))) : null;
  const setStart = (min: number) => update((d) => void (d.schedule.startTime = formatHHMM(min)));

  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
  const days = (kind: ClashKind) => {
    const found = hits.filter((h) => h.kind === kind).map((h) => h.date);
    if (found.length === 7) return t('ez.schedule.everyDay');
    return found
      .sort((a, b) => weekdayOf(a) - weekdayOf(b))
      .map((d) => weekday.format(dateOf(d)))
      .join(', ');
  };
  const dayWord = (n: Night) => {
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    const [y, mo, d] = n.date.split('-').map(Number);
    const first = new Date(y, mo - 1, d + Math.floor(n.begin / 1440));
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round((first.getTime() - midnight.getTime()) / 86_400_000), 'day');
  };
  const soon = night !== null && night.startsIn <= SOON_MIN && (settings.schedule.enabled !== s.enabled || settings.schedule.startTime !== s.startTime);
  const guarded = draft.detector.enabled && m.skipIfOccupied;
  // Deep sleep is offered only to a club that already uses it: next to "sleep" it is one more thing to wonder about.
  const actions = (['sleep', 'hibernate', 'shutdown', 'none'] as AfterAction[]).filter((a) => a !== 'hibernate' || settings.maintenance.after.action === a || m.after.action === a);

  /** The same call and the same owner check as the switches of the detailed view, saved at once. */
  const setNightWork = (ids: number[], on: boolean) =>
    requireOwner(t('nav.schedule'), () => {
      setBusy(true);
      setDone({ ok: null, fail: null });
      void (async () => {
        const saved: number[] = [];
        const failed: number[] = [];
        let why = '';
        let current = latest.current;
        for (const id of ids) {
          const pc = current.find((p) => p.id === id);
          if (!pc) continue;
          try {
            const r = await api.savePc(withNightWork(pc, on), id);
            if (r.ok) {
              current = r.pcs;
              setPcs(r.pcs);
              saved.push(id);
              continue;
            }
            why = r.errors.join(' ');
          } catch (e) {
            why = errorText(e);
          }
          failed.push(id);
        }
        setBusy(false);
        setDone({
          ok: saved.length > 0 ? t(on ? 'ez.schedule.added' : 'ez.schedule.removed', { list: numbers(saved) }) : null,
          fail: failed.length > 0 ? t('ez.schedule.pcFailed', { list: numbers(failed), error: why }) : null,
        });
      })();
    });

  return (
    <div className="page ez-stack">
      {error && <div className="errors">{error}</div>}

      <div className={`ez-schedule-say${night ? '' : ' is-off'}`} aria-live="polite">
        {night ? <AlarmClock size={26} aria-hidden="true" /> : <Moon size={26} aria-hidden="true" />}
        <div>
          <strong>{night ? t('ez.schedule.next', { day: dayWord(night), time: formatHHMM(night.begin), n: night.rows.length, total: list.length }) : t('ez.schedule.nextNone')}</strong>
          {dirty && <span>{t('ez.schedule.draft', { save: t('common.save') })}</span>}
        </div>
      </div>

      <EasyCard icon={Sparkles} title={t('ez.schedule.onTitle')} help={t('ez.schedule.onHelp')}>
        <EasyChoice<'on' | 'off'>
          label={t('ez.schedule.onTitle')}
          value={s.enabled ? 'on' : 'off'}
          options={[
            { value: 'on', icon: MonitorCheck, title: t('ez.schedule.on'), help: t('ez.schedule.onText') },
            { value: 'off', icon: X, title: t('ez.schedule.off'), help: t('ez.schedule.offText') },
          ]}
          onChange={(v) => update((d) => void (d.schedule.enabled = v === 'on'))}
        />
        {!s.enabled && <EasyNote>{t('ez.schedule.offNote')}</EasyNote>}
      </EasyCard>

      {s.enabled && (
        <>
          <EasyCard icon={Clock} title={t('ez.schedule.timeTitle')} help={t('ez.schedule.timeHelp')}>
            <StartTime value={start} onChange={setStart} />
            {night && open && <DayPicture night={night} open={open} />}
            {allDay && <EasyNote>{t('ez.schedule.allDay')}</EasyNote>}
            {night &&
              !allDay &&
              (['open', 'late'] as const)
                .filter((kind) => hits.some((h) => h.kind === kind))
                .map((kind) => (
                  <EasyNote key={kind} tone="warn">
                    {t(CLASH[kind], { time: formatHHMM(night.begin), days: days(kind) })}
                  </EasyNote>
                ))}
            {better !== null && better !== start && (
              <button type="button" className="btn primary ez-schedule-btn" onClick={() => setStart(better)}>
                <Check size={16} /> {t('ez.schedule.putTime', { time: formatHHMM(better) })}
              </button>
            )}
            {!open && isDaytime(start) && <EasyNote tone="warn">{t('ez.schedule.daytime', { time: formatHHMM(start) })}</EasyNote>}
            {soon && <EasyNote tone="warn">{night.startsIn > 0 ? t('ez.schedule.soon', { min: night.startsIn }) : t('ez.schedule.soonNow')}</EasyNote>}
          </EasyCard>

          {night && (
            <EasyCard icon={ListChecks} tone="night" title={t('ez.schedule.storyTitle')} help={t('ez.schedule.storyHelp')}>
              <Story night={night} settings={draft} pcs={pcs} />
              {night.rows.length > 1 && (
                <p className="ez-schedule-p">
                  {s.mode === 'queue'
                    ? t('ez.schedule.orderQueue', { n: s.maxConcurrentUpdates })
                    : s.stepMin > 0
                      ? t('ez.schedule.orderStep', { min: s.stepMin, last: formatHHMM(night.lastStart) })
                      : t('ez.schedule.orderSame')}
                </p>
              )}
              {guarded ? (
                <EasyNote>{s.mode === 'queue' ? t('ez.schedule.playersQueue') : t('ez.schedule.playersWait', { min: s.catchUpMin })}</EasyNote>
              ) : (
                <EasyNote tone="warn">{t('ez.schedule.playersWarn', { full, section: t('schedule.cat.detector'), option: t(draft.detector.enabled ? 'sched.skipOccupiedTitle' : 'sched.detectorEnabled') })}</EasyNote>
              )}
              {s.mode === 'queue' ? (
                <EasyNote>{t('ez.schedule.adminQueue', { time: formatHHMM(start) })}</EasyNote>
              ) : (
                night.rows.some((r) => r.afterAction === 'shutdown') && <EasyNote>{t('ez.schedule.adminShutdown', { time: formatHHMM(night.steps[0].at) })}</EasyNote>
              )}
              {updating.blocked.length > 0 && <EasyNote tone="warn">{t('ez.schedule.updateWarn', { list: numbers(updating.blocked), full, section: t('schedule.cat.updates') })}</EasyNote>}
              {night.bookedSkipped.length > 0 && <EasyNote>{t('ez.schedule.bookedSkip', { list: numbers(night.bookedSkipped) })}</EasyNote>}
              {night.bookedRuns.length > 0 && <EasyNote tone="warn">{t('ez.schedule.bookedRun', { list: numbers(night.bookedRuns) })}</EasyNote>}
            </EasyCard>
          )}

          <EasyCard icon={Moon} title={t('ez.schedule.afterTitle')} help={t('ez.schedule.afterHelp')}>
            <EasyChoice<AfterAction>
              label={t('ez.schedule.afterTitle')}
              value={m.after.action}
              options={actions.map((a) => ({ value: a, icon: AFTER[a].icon, title: t(AFTER[a].title), help: t(AFTER[a].help) }))}
              onChange={(v) => update((d) => void (d.maintenance.after.action = v))}
            />
          </EasyCard>

          <EasyCard
            icon={Monitor}
            title={t('ez.schedule.pcsTitle')}
            help={t('ez.schedule.pcsHelp')}
            action={
              out.length > 0 && (
                <button type="button" className="btn ez-schedule-btn" disabled={busy} onClick={() => setConfirmAll(true)}>
                  <Check size={16} /> {t('ez.schedule.addAll')}
                </button>
              )
            }
          >
            {list.length === 0 ? (
              <EasyNote tone="warn">{t('ez.schedule.pcsEmpty', { tab: t('nav.pcs') })}</EasyNote>
            ) : (
              <>
                <strong>{t('ez.schedule.pcsCount', { n: list.filter((p) => isPcScheduled(draft, p)).length, total: list.length })}</strong>
                <div className="ez-schedule-pcs" role="group" aria-label={t('ez.schedule.pcsTitle')}>
                  {list.map((p) => {
                    const on = isIn(p);
                    return (
                      <button key={p.id} type="button" className={`ez-schedule-pc${on ? ' is-on' : ''}`} aria-pressed={on} disabled={busy} onClick={() => setNightWork([p.id], !on)}>
                        {own.some((o) => o.id === p.id) && <SlidersHorizontal size={13} className="ez-schedule-own" aria-hidden="true" />}
                        <b>№{p.id}</b>
                        <span>
                          {on ? <Check size={13} aria-hidden="true" /> : <X size={13} aria-hidden="true" />} {t(on ? 'ez.schedule.pcIn' : 'ez.schedule.pcOut')}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {out.length === list.length && <EasyNote tone="warn">{t('ez.schedule.pcsNone')}</EasyNote>}
              </>
            )}
            <div role="status">{done.ok && <EasyNote>{done.ok}</EasyNote>}</div>
            {done.fail && <EasyNote tone="warn">{done.fail}</EasyNote>}
            {own.length > 0 && (
              <div className="ez-schedule-ownlist">
                <strong>
                  <SlidersHorizontal size={15} aria-hidden="true" /> {t('ez.schedule.ownTitle')}
                </strong>
                <ul>
                  {own.map((o) => (
                    <li key={o.id}>
                      №{o.id}: {[o.after && t('ez.schedule.ownAfter', { action: t(AFTER[o.after].title).toLocaleLowerCase(locale) }), o.games && t('ez.schedule.ownGames', { n: o.games })].filter(Boolean).join('; ')}
                    </li>
                  ))}
                </ul>
                <span className="ez-small">{t('ez.schedule.ownWhere', { tab: t('nav.pcs'), full })}</span>
              </div>
            )}
          </EasyCard>
        </>
      )}

      <p className="ez-schedule-p ez-small">{t('ez.schedule.more', { full })}</p>

      {confirmAll && (
        <ConfirmDialog
          title={t('ez.schedule.addAll')}
          text={t('ez.schedule.addAllText', { list: numbers(out.map((p) => p.id)) })}
          confirmLabel={t('ez.schedule.addAll')}
          onClose={() => setConfirmAll(false)}
          onConfirm={() => setNightWork(out.map((p) => p.id), true)}
        />
      )}
      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onReset={reset} />
    </div>
  );
}
