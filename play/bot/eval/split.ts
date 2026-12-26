import { seeded, shuffled } from '../random.ts';
import { splits, type Split, type Entry } from './decks.ts';
import type { Cluster } from './cluster.ts';
import { canonicalOrder } from './storage.ts';

export const recipe = {
  version: 1,
  seed: 0x5ab1e,
  leaders: 15,
  validationCards: 50,
  qualificationCards: 100,
};
export type Recipe = typeof recipe;
export function partition(components: Cluster[], settings: Recipe = recipe) {
  const rand = seeded(settings.seed);
  const groups = new Map<string, Cluster[]>();
  const owners = new Map<string, Set<Cluster>>();
  for (const c of components) {
    if (!groups.has(c.leader)) groups.set(c.leader, []);
    groups.get(c.leader)!.push(c);
    for (const list of c.lists)
      for (const { cardId } of list.deck) {
        if (!owners.has(cardId)) owners.set(cardId, new Set());
        owners.get(cardId)!.add(c);
      }
  }
  const total = components.length,
    train = Math.round(total * 0.75),
    seen = Math.round(total * 0.1);
  const assigned = new Map<Cluster, Split>();
  const place = (items: Iterable<Cluster>, split: Split) => {
    for (const c of items) {
      if (assigned.has(c) && assigned.get(c) !== split) throw new Error('Cross-split component');
      assigned.set(c, split);
    }
  };
  const held = new Set<string>();
  // Stratify by cluster count. Avoid singleton leaders and prohibit a giant
  // component family from consuming the entire qualification budget.
  const possible = shuffled([...groups], rand)
    .filter(([, cs]) => cs.length >= 2 && cs.length <= Math.max(3, Math.floor(0.012 * total)))
    .sort((a, b) => a[1].length - b[1].length);
  if (possible.length < settings.leaders) throw new Error('Not enough distinct leaders');
  for (let i = 0; i < settings.leaders; i++) {
    const index = Math.floor(((i + 0.5) * possible.length) / settings.leaders);
    const [leader, all] = possible[index]!;
    held.add(leader);
    place(all, 'test-unseen-leaders');
  }
  // An anchor allows every remaining leader to be observed in training.
  let anchors = 0;
  for (const [leader, cs] of groups)
    if (!held.has(leader)) {
      place([cs[rand(cs.length)]!], 'train');
      anchors++;
    }
  const heldCards = new Map<Split, string[]>();
  function reserveCards(name: Split, count: number, share: number) {
    if (!count) return;
    const target = Math.max(1, Math.round((share * total) / count));
    const pool = shuffled(
      [...owners].sort(([a], [b]) => canonicalOrder(a, b)),
      rand,
    ).sort((a, b) => Math.abs(a[1].size - target) - Math.abs(b[1].size - target));
    const cards: string[] = [];
    for (const [id, cs] of pool) {
      // Only whole clusters, and every example of a held card must land in
      // its designated partition. No card may contaminate an earlier split.
      if ([...cs].some(c => assigned.has(c) && assigned.get(c) !== name)) continue;
      if (![...cs].some(c => !assigned.has(c))) continue;
      place(cs, name);
      cards.push(id);
      if (cards.length === count) break;
    }
    if (cards.length !== count) throw new Error('Insufficient disjoint card holdouts');
    heldCards.set(name, cards.sort(canonicalOrder));
  }
  reserveCards('test-unseen-cards', settings.qualificationCards, 0.018);
  reserveCards('val-unseen-cards', settings.validationCards, 0.012);
  const free = shuffled(
    components.filter(c => !assigned.has(c)),
    rand,
  );
  if (anchors > train || free.length <= train - anchors + seen)
    throw new Error('Insufficient clusters to split');
  place(free.slice(0, train - anchors), 'train');
  place(free.slice(train - anchors, train - anchors + seen), 'val-seen-leaders');
  place(free.slice(train - anchors + seen), 'test-unseen-decks');
  const result = new Map<Split, Entry[]>(splits.map(name => [name, []]));
  for (const c of components) result.get(assigned.get(c)!)!.push(...c.lists);
  if (assigned.size !== total) throw new Error('Unassigned component');
  return { result, heldCards };
}
