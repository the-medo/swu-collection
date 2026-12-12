import type { QueryClient } from '@tanstack/react-query';
import type { DeckData } from '../../../../types/Deck.ts';
import type { DeckCardResponse } from './useGetDeckCards.ts';
import { deckKeys } from './queryKeys.ts';

// TanStack serializes mutations with the same scope, even across components.
// Read the revision when the request starts so queued edits see the last ACK.
export function deckWriteOptions(id: string | undefined, viewerId?: string) {
  const mutationKey = deckKeys.write(id, viewerId);
  return { mutationKey, scope: { id: JSON.stringify(mutationKey) } };
}

export function deckRevision(client: QueryClient, id: string, viewerId?: string) {
  const detail = client.getQueryData<DeckData>(deckKeys.detail(id, viewerId));
  const cards = client.getQueryData<DeckCardResponse>(deckKeys.cards(id, viewerId));
  if (cards?.updatedAt && detail?.deck.updatedAt && cards.updatedAt !== detail.deck.updatedAt)
    throw new Error('The deck changed while loading. Refresh it before editing.');
  return detail?.deck.updatedAt ?? cards?.updatedAt;
}

export function acknowledgeEdit(
  client: QueryClient,
  id: string,
  viewerId: string | undefined,
  updatedAt: string,
) {
  client.setQueryData<DeckData>(
    deckKeys.detail(id, viewerId),
    old =>
      old && {
        ...old,
        deck: { ...old.deck, updatedAt },
      },
  );
  client.setQueryData<DeckCardResponse>(
    deckKeys.cards(id, viewerId),
    old => old && { ...old, updatedAt },
  );
}

export function cachedVersionIds(client: QueryClient, parent: string) {
  const ids = new Set<string>();
  for (const [, detail] of client.getQueriesData<DeckData>({ queryKey: ['deck'] })) {
    if (detail?.reference?.deckId === parent && detail.reference.versionId)
      ids.add(detail.reference.versionId);
  }
  return ids;
}

export function invalidateDeckHistory(client: QueryClient, parent: string) {
  void client.invalidateQueries({ queryKey: ['deck-history', parent] });
  for (const id of cachedVersionIds(client, parent)) {
    void client.invalidateQueries({ queryKey: ['deck', id] });
    void client.invalidateQueries({ queryKey: ['deck-content', id] });
  }
}

export function refreshDeck(client: QueryClient, id: string) {
  invalidateDeckHistory(client, id);
  return Promise.all([
    client.invalidateQueries({ queryKey: ['deck', id] }),
    client.invalidateQueries({ queryKey: ['deck-content', id] }),
  ]);
}

export function afterDeckEdit(client: QueryClient, id: string) {
  invalidateDeckHistory(client, id);
  void client.invalidateQueries({ queryKey: ['decks'] });
  void client.invalidateQueries({ queryKey: deckKeys.forCardAll });
  void client.invalidateQueries({ queryKey: ['deck-collection-data', id] });
  void client.invalidateQueries({ queryKey: ['team-decks'] });
}
