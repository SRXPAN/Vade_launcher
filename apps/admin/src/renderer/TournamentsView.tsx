import { Play, Plus, Save, Square, Trash2, Trophy } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  advanceBracketMatch,
  BYE_PARTICIPANT,
  computeTournamentStandings,
  generateSingleEliminationBracket,
  generateTableMatches,
  jsonEqual,
  merge3,
  type AppSettings,
  type PcRecord,
  type PcRuntime,
  type Tournament,
  type TournamentFormat,
  type TournamentMatchStatus,
  type TournamentStatus,
} from '@vade/protocol';
import type { TvScreenStatus } from '../shared/api';
import { api, errorText } from './api';
import { useDraftGuard, useLeaveGuard } from './draftGuard';
import { useI18n } from './i18n';
import { ConfirmDialog, EmptyState, PageHead, Segmented, useToast } from './ui';
import { TournamentsViz } from './viz/TournamentsViz';

export interface TournamentsViewProps {
  pcs: PcRecord[];
  settings: AppSettings;
  /** Live agent state (occupancy) for the hall preview */
  runtimes?: Record<number, PcRuntime>;
}

const NO_RUNTIMES: Record<number, PcRuntime> = {};

const STATUS_KEY: Record<TournamentStatus, string> = {
  draft: 'trn.status.draft',
  active: 'trn.status.active',
  finished: 'trn.status.finished',
};

const MATCH_STATUS_KEY: Record<TournamentMatchStatus, string> = {
  pending: 'trn.matchStatus.pending',
  live: 'trn.matchStatus.live',
  done: 'trn.matchStatus.done',
};

function toLocalInput(iso: string): string {
  const ms = Date.parse(iso);
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const parseParticipants = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 16);

/** One team per line. Keeps what is being typed (an empty new line, a trailing space), reports the cleaned list. */
function ParticipantsInput({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [text, setText] = useState(() => value.join('\n'));
  const shown = jsonEqual(parseParticipants(text), value) ? text : value.join('\n');
  return (
    <textarea
      className="input"
      rows={4}
      value={shown}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseParticipants(e.target.value));
      }}
    />
  );
}

