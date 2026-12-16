import {
  BYE_PARTICIPANT,
  computeTournamentStandings,
  findNextTournamentMatch,
  resolveBracketSize,
} from '../../../protocol/src/tournament';
import type { PublicTournament, TournamentMatch } from '../../../protocol/src/types';
import { hudOf } from './hud';
import { parseUpdatedDate } from './mediaHelpers';
import type { KioskRenderState, KioskSceneModule } from './types';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function roundTitle(round: number, roundsTotal: number, state: KioskRenderState): string {
  const remaining = roundsTotal - round;
  if (remaining === 0) return state.i18n.ui('availability.scenes.tournamentFinal');
  if (remaining === 1) return state.i18n.ui('availability.scenes.tournamentSemifinal');
  if (remaining === 2) return state.i18n.ui('availability.scenes.tournamentQuarterfinal');
  if (remaining === 3) return state.i18n.ui('availability.scenes.tournamentRoundOf16');
  return state.i18n.ui('availability.scenes.tournamentRound', { n: round });
}

function displayTeam(name: string, state: KioskRenderState): string {
  if (!name) return state.i18n.ui('availability.scenes.tournamentTbd');
  if (name === BYE_PARTICIPANT) return 'BYE';
  return name;
}

function renderMatchCard(m: TournamentMatch, state: KioskRenderState): HTMLElement {
  const card = el(
    'div',
    `tv-trn-match${m.status === 'live' ? ' tv-trn-match--live' : ''}${m.status === 'done' ? ' tv-trn-match--done' : ''}`,
  );
  card.dataset.matchId = m.id;

  const meta = el('div', 'tv-trn-match__meta');
  if (m.status === 'live') {
    meta.appendChild(el('span', 'tv-trn-match__live', state.i18n.ui('availability.scenes.tournamentLiveBadge')));
  }
  if (m.pcIds && m.pcIds.length > 0) {
    meta.appendChild(el('span', 'tv-trn-match__pcs', `PC ${m.pcIds.join(', ')}`));
  }
  if (meta.childElementCount > 0) card.appendChild(meta);

  const mkRow = (team: string, score: number | undefined, isWin: boolean): HTMLElement => {
    const row = el('div', `tv-trn-team${isWin ? ' tv-trn-team--win' : ''}${team === BYE_PARTICIPANT ? ' tv-trn-team--bye' : ''}`);
    row.appendChild(el('span', 'tv-trn-team__name', displayTeam(team, state)));
    row.appendChild(el('span', 'tv-trn-team__score', score !== undefined ? String(score) : '–'));
    return row;
  };

  card.appendChild(mkRow(m.teamA, m.scoreA, Boolean(m.winner && m.winner === m.teamA)));
  card.appendChild(mkRow(m.teamB, m.scoreB, Boolean(m.winner && m.winner === m.teamB)));
  return card;
}

function renderBracket(t: PublicTournament, state: KioskRenderState): HTMLElement {
  const rounds = new Map<number, TournamentMatch[]>();
  let maxRound = 0;
  for (const m of t.matches) {
    const r = Math.max(1, Number(m.round) || 1);
    if (r > maxRound) maxRound = r;
    const list = rounds.get(r) ?? [];
    list.push(m);
    rounds.set(r, list);
  }
  const size = resolveBracketSize(Math.max(t.participants.length, (rounds.get(1)?.length ?? 0) * 2));
  const roundsTotal = Math.max(maxRound, Math.round(Math.log2(size)));
  const grid = el('div', `tv-bracket tv-bracket--${size}`);

  for (let r = 1; r <= roundsTotal; r++) {
    const col = el('section', `tv-bracket__round tv-bracket__round--r${r}`);
    col.appendChild(el('h3', 'tv-bracket__round-title', roundTitle(r, roundsTotal, state)));
    const listWrap = el('div', 'tv-bracket__matches');
    const list = (rounds.get(r) ?? []).slice().sort((a, b) => a.slot - b.slot);
    for (const m of list) {
      listWrap.appendChild(renderMatchCard(m, state));
    }
    col.appendChild(listWrap);
    grid.appendChild(col);
  }
  return grid;
}

