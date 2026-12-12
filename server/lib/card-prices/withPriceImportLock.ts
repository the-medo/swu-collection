import { db } from '../../db';
import type { BatchPriceSource } from '../../../types/SetBatchPrices.ts';

export async function withPriceImportLock<T>(
  source: BatchPriceSource,
  work: () => Promise<T>,
): Promise<T | null> {
  const connection = await db.$client.reserve();
  const key = `card-price-import:${source}`;
  let locked = false;
  try {
    const [row] =
      await connection`SELECT pg_try_advisory_lock(hashtextextended(${key}, 0)) AS locked`;
    locked = row.locked;
    if (!locked) return null;
    return await work();
  } finally {
    try {
      if (locked) await connection`SELECT pg_advisory_unlock(hashtextextended(${key}, 0))`;
    } finally {
      connection.release();
    }
  }
}
