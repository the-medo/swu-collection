import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { checkMcpGrant } from '../../auth/mcpGrant.ts';
import type { Database } from '../creators/types.ts';
import { envelope, operationMac } from '../../../mcp/owner/client.ts';
import { matches } from '../../../mcp/data.ts';
import type { ToolContext } from '../../../mcp/tools/definition.ts';
import { ToolFailure } from '../../../mcp/tools/results.ts';

export type Operation = {
  name: string;
  readOnly: boolean;
  run: (raw: unknown, context: ToolContext) => Promise<object>;
};
export function bindOperation<T extends z.ZodType>(
  tool: {
    name: string;
    annotations: { readOnlyHint: boolean };
    inputSchema: T;
    requiredScopes: (raw: unknown) => readonly string[];
  },
  handler: (input: z.output<T>, context: ToolContext) => object | Promise<object>,
): Operation {
  return {
    name: tool.name,
    readOnly: tool.annotations.readOnlyHint,
    async run(raw, context) {
      const input = tool.inputSchema.parse(raw);
      if (tool.requiredScopes(raw).some(s => !context.actor.scopes.includes(s)))
        throw new ToolFailure('Reconnect and approve the required permissions.', 403);
      return handler(input, context);
    },
  };
}

export async function runOperation(
  db: Database,
  resource: string,
  websiteOrigin: string,
  key: string,
  operations: (database: Database) => readonly Operation[],
  body: string,
  mac: string,
) {
  const denied = () => new ToolFailure('This operation is not authorized.', 403);
  if (key.length < 32 || !matches(operationMac(key, body), mac)) throw denied();
  const request = envelope.parse(JSON.parse(body));
  const now = Math.floor(Date.now() / 1000);
  if (
    request.audience !== resource ||
    request.expires <= now ||
    request.expires > now + 35 ||
    request.expires > request.claims.exp ||
    request.claims.iat > now + 5
  )
    throw denied();
  const handler = operations(db).find(op => op.name === request.operation);
  if (!handler) throw denied();
  const grant = await checkMcpGrant(db, resource, request.claims);
  if (typeof grant === 'string') throw denied();
  const actor = grant;
  const { sid, iat, exp } = request.claims;
  async function execute(database: Database, operation: Operation) {
    if (request.expires <= Math.floor(Date.now() / 1000)) throw denied();
    const response = await operation.run(request.input, {
      actor,
      websiteOrigin,
      grant: { sid, iat, exp, resource },
    });
    // A long archive read can outlive a session or scope. Writes recheck the
    // grant before committing the data and receipt together. A signed request
    // admitted in time cannot subsequently fail just because its clock ran out.
    const current = await checkMcpGrant(database, resource, request.claims);
    if (typeof current === 'string' || actor.scopes.some(scope => !current.scopes.includes(scope)))
      throw denied();
    if (operation.readOnly && request.expires <= Math.floor(Date.now() / 1000))
      throw new ToolFailure('The read took too long. Retry or narrow the request.', 504);
    const json = JSON.stringify(response);
    if (Buffer.byteLength(json) > 700_000)
      throw new ToolFailure('Result too large. Narrow the request.', 413);
    return json;
  }
  if (handler.readOnly) return execute(db, handler);
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='4s'`);
    await tx.execute(sql`set local statement_timeout='10s'`);
    const writer = operations(tx).find(op => op.name === request.operation);
    if (!writer || writer.readOnly) throw denied();
    return execute(tx, writer);
  });
}
