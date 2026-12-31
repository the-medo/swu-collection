import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../auth/auth.ts';
import { db } from '../../db';
import { karabastRecording } from '../../db/schema/karabast_recording.ts';
import { gameResult, type GameResultOtherData } from '../../db/schema/game_result.ts';
import { deck } from '../../db/schema/deck.ts';
import { deckReadAccess } from '../../lib/decks/deckFolderAccess.ts';
import { sql, eq, and, lte, desc, gt, or } from 'drizzle-orm';
import { team as teamTable } from '../../db/schema/team.ts';
import { getTeamMembership } from '../../lib/getTeamMembership.ts';
import {
  teamGameAccess,
  teamGameAccessChangedSince,
} from '../../lib/game-results/teamGameAccess.ts';
import { isUuid } from '../../../shared/lib/zod/uuid.ts';

const schema = z.object({
  datetimeFrom: z.string().optional(),
  datetimeTo: z.string().optional(),
  teamId: z.string().optional(),
});

export const gameResultGetRoute = new Hono<AuthExtension>().get(
  '/',
  zValidator('query', schema),
  async c => {
    const user = c.get('user');

    if (!user) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const { datetimeFrom, datetimeTo, teamId } = c.req.valid('query');

    let resolvedTeamId: string | undefined;
    if (teamId) {
      // Resolve shortcut to actual team ID if needed
      resolvedTeamId = teamId;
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
    }

    const dates =
      datetimeFrom && datetimeTo
        ? and(gt(gameResult.createdAt, datetimeFrom), lte(gameResult.createdAt, datetimeTo))
        : datetimeFrom
          ? or(
              gt(gameResult.updatedAt, datetimeFrom),
              gt(deck.updatedAt, new Date(datetimeFrom)),
              resolvedTeamId ? teamGameAccessChangedSince(resolvedTeamId, datetimeFrom) : undefined,
            )
          : undefined;

    // Join only display metadata. Replay frames are fetched separately on demand.
    const results = await db
      .select({
        game: gameResult,
        linkedDeck: { name: deck.name, formatId: deck.format, cardPoolId: deck.cardPoolId },
        replay: sql<
          typeof karabastRecording.$inferSelect.metadata | null
        >`${karabastRecording.metadata} - 'note'`,
      })
      .from(gameResult)
      .leftJoin(
        deck,
        and(eq(deck.id, gameResult.deckId), resolvedTeamId ? undefined : deckReadAccess(user.id)),
      )
      .leftJoin(karabastRecording, eq(karabastRecording.resultId, gameResult.id))
      .where(
        and(
          resolvedTeamId ? teamGameAccess(resolvedTeamId, user.id) : eq(gameResult.userId, user.id),
          dates,
        ),
      )
      .orderBy(desc(gameResult.createdAt));

    return c.json(
      results.map(({ game, linkedDeck, replay }) => {
        const otherData = { ...(game.otherData as GameResultOtherData) };
        if (linkedDeck) {
          const snapshot = otherData.deckInfo;
          otherData.deckInfo = {
            ...linkedDeck,
            ...snapshot,
            name: snapshot?.name?.trim() || linkedDeck.name,
          };
        }
        if (resolvedTeamId) {
          game.note = null;
          delete otherData.karabastReplay;
          if (replay && game.gameSource === 'karabast') {
            const { seriesId, gameNumber, partial, match, version } = replay;
            otherData.karabastReplay = {
              seriesId,
              gameNumber,
              partial,
              match,
              version,
              teamId: resolvedTeamId,
            };
          }
        } else if (replay) {
          otherData.karabastReplay = replay;
        }
        return { ...game, otherData };
      }),
    );
  },
);
