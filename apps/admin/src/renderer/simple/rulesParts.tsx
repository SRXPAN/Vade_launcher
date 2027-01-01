/** Parts of the simple "automation" tab: the helper cards, the journal and the question before helpers may act. */
import { BellRing, Bot, Camera, CalendarClock, Check, CircleCheck, CircleX, Clock, FlaskConical, Hand, History, Image, LoaderCircle, Moon, Pause, Play, Power, PowerOff, RefreshCw, SkipForward, Sparkles, Sun, Trash2, TriangleAlert, Tv, Users, Wrench, X, Zap, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import type { AutomationRule, RuleActionId, RuleRunLogEntry, RulesConfig, SiteContentHours } from '@vade/protocol';
import { localizeMessage } from '../../shared/l10n';
import { fmtDateTime } from '../format';
import { useI18n, type I18nKey } from '../i18n';
import { Modal } from '../ui';
import { HallLegend, HallMini, type HallPcLook } from '../viz/HallMini';
import { idsText } from '../viz/rulesPlan';
import { EasyCard, EasyChoice, EasyNote } from './kit';
import { ACTION_WORD, describeRule, groupRuns, helperDangers, lastDay, lastRun, modeOf, nextRun, reachNow, runLook, type HallNow, type HelpersMode, type RunLook, type TvNames } from './rulesModel';

/** What the sentences and the check are built from */
export interface HelperFacts {
  hall: HallNow;
  names: TvNames | undefined;
  hours: SiteContentHours | undefined;
  now: Date;
}

const ICON: Record<RuleActionId, LucideIcon> = {
  'hall.open': Sun,
  'hall.close': Moon,
  'pc.wol': Power,
  'pc.clean_logins': Sparkles,
  'queue.start': Moon,
  'tv.ensure_server': Tv,
  'tv.set_scene': Image,
  'tv.prune_expired': Trash2,
  'display.power': Tv,
  'screen.reload': Tv,
  'diag.screenshot': Camera,
  'diag.restart_launcher': RefreshCw,
  'pc.incident_recover': Wrench,
  'pc.set_service_note': Wrench,
  'notify.alert': BellRing,
};
const MODE_ICON: Record<HelpersMode, LucideIcon> = { live: Zap, practice: FlaskConical, pause: Pause };
const LOOK_ICON: Record<RunLook, LucideIcon> = { done: CircleCheck, partly: TriangleAlert, failed: CircleX, practice: FlaskConical, skipped: SkipForward };

const nameOf = (rule: AutomationRule) => localizeMessage(rule.name);

function useWords() {
  const { t, locale } = useI18n();
  const outcome = (e: RuleRunLogEntry): string => {
    switch (runLook(e)) {
      case 'done':
        return t('ez.rules.done');
      case 'partly':
        return t('ez.rules.partly');
      case 'practice':
        return t('ez.rules.practised');
      case 'failed':
        return e.outcome === 'skipped_rate_limit' ? t('ez.rules.stopMany', { n: e.actionsExecuted, total: e.actionsAttempted }) : t('ez.rules.failed');
      case 'skipped':
        return t(e.outcome === 'skipped_stopped' ? 'ez.rules.skipPause' : e.outcome === 'skipped_cooldown' ? 'ez.rules.skipSoon' : 'ez.rules.skipMany');
    }
  };
  const time = (ts: string) => fmtDateTime(ts, locale, t('common.todayTime'));
  return { t, locale, outcome, time };
}

function NextTime({ rule, facts }: { rule: AutomationRule; facts: HelperFacts }) {
  const { t, locale } = useWords();
  const next = nextRun(rule.when, facts.now, facts.hours);
  if (next.kind === 'unknown') return null;
  const Icon = next.kind === 'event' ? Zap : CalendarClock;
  const day = next.kind === 'at' ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(next.day, 'day') : '';
  return (
    <span>
      <Icon size={16} aria-hidden="true" />
      {next.kind === 'at' ? t(next.spare ? 'ez.rules.nextSpare' : 'ez.rules.next', { day, time: next.time }) : t(next.kind === 'event' ? 'ez.rules.nextEvent' : 'ez.rules.nextNever')}
    </span>
  );
}

/** The sentence with what a guest would feel most repeated under it. */
function Sentence({ rule, facts }: { rule: AutomationRule; facts: HelperFacts }) {
  const { t } = useI18n();
  const text = describeRule(rule, facts.hall, facts.names, t);
  const danger = helperDangers(rule, facts.hall);
  return (
    <>
      {text ? <p className="ez-rules-text">{text}</p> : <EasyNote tone="warn">{t('ez.rules.strange', { full: t('ez.modeFull') })}</EasyNote>}
      {(danger.game || danger.off) && (
        <div className="ez-rules-dangers">
          {danger.game && (
            <span className="is-game">
              <TriangleAlert size={16} aria-hidden="true" /> {t('ez.rules.dangerGame')}
            </span>
          )}
          {danger.off && (
            <span>
              <PowerOff size={16} aria-hidden="true" /> {t('ez.rules.dangerOff')}
            </span>
          )}
        </div>
      )}
    </>
  );
}

const STATE: Record<HelpersMode, I18nKey> = { live: 'ez.rules.on', practice: 'ez.rules.onPractice', pause: 'ez.rules.onPause' };

function HelperCard({ rule, mode, logs, facts, busy, onToggle }: { rule: AutomationRule; mode: HelpersMode; logs: RuleRunLogEntry[]; facts: HelperFacts; busy: boolean; onToggle: (on: boolean) => void }) {
  const { t, outcome, time } = useWords();
  const Icon = ICON[rule.then[0]?.action] ?? Bot;
  const last = lastRun(logs, rule.id);
  const StateIcon = !rule.enabled ? X : mode === 'live' ? Check : MODE_ICON[mode];
  return (
    <li className={`ez-rules-helper${rule.enabled ? ` is-on is-${mode}` : ''}`}>
      <span className="ez-card-ico" aria-hidden="true">
        <Icon size={22} />
      </span>
      <div className="ez-rules-body">
        <strong>{nameOf(rule)}</strong>
        <Sentence rule={rule} facts={facts} />
        <div className="ez-rules-facts">
          {rule.enabled && mode !== 'pause' && <NextTime rule={rule} facts={facts} />}
          {(rule.enabled || last) && (
            <span>
              <History size={16} aria-hidden="true" />
              {last ? t('ez.rules.last', { time: time(last.ts), result: outcome(last) }) : t('ez.rules.lastNone')}
            </span>
          )}
        </div>
      </div>
      <div className="ez-rules-switch">
        <span>
          <StateIcon size={18} aria-hidden="true" /> {t(rule.enabled ? STATE[mode] : 'ez.rules.off')}
        </span>
        <button type="button" className={`btn${rule.enabled ? '' : ' primary'}`} disabled={busy} aria-label={`${t(rule.enabled ? 'ez.rules.turnOff' : 'ez.rules.turnOn')}: ${nameOf(rule)}`} onClick={() => onToggle(!rule.enabled)}>
          {t(rule.enabled ? 'ez.rules.turnOff' : 'ez.rules.turnOn')}
        </button>
      </div>
    </li>
  );
}

function Journal({ logs, rules }: { logs: RuleRunLogEntry[]; rules: AutomationRule[] }) {
  const { t, outcome, time } = useWords();
  if (logs.length === 0) return <EasyNote>{t('ez.rules.logEmpty')}</EasyNote>;
  const word = (action: RuleActionId) => (ACTION_WORD[action] ? t(ACTION_WORD[action]) : action);
  return (
    <ul className="ez-rules-log">
      {groupRuns(logs).map(({ entry, times }) => {
        const look = runLook(entry);
        const Icon = LOOK_ICON[look];
        const rule = rules.find((r) => r.id === entry.ruleId);
        const steps = entry.steps ?? [];
        const failed = steps.filter((s) => !s.ok);
        return (
          <li key={entry.id} className={`is-${look}`}>
            <Icon size={22} aria-hidden="true" />
            <div>
              <strong>{rule ? nameOf(rule) : entry.ruleName}</strong>
              <span className="ez-rules-result">
                {outcome(entry)}
                {times > 1 && `. ${t('ez.rules.times', { n: times })}`}
              </span>
              {look === 'practice' && steps.length > 0 && <span>{t('ez.rules.would', { list: steps.map((s) => word(s.action)).join(', ') })}</span>}
              {failed.map((s, i) => (
                <span key={i}>
                  {word(s.action)}: {s.message}
                </span>
              ))}
              {look !== 'practice' && steps.some((s) => s.ok) && (
                <details>
                  <summary>{t('ez.rules.more')}</summary>
                  {steps
                    .filter((s) => s.ok)
                    .map((s, i) => (
                      <span key={i}>
                        {word(s.action)}: {s.message}
                      </span>
                    ))}
                </details>
              )}
            </div>
            <span className="ez-rules-time">
              {time(entry.ts)}
              {entry.trigger === 'manual' && (
                <span>
                  <Hand size={14} aria-hidden="true" /> {t('ez.rules.byHand')}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The whole tab without its data: what is allowed, the helpers, the journal. */
export function HelpersScreen({ config, logs, facts, busy, onMode, onToggle }: { config: RulesConfig; logs: RuleRunLogEntry[]; facts: HelperFacts; busy: boolean; onMode: (to: HelpersMode) => void; onToggle: (rule: AutomationRule, on: boolean) => void }) {
  const { t } = useI18n();
  const mode = modeOf(config);
  const n = config.rules.filter((r) => r.enabled).length;
  const day = lastDay(logs, facts.now);
  const SayIcon = MODE_ICON[mode];
  const full = t('ez.modeFull');
  const say = mode === 'pause' ? t('ez.rules.sayPause') : mode === 'practice' ? t('ez.rules.sayPractice') : n > 0 ? t('ez.rules.sayLive', { n, total: config.rules.length }) : t('ez.rules.sayNone');
  return (
    <div className="page ez-stack">
      <div className={`ez-rules-say is-${mode}${n === 0 ? ' is-idle' : ''}`} aria-live="polite">
        <SayIcon size={30} aria-hidden="true" />
        <div>
          <strong>{say}</strong>
          {day.runs > 0 && <span>{day.bad > 0 ? t('ez.rules.dayBad', { n: day.runs, bad: day.bad }) : t('ez.rules.day', { n: day.runs })}</span>}
          {day.practice > 0 && <span>{t('ez.rules.dayPractice', { n: day.practice })}</span>}
          {day.runs + day.practice === 0 && mode !== 'pause' && n > 0 && <span>{t('ez.rules.dayNone')}</span>}
        </div>
        {busy && <LoaderCircle size={22} className="spin" aria-hidden="true" />}
      </div>

      <EasyCard icon={Hand} title={t('ez.rules.modeTitle')} help={t('ez.rules.modeHelp')}>
        <EasyChoice<HelpersMode>
          label={t('ez.rules.modeTitle')}
          value={mode}
          options={[
            { value: 'live', icon: MODE_ICON.live, title: t('ez.rules.live'), help: t('ez.rules.liveHelp') },
            { value: 'practice', icon: MODE_ICON.practice, title: t('ez.rules.practice'), help: t('ez.rules.practiceHelp') },
            { value: 'pause', icon: MODE_ICON.pause, title: t('ez.rules.pause'), help: t('ez.rules.pauseHelp') },
          ]}
          onChange={onMode}
        />
        <EasyNote>{mode === 'live' ? t('ez.rules.liveNote', { pause: t('ez.rules.pause') }) : mode === 'practice' ? t('ez.rules.practiceNote') : t('ez.rules.pauseNote', { tab: t('nav.schedule') })}</EasyNote>
      </EasyCard>

      <EasyCard icon={Bot} title={t('ez.rules.listTitle')} help={t('ez.rules.listHelp')}>
        {config.rules.length === 0 ? (
          <EasyNote>{t('ez.rules.empty', { full })}</EasyNote>
        ) : (
          <ul className="ez-rules-list">
            {config.rules.map((rule) => (
              <HelperCard key={rule.id} rule={rule} mode={mode} logs={logs} facts={facts} busy={busy} onToggle={(on) => onToggle(rule, on)} />
            ))}
          </ul>
        )}
      </EasyCard>

      <EasyCard icon={Clock} title={t('ez.rules.logTitle')} help={t('ez.rules.logHelp')}>
        <Journal logs={logs} rules={config.rules} />
      </EasyCard>
      <p className="ez-small">{t('ez.rules.full', { full })}</p>
    </div>
  );
}

/** Before helpers may act for real: who they are, what they do and whom that would touch right now. */
export function AllowDialog({ rules, one, mode, facts, onYes, onClose }: { rules: AutomationRule[]; one: boolean; mode: HelpersMode; facts: HelperFacts; onYes: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const reach = useMemo(() => reachNow(rules, facts.hall, facts.now), [rules, facts.hall, facts.now]);
  const risky = reach.broken.length > 0 || rules.some((r) => helperDangers(r, facts.hall).game);
  const looks = useMemo(() => {
    const out: Record<number, HallPcLook> = {};
    for (const p of facts.hall.pcs) {
      if (reach.broken.includes(p.id)) out[p.id] = { tone: 'err', badge: '!' };
      else if (reach.touched.includes(p.id)) out[p.id] = { tone: 'accent' };
      else out[p.id] = { tone: 'muted', dim: true };
    }
    return out;
  }, [reach, facts.hall.pcs]);
  const lead = one
    ? t(mode === 'pause' ? 'ez.rules.leadPause' : mode === 'practice' ? 'ez.rules.leadPractice' : 'ez.rules.leadOn')
    : rules.length === 0
      ? t('ez.rules.leadNobody')
      : mode === 'pause'
        ? `${t('ez.rules.leadLive')} ${t('ez.rules.leadMissed')}`
        : t('ez.rules.leadLive');
  return (
    <Modal
      wide={rules.length > 0}
      title={t(one ? 'ez.rules.askOn' : 'ez.rules.askLive')}
      icon={<TriangleAlert size={20} color={risky ? 'var(--err)' : 'var(--warn)'} aria-hidden="true" />}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn ez-rules-btn" autoFocus onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className={`btn ez-rules-btn ${risky ? 'danger solid' : 'primary'}`} onClick={onYes}>
            <Play size={16} aria-hidden="true" /> {t(one ? 'ez.rules.yesOn' : 'ez.rules.yesLive')}
          </button>
        </>
      }
    >
      <div className="ez-stack">
        <p className="ez-rules-lead">{lead}</p>
        {rules.length > 0 && (
          <>
            <ul className="ez-rules-list">
              {reach.rows.map(({ rule, notes }) => (
                <li key={rule.id} className="ez-rules-ask">
                  <strong>{nameOf(rule)}</strong>
                  <Sentence rule={rule} facts={facts} />
                  <div className="ez-rules-facts">
                    <NextTime rule={rule} facts={facts} />
                  </div>
                  {notes.map((w, i) => (
                    <EasyNote key={i} tone={w.level === 'ok' ? 'tip' : 'warn'}>
                      {t(w.key as I18nKey, { ...w.params, action: w.step === undefined ? '' : t(ACTION_WORD[rule.then[w.step].action]) })}
                    </EasyNote>
                  ))}
                </li>
              ))}
            </ul>
            <div className="ez-rules-reach">
              <strong>
                <Users size={18} aria-hidden="true" /> {t('ez.rules.reachTitle')}
              </strong>
              <span>{reach.touched.length > 0 ? t('ez.rules.reachPcs', { ids: idsText(reach.touched, 60) }) : t('ez.rules.reachNone')}</span>
              {reach.busy.length > 0 && <span>{t('ez.rules.reachBusy', { ids: idsText(reach.busy, 60) })}</span>}
              {reach.broken.length > 0 && <b>{t('ez.rules.reachBroken', { ids: idsText(reach.broken, 60) })}</b>}
              <span>{t('ez.rules.reachLater')}</span>
              {reach.touched.length > 0 && (
                <>
                  <HallMini looks={looks} maxHeight={300} />
                  <HallLegend
                    items={[
                      { tone: 'accent', label: t('rulesViz.legend.hit') },
                      ...(reach.broken.length > 0 ? [{ tone: 'err' as const, label: t('rulesViz.legend.hitRisk') }] : []),
                      { tone: 'muted', label: t('rulesViz.legend.other') },
                    ]}
                  />
                </>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
