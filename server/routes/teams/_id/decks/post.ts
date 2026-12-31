import { invalidateGameResultSockets } from '../../../../lib/ws/gameResultsRealtime.ts';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { zTeamDeckRequest } from '../../../../../types/ZTeam.ts';
import { db } from '../../../../db';
import { teamDeck } from '../../../../db/schema/team_deck.ts';
import { deck } from '../../../../db/schema/deck.ts';
import { eq } from 'drizzle-orm';
import { parentDeckId } from '../../../../lib/decks/deckReferences.ts';
import type { AuthExtension } from '../../../../auth/auth.ts';
import z from 'zod';
import { getTeamMembership } from '../../../../lib/getTeamMembership.ts';

export const teamsIdDecksPostRoute = new Hono<AuthExtension>().post(
  '/',
  zValidator('json', zTeamDeckRequest),
  async c => {
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);

    const teamId = z.guid().parse(c.req.param('id'));
    const deckId = await parentDeckId(c.req.valid('json').deckId);

    // Check if deck exists
    const [existingDeck] = await db.select().from(deck).where(eq(deck.id, deckId)).limit(1);

    if (!existingDeck) {
      return c.json({ message: 'Deck not found' }, 404);
    }

    // Check if deck is private
    if (existingDeck.public === 0) {
      return c.json({ message: 'Private decks cannot be added to a team' }, 400);
    }

    // Check membership (owner or member)
    const membership = await getTeamMembership(teamId, user.id);

    if (!membership) {
      return c.json({ message: 'You must be a team member to add decks' }, 403);
    }

    const [added] = await db
      .insert(teamDeck)
      .values({
        teamId,
        deckId,
        ownerApproved: existingDeck.userId === user.id && !existingDeck.cardPoolId,
      })
      .onConflictDoNothing()
      .returning();
    if (!added) return c.json({ message: 'This deck is already added to the team' }, 400);

    invalidateGameResultSockets({ teamId });
    return c.json({ data: added }, 201);
  },
);
