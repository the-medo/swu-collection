import { api } from '@/lib/api.ts';
import { useDeckCardWrite } from './useDeckCardWrite.ts';
import type { ZDeckCardCreateRequest } from '../../../../types/ZDeckCard.ts';

export const usePostDeckCard = (id: string | undefined) =>
  useDeckCardWrite<ZDeckCardCreateRequest>(id, (deckId, input, expectedUpdatedAt) =>
    api.deck[':id'].card.$post({
      param: { id: deckId },
      json: { ...input, expectedUpdatedAt },
    }),
  );
