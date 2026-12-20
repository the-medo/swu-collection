import { and, eq, exists, gt, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import { deck } from '../../db/schema/deck.ts';
import { deckCard } from '../../db/schema/deck_card.ts';
import { cardPoolCards } from '../../db/schema/card_pool.ts';
import { cardPoolDeckCards, cardPoolDecks } from '../../db/schema/card_pool_deck.ts';
import { getDeckCardFilters, type SearchParams } from '../../../shared/types/search.ts';

// Public discovery uses the same visibility gates for anonymous visitors and owners.
export const publicDeck = and(
  eq(deck.public, 1),
  or(
    isNull(deck.cardPoolId),
    exists(
      db
        .select({ id: cardPoolDecks.deckId })
        .from(cardPoolDecks)
        .where(
          and(
            eq(cardPoolDecks.deckId, deck.id),
            eq(cardPoolDecks.cardPoolId, deck.cardPoolId),
            eq(cardPoolDecks.userId, deck.userId),
            eq(cardPoolDecks.visibility, 'public'),
          ),
        ),
    ),
  ),
);

function hasAnyCard(ids: string[], board?: SearchParams['board'], copies = 1) {
  const normal = db
    .select({ id: deckCard.deckId })
    .from(deckCard)
    .where(
      and(
        // EXISTS lets PostgreSQL probe the deck index when a long exclusion list
        // is too big to hash. An uncorrelated IN may rescan a materialized list.
        copies === 1 ? eq(deckCard.deckId, deck.id) : undefined,
        inArray(deckCard.cardId, ids),
        gt(deckCard.quantity, 0),
        board ? eq(deckCard.board, board === 'side' ? 2 : 1) : inArray(deckCard.board, [1, 2]),
      ),
    );
  // For a quantity threshold, aggregate the single card's rows once per deck.
  const normalMatch =
    copies === 1
      ? exists(normal)
      : inArray(
          deck.id,
          normal.groupBy(deckCard.deckId).having(sql`sum(${deckCard.quantity}) >= ${copies}`),
        );
  if (board === 'side') return and(isNull(deck.cardPoolId), normalMatch)!;

  const pool = db
    .select({ id: cardPoolDeckCards.deckId })
    .from(cardPoolDeckCards)
    .innerJoin(
      cardPoolCards,
      and(
        eq(cardPoolCards.cardPoolId, deck.cardPoolId),
        eq(cardPoolCards.cardPoolNumber, cardPoolDeckCards.cardPoolNumber),
      ),
    )
    .where(
      and(
        eq(cardPoolDeckCards.deckId, deck.id),
        eq(cardPoolDeckCards.location, 'deck'),
        inArray(cardPoolCards.cardId, ids),
      ),
    );
  return or(
    copies === 1
      ? sql`coalesce(${or(inArray(deck.leaderCardId1, ids), inArray(deck.leaderCardId2, ids), inArray(deck.baseCardId, ids))}, false)`
      : undefined,
    and(isNull(deck.cardPoolId), normalMatch),
    and(
      isNotNull(deck.cardPoolId),
      exists(
        copies === 1
          ? pool
          : pool.groupBy(cardPoolDeckCards.deckId).having(sql`count(*) >= ${copies}`),
      ),
    ),
  )!;
}

export function deckCardConditions(params: SearchParams) {
  const conditions = [];
  const excluded = new Map<SearchParams['board'], string[]>();
  for (const { id, board, copies = 1, exclude } of getDeckCardFilters(params)) {
    // Exclusions that allow zero copies share an EXISTS check per board.
    // Higher thresholds must be checked separately so different cards never add up.
    if (exclude && copies === 1) {
      const ids = excluded.get(board) ?? [];
      ids.push(id);
      excluded.set(board, ids);
    } else {
      const match = hasAnyCard([id], board, copies);
      conditions.push(exclude ? not(match) : match);
    }
  }
  for (const [board, ids] of excluded) conditions.push(not(hasAnyCard(ids, board)));
  return and(...conditions);
}

// Imports can create a public standings entry before a list is available.
export const hasMainDeck = exists(
  db
    .select({ id: deckCard.deckId })
    .from(deckCard)
    .where(and(eq(deckCard.deckId, deck.id), eq(deckCard.board, 1), gt(deckCard.quantity, 0))),
);
