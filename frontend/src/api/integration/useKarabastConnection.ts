import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createApiError } from '@/api/errors.ts';
import { useUser } from '@/hooks/useUser.ts';
import { api } from '@/lib/api.ts';

const connectionKey = (userId?: string) => ['karabast-connection', userId] as const;

export function useKarabastConnection() {
  const user = useUser();
  return useQuery({
    queryKey: connectionKey(user?.id),
    enabled: !!user,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const response = await api.integration.karabast.connection.$get();
      if (!response.ok)
        throw await createApiError(response, 'Could not check your Karabast connection.');
      return (await response.json()).data;
    },
  });
}

export function useDisconnectKarabast() {
  const user = useUser();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await api.integration.karabast.connection.$delete(
        {},
        { headers: { 'X-Requested-With': 'swubase' } },
      );
      if (!response.ok) throw await createApiError(response, 'Could not disconnect Karabast.');
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: connectionKey(user?.id) }),
        client.invalidateQueries({ queryKey: ['team-members'] }),
        client.invalidateQueries({ queryKey: ['user-setup'] }),
      ]);
    },
  });
}
