import { expand } from '../eval/decks.ts';
import { readSplit, roster } from '../eval/manifest.ts';
import { canonicalOrder } from '../eval/storage.ts';
import { seeded, shuffled } from '../random.ts';
import { trainingPrior } from './prior.ts';
import { Posterior } from './posterior.ts';

// Independent of the arena. Use the same unseen suffix and the same small
// scoring floor for every model. Names absent from train form one unknown
// bucket, so even the evaluation vocabulary comes exclusively from train.
export function validateBeliefs(limit = 500, seed = 2481) {
  const prior = trainingPrior(),
    vocab = new Set(prior.cards);
  const manifest = readSplit('val-seen-leaders');
  const lists = roster(manifest, seed).slice(0, limit);
  const rng = seeded(seed);
  const row = () => ({ bits: 0, hits: 0 });
  const metrics = { uniform: row(), prior: row(), posterior: row() };
  const levels: Record<string, number> = {};
  let targets = 0,
    unseen = 0;
  for (const entry of lists) {
    const cards = shuffled(expand(entry), rng);
    const prefix = cards.slice(0, 4),
      suffix = cards.slice(4, 12);
    const model = new Posterior(prior, entry.leader, entry.base);
    const uniform = new Posterior(prior, entry.leader, entry.base, undefined, true);
    const initial = model.expectedCopies();
    const counts = new Map<string, number>();
    for (const id of prefix) {
      const n = (counts.get(id) ?? 0) + 1;
      counts.set(id, n);
      model.see(id, n);
    }
    levels[model.level] = (levels[model.level] ?? 0) + 1;
    targets += suffix.length;
    unseen += suffix.filter(id => !vocab.has(id)).length;
    function score(mass: Map<string, number>, m: ReturnType<typeof row>) {
      const total = [...mass.values()].reduce((a, b) => a + b, 0);
      const top = new Set(
        [...mass]
          .sort(([a, x], [b, y]) => y - x || canonicalOrder(a, b))
          .slice(0, 12)
          .map(([id]) => id),
      );
      for (const id of suffix) {
        const p = (0.995 * (mass.get(id) ?? 0)) / total + 0.005 / (vocab.size + 1);
        m.bits -= Math.log2(p);
        if (top.has(id)) m.hits++;
      }
    }
    score(uniform.expectedCopies(), metrics.uniform);
    score(initial, metrics.prior);
    score(model.expectedCopies(), metrics.posterior);
  }
  const format = (m: ReturnType<typeof row>) => ({
    bitsPerCard: m.bits / targets,
    top12: m.hits / targets,
  });
  return {
    trainingHash: prior.trainingHash,
    validationHash: manifest.hash,
    seed,
    lists: lists.length,
    prefix: 4,
    targets,
    unseen,
    levels,
    uniform: format(metrics.uniform),
    prior: format(metrics.prior),
    posterior: format(metrics.posterior),
  };
}
if (import.meta.main) console.log(JSON.stringify(validateBeliefs()));
