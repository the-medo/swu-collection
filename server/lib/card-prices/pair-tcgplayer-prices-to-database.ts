import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { cardList } from '../../db/lists.ts';
import { cardVariantPrice, type CardVariantPrice } from '../../db/schema/card_variant_price.ts';
import type { BatchPriceImport } from './priceQuotes.ts';
import { tcgplayerBatchQuotes } from './batchPriceQuotes.ts';
import { priceString, tcgPlayerHeadlinePrice, type TcgPlayerGuide } from './priceGuideParsing.ts';
import { persistPairedPrices } from './persistPairedPrices.ts';

export async function pairTCGPlayerPricesToDatabase(
  guide: TcgPlayerGuide,
): Promise<BatchPriceImport> {
  const mappings = await db
    .select()
    .from(cardVariantPrice)
    .where(eq(cardVariantPrice.sourceType, 'tcgplayer'));
  const updates: CardVariantPrice[] = [];
  const updatedAt = new Date();
  for (const mapping of mappings) {
    if (!mapping.sourceProductId) continue;
    const product = guide.products[mapping.sourceProductId];
    if (!product?.length) continue;
    // Keep the legacy last-subtype choice for existing card/deck/collection pricing.
    // Batch histories use the shared explicit-finish resolver.
    const quote = product[product.length - 1];
    const data = {
      lowPrice: quote.lowPrice ?? 0,
      midPrice: quote.midPrice ?? 0,
      highPrice: quote.highPrice ?? 0,
      marketPrice: quote.marketPrice ?? 0,
      directLowPrice: quote.directLowPrice ?? 0,
      subTypeName: quote.subTypeName ?? null,
    };
    updates.push({
      ...mapping,
      updatedAt,
      data: JSON.stringify(data),
      price: priceString(tcgPlayerHeadlinePrice(quote)) ?? '0.00',
    });
  }
  await persistPairedPrices(updates);
  return tcgplayerBatchQuotes(guide, mappings, cardList);
}
