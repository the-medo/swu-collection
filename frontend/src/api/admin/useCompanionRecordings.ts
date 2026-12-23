import { useQuery } from '@tanstack/react-query';
import type { InferRequestType } from 'hono/client';
import { useUser } from '@/hooks/useUser';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';

const route = api.admin.companion.recordings;
export type RecordingPeriod = NonNullable<InferRequestType<typeof route.$get>['query']['period']>;

export function useCompanionRecordings(period: RecordingPeriod) {
  const user = useUser();
  return useQuery({
    queryKey: ['admin', 'companion', 'recordings', user?.id, period],
    enabled: !!user,
    gcTime: 0,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    retry: 1,
    queryFn: async ({ signal }) => {
      const response = await route.$get(
        { query: { period } },
        { headers: { 'X-Requested-With': 'swubase' }, init: { signal } },
      );
      if (!response.ok) throw await createApiError(response, 'Could not load recording health.');
      return (await response.json()).data;
    },
  });
}
