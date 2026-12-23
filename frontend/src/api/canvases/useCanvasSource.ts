import { skipToken, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';
import { useUser } from '@/hooks/useUser';
import type { CanvasSource } from '../../../../shared/canvas/import.ts';

export type SourceKind = 'deck' | 'pool';

async function readSource(
  kind: SourceKind,
  id: string,
  signal: AbortSignal,
): Promise<CanvasSource> {
  const options = { init: { signal } };
  if (kind === 'pool') {
    const pool = api['card-pools'][':id'];
    const [detail, cards] = await Promise.all([
      pool.$get({ param: { id } }, options),
      pool.cards.$get({ param: { id } }, options),
    ]);
    if (!detail.ok) throw await createApiError(detail, 'Could not open this card pool.');
    if (!cards.ok) throw await createApiError(cards, 'Could not load pool cards.');
    const { data } = await detail.json();
    return { kind, title: data.name || 'Card pool', cards: await cards.json() };
  }

  // This read checks access and resolves the requested deck version and
  // its boards together. Never put the underlying notes in a Canvas draft.
  const result = await api.deck.bulk.data.$get({ query: { ids: id } }, options);
  if (!result.ok) throw await createApiError(result, 'Could not load deck.');
  const { decks, cards } = await result.json();
  const deck = decks[id]?.deck;
  if (!deck) throw Error('Deck not found or no longer available.');
  const info = {
    title: deck.name || 'Untitled deck',
    leaders: [deck.leaderCardId1, deck.leaderCardId2].filter((v): v is string => !!v),
    base: deck.baseCardId,
  };
  if (!deck.cardPoolId) {
    return {
      kind,
      ...info,
      cards: cards[id].map(({ cardId, board, quantity }) => ({ cardId, board, quantity })),
    };
  }

  // The normal deck view combines pool and trash as board 2. Use the
  // location of each numbered copy instead, including unused leaders.
  const locations = await api['card-pools'][':id'].decks[':deckId'].card.$get(
    { param: { id: deck.cardPoolId, deckId: id } },
    options,
  );
  if (!locations.ok) throw await createApiError(locations, 'Could not load this limited deck.');
  return { kind: 'limited', ...info, cards: await locations.json() };
}

export function useCanvasSource(kind: SourceKind, id: string) {
  const user = useUser();
  return useQuery({
    queryKey: ['canvas-source', user?.id, kind, id],
    queryFn: user && id ? ({ signal }) => readSource(kind, id.toLowerCase(), signal) : skipToken,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}
