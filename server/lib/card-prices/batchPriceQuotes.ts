import type { CardList } from '../../../lib/swu-resources/types.ts';
import { CardPriceSourceType } from '../../../types/CardPrices.ts';
import {
  getPrintingFinishes,
  getProductFinishes,
  type BatchPriceImport,
  type BatchPriceQuote,
} from './priceQuotes.ts';
import {
  priceString,
  selectCardmarketPricing,
  selectTcgPlayerPricing,
  tcgPlayerHeadlinePrice,
  type CardmarketGuide,
  type TcgPlayerGuide,
} from './priceGuideParsing.ts';

export interface BatchPriceMapping {
  cardId: string;
  variantId: string;
  sourceProductId: string | null;
}

/** Shared by live imports and historical backfills; never writes individual-card prices. */
export function cardmarketBatchQuotes(
  guide: CardmarketGuide,
  mappings: readonly BatchPriceMapping[],
  cards: CardList,
): BatchPriceImport {
  const productFinishes = getProductFinishes(mappings, cards);
  const prices: BatchPriceQuote[] = [];
  for (const mapping of mappings) {
    if (!mapping.sourceProductId) continue;
    const product = guide.products[mapping.sourceProductId];
    const variant = cards[mapping.cardId]?.variants[mapping.variantId];
    if (!product || !variant) continue;
    const finishes = getPrintingFinishes(variant, cards[mapping.cardId]?.variants);
    const exclusivelyFoil =
      productFinishes.get(mapping.sourceProductId)?.size === 1 && finishes[0] === 'foil';
    for (const finish of finishes) {
      const quote = selectCardmarketPricing(product, finish, exclusivelyFoil);
      prices.push({
        cardId: mapping.cardId,
        variantId: mapping.variantId,
        finish,
        price: priceString(quote.low),
      });
    }
  }
  return { sourceType: CardPriceSourceType.CARDMARKET, priceDay: guide.priceDay, prices };
}

export function tcgplayerBatchQuotes(
  guide: TcgPlayerGuide,
  mappings: readonly BatchPriceMapping[],
  cards: CardList,
): BatchPriceImport {
  const productFinishes = getProductFinishes(mappings, cards);
  const prices: BatchPriceQuote[] = [];
  for (const mapping of mappings) {
    if (!mapping.sourceProductId) continue;
    const product = guide.products[mapping.sourceProductId];
    const variant = cards[mapping.cardId]?.variants[mapping.variantId];
    if (!product?.length || !variant) continue;
    for (const finish of getPrintingFinishes(variant, cards[mapping.cardId]?.variants)) {
      const exclusive = productFinishes.get(mapping.sourceProductId);
      const quote = selectTcgPlayerPricing(
        product,
        finish,
        exclusive?.size === 1 && exclusive.has(finish),
      );
      if (quote)
        prices.push({
          cardId: mapping.cardId,
          variantId: mapping.variantId,
          finish,
          price: priceString(tcgPlayerHeadlinePrice(quote)),
        });
    }
  }
  return { sourceType: CardPriceSourceType.TCGPLAYER, priceDay: guide.priceDay, prices };
}
