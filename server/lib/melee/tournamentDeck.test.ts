import { expect, test } from 'bun:test';
import { findTournamentDeck } from './tournamentDeck.ts';

const candidate = {
  id: 'bilbao-deck',
  name: 'Han Solo',
  username: 'Martin Mederly',
  placement: 18,
  visibility: 1,
  leaderId: 'han-solo',
  leaderId2: null,
  baseId: 'echo-base',
  hasDecklist: true,
};

test('matches unique historical placement when the linked username differs', () => {
  expect(findTournamentDeck([candidate], 'SB_Medo', 18)).toEqual({
    id: 'bilbao-deck',
    name: 'Han Solo',
    leaderId: 'han-solo',
    leaderId2: null,
    baseId: 'echo-base',
    hasDecklist: true,
  });
  expect(findTournamentDeck([candidate], 'SB_Medo', 19)).toBeNull();
  expect(findTournamentDeck([candidate], 'SB_Medo', null)).toBeNull();
  expect(findTournamentDeck([{ ...candidate, placement: 0 }], 'SB_Medo', 0)).toBeNull();
});

test('exact username takes precedence and matching is case insensitive', () => {
  const named = { ...candidate, id: 'named', username: 'sb_MEDO', placement: 17 };
  expect(findTournamentDeck([candidate, named], 'SB_Medo', 18)?.id).toBe('named');
  expect(findTournamentDeck([candidate, { ...named, visibility: 0 }], 'SB_Medo', 18)).toBeNull();
});

test('ambiguous placements and private decks never expose another deck', () => {
  expect(
    findTournamentDeck(
      [candidate, { ...candidate, id: 'tied-private', visibility: 0 }],
      'SB_Medo',
      18,
    ),
  ).toBeNull();
  expect(findTournamentDeck([{ ...candidate, visibility: 0 }], 'SB_Medo', 18)).toBeNull();
  expect(
    findTournamentDeck([candidate, { ...candidate, id: 'another-list' }], 'Martin Mederly', 18),
  ).toBeNull();
});

test('confirmed identity wins across renames and vetoes stale or ambiguous matches', () => {
  const actual = { ...candidate, accountGuid: 'one' };
  const reused = { ...candidate, accountGuid: 'two', id: 'reused', username: 'new', placement: 3 };
  expect(findTournamentDeck([actual, reused], 'new', 3, 'one')?.id).toBe(actual.id);
  expect(findTournamentDeck([reused], 'new', 3, 'one')).toBeNull();
  expect(findTournamentDeck([{ ...actual, conflicted: true }], 'new', 3, 'one')).toBeNull();
  expect(findTournamentDeck([{ ...actual, visibility: 0 }, reused], 'new', 3, 'one')).toBeNull();
  expect(findTournamentDeck([actual, { ...actual, id: 'other' }], 'new', 3, 'one')).toBeNull();
});

test('keeps direct links but does not publish unlisted cards or identity fields', () => {
  const match = { ...candidate, visibility: 2, accountGuid: 'confirmed', leaderId2: 'luke' };
  expect(findTournamentDeck([match], 'Other', null, 'confirmed')).toEqual({
    id: candidate.id,
    name: candidate.name,
    leaderId: null,
    leaderId2: null,
    baseId: null,
    hasDecklist: null,
  });
});
