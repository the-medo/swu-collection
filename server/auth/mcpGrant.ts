import { and, arrayContains, eq, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hasActiveAccountRestriction } from './accountRestriction.ts';
import { MCP_RESOURCE_SCOPES, MCP_SCOPE } from '../../shared/mcp/config.ts';
import type { Database } from '../lib/creators/types.ts';
import {
  oauthClient,
  oauthClientResource,
  oauthConsent,
  oauthResource,
  session,
  user,
} from '../db/schema/auth-schema.ts';

export const identityClaims = z.object({
  sub: z.string().min(1).max(256),
  azp: z.string().min(1).max(256),
  sid: z.string().min(1).max(256),
  iat: z.number().int(),
  exp: z.number().int(),
  scope: z.string().max(1000),
});
export type Identity = { userId: string; clientId: string; scopes: string[] };

// Invoke only after verifying the bearer JWT or a short-lived service signature.
export async function checkMcpGrant(
  database: Database,
  resource: string,
  claims: unknown,
): Promise<Identity | 'invalid' | 'restricted'> {
  const parsed = identityClaims.safeParse(claims);
  if (!parsed.success) return 'invalid';
  const { sub, azp, sid, iat } = parsed.data;
  const [grant] = await database
    .select({
      banned: user.banned,
      scopes: oauthConsent.scopes,
      banExpires: sql`${user.banExpires} at time zone 'UTC'`.mapWith((value: string | null) =>
        value === null ? null : new Date(value),
      ),
    })
    .from(user)
    .innerJoin(
      session,
      and(
        eq(session.userId, user.id),
        eq(session.id, sid),
        sql`${session.expiresAt} at time zone 'UTC' > clock_timestamp()`,
      ),
    )
    .innerJoin(oauthConsent, and(eq(oauthConsent.userId, user.id), eq(oauthConsent.clientId, azp)))
    .innerJoin(
      oauthClient,
      and(
        eq(oauthClient.clientId, oauthConsent.clientId),
        or(eq(oauthClient.disabled, false), isNull(oauthClient.disabled)),
      ),
    )
    .innerJoin(
      oauthClientResource,
      and(
        eq(oauthClientResource.clientId, oauthClient.clientId),
        eq(oauthClientResource.resourceId, resource),
      ),
    )
    .innerJoin(
      oauthResource,
      and(
        eq(oauthResource.identifier, oauthClientResource.resourceId),
        or(eq(oauthResource.disabled, false), isNull(oauthResource.disabled)),
      ),
    )
    .where(
      and(
        eq(user.id, sub),
        arrayContains(oauthConsent.scopes, [MCP_SCOPE]),
        arrayContains(oauthConsent.resources, [resource]),
        sql`date_trunc('second', ${oauthConsent.createdAt}) <= to_timestamp(${iat}) at time zone 'UTC'`,
      ),
    )
    .limit(1);
  // Better Auth's timestamp columns store UTC without a timezone. Compare
  // consent in SQL and return a timezone-bearing ban expiry to JS.
  if (!grant) return 'invalid';
  if (hasActiveAccountRestriction(grant)) return 'restricted';
  const tokenScopes = new Set(parsed.data.scope.split(/\s+/).filter(Boolean));
  const scopes = MCP_RESOURCE_SCOPES.filter(
    scope => tokenScopes.has(scope) && grant.scopes.includes(scope),
  );
  if (!scopes.includes(MCP_SCOPE)) return 'invalid';
  return { userId: sub, clientId: azp, scopes };
}
