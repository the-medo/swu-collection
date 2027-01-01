// Binary fixture for the learner's cross-language trajectory test. No trained
// network, tournament decks, shards or inference server are needed.
import type { Network } from '../bot/nn/network.ts';
import { baseline, prepareBaseline } from '../bot/training/baseline.ts';
import { trajectory } from '../bot/training/trajectory.ts';
import { syntheticPrior, train } from './bot-positions.ts';

const uniform: Network = {
  eval: rows => rows.map(p => ({ prior: Array(p.a).fill(1 / p.a), value: 0 })),
};
prepareBaseline();
for (const [index, pool] of (['past', 'anchor'] as const).entries()) {
  const game = trajectory(
    {
      index,
      seed: 581 + index,
      a: train.entries[0]!,
      b: train.entries[1]!,
      sources: ['tournament', 'tournament'],
    },
    {
      part: 'train',
      ms: 300,
      held: new Set(),
      prior: syntheticPrior,
      expert: {
        opponent: {
          pool,
          seat: 'B',
          name: pool === 'anchor' ? 'ef22785e' : 'past',
          pin: pool === 'anchor' ? baseline : 'a'.repeat(64),
        },
        current: uniform,
        other: pool === 'anchor' ? undefined : uniform,
        alpha: 0.5,
      },
    },
  );
  process.stdout.write(game.bytes);
}
