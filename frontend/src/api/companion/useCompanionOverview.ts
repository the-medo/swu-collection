import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';

export function useCompanionOverview(owner: string) {
  return useQuery({
    queryKey: ['companion', 'overview', owner],
    queryFn: async ({ signal }) => {
      const response = await api['karabast-recordings'].overview.$get(
        {},
        {
          headers: { 'X-Swubase-Account': owner },
          init: { signal },
        },
      );
      // Replace previously cached data when the session or access has changed.
      if ([401, 403, 404].includes(response.status)) return null;
      if (!response.ok) throw await createApiError(response, 'Could not load recent games.');
      return (await response.json()).data;
    },
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 60_000,
    retry: false,
  });
}
