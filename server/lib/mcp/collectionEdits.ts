import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { CardList } from '../../../lib/swu-resources/types.ts';
import { getPrintingFinishes } from '../../../shared/lib/cardPrintingFinishes.ts';
import { collection } from '../../db/schema/collection.ts';
import { collectionCard as item } from '../../db/schema/collection_card.ts';
import { user } from '../../db/schema/auth-schema.ts';
import { deck } from '../../db/schema/deck.ts';
import { deckReadAccess } from '../decks/deckFolderAccess.ts';
import { selectDefaultVariant } from '../cards/selectDefaultVariant.ts';
import { assertCollectionTextAllowed } from '../moderation/content.ts';
import { updateCollectionUpdatedAt } from '../updateCollectionUpdatedAt.ts';
import type { Database } from '../creators/types.ts';
import { articleCatalog } from '../../../mcp/articles/catalog.ts';
import { inputHash, mutation } from '../../../mcp/articles/receipts.ts';
import { previewId, readSnapshot, verifyPreview } from '../../../mcp/data.ts';
import { versionById } from '../../../mcp/decks.ts';
import { inventory } from '../../../mcp/inventory.ts';
import { columns } from '../../../mcp/collections.ts';
import {
  type CollectionEdit,
  type Printing,
  listSummary,
  createCollectionTool,
  updateCollectionTool,
  previewCollectionTool,
  previewWantlistTool,
  applyCollectionTool,
} from '../../../mcp/owner/collections.ts';
import type { ToolContext } from '../../../mcp/tools/definition.ts';
import { ToolFailure } from '../../../mcp/tools/results.ts';
import { bindOperation } from './operations.ts';

type CardRow = typeof item.$inferSelect;
type Target = Printing & { collectionId: string };
type Change = Target & { before: number; after: number; deletesExtraData: boolean };
const pending = 'new';
const unavailable = () => new ToolFailure('Owned list not found or unavailable.', 404);
const rowKey = (
  v: Pick<CardRow, 'collectionId' | 'cardId' | 'variantId' | 'foil' | 'condition' | 'language'>,
) => JSON.stringify([v.collectionId, v.cardId, v.variantId, v.foil, v.condition, v.language]);
const identity = (r: Target) =>
  and(
    eq(item.collectionId, r.collectionId),
    eq(item.cardId, r.cardId),
    eq(item.variantId, r.variantId),
    eq(item.foil, r.foil),
    eq(item.condition, r.condition),
    eq(item.language, r.language),
  );

async function parents(
  tx: Database,
  userId: string,
  ids: string[],
  lock: boolean,
  allNormal = false,
) {
  if (!ids.length && !allNormal) return [];
  const query = tx
    .select(columns)
    .from(collection)
    .where(
      and(
        eq(collection.userId, userId),
        or(inArray(collection.id, ids), allNormal ? eq(collection.collectionType, 1) : undefined),
      ),
    )
    .orderBy(asc(collection.id))
    .limit(501);
  const rows = lock ? await query.for('update') : await query;
  if (rows.length > 500)
    throw new ToolFailure('Select a smaller set of collections explicitly.', 413);
  if (ids.some(id => !rows.some(r => r.id === id))) throw unavailable();
  return rows;
}

function defaultPrinting(cards: CardList, cardId: string): Printing | undefined {
  const card = cards[cardId];
  if (card?.cardId !== cardId) return;
  const variantId = selectDefaultVariant(card);
  const variant = variantId && card.variants[variantId];
  if (!variant) return;
  return {
    cardId,
    variantId: variant.variantId,
    foil: getPrintingFinishes(variant, card.variants)[0] === 'foil',
    condition: 1,
    language: 'EN' as Printing['language'],
  };
}

