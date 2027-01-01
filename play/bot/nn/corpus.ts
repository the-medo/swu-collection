// Fixed, train-only corpus for the speed and parity gates. The arena also
// runs auditHidden on the original (unsampled) state at every decision.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledCatalog } from '../../cards/catalog.ts';
import { precompute } from './card-features.ts';
import { Knowledge } from '../beliefs/knowledge.ts';
import { trainingPrior } from '../beliefs/prior.ts';
import { seatReader } from '../determinize.ts';
import { playGame } from '../eval/arena.ts';
import { readSplit, roster } from '../eval/manifest.ts';
import { certain, type Policy } from '../eval/policy.ts';
import { expand } from '../eval/decks.ts';
import { options } from '../moves.ts';
import { profile } from '../profile.ts';
import { seeded } from '../random.ts';
import { capacity, storage } from '../eval/storage.ts';
import { encode } from './encode.ts';
import { loadText } from './text.ts';
import { pack } from './wire.ts';

const dir = join(storage, 'check'),
  lists = roster(readSplit('train'), 3527);
const elapsed: number[] = [],
  tokens: number[] = [],
  counts: number[] = [],
  records: Buffer[] = [];
const text = process.argv.includes('--text') ? loadText() : undefined;
const prior = trainingPrior();
precompute(bundledCatalog.data.cards);
const player: Policy = {
  name: 'seat test',
  create(setup) {
    const k = new Knowledge(setup, prior),
      own = expand(setup.own),
      plan = profile(setup.own);
    return {
      sample: seatReader(k, text),
      observe: v => k.observe(v),
      acted: (v, m) => k.acted(v, m),
      decide(t) {
        const s = t.sample!(seeded(t.seed));
        const legal = options(s, {
          seat: t.seat,
          profile: plan,
          names: k.beliefs.names(),
          avoid: new Set(),
        }).map(c => c.move);
        const belief = k.beliefs.expectedCopies();
        const start = performance.now();
        const p = encode(s, t.seat, legal, own, belief, text);
        elapsed.push(performance.now() - start);
        if (
          !p.entities.every(Number.isFinite) ||
          !p.actions.every(Number.isFinite) ||
          p.links.some(i => i < 0 || i >= p.n)
        )
          throw new Error('Invalid seat encoding');
        tokens.push(p.n);
        counts.push(p.a);
        if (records.length < 256 && tokens.length % 13 === 1) records.push(pack(p));
        return certain(legal[0]!);
      },
    };
  },
};
let audited = 0,
  games = 0;
while (audited < 3500) {
  const { game } = playGame(lists[2 * games]!, lists[2 * games + 1]!, player, player, 'A', {
    seed: 77101 + games,
  });
  audited += game.auditedPositions!;
  games++;
}
const stats = (xs: number[]) => {
  xs.sort((a, b) => a - b);
  return {
    mean: xs.reduce((a, b) => a + b) / xs.length,
    p50: xs[xs.length >> 1],
    p95: xs[Math.floor(xs.length * 0.95)],
    max: xs.at(-1),
  };
};
const binary = Buffer.concat(records);
capacity(binary.length + 4096);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, text ? 'B.swu' : 'A.swu'), binary);
const report = {
  text: !!text,
  games,
  audited,
  records: records.length,
  encodeMs: stats(elapsed),
  tokens: stats(tokens),
  actions: stats(counts),
};
console.log(JSON.stringify(report));
if (report.encodeMs.mean >= 0.25) throw new Error('Encoder speed gate failed');
