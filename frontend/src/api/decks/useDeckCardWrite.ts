import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useUser } from '@/hooks/useUser.ts';
import { createApiError } from '@/api/errors.ts';
import { toast } from '@/hooks/use-toast.ts';
import type { DeckCard } from '../../../../types/ZDeckCard.ts';
import type { DeckCardResponse } from './useGetDeckCards.ts';
import { deckKeys } from './queryKeys.ts';
import {
  acknowledgeEdit,
  afterDeckEdit,
  deckRevision,
  deckWriteOptions,
  refreshDeck,
} from './deckWrites.ts';

function replaceCard(
  old: DeckCardResponse | undefined,
  change: Partial<DeckCard> & Pick<DeckCard, 'deckId' | 'cardId' | 'board'>,
) {
  if (!old) return old;
  const data = [...old.data];
  const i = data.findIndex(row => row.board === change.board && row.cardId === change.cardId);
  const updated = { ...data[i], ...change, quantity: change.quantity ?? data[i]?.quantity ?? 0 };
  if (i < 0 && updated.quantity > 0) data.push(updated);
  else if (i >= 0 && updated.quantity === 0) data.splice(i, 1);
  else if (i >= 0) data[i] = updated;
  return { ...old, data };
}

export function useDeckCardWrite<T>(
  id: string | undefined,
  request: (id: string, input: T, expectedUpdatedAt?: string) => Promise<Response>,
  optimistic?: (input: T) => Pick<DeckCard, 'cardId' | 'board'> & Partial<DeckCard>,
) {
  const client = useQueryClient();
  const viewerId = useUser()?.id;
  return useMutation({
    ...deckWriteOptions(id, viewerId),
    mutationFn: async (input: T) => {
      if (!id) throw new Error('Deck ID is required');
      const key = deckKeys.cards(id, viewerId);
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<DeckCardResponse>(key);
      const revision = deckRevision(client, id, viewerId);
      if (optimistic)
        client.setQueryData(key, replaceCard(previous, { deckId: id, ...optimistic(input) }));
      try {
        const response = await request(id, input, revision);
        if (!response.ok) throw await createApiError(response, 'Could not update the card');
        const result: { data: DeckCard; updatedAt: string } = await response.json();
        client.setQueryData<DeckCardResponse>(key, old => replaceCard(old, result.data));
        acknowledgeEdit(client, id, viewerId, result.updatedAt);
        return result;
      } catch (error) {
        if (previous) client.setQueryData(key, previous);
        throw error;
      }
    },
    onSuccess: () => afterDeckEdit(client, id!),
    onError: error => {
      if (id) refreshDeck(client, id);
      toast({ variant: 'destructive', title: 'Card update failed', description: error.message });
    },
  });
}
