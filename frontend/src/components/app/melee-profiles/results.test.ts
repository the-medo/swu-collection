import { expect, test } from 'bun:test';
import { bestFinishes, played, stats, tournamentResult, winRate, type Result } from './results';
import type { UserMeleeTournament } from '../../../../../shared/types/UserMeleeTournaments';

const event: UserMeleeTournament = {
  meleeId: 42,
  tournamentId: 'event',
  type: 'pq',
  typeName: 'Planetary Qualifier',
  name: 'Qualifier',
  countryCode: 'FR',
  date: '2026-03-04',
  formatId: 3,
  format: 'Sealed play',
  attendance: 50,
  placement: 2,
  record: '4-2-1',
  completed: true,
  topEight: true,
  major: false,
  dayTwo: false,
  dayTwoCutoffKnown: false,
  dayTwoEligible: false,
  deck: null,
  meleeDecklistId: null,
  meleeDecklistName: null,
};

test('a missing deck still counts as a finish, but not a leader appearance', () => {
  const row = tournamentResult(event, {});
  expect(row.countryCode).toBe('FR');
  expect(row.deck).toBeNull();
  expect(played([row])).toEqual([]);
  expect(bestFinishes([row]).map(result => result.id)).toEqual([row.id]);
  expect(stats([row])).toMatchObject({ entries: 1, top: 1, titles: 0, matches: 7 });
});

test('same-day events stay distinct and provisional or missing placements do not earn finishes', () => {
  const rows = [
    event,
    { ...event, meleeId: 43, attendance: 120 },
    { ...event, meleeId: 44, placement: 1, completed: false },
    { ...event, meleeId: 45, placement: 0 },
    { ...event, meleeId: 46, placement: null },
  ].map(r => tournamentResult(r, {}));
  expect(bestFinishes(rows).map(r => r.id)).toEqual(['43', '42']);
  expect(stats(rows)).toMatchObject({ entries: 5, titles: 0, top: 2, records: 4 });
});

test('win rates use match totals including draws and exclude missing or incomplete records', () => {
  const rows = ['3-2-0', '2–0–1', 'unknown', null, '4-2'].map(record =>
    tournamentResult({ ...event, record }, {}),
  );
  const total = stats([...rows, { ...rows[0]!, completed: false }]);
  expect(total).toMatchObject({ matches: 8, records: 2, wins: 5, draws: 1, losses: 2, rate: 62.5 });
  expect(winRate(stats(rows.slice(2)).rate)).toBe('—');
});

test('deck links survive missing catalog data and an external list is a fallback', () => {
  const external = { ...event, meleeDecklistId: 90, meleeDecklistName: 'Public list' };
  expect(tournamentResult(external, {}).deck).toMatchObject({
    meleeId: 90,
    name: 'Public list',
    leaders: [],
  });
  const deck = {
    id: 'local',
    name: 'My deck',
    hasDecklist: true,
    leaderId: 'not-loaded',
    leaderId2: null,
    baseId: null,
  };
  expect(tournamentResult({ ...external, deck }, {}).deck).toMatchObject({
    id: 'local',
    name: 'My deck',
    leaders: [],
  });
});

test('two leaders share an appearance without counting the match record twice', () => {
  const rows: Result[] = [
    {
      ...tournamentResult(event, {}),
      deck: {
        name: 'Pair',
        leaders: [
          { id: 'one', name: 'First' },
          { id: 'two', name: 'Second' },
        ],
      },
    },
  ];
  expect(played(rows).map(r => r.entries)).toEqual([1, 1]);
  expect(stats(rows).matches).toBe(7);
});

test('empty imported placeholders are not decklists, but known leader choices survive', () => {
  const deck = {
    id: 'empty',
    name: '[undefined]',
    leaderId: null,
    leaderId2: null,
    baseId: null,
    hasDecklist: false,
  };
  expect(tournamentResult({ ...event, deck }, {}).deck).toBeNull();
  expect(tournamentResult({ ...event, deck, meleeDecklistId: 12 }, {}).deck).toMatchObject({
    meleeId: 12,
    name: 'Melee deck',
  });
  expect(
    tournamentResult({ ...event, deck: { ...deck, leaderId: 'known' } }, {}).deck?.choiceOnly,
  ).toBe(true);
});
