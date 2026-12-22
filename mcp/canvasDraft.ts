import { design, designOperations, resolveSelection, selectionFields } from './canvasDesign.ts';
import { z } from 'zod';
import {
  blankCanvas,
  canvasRequestLimit,
  canvasObjectLimit,
  canvasSlideLimit,
  defaultLayout,
  revisionSchema,
  type CanvasPage,
  type CanvasObject,
  canvasLayouts,
  draftSchema,
  objectSchema,
  groupSchema,
  pageSchema,
  type CanvasDraft,
} from '../shared/types/canvas.ts';
import {
  rememberSource,
  canvasSections,
  canvasFromSections,
  type CanvasSource,
} from '../shared/canvas/import.ts';
import { templateDraft } from '../shared/canvas/templates.ts';
import { arrange, sortCards } from '../shared/canvas/layout.ts';
import { inputHash } from './articles/receipts.ts';
import { selectDefaultVariant } from '../server/lib/cards/selectDefaultVariant.ts';
import { copyPageWithIds } from '../shared/canvas/copy.ts';
import {
  newCard,
  newLabel,
  removeObjects,
  changesLockedObjects,
  copySelection,
  pasteSelection,
  faceSize,
} from '../shared/canvas/editing.ts';
import { detachMissingTargets, scaleSelection, transform } from '../shared/canvas/geometry.ts';
import { createCardPoolRepository } from './card-pools.ts';
import { createDeckRepository } from './decks.ts';
import { ToolFailure } from './tools/results.ts';
import type { CardList } from '../lib/swu-resources/types.ts';
import type { Database } from '../server/lib/creators/types.ts';

export const prepareInput = z.object({
  deckId: z.guid().optional(),
  poolId: z.uuid().optional(),
  template: z.enum(['hand', 'sideboard', 'combo', 'breakdown']).optional(),
  group: z.enum(['cost', 'type', 'aspect', 'rarity', 'none']).optional(),
  sort: z.enum(['name', 'cost', 'type', 'aspect', 'amount', 'number']).default('cost'),
  copies: z.enum(['separate', 'counts', 'hidden']).default('counts'),
  totals: z.boolean().default(true),
  include: z
    .array(z.enum(['sideboard', 'maybeboard', 'unused', 'trash']))
    .max(4)
    .default(['sideboard', 'unused']),
  title: draftSchema.shape.title.optional(),
});

export async function prepare(
  database: Database,
  userId: string,
  origin: string,
  input: z.infer<typeof prepareInput>,
  catalog: CardList,
) {
  const source = await fetchSource(database, userId, origin, input);
  if (input.template && source && source.kind !== 'deck')
    throw new ToolFailure('Templates require a normal deck or sample cards.');
  try {
    const draft = input.template
      ? templateDraft(input.template, catalog, source?.kind === 'deck' ? source : undefined)
      : source
        ? canvasFromSections(
            source.title,
            canvasSections(source, catalog, input.group).filter(
              s => !s.optional || input.include.includes(s.optional),
            ),
            catalog,
            input,
          )
        : blankCanvas();
    if (source && !input.template)
      rememberSource(draft.document.pages[0], {
        kind: input.poolId ? 'pool' : 'deck',
        id: input.poolId ?? input.deckId!,
        group: input.group ?? (input.poolId ? 'aspect' : 'none'),
        copies: input.copies,
        sort: input.sort,
        totals: input.totals,
        include: input.include,
      });
    if (input.title) draft.title = input.title;
    return draft;
  } catch (error) {
    throw new ToolFailure(error instanceof Error ? error.message : 'Cannot prepare this canvas.');
  }
}

const pageId = z.uuid();
const ids = z.array(z.uuid()).min(1).max(canvasObjectLimit);
const selection = selectionFields;
const count = { amount: z.int().min(1).max(999).optional(), showAmount: z.boolean().optional() };
const variant = z.string().min(1).max(256);
const cards = {
  ...selectionFields,
  id: z.uuid().optional().describe('Group ID, or provide ids for a selection of cards.'),
  ids: ids.optional(),
};
const index = z
  .int()
  .nonnegative()
  .max(canvasObjectLimit)
  .describe('Zero-based insertion index after removal, back to front for layers.');
const position = z
  .strictObject({ x: z.number(), y: z.number() })
  .optional()
  .describe('Destination center in page pixels.');