function editRows(cards: CardList, existing: CardRow[]) {
  const rows = new Map(existing.map(row => [rowKey(row), row]));
  const changes: Change[] = [],
    skipped: Target[] = [],
    conflicts: { cardId: string; reason: string }[] = [];
  const seen = new Set<string>();
  function plan(target: Target, amount: number, absolute = false) {
    const { collectionId, cardId, variantId, foil, condition, language } = target;
    const dest = { collectionId, cardId, variantId, foil, condition, language };
    const key = rowKey(dest);
    const card = cards[cardId],
      variant = card?.variants?.[variantId];
    if (seen.has(key)) {
      conflicts.push({
        cardId,
        reason: 'Duplicate destination identity. Consolidate the requested quantities.',
      });
      return;
    }
    seen.add(key);
    if (
      card?.cardId !== cardId ||
      card.type.includes('Token') ||
      variant?.variantId !== variantId ||
      !getPrintingFinishes(variant, card.variants).includes(foil ? 'foil' : 'normal')
    ) {
      conflicts.push({
        cardId,
        reason: 'Unresolved printing or finish. Use resolve_card_printings.',
      });
      return;
    }
    const row = rows.get(key);
    const before = row?.amount ?? 0;
    const after = absolute ? amount : before + amount;
    if (after < 0 || after > 1000) {
      conflicts.push({ cardId, reason: 'Resulting quantity must be between 0 and 1000.' });
      return;
    }
    if (before === after && (!row || after > 0 || row.amount2)) {
      skipped.push(dest);
      return;
    }
    changes.push({
      ...dest,
      before,
      after,
      deletesExtraData: after === 0 && !row?.amount2 && !!(row?.note || row?.price),
    });
  }
  return { plan, changes, conflicts, skipped, rows };
}

async function sourceLocks(
  tx: Database,
  ctx: ToolContext,
  edit: Extract<CollectionEdit, { kind: 'wantlist' }>,
) {
  // The account row also blocks a new collection FK while checking the default
  // inventory set. Lock every normal parent so a forDecks change cannot slip in.
  if (!edit.collectionIds)
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ctx.actor.userId)).for('update');
  const ids = new Set<string>();
  for (const id of edit.deckIds) ids.add((await versionById(tx, id))?.deckId ?? id);
  const decks = await tx
    .select({ id: deck.id })
    .from(deck)
    .where(and(inArray(deck.id, [...ids]), deckReadAccess(ctx.actor.userId)))
    .orderBy(asc(deck.id))
    .for('share');
  if (decks.length !== ids.size)
    throw new ToolFailure('Deck access changed. Review the source again.', 409);
}

