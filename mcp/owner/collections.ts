import { z } from 'zod';
import { and, asc, count, eq, gt } from 'drizzle-orm';
import type { Database } from '../../server/lib/creators/types.ts';
import { collection } from '../../server/db/schema/collection.ts';
import { collectionCard as item } from '../../server/db/schema/collection_card.ts';
import { getPrintingFinishes } from '../../shared/lib/cardPrintingFinishes.ts';
import { CardLanguage } from '../../types/enums.ts';
import type { CardList } from '../../lib/swu-resources/types.ts';
import { articleCatalog } from '../articles/catalog.ts';
import { inputHash } from '../articles/receipts.ts';
import { logicalId, pager, pagination, readSnapshot } from '../data.ts';
import { columns, typeNames } from '../collections.ts';
import { inventoryInput } from '../inventory.ts';
import { defineTool, readOnly, write } from '../tools/definition.ts';
import { ToolFailure } from '../tools/results.ts';
import { ownerTool } from './client.ts';

const id = z.uuid().toLowerCase();
const title = z.string().trim().min(3).max(255);
const description = z.string().max(4000);
const amount = z.number().int().min(1).max(1000);
const condition = z
  .number()
  .int()
  .min(0)
  .max(6)
  .describe('0 mint, 1 near mint, 2 excellent, 3 good, 4 lightly played, 5 played, 6 poor.');
const printing = z.strictObject({
  cardId: logicalId,
  variantId: logicalId,
  foil: z.boolean(),
  condition,
  language: z.enum(CardLanguage),
});
export type Printing = z.infer<typeof printing>;
const createInput = z
  .strictObject({
    requestId: z.uuid(),
    type: z.enum(['collection', 'wantlist', 'card-list']),
    title,
    description: description.default(''),
    forDecks: z.boolean().default(false),
  })
  .refine(
    v => v.type === 'collection' || !v.forDecks,
    'Only normal collections can count toward decks.',
  );
const updateInput = z
  .strictObject({
    collectionId: id,
    expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
    fields: z
      .strictObject({
        title: title.optional(),
        description: description.optional(),
        forDecks: z.boolean().optional(),
      })
      .refine(fields => Object.keys(fields).length > 0, 'Choose fields to change.'),
    previewId: z.string().min(1).max(128).optional(),
    requestId: z.uuid().optional(),
  })
  .refine(
    input => !!input.previewId === !!input.requestId,
    'Supply both previewId and requestId to commit a metadata change.',
  );
const row = printing.extend({ collectionId: id });
const operation = z.discriminatedUnion('action', [
  row.extend({ action: z.literal('add'), amount }),
  row.extend({ action: z.literal('set'), amount: z.number().int().min(0).max(1000) }),
  row.extend({ action: z.literal('remove'), amount }),
  row.extend({ action: z.literal('move'), amount, toCollectionId: id }),
]);
const cardEdit = z.strictObject({ operations: z.array(operation).min(1).max(150) });
const wantlist = inventoryInput.extend({
  target: z.union([z.strictObject({ collectionId: id }), z.strictObject({ newTitle: title })]),
  printings: z
    .array(printing)
    .max(150)
    .default([])
    .describe(
      'At most one override per logical card. Defaults to the standard variant in English, near mint, normal if available.',
    ),
});
export const collectionEdit = z.discriminatedUnion('kind', [
  cardEdit.extend({ kind: z.literal('cards') }),
  wantlist.extend({ kind: z.literal('wantlist') }),
]);
export type CollectionEdit = z.infer<typeof collectionEdit>;
const applyInput = z.strictObject({
  requestId: z.uuid(),
  previewId: z.string().min(1).max(128),
  edit: collectionEdit,
  confirmDataLoss: z
    .boolean()
    .default(false)
    .describe('Only after separate confirmation of any flagged price or note deletion.'),
});
const collectionWrite = ['collections:read', 'collections:write'] as const;
export const createCollectionTool = ownerTool({
  name: 'create_collection',
  description:
    'After confirmation create a private collection, wantlist or card list. Use a unique requestId for safe retries. Publishing and sale listings are unavailable.',
  inputSchema: createInput,
  scopes: collectionWrite,
  annotations: { ...write, destructiveHint: false },
});
export const updateCollectionTool = ownerTool({
  name: 'update_collection',
  description:
    'Preview changes to title, description or forDecks on a list you own using its current revision. First omit requestId and previewId. Show the proposed changes, then send the same fields with both IDs after confirmation. Cannot change type or publish.',
  inputSchema: updateInput,
  scopes: collectionWrite,
  annotations: write,
});
export const previewCollectionTool = ownerTool({
  name: 'preview_collection_edit',
  description:
    'Preview confirmed printing identities across owned lists. Add, remove, set absolute quantities or move copies. Supply each full printing identity only once per destination. Review warnings, skipped items and public targets. No photos or writes.',
  inputSchema: cardEdit,
  scopes: ['collections:read'],
  annotations: readOnly,
  countField: 'changes',
});
export const previewWantlistTool = ownerTool({
  name: 'preview_deck_wantlist',
  description:
    'Plan only the copies still needed after subtracting ownership and requests already on the target wantlist. Use an owned wantlist ID or propose newTitle for a private one. Review printings and targets before applying. No writes.',
  inputSchema: wantlist,
  scopes: ['collections:read', 'decks:read'],
  annotations: readOnly,
  countField: 'changes',
});
export const applyCollectionTool = ownerTool({
  name: 'apply_collection_edit',
  description:
    'Commit a confirmed preview exactly once within 15 minutes. Pass the unchanged applyInput and a fresh requestId. Reuse identical input for retries. Returns exact changes and private or public list links. Conflicts require a new preview.',
  inputSchema: applyInput,
  scopes: collectionWrite,
  additionalScopes: input => (input.edit.kind === 'wantlist' ? ['decks:read'] : []),
  annotations: write,
  countField: 'changes',
});

