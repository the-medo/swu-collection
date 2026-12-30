import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { identityClaims } from '../../server/auth/mcpGrant.ts';
import {
  defineTool,
  type ToolAnnotations,
  type ToolContext,
  type ToolScope,
} from '../tools/definition.ts';
import { ToolFailure } from '../tools/results.ts';

export const envelope = z.strictObject({
  audience: z.string().url(),
  claims: identityClaims.strict(),
  expires: z.number().int(),
  operation: z.string().min(1).max(64),
  input: z.unknown(),
});
export function operationMac(key: string, body: string) {
  return createHmac('sha256', key)
    .update('swubase-mcp-operation-v1\n')
    .update(body)
    .digest('base64url');
}

export async function callOwner(
  name: string,
  input: unknown,
  { actor, grant, websiteOrigin }: ToolContext,
) {
  const key = process.env.MCP_OPERATIONS_SECRET;
  if (!key || key.length < 32 || !grant)
    throw new ToolFailure('This connected operation is unavailable on this installation.', 503);
  const { resource, ...session } = grant;
  const body = JSON.stringify({
    audience: resource,
    claims: { ...session, sub: actor.userId, azp: actor.clientId, scope: actor.scopes.join(' ') },
    expires: Math.min(session.exp, Math.floor(Date.now() / 1000) + 30),
    operation: name,
    input,
  });
  // Only the configured OAuth issuer origin, with no redirects, browser
  // cookies or OAuth token. No requester can supply a host, path or identity.
  const response = await fetch(new URL('/api/mcp/operations', websiteOrigin), {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(45_000),
    headers: { 'content-type': 'application/json', 'x-mcp-operation': operationMac(key, body) },
    body,
  });
  if (!response.ok) {
    const failure = z
      .strictObject({ message: z.string().max(800) })
      .safeParse(await response.json().catch(() => null));
    if (failure.success && [400, 401, 403, 404, 409, 413, 429, 503, 504].includes(response.status))
      throw new ToolFailure(failure.data.message, response.status);
    throw new ToolFailure('The connected operation is temporarily unavailable.', 503);
  }
  return z.record(z.string(), z.unknown()).parse(await response.json());
}

// Only tools explicitly bound on the main application can use the private
// service. The same strict schemas and permission checks run at both ends.
export function ownerTool<const Name extends string, Shape extends z.ZodRawShape>(spec: {
  name: Name;
  description: string;
  inputSchema: z.ZodObject<Shape>;
  scopes: readonly ToolScope[];
  additionalScopes?: (input: z.output<z.ZodObject<Shape>>) => readonly ToolScope[];
  annotations: ToolAnnotations;
  countField?: string;
}) {
  return {
    ...defineTool({
      ...spec,
      execute: (input, context) => callOwner(spec.name, input, context),
      count: data => {
        const field = spec.countField ? data[spec.countField] : undefined;
        return Array.isArray(field) ? field.length : 1;
      },
    }),
    connected: true as const,
  };
}
