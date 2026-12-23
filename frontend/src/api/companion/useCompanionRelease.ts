import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';

export const companionDownload = '/api/extension/download';

export function useCompanionRelease() {
  return useQuery({
    queryKey: ['companion-release'],
    queryFn: async ({ signal }) => {
      const response = await api.extension.$get({}, { init: { signal } });
      if (!response.ok) throw await createApiError(response, 'Could not load the download.');
      return (await response.json()).data;
    },
    retry: 1,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
}
