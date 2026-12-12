import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, eq, exists, isNull } from 'drizzle-orm';
import type { AuthExtension } from '../../../../../auth/auth.ts';
import { db } from '../../../../../db';
import { teamDeck } from '../../../../../db/schema/team_deck.ts';
import { teamMember } from '../../../../../db/schema/team_member.ts';
import { deck } from '../../../../../db/schema/deck.ts';

export const teamsIdDecksDeckIdPatchRoute = new Hono<AuthExtension>().patch(
  '/',
  zValidator('param', z.object({ id: z.guid(), deckId: z.guid() })),
  zValidator('json', z.object({ ownerApproved: z.boolean() })),
  async c => {
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);
    const { id: teamId, deckId } = c.req.valid('param');
    const owner = db
      .select({ id: deck.id })
      .from(deck)
      .innerJoin(teamMember, eq(teamMember.userId, deck.userId))
      .where(
        and(
          eq(teamMember.teamId, teamId),
          eq(deck.id, deckId),
          eq(deck.userId, user.id),
          isNull(deck.cardPoolId),
        ),
      );
    const [updated] = await db
      .update(teamDeck)
      .set(c.req.valid('json'))
      .where(and(eq(teamDeck.teamId, teamId), eq(teamDeck.deckId, deckId), exists(owner)))
      .returning();
    if (!updated) return c.json({ message: 'Team deck not found' }, 404);
    return c.json({ data: updated });
  },
);
