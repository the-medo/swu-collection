import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { createApiError } from '@/api/errors.ts';
import type { ErrorWithStatus } from '../../../../types/ErrorWithStatus.ts';
import type { BatchPriceSource, SetBatchPriceHistory } from '../../../../types/SetBatchPrices.ts';
import type { CardPriceBatch } from '../../../../shared/lib/cardGroupBatches.ts';
import { cardGroupKeys } from '@/api/card-groups/queryKeys.ts';
import { CARD_PRICE_HISTORY_MAX_DAYS } from '../../../../types/CardPrices.ts';

export function useGetBatchPriceHistory(batch: CardPriceBatch, sourceType: BatchPriceSource) {
  const days = CARD_PRICE_HISTORY_MAX_DAYS;
  return useQuery<SetBatchPriceHistory, ErrorWithStatus>({
    queryKey:
      'groupId' in batch
        ? cardGroupKeys.prices(batch.groupId, batch.finish, sourceType, days)
        : ['set-batch-price-history', batch.id, sourceType, days],
    queryFn: async ({ signal }) => {
      const response =
        'groupId' in batch
          ? await api['card-groups'][':id'].prices.$get(
              {
                param: { id: batch.groupId },
                query: { finish: batch.finish, sourceType, days: String(days) },
              },
              { init: { signal } },
            )
          : await api.set[':set'].prices.$get(
              {
                param: { set: batch.setCode },
                query: {
                  csCategory: batch.category,
                  csVariant: batch.variant,
                  sourceType,
                  days: String(days),
                },
              },
              { init: { signal } },
            );
      if (!response.ok) throw await createApiError(response, 'Failed to load batch price history');
      return (await response.json()).data;
    },
    staleTime: 5 * 60 * 1000,
    retry: (count, error) =>
      error.status !== undefined && error.status >= 400 && error.status < 500 ? false : count < 2,
  });
}
