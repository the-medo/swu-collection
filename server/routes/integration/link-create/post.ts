import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../../auth/auth.ts';
import {
  encrypt,
  generateLinkToken,
  validateClientIdCredentials,
} from '../../../lib/utils/tokenUtils.ts';
import { db } from '../../../db';
import { integration, userIntegration } from '../../../db/schema/integration.ts';
import { and, eq, lte, ne } from 'drizzle-orm';
import { linkTokenLifetimeMs, pendingKarabastApproval } from '../../../lib/karabast/tokens.ts';
import { IntegrationType } from '../../../../shared/types/integration.ts';

const schema = z.object({
  clientId: z.string(),
  externalUserId: z.string().min(1),
  scopes: z.array(z.string()),
  integration: z.literal('karabast'),
  metadata: z.json().optional(),
});

export const linkCreatePostRoute = new Hono<AuthExtension>().post(
  '/',
  zValidator('json', schema),
  async c => {
    c.header('Cache-Control', 'no-store');
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const {
      clientId,
      externalUserId,
      scopes,
      integration: integrationName,
      metadata,
    } = c.req.valid('json');

    if (!validateClientIdCredentials(IntegrationType.Karabast, clientId)) {
      return c.json({ error: 'Invalid client ID' }, 400);
    }

    // Get integration ID
    const [integrationRecord] = await db
      .select()
      .from(integration)
      .where(eq(integration.name, integrationName));

    if (!integrationRecord) {
      return c.json({ error: 'Integration not found' }, 400);
    }

    const linkToken = generateLinkToken();
    const linkTokenEnc = encrypt(linkToken);

    // Start a fresh approval. Never transfer existing credentials to a new external ID
    // or leave them usable while Karabast is confirming the replacement link.
    const pending = {
      externalUserId,
      linkTokenEnc,
      scopes,
      metadata: metadata ?? {},
      accessTokenEnc: null,
      accessTokenExpiresAt: null,
      refreshTokenEnc: null,
      refreshTokenExpiresAt: null,
      linkedAt: null,
      revokedAt: null,
      lastUsedAt: null,
      updatedAt: new Date(),
    };
    try {
      await db.transaction(async tx => {
        // An abandoned approval must not reserve an external ID forever.
        // A caller-supplied ID cannot prove ownership of a credentialed link,
        // even after refresh expiry or an interrupted legacy account switch.
        await tx
          .delete(userIntegration)
          .where(
            and(
              eq(userIntegration.integrationId, integrationRecord.id),
              eq(userIntegration.externalUserId, externalUserId),
              ne(userIntegration.userId, user.id),
              pendingKarabastApproval,
              lte(
                userIntegration.updatedAt,
                new Date(pending.updatedAt.getTime() - linkTokenLifetimeMs),
              ),
            ),
          );
        await tx
          .insert(userIntegration)
          .values({ userId: user.id, integrationId: integrationRecord.id, ...pending })
          .onConflictDoUpdate({
            target: [userIntegration.userId, userIntegration.integrationId],
            set: pending,
          });
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string; constraint_name?: string } }).cause;
      if (
        cause?.code === '23505' &&
        cause.constraint_name === 'user_integration_integration_id_external_user_id_unique'
      ) {
        return c.json(
          {
            error:
              'Another SWUBase account has this Karabast link. Disconnect it in that account’s Settings → Integrations. Only pending approvals expire automatically after ten minutes.',
          },
          409,
        );
      }
      throw error;
    }

    return c.json({ linkToken });
  },
);
