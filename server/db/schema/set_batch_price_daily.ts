import { sql } from 'drizzle-orm';
import {
  check,
  date,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import type { BatchPriceSource } from '../../../types/SetBatchPrices.ts';

export const setBatchPriceDaily = pgTable(
  'set_batch_price_daily',
  {
    batchId: text('batch_id').notNull(),
    sourceType: text('source_type').$type<BatchPriceSource>().notNull(),
    priceDay: date('price_day').notNull(),
    subtotal: numeric('subtotal', { precision: 16, scale: 2 }),
    memberCount: integer('member_count').notNull(),
    pricedCount: integer('priced_count').notNull(),
    membershipHash: text('membership_hash').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    primaryKey({ columns: [table.batchId, table.sourceType, table.priceDay] }),
    index('set_batch_price_source_day_idx').on(table.sourceType, table.priceDay),
    check('set_batch_price_source_check', sql`${table.sourceType} IN ('cardmarket', 'tcgplayer')`),
    check(
      'set_batch_price_count_check',
      sql`${table.memberCount} > 0 AND ${table.pricedCount} BETWEEN 0 AND ${table.memberCount}`,
    ),
    check(
      'set_batch_price_subtotal_check',
      sql`(${table.pricedCount} = 0 AND ${table.subtotal} IS NULL) OR (${table.pricedCount} > 0 AND ${table.subtotal} IS NOT NULL AND ${table.subtotal} > 0)`,
    ),
  ],
);
