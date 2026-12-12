import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { cardList } from '../../db/lists.ts';
import { cardVariantPrice, type CardVariantPrice } from '../../db/schema/card_variant_price.ts';
import { transformPricingObjectToCardMarketPriceData } from './transform-pricing-object.ts';
import type { BatchPriceImport } from './priceQuotes.ts';
import { cardmarketBatchQuotes } from './batchPriceQuotes.ts';
import { legacyCardmarketPricing, priceString, type CardmarketGuide } from './priceGuideParsing.ts';
import { persistPairedPrices } from './persistPairedPrices.ts';

export async function pairCardmarketPricesToDatabase(
  guide: CardmarketGuide,
): Promise<BatchPriceImport> {
  const mappings = await db
    .select()
    .from(cardVariantPrice)
    .where(eq(cardVariantPrice.sourceType, 'cardmarket'));
  const updates: CardVariantPrice[] = [];
  const updatedAt = new Date();
  for (const mapping of mappings) {
    if (!mapping.sourceProductId) continue;
    const product = guide.products[mapping.sourceProductId];
    if (!product) continue;
    // Preserve the established single-variant headline price outside batch histories.
    const quote = legacyCardmarketPricing(product);
    const data = transformPricingObjectToCardMarketPriceData(quote);
    updates.push({
      ...mapping,
      updatedAt,
      data: JSON.stringify(data),
      price: priceString(data.fromPrice) ?? '0.00',
    });
  }
  await persistPairedPrices(updates);
  return cardmarketBatchQuotes(guide, mappings, cardList);
}
