import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { CardList } from '../lib/swu-resources/types.ts';
import { deckVersion as version } from '../server/db/schema/deck_version.ts';
import type { Database } from '../server/lib/creators/types.ts';
import { compareStates, versionCards, versionMetadata } from '../server/lib/decks/versionState.ts';
import { historyCards } from '../server/lib/decks/versionCards.ts';
import { assertTextAllowed } from '../server/lib/moderation/content.ts';
import { metadataFields, zSaveVersion, zUpdateVersionNote } from '../types/DeckVersion.ts';
import { articleCatalog } from './articles/catalog.ts';
import { deckGetInput, deckRevision, deckSummary, type DeckRow, versionById } from './decks.ts';
import { deckPatch, deckUpdateInput, planDeckEdit, snapshot } from './deck-writing.ts';
import { previewId, readSnapshot } from './data.ts';
import { ownerTool } from './owner/client.ts';
import { defineTool, readOnly, write } from './tools/definition.ts';
import { ToolFailure } from './tools/results.ts';

type Content = { deck: DeckRow; contents: { board: number; cardId: string; quantity: number }[] };
type Normal = Awaited<ReturnType<typeof snapshot>>;
function analyze(result: Content, catalog: CardList) {
  const unresolved = new Set<string>();
  const { leaderCardId1, leaderCardId2, baseCardId } = result.deck;
  const leaders = [leaderCardId1, leaderCardId2].filter((id): id is string => !!id);
  for (const id of [...leaders, baseCardId])
    if (id && !Object.prototype.hasOwnProperty.call(catalog, id)) unresolved.add(id);
  const boards = [1, 2, 3].map(board => {
    const assigned = result.contents.filter(row => row.board === board);
    const buckets = {
      costCurve: new Map<string, number>(),
      types: new Map<string, number>(),
      aspects: new Map<string, number>(),
      arenas: new Map<string, number>(),
      traits: new Map<string, number>(),
    };
    const add = (bucket: Map<string, number>, key: string, n: number) =>
      bucket.set(key, (bucket.get(key) ?? 0) + n);
    let copies = 0,
      unresolvedCopies = 0;
    for (const { cardId, quantity } of assigned) {
      copies += quantity;
      const card = Object.prototype.hasOwnProperty.call(catalog, cardId)
        ? catalog[cardId]
        : undefined;
      if (!card) {
        unresolved.add(cardId);
        unresolvedCopies += quantity;
        continue;
      }
      add(buckets.costCurve, String(card.cost ?? 'unprinted'), quantity);
      add(buckets.types, card.type, quantity);
      for (const field of ['aspects', 'arenas', 'traits'] as const)
        for (const label of new Set(card[field])) add(buckets[field], label, quantity);
    }
    return {
      board,
      copies,
      distinct: assigned.length,
      unresolvedCopies,
      duplicates: assigned
        .filter(row => row.quantity > 1)
        .map(({ cardId, quantity }) => ({ cardId, quantity })),
      ...Object.fromEntries(
        Object.entries(buckets).map(([field, counts]) => [field, Object.fromEntries(counts)]),
      ),
    };
  });
  return {
    leaders,
    baseCardId,
    boards,
    unresolvedIds: [...unresolved],
    basis:
      'Quantities by board (1 main, 2 sideboard, 3 maybe). Printed costs and one count per distinct label per copy. Leaders and base are separate. No legality, ban or rotation check.',
  };
}

function summary(result: Normal, origin: string) {
  return {
    ...deckSummary(result.deck, origin),
    reference: result.reference,
    revision: deckRevision(result),
  };
}
function difference(before: Content, after: Content) {
  const metadata = metadataFields
    .filter(key => before.deck[key] !== after.deck[key])
    .map(field => ({ field, before: before.deck[field], after: after.deck[field] }));
  const map = (result: Content) => new Map(result.contents.map(c => [c.board + ':' + c.cardId, c]));
  const a = map(before),
    b = map(after);
  const changes = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(key),
      next = b.get(key);
    if (old?.quantity === next?.quantity) continue;
    const { board, cardId } = (old ?? next)!;
    changes.push({
      board,
      cardId,
      before: old?.quantity ?? 0,
      after: next?.quantity ?? 0,
      delta: (next?.quantity ?? 0) - (old?.quantity ?? 0),
    });
  }
  const additions = changes.filter(c => c.delta > 0),
    removals = changes.filter(c => c.delta < 0);
  const moves = [];
  const remaining = new Map(additions.map(row => [row, row.delta]));
  for (const row of removals) {
    let available = -row.delta;
    for (const to of additions) {
      if (row.cardId !== to.cardId || !available) continue;
      const quantity = Math.min(available, remaining.get(to)!);
      if (!quantity) continue;
      moves.push({ cardId: row.cardId, from: row.board, to: to.board, quantity });
      remaining.set(to, remaining.get(to)! - quantity);
      available -= quantity;
    }
  }
  return {
    metadata,
    additions,
    removals,
    moves,
    movePolicy: 'Moves describe matching board deltas already included in additions and removals.',
  };
}