export const operations = z
  .array(
    z.discriminatedUnion('op', [
      ...designOperations,
      z.strictObject({ op: z.literal('title'), title: draftSchema.shape.title }),
      z.strictObject({ op: z.literal('type'), type: z.enum(['classic', 'presentation']) }),
      z.strictObject({ op: z.literal('putPage'), page: pageSchema }),
      z.strictObject({ op: z.literal('removePage'), pageId }),
      z.strictObject({
        op: z.literal('addCard'),
        pageId,
        id: z.uuid().optional(),
        cardId: z.string().min(1).max(256),
        variantId: variant.optional(),
        position,
        ...count,
      }),
      z.strictObject({
        op: z.literal('addText'),
        pageId,
        id: z.uuid().optional(),
        kind: z.enum(['title', 'text', 'note']),
        text: z.string().max(1200),
        position,
      }),
      z.strictObject({ op: z.literal('putObject'), pageId, object: objectSchema }),
      z.strictObject({ op: z.literal('removeObject'), pageId, id: z.uuid() }),
      z.strictObject({ op: z.literal('putGroup'), pageId, group: groupSchema }),
      z.strictObject({ op: z.literal('removeGroup'), pageId, id: z.uuid() }),
      z.strictObject({
        op: z.literal('layout'),
        ...cards,
        layout: z.enum(canvasLayouts),
        gap: groupSchema.shape.gap.optional(),
        spread: groupSchema.shape.spread.optional(),
      }),
      z.strictObject({
        op: z.literal('sort'),
        ...cards,
        by: z.enum(['cost', 'type', 'aspect', 'amount', 'name']),
        layout: z
          .enum(canvasLayouts)
          .optional()
          .describe('Current temporary layout for a partial selection.'),
      }),
      z.strictObject({ op: z.literal('move'), ...selection, dx: z.number(), dy: z.number() }),
      z.strictObject({
        op: z.literal('resize'),
        ...selection,
        factor: z.number().min(0.01).max(10),
      }),
      z.strictObject({
        op: z.literal('rotate'),
        ...selection,
        degrees: z.number().min(-360).max(360).describe('Absolute rotation in degrees.'),
      }),
      z.strictObject({ op: z.literal('setText'), ...selection, text: z.string().max(1200) }),
      z.strictObject({ op: z.literal('flip'), ...selection }),
      z.strictObject({
        op: z.literal('changeVariant'),
        ...selection,
        variantId: variant,
      }),
      z.strictObject({
        op: z.literal('setCount'),
        ...selection,
        ...count,
      }),
      z.strictObject({ op: z.literal('lock'), ...selection }),
      z.strictObject({ op: z.literal('unlock'), ...selection }),
      z.strictObject({ op: z.literal('reorderPage'), pageId, index }),
      z.strictObject({ op: z.literal('reorderLayers'), ...selection, index }),
      z.strictObject({ op: z.literal('duplicatePage'), pageId }),
      z.strictObject({ op: z.literal('duplicate'), pageId, ids, position }),
      z.strictObject({
        op: z.literal('copyFromCanvas'),
        pageId,
        ids,
        position,
        sourceCanvasId: z.uuid(),
        sourceRevision: revisionSchema.shape.revision,
        sourcePageId: pageId,
      }),
      z.strictObject({
        op: z.literal('background'),
        pageId,
        allPages: z.boolean().default(false),
        background: pageSchema.shape.background,
      }),
    ]),
  )
  .min(1)
  .max(100);

