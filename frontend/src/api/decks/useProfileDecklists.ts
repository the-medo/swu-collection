import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/lib/auth-client';
import type { DeckData } from '../../../../types/Deck';
import { deckKeys } from './queryKeys';
import { fetchBulkDecks } from './useGetBulkDecks';
import type { DeckCardResponse } from './useGetDeckCards';
import type { TournamentDeckResponse } from '../tournaments/useGetTournamentDecks';
import type { TournamentInfoMap } from '@/components/app/tournaments/TournamentMeta/tournamentMetaLib';

// The same deck may enter several events. Fetch its contents once, using the newest source revision.
export function useProfileDecklists(
  entries: TournamentDeckResponse[],
  events: TournamentInfoMap,
  enabled: boolean,
) {
  const client = useQueryClient();
  const session = useSession();
  const viewer = session.data?.user.id;
  const versions = useMemo(() => {
    const ids = new Map<string, number>();
    for (const { deck, tournamentDeck } of entries) {
      if (deck?.public !== 1) continue;
      const imported = events[tournamentDeck.tournamentId]?.tournament.updatedAt;
      ids.set(
        deck.id,
        Math.max(
          ids.get(deck.id) ?? 0,
          new Date(deck.updatedAt).getTime(),
          imported ? new Date(imported).getTime() : 0,
        ),
      );
    }
    return [...ids].sort(([a], [b]) => a.localeCompare(b));
  }, [entries, events]);
  return useQuery({
    queryKey: deckKeys.profileLists(versions, viewer),
    enabled: enabled && !session.isPending,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const lists: Record<string, string[]> = {};
      const missing: string[] = [];
      function remember(id: string, rows: DeckCardResponse['data']) {
        if (!rows.some(c => c.board === 1 && c.quantity > 0)) return;
        lists[id] = [
          ...new Set(
            rows.filter(c => c.quantity > 0 && (c.board === 1 || c.board === 2)).map(c => c.cardId),
          ),
        ];
      }
      for (const [id, revision] of versions) {
        const detail = client.getQueryState<DeckData>(deckKeys.detail(id, viewer));
        const cards = client.getQueryState<DeckCardResponse>(deckKeys.cards(id, viewer));
        if (
          detail?.data?.deck.public === 1 &&
          cards?.data &&
          !cards.isInvalidated &&
          !detail.isInvalidated &&
          (cards.data.sourceRevision ?? 0) >= revision
        ) {
          remember(id, cards.data.data);
        } else missing.push(id);
      }
      // Forty UUIDs fit comfortably in a GET URL. Limit a popular leader to two simultaneous batches.
      const revisions = new Map(versions);
      for (let offset = 0; offset < missing.length; offset += 80) {
        const batches = [
          missing.slice(offset, offset + 40),
          missing.slice(offset + 40, offset + 80),
        ].filter(batch => batch.length);
        await Promise.all(
          batches.map(async batch => {
            const response = await fetchBulkDecks(client, batch, viewer, signal, revisions);
            for (const id of batch)
              if (response.decks[id]?.deck.public === 1) remember(id, response.cards[id] ?? []);
          }),
        );
      }
      return lists;
    },
  });
}