async function prepare(tx: Database, ctx: ToolContext, edit: CollectionEdit, lock: boolean) {
  const wish = edit.kind === 'wantlist' ? edit : null;
  if (wish && lock) await sourceLocks(tx, ctx, wish);
  const target = wish && 'collectionId' in wish.target ? wish.target.collectionId : pending;
  const newTitle = wish && 'newTitle' in wish.target ? wish.target.newTitle : undefined;
  if (newTitle) assertCollectionTextAllowed({ title: newTitle });
  const targets =
    edit.kind === 'cards'
      ? [
          ...new Set(
            edit.operations.flatMap(op =>
              op.action === 'move' ? [op.collectionId, op.toCollectionId] : [op.collectionId],
            ),
          ),
        ]
      : target === pending
        ? []
        : [target];
  const lists = await parents(
    tx,
    ctx.actor.userId,
    [...targets, ...(wish?.collectionIds ?? [])],
    lock,
    !!wish && !wish.collectionIds,
  );
  const destinations = lists.filter(row => targets.includes(row.id));
  if (wish && destinations.some(d => d.collectionType !== 2))
    throw new ToolFailure('Choose an owned wantlist.', 400);
  const active = lists.filter(
    row => targets.includes(row.id) || !!wish?.collectionIds || row.forDecks,
  );
  let demand = wish ? await inventory(tx, ctx, wish) : undefined;
  const cardIds =
    edit.kind === 'cards' ? edit.operations.map(op => op.cardId) : demand!.cards.map(c => c.cardId);
  const query = tx
    .select()
    .from(item)
    .where(
      and(
        inArray(
          item.collectionId,
          active.map(r => r.id),
        ),
        inArray(item.cardId, cardIds),
      ),
    )
    .orderBy(
      asc(item.collectionId),
      asc(item.cardId),
      asc(item.variantId),
      asc(item.foil),
      asc(item.condition),
      asc(item.language),
    )
    .limit(10001);
  const existing = lock ? await query.for('update') : await query;
  if (existing.length > 10000) throw new ToolFailure('Narrow the selected inventory.', 413);
  // Recheck balances after row locks for older browser writers that update
  // card rows before touching the parent timestamp.
  if (wish && lock) demand = await inventory(tx, ctx, wish);
  const cards = await articleCatalog(tx)();
  const { plan, conflicts, changes, skipped, rows } = editRows(cards, existing);
  const deficits = [];
  if (edit.kind === 'cards') {
    for (const op of edit.operations) {
      plan(
        op,
        op.action === 'move' || op.action === 'remove' ? -op.amount : op.amount,
        op.action === 'set',
      );
      if (op.action === 'move') plan({ ...op, collectionId: op.toCollectionId }, op.amount);
    }
  } else {
    const wanted = new Map<string, number>();
    for (const row of existing)
      if (row.collectionId === target && row.amount > 0)
        wanted.set(row.cardId, (wanted.get(row.cardId) ?? 0) + row.amount);
    const overrides = new Map(edit.printings.map(p => [p.cardId, p]));
    if (
      overrides.size !== edit.printings.length ||
      edit.printings.some(p => !cardIds.includes(p.cardId))
    )
      throw new ToolFailure('Provide at most one printing override per required card.');
    for (const { cardId, required, owned, missing } of demand!.cards) {
      const alreadyWanted = wanted.get(cardId) ?? 0;
      const add = Math.max(0, missing - alreadyWanted);
      deficits.push({ cardId, required, owned, alreadyWanted, add });
      if (!add) continue;
      const row = overrides.get(cardId) ?? defaultPrinting(cards, cardId);
      if (!row) {
        conflicts.push({ cardId, reason: 'Choose a known printing before adding this card.' });
        continue;
      }
      plan({ ...row, collectionId: target }, add);
    }
  }
  if (changes.length > 300) throw new ToolFailure('Choose fewer decks for this edit.', 413);
  const summary = destinations.map(list => listSummary(list, ctx.websiteOrigin));
  const result = {
    destinations: summary,
    newTitle,
    changes,
    conflicts,
    skipped,
    deficits,
    sourceDecks: demand?.decks,
    willCreate: !!newTitle && !!changes.length,
    publicTargets: summary.filter(d => d.public).map(d => d.collectionId),
    needsDataLossConfirmation: changes.some(c => c.deletesExtraData),
  };
  // Extra fields are bound to the preview without being exposed to clients.
  const binding = {
    edit,
    changes,
    conflicts,
    revisions: active.map(row => listSummary(row, ctx.websiteOrigin).revision),
    decks: demand?.decks.map(d => d.revision),
    deficits,
    state: inputHash(existing),
  };
  return { result, binding, rows, targets };
}

async function preview(db: Database, ctx: ToolContext, edit: CollectionEdit) {
  return readSnapshot(db, async tx => {
    const { result, binding } = await prepare(tx, ctx, edit, false);
    return {
      ...result,
      applyInput:
        result.changes.length && !result.conflicts.length
          ? { edit, previewId: previewId('collection-edit', ctx.actor, binding) }
          : null,
    };
  });
}

async function persist(
  tx: Database,
  change: Change,
  existing: CardRow | undefined,
  collectionId: string,
) {
  const { cardId, variantId, foil, condition, language, after } = change;
  const key = { collectionId, cardId, variantId, foil, condition, language };
  if (!existing) await tx.insert(item).values({ ...key, amount: after });
  else if (after === 0 && !existing.amount2) await tx.delete(item).where(identity(key));
  else await tx.update(item).set({ amount: after }).where(identity(key));
}

function links<T extends { collectionId: string }>(targets: T[], origin: string) {
  return targets.map(t => ({ ...t, url: origin + '/collections/' + t.collectionId }));
}

