import { versions } from '../../engine/model.ts';
import { minimumDeckSize, aspectPenalty } from '../../engine/state.ts';
import type { RandomSource } from '../../host/session.ts';
import { cardDefinition } from '../../cards/registry.ts';
import { roster, readSplit, type Manifest } from '../eval/manifest.ts';
import { expand, listOf, type Deck, type Entry } from '../eval/decks.ts';
import { seeded, shuffled } from '../random.ts';
import { trainingPrior, type Prior } from '../beliefs/prior.ts';
import { sha } from '../eval/storage.ts';

export const splits = ['train', 'val-seen-leaders', 'val-unseen-cards'] as const;
export type Partition = (typeof splits)[number];
export type Origin = 'tournament' | 'mutated' | 'synergy' | 'random' | 'validation';
export type Pairing = {
  index: number;
  seed: number;
  a: Entry;
  b: Entry;
  sources: [Origin, Origin];
};
const mix: Origin[] = [
  ...Array(10).fill('tournament'),
  ...Array(5).fill('mutated'),
  ...Array(3).fill('synergy'),
  'random',
  'random',
];

function size(base: string) {
  return 44 + minimumDeckSize({ versions }, base);
}
function isLegal(x: Entry) {
  return x.deck.every(c => c.quantity <= 3) && expand(x).length >= size(x.base);
}

