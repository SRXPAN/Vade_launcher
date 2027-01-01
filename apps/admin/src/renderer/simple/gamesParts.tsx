/** Pieces of the simple "Games" tab: a game, a PC with its disks, the window before an install or a removal, and what came of it. */
import {
  CalendarClock,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock,
  Download,
  Gamepad2,
  HardDrive,
  Hourglass,
  LoaderCircle,
  PowerOff,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  Star,
  Trash2,
  TriangleAlert,
  Unplug,
  User,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { AlertSettings, DiskLevel, PcRecord } from '@vade/protocol';
import { localizeMessage } from '../../shared/l10n';
import { fmtBytes } from '../format';
import { useI18n, type I18nKey } from '../i18n';
import { Modal } from '../ui';
import { isOnline } from '../viz/gamesPlan';
import { freeAfterRemoval, isSoft, mayRemove, newJobs, pcDisks, pcObstacle, planPut, planRemove, type EasyDisk, type EasyGame, type FailKind, type GameJob, type GamesHall, type JobGroup, type JobKind, type NewJob, type PcPlan, type Why } from './gamesModel';
import { EasyNote } from './kit';

type Alerts = Pick<AlertSettings, 'diskWarnGb' | 'diskCritGb'>;

/** `word` stands before the numbers of PCs, `text` is about one PC. */
const WHY: Record<Why, { icon: LucideIcon; word: I18nKey; text: I18nKey }> = {
  busy: { icon: User, word: 'ez.pcs.busy', text: 'ez.games.busyText' },
  maybe: { icon: CircleHelp, word: 'ez.games.maybe', text: 'ez.pcs.warnMaybe' },
  reserved: { icon: CalendarClock, word: 'ez.pcs.reserved', text: 'ez.pcs.warnBooked' },
  work: { icon: Hourglass, word: 'ez.games.work', text: 'ez.games.workText' },
  queued: { icon: Clock, word: 'ez.games.queued', text: 'ez.games.queuedText' },
  space: { icon: HardDrive, word: 'ez.games.space', text: 'ez.games.spaceText' },
  silent: { icon: CircleHelp, word: 'ez.games.silent', text: 'ez.games.silentText' },
  noSteam: { icon: CircleHelp, word: 'ez.games.noSteam', text: 'ez.games.noSteamText' },
  off: { icon: PowerOff, word: 'ez.games.off', text: 'ez.games.offText' },
  club: { icon: Star, word: 'ez.games.club', text: 'ez.games.clubText' },
};
const WHY_ORDER = Object.keys(WHY) as Why[];

const FAIL_TEXT: Record<FailKind, I18nKey> = {
  login: 'ez.games.failLogin',
  notOurs: 'ez.games.failNotOurs',
  away: 'ez.games.failAway',
  partly: 'ez.games.failPartly',
  other: 'ez.games.failOther',
};

const KIND: Record<JobKind, { icon: LucideIcon; ask: I18nKey; will: I18nKey; go: I18nKey; run: I18nKey; done: I18nKey }> = {
  install: { icon: Download, ask: 'ez.games.askPut', will: 'ez.games.putWill', go: 'ez.games.putGo', run: 'ez.games.putRun', done: 'ez.games.putDone' },
  remove: { icon: Trash2, ask: 'pcui.space.deleteTitle', will: 'ez.games.delWill', go: 'ez.games.delGo', run: 'ez.games.delRun', done: 'ez.games.delDone' },
};

const LEVEL: Record<DiskLevel, { icon: LucideIcon; word: I18nKey }> = {
  crit: { icon: TriangleAlert, word: 'ez.games.diskCrit' },
  warn: { icon: HardDrive, word: 'ez.games.diskWarn' },
  ok: { icon: CircleCheck, word: 'ez.games.diskOk' },
};

/** "№1, №5" in the language of the interface. */
export function useNums() {
  const { t } = useI18n();
  return (ids: number[]) => ids.map((id) => t('ez.pcs.num', { id })).join(', ');
}

export function useGameName() {
  const { t } = useI18n();
  return (g: { name: string; appId: number }) => g.name || t('ez.games.noName', { id: g.appId });
}

/* ---------- games ---------- */

/** A club game: where it is missing, and the button that puts it there. */
export function ClubTile({ game, coming, onInstall }: { game: EasyGame; coming: number[]; onInstall: () => void }) {
  const { t } = useI18n();
  const nums = useNums();
  const name = useGameName()(game);
  const waiting = game.missing.filter((id) => !coming.includes(id));
  const Icon = game.missing.length ? TriangleAlert : CircleCheck;
  return (
    <li className={`ez-games-tile${game.missing.length ? ' is-missing' : ' is-all'}`}>
      <strong className="ez-games-name">{name}</strong>
      <span className="ez-games-where">
        <Icon size={20} aria-hidden="true" />
        <span>{game.installedOn.size === 0 ? t('ez.games.nowhere') : game.missing.length ? t('ez.games.missing', { list: nums(game.missing) }) : t('ez.games.everywhere')}</span>
      </span>
      {game.bytes > 0 && <span className="ez-small">{t('ez.games.takes', { size: fmtBytes(game.bytes) })}</span>}
      {coming.length > 0 && (
        <span className="ez-games-where">
          <Clock size={18} aria-hidden="true" /> {t('ez.games.queued')}: {nums(coming)}
        </span>
      )}
      {waiting.length > 0 && (
        <button type="button" className="btn primary" aria-label={`${t('ez.games.put')}: ${name}`} onClick={onInstall}>
          <Download size={18} /> {waiting.length === 1 ? t('ez.games.putOn', { id: waiting[0] }) : t('ez.games.put')}
        </button>
      )}
    </li>
  );
}

/** A game that is not in the club list: it only takes room, or the list is not complete. */
export function OtherRow({ game, removable, saving, onOurs, onRemove }: { game: EasyGame; removable: boolean; saving: boolean; onOurs: () => void; onRemove: () => void }) {
  const { t } = useI18n();
  const nums = useNums();
  const name = useGameName()(game);
  return (
    <li className="ez-games-row">
      <div>
        <strong className="ez-games-name">{name}</strong>
        <span className="ez-small">
          {t('ez.games.on', { list: nums([...game.installedOn.keys()].sort((a, b) => a - b)) })}
          {game.totalBytes > 0 && `. ${t('ez.games.takesAll', { size: fmtBytes(game.totalBytes) })}`}
        </span>
      </div>
      <button type="button" className="btn" disabled={saving} aria-label={`${t('ez.games.ours')}: ${name}`} onClick={onOurs}>
        <Star size={18} /> {t('ez.games.ours')}
      </button>
      {removable && (
        <button type="button" className="btn danger" aria-label={`${t('common.delete')}: ${name}`} onClick={onRemove}>
          <Trash2 size={18} /> {t('common.delete')}
        </button>
      )}
    </li>
  );
}

/* ---------- PCs ---------- */

export function DiskBar({ disk }: { disk: EasyDisk }) {
  const { t } = useI18n();
  const { icon: Icon, word } = LEVEL[disk.level];
  return (
    <span className={`ez-games-disk is-${disk.level}`}>
      <span className="ez-games-bar" aria-hidden="true">
        <i style={{ width: `${disk.usedPct}%` }} />
      </span>
      <span>
        <Icon size={18} aria-hidden="true" />{' '}
        <span>
          <strong>{t(word)}</strong> {t('ez.games.diskFree', { drive: disk.drive.replace(/:$/, ''), size: fmtBytes(disk.freeBytes) })}
        </span>
      </span>
    </span>
  );
}

/** A PC with its fullest game disk; opens its games. */
export function PcRow({ pc, hall, games, alerts, onOpen }: { pc: PcRecord; hall: GamesHall; games: EasyGame[]; alerts: Alerts; onOpen: () => void }) {
  const { t } = useI18n();
  const on = isOnline(hall.runtimes[pc.id]);
  const r = hall.byPc[pc.id];
  const disk = pcDisks(r, hall.runtimes[pc.id], alerts)[0];
  const lacks = games.filter((g) => g.missing.includes(pc.id)).length;
  return (
    <button type="button" className={`ez-games-pc${on ? '' : ' is-off'}`} disabled={!on} onClick={onOpen}>
      <strong>{t('common.pcNum', { id: pc.id })}</strong>
      {!on ? (
        <span className="ez-games-where">
          <PowerOff size={18} aria-hidden="true" /> {t('ez.games.pcOff')}
        </span>
      ) : (
        <>
          {disk && <DiskBar disk={disk} />}
          {r?.ok ? (
            <span className={`ez-games-where ${lacks ? 'is-bad' : 'is-ok'}`}>
              {lacks ? <TriangleAlert size={18} aria-hidden="true" /> : <CircleCheck size={18} aria-hidden="true" />} {lacks ? t('ez.games.lacks', { n: lacks }) : t('ez.games.lacksNone')}
            </span>
          ) : (
            <span className="ez-games-where">
              <Unplug size={18} aria-hidden="true" /> {t('ez.games.noList')}
            </span>
          )}
        </>
      )}
    </button>
  );
}

/** One PC: how full it is, what it lacks and what may go. */
export function PcGames({ pc, hall, games, alerts, onInstall, onRemove, onClose }: { pc: PcRecord; hall: GamesHall; games: EasyGame[]; alerts: Alerts; onInstall: (g: EasyGame) => void; onRemove: (g: EasyGame) => void; onClose: () => void }) {
  const { t } = useI18n();
  const nameOf = useGameName();
  const rt = hall.runtimes[pc.id];
  const answered = !!hall.byPc[pc.id]?.ok && isOnline(rt);
  const disks = pcDisks(hall.byPc[pc.id], rt, alerts);
  const state = pcObstacle(pc, rt, hall.tournaments, hall.nowMs);
  const sizeHere = (g: EasyGame) => g.installedOn.get(pc.id)?.sizeOnDiskBytes || 0;
  const here = games.filter((g) => g.installedOn.has(pc.id)).sort((a, b) => sizeHere(b) - sizeHere(a));
  const missing = games.filter((g) => g.missing.includes(pc.id));
  const extra = here.filter((g) => mayRemove(g.appId, hall.clubAppIds));
  const kept = here.filter((g) => !extra.includes(g));
  const full = disks.some((d) => d.level !== 'ok');

  /** A game with its button, or the words why there is none. */
  const row = (g: EasyGame, plan: PcPlan | undefined, button: ReactNode, size: number) => (
    <li key={g.appId} className="ez-games-row">
      <div>
        <strong className="ez-games-name">{nameOf(g)}</strong>
        <span className="ez-small">
          {size > 0 ? t('ez.games.takes', { size: fmtBytes(size) }) : t('gamesViz.sizeUnknown')}
          {plan?.why && !isSoft(plan.why) && plan.why !== state && `. ${t(WHY[plan.why].text)}`}
        </span>
      </div>
      {plan && (!plan.why || isSoft(plan.why)) && button}
    </li>
  );

  return (
    <Modal wide title={t('common.pcNum', { id: pc.id })} icon={<HardDrive size={20} color="var(--accent-text)" />} onClose={onClose}>
      <div className="ez-stack ez-games-win">
        {disks.map((d) => (
          <DiskBar key={d.drive} disk={d} />
        ))}
        {state && <EasyNote tone="warn">{t(WHY[state].text)}</EasyNote>}
        {!answered && state !== 'off' && <EasyNote tone="warn">{t('ez.games.silentText')}</EasyNote>}
        {answered && (
          <>
            {missing.length > 0 && (
              <section>
                <h4>{t('ez.games.pcMissing')}</h4>
                <ul className="ez-games-list">
                  {missing.map((g) =>
                    row(
                      g,
                      planPut(g, hall).find((p) => p.pcId === pc.id),
                      <button type="button" className="btn primary" aria-label={`${t('ez.games.putHere')}: ${nameOf(g)}`} onClick={() => onInstall(g)}>
                        <Download size={18} /> {t('ez.games.putHere')}
                      </button>,
                      g.bytes,
                    ),
                  )}
                </ul>
              </section>
            )}
            {extra.length > 0 ? (
              <section>
                <h4>{t('ez.games.pcExtra')}</h4>
                <ul className="ez-games-list">
                  {extra.map((g) =>
                    row(
                      g,
                      planRemove(g, hall).find((p) => p.pcId === pc.id),
                      <button type="button" className="btn danger" aria-label={`${t('common.delete')}: ${nameOf(g)}`} onClick={() => onRemove(g)}>
                        <Trash2 size={18} /> {t('common.delete')}
                      </button>,
                      sizeHere(g),
                    ),
                  )}
                </ul>
              </section>
            ) : (
              full && <EasyNote>{t(hall.clubAppIds.length ? 'ez.games.noExtra' : 'ez.games.noClubList')}</EasyNote>
            )}
            {kept.length > 0 && (
              <section>
                <h4>
                  <ShieldCheck size={18} aria-hidden="true" /> {t(hall.clubAppIds.length ? 'games.groupClub' : 'ez.games.pcAll')}
                </h4>
                <p className="ez-games-kept">{kept.map((g) => (sizeHere(g) > 0 ? `${nameOf(g)} (${fmtBytes(sizeHere(g))})` : nameOf(g))).join(', ')}</p>
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/* ---------- before an install or a removal ---------- */

export interface Ask {
  kind: JobKind;
  appId: number;
  /** PCs a person has already pointed at */
  preselect?: number[];
}

/** Says what will happen and on which PCs. Follows the hall while it is open: a PC a guest sits down at drops out. */
export function JobDialog({ kind, game, preselect, hall, onRun, onOpenPc, onClose }: { kind: JobKind; game: EasyGame; preselect?: number[]; hall: GamesHall; onRun: (jobs: NewJob[]) => void; onOpenPc: (id: number) => void; onClose: () => void }) {
  const { t } = useI18n();
  const nums = useNums();
  const name = useGameName()(game);
  const text = KIND[kind];
  const Icon = text.icon;
  const plans = kind === 'install' ? planPut(game, hall) : planRemove(game, hall);
  const pickable = plans.filter((p) => !p.why || isSoft(p.why));
  const [chosen, setChosen] = useState<number[]>(() => {
    if (preselect) return preselect;
    const sure = pickable.filter((p) => !p.why).map((p) => p.pcId);
    // Several PCs are never chosen for a removal by the program.
    return kind === 'install' || plans.length === 1 ? sure : [];
  });
  const picked = pickable.filter((p) => chosen.includes(p.pcId));
  const ids = picked.map((p) => p.pcId);
  const total = picked.reduce((sum, p) => sum + p.bytes, 0);
  const left = WHY_ORDER.map((why) => ({ why, ids: plans.filter((p) => p.why === why && !isSoft(why)).map((p) => p.pcId) })).filter((g) => g.ids.length > 0);
  const care = (why: Why) => nums(picked.filter((p) => p.why === why).map((p) => p.pcId));
  const one = picked.length === 1 ? game.installedOn.get(picked[0].pcId) : undefined;
  const after = kind === 'remove' && one ? freeAfterRemoval(one, hall.runtimes[picked[0].pcId]) : null;
  const allSure = pickable.filter((p) => !p.why).map((p) => p.pcId);

  return (
    <Modal
      wide
      title={t(text.ask, { name })}
      icon={<Icon size={20} color={kind === 'remove' ? 'var(--err)' : 'var(--accent-text)'} />}
      onClose={onClose}
      footer={
        <div className="ez-games-foot">
          <button type="button" className="btn" autoFocus onClick={onClose}>
            {t('ez.pcs.nothing')}
          </button>
          {pickable.length > 0 && (
            <button
              type="button"
              className={`btn ${kind === 'remove' ? 'danger solid' : 'primary'}`}
              disabled={picked.length === 0}
              onClick={() => {
                onClose();
                onRun(newJobs(kind, game, picked));
              }}
            >
              <Icon size={18} /> {t(text.go, { n: ids.length })}
            </button>
          )}
        </div>
      }
    >
      <div className="ez-stack ez-games-win">
        {pickable.length === 0 ? (
          <EasyNote>{t('ez.games.nobody')}</EasyNote>
        ) : (
          <>
            <p className="ez-games-big" aria-live="polite">
              {ids.length ? t(text.will, { list: nums(ids) }) : t('ez.pcs.pickSome')}
            </p>
            {kind === 'install' ? (
              <p className="ez-games-p">
                {game.bytes > 0 ? t('ez.games.putSize', { size: fmtBytes(game.bytes) }) : t('ez.games.putSizeUnknown')} {t('ez.games.putLong')}
              </p>
            ) : (
              ids.length > 0 && (
                <p className="ez-games-p">
                  {total > 0 ? t('ez.games.delFrees', { size: fmtBytes(total) }) : t('ez.games.delFreesUnknown')} {after !== null && t('ez.games.delAfter', { size: fmtBytes(after) })} {t('ez.games.delBack')}
                </p>
              )
            )}
            {pickable.length > 1 && (
              <div className="ez-games-pick-head">
                <span>{t('ez.pcs.pickHelp')}</span>
                {allSure.length > 1 && (
                  <button type="button" className="btn" onClick={() => setChosen(allSure.every((id) => ids.includes(id)) ? [] : allSure)}>
                    {t(allSure.every((id) => ids.includes(id)) ? 'ez.pcs.pickNone' : 'ez.pcs.pickAll')}
                  </button>
                )}
              </div>
            )}
            <div className="ez-games-pick" role="group" aria-label={t(text.ask, { name })}>
              {pickable.map((p) => {
                const on = ids.includes(p.pcId);
                const size = kind === 'remove' ? p.bytes : p.freeBytes;
                return (
                  <button key={p.pcId} type="button" aria-pressed={on} className={on ? 'is-on' : ''} onClick={() => setChosen(on ? ids.filter((x) => x !== p.pcId) : [...ids, p.pcId])}>
                    <span>
                      <strong>{t('ez.pcs.num', { id: p.pcId })}</strong> {on ? <CircleCheck size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
                    </span>
                    {p.why && <span className="ez-small is-warn">{t(WHY[p.why].word)}</span>}
                    {!!size && <span className="ez-small">{t(kind === 'remove' ? 'ez.games.takesHere' : 'ez.games.freeHere', { size: fmtBytes(size) })}</span>}
                  </button>
                );
              })}
            </div>
            {care('maybe') && (
              <EasyNote tone="warn">
                {care('maybe')}: {t('ez.pcs.warnMaybe')}
              </EasyNote>
            )}
            {care('reserved') && (
              <EasyNote tone="warn">
                {care('reserved')}: {t('ez.games.careBooked')}
              </EasyNote>
            )}
            <EasyNote>{t(kind === 'install' ? 'ez.games.putCare' : 'ez.games.delCare')}</EasyNote>
          </>
        )}
        {left.length > 0 && (
          <div className="ez-games-left">
            <strong>{t('ez.pcs.left')}</strong>
            {left.map(({ why, ids: skipped }) => {
              const { icon: LeftIcon, word } = WHY[why];
              return (
                <div key={why}>
                  <LeftIcon size={18} aria-hidden="true" />
                  <span>
                    {t(word)}: {nums(skipped)}
                  </span>
                  {why === 'space' &&
                    skipped.map((id) => (
                      <button key={id} type="button" className="btn" onClick={() => onOpenPc(id)}>
                        {t('ez.games.freeUp', { id })}
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------- what came of it ---------- */

const by = <K extends string>(jobs: GameJob[], key: (j: GameJob) => K) => [...new Set(jobs.map(key))].map((k) => ({ k, jobs: jobs.filter((j) => key(j) === k) }));

/** One game being put on or removed: who is done, who waits, who did not work and what to do about it. */
export function JobBox({ group, nowMs, canRetry, onRetry, onCancel, onClose }: { group: JobGroup; nowMs: number; canRetry: boolean; onRetry: (ids: number[]) => void; onCancel: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const nums = useNums();
  const { kind, run, wait, done, failed, skipped } = group;
  const text = KIND[kind];
  const pcs = (jobs: GameJob[]) => nums(jobs.map((j) => j.pcId));
  const line = (key: string, Icon: LucideIcon, title: string, rest: ReactNode, cls = '') => (
    <p key={key} className={cls}>
      <Icon size={20} className={Icon === LoaderCircle ? 'spin' : ''} aria-hidden="true" />
      <span>
        <strong>{title}</strong> {rest}
      </span>
    </p>
  );
  const minutes = Math.floor((nowMs - (run[0]?.startedAt ?? nowMs)) / 60_000);
  const again = [...failed, ...skipped.filter((j) => j.why !== 'club')].map((j) => j.pcId);
  return (
    <section className="ez-games-run" aria-live="polite">
      <div className="ez-games-run-rows">
        <h3>
          <Gamepad2 size={20} aria-hidden="true" /> {useGameName()(group)}
        </h3>
        {run.length > 0 && line('run', LoaderCircle, t(text.run), <>{pcs(run)}{minutes > 0 && ` (${t('ez.games.minutes', { n: minutes })})`}</>)}
        {wait.length > 0 && line('wait', Clock, t('ez.games.waiting'), pcs(wait))}
        {done.length > 0 && line('done', CircleCheck, t(text.done), pcs(done), 'is-ok')}
        {by(failed, (j) => j.fail ?? 'other').map(({ k, jobs }) => {
          const said = [...new Set(jobs.map((j) => localizeMessage(j.message ?? '')).filter(Boolean))].join('; ');
          return line(
            k,
            CircleX,
            t('ez.pcs.failed'),
            <>
              {pcs(jobs)}. {t(FAIL_TEXT[k])}
              {said && <span className="ez-small"> ({said})</span>}
            </>,
            'is-bad',
          );
        })}
        {by(skipped, (j) => j.why ?? 'busy').map(({ k, jobs }) => line(k, SkipForward, t('ez.games.skipped'), `${pcs(jobs)}. ${t(WHY[k].text)}`, 'is-warn'))}
        {run.length + wait.length > 0 && <span className="ez-small">{t('ez.games.keepOpen')}</span>}
      </div>
      {wait.length > 0 && (
        <button type="button" className="btn" onClick={onCancel}>
          {t('ez.games.cancelRest')}
        </button>
      )}
      {canRetry && again.length > 0 && run.length + wait.length === 0 && (
        <button type="button" className="btn" onClick={() => onRetry(again)}>
          <RotateCcw size={16} /> {t('ez.pcs.again')}
        </button>
      )}
      {run.length + wait.length === 0 && (
        <button type="button" className="btn" onClick={onClose}>
          {t('ez.pcs.gotIt')}
        </button>
      )}
    </section>
  );
}
