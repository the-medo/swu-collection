import { getMergedCardList } from '../cards/cardListProvider.ts';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cardGroup } from '../../db/schema/card_group.ts';
import { db } from '../../db';
import { cardList } from '../../db/lists.ts';
import { persistBatchPrices } from './persistBatchPrices.ts';
import { batchPriceSource } from '../../../types/SetBatchPrices.ts';
import type { CardList } from '../../../lib/swu-resources/types.ts';
import type { BatchPriceImport } from './priceQuotes.ts';
import { computeBatchPrices } from './setBatchPricing.ts';

export async function recomputeBatchPrices(input: BatchPriceImport, cards: CardList = cardList) {
  const source = batchPriceSource.parse(input.sourceType);
  const day = z.iso.date().parse(input.priceDay);
  const groups = await db.select().from(cardGroup).where(eq(cardGroup.published, true));
  const observations = await computeBatchPrices(input, cards, groups, await getMergedCardList());
  await persistBatchPrices(source, day, observations, 'replace');
  return {
    batches: observations.length,
    completeBatches: observations.filter(row => row.pricedCount === row.memberCount).length,
    partialBatches: observations.filter(
      row => row.pricedCount > 0 && row.pricedCount < row.memberCount,
    ).length,
    unpricedBatches: observations.filter(row => row.pricedCount === 0).length,
  };
}
