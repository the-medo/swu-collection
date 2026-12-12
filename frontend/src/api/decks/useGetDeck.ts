import { skipToken, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import type { ErrorWithStatus } from '../../../../types/ErrorWithStatus.ts';
import { DeckData } from '../../../../types/Deck.ts';
import { useSession } from '@/lib/auth-client.ts';
import { deckKeys } from './queryKeys.ts';
import { isSharedPrivateDeck } from './deckAccessCache.ts';

export const useGetDeck = (deckId: string | undefined, refreshOnMount = false) => {
  const session = useSession();
  const viewer = session.data?.user;
  return useQuery<DeckData, ErrorWithStatus>({
    enabled: !session.isPending,
    queryKey: deckKeys.detail(deckId, viewer?.id),
    queryFn: deckId
      ? async () => {
          const response = await api.deck[':id'].$get({
            param: {
              id: deckId,
            },
          });
          if (!response.ok) {
            if (response.status === 404) {
              // Create a custom error with a status property
              const error: ErrorWithStatus = new Error('Deck not found');
              error.status = 404;
              throw error;
            }
            throw new Error('Something went wrong');
          }
          const data = await response.json();
          return data as DeckData;
        }
      : skipToken,
    retry: (failureCount, error) => !refreshOnMount && error.status !== 404 && failureCount < 3,
    staleTime: query => {
      const detail = query.state.data;
      if (detail?.reference?.kind === 'open' || isSharedPrivateDeck(detail, viewer?.id)) return 0;
      return detail?.reference?.versionId || detail?.teamEditor ? 15_000 : Infinity;
    },
    refetchInterval: query =>
      query.state.status !== 'error' && isSharedPrivateDeck(query.state.data, viewer?.id)
        ? 30_000
        : false,
    refetchOnMount: refreshOnMount ? 'always' : true,
    refetchOnWindowFocus: !refreshOnMount,
    refetchOnReconnect: !refreshOnMount,
  });
};
