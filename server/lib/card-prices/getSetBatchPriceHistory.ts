import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '../../db';
import { setBatchPriceDaily } from '../../db/schema/set_batch_price_daily.ts';
import { getSetCardBatch } from '../../../shared/lib/setCardBatches.ts';
import type { SwuSet } from '../../../types/enums.ts';
import {
  batchPriceQuery,
  setBatchPriceQuery,
  type SetBatchPriceHistory,
} from '../../../types/SetBatchPrices.ts';
import type { z } from 'zod';

export async function getSetBatchPriceHistory(
  set: SwuSet,
  query: z.infer<typeof setBatchPriceQuery>,
  now = new Date(),
): Promise<SetBatchPriceHistory> {
  const batch = getSetCardBatch([], set, query.csCategory, query.csVariant);
  return getBatchPriceHistory(batch, query, now);
}

export async function getBatchPriceHistory(
  batch: { id: string; name: string },
  query: z.infer<typeof batchPriceQuery>,
  now = new Date(),
): Promise<SetBatchPriceHistory> {
  const endDay = now.toISOString().slice(0, 10);
  const start = new Date(`${endDay}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - query.days + 1);
  const startDay = start.toISOString().slice(0, 10);
  const rows = await db
    .select()
    .from(setBatchPriceDaily)
    .where(
      and(
        eq(setBatchPriceDaily.batchId, batch.id),
        eq(setBatchPriceDaily.sourceType, query.sourceType),
        gte(setBatchPriceDaily.priceDay, startDay),
        lte(setBatchPriceDaily.priceDay, endDay),
      ),
    )
    .orderBy(asc(setBatchPriceDaily.priceDay));
  return {
    batchId: batch.id,
    name: batch.name,
    sourceType: query.sourceType,
    currency: query.sourceType === 'cardmarket' ? 'EUR' : 'USD',
    startDay,
    endDay,
    points: rows.map(row => ({
      priceDay: row.priceDay,
      subtotal: row.subtotal,
      memberCount: row.memberCount,
      pricedCount: row.pricedCount,
      membershipHash: row.membershipHash,
      computedAt: row.computedAt.toISOString(),
    })),
  };
}
