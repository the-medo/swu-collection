import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { createApiError } from '@/api/errors.ts';
import { userFileKeys } from './queryKeys.ts';
import { userAlbumKeys } from '../user-albums/queryKeys.ts';

export function useDeleteUserFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      canvasConfirmation,
    }: {
      userId: string;
      id: string;
      canvasConfirmation?: string;
    }) => {
      const response = await api['user-files'][':id'].$delete(
        {
          param: { id },
          header: canvasConfirmation ? { 'x-canvas-confirmation': canvasConfirmation } : {},
        },
        { headers: { 'X-Requested-With': 'swubase' } },
      );
      if (!response.ok) throw await createApiError(response, 'Could not delete this image.');
      return (await response.json()).data;
    },
    onError: (_error, { userId, id }) =>
      queryClient.invalidateQueries({ queryKey: userFileKeys.canvasUsage(userId, id) }),
    onSuccess: (_data, { userId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: userFileKeys.all(userId) }),
        queryClient.invalidateQueries({ queryKey: userAlbumKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['canvases', userId] }),
      ]),
    gcTime: 0,
  });
}