// Same threshold as the original clusterer, for both sets and multisets.
// The training data is already component-disjoint. Newly synthesized lists
// must not bridge to a validation component either.
export function overlaps(list: Deck, other: Deck) {
  if (list.leader !== other.leader) return false;
  let i = 0,
    j = 0,
    set = 0,
    copies = 0;
  while (i < list.deck.length && j < other.deck.length) {
    const x = list.deck[i]!,
      y = other.deck[j]!;
    if (x.cardId === y.cardId) {
      set++;
      copies += Math.min(x.quantity, y.quantity);
      i++;
      j++;
    } else if (x.cardId < y.cardId) i++;
    else j++;
  }
  const count = (d: Deck) => d.deck.reduce((s, c) => s + c.quantity, 0);
  return (
    37 * set >= 17 * (list.deck.length + other.deck.length) ||
    37 * copies >= 17 * (count(list) + count(other))
  );
}
function candidates(id: string) {
  const d = cardDefinition(id);
  if (!('cost' in d) || !['unit', 'upgrade', 'event'].includes(d.kind))
    throw new Error('Bad training pool');
  return { id, traits: d.traits, cost: d.cost, unit: d.kind === 'unit', aspects: d.aspects };
}
type Candidate = ReturnType<typeof candidates>;
function generated(anchor: Entry, source: Origin, pool: Candidate[], rng: RandomSource) {
  const { leader, base } = anchor;
  const meta = cardDefinition(leader);
  const provided = [...meta.aspects, ...cardDefinition(base).aspects];
  const compatible = pool.filter(x => !aspectPenalty(x.aspects, provided));
  const synergy = compatible.filter(x => x.traits.some(t => meta.traits.includes(t)));
  const counts = new Map<string, number>();
  const original = expand(anchor);
  const wanted = source === 'mutated' ? original.length : size(base);
  const excluded = new Set<string>();
  if (source === 'mutated') {
    const swap = 3 + rng(6);
    for (const id of original) excluded.add(id);
    for (const id of shuffled(original, rng).slice(swap)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const start = [...counts.values()].reduce((s, n) => s + n, 0);
  for (let i = start; i < wanted; i++) {
    const curve = rng(10);
    const target = curve < 4 ? 1 + rng(2) : curve < 8 ? 3 + rng(2) : 5 + rng(4);
    const unit = rng(10) < 7;
    // A minority of splashes adds rare mechanics to the legal-random pool.
    const options =
      source === 'synergy' && synergy.length > 8 && rng(10) < 7
        ? synergy
        : source === 'random' && rng(10) < 2
          ? pool
          : compatible;
    let chosen: Candidate | undefined,
      best = -Infinity;
    for (let trial = 0; trial < 24; trial++) {
      const group = trial < 16 && options.length ? options : pool;
      const c = group[rng(group.length)]!;
      if ((counts.get(c.id) ?? 0) >= 3 || excluded.has(c.id)) continue;
      const score =
        Number(c.unit === unit) * 2 -
        Math.abs(c.cost - target) -
        (group === pool && options !== pool ? 5 : 0);
      if (score > best) {
        chosen = c;
        best = score;
      }
      if (best === 2) break;
    }
    if (!chosen) throw new Error('No eligible replacement');
    counts.set(chosen.id, 1 + (counts.get(chosen.id) ?? 0));
  }
  const result = listOf({
    leader,
    base,
    deck: [...counts].map(([cardId, quantity]) => ({ cardId, quantity })),
  });
  return { ...result, cluster: result.id };
}

export function schedule(seed: number, games: number, validation: number) {
  return scheduleFrom(
    seed,
    games,
    validation,
    readSplit('train'),
    readSplit('val-seen-leaders'),
    readSplit('val-unseen-cards'),
    trainingPrior(),
  );
}

export function scheduleFrom(
  seed: number,
  games: number,
  validation: number,
  train: Manifest,
  seen: Manifest,
  unseen: Manifest,
  prior: Prior,
) {
  if (
    train.split !== 'train' ||
    seen.split !== 'val-seen-leaders' ||
    unseen.split !== 'val-unseen-cards'
  )
    throw new Error('Invalid development manifests');
  if (
    !Number.isSafeInteger(games) ||
    games < 20 ||
    games % 10 ||
    !Number.isSafeInteger(validation) ||
    validation < 1
  )
    throw new Error('Use a multiple of 10 training games (>=20) and positive validation counts');
  const held = new Set(unseen.cards);
  if (held.size !== 50) throw new Error('Unexpected holdout size');
  const blocked = new Set<string>();
  const byLeader = new Map<string, Entry[]>();
  for (const e of [...seen.entries, ...unseen.entries]) {
    blocked.add(e.cluster);
    if (!byLeader.has(e.leader)) byLeader.set(e.leader, []);
    byLeader.get(e.leader)!.push(e);
  }
  const allowed = new Set<string>();
  for (const e of train.entries) {
    if (blocked.has(e.cluster)) throw new Error('Training and validation share a cluster');
    for (const id of [e.leader, e.base, ...e.deck.map(x => x.cardId)]) allowed.add(id);
  }
  if (
    prior.trainingHash !== train.hash ||
    prior.cards.some(id => !allowed.has(id)) ||
    [...held].some(id => allowed.has(id))
  )
    throw new Error('Incompatible training pool');
  const pool = prior.cards.map(candidates);
  const lists = roster(train, seed).filter(isLegal);
  const rng = seeded(seed);
  const leaders = new Map<string, number>();
  const nonTournament = shuffled(lists, rng);
  let tournament = 0,
    alternates = 0;
  const draw = (source: Origin) => {
    if (source === 'tournament') {
      for (let attempt = 0; attempt < lists.length; attempt++) {
        const anchor = lists[tournament++ % lists.length]!;
        const count = 1 + (leaders.get(anchor.leader) ?? 0);
        if (count > games * 0.05) continue;
        leaders.set(anchor.leader, count);
        return anchor;
      }
      throw new Error('Unable to build a disjoint list');
    }
    for (let attempt = 0; attempt < 32; attempt++) {
      const anchor = nonTournament[alternates++ % nonTournament.length]!;
      const list = generated(anchor, source, pool, rng);
      if ((byLeader.get(list.leader) ?? []).some(e => overlaps(list, e))) continue;
      return list;
    }
    throw new Error('Unable to build a disjoint list');
  };
  const encountered = new Set<string>();
  const training: Pairing[] = [];
  const counts: Record<Origin, number> = {
    tournament: 0,
    mutated: 0,
    synergy: 0,
    random: 0,
    validation: 0,
  };
  for (let block = 0; block < games; block += 10) {
    const labels = shuffled(mix, rng);
    for (let j = 0; j < 20; j += 2) {
      const sources: [Origin, Origin] = [labels[j]!, labels[j + 1]!];
      const a = draw(sources[0]),
        b = draw(sources[1]);
      for (const src of sources) counts[src]++;
      for (const list of [a, b]) {
        if (!isLegal(list)) throw new Error('Invalid training list');
        for (const id of [list.leader, list.base, ...list.deck.map(c => c.cardId)]) {
          if (!allowed.has(id) || held.has(id)) throw new Error('Forbidden card in training deck');
          encountered.add(id);
        }
      }
      training.push({ index: training.length, seed: rng(2 ** 32), a, b, sources });
    }
  }
  function evaluation(manifest: typeof seen, salt: number) {
    const entries = roster(manifest, seed ^ salt),
      random = seeded(seed ^ salt);
    return Array.from(
      { length: validation },
      (_, index): Pairing => ({
        index,
        seed: random(2 ** 32),
        a: entries[(2 * index) % entries.length]!,
        b: entries[(2 * index + 1) % entries.length]!,
        sources: ['validation', 'validation'],
      }),
    );
  }
  const jobs: Record<Partition, Pairing[]> = {
    train: training,
    'val-seen-leaders': evaluation(seen, 1101),
    'val-unseen-cards': evaluation(unseen, 1703),
  };
  return {
    jobs,
    held: [...held],
    audit: {
      trainHash: train.hash,
      seenHash: seen.hash,
      unseenHash: unseen.hash,
      held: held.size,
      allowed: allowed.size,
      encountered: encountered.size,
      counts,
      leaders: leaders.size,
      largestLeaderShare: Math.max(...leaders.values()) / games,
      scheduleHash: sha(JSON.stringify(indexOf(jobs))),
    },
  };
}

// Use the very same deck filters and holdout checks as distillation.
// Expert generations reuse a frozen dev set and schedule no validation games.
export function expertSchedule(seed: number, games: number) {
  const plan = schedule(seed, games, 1);
  plan.jobs['val-seen-leaders'] = [];
  plan.jobs['val-unseen-cards'] = [];
  plan.audit.scheduleHash = sha(JSON.stringify(indexOf(plan.jobs)));
  return plan;
}

function indexOf(jobs: Record<Partition, Pairing[]>) {
  return splits.map(split => jobs[split].map(j => [j.a.id, j.b.id, j.seed, j.sources]));
}

// Independent scheduled identities for the offline audit of time-limited data.
if (import.meta.main) {
  const [seed, games, validation] = process.argv.slice(2).map(Number);
  console.log(JSON.stringify(indexOf(schedule(seed!, games!, validation!).jobs)));
}