const historyInput = deckGetInput.extend({
  offset: z.number().int().min(0).max(10000).default(0),
  limit: z.number().int().min(1).max(25).default(10),
});
function history(
  db: Database,
  userId: string,
  input: z.infer<typeof historyInput>,
  origin: string,
) {
  return db.transaction(
    async tx => {
      const parentId = (await versionById(tx, input.deckId))?.deckId ?? input.deckId;
      const parent = await snapshot(tx, userId, parentId);
      const rows = await tx
        .select({
          id: version.id,
          number: version.number,
          changeNote: version.changeNote,
          automatic: version.automatic,
          savedAt: version.savedAt,
          metadata: version.metadata,
        })
        .from(version)
        .where(eq(version.deckId, parentId))
        .orderBy(desc(version.number))
        .offset(input.offset)
        .limit(input.limit + 1);
      const saved = await historyCards(
        tx,
        rows.filter(r => r.savedAt).map(r => r.id),
        { omitNotes: true },
      );
      const states = rows.map(r =>
        r.savedAt
          ? { metadata: r.metadata!, cards: saved.get(r.id)! }
          : { metadata: versionMetadata(parent.deck), cards: versionCards(parent.contents) },
      );
      const versions = rows.slice(0, input.limit).map((r, index) => {
        const diff = compareStates(states[index + 1], states[index]!);
        const cards = diff.cards.slice(0, 40).map(({ board, cardId, before, after }) => ({
          board,
          cardId,
          before: before?.quantity ?? 0,
          after: after?.quantity ?? 0,
        }));
        return {
          versionId: r.id,
          number: r.number,
          kind: r.savedAt ? 'saved' : 'open',
          followsEdits: !r.savedAt,
          url: origin + '/decks/' + r.id,
          savedAt: r.savedAt?.toISOString() ?? null,
          automatic: r.automatic,
          changeNote: r.changeNote,
          diff: {
            metadata: diff.metadata.map(m => m.field),
            cards,
            truncated: cards.length < diff.cards.length,
          },
        };
      });
      return {
        parent: summary(parent, origin),
        versions,
        hasMore: rows.length > input.limit,
        offset: input.offset,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

const previewInput = deckGetInput.extend({
  edits: deckPatch.optional(),
  changeNote: zSaveVersion.shape.changeNote,
});
export const saveVersionInput = zSaveVersion
  .strict()
  .extend({
    deckId: z.uuid(),
    expectedRevision: deckUpdateInput.shape.expectedRevision,
    requestId: z.uuid(),
    edits: deckPatch.optional(),
    previewId: z.string().min(1).max(128).optional(),
  })
  .refine(
    value => !value.edits || !!value.previewId,
    'Confirmed edits require the ID returned by preview_deck_edit.',
  );
export const editNoteInput = zUpdateVersionNote
  .strict()
  .extend({ deckId: z.uuid(), versionId: z.uuid(), requestId: z.uuid() });
const writeScopes = ['decks:read', 'decks:history', 'decks:write'] as const;
export const saveVersionTool = ownerTool({
  name: 'save_deck_version',
  description:
    'Seal the current owned normal parent, optionally applying exactly the edits reviewed with preview_deck_edit. After confirmation pass saveInput and a new requestId. Reuse identical input for retries. A stale revision or version fails atomically.',
  inputSchema: saveVersionInput,
  scopes: writeScopes,
  annotations: write,
});
export const editNoteTool = ownerTool({
  name: 'update_deck_version_note',
  description:
    'After confirmation edit one saved version note on an owned deck. Pass both the parent and version UUIDs, expectedChangeNote (null if absent) and a unique requestId. Empty text clears it. Notes are visible with history.',
  inputSchema: editNoteInput,
  scopes: writeScopes,
  annotations: write,
});

export function createAnalysisTools(db: Database) {
  const read = { scopes: ['decks:read'], annotations: readOnly } as const;
  const catalog = articleCatalog(db);
  return [
    defineTool({
      name: 'list_deck_versions',
      description:
        'Browse numbered history and change notes for an accessible normal deck, newest first. Open links follow the playable list until sealed. Saved links are pinned. Card diffs are bounded and omit private notes.',
      inputSchema: historyInput,
      scopes: ['decks:read', 'decks:history'],
      annotations: readOnly,
      execute: (input, ctx) => history(db, ctx.actor.userId, input, ctx.websiteOrigin),
      count: data => data.versions.length,
    }),
    defineTool({
      name: 'analyze_deck',
      ...read,
      description:
        'Analyze an accessible normal deck or version. Get quantity-weighted costs, types, aspects, arenas, traits, duplicates and unresolved IDs per board. Does not check legality.',
      inputSchema: deckGetInput,
      execute: async (input, ctx) => {
        const result = await snapshot(db, ctx.actor.userId, input.deckId);
        return {
          ...summary(result, ctx.websiteOrigin),
          analysis: analyze(result, await catalog()),
        };
      },
      count: () => 1,
    }),
    defineTool({
      name: 'compare_decks',
      ...read,
      description:
        'Compare two accessible deck or version UUIDs from before to after. Returns metadata changes, board additions, removals and moves, plus both quantity-weighted analyses.',
      inputSchema: z.strictObject({ before: z.guid(), after: z.guid() }),
      execute: async (input, ctx) => {
        const cards = await catalog();
        return readSnapshot(db, async tx => {
          const before = await snapshot(tx, ctx.actor.userId, input.before),
            after = await snapshot(tx, ctx.actor.userId, input.after);
          const view = (r: Normal) => ({
            ...summary(r, ctx.websiteOrigin),
            analysis: analyze(r, cards),
          });
          return { before: view(before), after: view(after), ...difference(before, after) };
        });
      },
      count: () => 2,
    }),
    defineTool({
      name: 'preview_deck_edit',
      description:
        'Preview metadata and absolute card quantities on your editable normal parent without writing. Zero removes a row. Omit edits to prepare a save of existing changes. Show the diff, warnings and note, then ask for confirmation before save_deck_version.',
      inputSchema: previewInput,
      scopes: ['decks:read', 'decks:history'],
      annotations: readOnly,
      execute: async (input, ctx) => {
        const cards = await catalog();
        return readSnapshot(db, async tx => {
          const before = await snapshot(tx, ctx.actor.userId, input.deckId);
          if (before.reference.kind !== 'parent' || before.deck.userId !== ctx.actor.userId)
            throw new ToolFailure('Use an editable parent deck you own.', 404);
          const [open] = await tx
            .select({ id: version.id })
            .from(version)
            .where(and(eq(version.deckId, input.deckId), isNull(version.savedAt)));
          assertTextAllowed(input.changeNote, 'changeNote', 'Version note');
          const after = input.edits ? planDeckEdit(before, input.edits, cards) : before;
          const proposed = {
            ...input,
            expectedRevision: deckRevision(before),
            expectedUpdatedAt: before.deck.updatedAt.toISOString(),
            expectedVersionId: open?.id ?? null,
          };
          return {
            before: analyze(before, cards),
            after: analyze(after, cards),
            ...difference(before, after),
            visibility: { before: before.deck.public, after: after.deck.public },
            warnings: [
              'Saved versions include main and sideboard only. A maybeboard-only change does not create a new version.',
              ...(before.deck.public !== after.deck.public
                ? ['The parent visibility will change. Confirm the new audience separately.']
                : []),
            ],
            saveInput: { ...proposed, previewId: previewId('deck-edit', ctx.actor, proposed) },
          };
        });
      },
      count: () => 1,
    }),
    saveVersionTool,
    editNoteTool,
  ] as const;
}