export function collectionOperations(db: Database) {
  return [
    bindOperation(createCollectionTool, async (input, ctx) => {
      const { actor, websiteOrigin } = ctx;
      const result = await mutation(
        db,
        actor,
        createCollectionTool.name,
        input.requestId,
        input,
        async tx => {
          assertCollectionTextAllowed(input);
          const [row] = await tx
            .insert(collection)
            .values({
              userId: actor.userId,
              title: input.title,
              description: input.description,
              collectionType: { collection: 1, wantlist: 2, 'card-list': 3 }[input.type],
              public: false,
              forSale: false,
              forDecks: input.forDecks,
            })
            .returning(columns);
          return { collectionId: row.id, revision: listSummary(row, websiteOrigin).revision };
        },
        async (tx, result) => {
          await parents(tx, actor.userId, [String(result.collectionId)], false);
        },
      );
      return { ...result, url: websiteOrigin + '/collections/' + result.collectionId };
    }),
    bindOperation(updateCollectionTool, async (input, { actor, websiteOrigin }) => {
      const { previewId: token, requestId, ...edit } = input;
      async function prepareUpdate(tx: Database, lock: boolean) {
        const [row] = await parents(tx, actor.userId, [edit.collectionId], lock);
        const before = listSummary(row, websiteOrigin);
        if (before.revision !== edit.expectedRevision)
          throw new ToolFailure('This list changed. Read it again.', 409);
        if (row.collectionType !== 1 && edit.fields.forDecks !== undefined)
          throw new ToolFailure('Only normal collections support forDecks.');
        assertCollectionTextAllowed(edit.fields);
        const [text] = await tx
          .select({ description: collection.description })
          .from(collection)
          .where(eq(collection.id, row.id));
        return { before, binding: { edit, before, oldDescription: text.description } };
      }
      if (!requestId || !token)
        return readSnapshot(db, async tx => {
          const { before, binding } = await prepareUpdate(tx, false);
          return {
            before,
            fields: edit.fields,
            previewId: previewId('collection-metadata', actor, binding),
          };
        });
      const result = await mutation(
        db,
        actor,
        updateCollectionTool.name,
        requestId,
        input,
        async tx => {
          const { binding } = await prepareUpdate(tx, true);
          verifyPreview('collection-metadata', actor, binding, token);
          await tx
            .update(collection)
            .set(edit.fields)
            .where(and(eq(collection.id, edit.collectionId), eq(collection.userId, actor.userId)));
          await updateCollectionUpdatedAt(edit.collectionId, tx);
          const [updated] = await parents(tx, actor.userId, [edit.collectionId], false);
          return {
            collectionId: updated.id,
            revision: listSummary(updated, websiteOrigin).revision,
          };
        },
        async tx => {
          await parents(tx, actor.userId, [edit.collectionId], false);
        },
      );
      return { ...result, url: websiteOrigin + '/collections/' + result.collectionId };
    }),
    bindOperation(previewCollectionTool, (input, ctx) =>
      preview(db, ctx, { kind: 'cards', ...input }),
    ),
    bindOperation(previewWantlistTool, (input, ctx) =>
      preview(db, ctx, { kind: 'wantlist', ...input }),
    ),
    bindOperation(applyCollectionTool, async (input, ctx) => {
      const { actor, websiteOrigin } = ctx;
      const result = await mutation(
        db,
        actor,
        applyCollectionTool.name,
        input.requestId,
        input,
        async tx => {
          const { result, binding, rows, targets } = await prepare(tx, ctx, input.edit, true);
          verifyPreview('collection-edit', actor, binding, input.previewId);
          if (result.conflicts.length || !result.changes.length)
            throw new ToolFailure('Resolve all conflicts and review a new preview.', 409);
          if (result.needsDataLossConfirmation && !input.confirmDataLoss)
            throw new ToolFailure('Confirm removal of rows with notes or prices separately.', 409);
          let createdId: string | undefined;
          if (result.willCreate && result.newTitle) {
            const [row] = await tx
              .insert(collection)
              .values({
                userId: actor.userId,
                title: result.newTitle,
                collectionType: 2,
                public: false,
              })
              .returning({ id: collection.id });
            createdId = row.id;
            targets.push(row.id);
          }
          const changes = [];
          for (const change of result.changes) {
            const collectionId = change.collectionId === pending ? createdId! : change.collectionId;
            await persist(tx, change, rows.get(rowKey(change)), collectionId);
            changes.push({ ...change, collectionId });
          }
          for (const id of new Set(changes.map(c => c.collectionId)))
            await updateCollectionUpdatedAt(id, tx);
          const lists = await parents(tx, actor.userId, targets, false);
          return {
            changes,
            targets: lists.map(row => ({
              collectionId: row.id,
              revision: listSummary(row, websiteOrigin).revision,
            })),
          };
        },
        async (tx, result) => {
          const targets = result.targets as { collectionId: string }[];
          await parents(
            tx,
            actor.userId,
            targets.map(t => t.collectionId),
            false,
          );
          if (input.edit.kind === 'wantlist') await inventory(tx, ctx, input.edit);
        },
      );
      return { ...result, targets: links(result.targets, websiteOrigin) };
    }),
  ];
}