export type ListMeta = Pick<typeof collection.$inferSelect, keyof typeof columns>;
export function listSummary(list: ListMeta, origin: string) {
  const metadata = {
    collectionId: list.id,
    title: list.title,
    type: typeNames[list.collectionType as keyof typeof typeNames],
    public: list.public,
    forDecks: list.forDecks,
    forSale: list.forSale,
    updatedAt: list.updatedAt.toISOString(),
  };
  return { ...metadata, revision: inputHash(metadata), url: origin + '/collections/' + list.id };
}

const candidate = z
  .strictObject({
    cardId: logicalId.optional(),
    name: z.string().trim().min(2).max(120).optional(),
    set: z.string().trim().min(2).max(16).toLowerCase().optional(),
    cardNo: z.number().int().min(0).max(100000).optional(),
    variantId: logicalId.optional(),
    foil: z.boolean().optional(),
    language: z.enum(CardLanguage).optional(),
    condition: condition.optional(),
    amount: amount.optional(),
  })
  .refine(
    v => v.cardId || v.name || v.variantId || (v.set && v.cardNo !== undefined),
    'Supply a name, exact ID or set and card number.',
  );
const resolveInput = z.strictObject({ candidates: z.array(candidate).min(1).max(50) });
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
function resolve(cards: CardList, input: z.infer<typeof candidate>) {
  const name = input.name && fold(input.name);
  const matches = [];
  const set = input.set?.replace(/^(jtl|lof|sec)w$/, '$1p');
  for (const card of Object.values(cards)) {
    if (
      !card ||
      card.type.includes('Token') ||
      (input.cardId && card.cardId !== input.cardId) ||
      (input.name && (!name || !fold(card.name).includes(name)))
    )
      continue;
    for (const v of Object.values(card.variants)) {
      if (
        !v ||
        (input.variantId && v.variantId !== input.variantId) ||
        (set && v.set !== set) ||
        (input.cardNo !== undefined && v.cardNo !== input.cardNo)
      )
        continue;
      const finishes = getPrintingFinishes(v, card.variants);
      if (input.foil !== undefined && !finishes.includes(input.foil ? 'foil' : 'normal')) continue;
      matches.push({
        cardId: card.cardId,
        name: card.name,
        variantId: v.variantId,
        printing: v.variantName,
        set: v.set,
        cardNo: v.cardNo,
        finishes,
        preview: !!card.preview,
      });
    }
  }
  const unresolvedFields = ['condition', 'language', 'amount'].filter(
    k => input[k as keyof typeof input] === undefined,
  );
  if (matches.length !== 1) unresolvedFields.push('printing');
  if (input.foil === undefined && matches[0]?.finishes.length !== 1) unresolvedFields.push('foil');
  return {
    candidate: input,
    matchCount: matches.length,
    alternatives: matches.slice(0, 12),
    unresolvedFields,
  };
}

export function createCollectionEditTools(db: Database) {
  return [
    defineTool({
      name: 'get_collection',
      description:
        'Read an owned collection, wantlist or card list with revision, flags, URL and paginated printing quantities. Private notes, prices and secondary amounts are omitted.',
      inputSchema: z.strictObject({ collectionId: id, ...pagination }),
      scopes: ['collections:read'],
      annotations: readOnly,
      execute: (input, ctx) =>
        readSnapshot(db, async tx => {
          const [row] = await tx
            .select(columns)
            .from(collection)
            .where(
              and(eq(collection.id, input.collectionId), eq(collection.userId, ctx.actor.userId)),
            );
          if (!row) throw new ToolFailure('Owned list not found.', 404);
          const summary = listSummary(row, ctx.websiteOrigin);
          const page = pager(ctx.actor, ['collection', summary.revision], input.cursor);
          const selected = and(eq(item.collectionId, row.id), gt(item.amount, 0));
          const [n] = await tx.select({ count: count() }).from(item).where(selected);
          const cards = await tx
            .select({
              cardId: item.cardId,
              variantId: item.variantId,
              foil: item.foil,
              condition: item.condition,
              language: item.language,
              amount: item.amount,
            })
            .from(item)
            .where(selected)
            .orderBy(
              asc(item.cardId),
              asc(item.variantId),
              asc(item.foil),
              asc(item.condition),
              asc(item.language),
            )
            .limit(input.limit)
            .offset(page.offset);
          return {
            ...summary,
            cards,
            total: n!.count,
            nextCursor: page.next(cards.length, page.offset + cards.length < n!.count),
          };
        }),
      count: data => data.cards.length,
    }),
    defineTool({
      name: 'resolve_card_printings',
      description:
        'Resolve typed or photo-derived names, set codes, numbers and finishes to official or active preview printing candidates. Send structured details only. Clarify any ambiguity, condition, language and count before making a collection edit.',
      inputSchema: resolveInput,
      scopes: ['cards:read'],
      annotations: readOnly,
      execute: async input => {
        const cards = await articleCatalog(db)();
        return { results: input.candidates.map(c => resolve(cards, c)) };
      },
      count: data => data.results.length,
    }),
    createCollectionTool,
    updateCollectionTool,
    previewCollectionTool,
    previewWantlistTool,
    applyCollectionTool,
  ] as const;
}
