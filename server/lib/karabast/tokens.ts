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

// Older reapprovals cleared linkedAt and could leave a link token alongside
// working credentials. Only a credential-free approval can be claimed or removed.
export const pendingKarabastApproval = and(
  isNull(userIntegration.revokedAt),
  isNotNull(userIntegration.linkTokenEnc),
  isNull(userIntegration.accessTokenEnc),
  isNull(userIntegration.refreshTokenEnc),
);

// A short-lived access token may have expired while Karabast can still refresh.
export const activeKarabastLink = and(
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
        updatedAt: userIntegration.updatedAt,
        linkTokenEnc: userIntegration.linkTokenEnc,
        refreshTokenEnc: userIntegration.refreshTokenEnc,
        refreshTokenExpiresAt: userIntegration.refreshTokenExpiresAt,
      })
      .from(userIntegration)
      .innerJoin(integration, eq(integration.id, userIntegration.integrationId))
      .where(
        and(
          eq(integration.name, 'karabast'),
          eq(userIntegration.externalUserId, externalUserId),
          kind === 'link' ? pendingKarabastApproval : isNull(userIntegration.revokedAt),
        ),
      )
      .for('update', { of: userIntegration });

    if (kind === 'link') {
      // Only approval writes updatedAt while confirmation is pending.
      if (
        !row ||
        row.updatedAt.getTime() + linkTokenLifetimeMs <= Date.now() ||
        !matchesKarabastToken(row.linkTokenEnc, token)
      )
        return { error: 'Invalid link token or user ID' };
    } else {
      if (!row || !matchesKarabastToken(row.refreshTokenEnc, token))
        return { error: 'Invalid refresh token or user ID' };
      if (!row.refreshTokenExpiresAt || row.refreshTokenExpiresAt.getTime() <= Date.now())
        return { error: 'Refresh token expired' };
    }

    const tokens = generateIntegrationTokens();
    await tx
      .update(userIntegration)
      .set({
        linkTokenEnc: null,
        linkedAt: kind === 'link' ? tokens.now : undefined,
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
