import { useQuery } from '@tanstack/react-query';
import { createApiError } from '@/api/errors.ts';
import { api } from '@/lib/api.ts';
import { userFileKeys } from './queryKeys.ts';

export function useCanvasFileUsage(userId: string, id: string, enabled: boolean) {
  return useQuery({
    queryKey: userFileKeys.canvasUsage(userId, id),
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await api['user-files'][':id'].usage.canvases.$get(
        { param: { id } },
        { init: { signal } },
      );
      if (!response.ok) throw await createApiError(response, 'Could not check affected canvases.');
      return (await response.json()).data;
    },
  });
}
