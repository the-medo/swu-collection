import { getCrossfireServices } from '../crossfire.ts';
import { replayIndicators, replayOperations } from '../../lib/mcp/replays.ts';
import { statisticsOperations } from '../../lib/mcp/statistics.ts';
import { collectionOperations } from '../../lib/mcp/collectionEdits.ts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AuthExtension } from '../../auth/auth.ts';
import { mcpResourceUrl } from '../../auth/auth.ts';
import type { Database } from '../../lib/creators/types.ts';
import { db } from '../../db/index.ts';
import { runOperation } from '../../lib/mcp/operations.ts';
import { deckOperations } from '../../lib/mcp/deckVersions.ts';
import { DeckEditError } from '../../lib/decks/deckEditing.ts';
import { toolException } from '../../../mcp/tools/results.ts';

const replays = {
  native: () =>
    process.env.CROSSFIRE_ENABLED === '1' ? getCrossfireServices().participantReplays : undefined,
};
const reads = [
  ...replayOperations(db, replays),
  ...(mcpResourceUrl ? statisticsOperations(db, mcpResourceUrl, replayIndicators(replays)) : []),
];

const operations = (database: Database) => [
  ...deckOperations(database),
  ...collectionOperations(database),
  ...reads,
];

// Service-to-service only. Authenticate the exact bytes before parsing the
// envelope and applying the operation's strict input contract. No browser
// session (or user ID in tool input) can authorize a call.
export const mcpOperationsRoute = new Hono<AuthExtension>().post(
  '/',
  bodyLimit({ maxSize: 400_000 }),
  async c => {
    c.header('Cache-Control', 'no-store');
    const key = process.env.MCP_OPERATIONS_SECRET,
      website = process.env.BETTER_AUTH_URL;
    if (!mcpResourceUrl || !website || !key || key.length < 32)
      return c.json({ message: 'Connected operations unavailable.' }, 503);
    const mac = c.req.header('x-mcp-operation');
    if (!mac || c.req.header('origin') || c.req.header('authorization') || c.req.header('cookie'))
      return c.json({ message: 'Service authorization required.' }, 403);
    try {
      const json = await runOperation(
        db,
        mcpResourceUrl,
        new URL(website).origin,
        key,
        operations,
        await c.req.text(),
        mac,
      );
      return c.body(json, 200, { 'Content-Type': 'application/json; charset=utf-8' });
    } catch (error) {
      if (error instanceof DeckEditError) return c.json({ message: error.message }, error.status);
      const failure = toolException(error).structuredContent;
      return c.json({ message: failure.message }, failure.status as ContentfulStatusCode);
    }
  },
);
