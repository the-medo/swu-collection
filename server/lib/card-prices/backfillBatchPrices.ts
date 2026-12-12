import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { cardList } from '../../db/lists.ts';
import { cardGroup } from '../../db/schema/card_group.ts';
import { cardVariantPrice } from '../../db/schema/card_variant_price.ts';
import { setBatchPriceDaily } from '../../db/schema/set_batch_price_daily.ts';
import { CardPriceSourceType } from '../../../types/CardPrices.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import {
  InvalidPriceArchive,
  MissingPriceArchive,
  readArchivedCardmarketGuide,
  readArchivedTcgplayerGuide,
  type PriceArchiveReader,
} from './archivedPriceGuides.ts';
import { cardmarketBatchQuotes, tcgplayerBatchQuotes } from './batchPriceQuotes.ts';
import { computeBatchPrices } from './setBatchPricing.ts';
import { persistBatchPrices } from './persistBatchPrices.ts';
import type { BatchPriceBackfillOptions } from './backfillBatchPriceOptions.ts';

export async function backfillBatchPrices(
  options: BatchPriceBackfillOptions,
  read: PriceArchiveReader,
  log: (event: Record<string, unknown>) => void = event => console.log(JSON.stringify(event)),
) {
  // Freeze current membership/mappings for this run. Historical membership is not versioned.
  const [mappings, groups, groupCatalog] = await Promise.all([
    db
      .select({
        cardId: cardVariantPrice.cardId,
        variantId: cardVariantPrice.variantId,
        sourceType: cardVariantPrice.sourceType,
        sourceProductId: cardVariantPrice.sourceProductId,
      })
      .from(cardVariantPrice)
      .where(inArray(cardVariantPrice.sourceType, options.sources)),
    db.select().from(cardGroup).where(eq(cardGroup.published, true)),
    getMergedCardList(),
  ]);
  const summary = {
    mode: options.apply ? 'apply' : 'dry-run',
    completedSourceDays: 0,
    missingArchives: [] as string[],
    invalidArchives: [] as string[],
    inserted: 0,
    wouldInsert: 0,
    preserved: 0,
  };
  log({
    ...summary,
    startDay: options.priceDays[0],
    endDay: options.priceDays.at(-1),
    sources: options.sources,
    publishedGroups: groups.length,
  });
  for (const priceDay of options.priceDays) {
    for (const source of options.sources) {
      try {
        const sourceMappings = mappings.filter(mapping => mapping.sourceType === source);
        const input =
          source === CardPriceSourceType.CARDMARKET
            ? cardmarketBatchQuotes(
                await readArchivedCardmarketGuide(priceDay, read),
                sourceMappings,
                cardList,
              )
            : tcgplayerBatchQuotes(
                await readArchivedTcgplayerGuide(priceDay, read),
                sourceMappings,
                cardList,
              );
        const observations = await computeBatchPrices(input, cardList, groups, groupCatalog);
        const existing = new Set(
          (
            await db
              .select({ batchId: setBatchPriceDaily.batchId })
              .from(setBatchPriceDaily)
              .where(
                and(
                  eq(setBatchPriceDaily.sourceType, source),
                  eq(setBatchPriceDaily.priceDay, priceDay),
                ),
              )
          ).map(row => row.batchId),
        );
        const missing = observations.filter(row => !existing.has(row.batchId));
        const inserted = options.apply
          ? await persistBatchPrices(source, priceDay, observations, 'insert-missing')
          : 0;
        const preserved = options.apply
          ? observations.length - inserted
          : observations.length - missing.length;
        summary.completedSourceDays++;
        summary.inserted += inserted;
        summary.wouldInsert += options.apply ? 0 : missing.length;
        summary.preserved += preserved;
        log({
          source,
          priceDay,
          batches: observations.length,
          inserted,
          wouldInsert: options.apply ? 0 : missing.length,
          preserved,
          complete: observations.filter(row => row.pricedCount === row.memberCount).length,
          partial: observations.filter(
            row => row.pricedCount > 0 && row.pricedCount < row.memberCount,
          ).length,
          unpriced: observations.filter(row => row.pricedCount === 0).length,
        });
      } catch (error) {
        if (error instanceof MissingPriceArchive) summary.missingArchives.push(error.key);
        else if (error instanceof InvalidPriceArchive) summary.invalidArchives.push(error.message);
        else throw error;
        log({ source, priceDay, skipped: error.message });
      }
    }
  }
  log({ summary });
  return summary;
}
