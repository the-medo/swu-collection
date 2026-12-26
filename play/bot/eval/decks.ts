import { z } from 'zod';
import { bundledCatalog } from '../../cards/catalog.ts';
import { versions } from '../../engine/model.ts';
import { minimumDeckSize } from '../../engine/state.ts';
import { canonicalOrder, sha } from './storage.ts';

const id = z.string().min(1).max(120);
export const deckSchema = z.strictObject({
  leader: id,
  base: id,
  deck: z
    .array(z.strictObject({ cardId: id, quantity: z.number().int().min(1).max(120) }))
    .min(1)
    .max(120),
});
export type Deck = z.infer<typeof deckSchema>;
export type List = Deck & { id: string; weight: number };
export type Entry = List & { cluster: string };
export type Split =
  | 'train'
  | 'val-seen-leaders'
  | 'val-unseen-cards'
  | 'test-unseen-decks'
  | 'test-unseen-leaders'
  | 'test-unseen-cards';
export const splits: Split[] = [
  'train',
  'val-seen-leaders',
  'val-unseen-cards',
  'test-unseen-decks',
  'test-unseen-leaders',
  'test-unseen-cards',
];

export function expand(d: Deck) {
  return d.deck.flatMap(({ cardId, quantity }) => Array<string>(quantity).fill(cardId));
}

// Match initialState's two-player core-practice roles and base-specific size.
// Tournament identity, sideboards and all player data are deliberately absent.
export function listOf(input: Deck): List {
  const { leader, base } = input;
  if (bundledCatalog.find(leader)?.kind !== 'leader') throw new Error('leader');
  if (bundledCatalog.find(base)?.kind !== 'base') throw new Error('base');
  const deck = input.deck
    .map(({ cardId, quantity }) => ({ cardId, quantity }))
    .sort((a, b) => canonicalOrder(a.cardId, b.cardId));
  let size = 0;
  for (const [i, row] of deck.entries()) {
    const d = bundledCatalog.find(row.cardId);
    if (!d || !['unit', 'upgrade', 'event'].includes(d.kind) || ('token' in d && d.token))
      throw new Error('mainboard');
    if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.cardId === deck[i - 1]?.cardId)
      throw new Error('quantity');
    size += row.quantity;
  }
  if (size < minimumDeckSize({ versions }, base) || size > 120) throw new Error('size');
  return { leader, base, deck, id: sha(JSON.stringify([leader, base, deck])), weight: 1 };
}
export function deduplicate(lists: Iterable<List>): List[] {
  const byId = new Map<string, List>();
  for (const list of lists) {
    const previous = byId.get(list.id);
    if (previous) previous.weight += list.weight;
    else byId.set(list.id, { ...list });
  }
  return [...byId.values()].sort((a, b) => canonicalOrder(a.id, b.id));
}
