import { test, expect } from 'bun:test';
import { playGame } from '../bot/eval/arena.ts';
import { schedule, runShard, replayMatch, verifyLosses } from '../bot/eval/worker.ts';
import { listOf } from '../bot/eval/decks.ts';
import { summary } from '../bot/eval/ratings.ts';
import { ids } from './helpers.ts';

const deck = listOf({
  base: ids.base,
  leader: ids.leader,
  deck: [
    { cardId: ids.marine, quantity: 25 },
    { cardId: ids.trooper, quantity: 25 },
  ],
});
const one = { ...deck, cluster: deck.id };
const anchor = { id: 'greedy', budget: 1 };
const jobs = schedule(
  'match',
  { split: 'custom', hash: 'demo', cards: [], entries: [one] },
  anchor,
  anchor,
  { seed: 912, pairs: 2, offset: 0, openList: false },
);

test('one failed seat records an error and a successful prefix, never retries, and leaves independent jobs scheduled', () => {
  const seen: string[] = [];
  const data = runShard(jobs, (a, b, x, y, seat, opts) => {
    seen.push([opts.seed, seat].join('/'));
    if (seat === 'B') return playGame(a, b, x, y, seat, opts);
    const broken = {
      name: 'broken',
      create: () => ({
        decide() {
          throw new Error('inference failed');
        },
      }),
    };
    return playGame(a, b, broken, broken, seat, opts);
  });
  expect(seen).toEqual(jobs.flatMap(j => [j.seed + '/A', j.seed + '/B']));
  expect(data.failures?.map(x => x.index)).toEqual([0, 1]);
  expect(data.failure?.message).toContain('inference failed');
  expect(data.failure?.game.score).toBeNull();
  expect(data.failure?.game.inputDigest).toHaveLength(64);
  expect(summary(data.results.map(x => x.game))).toMatchObject({
    games: 4,
    errors: 2,
    finished: 2,
  });
  expect(() => replayMatch(jobs[0]!, data.failure!.game)).toThrow('incomplete');
  expect(() =>
    runShard(jobs, () => {
      throw new Error('outside arena');
    }),
  ).toThrow('outside arena');
});

test('replays verify the original deck pair, result and exact input digest before acceptance', async () => {
  const data = runShard(jobs.slice(0, 1));
  expect(data.failures).toBeUndefined();
  expect(data.losses).toHaveLength(1);
  const loss = data.losses[0]!;
  const game = loss.game;
  expect(replayMatch(jobs[0]!, game).game.inputDigest).toBe(game.inputDigest);
  expect(() => replayMatch(jobs[0]!, { ...game, inputDigest: 'tampered' })).toThrow(
    'Divergent replay',
  );
  expect(() => replayMatch(jobs[1]!, game)).toThrow('Wrong');
  await expect(verifyLosses([], data.losses, 1)).rejects.toThrow('Unmatched loss');
  expect(await verifyLosses(jobs, data.losses, 1)).toMatchObject({
    verified: 1,
    commands: game.commands,
  });
});
