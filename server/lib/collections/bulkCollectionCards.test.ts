import { expect, test } from 'bun:test';
import { indexCardPrintings } from '../../../shared/lib/cardGroupPrintings.ts';
import { getSetPrintings, setGalleryVariantLabels } from '../../../shared/lib/setCardBatches.ts';
import { SwuRarity, SwuSet } from '../../../types/enums.ts';
import { cardList } from '../../db/lists.ts';
import { selectBulkPrintings } from './bulkCollectionCards.ts';

const sets = Object.values(SwuSet);
const rarities = Object.values(SwuRarity);
const printings = [...indexCardPrintings(cardList).values()];

test('bulk selection agrees with the set gallery for each individual printing and finish', () => {
  for (const treatment of ['standard', 'standard-foil', 'hyperspace', 'hyperspace-foil'] as const) {
    const label = setGalleryVariantLabels[treatment].replace(' Foil', ' FOIL');
    const selected = selectBulkPrintings(cardList, { sets, rarities, variants: [label] });
    // Check eligibility before the gallery collapses multiple printings of one card for display.
    const expected = printings
      .filter(
        p =>
          sets.includes(p.variant.set) &&
          getSetPrintings([p], p.variant.set, 'all', treatment).length,
      )
      .map(({ card, variant }) => ({
        cardId: card.cardId,
        variantId: variant.variantId,
        foil: treatment.endsWith('-foil'),
      }));
    expect(selected).toEqual(expected);
  }
});

test('bulk choices respect set and rarity and never pull in Prestige, promos or Showcases', () => {
  const filters = {
    sets: [SwuSet.JTL],
    rarities: [SwuRarity.LEGENDARY],
    variants: ['Hyperspace FOIL', 'Hyperspace Foil', 'Hyperspace FOIL'],
  };
  const selected = selectBulkPrintings(cardList, filters);
  expect(selected.length).toBeGreaterThan(0);
  expect(new Set(selected.map(p => p.variantId)).size).toBe(selected.length);
  for (const { cardId, variantId, foil } of selected) {
    const card = cardList[cardId]!;
    expect(card.rarity).toBe(SwuRarity.LEGENDARY);
    expect(card.variants[variantId]).toMatchObject({
      set: SwuSet.JTL,
      variantName: 'Hyperspace Foil',
    });
    expect(foil).toBe(true);
  }
  expect(
    selectBulkPrintings(cardList, {
      sets,
      rarities,
      variants: ['Standard Prestige', 'Weekly Play', 'Showcase', 'Hyperspace extra'],
    }),
  ).toEqual([]);
});

test('shared numbers, separately numbered foils and incomplete finish flags stay distinct', () => {
  const selected = selectBulkPrintings(cardList, {
    sets,
    rarities,
    variants: ['Standard', 'Standard FOIL', 'Hyperspace', 'Hyperspace FOIL'],
  });
  const vader = (cardId: string, set: SwuSet) =>
    selected
      .filter(p => p.cardId === cardId && cardList[cardId]?.variants[p.variantId]?.set === set)
      .map(p => [cardList[cardId]!.variants[p.variantId]!.cardNo, p.foil]);
  expect(vader('darth-vader--commanding-the-first-legion', SwuSet.SOR)).toEqual([
    [87, false],
    [87, true],
    [351, false],
    [351, true],
  ]);
  expect(vader('darth-vader--scourge-of-squadrons', SwuSet.JTL)).toEqual([
    [142, false],
    [404, false],
    [640, true],
    [876, true],
  ]);
  expect(vader('darth-vader--any-methods-necessary', SwuSet.HMW)).toEqual([
    [43, false],
    [315, false],
    [553, true],
  ]);
  expect(vader('darth-vader--useless-to-resist', SwuSet.IC27)).toEqual([
    [67, false],
    [256, false],
    [434, true],
  ]);
});
