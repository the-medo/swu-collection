import { processKarabastGame } from '../../../../lib/game-results/processKarabastGame.ts';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { validateCliendIdSecretCredentials } from '../../../../lib/utils/tokenUtils.ts';
import { db } from '../../../../db';
import {
  integration,
  userIntegration,
  integrationGameData,
} from '../../../../db/schema/integration.ts';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { activeKarabastLink, matchesKarabastToken } from '../../../../lib/karabast/tokens.ts';
import { IntegrationType } from '../../../../../shared/types/integration.ts';

const playerDataSchema = z.object({
  id: z.string(),
  accessToken: z.string().nullable().optional(),
  leader: z.string().optional().nullable(),
  base: z.string().optional().nullable(),
  deck: z.any().optional().nullable(),
  isWinner: z.boolean(),
});

const playerSchema = z.object({
  data: playerDataSchema,
  cardMetrics: z.any().optional().nullable(),
});

const gameResultDataSchema = z.object({
  gameId: z.string(),
  lobbyId: z.string(),
  startedAt: z.string(),
  finishedAt: z.string(),
  roundNumber: z.number(),
  sequenceNumber: z.number(),
  format: z.string(),
  players: z.array(playerSchema),
});

const schema = z.object({
  integration: z.literal('karabast'),
  client_id: z.string(),
  client_secret: z.string(),
  data: gameResultDataSchema,
});

export const karabastGameResultPostRoute = new Hono<AuthExtension>().post(
  '/',
  zValidator('json', schema),
  async c => {
    const { client_id: clientId, client_secret: clientSecret, data } = c.req.valid('json');

    if (!validateCliendIdSecretCredentials(IntegrationType.Karabast, clientId, clientSecret)) {
      return c.json({ error: 'Invalid client credentials' }, 400);
    }

    // Get integration ID
    const [integrationRecord] = await db
      .select()
      .from(integration)
      .where(eq(integration.name, 'karabast'));

    if (!integrationRecord) {
      return c.json({ error: 'Integration not found' }, 400);
    }

    const seats = data.players.slice(0, 2).map(({ data }) => ({
      id: data.id,
      token: data.accessToken,
    }));
    for (const player of data.players) delete player.data.accessToken;

    const insertedRecord = await db.transaction(async tx => {
      // Hold the authorized links until receipt so a concurrent disconnect or
      // token rotation cannot invalidate a player between lookup and insert.
      const links = await tx
        .select({
          userId: userIntegration.userId,
          externalUserId: userIntegration.externalUserId,
          accessTokenEnc: userIntegration.accessTokenEnc,
        })
        .from(userIntegration)
        .where(
          and(
            eq(userIntegration.integrationId, integrationRecord.id),
            inArray(
              userIntegration.externalUserId,
              seats.map(seat => seat.id),
            ),
            activeKarabastLink,
            gt(userIntegration.accessTokenExpiresAt, sql`clock_timestamp() AT TIME ZONE 'UTC'`),
          ),
        )
        .for('share');

      const [userId1, userId2] = seats.map(({ id, token }) =>
        token
          ? links.find(
              link =>
                link.externalUserId === id && matchesKarabastToken(link.accessTokenEnc, token),
            )?.userId
          : null,
      );
      if (!userId1 && !userId2) return null;

      const [record] = await tx
        .insert(integrationGameData)
        .values({
          integrationId: integrationRecord.id,
          gameId: data.gameId,
          lobbyId: data.lobbyId,
          userId1,
          userId2,
          data,
        })
        .returning();
      return record;
    });
    if (!insertedRecord) return c.json({ error: 'No valid Karabast connection' }, 401);
    await processKarabastGame(insertedRecord);

    return c.json({ success: true });
  },
);