type Edit = z.infer<typeof operations>[number];
export type Sources = Map<string, CanvasDraft>;
function put<T extends { id: string }>(items: T[], item: T) {
  return items.some(x => x.id === item.id)
    ? items.map(x => (x.id === item.id ? item : x))
    : [...items, item];
}
function selected(page: CanvasPage, ids: string[]) {
  const objects = page.objects.filter(o => ids.includes(o.id));
  if (objects.length !== ids.length)
    throw new ToolFailure('Use distinct object IDs on the requested page.');
  return objects;
}
function applyPage(
  page: CanvasPage,
  op: Extract<Edit, { pageId: string }>,
  draft: CanvasDraft,
  catalog: CardList,
  sources: Sources,
  newId: () => string,
): CanvasPage {
  switch (op.op) {
    case 'addText':
    case 'addCard': {
      const id = op.id ?? newId();
      if (page.objects.some(o => o.id === id)) throw new ToolFailure('Use a new object ID.');
      let object: CanvasObject;
      if (op.op === 'addCard') {
        const card = catalog[op.cardId];
        const variantId = op.variantId ?? (card?.variants && selectDefaultVariant(card));
        if (!variantId || !card?.variants?.[variantId]?.image.front)
          throw new ToolFailure('This printing is unavailable.');
        object = {
          ...newCard(page, op.cardId, variantId, catalog),
          id,
          ...op.position,
          amount: op.amount ?? 1,
          showAmount: op.showAmount ?? true,
        };
      } else {
        object = { ...newLabel(page, op.kind), id, ...op.position, text: op.text };
      }
      return { ...page, objects: [...page.objects, object] };
    }
    case 'align':
    case 'distribute':
    case 'center':
    case 'fit':
    case 'matchFont':
    case 'matchSize':
      return design(page, op, resolveSelection(page, op, catalog, draft.title));
    case 'putObject':
      return { ...page, objects: put(page.objects, op.object) };
    case 'putGroup':
      return { ...page, groups: put(page.groups, op.group) };
    case 'removeObject':
      selected(page, [op.id]);
      return removeObjects(page, [op.id]);
    case 'removeGroup':
      if (!page.groups.some(g => g.id === op.id)) throw new ToolFailure('Unknown group ID.');
      return detachMissingTargets(page, {
        ...page,
        groups: page.groups.filter(g => g.id !== op.id),
      });
    case 'layout':
    case 'sort': {
      pageSchema.parse(page);
      if (op.id && (op.ids || op.select))
        throw new ToolFailure('Choose a group id or a card selection.');
      const group = page.groups.find(g => g.id === op.id);
      const ids = op.id ? group?.members : resolveSelection(page, op, catalog, draft.title);
      if (!ids) throw new ToolFailure('Unknown group ID.');
      if (selected(page, ids).some(o => o.kind !== 'card' || o.locked))
        throw new ToolFailure('Select only cards. Unlock locked cards first.');
      if (op.op === 'sort') return sortCards(page, ids, catalog, op.by, op.layout);
      const options =
        group ??
        page.groups.find(
          g => g.members.length === ids.length && ids.every(id => g.members.includes(id)),
        ) ??
        defaultLayout;
      return arrange(page, ids, {
        layout: op.layout,
        gap: op.gap ?? options.gap,
        spread: op.spread ?? options.spread,
      });
    }
    case 'duplicate':
    case 'copyFromCanvas': {
      const from = op.op === 'duplicate' ? draft : sources.get(op.sourceCanvasId);
      const source =
        op.op === 'duplicate' ? page : from?.document.pages.find(p => p.id === op.sourcePageId);
      if (!from || !source) throw new ToolFailure('Unknown source page.');
      selected(source, op.ids);
      pageSchema.parse(source);
      const fragment = copySelection(source, op.ids, from.title);
      try {
        return pasteSelection(page, fragment, op.position, newId).page;
      } catch {
        throw new ToolFailure(
          'Cannot paste this selection. Check the slide size and object limit.',
        );
      }
    }
    case 'background':
      return { ...page, background: op.background };
    case 'removePage':
    case 'reorderPage':
    case 'duplicatePage':
      throw new Error('Expected object operation');
  }
  const ids = resolveSelection(page, op, catalog, draft.title);
  const objects = selected(page, ids);
  if (op.op !== 'unlock' && op.op !== 'lock' && objects.some(o => o.locked))
    throw new ToolFailure('Unlock selected objects before editing.');
  if (op.op === 'move') return transform(page, ids, { x: op.dx, y: op.dy });
  if (op.op === 'resize') return scaleSelection(page, ids, op.factor);
  if (op.op === 'reorderLayers') {
    const rest = page.objects.filter(o => !ids.includes(o.id));
    if (op.index > rest.length) throw new ToolFailure('Invalid layer index.');
    rest.splice(op.index, 0, ...objects);
    return { ...page, objects: rest };
  }
  return {
    ...page,
    objects: page.objects.map((o): CanvasObject => {
      if (!ids.includes(o.id)) return o;
      if (op.op === 'lock' || op.op === 'unlock') return { ...o, locked: op.op === 'lock' };
      if (op.op === 'rotate') {
        if (o.kind === 'arrow') throw new ToolFailure('Set arrow endpoints with putObject.');
        return { ...o, rotation: op.degrees };
      }
      if (op.op === 'setText') {
        if (!('text' in o)) throw new ToolFailure('Select a text object.');
        return o.kind === 'headline'
          ? { ...o, text: op.text, mode: 'custom' }
          : { ...o, text: op.text };
      }
      if (o.kind !== 'card') throw new ToolFailure('Select cards for this operation.');
      if (op.op === 'setCount') {
        if (op.amount === undefined && op.showAmount === undefined)
          throw new ToolFailure('Provide amount or showAmount.');
        return { ...o, amount: op.amount ?? o.amount, showAmount: op.showAmount ?? o.showAmount };
      }
      const data = catalog[o.cardId];
      const variantId = op.op === 'changeVariant' ? op.variantId : o.variantId;
      const image = data?.variants?.[variantId]?.image;
      if (!image?.front) throw new ToolFailure('This printing is unavailable.');
      const twoSided = data?.type === 'Leader' && !!image.back;
      if (op.op === 'flip' && !twoSided)
        throw new ToolFailure('Only leaders with a back image can flip.');
      const card = { ...o, variantId };
      if (op.op === 'flip') card.face = o.face === 'front' ? 'back' : 'front';
      else if (!twoSided) card.face = 'front';
      return { ...card, ...faceSize(card, catalog) };
    }),
  };
}

