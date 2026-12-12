import { z } from 'zod';
import { cardGroupPriceFinish } from '../shared/lib/cardGroupBatches.ts';
import { CARD_PRICE_HISTORY_MAX_DAYS, CardPriceSourceType } from './CardPrices.ts';
import { setGallerySearchSchema } from '../shared/lib/setCardBatches.ts';

export const batchPriceSource = z.enum([
  CardPriceSourceType.CARDMARKET,
  CardPriceSourceType.TCGPLAYER,
]);
export type BatchPriceSource = z.infer<typeof batchPriceSource>;

export const batchPriceQuery = z.object({
  sourceType: batchPriceSource.default(CardPriceSourceType.CARDMARKET),
  days: z.coerce.number().int().min(1).max(CARD_PRICE_HISTORY_MAX_DAYS).default(93),
});

export const setBatchPriceQuery = setGallerySearchSchema.extend(batchPriceQuery.shape);
export const groupBatchPriceQuery = batchPriceQuery.extend({
  finish: cardGroupPriceFinish.default('nonfoil'),
});

export interface SetBatchPricePoint {
  priceDay: string;
  subtotal: string | null;
  memberCount: number;
  pricedCount: number;
  membershipHash: string;
  computedAt: string;
}

export interface SetBatchPriceHistory {
  batchId: string;
  name: string;
  sourceType: BatchPriceSource;
  currency: 'EUR' | 'USD';
  startDay: string;
  endDay: string;
  points: SetBatchPricePoint[];
}
