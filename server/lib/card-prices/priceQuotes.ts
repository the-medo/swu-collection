import type { CardList } from '../../../lib/swu-resources/types.ts';
import type { SetGalleryVariant } from '../../../shared/lib/setCardBatches.ts';
import type { BatchPriceSource } from '../../../types/SetBatchPrices.ts';

import { getPrintingFinishes, type PriceFinish } from '../../../shared/lib/cardPrintingFinishes.ts';
export { getPrintingFinishes, type PriceFinish } from '../../../shared/lib/cardPrintingFinishes.ts';
export interface BatchPriceQuote {
  cardId: string;
  variantId: string;
  finish: PriceFinish;
  price: string | null;
}
export interface BatchPriceImport {
  sourceType: BatchPriceSource;
  priceDay: string;
  prices: BatchPriceQuote[];
}

export const batchPriceFinish: Record<SetGalleryVariant, PriceFinish> = {
  standard: 'normal',
  'standard-foil': 'foil',
  hyperspace: 'normal',
  'hyperspace-foil': 'foil',
  showcase: 'foil',
  'standard-prestige': 'normal',
  'foil-prestige': 'foil',
  'serialized-prestige': 'foil',
  'weekly-play': 'normal',
  'weekly-play-foil': 'foil',
};

/** Unknown or shared-finish mappings prevent a product from being treated as single-finish. */
export function getProductFinishes(
  mappings: readonly { cardId: string; variantId: string; sourceProductId: string | null }[],
  cards: CardList,
) {
  const products = new Map<string, Set<PriceFinish>>();
  for (const mapping of mappings) {
    if (!mapping.sourceProductId) continue;
    const variant = cards[mapping.cardId]?.variants[mapping.variantId];
    const finishes = products.get(mapping.sourceProductId) ?? new Set<PriceFinish>();
    const mappedFinishes: PriceFinish[] = variant
      ? getPrintingFinishes(variant, cards[mapping.cardId]?.variants)
      : ['normal', 'foil'];
    for (const finish of mappedFinishes) finishes.add(finish);
    products.set(mapping.sourceProductId, finishes);
  }
  return products;
}
