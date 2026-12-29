import { test, expect } from 'bun:test';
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
  const { rows, result } = JSON.parse(data.toString('utf8', 4, end));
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
