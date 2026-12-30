import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { CardList } from '../../../lib/swu-resources/types.ts';
import { getPrintingFinishes } from '../../../shared/lib/cardPrintingFinishes.ts';
import type { ZCollectionBulkInsertRequest } from '../../../types/ZCollectionCard.ts';
import { db } from '../../db';
import { cardList } from '../../db/lists.ts';
import { collection } from '../../db/schema/collection.ts';
import { collectionCard } from '../../db/schema/collection_card.ts';
import { updateCollectionUpdatedAt } from '../updateCollectionUpdatedAt.ts';
import { batchArray } from '../utils/batch.ts';

type BulkFilters = Pick<ZCollectionBulkInsertRequest, 'sets' | 'rarities' | 'variants'>;
type BulkPrinting = Pick<typeof collectionCard.$inferSelect, 'cardId' | 'variantId' | 'foil'>;

export function selectBulkPrintings(cards: CardList, filters: BulkFilters): BulkPrinting[] {
  const selected = new Set(filters.variants.map(name => name.toLowerCase()));
  const printings: BulkPrinting[] = [];
  for (const card of Object.values(cards)) {
    if (!card || !filters.rarities.includes(card.rarity)) continue;
    for (const variant of Object.values(card.variants)) {
      if (!variant || !filters.sets.includes(variant.set)) continue;
      // The picker offers two treatments. A numbered foil may use either
      // the plain treatment name (HMW) or a separate Foil name (JTL, IC27).
      const treatment = variant.variantName.toLowerCase().replace(/ foil$/, '');
      if (treatment !== 'standard' && treatment !== 'hyperspace') continue;
      for (const finish of getPrintingFinishes(variant, card.variants)) {
        const foil = finish === 'foil';
        if (!selected.has(foil ? `${treatment} foil` : treatment)) continue;
        printings.push({ cardId: card.cardId, variantId: variant.variantId, foil });
      }
    }
  }
  return printings;
}

export async function changeBulkCollectionCards(
  collectionId: string,
  userId: string,
  data: ZCollectionBulkInsertRequest,
) {
  const { amount, condition, language } = data;
  // A blank Bulk note means leave each existing card's note unchanged.
  const note = data.note?.trim() ? data.note : undefined;
  return db.transaction(async tx => {
    const [owned] = await tx
      .select({ id: collection.id })
      .from(collection)
      .where(and(eq(collection.id, collectionId), eq(collection.userId, userId)))
      .for('update');
    if (!owned) return undefined;

    let changed = 0;
    let deleted = 0;
    const printings = selectBulkPrintings(cardList, data);
    // All sets at once exceed the parameter limit for a single insert.
    for (const batch of batchArray(printings, 1000)) {
      if (amount > 0) {
        const added = await tx
          .insert(collectionCard)
          .values(
            batch.map(printing => ({
              ...printing,
              collectionId,
              condition,
              language,
              amount,
              note: note ?? '',
            })),
          )
          .onConflictDoUpdate({
            target: [
              collectionCard.collectionId,
              collectionCard.cardId,
              collectionCard.variantId,
              collectionCard.foil,
              collectionCard.condition,
              collectionCard.language,
            ],
            set: { amount: sql`${collectionCard.amount} + ${amount}`, note },
          });
        changed += added.count;
      } else if (amount < 0) {
        // Only subtract from existing rows for the selected printings and finishes.
        const keys = batch.map(row => sql`(${row.cardId}, ${row.variantId}, ${row.foil}::boolean)`);
        const matching = and(
          eq(collectionCard.collectionId, collectionId),
          eq(collectionCard.condition, condition),
          eq(collectionCard.language, language),
          gt(collectionCard.amount, 0),
          sql`(${collectionCard.cardId}, ${collectionCard.variantId}, ${collectionCard.foil})
            IN (VALUES ${sql.join(keys, sql`, `)})`,
        );
        const removed = await tx
          .delete(collectionCard)
          .where(
            and(
              matching,
              lte(collectionCard.amount, -amount),
              or(isNull(collectionCard.amount2), eq(collectionCard.amount2, 0)),
            ),
          );
        deleted += removed.count;
        const reduced = await tx
          .update(collectionCard)
          .set({
            amount: sql`greatest(0, ${collectionCard.amount} + ${amount})`,
            note,
          })
          .where(matching);
        changed += reduced.count;
      }
    }

    if (changed || deleted) await updateCollectionUpdatedAt(collectionId, tx);
    return { changed, deleted, amount };
  });
}
