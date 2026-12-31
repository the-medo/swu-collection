import { skipToken, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { createApiError } from '@/api/errors.ts';
import { useSession } from '@/lib/auth-client.ts';
import type { Replay } from '../../../../shared/karabast/recording.ts';

export function useKarabastReplay(id: string, teamId?: string) {
  const session = useSession().data?.session.id;
  return useQuery({
    queryKey: ['karabast-replay', session, id, teamId],
    queryFn: session
      ? async ({ signal }): Promise<Replay> => {
          const response = await api['karabast-recordings'][':id'].$get(
            { param: { id }, query: { teamId } },
            { init: { signal } },
          );
          if (!response.ok) throw await createApiError(response, 'Could not load replay.');
          return (await response.json()).data;
        }
      : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}
