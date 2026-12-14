import { skipToken, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/auth-client.ts';
import { createApiError } from '@/api/errors.ts';

export type RecordingPeriod = 'meta' | 'set' | 'all';
export function useRecordingStatistics(
  deckId: string,
  period: RecordingPeriod,
  gameNumber: 1 | 2 | undefined,
  revision: string,
) {
  const session = useSession().data?.session.id;
  const stage = gameNumber === 1 ? 'pre' : gameNumber === 2 ? 'post' : 'all';
  return useQuery({
    queryKey: ['recording-statistics', session, deckId, period, stage, revision],
    queryFn:
      session && deckId
        ? async ({ signal }) => {
            const response = await api['karabast-recordings'].decks[':id'].statistics.$get(
              { param: { id: deckId }, query: { period, stage } },
              { init: { signal } },
            );
            if (!response.ok)
              throw await createApiError(response, 'Could not load recording statistics.');
            return (await response.json()).data;
          }
        : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}
