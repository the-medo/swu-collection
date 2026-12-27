import { test, expect } from 'bun:test';
import { matchDeckIndex, linkDeckMatches, roundMatchPoints } from './constructedMatches.ts';
import type { TournamentMatchInsert } from '../../db/schema/tournament_match.ts';

function entry(id: number, label: string) {
  return {
    entrant: { entrantId: id, username: null, label },
    tournamentDeck: {
      tournamentId: 'event',
      deckId: 'deck' + id,
      meleeDecklistGuid: 'list' + id,
      meleePlayerUsername: label,
      placement: id,
      topRelativeToPlayerCount: false,
      recordWin: 1,
      recordLose: 0,
      recordDraw: 0,
      points: 3,
    },
  };
}
const row: TournamentMatchInsert = {
  tournamentId: 'event',
  round: 1,
  p1Username: 'Shared',
  p2Username: 'Third',
  p1Points: 0,
  p2Points: 0,
  p1DeckId: 'list1',
  p2DeckId: 'list3',
  gameWin: 2,
  gameLose: 0,
  gameDraw: 0,
  result: 3,
  isBye: false,
};

test('shared labels do not merge opponents or mirrored results', () => {
  const index = matchDeckIndex([
    entry(1, 'Shared'),
    entry(2, 'Shared'),
    entry(3, 'Third'),
    entry(4, 'Third'),
  ]);
  expect(index.roundDeck(2, 'Renamed')).toBe('deck2');
  expect(index.roundDeck(undefined, 'Shared')).toBeNull();
  expect(index.opponentDeck(null, 'Shared')).toBeNull();
  const linked = linkDeckMatches(
    index,
    new Map([
      ['deck1', [row]],
      ['deck2', [{ ...row, p1DeckId: 'list2', p2DeckId: 'LIST4' }]],
      [
        'deck3',
        [
          {
            ...row,
            p1Username: 'Third',
            p2Username: 'Renamed',
            p1DeckId: 'list3',
            p2DeckId: 'list1',
          },
        ],
      ],
    ]),
  );
  expect(linked.map(r => [r.p1DeckId, r.p2DeckId])).toEqual([
    ['deck1', 'deck3'],
    ['deck2', 'deck4'],
  ]);
  const resolved = roundMatchPoints([
    ...linked,
    { ...linked[0]!, round: 2, p1Username: 'Renamed' },
  ]);
  expect(resolved.map(r => r.p1Points)).toEqual([0, 0, 3]);
});

test('a stale opponent list and an ambiguous label cannot duplicate a mirrored match', () => {
  const mirror = {
    ...row,
    p1Username: 'Third',
    p2Username: 'Shared',
    p1DeckId: 'list3',
    p2DeckId: 'list1',
  };
  const decks = new Map([
    ['deck1', [{ ...row, p2DeckId: 'stale' }]],
    ['deck3', [mirror]],
  ]);
  const standing = [entry(1, 'Shared'), entry(3, 'Third')];
  expect(linkDeckMatches(matchDeckIndex(standing), decks)).toMatchObject([
    { p1DeckId: 'deck1', p2DeckId: 'deck3' },
  ]);
  expect(linkDeckMatches(matchDeckIndex([...standing, entry(4, 'Third')]), decks)).toMatchObject([
    { p1DeckId: 'deck3', p2DeckId: 'deck1' },
  ]);
});

test('partial standings keep absent opponents and prefer current entrant bindings', () => {
  const current = entry(1, 'New');
  const existing = [
    current.tournamentDeck,
    entry(2, 'Other').tournamentDeck,
    entry(3, 'Old').tournamentDeck,
  ];
  const index = matchDeckIndex(
    [current],
    existing,
    new Map([
      ['deck2', 2],
      ['deck3', 1],
    ]),
  );
  expect(index.roundDeck(2, 'Changed')).toBe('deck2');
  expect(index.roundDeck(1, 'Old')).toBe('deck1');
  expect(index.opponentDeck('list1', 'New')).toBe('deck1');
  expect(index.opponentDeck('list2', null)).toBe('deck2');
  expect(index.roundDeck(99, 'Other')).toBeNull();
  for (const bindings of [undefined, new Map<string, number>()]) {
    const legacy = matchDeckIndex([current], existing, bindings);
    expect(legacy.roundDeck(2, 'Other')).toBe('deck2');
    expect(legacy.roundDeck(99, 'New')).toBeNull();
    const tied = matchDeckIndex([entry(1, 'Other')], existing, bindings);
    expect(tied.roundDeck(2, 'Other')).toBeNull();
  }
});
