import { describe, expect, it } from 'bun:test';
import { buildLeaderProfile, rankProfileDecklists, projectMatchups } from './leaderProfileData';
import type { TournamentDeckResponse } from '@/api/tournaments/useGetTournamentDecks';
import type { TournamentMatch } from '../../../../../../server/db/schema/tournament_match';
import type { CardListResponse } from '@/api/lists/useCardList';

function entry(
  id: string,
  leader: string,
  base: string,
  placement: number,
  tournamentId = 'event',
): TournamentDeckResponse {
  return {
    deck: { id, leaderCardId1: leader, baseCardId: base },
    tournamentDeck: { deckId: id, tournamentId, placement },
  } as TournamentDeckResponse;
}
function match(
  round: number,
  p1DeckId: string,
  p2DeckId: string,
  result: number,
  gameWin: number,
  gameLose: number,
): TournamentMatch {
  return {
    round,
    tournamentId: 'event',
    p1DeckId,
    p2DeckId,
    result,
    gameWin,
    gameLose,
    gameDraw: 0,
    isBye: false,
  } as TournamentMatch;
}
const entries = [
  entry('a', 'leader', 'red', 1),
  entry('b', 'leader', 'blue', 2),
  entry('c', 'leader', 'yellow', 3),
  entry('d', 'leader', 'green', 4),
  entry('e', 'leader', 'white', 5),
  entry('unknown', '', '', 6),
  entry('other', 'opponent', 'x', 12),
  entry('a', 'elsewhere', 'x', 1, 'other-event'),
];
const matches = [
  match(1, 'a', 'other', 3, 2, 1),
  match(1, 'other', 'a', 0, 1, 2),
  match(2, 'a', 'b', 3, 2, 0),
  { ...match(3, 'a', 'other', 1, 0, 0), gameDraw: 3 },
  match(4, 'a', 'other', 3, 2, 0),
  match(4, 'other', 'a', 3, 2, 0),
  match(5, 'a', 'other', 3, 0, 0),
];
const catalog = { cards: {} } as CardListResponse;

describe('leader profile projection', () => {
  it('ranks each decklist by its best finish, then newest event, with unplaced decks last', () => {
    const older = entry('deck-a', 'leader', 'kachirho', 1, 'older');
    const newer = entry('deck-a', 'leader', 'kachirho', 8, 'newer');
    const other = entry('deck-b', 'leader', 'great-grass-plains', 2, 'newer');
    const tournaments = {
      older: { tournament: { date: '2026-11-28' } },
      newer: { tournament: { date: '2026-11-29' } },
    };
    const tied = entry('deck-c', 'leader', 'kachirho', 1, 'newer');
    const unplaced = entry('deck-d', 'leader', 'kachirho', 0, 'newer');
    const entries = [older, unplaced, newer, other, tied];
    expect(rankProfileDecklists(entries, tournaments)).toEqual([tied, older, other, unplaced]);
    expect(entries).toEqual([older, unplaced, newer, other, tied]);
  });
  it('keeps every own base and the parent denominator while looking up opponents outside Top 8', () => {
    const profile = buildLeaderProfile(entries, matches, {}, 'leader', 'top8');
    expect(profile.field).toBe(7);
    const projected = projectMatchups(profile, undefined, 'leaders', catalog);
    expect(projected.table.rowKeys).toHaveLength(5);
    expect(projected.matchCount).toBe(3);
    expect(projected.total).toEqual({ wins: 2, losses: 1, draws: 1, gameWins: 5, gameLosses: 4 });
    expect(projected.cells['leader|red']['opponent:opponent']).toEqual({
      wins: 1,
      losses: 0,
      draws: 1,
      gameWins: 3,
      gameLosses: 2,
    });
    expect(projected.cells['leader|yellow']).toEqual({});
  });
  it('projects an exact pair from the same cells and keeps event identities independent', () => {
    const profile = buildLeaderProfile(entries, matches, {}, 'leader', 'champions');
    const pair = projectMatchups(profile, 'red', 'leadersAndBase', catalog);
    expect(pair.table.rowKeys).toEqual(['leader|red']);
    expect(pair.cells['leader|red']['opponent:leader|blue'].wins).toBe(1);
    expect(pair.matchCount).toBe(3);
    expect(projectMatchups(profile, 'white', 'leadersAndBase', catalog).matchCount).toBe(0);
  });
});

describe('base distribution and opponent grouping', () => {
  it('selects basic bases as one key and counts a match between its members only once', () => {
    const decks = [
      entry('a', 'leader', 'kachirho', 1),
      entry('b', 'leader', 'great-grass-plains', 2),
      entry('c', 'leader', 'nightsister-lair', 3),
      entry('d', 'other', 'energy-conversion-lab', 4),
    ];
    const profile = buildLeaderProfile(
      decks,
      [match(1, 'a', 'b', 3, 2, 1), match(2, 'b', 'd', 3, 2, 0), match(2, 'c', 'a', 1, 1, 1)],
      {},
      'leader',
      'all',
    );
    expect(profile.bases).toEqual([
      ['Vigilance', 2],
      ['Vigilance-Force', 1],
    ]);
    const view = projectMatchups(profile, 'Vigilance', 'leaders', catalog);
    expect(view.table.rowKeys).toEqual(['leader|Vigilance']);
    expect(view.total).toMatchObject({ wins: 2, losses: 1, draws: 1 });
    expect(view.matchCount).toBe(3);
  });
  it('groups actual opponent decks while counting each match once per aspect and once in totals', () => {
    const opponent = entry('op1', 'opponent', 'kachirho', 4);
    opponent.deckInformation = {
      aspectVigilance: 2,
      aspectHeroism: 1,
      baseAspect: 'Vigilance',
    } as NonNullable<TournamentDeckResponse['deckInformation']>;
    const other = entry('op2', 'opponent', 'shield-generator-complex', 5);
    other.deckInformation = opponent.deckInformation;
    const profile = buildLeaderProfile(
      [entries[0], opponent, other],
      [match(1, 'a', 'op1', 3, 2, 0), match(2, 'a', 'op2', 0, 1, 2)],
      {},
      'leader',
      'all',
    );
    const cardList = { cards: { opponent: { set: 'sor' } } } as unknown as CardListResponse;
    const expected = {
      leaders: ['opponent'],
      leadersAndBase: ['opponent|Vigilance'],
      bases: ['Vigilance'],
      aspectsBase: ['Vigilance'],
      aspects: ['Heroism', 'Vigilance'],
      aspectsDetailed: ['Heroism-Vigilance-Vigilance'],
      sets: ['sor'],
    } as const;
    for (const grouping of Object.keys(expected) as (keyof typeof expected)[]) {
      const { table, cells, total } = projectMatchups(profile, undefined, grouping, cardList);
      expect(table.rowKeys).toEqual(['leader|red']);
      expect(table.colKeys.map(key => table.keyInfo[key].rawKey)).toEqual([...expected[grouping]]);
      expect(total).toEqual({ wins: 1, losses: 1, draws: 0, gameWins: 3, gameLosses: 2 });
      for (const col of table.colKeys) expect(cells['leader|red'][col]).toEqual(total);
      if (grouping === 'aspects') expect(table.rowTotals?.['leader|red']).toEqual(total);
    }
  });
});
