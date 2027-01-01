import { refreshDeck } from './deckWrites.ts';
import type { DeckData } from '../../../../types/Deck.ts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { toast } from '@/hooks/use-toast.ts';
import { useSession } from '@/lib/auth-client.ts';
import { crossfireKeys } from '@/api/crossfire/queryKeys.ts';
import { ZDeckFavoriteRequest } from '../../../../types/ZDeck.ts';
import { formatISO } from 'date-fns';
import { deckKeys } from './queryKeys.ts';

/**
 * Hook to favorite or unfavorite a deck.
 * @param deckId - The ID of the deck to favorite/unfavorite
 */
export const usePostDeckFavorite = (deckId: string | undefined) => {
  const { data: session } = useSession();
  const user = session?.user;
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: ZDeckFavoriteRequest) => {
      if (!deckId) {
        throw new Error('Deck ID is required');
      }
      if (!user?.id) {
        throw new Error('User must be logged in');
      }

      const response = await api.deck[':id'].favorite.$post(
        {
          param: { id: deckId },
          json: payload,
        },
        { headers: { 'X-Swubase-Account': user.id } },
      );

      if (!response.ok) {
        throw new Error(response.statusText);
      }

      return await response.json();
    },
    onSuccess: (_, variables) => {
      // Invalidate relevant queries to refetch data
      queryClient.invalidateQueries({ queryKey: ['decks', 'favorite'] });

      if (deckId) {
        const detail = queryClient.getQueryData<DeckData>(deckKeys.detail(deckId, user?.id));
        refreshDeck(queryClient, detail?.reference?.deckId ?? deckId);
      }
      queryClient.setQueryData<DeckData>(
        deckKeys.detail(deckId, user?.id),
        oldData =>
          oldData && {
            ...oldData,
            isFavorite: variables.isFavorite ? formatISO(new Date()) : null,
          },
      );

      // Show success message
      const action = variables.isFavorite ? 'favorited' : 'unfavorited';
      toast({
        title: `Deck ${action}`,
        description: `The deck has been ${action} successfully.`,
      });
      // Keep the star disabled until the visible decks reflect the new state.
      if (session && deckId) {
        return Promise.all([
          queryClient.invalidateQueries({ queryKey: crossfireKeys.decks(session.session.id) }),
          queryClient.invalidateQueries({
            queryKey: crossfireKeys.deck(session.session.id, deckId),
          }),
        ]);
      }
    },
    onError: error => {
      toast({
        variant: 'destructive',
        title: 'Error updating favorite status',
        description: error.toString(),
      });
    },
  });
};