function renderStandingsView(t: PublicTournament, state: KioskRenderState): HTMLElement {
  const wrap = el('div', 'tv-trn-table-layout');
  const standings = computeTournamentStandings(t.participants, t.matches);

  const tableCard = el('section', 'tv-trn-panel');
  tableCard.appendChild(el('h3', 'tv-trn-panel__title', state.i18n.ui('availability.scenes.tournamentStandings')));
  const table = el('table', 'tv-standings');
  const thead = document.createElement('thead');
  const hRow = document.createElement('tr');
  for (const colLabel of ['#', '', 'P', 'W', 'D', 'L', state.i18n.ui('availability.scenes.tournamentPts')]) {
    hRow.appendChild(el('th', undefined, colLabel));
  }
  thead.appendChild(hRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  standings.forEach((s, idx) => {
    const tr = document.createElement('tr');
    tr.appendChild(el('td', 'tv-standings__rank', String(idx + 1)));
    tr.appendChild(el('td', 'tv-standings__name', s.participant));
    tr.appendChild(el('td', undefined, String(s.played)));
    tr.appendChild(el('td', undefined, String(s.wins)));
    tr.appendChild(el('td', undefined, String(s.draws)));
    tr.appendChild(el('td', undefined, String(s.losses)));
    tr.appendChild(el('td', 'tv-standings__pts', String(s.points)));
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  tableCard.appendChild(table);
  wrap.appendChild(tableCard);

  const matchesCard = el('aside', 'tv-trn-panel tv-trn-panel--matches');
  matchesCard.appendChild(el('h3', 'tv-trn-panel__title', state.i18n.ui('availability.scenes.tournamentBracket')));
  const matchList = el('div', 'tv-trn-match-list');
  const ordered = t.matches
    .slice()
    .sort((a, b) => {
      const rank = (s: TournamentMatch['status']) => (s === 'live' ? 0 : s === 'pending' ? 1 : 2);
      return rank(a.status) - rank(b.status) || a.round - b.round || a.slot - b.slot;
    })
    .slice(0, 8);
  for (const m of ordered) {
    matchList.appendChild(renderMatchCard(m, state));
  }
  matchesCard.appendChild(matchList);
  wrap.appendChild(matchesCard);

  return wrap;
}

/** Renders the live tournament bracket (4/8/16 teams) or standings table with next match and PC seats. */
export function createTournamentScene(): KioskSceneModule {
  let lastSig = '';
  return {
    type: 'tournament',

    render(state: KioskRenderState) {
      const stage = document.getElementById('tvSceneStage');
      if (!stage) return;

      const site = state.siteCfg.site ?? {};
      const tournament = state.tournament ?? state.cfg.activeTournament ?? null;

      const sig = `${state.scene.id}|${state.i18n.getLang()}|${hudOf(state).clock}|${site.logo || ''}|${site.name || ''}|${JSON.stringify(tournament)}`;
      if (sig === lastSig && stage.querySelector('.tv-scene--tournament')) {
        const clock = stage.querySelector('.tv-clock');
        if (clock) clock.textContent = state.i18n.formatClubTime(state.now);
        return;
      }
      lastSig = sig;

      stage.textContent = '';
      const root = el('div', 'tv-scene tv-scene--tournament');

      const header = el('header', 'tv-top');
      const brand = el('div', 'tv-brand');
      const logo = document.createElement('img');
      logo.className = 'tv-brand__logo';
      logo.src = site.logo || 'assets/logo.svg';
      logo.alt = '';
      logo.width = 54;
      logo.height = 54;
      brand.appendChild(logo);

      const brandText = el('div', 'tv-brand__text');
      brandText.appendChild(el('span', 'tv-brand__name', tournament?.game || site.name || 'VADE'));
      brandText.appendChild(
        el('h1', 'tv-brand__title', tournament?.name || state.i18n.ui('availability.scenes.tournamentTitle')),
      );
      brand.appendChild(brandText);
      header.appendChild(brand);

      const metaBar = el('div', 'tv-trn-meta');
      if (tournament) {
        const startDate = parseUpdatedDate(tournament.startAt);
        if (startDate) {
          metaBar.appendChild(el('span', 'tv-zpill', state.i18n.formatClubTime(startDate)));
        }
        if (tournament.pcIds.length > 0) {
          metaBar.appendChild(
            el(
              'span',
              'tv-zpill tv-zpill--reserved',
              `${state.i18n.ui('availability.scenes.tournamentPcs')}: ${tournament.pcIds.join(', ')}`,
            ),
          );
        }
      }
      header.appendChild(metaBar);
      if (hudOf(state).clock) {
        const clockEl = el('div', 'tv-clock', state.i18n.formatClubTime(state.now));
        clockEl.setAttribute('aria-live', 'off');
        header.appendChild(clockEl);
      }
      root.appendChild(header);

      const body = el('main', 'tv-trn-stage');
      if (!tournament) {
        const empty = el('div', 'tv-trn-empty', state.i18n.ui('availability.scenes.tournamentNoActive'));
        body.appendChild(empty);
      } else {
        const nextMatch = findNextTournamentMatch(tournament.matches);
        if (nextMatch) {
          const nextBanner = el('div', 'tv-trn-next');
          nextBanner.appendChild(
            el(
              'span',
              `tv-trn-next__badge${nextMatch.status === 'live' ? ' is-live' : ''}`,
              nextMatch.status === 'live'
                ? state.i18n.ui('availability.scenes.tournamentLiveBadge')
                : state.i18n.ui('availability.scenes.tournamentNextMatch'),
            ),
          );
          nextBanner.appendChild(
            el(
              'span',
              'tv-trn-next__teams',
              `${displayTeam(nextMatch.teamA, state)}  vs  ${displayTeam(nextMatch.teamB, state)}`,
            ),
          );
          if (nextMatch.pcIds && nextMatch.pcIds.length > 0) {
            nextBanner.appendChild(
              el(
                'span',
                'tv-trn-next__pcs',
                `${state.i18n.ui('availability.scenes.tournamentPcs')}: PC ${nextMatch.pcIds.join(', ')}`,
              ),
            );
          }
          body.appendChild(nextBanner);
        }

        if (tournament.format === 'table') {
          body.appendChild(renderStandingsView(tournament, state));
        } else {
          body.appendChild(renderBracket(tournament, state));
        }
      }

      root.appendChild(body);
      stage.appendChild(root);
    },

    destroy() {
      lastSig = '';
      const stage = document.getElementById('tvSceneStage');
      if (stage) stage.textContent = '';
    },
  };
}
