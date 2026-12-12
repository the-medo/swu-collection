import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db';
import { setBatchPriceDaily } from '../../db/schema/set_batch_price_daily.ts';
import { batchPriceSource, type BatchPriceSource } from '../../../types/SetBatchPrices.ts';

export type BatchPriceObservation = typeof setBatchPriceDaily.$inferInsert;

/** Live imports replace the day; backfills only insert missing observations. */
export async function persistBatchPrices(
  source: BatchPriceSource,
  day: string,
  observations: BatchPriceObservation[],
  mode: 'replace' | 'insert-missing',
) {
  batchPriceSource.parse(source);
  z.iso.date().parse(day);
  if (observations.some(row => row.sourceType !== source || row.priceDay !== day))
    throw new Error('Batch observations must belong to the locked source/day');
  return db.transaction(async tx => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`set-batch-prices:${source}:${day}`}, 0))`,
    );
    if (mode === 'replace')
      await tx
        .delete(setBatchPriceDaily)
        .where(
          and(eq(setBatchPriceDaily.sourceType, source), eq(setBatchPriceDaily.priceDay, day)),
        );
    if (!observations.length) return 0;
    const insert = tx.insert(setBatchPriceDaily).values(observations);
    const rows = await (
      mode === 'insert-missing' ? insert.onConflictDoNothing() : insert
    ).returning({ batchId: setBatchPriceDaily.batchId });
    return rows.length;
  });
}
