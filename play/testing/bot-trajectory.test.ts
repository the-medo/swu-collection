import { test, expect } from 'bun:test';
import { policyWeights } from '../bot/agent.ts';
import { unpack } from '../bot/nn/wire.ts';
import { trajectory } from '../bot/training/trajectory.ts';
import { overlaps } from '../bot/training/mix.ts';
import { train, syntheticPrior } from './bot-positions.ts';

test('a chunk includes real resource visits, opening choices and seat-relative targets', () => {
  const game = trajectory(
    {
      index: 0,
      seed: 581,
      a: train.entries[0]!,
      b: train.entries[1]!,
      sources: ['tournament', 'tournament'],
    },
    { part: 'train', held: new Set(), ms: 100, work: 16, prior: syntheticPrior },
  );
  expect(game.bytes.readUInt32LE(0)).toEqual(game.bytes.length - 4);
  const data = Buffer.from(Bun.gunzipSync(game.bytes.subarray(4)));
  const end = 4 + data.readUInt32LE(0);
  const { version, rows, result } = JSON.parse(data.toString('utf8', 4, end));
  expect(version).toBe(2);
  const positions = [...unpack(data.subarray(end))];
  expect(positions.length).toBe(rows.length);
  for (const key of [
    'initiative',
    'mulligan',
    'action/puct',
    'setup-resource/puct',
    'regroup-resource/puct',
  ])
    expect(game.counts[key]).toBeGreaterThan(0);
  expect(game.audited).toBeGreaterThan(0);
  for (const [i, p] of positions.entries()) {
    const row = rows[i];
    expect(row.pi.length).toBe(p.a);
    expect(row.pi.reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(1);
    expect(row.pi[row.played]).toBeGreaterThan(0);
    expect(row.pi[row.teacher]).toBeGreaterThan(0);
    expect(row.q === null).toBe(!row.visits);
    if (row.visits) {
      expect(row.counts).toHaveLength(p.a);
      expect(row.counts.every((n: number) => Number.isInteger(n) && n >= 0)).toBeTrue();
      expect(row.counts.reduce((sum: number, n: number) => sum + n, 0)).toBe(row.visits);
      const target = Float32Array.from(row.pi);
      for (const [j, probability] of target.entries()) {
        if (probability > 0) expect(row.counts[j]).toBeGreaterThan(0);
        if (j !== row.teacher) expect(probability).toBeLessThan(target[row.teacher]!);
      }
    } else expect(row.counts).toBeUndefined();
    expect(row.remaining).toBeGreaterThanOrEqual(0);
    expect(row.delta.length).toBe(2);
    expect(row.z).toBe(
      result.winner === null ? 0 : result.winner === ['A', 'B'][row.seat] ? 1 : -1,
    );
  }
});

test('reject a synthetic bridge by either title or copy similarity for the same leader', () => {
  const list = (size: number, quantity: number) => ({
    leader: 'L',
    base: 'B',
    deck: Array.from({ length: size }, (_, i) => ({
      cardId: String(i).padStart(3, '0'),
      quantity,
    })),
  });
  expect(overlaps(list(17, 1), list(20, 3))).toBeTrue();
  expect(overlaps(list(16, 3), list(20, 3))).toBeFalse();
  const b = list(20, 3);
  for (const c of b.deck.slice(16)) c.quantity = 1;
  expect(overlaps(list(16, 3), b)).toBeTrue();
  expect(overlaps({ ...b, leader: 'different' }, b)).toBeFalse();
});

test('PUCT weights preserve a unique teacher and soft near-ties without counting unsafe visits', () => {
  const edge = (visits: number, score: number, unsafe = false) => ({
    root: { visits },
    score,
    unsafe,
  });
  const ranked = [edge(2, 0.1), edge(18, 0.1), edge(9, 0.1), edge(9, -0.15), edge(80, -0.2, true)];
  const mass = policyWeights(ranked);
  expect(mass.slice(0, 3)).toEqual([19, 18, 9]);
  expect(mass[3]).toBeCloseTo(9 / Math.E);
  expect(mass[4]).toBe(0);
  expect(ranked.map(r => r.root.visits)).toEqual([2, 18, 9, 9, 80]);
  expect(policyWeights([edge(10, 0), edge(2, 0)])).toEqual([10, 2]);
  expect(policyWeights([edge(1, 0), edge(1, 0)])).toEqual([2, 1]);
  expect(policyWeights([edge(20, 0), edge(20, 0), edge(20, 0)])).toEqual([40, 20, 20]);
  // A risky winner does not make a nearly tied unsafe alternative sound.
  const risky = [edge(5, 0.6, true), edge(8, 0.59, true)];
  expect(policyWeights(risky)).toEqual([5, 0]);
  const withDefense = policyWeights([...risky, edge(4, 0.58)]);
  expect(withDefense[1]).toBe(0);
  expect(withDefense[2]).toBeGreaterThan(0);
  // All moves lose. Keep only the best completed position, even on a tie.
  expect(policyWeights([edge(1, -0.8, true), edge(24, -0.8, true)])).toEqual([1, 0]);
});
