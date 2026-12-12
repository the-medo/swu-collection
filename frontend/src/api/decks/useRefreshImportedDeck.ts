import { useUser } from '@/hooks/useUser.ts';
import { deckRevision, deckWriteOptions, refreshDeck } from './deckWrites.ts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { createApiError } from '@/api/errors.ts';
import { toast } from '@/hooks/use-toast.ts';

export const useRefreshImportedDeck = (deckId: string) => {
  const queryClient = useQueryClient();

  const viewer = useUser();
  return useMutation({
    ...deckWriteOptions(deckId, viewer?.id),
    mutationFn: async () => {
      const response = await api.deck[':id']['refresh-import'].$post({
        param: { id: deckId },
        query: { expectedUpdatedAt: deckRevision(queryClient, deckId, viewer?.id) },
      });
      if (!response.ok) throw await createApiError(response, 'Failed to refresh imported deck');
      return response.json();
    },
    onSuccess: async () => {
      await refreshDeck(queryClient, deckId);
      void queryClient.invalidateQueries({ queryKey: ['decks'], exact: false });
    },
    onError: error => {
      void refreshDeck(queryClient, deckId);
      toast({
        variant: 'destructive',
        title: 'Unable to refresh imported deck',
        description: (error as Error).message,
      });
    },
  });
};
