import { api } from '@/lib/api.ts';
import { useDeckCardWrite } from './useDeckCardWrite.ts';
export type DeckCardDeleteData = {
  cardId: string;
  board: number;
};

export const useDeleteDeckCard = (id: string | undefined) =>
  useDeckCardWrite<DeckCardDeleteData>(id, (deckId, input, expectedUpdatedAt) =>
    api.deck[':id'].card.$delete({
      param: { id: deckId },
      json: { ...input, deckId, expectedUpdatedAt },
    }),
  );
