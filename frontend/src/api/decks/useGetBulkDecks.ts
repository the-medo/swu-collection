import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/auth-client.ts';
import type { DeckCardResponse } from './useGetDeckCards';
import { deckKeys } from './queryKeys.ts';
import type { DeckData } from '../../../../types/Deck.ts';
import type { DecksBulkResponse } from '../../../../server/routes/decks/bulk.ts';
import { isSharedPrivateDeck, resetDeniedDeckAccess } from './deckAccessCache.ts';

export async function fetchBulkDecks(
  queryClient: QueryClient,
  idsToFetch: string[],
  viewerId?: string,
  signal?: AbortSignal,
  sourceRevisions?: ReadonlyMap<string, number>,
) {
  const response = await api.deck.bulk.data.$get(
    {
      query: {
        ids: idsToFetch.join(','),
      },
    },
    { init: { signal } },
  );

  if (!response.ok) {
    throw new Error('Failed to fetch bulk decks data');
  }

  const data = (await response.json()) as DecksBulkResponse;
  for (const id of idsToFetch) {
    if (!data.decks[id]) {
      await resetDeniedDeckAccess(queryClient, id, viewerId);
    }
  }

  for (const [deckId, detail] of Object.entries(data.decks)) {
    if (!detail) continue;
    queryClient.setQueryData(deckKeys.detail(deckId, viewerId), detail);
    queryClient.setQueryData<DeckCardResponse>(deckKeys.cards(deckId, viewerId), previous => ({
      updatedAt: detail.deck.updatedAt,
      data: data.cards[deckId] ?? [],
      sourceRevision: Math.max(
        sourceRevisions?.get(deckId) ?? 0,
        previous?.sourceRevision ?? 0,
        new Date(detail.deck.updatedAt).getTime(),
      ),
    }));
  }
  return data;
}

export const useGetBulkDecks = (deckIds: string[] | undefined) => {
  const queryClient = useQueryClient();
  const session = useSession();
  const viewer = session.data?.user;
  const needsAccessCheck = () =>
    (deckIds ?? []).some(id =>
      isSharedPrivateDeck(
        queryClient.getQueryData<DeckData>(deckKeys.detail(id, viewer?.id)),
        viewer?.id,
      ),
    );

  return useQuery<boolean>({
    queryKey: deckKeys.bulk(deckIds, viewer?.id),
    queryFn: async () => {
      if (!deckIds || deckIds.length === 0) {
        return false;
      }

      // Filter out deck IDs that already have both deck data and deck cards in cache
      const idsToFetch = deckIds.filter(deckId => {
        const deckData = queryClient.getQueryData<DeckData>(deckKeys.detail(deckId, viewer?.id));
        const deckCards = queryClient.getQueryData(deckKeys.cards(deckId, viewer?.id));
        // Only include IDs where either deck data or deck cards are missing from cache
        return (
          !deckData ||
          !deckCards ||
          deckData.reference?.kind === 'open' ||
          queryClient.getQueryState(deckKeys.detail(deckId, viewer?.id))?.isInvalidated ||
          isSharedPrivateDeck(deckData, viewer?.id)
        );
      });

      // If all decks are already in cache, return early
      if (idsToFetch.length === 0) {
        return true;
      }

      const data = await fetchBulkDecks(queryClient, idsToFetch, viewer?.id);
      for (const [id, detail] of Object.entries(data.decks)) {
        const defaults = { staleTime: isSharedPrivateDeck(detail, viewer?.id) ? 0 : Infinity };
        queryClient.setQueryDefaults(deckKeys.detail(id, viewer?.id), defaults);
        queryClient.setQueryDefaults(deckKeys.cards(id, viewer?.id), defaults);
      }
      return true;
    },
    enabled: !session.isPending && deckIds !== undefined && deckIds.length > 0,
    staleTime: () => (needsAccessCheck() ? 0 : 5 * 60 * 1000),
    refetchInterval: () => (needsAccessCheck() ? 30_000 : false),
  });
};
