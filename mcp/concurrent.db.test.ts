import { test, expect } from 'bun:test';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray, sql } from 'drizzle-orm';
import { user } from '../server/db/schema/auth-schema.ts';
import { collection } from '../server/db/schema/collection.ts';
import { collectionCard } from '../server/db/schema/collection_card.ts';
import { deck } from '../server/db/schema/deck.ts';
import { deckCard } from '../server/db/schema/deck_card.ts';
import { deckVersion } from '../server/db/schema/deck_version.ts';
import { mcpMutation } from '../server/db/schema/mcp-mutation.ts';
import { collectionOperations } from '../server/lib/mcp/collectionEdits.ts';
import { createAnalysisTools } from './deck-analysis.ts';
import { context, dbEnabled, testDatabase } from './testing/fixture.ts';
import { mutation } from './articles/receipts.ts';

// Separate connections must see committed fixtures. Only use fresh private IDs
// and remove them (including receipts and versions) even on assertion failure.
test.skipIf(!dbEnabled)(
  'a browser edit wins over a stale batch, retries apply once, and concurrent saves seal a single version',
  async () => {
    const { deckOperations } = await import('../server/lib/mcp/deckVersions.ts');
    const client = postgres(testDatabase().href, {
      max: 4,
      connection: { statement_timeout: 8000 },
    });
    const db = drizzle(client);
    const ctx = context(),
      { actor } = ctx,
      userId = actor.userId;
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const deckId = crypto.randomUUID();
    const printing = {
      cardId: 'coruscant-guard',
      variantId: 'coruscant-guard---106-twilight-of-the-republic',
      condition: 1,
      language: 'EN',
      foil: false,
    };
    const now = new Date();
    try {
      await db.transaction(async tx => {
        await tx.insert(user).values({
          id: userId,
          displayName: userId,
          name: userId,
          email: userId + '@invalid.local',
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          currency: 'USD',
        });
        await tx
          .insert(collection)
          .values([a, b].map(id => ({ id, userId, title: 'Collection race', collectionType: 1 })));
        await tx
          .insert(collectionCard)
          .values({ ...printing, amount: 2, collectionId: a, note: 'keep this', price: '2.40' });
        await tx.insert(deck).values({ userId, id: deckId, format: 1 });
        await tx
          .insert(deckCard)
          .values({ deckId, cardId: printing.cardId, board: 1, quantity: 1 });
      });
      const [, , preview, , apply] = collectionOperations(db);
      const plan = async () => {
        const proposal = (await preview.run(
          {
            operations: [a, b].map(collectionId => ({
              ...printing,
              collectionId,
              action: 'add',
              amount: 1,
            })),
          },
          ctx,
        )) as { applyInput: object };
        return { ...proposal.applyInput, requestId: crypto.randomUUID() };
      };
      const getRows = async () =>
        db
          .select()
          .from(collectionCard)
          .where(inArray(collectionCard.collectionId, [a, b]))
          .orderBy(collectionCard.amount);
      const stale = await plan();
      // Hold the browser's row lock until we observe the other connection
      // blocked on it. Committing also tests a writer which doesn't touch updatedAt.
      const { pending, blocked } = await db.transaction(async browser => {
        await browser
          .update(collectionCard)
          .set({ amount: 7 })
          .where(eq(collectionCard.collectionId, a));
        const pending = apply.run(stale, ctx).then(
          () => null,
          e => e,
        );
        const start = Date.now();
        for (;;) {
          const [row] = await browser.execute(
            sql`select exists (select 1 from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid))) as blocked`,
          );
          if (row.blocked || Date.now() - start > 5000) return { pending, blocked: row.blocked };
          await Bun.sleep(10);
        }
      });
      expect(await pending).toMatchObject({ status: 409 });
      expect(blocked).toBe(true);
      expect(await getRows()).toMatchObject([
        { collectionId: a, amount: 7, note: 'keep this', price: '2.40' },
      ]);
      const valid = await plan();
      const [first, second] = await Promise.all([apply.run(valid, ctx), apply.run(valid, ctx)]);
      expect(first).toEqual(second);
      expect(await getRows()).toMatchObject([
        { collectionId: b, amount: 1 },
        { collectionId: a, amount: 8, note: 'keep this', price: '2.40' },
      ]);
      const retry = crypto.randomUUID();
      await expect(
        mutation(
          db,
          actor,
          'apply_collection_edit',
          retry,
          {},
          async tx => {
            await tx
              .update(collectionCard)
              .set({ amount: 100 })
              .where(eq(collectionCard.collectionId, a));
            throw new Error('injected failure after the first write');
          },
          async () => {},
        ),
      ).rejects.toThrow('injected failure');
      expect((await getRows()).map(r => r.amount)).toEqual([1, 8]);
      const [save] = deckOperations(db);
      const [, , , edit] = createAnalysisTools(db);
      const { saveInput } = await edit.execute({ deckId }, ctx);
      const results = await Promise.allSettled(
        [0, 1].map(() => save.run({ ...saveInput, requestId: crypto.randomUUID() }, ctx)),
      );
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
      const versions = await db
        .select()
        .from(deckVersion)
        .where(eq(deckVersion.deckId, deckId))
        .orderBy(deckVersion.number);
      expect(versions).toMatchObject([
        { number: 1, savedAt: expect.any(Date) },
        { number: 2, savedAt: null },
      ]);
      const receipts = await db.select().from(mcpMutation).where(eq(mcpMutation.userId, userId));
      expect(receipts.map(r => r.tool).sort()).toEqual([
        'apply_collection_edit',
        'save_deck_version',
      ]);
    } finally {
      try {
        await db.transaction(async tx => {
          await tx.delete(collectionCard).where(inArray(collectionCard.collectionId, [a, b]));
          await tx.delete(collection).where(eq(collection.userId, userId));
          await tx.delete(deckCard).where(eq(deckCard.deckId, deckId));
          await tx.delete(deck).where(eq(deck.id, deckId));
          await tx.delete(user).where(eq(user.id, userId));
        });
      } finally {
        await client.end();
      }
    }
  },
  20000,
);
