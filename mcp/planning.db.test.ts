import { test, expect } from 'bun:test';
import { eq, sql } from 'drizzle-orm';
import { collection } from '../server/db/schema/collection.ts';
import { collectionCard as item } from '../server/db/schema/collection_card.ts';
import { deckCard } from '../server/db/schema/deck_card.ts';
import { deck } from '../server/db/schema/deck.ts';
import { cardVariantPrice } from '../server/db/schema/card_variant_price.ts';
import { mcpMutation } from '../server/db/schema/mcp-mutation.ts';
import { context, dbEnabled, fixture } from './testing/fixture.ts';
import { createInventoryTools } from './inventory.ts';
import { createPriceTools } from './prices.ts';
import { createCollectionEditTools } from './owner/collections.ts';
import { collectionOperations } from '../server/lib/mcp/collectionEdits.ts';

const cardId = 'coruscant-guard',
  variantId = 'coruscant-guard---106-twilight-of-the-republic';
const printing = { cardId, variantId, language: 'EN', condition: 1, foil: false };
const request = () => ({ requestId: crypto.randomUUID() });
const userId = 'swubase';

test.skipIf(!dbEnabled)(
  'simultaneous allocation, independent builds, exact printing coverage and explicit currency conversion',
  () =>
    fixture(async (tx, limit) => {
      const ctx = context(userId);
      const deckIds = [crypto.randomUUID(), crypto.randomUUID()];
      await tx.insert(deck).values(deckIds.map(id => ({ id, userId, format: 1 })));
      await tx
        .insert(deckCard)
        .values(deckIds.map(deckId => ({ deckId, cardId, board: 1, quantity: 2 })));
      const [col] = await tx
        .insert(collection)
        .values({ title: 'Example binder', userId, collectionType: 1, forDecks: true })
        .returning();
      await tx.insert(item).values({ ...printing, amount: 3, amount2: 999, collectionId: col.id });
      const filter = { deckIds, collectionIds: [col.id] };
      await tx
        .insert(cardVariantPrice)
        .values([
          {
            cardId,
            variantId,
            sourceType: 'tcgplayer',
            updatedAt: new Date(),
            price: '0.71',
            sourceLink: '',
            data: JSON.stringify({ subTypeName: 'Normal', marketPrice: 0.71 }),
          },
          {
            cardId,
            variantId,
            sourceType: 'cardmarket',
            updatedAt: new Date(),
            price: '0.00',
            sourceLink: '',
          },
        ])
        .onConflictDoUpdate({
          target: [
            cardVariantPrice.cardId,
            cardVariantPrice.variantId,
            cardVariantPrice.sourceType,
          ],
          set: { price: sql`excluded.price`, data: sql`excluded.data` },
        });
      await limit();
      const [multi, buildable] = createInventoryTools(tx);
      const combined = await multi.execute(multi.inputSchema.parse(filter), ctx);
      expect(combined.cards[0]).toMatchObject({
        demand: [2, 2],
        allocated: [2, 1],
        required: 4,
        owned: 3,
        missing: 1,
      });
      expect(combined.decks.map(d => d.missingCopies)).toEqual([0, 1]);
      expect(
        (await multi.execute(multi.inputSchema.parse({ ...filter, mode: 'alternatives' }), ctx))
          .missingCopies,
      ).toBe(0);
      expect(buildable.requiredScopes({ candidates: { source: 'tournaments' } })).toContain(
        'tournaments:read',
      );
      const ranked = await buildable.execute(
        buildable.inputSchema.parse({
          candidates: { source: 'references', deckIds },
          collectionIds: filter.collectionIds,
        }),
        ctx,
      );
      expect(ranked.ranked.map(r => r.deckId)).toEqual([...deckIds].sort());
      const [prices, cost] = createPriceTools(tx);
      const quotes = await prices.execute(
        prices.inputSchema.parse({
          cards: [cardId, { cardId, variantId, finish: 'foil' }, 'unknown'],
        }),
        ctx,
      );
      expect(quotes.quotes[1].lines).toMatchObject([
        { unit: 0.71 },
        { unit: null, missing: 'finish_unverified' },
        { unit: null, missing: 'unknown_printing' },
      ]);
      const input = {
        deckId: deckIds[0],
        conversion: { currency: 'EUR', date: '2026-01-03', usdPerEur: 2 },
      };
      expect(cost.requiredScopes(input)).not.toContain('collections:read');
      expect(cost.requiredScopes({ ...input, missingOnly: true })).toContain('collections:read');
      const totals = await cost.execute(cost.inputSchema.parse(input), ctx);
      expect(totals.quotes).toMatchObject([
        { currency: 'EUR', subtotal: null, missingCopies: 2 },
        { currency: 'USD', subtotal: 1.42, convertedSubtotal: 0.71, pricedCopies: 2 },
      ]);
      expect(
        (
          await cost.execute(
            cost.inputSchema.parse({ ...input, missingOnly: true, collectionIds: [col.id] }),
            ctx,
          )
        ).quotes[0].copies,
      ).toBe(0);
    }),
  15000,
);

