import { expect, test } from 'bun:test';
import { controlStatus, paired, completePairs } from '../bot/training/paired.ts';
import type { GameResult } from '../bot/eval/arena.ts';

function pair(seed: number, a: number, b: number) {
  return (['A', 'B'] as const).map(
    (seat, i): GameResult => ({
      seed,
      seat,
      score: i ? b : a,
      decks: ['l' + seed, 'r' + seed],
      commands: 70,
      rounds: 6,
      nodes: 1,
      latency: [0],
      end: 'defeat',
    }),
  );
}

test('resample whole seed pairs, draws and paired model differences', () => {
  const games = [...pair(3, 0, 1), ...pair(4, 0.5, 0.5)];
  expect(paired(games)).toEqual({ pairs: 2, score: 0.5, interval: [0.5, 0.5], elo: 0 });
  expect(paired(games, games)?.interval).toEqual([0, 0]);
  const diff = paired(games, [...pair(3, 1, 1), ...pair(4, 0.5, 0.5)])!;
  expect(diff.score).toBe(-0.25);
  expect(diff.interval).toEqual([-0.5, 0]);
  expect(diff.elo).toBeUndefined();
});

test('reject unmatched chance streams, seats, lists and partial outcomes', () => {
  const games = pair(3, 0, 1);
  expect(() => paired(games, pair(4, 1, 1))).toThrow('Unmatched');
  expect(() => paired(games, [...games].reverse())).toThrow('Unmatched');
  expect(() => paired([games[0]!, { ...games[1]!, decks: ['other', 'other'] }])).toThrow(
    'Unmatched',
  );
  expect(paired(games.slice(1))).toBeNull();
  expect(paired(games, [games[0]!, { ...games[1]!, score: null }])).toBeNull();
});

test('a completed smoke cell must also pass chains, hidden invariance and all 128 pairs', () => {
  const passed = { status: 'eligible' };
  const g = {
    invariant: true,
    tactics: { both: 128 },
    chains: { a: true, b: true, c: true, d: true, e: true, f: true },
  };
  expect(controlStatus(passed, g, 0, 0)).toBe('controls-passed');
  expect(controlStatus(passed, g, 1, 0)).toBe('partial');
  expect(controlStatus(passed, g, 0, 1)).toBe('failed');
  expect(controlStatus({ status: 'failed' }, g, 0, 0)).toBe('failed');
  expect(controlStatus(passed, { ...g, invariant: false }, 0, 0)).toBe('failed');
  expect(controlStatus(passed, { ...g, tactics: { both: 127 } }, 0, 0)).toBe('failed');
  expect(controlStatus(passed, { ...g, chains: { ...g.chains, b: false } }, 0, 0)).toBe('failed');
});

test('retain failures while diagnosing only the same complete pairs for both models', () => {
  const a = [...pair(1, 1, 1), ...pair(2, 0, 1), ...pair(3, 0, 0)];
  const b = [...pair(1, 0, 0), ...pair(2, 1, 1), ...pair(3, 1, 1)];
  a[0]!.score = null;
  b[5]!.score = null;
  expect(paired(a, b)).toBeNull();
  const d = completePairs(b, a);
  expect(d.excluded.map(x => x.seed)).toEqual([1, 3]);
  expect(d.estimate?.pairs).toBe(1);
  expect(d.estimate?.score).toBe(0.5);
  expect(() => completePairs(a.slice(2), b)).toThrow('Unequal');
});
