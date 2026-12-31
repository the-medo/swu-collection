import { and, eq, exists, gt, inArray, or } from 'drizzle-orm';
import { db } from '../../db';
import { gameResult } from '../../db/schema/game_result.ts';
import { teamDeck } from '../../db/schema/team_deck.ts';
import { teamMember } from '../../db/schema/team_member.ts';

// Apply the same current membership and deck checks to discovery and playback.
// A cached result ID or a former team membership cannot grant replay access.
export function teamGameAccess(teamId: string, viewerId: string) {
  const members = db
    .select({ id: teamMember.userId })
    .from(teamMember)
    .where(eq(teamMember.teamId, teamId));
  const decks = db
    .select({ id: teamDeck.deckId })
    .from(teamDeck)
    .where(eq(teamDeck.teamId, teamId));
  return and(
    exists(
      db
        .select({ id: teamMember.userId })
        .from(teamMember)
        .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, viewerId))),
    ),
    inArray(gameResult.userId, members),
    inArray(gameResult.deckId, decks),
    eq(gameResult.statisticsScope, 'standard'),
  );
}

// Linking an existing deck or joining a team makes earlier results visible
// without writing to the individual results or changing their timestamps.
export function teamGameAccessChangedSince(teamId: string, since: string) {
  return or(
    inArray(
      gameResult.userId,
      db
        .select({ id: teamMember.userId })
        .from(teamMember)
        .where(and(eq(teamMember.teamId, teamId), gt(teamMember.joinedAt, since))),
    ),
    inArray(
      gameResult.deckId,
      db
        .select({ id: teamDeck.deckId })
        .from(teamDeck)
        .where(and(eq(teamDeck.teamId, teamId), gt(teamDeck.addedAt, since))),
    ),
  );
}
