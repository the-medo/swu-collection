import type { CanvasTools } from './canvases.ts';
import { createAccountRepository, type AccountRepository } from './account.ts';
import { createCardPoolRepository, type CardPoolRepository } from './card-pools.ts';
import { createDeckWritingRepository, type DeckWritingRepository } from './deck-writing.ts';
import { createCollectionRepository, type CollectionRepository } from './collections.ts';
import type { McpToolName } from './tools/registry.ts';
export type { McpToolName } from './tools/registry.ts';
import { createArticleRepository } from './articles/repository.ts';
import { createArticleAssets } from './articles/assets.ts';
import { createArticleTemplates } from './articles/templates.ts';
import type { ArticleServices } from './articles/tools.ts';
import { mcpMutation } from '../server/db/schema/mcp-mutation.ts';
import postgres from 'postgres';
import { and, count, eq, gt, sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { checkMcpGrant, type Identity } from '../server/auth/mcpGrant.ts';
export type { Identity } from '../server/auth/mcpGrant.ts';
import { createDeckRepository, type DeckRepository } from './decks.ts';
import { mcpToolUsage } from '../server/db/schema/mcp-usage.ts';

export interface McpRepository extends DeckRepository {
  library?: { database: PostgresJsDatabase; resource: string };
  canvases?: CanvasTools;
  articleServices?: ArticleServices;
  collections?: CollectionRepository;
  cardPools?: CardPoolRepository;
  account?: AccountRepository;
  deckWriting?: DeckWritingRepository;
  authorize(claims: unknown): Promise<Identity | 'invalid' | 'restricted'>;
  admit(identity: Pick<Identity, 'userId' | 'clientId'>, tool: McpToolName): Promise<string | null>;
  finish(
    id: string,
    outcome: 'success' | 'error',
    resultCount: number,
    durationMs: number,
  ): Promise<void>;
  health(): Promise<void>;
}

export function createMcpRepository(
  database: PostgresJsDatabase,
  resource: string,
  callsPerMinute: number,
): McpRepository {
  const assets = createArticleAssets(database);
  return {
    library: { database, resource },
    canvases: { database },
    collections: createCollectionRepository(database),
    cardPools: createCardPoolRepository(database),
    account: createAccountRepository(database, resource, callsPerMinute),
    deckWriting: createDeckWritingRepository(database),
    articleServices: {
      articles: createArticleRepository(database),
      assets,
      templates: createArticleTemplates(database, assets),
    },
    ...createDeckRepository(database),
    async authorize(claims) {
      return checkMcpGrant(database, resource, claims);
    },
    async admit(identity, tool) {
      return database.transaction(async transaction => {
        // Serialize only this user's admissions, including across replicas.
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${identity.userId}, 0))`,
        );
        const [usage] = await transaction
          .select({ calls: count() })
          .from(mcpToolUsage)
          .where(
            and(
              eq(mcpToolUsage.userId, identity.userId),
              gt(mcpToolUsage.startedAt, sql`now() - interval '1 minute'`),
            ),
          );
        if (usage!.calls >= callsPerMinute) return null;
        const [row] = await transaction
          .insert(mcpToolUsage)
          .values({ userId: identity.userId, clientId: identity.clientId, tool })
          .returning({ id: mcpToolUsage.id });
        return row!.id;
      });
    },
    async finish(id, outcome, resultCount, durationMs) {
      await database
        .update(mcpToolUsage)
        .set({ outcome, resultCount, durationMs })
        .where(eq(mcpToolUsage.id, id));
    },
    async health() {
      await database.select({ requestId: mcpMutation.requestId }).from(mcpMutation).limit(1);
      await database.select({ id: mcpToolUsage.id }).from(mcpToolUsage).limit(1);
    },
  };
}

export function connectMcpDatabase(databaseUrl: string, resource: string, callsPerMinute: number) {
  const queryClient = postgres(databaseUrl, { max: 4, idle_timeout: 20, connect_timeout: 5 });
  const database = drizzle({ client: queryClient });
  return {
    repository: createMcpRepository(database, resource, callsPerMinute),
    close: () => queryClient.end({ timeout: 5 }),
  };
}
