import { sql } from 'drizzle-orm';
import { db } from '../../db';
import { cardVariantPrice, type CardVariantPrice } from '../../db/schema/card_variant_price.ts';
import { cardVariantPriceHistory } from '../../db/schema/card_variant_price_history.ts';

export async function persistPairedPrices(prices: CardVariantPrice[]) {
  if (!prices.length) return;
  await db.transaction(async tx => {
    for (let offset = 0; offset < prices.length; offset += 100) {
      const chunk = prices.slice(offset, offset + 100);
      await tx
        .insert(cardVariantPrice)
        .values(chunk)
        .onConflictDoUpdate({
          target: [
            cardVariantPrice.cardId,
            cardVariantPrice.variantId,
            cardVariantPrice.sourceType,
          ],
          set: {
            updatedAt: sql`excluded.updated_at`,
            data: sql`excluded.data`,
            price: sql`excluded.price`,
          },
        });
      await tx.insert(cardVariantPriceHistory).values(
        chunk.map(row => ({
          cardId: row.cardId,
          variantId: row.variantId,
          sourceType: row.sourceType,
          createdAt: row.updatedAt!,
          data: row.data!,
          price: row.price!,
        })),
      );
    }
  });
}
