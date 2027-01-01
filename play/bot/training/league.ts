import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { seeded, shuffled } from '../random.ts';
import { storage } from '../eval/storage.ts';
import type { Network } from '../nn/network.ts';
import { baseline } from './baseline.ts';
import { RemoteNetwork } from './remote.ts';

const member = z.strictObject({
  name: z.string().regex(/^(?!test-)[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/),
  pin: z.string().regex(/^[0-9a-f]{64}$/),
});
export const leagueSchema = z.strictObject({
  generation: z.number().int().positive(),
  current: member,
  past: z.array(member),
  anchor: z.literal(baseline),
  alpha: z.number().min(0).max(1),
});
export type League = z.infer<typeof leagueSchema>;
type Member = League['current'];
const pools = [
  'latest',
  'latest',
  'latest',
  'latest',
  'latest',
  'latest',
  'past',
  'past',
  'past',
  'anchor',
] as const;

// Each 10-game block has the exact mixture. Draw a past opponent with
// linearly increasing weight by promotion order. In a one-member league
// only the warm start is available for the past slots.
export function opponentFor(league: League, seed: number, index: number) {
  const rng = seeded(seed ^ Math.imul(0x35d17, 1 + Math.floor(index / 10)));
  const pool = shuffled(pools, rng)[index % 10]!;
  const seat = (seed ^ index) & 1 ? ('A' as const) : ('B' as const);
  if (pool === 'anchor') return { seat, pool, name: 'ef22785e', pin: baseline };
  let opponent = league.current;
  if (pool === 'past' && league.past.length) {
    const n = league.past.length;
    let draw = seeded(seed ^ Math.imul(0x51ac77, index + 1))((n * (n + 1)) / 2);
    for (const [i, entry] of league.past.entries()) {
      if ((draw -= i + 1) < 0) {
        opponent = entry;
        break;
      }
    }
  }
  return { seat, pool, name: opponent.name, pin: opponent.pin };
}

export type ExpertGame = {
  opponent: ReturnType<typeof opponentFor>;
  alpha: number;
  current: Network;
  other?: Network;
};

// A synchronous actor has just one request in flight, even when it
// alternates between two opponents. Reuse its transport across the league.
export function leagueClient(league: League, seed: number, port: number) {
  const worker = new Worker(join(import.meta.dir, 'transport.ts'));
  const networks = new Map<string, RemoteNetwork>();
  const connect = (entry: Member) => {
    if (!networks.has(entry.pin)) {
      const net = new RemoteNetwork(join(storage, 'models', entry.name, 'export'), port, worker);
      if (net.text || net.pin !== entry.pin) throw new Error('League model mismatch');
      networks.set(entry.pin, net);
    }
    return networks.get(entry.pin)!;
  };
  return {
    game(index: number): ExpertGame {
      const opponent = opponentFor(league, seed, index);
      return {
        opponent,
        alpha: league.alpha,
        current: connect(league.current),
        other: opponent.pool === 'anchor' ? undefined : connect(opponent),
      };
    },
    close: () => worker.terminate(),
  };
}
