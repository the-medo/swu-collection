import type { RandomSource } from '../../host/session.ts';
import { cardDefinition } from '../../cards/registry.ts';
import { aspectPenalty } from '../../engine/state.ts';
import { bundledCatalog } from '../../cards/catalog.ts';
import { shuffled } from '../random.ts';
import { expand, type Deck } from '../eval/decks.ts';
import { indexes, type Prior } from './prior.ts';
import { canonicalOrder } from '../eval/storage.ts';

function tally(ids: readonly string[]) {
  const count = new Map<string, number>();
  for (const id of ids) count.set(id, (count.get(id) ?? 0) + 1);
  return count;
}
export function remainder(ids: readonly string[], accounted: readonly string[], exact = false) {
  const count = tally(accounted);
  const out: string[] = [];
  for (const id of ids) {
    const n = count.get(id) ?? 0;
    if (n === 0) out.push(id);
    else count.set(id, n - 1);
  }
  if (exact && [...count.values()].some(n => n > 0))
    throw new Error('Public card missing from supplied deck');
  return out;
}

type Candidate = { cards: string[]; counts: Map<string, number>; log: number };
// Deterministic weighted stratified sample. Bound per-game posterior work
// on popular leaders without excluding low-frequency cards from smoothing.
function representatives(prior: Prior, indices: number[], limit: number) {
  const total = indices.reduce((s, i) => s + prior.weights[i]!, 0);
  if (indices.length <= limit) return indices.map(i => ({ i, mass: prior.weights[i]! / total }));
  const chosen = new Map<number, number>();
  let seen = 0,
    p = 0;
  for (const i of indices) {
    seen += prior.weights[i]!;
    while (p < limit && (p + 0.5) * total < seen * limit) {
      chosen.set(i, (chosen.get(i) ?? 0) + 1);
      p++;
    }
  }
  return [...chosen].map(([i, count]) => ({ i, mass: count / limit }));
}

export class Posterior {
  readonly level: 'exact' | 'leader' | 'pair' | 'generic' | 'open' | 'uniform';
  private readonly candidates: Candidate[] = [];
  private readonly observed = new Map<string, number>();
  private readonly generic: string[];
  private probabilities: number[] = [];
  private predictions?: Map<string, number>;
  private background?: Map<string, number>;
  constructor(prior: Prior, leader: string, base: string, open?: Deck, uniform = false) {
    if (open && uniform) throw new Error('Uniform control requires a closed list');
    if (open && (open.leader !== leader || open.base !== base)) throw new Error('Wrong open list');
    const pools = indexes(leader, base).map(key => prior.buckets[key] ?? []);
    const first = pools.findIndex(p => p.length > 0);
    if (first < 0) throw new Error('Empty prior');
    this.level = uniform
      ? 'uniform'
      : open
        ? 'open'
        : (['exact', 'leader', 'pair', 'generic'] as const)[first]!;
    const have = [...cardDefinition(leader).aspects, ...cardDefinition(base).aspects];
    const compatible = prior.cards.filter(id => !aspectPenalty(cardDefinition(id).aspects, have));
    this.generic = compatible.length ? compatible : prior.cards;
    if (uniform) return;
    if (open) {
      const cards = expand(open);
      this.candidates.push({ cards, counts: tally(cards), log: 0 });
    } else {
      const weights = new Map<number, number>();
      for (let i = first; i < pools.length; i++) {
        const indices = pools[i]!;
        if (!indices.length) continue;
        const mass = i === first ? 1 : i === 3 ? 0.015 : i === 2 ? 0.06 : 0.22;
        for (const row of representatives(prior, indices, i === first ? 150 : 48)) {
          weights.set(row.i, (weights.get(row.i) ?? 0) + mass * row.mass);
        }
      }
      for (const [i, w] of weights) {
        const cards = prior.decks[i]!.map(n => prior.cards[n]!);
        this.candidates.push({ cards, counts: tally(cards), log: Math.log(w) });
      }
    }
    this.normalize();
  }
  private normalize() {
    const max = Math.max(...this.candidates.map(c => c.log));
    const weights = this.candidates.map(c => Math.exp(c.log - max));
    const total = weights.reduce((a, b) => a + b, 0);
    this.probabilities = weights.map(w => w / total);
    this.predictions = undefined;
  }
  // Evidence is a lower bound on distinct copies. Seeing a discarded card
  // again after recursion is not another independent observation.
  see(id: string, count = 1) {
    const known = this.observed.get(id) ?? 0;
    if (count <= known || this.level === 'open' || this.level === 'uniform') return;
    this.observed.set(id, count);
    // A public card is informative about a deck family, even when a
    // specific training list omitted that card. Smooth the likelihood
    // toward the initial archetype distribution as well as the card pool.
    this.background ??= this.expectedCopies();
    const archetype = (this.background.get(id) ?? 0) / 50;
    const background = this.generic.includes(id) ? 1 / this.generic.length : 1e-5;
    for (const c of this.candidates) {
      for (let i = known; i < count; i++) {
        const hits = Math.max(0, (c.counts.get(id) ?? 0) - i);
        c.log += Math.log((0.45 * hits) / c.cards.length + 0.45 * archetype + 0.1 * background);
      }
    }
    this.normalize();
  }
  expectedCopies() {
    if (!this.predictions) {
      const mass = new Map<string, number>();
      for (const [i, c] of this.candidates.entries())
        for (const [id, n] of c.counts) {
          mass.set(id, (mass.get(id) ?? 0) + n * this.probabilities[i]!);
        }
      if (this.level !== 'open') {
        // Match the sampling mixture. Every in-aspect card gets a small
        // share even when absent from the particular representative lists.
        const empirical = [...mass.values()].reduce((a, b) => a + b, 0);
        const reserve = (this.level === 'uniform' ? 50 : 0.02 * empirical) / this.generic.length;
        for (const [id, n] of mass) mass.set(id, 0.98 * n);
        for (const id of this.generic) mass.set(id, (mass.get(id) ?? 0) + reserve);
      }
      this.predictions = mass;
    }
    return this.predictions;
  }
  names(limit = 10) {
    const top = [...this.expectedCopies()].sort(([a, x], [b, y]) => y - x || canonicalOrder(a, b));
    const names = new Set<string>(),
      ids: string[] = [];
    for (const [id] of top) {
      const title = bundledCatalog.title(id);
      if (!title || names.has(title)) continue;
      names.add(title);
      ids.push(id);
      if (ids.length === limit) break;
    }
    return ids;
  }
  draw(n: number, accounted: string[], rng: RandomSource) {
    if (this.level === 'uniform')
      return Array.from({ length: n }, () => this.generic[rng(this.generic.length)]!);
    let value = rng(2 ** 32) / 2 ** 32;
    const i = this.probabilities.findIndex(p => (value -= p) < 0);
    const list = this.candidates[i < 0 ? this.candidates.length - 1 : i]!;
    const exact = this.level === 'open';
    const out = remainder(list.cards, accounted, exact);
    if (exact && out.length !== n) throw new Error('Open deck size mismatch');
    while (out.length < n) out.push(this.generic[rng(this.generic.length)]!);
    if (!exact)
      for (let k = 0; k < out.length; k++)
        if (rng(50) === 0) out[k] = this.generic[rng(this.generic.length)]!;
    return shuffled(out, rng).slice(0, n);
  }
}
