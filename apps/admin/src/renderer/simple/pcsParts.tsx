/** Windows of the simple "PCs" tab: one PC, several PCs, a message, and what came of a command. */
import {
  BadgeAlert,
  CalendarClock,
  CircleCheck,
  CircleHelp,
  CircleX,
  Hourglass,
  LoaderCircle,
  MessageSquare,
  Moon,
  Power,
  PowerOff,
  RotateCcw,
  Send,
  Smile,
  TimerOff,
  Unplug,
  User,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { PcRecord, PcRuntime } from '@vade/protocol';
import { api, errorText } from '../api';
import { fmtTime, occupancyOf } from '../format';
import { useI18n, type I18nKey } from '../i18n';
import { Modal, useToast } from '../ui';
import { isFinishedStep, trackedWave, type TrackedRun } from '../viz/pcsPlan';
import { HallLegend, HallMini, useHallLayout, type HallPcLook, type HallTone } from '../viz/HallMini';
import { EasyNote } from './kit';
import { bulkPlan, failKind, idleMinutes, MESSAGE_MAX, MESSAGE_SEC, reservationOf, type BulkAction, type EasyPc, type EasyState, type FailKind, type HallData, type IssueKind } from './pcsModel';

export const STATE_LOOK: Record<EasyState, { icon: LucideIcon; word: I18nKey; text: I18nKey }> = {
  free: { icon: Smile, word: 'ez.pcs.free', text: 'ez.pcs.freeText' },
  busy: { icon: User, word: 'ez.pcs.busy', text: 'ez.pcs.busyText' },
  reserved: { icon: CalendarClock, word: 'ez.pcs.reserved', text: 'ez.pcs.reservedText' },
  maybe: { icon: CircleHelp, word: 'ez.pcs.maybe', text: 'ez.pcs.maybeText' },
  work: { icon: Hourglass, word: 'ez.pcs.work', text: 'ez.pcs.workText' },
  starting: { icon: Power, word: 'ez.pcs.starting', text: 'ez.pcs.startingText' },
  leaving: { icon: TimerOff, word: 'ez.pcs.leaving', text: 'ez.pcs.leavingText' },
  repair: { icon: Wrench, word: 'ez.pcs.repair', text: 'ez.pcs.repairText' },
  lost: { icon: Unplug, word: 'ez.pcs.lost', text: 'ez.pcs.lostText' },
  asleep: { icon: Moon, word: 'ez.pcs.asleep', text: 'ez.pcs.asleepText' },
  off: { icon: PowerOff, word: 'ez.pcs.off', text: 'ez.pcs.offText' },
};

export const ISSUE_TEXT: Record<IssueKind, { what: I18nKey; todo: I18nKey }> = {
  noStart: { what: 'ez.pcs.noStart', todo: 'ez.pcs.noStartDo' },
  key: { what: 'ez.pcs.key', todo: 'ez.pcs.keyDo' },
  version: { what: 'ez.pcs.version', todo: 'ez.pcs.versionDo' },
  ssd: { what: 'ez.pcs.ssd', todo: 'ez.pcs.ssdDo' },
  gpu: { what: 'ez.pcs.gpu', todo: 'ez.pcs.gpuDo' },
  disk: { what: 'ez.pcs.disk', todo: 'ez.pcs.diskDo' },
  ram: { what: 'ez.pcs.ram', todo: 'ez.pcs.ramDo' },
  job: { what: 'ez.pcs.job', todo: 'ez.pcs.jobDo' },
  hz: { what: 'ez.pcs.hz', todo: 'ez.pcs.hzDo' },
};

const FAIL_TEXT: Record<FailKind, I18nKey> = {
  wake: 'ez.pcs.failWake',
  off: 'ez.pcs.failOff',
  restart: 'ez.pcs.failRestart',
  away: 'ez.pcs.failAway',
  send: 'ez.pcs.failSend',
};

const BULK_TEXT: Record<BulkAction, { icon: LucideIcon; title: I18nKey; will: I18nKey; go: I18nKey; none: I18nKey; going: I18nKey; done: I18nKey }> = {
  wake: { icon: Power, title: 'ez.pcs.wakeAll', will: 'ez.pcs.wakeWill', go: 'ez.pcs.wakeGo', none: 'ez.pcs.wakeNone', going: 'ez.pcs.wakeGoing', done: 'ez.pcs.wakeDone' },
  shutdown: { icon: PowerOff, title: 'ez.pcs.offAll', will: 'ez.pcs.offWill', go: 'ez.pcs.offGo', none: 'ez.pcs.offNone', going: 'ez.pcs.offGoing', done: 'ez.pcs.offDone' },
  restart: { icon: RotateCcw, title: 'ez.pcs.restartAll', will: 'ez.pcs.restartWill', go: 'ez.pcs.restartGo', none: 'ez.pcs.offNone', going: 'ez.pcs.restartGoing', done: 'ez.pcs.restartDone' },
};

/** "№1, №5" in the language of the interface. */
function useNums() {
  const { t } = useI18n();
  return (ids: number[]) => ids.map((id) => t('ez.pcs.num', { id })).join(', ');
}

/* ---------- several PCs ---------- */

/** Says who the command reaches and who is left alone. The list follows the hall while the window is open. */
export function BulkDialog({ action, hall, preselect, onRun, onClose }: { action: BulkAction; hall: HallData; preselect?: number[]; onRun: (action: BulkAction, ids: number[]) => void; onClose: () => void }) {
  const { t } = useI18n();
  const nums = useNums();
  const text = BULK_TEXT[action];
  const plan = bulkPlan(action, hall);
  // The PCs shown when the window opened. One that becomes free later joins the list, but is never chosen by itself.
  const [chosen, setChosen] = useState<number[]>(() => plan.ready.filter((id) => !preselect || preselect.includes(id)));
  const ids = plan.ready.filter((id) => chosen.includes(id));
  const all = ids.length === plan.ready.length;
  const Icon = text.icon;
  return (
    <Modal
      wide
      title={t(text.title)}
      icon={<Icon size={20} color="var(--accent-text)" />}
      onClose={onClose}
      footer={
        <div className="ez-pcs-foot">
          <button type="button" className="btn" autoFocus onClick={onClose}>
            {t('ez.pcs.nothing')}
          </button>
          <button
            type="button"
            className={`btn ${action === 'wake' ? 'primary' : 'danger solid'}`}
            disabled={ids.length === 0}
            onClick={() => {
              onClose();
              onRun(action, ids);
            }}
          >
            <Icon size={18} /> {t(text.go, { n: ids.length })}
          </button>
        </div>
      }
    >
      <div className="ez-stack">
        {plan.ready.length === 0 ? (
          <EasyNote>{t(text.none)}</EasyNote>
        ) : (
          <>
            <p className="ez-pcs-big" aria-live="polite">
              {ids.length ? t(text.will, { list: nums(ids) }) : t('ez.pcs.pickSome')}
            </p>
            <div className="ez-pcs-pick-head">
              <span>{t('ez.pcs.pickHelp')}</span>
              <button type="button" className="btn" onClick={() => setChosen(all ? [] : plan.ready)}>
                {t(all ? 'ez.pcs.pickNone' : 'ez.pcs.pickAll')}
              </button>
            </div>
            <div className="ez-pcs-pick" role="group" aria-label={t(text.title)}>
              {plan.ready.map((id) => {
                const on = ids.includes(id);
                return (
                  <button key={id} type="button" aria-pressed={on} aria-label={t('common.pcNum', { id })} className={on ? 'is-on' : ''} onClick={() => setChosen(on ? ids.filter((x) => x !== id) : [...ids, id])}>
                    <strong>{id}</strong>
                    {on ? <CircleCheck size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </>
        )}
        {plan.left.length > 0 && (
          <div className="ez-pcs-left">
            <strong>{t('ez.pcs.left')}</strong>
            {plan.left.map((g) => {
              const { icon: LeftIcon, word } = STATE_LOOK[g.state];
              return (
                <span key={g.state}>
                  <LeftIcon size={16} aria-hidden="true" /> {t(word)}: {nums(g.ids)}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------- one PC ---------- */

/** The question asked before a command that takes the PC away from whoever sits at it. */
const ASK_TEXT: Record<'shutdown' | 'restart' | 'sleep', { icon: LucideIcon; title: I18nKey; will: I18nKey; yes: I18nKey; force: I18nKey }> = {
  shutdown: { icon: PowerOff, title: 'ez.pcs.askOff', will: 'ez.pcs.willOff', yes: 'ez.pcs.yesOff', force: 'ez.pcs.forceOff' },
  restart: { icon: RotateCcw, title: 'ez.pcs.askRestart', will: 'ez.pcs.willRestart', yes: 'ez.pcs.yesRestart', force: 'ez.pcs.forceRestart' },
  sleep: { icon: Moon, title: 'ez.pcs.askSleep', will: 'ez.pcs.willSleep', yes: 'ez.pcs.yesSleep', force: 'ez.pcs.forceSleep' },
};

interface PanelProps {
  item: EasyPc;
  rt: PcRuntime | undefined;
  hall: HallData;
  busy: boolean;
  onRun: (action: 'wake' | 'shutdown' | 'restart' | 'sleep' | 'cancel-power', id: number) => void;
  onMessage: () => void;
  onNote: () => void;
  onReserve: () => void;
  onFixHz: () => void;
  onClose: () => void;
}

/** One PC in words, with the few things done to it every day. Turning off and restarting ask once more, in the same window. */
export function PcPanel({ item: { pc, state, issues }, rt, hall, busy, onRun, onMessage, onNote, onReserve, onFixHz, onClose }: PanelProps) {
  const { t, locale } = useI18n();
  const [asking, setAsking] = useState<'shutdown' | 'restart' | 'sleep' | null>(null);
  const online = rt?.link === 'online';
  const occ = occupancyOf(rt);
  const { icon: Icon, text } = STATE_LOOK[state];
  const booked = reservationOf(pc, hall.tournaments, hall.nowMs);
  const note = pc.serviceNote?.text?.trim();
  const idle = idleMinutes(rt);
  // A PC that went off meanwhile has nothing to turn off.
  const ask = online ? asking : null;
  const working = online && !!rt.status && (!!rt.status.job || rt.status.state !== 'idle');

  const big = (icon: ReactNode, title: string, onClick: () => void, cls = '') => (
    <button type="button" className={`ez-pcs-act ${cls}`} disabled={busy} onClick={onClick}>
      {icon}
      <strong>{title}</strong>
    </button>
  );

  if (ask) {
    const words = ASK_TEXT[ask];
    const AskIcon = words.icon;
    return (
      <Modal
        title={t(words.title, { id: pc.id })}
        icon={<AskIcon size={20} color="var(--err)" />}
        onClose={onClose}
        footer={
          <div className="ez-pcs-foot">
            <button type="button" className="btn" autoFocus onClick={() => setAsking(null)}>
              {t('ez.pcs.nothing')}
            </button>
            <button
              type="button"
              className="btn danger solid"
              disabled={busy}
              onClick={() => {
                onClose();
                onRun(ask, pc.id);
              }}
            >
              <AskIcon size={18} /> {t(occ === 'occupied' ? words.force : words.yes)}
            </button>
          </div>
        }
      >
        <div className="ez-stack">
          {occ === 'occupied' && <EasyNote tone="warn">{t('ez.pcs.warnBusy')}</EasyNote>}
          {occ !== 'occupied' && occ !== 'free' && <EasyNote tone="warn">{t('ez.pcs.warnMaybe')}</EasyNote>}
          {booked.active && <EasyNote tone="warn">{t('ez.pcs.warnBooked')}</EasyNote>}
          {working && <EasyNote tone="warn">{t('ez.pcs.warnWork')}</EasyNote>}
          <p className="ez-pcs-big">{t(words.will)}</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={t('common.pcNum', { id: pc.id })} onClose={onClose}>
      <div className="ez-stack">
        <div className={`ez-pcs-now is-${state}`}>
          <Icon size={30} aria-hidden="true" />
          <p>
            {t(text)}
            {idle !== null && ` ${t('ez.pcs.idle', { n: idle })}`}
          </p>
        </div>
        {booked.active && booked.from && <EasyNote>{t('res.badgeFrom', { time: fmtTime(booked.from, locale) })}</EasyNote>}
        {note && <EasyNote>{t('ez.pcs.note', { text: note })}</EasyNote>}
        {issues.map((i) => (
          <EasyNote key={i.kind} tone="warn">
            <strong>
              {t(ISSUE_TEXT[i.kind].what)}
              {i.detail && ` (${i.detail})`}.
            </strong>{' '}
            {/* In the window of the PC itself "open it here" would make no sense. */}
            {t(i.kind === 'hz' && occ === 'free' ? 'ez.pcs.hzDoHere' : ISSUE_TEXT[i.kind].todo)}
            {/* The picture blinks while the frequency changes: not in the middle of somebody's game. */}
            {i.kind === 'hz' && occ === 'free' && (
              <button type="button" className="btn ez-pcs-fix" disabled={busy} onClick={onFixHz}>
                <Wrench size={16} /> {t('ez.pcs.hzFix')}
              </button>
            )}
          </EasyNote>
        ))}
        <div className="ez-pcs-acts">
          {!online && state !== 'lost' && big(<Power size={26} />, t('ez.pcs.turnOn'), () => onRun('wake', pc.id), 'is-main')}
          {online && big(<MessageSquare size={26} />, t('ez.pcs.message'), onMessage)}
          {online && rt.status?.pendingPower ? (
            big(<TimerOff size={26} />, t('ez.pcs.keepOn'), () => onRun('cancel-power', pc.id))
          ) : online ? (
            <>
              {big(<RotateCcw size={26} />, t('ez.pcs.restart'), () => setAsking('restart'))}
              {big(<PowerOff size={26} />, t('ez.pcs.turnOff'), () => setAsking('shutdown'), 'is-danger')}
              {big(<Moon size={26} />, t('ez.pcs.sleep'), () => setAsking('sleep'))}
            </>
          ) : null}
          {big(<CalendarClock size={26} />, t(booked.active ? 'ez.pcs.booking' : 'ez.pcs.book'), onReserve)}
          {big(<Wrench size={26} />, t(pc.serviceNote?.outOfService ? 'ez.pcs.repaired' : 'ez.pcs.broken'), onNote)}
        </div>
      </div>
    </Modal>
  );
}

/* ---------- a message to one PC ---------- */

const PHRASES: I18nKey[] = ['ez.pcs.say1', 'ez.pcs.say2', 'ez.pcs.say3'];

export function MessageDialog({ pc, online, onClose }: { pc: PcRecord; online: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const id = useId();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const message = text.trim().slice(0, MESSAGE_MAX);

  const send = async () => {
    if (!message || sending || !online) return;
    setSending(true);
    setError(null);
    try {
      const res = await api.diagNotify(pc.id, { title: t('app.name'), message, timeoutSec: MESSAGE_SEC });
      if (!res.ok) return setError(res.message);
      toast('ok', t('ez.pcs.msgSent', { id: pc.id }));
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      title={t('notify.title', { id: pc.id })}
      icon={<MessageSquare size={20} color="var(--accent-text)" />}
      onClose={onClose}
      footer={
        <div className="ez-pcs-foot">
          <button type="button" className="btn" disabled={sending} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!message || sending || !online} onClick={() => void send()}>
            {sending ? <LoaderCircle size={18} className="spin" /> : <Send size={18} />} {t('notify.send')}
          </button>
        </div>
      }
    >
      <div className="ez-stack">
        {!online && <EasyNote tone="warn">{t('ez.pcs.msgOff')}</EasyNote>}
        {error && (
          <EasyNote tone="warn">
            {t('ez.pcs.msgFail')} <span className="ez-small">{error}</span>
          </EasyNote>
        )}
        <div className="ez-text">
          <div className="ez-text-head">
            <label htmlFor={id}>{t('ez.pcs.msgLabel')}</label>
          </div>
          <textarea id={id} className="input ez-input" rows={3} autoFocus maxLength={MESSAGE_MAX} value={text} onChange={(e) => setText(e.target.value)} />
          <span className="ez-small">{t('ez.pcs.msgHelp', { n: MESSAGE_SEC })}</span>
        </div>
        <div className="ez-pcs-phrases" role="group" aria-label={t('ez.pcs.msgReady')}>
          <span>{t('ez.pcs.msgReady')}</span>
          {PHRASES.map((k) => (
            <button key={k} type="button" className="btn" onClick={() => setText(t(k))}>
              {t(k)}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/* ---------- what came of it ---------- */

/** Follows a command until every PC did it or clearly did not. */
export function RunResult({ run, runtimes, nowMs, onRetry, onClose }: { run: TrackedRun; runtimes: Record<number, PcRuntime>; nowMs: number; onRetry: (ids: number[]) => void; onClose: () => void }) {
  const { t } = useI18n();
  const nums = useNums();
  const text = BULK_TEXT[run.action as BulkAction];
  const { pcs, active } = trackedWave(run, runtimes, nowMs, { medianSec: null, samples: 0 });
  const done = pcs.filter((p) => p.step === 'done').map((p) => p.id);
  const wait = pcs.filter((p) => !isFinishedStep(p.step)).map((p) => p.id);
  const failed = pcs.filter((p) => p.step === 'error');
  const kinds = [...new Set(failed.map((p) => failKind(run, p, runtimes[p.id])))];
  return (
    <section className="ez-pcs-run" aria-live="polite">
      <div className="ez-pcs-run-rows">
        {wait.length > 0 && (
          <p>
            <LoaderCircle size={20} className="spin" aria-hidden="true" />
            <span>
              <strong>{t(text.going)}</strong> {nums(wait)}
            </span>
          </p>
        )}
        {done.length > 0 && (
          <p className="is-ok">
            <CircleCheck size={20} aria-hidden="true" />
            <span>
              <strong>{t(text.done)}</strong> {nums(done)}
            </span>
          </p>
        )}
        {kinds.map((kind) => {
          const mine = failed.filter((p) => failKind(run, p, runtimes[p.id]) === kind);
          const reasons = [...new Set(mine.map((p) => p.message).filter(Boolean))].join('; ');
          return (
            <p key={kind} className="is-bad">
              <CircleX size={20} aria-hidden="true" />
              <span>
                <strong>{t('ez.pcs.failed')}</strong> {nums(mine.map((p) => p.id))}. {t(FAIL_TEXT[kind])}
                {reasons && <span className="ez-small"> ({reasons})</span>}
              </span>
            </p>
          );
        })}
      </div>
      {failed.length > 0 && (
        <button type="button" className="btn" onClick={() => onRetry(failed.map((p) => p.id))}>
          <RotateCcw size={16} /> {t('ez.pcs.again')}
        </button>
      )}
      {!active && (
        <button type="button" className="btn" onClick={onClose}>
          {t('ez.pcs.gotIt')}
        </button>
      )}
    </section>
  );
}

/* ---------- the floor plan ---------- */

const PLAN_TONE: Record<EasyState, HallTone> = {
  free: 'free',
  busy: 'busy',
  reserved: 'violet',
  asleep: 'violet',
  maybe: 'warn',
  work: 'warn',
  starting: 'warn',
  leaving: 'warn',
  repair: 'err',
  lost: 'err',
  off: 'off',
};

/** The club's own floor plan with every PC in its colour. PCs the plan does not have yet stand under it as tiles. */
export function HallPlan({ list, onOpen }: { list: EasyPc[]; onOpen: (id: number) => void }) {
  const { t } = useI18n();
  const layout = useHallLayout();
  const looks: Record<number, HallPcLook> = {};
  for (const { pc, state, issues } of list) {
    looks[pc.id] = {
      tone: PLAN_TONE[state],
      dashed: state === 'off' || state === 'asleep',
      badge: issues.length > 0 ? '!' : undefined,
      badgeTone: 'err',
      title: `${t('common.pcNum', { id: pc.id })}: ${t(STATE_LOOK[state].word)}`,
    };
  }
  const placed = new Set((layout?.pcs ?? []).map((p) => p.id));
  const missing = layout ? list.filter((x) => !placed.has(x.pc.id)) : [];
  const legend = [...new Map(list.map((x) => [PLAN_TONE[x.state], { tone: PLAN_TONE[x.state], label: t(STATE_LOOK[x.state].word), dashed: x.state === 'off' || x.state === 'asleep' }])).values()];
  return (
    <div className="ez-pcs-plan">
      <HallMini
        looks={looks}
        layout={layout}
        maxHeight="62vh"
        onPick={(id) => {
          if (list.some((x) => x.pc.id === id)) onOpen(id);
        }}
      />
      <HallLegend items={legend} />
      {missing.length > 0 && (
        <div className="ez-pcs-grid">
          {missing.map((item) => (
            <PcTile key={item.pc.id} item={item} onOpen={() => onOpen(item.pc.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** A PC on the screen: its number, a picture and a word. */
export function PcTile({ item: { pc, state, issues }, onOpen }: { item: EasyPc; onOpen: () => void }) {
  const { t } = useI18n();
  const { icon: Icon, word } = STATE_LOOK[state];
  const alert = issues.length > 0;
  return (
    <button type="button" className={`ez-pcs-tile is-${state}`} aria-label={`${t('common.pcNum', { id: pc.id })}: ${t(word)}${alert ? `. ${t('ez.pcs.attention')}` : ''}`} onClick={onOpen}>
      <strong>{pc.id}</strong>
      <span>
        <Icon size={16} aria-hidden="true" /> {t(word)}
      </span>
      {alert && <BadgeAlert size={24} className="ez-pcs-alert" aria-hidden="true" />}
    </button>
  );
}