test.skipIf(!dbEnabled)(
  'owned edits across lists, retry, conflict, preservation, wanted deficits and data-loss confirmation',
  () =>
    fixture(async (tx, limit, reset) => {
      const ctx = context(userId);
      const [create, update, preview, wish, apply] = collectionOperations(tx);
      const [get, resolve] = createCollectionEditTools(tx);
      const newList = async (type: string, forDecks = false) => {
        const args = { ...request(), title: 'Private list', type, forDecks };
        const result = (await create.run(args, ctx)) as { collectionId: string; revision: string };
        expect(await create.run(args, ctx)).toEqual(result);
        return result;
      };
      const a = await newList('collection', true),
        b = await newList('card-list'),
        w = await newList('wantlist');
      const { collectionId } = a;
      await expect(
        create.run({ ...request(), title: 'Bad flags', type: 'wantlist', forDecks: true }, ctx),
      ).rejects.toThrow();
      const metadata = {
        collectionId,
        expectedRevision: a.revision,
        fields: { title: 'Playsets' },
      };
      const proposed = (await update.run(metadata, ctx)) as { previewId: string };
      await update.run({ ...metadata, ...request(), previewId: proposed.previewId }, ctx);
      await expect(update.run(metadata, ctx)).rejects.toMatchObject({ status: 409 });
      await tx.update(collection).set({ public: true }).where(eq(collection.id, b.collectionId));
      await limit();
      const view = (id: string) => get.execute(get.inputSchema.parse({ collectionId: id }), ctx);
      expect((await view(collectionId)).title).toBe('Playsets');
      await expect(
        get.execute(get.inputSchema.parse({ collectionId: b.collectionId }), context()),
      ).rejects.toMatchObject({ status: 404 });
      const matches = await resolve.execute(
        resolve.inputSchema.parse({
          candidates: [
            { set: 'TWI', cardNo: 106, name: 'Coruscant Guard', foil: false },
            { name: 'Not a Real Printing' },
          ],
        }),
        ctx,
      );
      expect(matches.results[0].alternatives[0].variantId).toBe(variantId);
      expect(matches.results[1].unresolvedFields).toContain('printing');
      await reset();
      type Preview = {
        applyInput: Record<string, unknown> | null;
        conflicts: unknown[];
        changes: unknown[];
        destinations: unknown[];
      };
      const propose = async (operations: object[]) =>
        (await preview.run({ operations }, ctx)) as Preview;
      const add = { ...printing, collectionId, amount: 2, action: 'add' };
      const other = { ...add, collectionId: b.collectionId };
      expect((await propose([add, add])).applyInput).toBeNull();
      expect((await propose([{ ...add, variantId: 'unknown' }])).conflicts).toHaveLength(1);
      const photo = await propose([add, other]);
      expect(photo).toMatchObject({ publicTargets: [b.collectionId] });
      const input = { ...photo.applyInput, ...request() };
      await expect(apply.run(input, context())).rejects.toMatchObject({ status: 404 });
      const added = await apply.run(input, ctx);
      expect(await apply.run(input, ctx)).toEqual(added);
      expect((await view(collectionId)).cards[0].amount).toBe(2);
      const where = eq(item.collectionId, collectionId);
      await tx.update(item).set({ amount2: 8, price: '1.23', note: 'SECRET NOTE' }).where(where);
      const move = await propose([{ ...add, action: 'move', toCollectionId: b.collectionId }]);
      expect(JSON.stringify(move)).not.toContain('SECRET NOTE');
      await tx.update(item).set({ amount: 3 }).where(eq(item.collectionId, b.collectionId));
      await expect(apply.run({ ...move.applyInput, ...request() }, ctx)).rejects.toMatchObject({
        status: 409,
      });
      expect((await view(collectionId)).cards[0].amount).toBe(2);
      const confirmed = await propose([{ ...add, action: 'move', toCollectionId: b.collectionId }]);
      await apply.run({ ...confirmed.applyInput, ...request() }, ctx);
      expect((await tx.select().from(item).where(where))[0]).toMatchObject({
        amount: 0,
        amount2: 8,
        note: 'SECRET NOTE',
        price: '1.23',
      });
      expect((await view(b.collectionId)).cards[0].amount).toBe(5);
      await tx.update(item).set({ amount: 1, amount2: null }).where(where);
      const remove = await propose([{ ...add, amount: 0, action: 'set' }]);
      expect(remove).toMatchObject({ needsDataLossConfirmation: true });
      await expect(apply.run({ ...remove.applyInput, ...request() }, ctx)).rejects.toMatchObject({
        status: 409,
      });
      const [deckRow] = await tx.insert(deck).values({ userId, format: 1 }).returning();
      await tx.insert(deckCard).values({ deckId: deckRow.id, cardId, board: 1, quantity: 3 });
      await tx.insert(item).values({ ...printing, amount: 1, collectionId: w.collectionId });
      const target = { collectionId: w.collectionId },
        deckIds = [deckRow.id];
      const plan = (await wish.run({ deckIds, target }, ctx)) as Preview;
      expect(plan).toMatchObject({
        deficits: [{ required: 3, owned: 1, alreadyWanted: 1, add: 1 }],
      });
      const stale = await newList('collection', true);
      await expect(apply.run({ ...plan.applyInput, ...request() }, ctx)).rejects.toMatchObject({
        status: 409,
      });
      await tx
        .update(collection)
        .set({ forDecks: false })
        .where(eq(collection.id, stale.collectionId));
      const wishInput = { ...plan.applyInput, ...request() };
      await apply.run(wishInput, ctx);
      expect(await wish.run({ deckIds, target }, ctx)).toMatchObject({
        applyInput: null,
        changes: [],
        destinations: [{ url: ctx.websiteOrigin + '/collections/' + w.collectionId }],
      });
      const newTarget = (await wish.run(
        { deckIds, target: { newTitle: 'Deck needs' } },
        ctx,
      )) as Preview;
      const make = { ...newTarget.applyInput, ...request() };
      const linked = (await apply.run(make, ctx)) as {
        targets: { url: string; collectionId: string }[];
      };
      expect(await apply.run(make, ctx)).toEqual(linked);
      expect(linked.targets[0].url).toBe(
        ctx.websiteOrigin + '/collections/' + linked.targets[0].collectionId,
      );
      expect(await view(linked.targets[0].collectionId)).toMatchObject({
        type: 'wantlist',
        public: false,
        cards: [{ amount: 2 }],
      });
      expect(
        JSON.stringify(
          await tx.select().from(mcpMutation).where(eq(mcpMutation.clientId, ctx.actor.clientId)),
        ),
      ).not.toContain('SECRET NOTE');
      await apply.run({ ...remove.applyInput, ...request(), confirmDataLoss: true }, ctx);
      expect(await tx.select().from(item).where(where)).toEqual([]);
    }),
  15000,
);
