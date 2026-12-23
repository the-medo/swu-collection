import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';

const route = api.admin.companion;
const headers = { 'X-Requested-With': 'swubase' };
const queryKey = ['admin', 'companion', 'maintenance'] as const;

export function useCompanionMaintenance() {
  const client = useQueryClient();
  const status = useQuery({
    queryKey,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
    refetchInterval: 3000,
    queryFn: async ({ signal }) => {
      const response = await route.$get({}, { headers, init: { signal } });
      if (!response.ok) throw await createApiError(response, 'Could not load team activity.');
      return (await response.json()).data;
    },
  });
  const control = useMutation({
    mutationFn: async (json: Parameters<typeof route.$post>[0]['json']) => {
      const response = await route.$post({ json }, { headers });
      if (!response.ok) throw await createApiError(response, 'Could not update maintenance.');
      return (await response.json()).data;
    },
    onSuccess: async data => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, data);
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  return { status, control };
}
