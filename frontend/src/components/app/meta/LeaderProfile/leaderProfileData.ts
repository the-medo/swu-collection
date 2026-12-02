import { isMetaPartEntry } from '../../tournaments/TournamentMeta/isMetaPartEntry';
import type { TournamentDeckResponse } from '@/api/tournaments/useGetTournamentDecks';
import type { CardListResponse } from '@/api/lists/useCardList';
import {
  getDeckKeys,
  type TournamentInfoMap,
} from '../../tournaments/TournamentMeta/tournamentMetaLib';
import type { MetaPart } from '../../tournaments/TournamentMeta/MetaPartSelector';
import type { MatchupData, MatchupTableData } from '../../tournaments/TournamentMatchups/types';
import { getTournamentDeckMapKey } from '../../tournaments/TournamentMatchups/utils/getTournamentDeckMapKey';
import type { TournamentMatch } from '../../../../../../server/db/schema/tournament_match';
import type { MetaInfo } from '../../tournaments/TournamentMeta/MetaInfoSelector';
import { basicBaseForAspect, getBaseKey } from '../../../../../../shared/lib/basicBases';

export function profileBaseLabel(key: string, catalog: CardListResponse) {
  return (
    catalog.cards[key]?.title ??
    key.replace('-AspectIgnore', ' · Aspect ignore').replace('-Force', ' · Force')
  );
}

// A list can enter multiple events. Keep its best finish, using the latest event to break ties.
export function rankProfileDecklists(
  entries: TournamentDeckResponse[],
  events: Record<string, { tournament: { date: string } }>,
) {
  const date = (entry: TournamentDeckResponse) =>
    events[entry.tournamentDeck.tournamentId]?.tournament.date ?? '';
  const placement = ({ tournamentDeck: { placement } }: TournamentDeckResponse) =>
    placement != null && placement > 0 ? placement : Infinity;
  const ordered = [...entries].sort(
    (a, b) =>
      placement(a) - placement(b) ||
      date(b).localeCompare(date(a)) ||
      a.tournamentDeck.tournamentId.localeCompare(b.tournamentDeck.tournamentId) ||
      a.tournamentDeck.deckId.localeCompare(b.tournamentDeck.deckId),
  );
  const seen = new Set<string>();
  return ordered.filter(({ tournamentDeck: { deckId } }) => {
    if (seen.has(deckId)) return false;
    seen.add(deckId);
    return true;
  });
}

type RecordTotals = MatchupData & { draws: number };
const blankRecord = (): RecordTotals => ({
  wins: 0,
  losses: 0,
  draws: 0,
  gameWins: 0,
  gameLosses: 0,
});
const add = (target: RecordTotals, source: RecordTotals) => {
  target.wins += source.wins;
  target.losses += source.losses;
  target.draws += source.draws;
  target.gameWins += source.gameWins;
  target.gameLosses += source.gameLosses;
};

