import { api } from '@/lib/api.ts';
import { useDeckCardWrite } from './useDeckCardWrite.ts';
export type DeckCardIdentification = {
  cardId: string;
  board: number;
};

export type DeckCardUpdateData = {
  quantity?: number;
  note?: string;
};

type DeckCardUpdateRequest = {
  id: DeckCardIdentification;
  data: DeckCardUpdateData;
};

export const usePutDeckCard = (id: string | undefined) =>
  useDeckCardWrite<DeckCardUpdateRequest>(
    id,
    (deckId, input, expectedUpdatedAt) =>
      api.deck[':id'].card.$put({
        param: { id: deckId },
        json: { id: { ...input.id, deckId }, data: input.data, expectedUpdatedAt },
      }),
    input => ({ ...input.id, ...input.data }),
  );
