import { z } from 'zod';
import type { CardList } from '../lib/swu-resources/types.ts';
import {
  blankCanvas,
  sourceSchema,
  type CanvasCard,
  type CanvasPage,
  type CanvasDraft,
  type CanvasSourceLink,
} from '../shared/types/canvas.ts';
import { canvasSections, canvasFromSections, rememberSource } from '../shared/canvas/import.ts';
import { boundsOf, detachMissingTargets, visible } from '../shared/canvas/geometry.ts';
import { changesLockedObjects, headerBox, faceSize } from '../shared/canvas/editing.ts';
import { copyPageWithIds } from '../shared/canvas/copy.ts';
import type { Database } from '../server/lib/creators/types.ts';
import { MCP_CARD_POOL_READ_SCOPE, MCP_DECK_SCOPE } from '../shared/mcp/config.ts';
import { fetchSource, idFactory } from './canvasDraft.ts';
import { ToolFailure } from './tools/results.ts';
import { inputHash } from './articles/receipts.ts';

export const syncSource = z.strictObject({
  pageId: z.uuid(),
  deckId: z.guid().optional(),
  poolId: z.uuid().optional(),
  group: sourceSchema.shape.group.optional(),
  sort: sourceSchema.shape.sort.optional(),
  copies: sourceSchema.shape.copies.optional(),
  include: sourceSchema.shape.include.optional(),
  totals: z.boolean().optional(),
});
export const refill = syncSource.extend({
  slots: z
    .array(z.strictObject({ groupId: z.uuid(), section: z.string().min(1).max(120) }))
    .min(1)
    .max(300)
    .optional()
    .describe('Map template groups to deck or pool section names.'),
});
export type Refill = z.infer<typeof refill>;
export const sourceScopes = (source?: Refill) => [
  ...(source?.deckId ? ([MCP_DECK_SCOPE] as const) : []),
  ...(source?.poolId ? ([MCP_CARD_POOL_READ_SCOPE] as const) : []),
];
function key(value: string) {
  const header = value.trim().toLowerCase();
  return /^(leaders?( & base)?|base)$/.test(header) ? 'starting cards' : header;
}
type Section = CanvasSourceLink['sections'][number];
function bindings(page: CanvasPage, slots?: Refill['slots']) {
  if (slots) {
    const mapped = slots.map(({ groupId, section }) => {
      const group = page.groups.find(g => g.id === groupId);
      if (!group) throw new ToolFailure('Unknown template group.');
      const tracked = page.source?.sections.find(s => s.groupId === groupId);
      return { groupId, key: section, members: tracked?.members ?? group.members };
    });
    const unmapped =
      page.source?.sections.filter(s => !mapped.some(m => m.groupId === s.groupId)) ?? [];
    // Explicit destinations win. Keep displaced placements available for reuse or removal.
    const claimed = new Set(mapped.map(s => key(s.key)));
    return {
      targets: [...mapped, ...unmapped.filter(s => !claimed.has(key(s.key)))],
      displaced: unmapped.filter(s => claimed.has(key(s.key))),
    };
  }
  if (!page.source)
    throw new ToolFailure(
      'Supply source.slots to refill groups in a template without a linked source.',
    );
  return { targets: page.source.sections, displaced: [] };
}
function freePosition(page: CanvasPage, card: CanvasCard, gap: number) {
  const occupied = [
    ...page.objects.filter(visible),
    ...page.groups.filter(g => g.header || g.showTotal).map(g => headerBox(page, g)),
  ]
    .filter(o => o.kind !== 'arrow' && o.kind !== 'highlight')
    .map(o => boundsOf(page, o));
  function available(x: number, y: number, space = 6) {
    const b = boundsOf(page, { ...card, x, y });
    return (
      b.left >= 0 &&
      b.top >= 0 &&
      b.right <= page.width &&
      b.bottom <= page.height &&
      occupied.every(
        a =>
          a.right + space <= b.left ||
          a.left >= b.right + space ||
          a.bottom + space <= b.top ||
          a.top >= b.bottom + space,
      )
    );
  }
  if (available(card.x, card.y, Math.min(6, gap))) return card;
  let best = Infinity,
    position;
  for (let y = 42 + card.h / 2; y <= page.height - card.h / 2; y += Math.max(28, card.h / 2))
    for (let x = 10 + card.w / 2; x <= page.width - card.w / 2; x += Math.max(28, card.w / 2)) {
      const distance = Math.hypot(x - card.x, y - card.y);
      if (distance < best && available(x, y)) {
        best = distance;
        position = { x, y };
      }
    }
  // Preserve hand positioning even on a full page. Flag overflow in the preview.
  return {
    ...card,
    ...(position ?? {
      x: Math.max(page.width, ...occupied.map(o => o.right)) + 16 + card.w / 2,
      y: page.height / 2,
    }),
  };
}
const same = (a: CanvasCard, b: CanvasCard) =>
  a.cardId === b.cardId && a.cardPoolNumber === b.cardPoolNumber;
