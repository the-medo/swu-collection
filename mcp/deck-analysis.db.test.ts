import { test, expect } from 'bun:test';
import { eq } from 'drizzle-orm';
import { deckCard } from '../server/db/schema/deck_card.ts';
import { deckVersionCard } from '../server/db/schema/deck_version.ts';
import { context, dbEnabled, fixture } from './testing/fixture.ts';
import { createAnalysisTools } from './deck-analysis.ts';
import {
  createDeckWritingRepository,
  deckCreateInput,
  deckDuplicateInput,
  snapshot,
} from './deck-writing.ts';
import { deckDetails, deckRevision } from './decks.ts';
import { createCollectionRepository, missingCardsInput } from './collections.ts';
import { fetchSource } from './canvasDraft.ts';
import { mcpMutation } from '../server/db/schema/mcp-mutation.ts';

test.skipIf(!dbEnabled)(
  'version links, signed previews, stale saves, retries, private notes and immutable comparisons',
  () =>
    fixture(async (tx, limit, reset) => {
      const { deckOperations } = await import('../server/lib/mcp/deckVersions.ts');
      const [seal, note] = deckOperations(tx);
      const ctx = context('swubase'),
        { actor } = ctx,
        cardId = 'coruscant-guard';
      const [history, analyze, compare, preview] = createAnalysisTools(tx);
      await limit();
      const repo = createDeckWritingRepository(tx);
      const { deckId } = await repo.create(
        actor,
        deckCreateInput.parse({
          name: 'Version example',
          formatId: 1,
          requestId: crypto.randomUUID(),
          cards: [
            { cardId, board: 'main', quantity: 2 },
            { cardId, board: 'maybeboard', quantity: 1 },
          ],
        }),
      );
      await reset();
      await tx
        .update(deckCard)
        .set({ note: 'PRIVATE CARD NOTE' })
        .where(eq(deckCard.deckId, deckId));
      await limit();
      const first = await preview.execute({ deckId, changeNote: 'Initial version' }, ctx);
      expect(first.saveInput.expectedVersionId).toBeNull();
      const input = { ...first.saveInput, requestId: crypto.randomUUID() };
      await reset();
      await expect(seal.run(input, context())).rejects.toMatchObject({ status: 404 });
      const one = (await seal.run(input, ctx)) as { savedVersionId: string; openVersionId: string };
      expect(await seal.run(input, ctx)).toEqual(one);
      await expect(seal.run({ ...input, changeNote: 'changed' }, ctx)).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        seal.run({ ...input, requestId: crypto.randomUUID() }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      const privateRows = await tx
        .select()
        .from(deckVersionCard)
        .where(eq(deckVersionCard.versionId, one.savedVersionId));
      expect(privateRows).toMatchObject([{ note: 'PRIVATE CARD NOTE', quantity: 2 }]);
      await limit();
      const get = (id: string) => snapshot(tx, actor.userId, id);
      const pinned = await get(one.savedVersionId);
      expect(pinned.contents).toEqual([{ board: 1, cardId, quantity: 2 }]);
      expect((await get(one.openVersionId)).reference.kind).toBe('open');
      await expect(snapshot(tx, 'outsider', one.savedVersionId)).rejects.toMatchObject({
        status: 404,
      });
      await expect(preview.execute({ deckId: one.openVersionId }, ctx)).rejects.toMatchObject({
        status: 404,
      });
      const previewed = await preview.execute(
        {
          deckId,
          edits: {
            fields: { name: 'Updated version' },
            cards: [
              { cardId, board: 'main', quantity: 0 },
              { cardId, board: 'sideboard', quantity: 2 },
            ],
          },
        },
        ctx,
      );
      expect(previewed.moves).toEqual([{ cardId, from: 1, to: 2, quantity: 2 }]);
      expect((await get(deckId)).deck.name).toBe('Version example');
      const second = { ...previewed.saveInput, requestId: crypto.randomUUID() };
      await reset();
      await expect(seal.run({ ...second, changeNote: 'tamper' }, ctx)).rejects.toMatchObject({
        status: 409,
      });
      const two = (await seal.run(second, ctx)) as { savedVersionId: string };
      expect(two.savedVersionId).toBe(one.openVersionId);
      const update = {
        deckId,
        versionId: two.savedVersionId,
        expectedChangeNote: null,
        changeNote: 'Sideboard plan',
        requestId: crypto.randomUUID(),
      };
      await note.run(update, ctx);
      await expect(
        note.run({ ...update, requestId: crypto.randomUUID() }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        JSON.stringify(
          await tx.select().from(mcpMutation).where(eq(mcpMutation.clientId, actor.clientId)),
        ),
      ).not.toContain('Sideboard plan');
      await limit();
      const current = await get(two.savedVersionId);
      expect(current.contents).toEqual([{ board: 2, quantity: 2, cardId }]);
      expect(current.reference.kind).toBe('saved');
      const entries = await history.execute(history.inputSchema.parse({ deckId }), ctx);
      expect(entries.versions).toMatchObject([
        { kind: 'open' },
        { changeNote: 'Sideboard plan' },
        { changeNote: 'Initial version' },
      ]);
      const diff = await compare.execute(
        { before: one.savedVersionId, after: two.savedVersionId },
        ctx,
      );
      expect(diff.moves).toEqual(previewed.moves);
      expect(
        (await analyze.execute({ deckId: one.savedVersionId }, ctx)).analysis.boards[0].copies,
      ).toBe(2);
      const details = deckDetails(await get(one.savedVersionId), ctx.websiteOrigin);
      expect(details.name).toBe('Version example');
      expect(details.revision).toBe(deckRevision(pinned));
      const copy = await repo.duplicate(
        actor,
        deckDuplicateInput.parse({
          sourceDeckId: one.savedVersionId,
          name: 'New copy',
          expectedRevision: details.revision,
          requestId: crypto.randomUUID(),
        }),
      );
      expect((await get(copy.deckId)).contents).toEqual(pinned.contents);
      const exported = await repo.export(actor.userId, {
        deckId: two.savedVersionId,
        format: 'native',
      });
      expect(exported.maybeboardIncluded).toBe(false);
      const canvas = await fetchSource(tx, actor.userId, ctx.websiteOrigin, {
        deckId: one.savedVersionId,
      });
      expect(canvas).toMatchObject({ kind: 'deck', cards: pinned.contents });
      const missing = await createCollectionRepository(tx).missing(
        actor.userId,
        missingCardsInput.parse({ deckId: two.savedVersionId, boards: ['main'] }),
      );
      expect(missing.missingCopies).toBe(0);
      expect(
        JSON.stringify({ details, entries, diff, first, previewed, exported, canvas }),
      ).not.toContain('PRIVATE CARD NOTE');
      const noChange = await preview.execute({ deckId }, ctx);
      await reset();
      await expect(
        seal.run({ ...noChange.saveInput, requestId: crypto.randomUUID() }, ctx),
      ).rejects.toMatchObject({ status: 409 });
    }),
  15000,
);
