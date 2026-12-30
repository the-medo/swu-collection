import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { deckCard } from '../../db/schema/deck_card.ts';
import { deck } from '../../db/schema/deck.ts';
import { tournament } from '../../db/schema/tournament.ts';
import { tournamentDeck } from '../../db/schema/tournament_deck.ts';
import {
  meleeAppearance,
  meleeAppearanceDeck,
  meleePlayer,
} from '../../db/schema/melee_identity.ts';
import type { Database } from '../creators/types.ts';

// Never filter out private or conflicting candidates before testing uniqueness.
export function participantDecks(
  database: Database,
  connection: { username: string; meleeUserId: string },
  events: { id: string; placement: number | null }[],
) {
  const placements = events.flatMap(({ id, placement }) =>
    placement && placement > 0
      ? [and(eq(tournamentDeck.tournamentId, id), eq(tournamentDeck.placement, placement))]
      : [],
  );
  return database
    .select({
      tournamentId: tournamentDeck.tournamentId,
      id: deck.id,
      name: deck.name,
      visibility: deck.public,
      leaderId: deck.leaderCardId1,
      leaderId2: deck.leaderCardId2,
      baseId: deck.baseCardId,
      hasDecklist: sql<boolean>`exists(select 1 from ${deckCard} where ${deckCard.deckId} = ${deck.id} and ${deckCard.board} = 1 and ${deckCard.quantity} > 0)`,
      username: tournamentDeck.meleePlayerUsername,
      placement: tournamentDeck.placement,
      accountGuid: meleePlayer.meleeUserId,
      conflicted: sql<boolean>`coalesce(${meleeAppearance.conflicted},false) or
      (${meleeAppearance.id} is not null and
       (${meleeAppearanceDeck.decklistGuid} is distinct from ${tournamentDeck.meleeDecklistGuid} or
        ${meleeAppearance.meleeTournamentId} is distinct from ${tournament.meleeId}))`,
    })
    .from(tournamentDeck)
    .innerJoin(tournament, eq(tournament.id, tournamentDeck.tournamentId))
    .innerJoin(deck, eq(deck.id, tournamentDeck.deckId))
    .leftJoin(
      meleeAppearanceDeck,
      and(
        eq(meleeAppearanceDeck.tournamentId, tournamentDeck.tournamentId),
        eq(meleeAppearanceDeck.deckId, tournamentDeck.deckId),
      ),
    )
    .leftJoin(meleeAppearance, eq(meleeAppearance.id, meleeAppearanceDeck.appearanceId))
    .leftJoin(meleePlayer, eq(meleePlayer.id, meleeAppearance.playerId))
    .where(
      and(
        inArray(
          tournamentDeck.tournamentId,
          events.map(e => e.id),
        ),
        or(
          eq(meleePlayer.meleeUserId, connection.meleeUserId),
          sql`lower(${tournamentDeck.meleePlayerUsername}) = ${connection.username.toLowerCase()}`,
          ...placements,
        ),
      ),
    );
}
