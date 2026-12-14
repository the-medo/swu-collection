import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../auth/auth.ts';
import { db } from '../../db';
import { karabastRecording } from '../../db/schema/karabast_recording.ts';
import { gameResult } from '../../db/schema/game_result.ts';
import { teamMember } from '../../db/schema/team_member.ts';
import { sql, eq, and, lte, desc, gt, inArray, getTableColumns } from 'drizzle-orm';
import { team as teamTable } from '../../db/schema/team.ts';
import { getTeamMembership } from '../../lib/getTeamMembership.ts';
import { teamDeck } from '../../db/schema/team_deck.ts';
import { hasRole } from '../../../shared/lib/auth/roles.ts';
import { isUuid } from '../../../shared/lib/zod/uuid.ts';

const schema = z.object({
  datetimeFrom: z.string().optional(),
  datetimeTo: z.string().optional(),
  teamId: z.string().optional(),
});

const gameResultColumns = getTableColumns(gameResult);

export const gameResultGetRoute = new Hono<AuthExtension>().get(
  '/',
  zValidator('query', schema),
  async c => {
    const user = c.get('user');

    if (!user) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const { datetimeFrom, datetimeTo, teamId } = c.req.valid('query');

    if (teamId) {
      // Resolve shortcut to actual team ID if needed
      let resolvedTeamId = teamId;
      if (!isUuid(teamId)) {
        const [teamData] = await db
          .select({ id: teamTable.id })
          .from(teamTable)
          .where(eq(teamTable.shortcut, teamId))
          .limit(1);
        if (!teamData) {
          return c.json({ error: 'Team not found' }, 404);
        }
        resolvedTeamId = teamData.id;
      }

      const membership = await getTeamMembership(resolvedTeamId, user.id);
      if (!membership) {
        return c.json({ error: 'Forbidden' }, 403);
      }

      const teamUserIds = db
        .select({ userId: teamMember.userId })
        .from(teamMember)
        .where(eq(teamMember.teamId, resolvedTeamId));

      let whereClause;
      if (datetimeFrom && datetimeTo) {
        whereClause = and(
          inArray(gameResult.userId, teamUserIds),
          gt(gameResult.createdAt, datetimeFrom),
          lte(gameResult.createdAt, datetimeTo),
        );
      } else if (datetimeFrom) {
        whereClause = and(
          inArray(gameResult.userId, teamUserIds),
          gt(gameResult.updatedAt, datetimeFrom),
        );
      } else {
        whereClause = inArray(gameResult.userId, teamUserIds);
      }

      const results = await db
        .select(gameResultColumns)
        .from(gameResult)
        .innerJoin(
          teamDeck,
          and(eq(gameResult.deckId, teamDeck.deckId), eq(teamDeck.teamId, resolvedTeamId)),
        )
        .where(whereClause)
        .orderBy(desc(gameResult.createdAt));

      return c.json(results);
    }

    let whereClause;

    if (datetimeFrom && datetimeTo) {
      whereClause = and(
        eq(gameResult.userId, user.id),
        gt(gameResult.createdAt, datetimeFrom),
        lte(gameResult.createdAt, datetimeTo),
      );
    } else if (datetimeFrom) {
      whereClause = and(eq(gameResult.userId, user.id), gt(gameResult.updatedAt, datetimeFrom));
    } else {
      whereClause = eq(gameResult.userId, user.id);
    }

    // Keep ordinary accounts on the original query during the private rollout.
    if (!hasRole(user.role, 'admin')) {
      const results = await db
        .select(gameResultColumns)
        .from(gameResult)
        .where(whereClause)
        .orderBy(desc(gameResult.createdAt));
      return c.json(results);
    }

    // Only the personal view gets a replay link. Never cache the private frames
    // with statistics or expose them through shared team decks.
    const results = await db
      .select({
        game: gameResult,
        replay: sql<
          typeof karabastRecording.$inferSelect.metadata | null
        >`${karabastRecording.metadata} - 'note'`,
      })
      .from(gameResult)
      .leftJoin(karabastRecording, eq(karabastRecording.resultId, gameResult.id))
      .where(whereClause)
      .orderBy(desc(gameResult.createdAt));

    return c.json(
      results.map(({ game, replay }) =>
        replay
          ? {
              ...game,
              otherData: { ...(game.otherData as object), karabastReplay: replay },
            }
          : game,
      ),
    );
  },
);
