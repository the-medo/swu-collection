import { z } from 'zod';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { collection } from '../server/db/schema/collection.ts';
import { collectionCard } from '../server/db/schema/collection_card.ts';
import type { Database } from '../server/lib/creators/types.ts';
import { missingCardsInput, selected } from './collections.ts';
import { snapshot } from './deck-writing.ts';
import { deckRevision, deckListInput, createDeckRepository } from './decks.ts';
import { getOfficialCard } from './cards.ts';
import { readSnapshot } from './data.ts';
import { searchInput, searchTournamentDecks } from './tournaments/search.ts';
import { defineTool, readOnly, type ToolContext } from './tools/definition.ts';
import { ToolFailure } from './tools/results.ts';

export const inventoryFields = {
  collectionIds: missingCardsInput.shape.collectionIds.describe(
    'Explicit owned normal collections override the default forDecks selection.',
  ),
  boards: missingCardsInput.shape.boards,
  includeLeadersAndBase: missingCardsInput.shape.includeLeadersAndBase,
};
export const inventoryInput = z.strictObject({
  ...inventoryFields,
  deckIds: z.array(z.guid().toLowerCase()).min(1).max(10),
  mode: z.enum(['simultaneous', 'alternatives']).default('simultaneous'),
});
type Input = z.infer<typeof inventoryInput>;
export type BoardPolicy = Pick<Input, 'boards' | 'includeLeadersAndBase'>;
export function requirements(deck: Awaited<ReturnType<typeof snapshot>>, policy: BoardPolicy) {
  const boards = new Set(policy.boards.map(b => ({ main: 1, sideboard: 2, maybeboard: 3 })[b]));
  const demand = new Map<string, number>();
  const add = (id: string, q: number) => demand.set(id, (demand.get(id) ?? 0) + q);
  for (const row of deck.contents) if (boards.has(row.board)) add(row.cardId, row.quantity);
  if (policy.includeLeadersAndBase)
    for (const id of [deck.deck.leaderCardId1, deck.deck.leaderCardId2, deck.deck.baseCardId])
      if (id) add(id, 1);
  return demand;
}

export async function holdings(
  tx: Database,
  userId: string,
  collectionIds: string[] | undefined,
  cardIds: string[],
) {
  const filter = await selected(tx, userId, { collectionIds, forDecksOnly: !collectionIds });
  const rows = cardIds.length
    ? await tx
        .select({
          cardId: collectionCard.cardId,
          owned: sql<number>`sum(${collectionCard.amount})`.mapWith(Number),
        })
        .from(collectionCard)
        .innerJoin(collection, eq(collectionCard.collectionId, collection.id))
        .where(and(filter, inArray(collectionCard.cardId, cardIds), gt(collectionCard.amount, 0)))
        .groupBy(collectionCard.cardId)
    : [];
  return new Map(rows.map(r => [r.cardId, r.owned]));
}

async function demandFor(tx: Database, ctx: ToolContext, deckIds: string[], policy: BoardPolicy) {
  const decks = [];
  for (const id of deckIds) {
    const deck = await snapshot(tx, ctx.actor.userId, id);
    decks.push({
      deckId: deck.deck.id,
      reference: deck.reference,
      revision: deckRevision(deck),
      name: deck.deck.name.slice(0, 255),
      url: ctx.websiteOrigin + '/decks/' + deck.deck.id,
      hasMain: deck.contents.some(row => row.board === 1),
      demand: requirements(deck, policy),
    });
  }
  return decks;
}

export async function inventory(tx: Database, ctx: ToolContext, input: Input) {
  const decks = await demandFor(tx, ctx, input.deckIds, input);
  const ids = [...new Set(decks.flatMap(d => [...d.demand.keys()]))].sort();
  if (ids.length > 600)
    throw new ToolFailure('Select fewer decks or boards for one inventory comparison.', 413);
  const counts = await holdings(tx, ctx.actor.userId, input.collectionIds, ids);
  const cards = ids.map(cardId => {
    const owned = counts.get(cardId) ?? 0;
    let available = owned;
    const demand = decks.map(d => d.demand.get(cardId) ?? 0);
    const required =
      input.mode === 'simultaneous' ? demand.reduce((a, b) => a + b, 0) : Math.max(...demand);
    const allocated = demand.map(n => {
      const used = Math.min(n, available);
      if (input.mode === 'simultaneous') available -= used;
      return used;
    });
    return {
      cardId,
      name: getOfficialCard(cardId)?.name ?? null,
      required,
      owned,
      missing: Math.max(0, required - owned),
      shared: demand.filter(Boolean).length > 1,
      demand,
      allocated,
    };
  });
  return {
    mode: input.mode,
    boards: input.boards,
    includeLeadersAndBase: input.includeLeadersAndBase,
    ownership:
      'Positive primary amounts in your selected normal collections, across all printings. Demand and allocation arrays follow input deck order. No copies are reserved.',
    decks: decks.map(({ demand, ...item }, i) => ({
      ...item,
      requiredCopies: [...demand.values()].reduce((a, b) => a + b, 0),
      missingCopies: cards.reduce((sum, c) => sum + c.demand[i]! - c.allocated[i]!, 0),
    })),
    cards,
    missingCopies: cards.reduce((sum, c) => sum + c.missing, 0),
  };
}

