import { expect, test } from 'bun:test';
import { gameResultsStorageScope, gameResultsSyncStart } from './gameResultsCache.ts';

test('a fresh or wider history range loads games before the previous sync', () => {
  const cursor = { from: '2026-10-01', updated: '2026-12-29T01:00:00.000Z' };
  expect(gameResultsSyncStart(undefined, '2026-10-01')).toBe('2026-10-01');
  expect(gameResultsSyncStart(cursor.updated, '2026-09-01')).toBe('2026-09-01');
  expect(gameResultsSyncStart(cursor, '2026-09-01')).toBe('2026-09-01');
  expect(gameResultsSyncStart(cursor, '2026-11-01')).toBe(cursor.updated);
  expect(gameResultsSyncStart(cursor, cursor.from)).toBe(cursor.updated);
});

test('team results never reuse a personal or another viewer’s cache', () => {
  const team = gameResultsStorageScope('alice', 'team');
  expect(team).not.toBe(gameResultsStorageScope('bob', 'team'));
  expect(team).not.toBe(gameResultsStorageScope('alice'));
  expect(team).not.toBe('team');
});

test('an older membership or deck link committed after a sync forces a fresh read', () => {
  const from = '2026-09-30';
  const cursor = { from, updated: '2026-12-29T13:00:00Z', accessRevision: '[[],[]]' };
  expect(gameResultsSyncStart(cursor, from, cursor.accessRevision)).toBe(cursor.updated);
  const addedBeforeSync = ['id', '2026-12-29T12:59:59Z'];
  for (const links of [
    [[addedBeforeSync], []],
    [[], [addedBeforeSync]],
  ]) {
    expect(gameResultsSyncStart(cursor, from, JSON.stringify(links))).toBe(from);
  }
});
