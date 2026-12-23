import { useQuery } from '@tanstack/react-query';
import { createApiError } from '@/api/errors.ts';
import { api } from '@/lib/api.ts';
import type { SearchParams, SearchResponse } from '../../../../shared/types/search.ts';

export function useGlobalSearch(params: SearchParams, quick: boolean, enabled: boolean) {
  return useQuery<SearchResponse>({
    queryKey: ['global-search', params, quick],
    enabled,
    queryFn: async ({ signal }) => {
      const query = Object.fromEntries(
        Object.entries(params)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [
            key,
            Array.isArray(value) ? JSON.stringify(value) : String(value),
          ]),
      );
      const response = await api.search.$get(
        { query: { ...query, quick: quick ? 'yes' : undefined } },
        { init: { signal } },
      );
      if (!response.ok) throw await createApiError(response, 'Could not search SWUBase.');
      return (await response.json()).data;
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}
