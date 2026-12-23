import { useQuery } from '@tanstack/react-query';
import { createApiError } from '@/api/errors';
import { useUser } from '@/hooks/useUser';
import { api } from '@/lib/api';

export function useDevelopmentDump() {
  const user = useUser();
  return useQuery({
    queryKey: ['developers', 'database', user?.id],
    enabled: !!user,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const response = await api.developers.database.$get();
      if (!response.ok)
        throw await createApiError(response, 'Could not load the development database.');
      return (await response.json()).data;
    },
  });
}