export function buildLeaderProfile(
  decks: TournamentDeckResponse[],
  matches: TournamentMatch[],
  tournaments: TournamentInfoMap,
  leaderId: string,
  part: MetaPart,
) {
  const identities = new Map<string, { pair: string; entry: TournamentDeckResponse }>();
  const subjects = new Set<string>();
  const entries: TournamentDeckResponse[] = [];
  const baseCounts = new Map<string, number>();
  let field = 0;
  for (const entry of decks) {
    const { deck, tournamentDeck: td } = entry;
    const inScope = isMetaPartEntry(
      td.placement,
      part,
      tournaments[td.tournamentId]?.tournament.dayTwoPlayerCount,
    );
    if (inScope) field++;
    if (!deck?.leaderCardId1 || deck.leaderCardId2 || !deck.baseCardId) continue;
    const key = getTournamentDeckMapKey(td.tournamentId, td.deckId);
    identities.set(key, { pair: deck.leaderCardId1 + '|' + deck.baseCardId, entry });
    if (inScope && deck.leaderCardId1 === leaderId) {
      entries.push(entry);
      subjects.add(key);
      const base = getBaseKey(deck.baseCardId);
      baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
    }
  }
  const bases = [...baseCounts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const recordsByBase = new Map<string, Map<TournamentDeckResponse, RecordTotals>>();
  const counts = new Map<string, number>();
  const seen = new Map<string, { match: TournamentMatch; signature: string; valid: boolean }>();
  for (const m of matches) {
    if (m.isBye || !m.p1DeckId || !m.p2DeckId || m.p1DeckId === m.p2DeckId) continue;
    const left = getTournamentDeckMapKey(m.tournamentId, m.p1DeckId),
      right = getTournamentDeckMapKey(m.tournamentId, m.p2DeckId);
    if (
      (!subjects.has(left) && !subjects.has(right)) ||
      !identities.has(left) ||
      !identities.has(right) ||
      identities.get(left)!.pair === identities.get(right)!.pair
    )
      continue;
    const forward = m.p1DeckId < m.p2DeckId;
    const key = [
      m.tournamentId,
      m.round,
      forward ? m.p1DeckId : m.p2DeckId,
      forward ? m.p2DeckId : m.p1DeckId,
    ].join('|');
    const result = m.result === 1 ? 1 : forward ? m.result : 3 - m.result;
    const gw = m.gameDraw === 3 ? 1 : m.gameWin,
      gl = m.gameDraw === 3 ? 1 : m.gameLose;
    const signature = [result, forward ? gw : gl, forward ? gl : gw].join('|');
    const prior = seen.get(key);
    if (prior) {
      if (prior.signature !== signature) prior.valid = false;
    } else {
      seen.set(key, {
        match: m,
        signature,
        valid: m.result === 1 || ((m.result === 0 || m.result === 3) && m.gameWin + m.gameLose > 0),
      });
    }
  }
  let matchCount = 0;
  for (const { match: m, valid } of seen.values()) {
    if (!valid) continue;
    matchCount++;
    const matchRows = new Set<string>();
    for (const reverse of [false, true]) {
      const own = getTournamentDeckMapKey(m.tournamentId, reverse ? m.p2DeckId : m.p1DeckId);
      if (!subjects.has(own)) continue;
      const row = leaderId + '|' + getBaseKey(identities.get(own)!.entry.deck!.baseCardId);
      const opponentKey = getTournamentDeckMapKey(
        m.tournamentId,
        reverse ? m.p1DeckId : m.p2DeckId,
      );
      const opponent = identities.get(opponentKey)!.entry;
      const opponents = recordsByBase.get(row) ?? new Map<TournamentDeckResponse, RecordTotals>();
      const record = opponents.get(opponent) ?? blankRecord();
      record.wins += Number(m.result === (reverse ? 0 : 3));
      record.losses += Number(m.result === (reverse ? 3 : 0));
      record.draws += Number(m.result === 1);
      record.gameWins += m.gameDraw === 3 ? 1 : reverse ? m.gameLose : m.gameWin;
      record.gameLosses += m.gameDraw === 3 ? 1 : reverse ? m.gameWin : m.gameLose;
      opponents.set(opponent, record);
      recordsByBase.set(row, opponents);
      matchRows.add(row);
    }
    // Both participants may contribute records to the same base group in a single match.
    for (const row of matchRows) counts.set(row, (counts.get(row) ?? 0) + 1);
  }
  return { leaderId, bases, entries, field, recordsByBase, matchCount, counts };
}

export type LeaderProfileData = ReturnType<typeof buildLeaderProfile>;

export function projectMatchups(
  profile: LeaderProfileData,
  baseId: string | undefined,
  opponentGrouping: MetaInfo,
  catalog: CardListResponse,
) {
  const bases = profile.bases.map(([id]) => id).filter(id => !baseId || id === baseId);
  const table: MatchupTableData = {
    rowKeys: bases.map(base => profile.leaderId + '|' + base),
    colKeys: [],
    matchups: {},
    keyInfo: {},
  };
  const cells: Record<string, Record<string, RecordTotals>> = {};
  const samples = new Map<string, number>();
  const total = blankRecord();
  // Individual aspects overlap. Keep the actual row record separate from the aspect columns.
  if (opponentGrouping === 'aspects') table.rowTotals = {};
  for (const row of table.rowKeys) {
    const [leader, base] = row.split('|');
    table.keyInfo[row] = {
      rawKey: row,
      sourceDeckAspects: [
        [
          ...(catalog.cards[leader]?.aspects ?? []),
          ...(catalog.cards[basicBaseForAspect[base] || base]?.aspects ?? []),
        ],
      ],
    };
    const rowData: Record<string, RecordTotals> = {};
    table.matchups[row] = cells[row] = rowData;
    const rowTotal = blankRecord();
    for (const [opponent, record] of profile.recordsByBase.get(row) ?? []) {
      const groups = new Set(getDeckKeys(opponent, opponentGrouping, catalog));
      if (!groups.size) groups.add('no-aspect');
      for (const rawKey of groups) {
        // Own rows identify exact pairs and can share a label with an opponent column.
        const column = 'opponent:' + rawKey;
        const info = (table.keyInfo[column] ??= { rawKey, sourceDeckAspects: [] });
        info.sourceDeckAspects.push([
          ...(catalog.cards[opponent.deck!.leaderCardId1!]?.aspects ?? []),
          ...(catalog.cards[opponent.deck!.baseCardId!]?.aspects ?? []),
        ]);
        add((rowData[column] ??= blankRecord()), record);
        samples.set(
          column,
          (samples.get(column) ?? 0) + record.wins + record.losses + record.draws,
        );
      }
      add(rowTotal, record);
    }
    if (table.rowTotals) table.rowTotals[row] = rowTotal;
    add(total, rowTotal);
  }
  table.colKeys = [...samples.keys()].sort(
    (a, b) => samples.get(b)! - samples.get(a)! || a.localeCompare(b),
  );
  return {
    table,
    cells,
    total,
    matchCount: baseId
      ? (profile.counts.get(profile.leaderId + '|' + baseId) ?? 0)
      : profile.matchCount,
  };
}

export function pct(n: number, d: number) {
  return d
    ? (n / d).toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 1 })
    : '—';
}