export function reconcile(
  page: CanvasPage,
  fresh: CanvasPage,
  catalog: CardList,
  slots?: Refill['slots'],
  overrides: Pick<Refill, 'copies' | 'totals'> = {},
) {
  const { targets, displaced } = bindings(page, slots);
  if (
    new Set(targets.map(g => key(g.key))).size !== targets.length ||
    new Set(targets.map(g => g.groupId)).size !== targets.length
  )
    throw new ToolFailure('Each source section and group may only appear once.');
  if (
    slots &&
    slots.some(slot => !fresh.source!.sections.some(s => key(s.key) === key(slot.section)))
  ) {
    throw new ToolFailure(
      'Unknown slot section. Current source sections are ' +
        fresh.source!.sections.map(s => s.key).join(', ') +
        '.',
    );
  }
  const imported = targets.flatMap(s => s.members);
  const tracked = new Set(imported);
  if (tracked.size !== imported.length)
    throw new ToolFailure('Choose non-overlapping source sections.');
  for (const section of displaced) for (const id of section.members) tracked.add(id);
  const original = page.objects.filter(
    (o): o is CanvasCard => o.kind === 'card' && tracked.has(o.id),
  );
  const remaining = new Set(original);
  const sections = fresh.source!.sections.map(next => {
    const old = targets.find(s => key(s.key) === key(next.key));
    const cards = next.members.map(id => {
      const wanted = fresh.objects.find(o => o.kind === 'card' && o.id === id) as CanvasCard;
      const existing = original.find(
        c => remaining.has(c) && old?.members.includes(c.id) && same(c, wanted),
      );
      if (existing) remaining.delete(existing);
      return { wanted, existing };
    });
    return { old, next, cards };
  });
  // First reserve exact section matches, then reuse a placement moving boards.
  for (const section of sections)
    for (const card of section.cards)
      if (!card.existing) {
        const match = original.find(c => remaining.has(c) && same(c, card.wanted));
        if (match) {
          card.existing = match;
          remaining.delete(match);
        }
      }
  const moved = new Set(
    sections.flatMap(s =>
      s.cards.flatMap(c =>
        c.existing && !s.old?.members.includes(c.existing.id) ? [c.existing.id] : [],
      ),
    ),
  );
  const removed = [...remaining].map(c => ({ id: c.id, cardId: c.cardId, amount: c.amount }));
  const vacant = new Set([...remaining].map(c => c.id).concat([...moved]));
  const result: CanvasPage = {
    ...page,
    objects: page.objects.filter(o => !vacant.has(o.id)),
    groups: page.groups.map(g => ({ ...g, members: g.members.filter(id => !vacant.has(id)) })),
  };
  const added = [],
    counts = [],
    transfers = [];
  const updated: Section[] = [];
  const display: { id: string; showAmount?: boolean; showTotal?: boolean }[] = [];
  const changeCounts =
    overrides.copies !== undefined ||
    (!!page.source && page.source.copies !== fresh.source!.copies);
  const changeTotals =
    overrides.totals !== undefined ||
    (!!page.source && page.source.totals !== fresh.source!.totals);
  for (const { old, next, cards } of sections) {
    const template = fresh.groups.find(g => g.id === next.groupId)!;
    let group = result.groups.find(g => g.id === old?.groupId);
    if (group && changeTotals && group.showTotal !== template.showTotal) {
      group.showTotal = template.showTotal;
      display.push({ id: group.id, showTotal: group.showTotal });
    }
    const holes = original.filter(c => old?.members.includes(c.id) && vacant.has(c.id));
    const example = original.find(c => old?.members.includes(c.id));
    const members = [];
    for (const { existing, wanted } of cards) {
      const card = existing ? { ...existing, amount: wanted.amount } : wanted;
      if (existing && changeCounts && card.showAmount !== wanted.showAmount) {
        card.showAmount = wanted.showAmount;
        display.push({ id: card.id, showAmount: card.showAmount });
      }
      members.push(card.id);
      if (existing && existing.amount !== wanted.amount)
        counts.push({
          id: card.id,
          cardId: card.cardId,
          before: existing.amount,
          after: wanted.amount,
        });
      if (existing && !moved.has(existing.id)) {
        result.objects = result.objects.map(o => (o.id === card.id ? card : o));
        continue;
      }
      if (existing) transfers.push({ id: card.id, cardId: card.cardId, section: next.key });
      else added.push({ id: card.id, cardId: card.cardId, amount: card.amount, section: next.key });
      if (!group) {
        group = { ...template, members: [] };
        result.groups.push(group);
      }
      const slot = holes.shift();
      const size = slot ?? example;
      let placement = { ...card };
      if (size) {
        Object.assign(placement, {
          w: size.w,
          h: size.h,
          rotation: size.rotation,
          showAmount: changeCounts ? wanted.showAmount : (existing?.showAmount ?? size.showAmount),
        });
        Object.assign(placement, faceSize(placement, catalog));
      }
      if (slot) Object.assign(placement, { x: slot.x, y: slot.y });
      else {
        const last = group.members.at(-1);
        const tail = result.objects.find(o => o.id === last);
        if (tail && tail.kind === 'card') {
          const column = group.layout === 'column';
          placement.x = column ? tail.x : tail.x + (tail.w + placement.w) / 2 + group.gap;
          placement.y = column ? tail.y + (tail.h + placement.h) / 2 + group.gap : tail.y;
        }
        placement = freePosition(result, placement, group.gap);
      }
      result.objects.push(placement);
      group.members.push(card.id);
    }
    updated.push({ key: next.key, groupId: group?.id ?? next.groupId, members });
  }
  result.groups = result.groups.filter(g => g.members.length > 0);
  result.source = { ...fresh.source!, sections: updated };
  const after = detachMissingTargets(page, result);
  if (changesLockedObjects(page, after) || original.some(o => o.locked && moved.has(o.id)))
    throw new ToolFailure('Unlock affected cards before synchronizing.');
  return { page: after, changes: { added, removed, counts, transfers, display } };
}
export async function syncDraft(
  db: Database,
  userId: string,
  origin: string,
  draft: CanvasDraft,
  input: Refill,
  catalog: CardList,
  seed: string,
  template = false,
) {
  const page = draft.document.pages.find(p => p.id === input.pageId);
  if (!page) throw new ToolFailure('Unknown source page.');
  const id = input.deckId ?? input.poolId;
  if (!id || !!input.deckId === !!input.poolId)
    throw new ToolFailure('Supply exactly one deckId or poolId.');
  const kind = input.deckId ? 'deck' : 'pool';
  const old = page.source;
  if (!template) {
    if (!old) throw new ToolFailure('Sync requires a page linked to a deck or card pool.');
    if (old.kind !== kind || id !== old.id)
      throw new ToolFailure('Use the linked deck or pool. To change sources, prepare a template.');
    if (input.slots) throw new ToolFailure('Only templates accept source.slots.');
  }
  if (old && input.sort && input.sort !== old.sort)
    throw new ToolFailure('Use a one-time sort after sync to preserve the existing arrangement.');
  if (old) {
    const imported = new Set(old.sections.flatMap(s => s.members));
    if (draft.document.pages.some(p => p !== page && p.objects.some(o => imported.has(o.id))))
      throw new ToolFailure(
        'A tracked card was moved to another slide. Move it back before synchronizing.',
      );
  }
  const source = await fetchSource(db, userId, origin, input);
  if (!source) throw new ToolFailure('Source not found.', 404);
  const settings = {
    id,
    kind,
    group: input.group ?? old?.group ?? (kind === 'deck' ? 'none' : 'aspect'),
    sort: input.sort ?? old?.sort ?? 'cost',
    copies: input.copies ?? old?.copies ?? 'counts',
    totals: input.totals ?? old?.totals ?? true,
    include: input.include ?? old?.include ?? ['sideboard', 'unused'],
  } satisfies Omit<CanvasSourceLink, 'sections'>;
  const sections = canvasSections(source, catalog, settings.group).filter(
    s => !s.optional || settings.include.includes(s.optional),
  );
  let fresh: CanvasPage;
  try {
    fresh = (
      sections.length
        ? canvasFromSections(source.title, sections, catalog, settings)
        : blankCanvas()
    ).document.pages[0];
  } catch (error) {
    throw new ToolFailure(error instanceof Error ? error.message : 'Cannot import this source.');
  }
  rememberSource(fresh, settings);
  const stable = copyPageWithIds(fresh, idFactory([seed, input]));
  const next = reconcile(page, stable, catalog, input.slots, input);
  const result = {
    ...draft,
    document: {
      ...draft.document,
      pages: draft.document.pages.map(p => (p === page ? next.page : p)),
    },
  };
  return {
    draft: result,
    sourceTitle: source.title,
    changes: next.changes,
    syncKey: inputHash([seed, input, result, source.title]),
  };
}
