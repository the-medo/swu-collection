import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { createApiError } from '@/api/errors.ts';
import { useUser } from '@/hooks/useUser.ts';
import { deckKeys } from './queryKeys.ts';
import {
  deckRevision,
  deckWriteOptions,
  invalidateDeckHistory,
  refreshDeck,
} from './deckWrites.ts';
import type { SaveVersion, UpdateVersionNote } from '../../../../types/DeckVersion.ts';
import type { ErrorWithStatus } from '../../../../types/ErrorWithStatus.ts';

export const historyPageSize = 8;

export function useDeckHistory(id: string, offset: number) {
  const viewer = useUser();
  return useQuery({
    queryKey: [...deckKeys.history(id, viewer?.id), 'page', offset],
    queryFn: async ({ signal }) => {
      const response = await api.deck[':id'].versions.$get(
        {
          param: { id },
          query: { offset: String(offset), limit: String(historyPageSize) },
        },
        { init: { signal } },
      );
      if (!response.ok) throw await createApiError(response, 'Could not load versions');
      return (await response.json()).data;
    },
    retry: false,
    staleTime: 0,
  });
}

export function useUpdateVersionNote(id: string, versionId: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['deck-history', id] });
  return useMutation({
    mutationFn: async (input: UpdateVersionNote) => {
      const response = await api.deck[':id'].versions[':versionId'].note.$patch({
        param: { id, versionId },
        json: input,
      });
      if (!response.ok) throw await createApiError(response, 'Could not save version note');
      return (await response.json()).data;
    },
    onSuccess: refresh,
    onError: error => {
      if ((error as ErrorWithStatus).status === 409) return refresh();
    },
  });
}

export function useSaveVersion(id: string) {
  const client = useQueryClient();
  const viewer = useUser();
  return useMutation({
    ...deckWriteOptions(id, viewer?.id),
    mutationFn: async (input: SaveVersion) => {
      if (deckRevision(client, id, viewer?.id) !== input.expectedUpdatedAt)
        throw new Error('Review the latest changes before saving.');
      const response = await api.deck[':id'].versions.$post({ param: { id }, json: input });
      if (!response.ok) throw await createApiError(response, 'Could not save version');
      return (await response.json()).data;
    },
    onSuccess: () => invalidateDeckHistory(client, id),
    onError: error => {
      if ((error as ErrorWithStatus).status === 409) refreshDeck(client, id);
    },
  });
}