export function TournamentsView({ pcs, runtimes = NO_RUNTIMES }: TournamentsViewProps) {
  const { t } = useI18n();
  const tr = (k: string, p?: Record<string, string | number>) => t(k as never, p);
  const toast = useToast();

  const [list, setList] = useState<Tournament[]>([]);
  const listRef = useRef<Tournament[]>([]);
  const leave = useLeaveGuard();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Tournament | null>(null);
  const [screens, setScreens] = useState<TvScreenStatus[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api
      .listTournaments()
      .then((items) => {
        listRef.current = items;
        setList(items);
        if (items[0]) {
          setSelectedId(items[0].id);
          setDraft(structuredClone(items[0]));
        }
      })
      .catch((e) => toast('error', errorText(e)));
    void api.listTvScreens(false).then((res) => setScreens(res.screens)).catch(() => undefined);
    return api.onTournamentsChanged(applyList);
  }, []);

  const saved = draft ? list.find((x) => x.id === draft.id) : undefined;
  const dirty = Boolean(draft && saved && !jsonEqual(draft, saved));
  useDraftGuard(dirty, () => draft && void persistDraft(draft));

  /** A new list from the main process: a reminder or a score may have changed the open one, typed edits are kept. */
  function applyList(items: Tournament[]) {
    const before = listRef.current;
    listRef.current = items;
    setList(items);
    setDraft((cur) => {
      if (!cur) return items[0] ? structuredClone(items[0]) : null;
      const fresh = items.find((x) => x.id === cur.id);
      const base = before.find((x) => x.id === cur.id);
      if (!fresh) return cur;
      return structuredClone(base ? merge3(base, cur, fresh) : fresh);
    });
  }

  const selectTournament = (tItem: Tournament) => {
    setSelectedId(tItem.id);
    setDraft(structuredClone(tItem));
  };

  const createTournament = async () => {
    const nowIso = new Date().toISOString();
    const startIso = new Date(Date.now() + 30 * 60_000).toISOString();
    const participants = ['Team 1', 'Team 2', 'Team 3', 'Team 4'];
    const pcIds = pcs.slice(0, 4).map((p) => p.id);
    const fresh: Tournament = {
      id: `trn-${Date.now().toString(36)}`,
      name: tr('trn.defaultName'),
      game: 'CS2',
      startAt: startIso,
      pcIds,
      participants,
      format: 'single_elimination',
      matches: generateSingleEliminationBracket(participants, pcIds),
      status: 'draft',
      screenIds: screens.slice(0, 1).map((s) => s.id),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    try {
      const res = await api.saveTournament(fresh);
      if (res.ok && res.tournament) {
        applyList(res.tournaments);
        selectTournament(res.tournament);
        toast('ok', tr('trn.savedToast'));
      } else toast('error', res.error || tr('common.saveFailed'));
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const persistDraft = async (next: Tournament, quiet = false) => {
    setDraft(next);
    try {
      const res = await api.saveTournament(next);
      if (res.ok && res.tournament) {
        listRef.current = res.tournaments;
        setList(res.tournaments);
        setDraft(structuredClone(res.tournament));
        if (!quiet) toast('ok', tr('trn.savedToast'));
      } else toast('error', res.error || tr('common.saveFailed'));
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const generateMatches = () => {
    if (!draft) return;
    const matches =
      draft.format === 'table'
        ? generateTableMatches(draft.participants, draft.pcIds)
        : generateSingleEliminationBracket(draft.participants, draft.pcIds);
    void persistDraft({ ...draft, matches });
  };

  const handleStart = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const kept = await api.saveTournament(draft);
      const res = kept.ok ? await api.startTournament(draft.id) : kept;
      if (!res.ok) {
        toast('error', res.error || tr('common.saveFailed'));
        return;
      }
      listRef.current = res.tournaments;
      setList(res.tournaments);
      const updated = res.tournaments.find((x) => x.id === draft.id);
      if (updated) setDraft(structuredClone(updated));
      toast('ok', tr('trn.startedToast'));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleFinish = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const res = await api.finishTournament(draft.id);
      if (!res.ok) {
        toast('error', res.error || tr('common.saveFailed'));
        return;
      }
      listRef.current = res.tournaments;
      setList(res.tournaments);
      const updated = res.tournaments.find((x) => x.id === draft.id);
      if (updated) setDraft(structuredClone(updated));
      toast('ok', tr('trn.finishedToast'));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const nextList = await api.deleteTournament(id);
      listRef.current = nextList;
      setList(nextList);
      if (selectedId === id) {
        setSelectedId(nextList[0]?.id ?? null);
        setDraft(nextList[0] ? structuredClone(nextList[0]) : null);
      }
    } catch (e) {
      toast('error', errorText(e));
    }
  };

  const standings = useMemo(
    () => (draft && draft.format === 'table' ? computeTournamentStandings(draft.participants, draft.matches) : []),
    [draft],
  );

  const groupedMatches = useMemo(() => {
    if (!draft) return [];
    const byRound = new Map<number, typeof draft.matches>();
    for (const m of draft.matches) {
      const arr = byRound.get(m.round) ?? [];
      arr.push(m);
      byRound.set(m.round, arr);
    }
    return [...byRound.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([round, matches]) => ({ round, matches: matches.sort((a, b) => a.slot - b.slot) }));
  }, [draft]);

  return (
    <div className="page">
      <PageHead hint={tr('trn.subtitle')}>
        <button type="button" className="btn small primary" onClick={() => leave(() => void createTournament())}>
          <Plus size={13} />
          {tr('trn.createBtn')}
        </button>
      </PageHead>

      {list.length === 0 && !draft ? (
        <EmptyState icon={<Trophy size={24} />}>{tr('trn.emptyList')}</EmptyState>
      ) : (
        <div className="trn-layout">
          <aside className="trn-sidebar">
            {list.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`trn-list-item ${draft?.id === item.id ? 'is-selected' : ''}`}
                onClick={() => item.id !== draft?.id && leave(() => selectTournament(item))}
              >
                <div className="trn-list-item__top">
                  <strong>{item.name}</strong>
                  <span className={`pill trn-pill--${item.status}`}>{tr(STATUS_KEY[item.status])}</span>
                </div>
                <div className="dim" style={{ fontSize: 12 }}>
                  {item.game || '—'} · {item.participants.length} · PC: {item.pcIds.length}
                </div>
              </button>
            ))}
          </aside>

          {draft && (
            <div className="trn-main">
              {draft.status === 'active' && (
                <div className="announce-active-banner" style={{ marginBottom: 12 }}>
                  <span>
                    {tr('trn.activeInfo', {
                      pcs: draft.pcIds.length,
                      notified: draft.notifiedT10 ? tr('trn.notifiedYes') : tr('trn.notifiedPending'),
                    })}
                  </span>
                </div>
              )}

              <section className="section">
                <div className="form-grid">
                  <div className="field">
                    <label>{tr('trn.nameLabel')}</label>
                    <input
                      className="input"
                      maxLength={100}
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>{tr('trn.gameLabel')}</label>
                    <input
                      className="input"
                      maxLength={80}
                      value={draft.game}
                      onChange={(e) => setDraft({ ...draft, game: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>{tr('trn.startAtLabel')}</label>
                    <input
                      type="datetime-local"
                      className="input"
                      value={toLocalInput(draft.startAt)}
                      onChange={(e) => {
                        const ms = Date.parse(e.target.value);
                        if (Number.isFinite(ms)) setDraft({ ...draft, startAt: new Date(ms).toISOString() });
                      }}
                    />
                  </div>
                  <div className="field">
                    <label>{tr('trn.formatLabel')}</label>
                    <Segmented<TournamentFormat>
                      value={draft.format}
                      options={[
                        { value: 'single_elimination', label: tr('trn.format.single_elimination') },
                        { value: 'table', label: tr('trn.format.table') },
                      ]}
                      onChange={(fmt) => setDraft({ ...draft, format: fmt })}
                    />
                  </div>
                </div>

                <div className="field" style={{ marginTop: 10 }}>
                  <label>{tr('trn.participantsLabel')}</label>
                  <ParticipantsInput key={draft.id} value={draft.participants} onChange={(participants) => setDraft({ ...draft, participants })} />
                </div>

                <div className="field" style={{ marginTop: 10 }}>
                  <label>{tr('trn.pcsLabel', { count: draft.pcIds.length })}</label>
                  <div className="trn-chip-grid">
                    {pcs.map((pc) => {
                      const on = draft.pcIds.includes(pc.id);
                      return (
                        <button
                          key={pc.id}
                          type="button"
                          className={`btn small ${on ? 'primary' : ''}`}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              pcIds: on ? draft.pcIds.filter((x) => x !== pc.id) : [...draft.pcIds, pc.id].sort((a, b) => a - b),
                            })
                          }
                        >
                          PC {pc.id}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="field" style={{ marginTop: 10 }}>
                  <label>{tr('trn.screensLabel', { count: draft.screenIds.length })}</label>
                  <div className="trn-chip-grid">
                    {(screens.length > 0 ? screens : [{ id: 'default', name: 'default' }]).map((scr) => {
                      const on = draft.screenIds.includes(scr.id);
                      return (
                        <button
                          key={scr.id}
                          type="button"
                          className={`btn small ${on ? 'primary' : ''}`}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              screenIds: on ? draft.screenIds.filter((x) => x !== scr.id) : [...draft.screenIds, scr.id],
                            })
                          }
                        >
                          {scr.name ? `${scr.name} (${scr.id})` : scr.id}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                  <button type="button" className="btn" onClick={generateMatches}>
                    {tr('trn.generateMatchesBtn')}
                  </button>
                  <button type="button" className="btn" onClick={() => void persistDraft(draft)}>
                    <Save size={14} />
                    {tr('trn.saveBtn')}
                  </button>
                  <span className="spacer" />
                  {draft.status !== 'active' ? (
                    <button type="button" className="btn primary" disabled={busy} onClick={() => void handleStart()}>
                      <Play size={14} />
                      {tr('trn.startBtn')}
                    </button>
                  ) : (
                    <button type="button" className="btn danger" disabled={busy} onClick={() => void handleFinish()}>
                      <Square size={14} />
                      {tr('trn.finishBtn')}
                    </button>
                  )}
                  <button type="button" className="btn danger ghost" onClick={() => setConfirmDelete(true)}>
                    <Trash2 size={14} />
                    {tr('trn.deleteBtn')}
                  </button>
                </div>
              </section>

              {confirmDelete && (
                <ConfirmDialog
                  danger
                  title={tr('trn.deleteConfirmTitle', { name: draft.name })}
                  text={tr(draft.status === 'active' ? 'trn.deleteConfirmActive' : 'trn.deleteConfirmText')}
                  confirmLabel={tr('trn.deleteBtn')}
                  onConfirm={() => void handleDelete(draft.id)}
                  onClose={() => setConfirmDelete(false)}
                />
              )}

              <TournamentsViz
                key={draft.id}
                tournament={draft}
                tournaments={list}
                pcs={pcs}
                runtimes={runtimes}
                screens={screens}
                busy={busy}
                onReserve={() => void handleStart()}
                onFinish={() => void handleFinish()}
              />

              {draft.format === 'table' && standings.length > 0 && (
                <section className="section">
                  <h2>{tr('trn.standingsTitle')}</h2>
                  <table className="trn-standings-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Team</th>
                        <th>P</th>
                        <th>W</th>
                        <th>D</th>
                        <th>L</th>
                        <th>Pts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {standings.map((row, idx) => (
                        <tr key={row.participant}>
                          <td>{idx + 1}</td>
                          <td>{row.participant}</td>
                          <td>{row.played}</td>
                          <td>{row.wins}</td>
                          <td>{row.draws}</td>
                          <td>{row.losses}</td>
                          <td>
                            <strong>{row.points}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}

              <section className="section">
                <h2>{tr('trn.matchesTitle', { count: draft.matches.length })}</h2>
                {groupedMatches.map(({ round, matches }) => (
                  <div key={round} className="trn-round-block">
                    <h3>{tr('trn.roundLabel', { round })}</h3>
                    <div className="trn-match-grid">
                      {matches.map((m) => {
                        const hasRealTeams =
                          Boolean(m.teamA && m.teamB && m.teamA !== BYE_PARTICIPANT && m.teamB !== BYE_PARTICIPANT);
                        return (
                          <div key={m.id} className={`trn-match-card trn-match-card--${m.status}`}>
                            <div className="trn-match-card__head">
                              <code className="mono dim">{m.id}</code>
                              <select
                                className="input"
                                style={{ width: 120, padding: '3px 6px', fontSize: 12 }}
                                value={m.status}
                                onChange={(e) => {
                                  const nextStatus = e.target.value as TournamentStatus | TournamentMatchStatus;
                                  const nextMatches =
                                    draft.format === 'single_elimination'
                                      ? advanceBracketMatch(draft.matches, m.id, {
                                          status: nextStatus as TournamentMatchStatus,
                                        })
                                      : draft.matches.map((x) =>
                                          x.id === m.id ? { ...x, status: nextStatus as TournamentMatchStatus } : x,
                                        );
                                  void persistDraft({ ...draft, matches: nextMatches }, true);
                                }}
                              >
                                {(['pending', 'live', 'done'] as const).map((st) => (
                                  <option key={st} value={st}>
                                    {tr(MATCH_STATUS_KEY[st])}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="trn-match-row">
                              <span className={m.winner === m.teamA && m.teamA ? 'trn-win' : ''}>{m.teamA || '—'}</span>
                              <input
                                type="number"
                                className="input"
                                style={{ width: 64 }}
                                value={m.scoreA ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? undefined : Math.max(0, Number(e.target.value));
                                  const nextMatches = advanceBracketMatch(draft.matches, m.id, { scoreA: val });
                                  void persistDraft({ ...draft, matches: nextMatches }, true);
                                }}
                              />
                            </div>
                            <div className="trn-match-row">
                              <span className={m.winner === m.teamB && m.teamB ? 'trn-win' : ''}>{m.teamB || '—'}</span>
                              <input
                                type="number"
                                className="input"
                                style={{ width: 64 }}
                                value={m.scoreB ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? undefined : Math.max(0, Number(e.target.value));
                                  const nextMatches = advanceBracketMatch(draft.matches, m.id, { scoreB: val });
                                  void persistDraft({ ...draft, matches: nextMatches }, true);
                                }}
                              />
                            </div>
                            {hasRealTeams && (
                              <div className="trn-match-actions">
                                <button
                                  type="button"
                                  className="btn small"
                                  onClick={() => {
                                    const nextMatches = advanceBracketMatch(draft.matches, m.id, {
                                      winner: m.teamA,
                                      status: 'done',
                                    });
                                    void persistDraft({ ...draft, matches: nextMatches }, true);
                                  }}
                                >
                                  {tr('trn.matchWinA')}
                                </button>
                                <button
                                  type="button"
                                  className="btn small"
                                  onClick={() => {
                                    const nextMatches = advanceBracketMatch(draft.matches, m.id, {
                                      winner: m.teamB,
                                      status: 'done',
                                    });
                                    void persistDraft({ ...draft, matches: nextMatches }, true);
                                  }}
                                >
                                  {tr('trn.matchWinB')}
                                </button>
                              </div>
                            )}
                            <div className="trn-match-pcs">
                              <span className="dim">{tr('trn.matchPcsLabel')}:</span>
                              <input
                                className="input mono"
                                style={{ flex: 1, padding: '3px 6px', fontSize: 12 }}
                                placeholder="1, 2"
                                value={(m.pcIds ?? []).join(', ')}
                                onChange={(e) => {
                                  const parsed = e.target.value
                                    .split(/[\s,;]+/)
                                    .map(Number)
                                    .filter((n) => Number.isInteger(n) && n > 0);
                                  const nextMatches = advanceBracketMatch(draft.matches, m.id, { pcIds: parsed });
                                  void persistDraft({ ...draft, matches: nextMatches }, true);
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
