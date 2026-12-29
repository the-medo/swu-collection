import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../../db';
import { integration, userIntegration } from '../../db/schema/integration.ts';
import { decrypt, generateIntegrationTokens } from '../utils/tokenUtils.ts';

export const linkTokenLifetimeMs = 10 * 60 * 1000;

export function matchesKarabastToken(encrypted: string | null, supplied: string) {
  if (!encrypted || !supplied) return false;
  try {
    return decrypt(encrypted) === supplied;
  } catch {
    // An unreadable credential must not prevent the other player's result.
    return false;
  }
}

// A short-lived access token may have expired while Karabast can still refresh.
export const activeKarabastLink = and(
  isNotNull(userIntegration.linkedAt),
  isNull(userIntegration.revokedAt),
  isNotNull(userIntegration.refreshTokenEnc),
  gt(userIntegration.refreshTokenExpiresAt, sql`clock_timestamp() AT TIME ZONE 'UTC'`),
);

export async function exchangeKarabastToken(
  externalUserId: string,
  kind: 'link' | 'refresh',
  token: string,
) {
  return db.transaction(async tx => {
    // Serialize consumption with rotation, relinking and either side's unlink.
    // Read the latest credential after waiting for any concurrent writer.
    const [row] = await tx
      .select({
        id: userIntegration.id,
        linkedAt: userIntegration.linkedAt,
        updatedAt: userIntegration.updatedAt,
        revokedAt: userIntegration.revokedAt,
        linkTokenEnc: userIntegration.linkTokenEnc,
        refreshTokenEnc: userIntegration.refreshTokenEnc,
        refreshTokenExpiresAt: userIntegration.refreshTokenExpiresAt,
      })
      .from(userIntegration)
      .innerJoin(integration, eq(integration.id, userIntegration.integrationId))
      .where(
        and(eq(integration.name, 'karabast'), eq(userIntegration.externalUserId, externalUserId)),
      )
      .for('update', { of: userIntegration });

    if (kind === 'link') {
      // Only approval writes updatedAt while confirmation is pending.
      if (
        !row ||
        row.revokedAt ||
        row.linkedAt ||
        row.updatedAt.getTime() + linkTokenLifetimeMs <= Date.now() ||
        !matchesKarabastToken(row.linkTokenEnc, token)
      )
        return { error: 'Invalid link token or user ID' };
    } else {
      if (!row?.linkedAt || row.revokedAt || !matchesKarabastToken(row.refreshTokenEnc, token))
        return { error: 'Invalid refresh token or user ID' };
      if (!row.refreshTokenExpiresAt || row.refreshTokenExpiresAt.getTime() <= Date.now())
        return { error: 'Refresh token expired' };
    }

    const tokens = generateIntegrationTokens();
    await tx
      .update(userIntegration)
      .set({
        linkTokenEnc: null,
        linkedAt: row.linkedAt ?? tokens.now,
        accessTokenEnc: tokens.accessTokenEnc,
        refreshTokenEnc: tokens.refreshTokenEnc,
        accessTokenExpiresAt: tokens.accessExpiresAt,
        refreshTokenExpiresAt: tokens.refreshExpiresAt,
        updatedAt: tokens.now,
      })
      .where(eq(userIntegration.id, row.id));

    return {
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expires_in: tokens.expiresIn,
    };
  });
}