// The same proposed edit yields the same new IDs in preview and save. These
// identifiers never authorize access to a canvas or a public link.
export function editDraft(
  before: CanvasDraft,
  edits: z.infer<typeof operations>,
  catalog: CardList,
  sources: Sources,
  seed: string,
) {
  const draft = structuredClone(before);
  const pages = draft.document.pages;
  const newId = idFactory([seed, edits]);
  for (const op of edits) {
    if (op.op === 'title') {
      draft.title = op.title;
      continue;
    }
    if (op.op === 'type') {
      draft.document.type = op.type;
      continue;
    }
    const index = pages.findIndex(p => p.id === (op.op === 'putPage' ? op.page.id : op.pageId));
    const page = pages[index];
    if (op.op !== 'putPage' && !page) throw new ToolFailure('Unknown page ID.');
    if (op.op === 'reorderPage') {
      if (op.index >= pages.length) throw new ToolFailure('Invalid page index.');
      pages.splice(index, 1);
      pages.splice(op.index, 0, page);
    } else if (op.op === 'duplicatePage') {
      pages.splice(index + 1, 0, copyPageWithIds(pageSchema.parse(page), newId));
    } else if (op.op === 'background' && op.allPages) {
      pages.forEach((p, i) => {
        pages[i] = { ...p, background: { ...op.background } };
      });
    } else {
      const next =
        op.op === 'putPage'
          ? op.page
          : op.op === 'removePage'
            ? undefined
            : applyPage(page, op, draft, catalog, sources, newId);
      if (page && op.op !== 'unlock' && changesLockedObjects(page, next))
        throw new ToolFailure('Unlock the object before editing it.');
      if (!next) pages.splice(index, 1);
      else if (index < 0) pages.push(next);
      else pages[index] = next;
    }
    if (
      pages.length > canvasSlideLimit ||
      pages.some(p => p.objects.length > canvasObjectLimit) ||
      Buffer.byteLength(JSON.stringify(draft)) > canvasRequestLimit
    )
      throw new ToolFailure('Canvas too large.', 413);
  }
  return draft;
}

export async function fetchSource(
  database: Database,
  userId: string,
  origin: string,
  input: { deckId?: string; poolId?: string },
) {
  let source: CanvasSource | undefined;
  if (input.deckId && input.poolId) throw new ToolFailure('Choose one source.');
  if (input.deckId) {
    const found = await createDeckRepository(database).getDeck(userId, input.deckId);
    if (!found) throw new ToolFailure('Deck not found.', 404);
    if ('tooLarge' in found) throw new ToolFailure('Deck too large.', 413);
    const { deck } = found;
    const meta = {
      title: deck.name,
      leaders: [deck.leaderCardId1, deck.leaderCardId2].filter((v): v is string => !!v),
      base: deck.baseCardId,
    };
    source = found.physical
      ? {
          ...meta,
          kind: 'limited',
          cards: Object.fromEntries(
            found.physical.map(c => [c.cardPoolNumber, { cardId: c.cardId, location: c.location }]),
          ),
        }
      : { ...meta, kind: 'deck', cards: found.contents };
  } else if (input.poolId) {
    const { pool, cards } = await createCardPoolRepository(database).get(
      userId,
      { poolId: input.poolId },
      origin,
    );
    source = {
      kind: 'pool',
      title: pool.name || 'Card pool',
      cards: Object.fromEntries(cards.flatMap(c => c.cardPoolNumbers.map(n => [n, c.cardId]))),
    };
  }
  return source;
}

export function idFactory(seed: unknown) {
  let serial = 0;
  const batch = inputHash(seed);
  function newId() {
    const hash = inputHash([batch, serial++]);
    return [
      hash.slice(0, 8),
      hash.slice(8, 12),
      '4' + hash.slice(13, 16),
      'a' + hash.slice(17, 20),
      hash.slice(20, 32),
    ].join('-');
  }
  return newId;
}