const buildableInput = z.strictObject({
  ...inventoryFields,
  maxMissing: z.number().int().min(0).max(10_000).default(0),
  candidates: z
    .discriminatedUnion('source', [
      deckListInput.extend({ source: z.literal('mine') }),
      z.strictObject({
        source: z.literal('references'),
        deckIds: z.array(z.guid().toLowerCase()).min(1).max(25),
      }),
      searchInput.extend({
        source: z.literal('tournaments'),
        limit: z.number().int().min(1).max(25).default(10),
      }),
    ])
    .default({ source: 'mine', limit: 10, offset: 0 }),
});
async function buildable(tx: Database, ctx: ToolContext, input: z.infer<typeof buildableInput>) {
  const source = input.candidates;
  let ids: string[],
    nextCursor: string | null = null,
    nextOffset: number | null = null,
    candidateTotal: number | null = null;
  if (source.source === 'mine') {
    const mine = await createDeckRepository(tx).listDecks(ctx.actor.userId, source);
    candidateTotal = mine.total;
    ids = mine.decks.filter(d => !d.cardPoolId).map(d => d.id);
    if (source.offset + source.limit < mine.total) nextOffset = source.offset + source.limit;
  } else if (source.source === 'tournaments') {
    const found = await searchTournamentDecks(tx, { ...source, publishedOnly: true }, ctx);
    ids = found.decks.map(d => d.deckId);
    nextCursor = found.nextCursor;
  } else {
    ids = source.deckIds;
    candidateTotal = ids.length;
  }
  const decks = await demandFor(tx, ctx, [...new Set(ids)], input);
  const cardIds = [...new Set(decks.flatMap(d => [...d.demand.keys()]))];
  const counts = await holdings(tx, ctx.actor.userId, input.collectionIds, cardIds);
  const ranked = decks
    .filter(d => d.hasMain && d.demand.size)
    .map(({ demand, ...item }) => {
      const missing = [...demand]
        .map(([cardId, q]) => ({ cardId, quantity: Math.max(0, q - (counts.get(cardId) ?? 0)) }))
        .filter(c => c.quantity > 0);
      return {
        ...item,
        missingCopies: missing.reduce((n, c) => n + c.quantity, 0),
        missingCards: missing.length,
        firstMissing: missing.slice(0, 10),
      };
    })
    .filter(d => d.missingCopies <= input.maxMissing)
    .sort((a, b) => a.missingCopies - b.missingCopies || a.deckId.localeCompare(b.deckId));
  return {
    candidateTotal,
    evaluated: decks.length,
    ranked,
    nextOffset,
    nextCursor,
    basis:
      'Each deck is an independent build. Ranks cover this candidate page only. Empty and pool decks are excluded. Results are inventory checks, without legality certification.',
  };
}
export function createInventoryTools(db: Database) {
  const access = { annotations: readOnly, scopes: ['collections:read', 'decks:read'] } as const;
  return [
    defineTool({
      ...access,
      name: 'get_multi_deck_missing_cards',
      description:
        'Plan up to ten normal decks or versions against your inventory. Simultaneous builds allocate copies once in input order. Alternatives take the largest requirement for each card. Defaults to leaders, base, main and sideboard.',
      inputSchema: inventoryInput,
      execute: (input, ctx) => readSnapshot(db, tx => inventory(tx, ctx, input)),
      count: data => data.cards.length,
    }),
    defineTool({
      ...access,
      name: 'find_buildable_decks',
      description:
        'Rank one bounded page of your decks, selected deck/version UUIDs or public tournament lists by missing copies. Each is evaluated independently. Increase maxMissing for near builds, then use get_deck_missing_cards for the full deficit.',
      inputSchema: buildableInput,
      additionalScopes: input =>
        input.candidates.source === 'tournaments' ? ['tournaments:read'] : [],
      execute: (input, ctx) => readSnapshot(db, tx => buildable(tx, ctx, input)),
      count: data => data.ranked.length,
    }),
  ] as const;
}
