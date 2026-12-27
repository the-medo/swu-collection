import { compress } from '../bot/beliefs/prior.ts';
import { listOf, type Deck } from '../bot/eval/decks.ts';
import { ids } from './helpers.ts';

export const tinyDeck = (
  leader: string = ids.leader,
  base: string = ids.base,
  ...cards: string[]
): Deck => ({
  leader,
  base,
  deck: cards.map(cardId => ({ cardId, quantity: 3 })),
});
export const training = [
  tinyDeck(ids.leader, ids.base, ids.marine, ids.trooper, ids.fighter, 'open-fire', 'at-st'),
  tinyDeck(
    ids.leader,
    ids.base,
    ids.marine,
    ids.consular,
    ids.racer,
    'sneak-attack',
    'rogue-operative',
  ),
];
export const train = {
  split: 'train' as const,
  hash: 'synthetic',
  cards: [],
  entries: training.map(d => ({ ...listOf(d), cluster: d.deck[1]!.cardId })),
};
export const syntheticPrior = compress(train);
