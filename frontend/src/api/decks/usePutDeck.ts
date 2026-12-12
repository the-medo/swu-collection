import { creatorKeys } from '@/api/creators/keys.ts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { toast } from '@/hooks/use-toast.ts';
import type { DeckData } from '../../../../types/Deck.ts';
import {
  acknowledgeEdit,
  afterDeckEdit,
  deckRevision,
  deckWriteOptions,
  refreshDeck,
} from './deckWrites.ts';
import { ZDeckUpdateRequest } from '../../../../types/ZDeck.ts';
import { useUser } from '@/hooks/useUser.ts';
import { deckKeys } from './queryKeys.ts';
import { deckDiscussionKeys } from './discussionKeys.ts';
import { invalidateBoundDiscussion } from './discussionCache.ts';
import { dailySealedKeys } from '@/api/card-pools/dailySealedKeys.ts';
import { createApiError } from '@/api/errors.ts';

export const usePutDeck = (deckId: string | undefined) => {
  const queryClient = useQueryClient();
  const viewer = useUser();

  return useMutation({
    ...deckWriteOptions(deckId, viewer?.id),
    mutationFn: async (data: ZDeckUpdateRequest & { deckId?: string }) => {
      if (!deckId && !data.deckId) {
        throw new Error('Deck id is required');
      }

      const response = await api.deck[':id'].$put({
        param: { id: deckId ?? data.deckId! },
        json: {
          ...data,
          expectedUpdatedAt:
            data.expectedUpdatedAt ?? deckRevision(queryClient, deckId ?? data.deckId!, viewer?.id),
        },
      });

      if (!response.ok) {
        throw await createApiError(response, 'Something went wrong while updating the deck');
      }

      return response.json();
    },
    onSuccess: result => {
      void queryClient.invalidateQueries({ queryKey: creatorKeys.collectionsRoot });
      void queryClient.invalidateQueries({ queryKey: deckDiscussionKeys.deck(result.data.id) });
      void invalidateBoundDiscussion(queryClient, result.data.id);
      void queryClient.invalidateQueries({ queryKey: dailySealedKeys.all });
      acknowledgeEdit(queryClient, result.data.id, viewer?.id, result.data.updatedAt);
      queryClient.setQueryData<DeckData>(
        deckKeys.detail(result.data.id, viewer?.id),
        old => old && { ...old, deck: result.data },
      );
      afterDeckEdit(queryClient, result.data.id);
      toast({
        title: 'Deck updated successfully',
      });
    },
    onError: error => {
      if (deckId) refreshDeck(queryClient, deckId);
      toast({
        variant: 'destructive',
        title: 'Error while updating the deck',
        description: (error as Error).toString(),
      });
    },
  });
};
