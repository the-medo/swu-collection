import { skipToken, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';

export function useCompanionRoster(owner: string, teamId?: string) {
  return useQuery({
    queryKey: ['companion', 'roster', owner, teamId],
    queryFn: teamId
      ? async ({ signal }) => {
          const response = await api['karabast-recordings'].teams[':teamId'].roster.$get(
            { param: { teamId } },
            { headers: { 'X-Swubase-Account': owner }, init: { signal } },
          );
          // Replace previously cached data when the session or access has changed.
          if ([401, 403, 404].includes(response.status)) return null;
          if (!response.ok) throw await createApiError(response, 'Could not load your teammates.');
          return (await response.json()).data;
        }
      : skipToken,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 30_000,
    retry: false,
  });
}
