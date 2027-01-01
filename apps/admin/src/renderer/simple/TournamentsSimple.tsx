import { ArrowLeft, ArrowRight, LoaderCircle, RotateCcw, Shuffle, Trash2, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { jsonEqual, merge3, type PcRuntime, type Tournament } from '@vade/protocol';
import type { TvScreenStatus } from '../../shared/api';
import { api, errorText } from '../api';
import { useDraftGuard, useLeaveGuard } from '../draftGuard';
import { useI18n } from '../i18n';
import type { TournamentsView } from '../TournamentsView';
import { LoadFailed, useNow, useToast } from '../ui';
import { addPlayers, firstOpenStep, freshMatches, losesResults, newTournament, tvTargets, withMatches, withoutResult, withResult, type Step } from './tournamentsModel';
import { AskDialog, FinishDialog, GoStep, Home, NameStep, Path, PcsStep, PlayersStep, Results, StartDialog, type HallNow, type Typed } from './tournamentsParts';
import './tournaments.css';

const NO_RUNTIMES: Record<number, PcRuntime> = {};
const NOTHING_TYPED: Typed = { text: '', last: null };

/** A question on the screen. Ids, not copies: the answer is about the tournament as it is at that moment. */
type Ask = { kind: 'start' } | { kind: 'finish' | 'reset' | 'delete'; id: string } | { kind: 'fix'; id: string; matchId: string } | { kind: 'pairs'; go: () => void };

/** A tournament from the name to the winner, one step after another. */
export function TournamentsSimple({ pcs, runtimes = NO_RUNTIMES }: ComponentProps<typeof TournamentsView>) {
  const { t } = useI18n();
  const toast = useToast();
  const leave = useLeaveGuard();
  const nowMs = useNow(20_000).getTime();
  /** null until loaded */
  const [list, setList] = useState<Tournament[] | null>(null);
  const listRef = useRef<Tournament[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [screens, setScreens] = useState<TvScreenStatus[]>([]);
  /** The tournament on the screen; null = the list of all of them */
  const [openId, setOpenId] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [draft, setDraft] = useState<Tournament | null>(null);
  /** A new tournament as it was created: it is not stored before the first "Next" */
  const [blank, setBlank] = useState<Tournament | null>(null);
  const [typed, setTyped] = useState<Typed>(NOTHING_TYPED);
  const [scoreTyped, setScoreTyped] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  /** A new list from the main process: what is being typed here is kept. */
  const applyList = useCallback((items: Tournament[]) => {
    const before = listRef.current;
    listRef.current = items;
    setList(items);
    setDraft((cur) => {
      if (!cur) return cur;
      const fresh = items.find((x) => x.id === cur.id);
      const base = before.find((x) => x.id === cur.id);
      if (!fresh) return base ? null : cur;
      return structuredClone(base ? merge3(base, cur, fresh) : fresh);
    });
  }, []);

  const load = useCallback(() => {
    setError(null);
    api
      .listTournaments()
      .then((items) => {
        applyList(items);
        // In the middle of a tournament the results are what people come for.
        const active = items.find((x) => x.status === 'active');
        if (active) setOpenId(active.id);
      })
      .catch((e) => setError(errorText(e)));
  }, [applyList]);

  useEffect(() => {
    load();
    void api.listTvScreens(false).then((res) => setScreens(res.screens)).catch(() => undefined);
    const offList = api.onTournamentsChanged(applyList);
    const offTv = api.onTvScreens(setScreens);
    return () => {
      offList();
      offTv();
    };
  }, [load, applyList]);

  const saved = openId === null ? undefined : list?.find((x) => x.id === openId);
  const preparing = draft !== null && draft.id === openId && (!saved || saved.status === 'draft');
  const base = saved ?? blank;
  const changed = preparing && base !== null && !jsonEqual(draft, base);
  const dirty = changed || (preparing && typed.text.trim() !== '');

  /** One command at a time; the list on the screen is the one the main process answered with. */
  const run = async <R extends { ok: boolean; tournaments: Tournament[]; error?: string }>(command: () => Promise<R>): Promise<R | null> => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await command();
      applyList(res.tournaments);
      if (res.ok) return res;
      toast('error', res.error || t('common.saveFailed'));
      return null;
    } catch (e) {
      toast('error', errorText(e));
      return null;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  /** The name still in the input counts as a player. null = it cannot be added, and the screen says why. */
  const withTyped = (): Tournament | null => {
    if (!draft || !typed.text.trim()) return draft;
    const res = addPlayers(draft.participants, typed.text);
    const refused = [...res.twice, ...res.bad, ...res.noRoom];
    setTyped({ text: refused.join(', '), last: res });
    const next = { ...draft, participants: res.players };
    setDraft(next);
    return refused.length > 0 ? null : next;
  };

  const store = (then?: () => void) => {
    const now = withTyped();
    if (!now || !now.name.trim()) return;
    if (saved && jsonEqual(now, saved)) return then?.();
    const next = withMatches(now, saved);
    const go = async () => {
      const res = await run(() => api.saveTournament(next));
      if (!res?.tournament) return;
      setDraft(structuredClone(res.tournament));
      then?.();
    };
    if (saved && losesResults(saved, next)) setAsk({ kind: 'pairs', go: () => void go() });
    else void go();
  };
  useDraftGuard(dirty || scoreTyped, dirty && draft?.name.trim() ? () => store() : undefined);

  const toStep = (next: Step) => {
    setAsk(null);
    store(() => {
      setTyped(NOTHING_TYPED);
      setStep(next);
    });
  };

  const show = (x: Tournament | null) => {
    setOpenId(x?.id ?? null);
    setTyped(NOTHING_TYPED);
    setBlank(null);
    setDraft(x?.status === 'draft' ? structuredClone(x) : null);
    if (x) setStep(firstOpenStep(x));
  };
  const home = () => leave(() => show(null));

  const create = () => {
    const fresh = newTournament(t('trn.defaultName'), listRef.current, Date.now());
    show(fresh);
    setBlank(fresh);
    setStep(1);
  };

  const start = async () => {
    if (!draft) return;
    const next = withMatches(draft, saved);
    // The TVs named in the question, also when "all of them" was never touched.
    const ready = { ...next, screenIds: tvTargets(next, screens).map((x) => x.id) };
    const res = await run(async () => {
      const kept = await api.saveTournament(ready);
      return kept.ok ? api.startTournament(ready.id) : kept;
    });
    if (res) toast('ok', t('ez.tournaments.started'));
  };

  const finish = async (id: string) => {
    if (await run(() => api.finishTournament(id))) toast('ok', t('ez.tournaments.finished'));
  };

  const remove = async (id: string) => {
    const res = await run(async () => ({ ok: true, tournaments: await api.deleteTournament(id) }));
    if (res && openId === id) show(null);
  };

  /** Results are written into the stored tournament at once: the TVs show them. */
  const change = async (id: string, edit: (x: Tournament) => Partial<Tournament>): Promise<boolean> => {
    const now = listRef.current.find((x) => x.id === id);
    if (!now) return false;
    return (await run(() => api.saveTournament({ ...now, ...edit(now) }))) !== null;
  };
  const undo = (id: string, matchId: string) => void change(id, (x) => ({ matches: withoutResult(x, matchId) }));

  if (!list) return error ? <LoadFailed error={error} onRetry={load} /> : <div className="loading">{t('app.loading')}</div>;

  const hall: HallNow = { pcs, runtimes, screens, list, nowMs };
  const edit = (patch: Partial<Tournament>) => setDraft((cur) => cur && { ...cur, ...patch });
  const asked = ask && 'id' in ask ? list.find((x) => x.id === ask.id) : undefined;
  const fixing = ask?.kind === 'fix' ? asked?.matches.find((m) => m.id === ask.matchId) : undefined;
  const close = () => setAsk(null);
  const opened = preparing || (saved && saved.status !== 'draft');

  return (
    <div className="page ez-stack ez-tournaments">
      {!opened ? (
        <Home list={list} nowMs={nowMs} busy={busy} onNew={create} onOpen={show} onDelete={(x) => setAsk({ kind: 'delete', id: x.id })} />
      ) : (
        <div className="ez-tournaments-top">
          <button type="button" className="btn" onClick={home}>
            <ArrowLeft size={18} /> {t('ez.tournaments.all')}
          </button>
          <h2>{(preparing ? draft.name : saved?.name)?.trim() || t('trn.createBtn')}</h2>
          {preparing && saved && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => setAsk({ kind: 'delete', id: saved.id })}>
              <Trash2 size={18} /> {t('trn.deleteBtn')}
            </button>
          )}
        </div>
      )}

      {preparing && (
        <>
          <Path now={step} ready={(n) => (n === 1 ? !!saved && !!draft.name.trim() : n === 2 ? draft.participants.length >= 2 : n === 3 && draft.pcIds.length > 0)} onGo={toStep} />
          {step === 1 && <NameStep draft={draft} edit={edit} list={list} nowMs={nowMs} />}
          {step === 2 && (
            <PlayersStep
              draft={draft}
              edit={edit}
              typed={typed}
              setTyped={setTyped}
              onAdd={(text) => {
                const last = addPlayers(draft.participants, text);
                edit({ participants: last.players });
                setTyped({ text: '', last });
              }}
            />
          )}
          {step === 3 && <PcsStep draft={draft} edit={edit} hall={hall} />}
          {step === 4 && <GoStep draft={withMatches(draft, saved)} edit={edit} hall={hall} busy={busy} onStep={toStep} onStart={() => setAsk({ kind: 'start' })} onOpenOther={(x) => leave(() => show(x))} />}
          <div className="ez-tournaments-nav">
            {step > 1 && (
              <button type="button" className="btn" disabled={busy} onClick={() => toStep((step - 1) as Step)}>
                <ArrowLeft size={20} /> {t('ez.tournaments.back')}
              </button>
            )}
            {step < 4 && (
              <button type="button" className="btn primary" disabled={busy || !draft.name.trim() || (step === 2 && draft.participants.length < 2 && !typed.text.trim())} onClick={() => toStep((step + 1) as Step)}>
                {busy && <LoaderCircle size={20} className="spin" />} {t('ez.tournaments.next')} <ArrowRight size={20} />
              </button>
            )}
          </div>
          <p className="ez-small">{saved && !dirty ? t('ez.tournaments.isSaved') : t('ez.tournaments.willSave')}</p>
        </>
      )}

      {saved && saved.status !== 'draft' && (
        <>
          {saved.status === 'active' && <Path now={5} ready={(n) => n < 5} />}
          <Results
            key={saved.id}
            trn={saved}
            hall={hall}
            busy={busy}
            leave={leave}
            onTyped={setScoreTyped}
            onResult={(m, outcome, score) => change(saved.id, (x) => ({ matches: withResult(x, m.id, outcome, score) }))}
            onUndo={(m) => undo(saved.id, m.id)}
            onFix={(m) => setAsk({ kind: 'fix', id: saved.id, matchId: m.id })}
            onMakePairs={() => void change(saved.id, (x) => ({ matches: freshMatches(x) }))}
            onReset={() => setAsk({ kind: 'reset', id: saved.id })}
            onFinish={() => setAsk({ kind: 'finish', id: saved.id })}
          />
        </>
      )}
      <p className="ez-small">{t('ez.tournaments.more', { full: t('ez.modeFull') })}</p>

      {ask?.kind === 'start' && preparing && <StartDialog draft={draft} hall={hall} busy={busy} onYes={() => void start()} onClose={close} />}
      {ask?.kind === 'finish' && asked && <FinishDialog trn={asked} hall={hall} busy={busy} onYes={() => void finish(asked.id)} onClose={close} />}
      {ask?.kind === 'delete' && asked && (
        <AskDialog title={t('trn.deleteConfirmTitle', { name: asked.name })} icon={Trash2} yes={t('trn.deleteBtn')} danger disabled={busy} onYes={() => void remove(asked.id)} onClose={close}>
          <p className="ez-tournaments-big">{t(asked.status === 'active' ? 'trn.deleteConfirmActive' : 'trn.deleteConfirmText')}</p>
        </AskDialog>
      )}
      {ask?.kind === 'reset' && asked && (
        <AskDialog title={t('ez.tournaments.askReset')} icon={RotateCcw} yes={t('ez.tournaments.yesReset')} danger disabled={busy} onYes={() => void change(asked.id, (x) => ({ matches: freshMatches(x) }))} onClose={close}>
          <p className="ez-tournaments-big">{t('ez.tournaments.resetText')}</p>
        </AskDialog>
      )}
      {ask?.kind === 'fix' && asked && fixing && (
        <AskDialog title={t('ez.tournaments.askFix')} icon={Undo2} yes={t('ez.tournaments.yesFix')} disabled={busy} onYes={() => undo(asked.id, fixing.id)} onClose={close}>
          <p className="ez-tournaments-big">{t('ez.tournaments.fixText', { a: fixing.teamA, b: fixing.teamB })}</p>
        </AskDialog>
      )}
      {ask?.kind === 'pairs' && (
        <AskDialog title={t('ez.tournaments.askPairs')} icon={Shuffle} yes={t('ez.tournaments.yesPairs')} danger disabled={busy} onYes={ask.go} onClose={close}>
          <p className="ez-tournaments-big">{t('ez.tournaments.pairsText')}</p>
        </AskDialog>
      )}
    </div>
  );
}
