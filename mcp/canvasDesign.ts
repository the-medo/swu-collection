import { z } from 'zod';
import { SwuAspect } from '../types/enums.ts';
import type { CardList } from '../lib/swu-resources/types.ts';
import {
  hasHeader,
  type CanvasPage,
  type CanvasBox,
  type CanvasObject,
} from '../shared/types/canvas.ts';
import { bounds, boundsOf, transform, visible, headerFrame } from '../shared/canvas/geometry.ts';
import { ToolFailure } from './tools/results.ts';

export const selector = z
  .strictObject({
    kind: z
      .enum([
        'card',
        'leader',
        'base',
        'headline',
        'header',
        'title',
        'note',
        'text',
        'highlight',
        'arrow',
      ])
      .optional(),
    group: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('Exact group UUID or header, ignoring case.'),
    cost: z.strictObject({ min: z.number().optional(), max: z.number().optional() }).optional(),
    aspect: z.enum(SwuAspect).optional(),
    cardId: z.string().min(1).max(256).optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(140)
      .optional()
      .describe('Card name or text contains this string.'),
    locked: z.boolean().optional(),
    visible: z.boolean().optional(),
  })
  .refine(value => Object.keys(value).length > 0, 'Choose at least one filter.');
type Filter = z.infer<typeof selector>;
export function matching(page: CanvasPage, filter: Filter, catalog: CardList, title: string) {
  const named = (name: string) =>
    !filter.name || name.toLowerCase().includes(filter.name.toLowerCase());
  const groups = page.groups.filter(
    g =>
      !filter.group ||
      filter.group === g.id ||
      filter.group.toLowerCase() === g.header.toLowerCase(),
  );
  const cardOnly = filter.cardId || filter.aspect || filter.cost;
  if (filter.kind === 'header') {
    if (cardOnly) throw new ToolFailure('Card filters cannot select headers.');
    return groups
      .filter(
        g => hasHeader(g) && named(g.header) && filter.visible !== false && filter.locked !== true,
      )
      .map(g => g.id);
  }
  const members = new Set(groups.flatMap(g => g.members));
  return page.objects
    .filter(o => {
      if (filter.group && !members.has(o.id)) return false;
      if (filter.locked !== undefined && !!o.locked !== filter.locked) return false;
      if (filter.visible !== undefined && visible(o) !== filter.visible) return false;
      const card = o.kind === 'card' ? catalog[o.cardId] : undefined;
      if (filter.kind === 'leader' || filter.kind === 'base') {
        if (card?.type.toLowerCase() !== filter.kind) return false;
      } else if (filter.kind && o.kind !== filter.kind) return false;
      if (cardOnly && o.kind !== 'card') return false;
      if (filter.cardId && o.kind === 'card' && o.cardId !== filter.cardId) return false;
      if (filter.aspect && !card?.aspects.includes(filter.aspect)) return false;
      if (
        filter.cost &&
        (card?.cost == null ||
          card.cost < (filter.cost.min ?? -Infinity) ||
          card.cost > (filter.cost.max ?? Infinity))
      )
        return false;
      return named(
        card?.name ??
          (o.kind === 'headline' && o.mode === 'linked' ? title : 'text' in o ? o.text : ''),
      );
    })
    .map(o => o.id);
}
export function resolveSelection(
  page: CanvasPage,
  op: { ids?: string[]; select?: Filter },
  catalog: CardList,
  title: string,
) {
  if (!!op.ids === !!op.select) throw new ToolFailure('Provide ids or a select filter.');
  const ids = op.ids ?? matching(page, op.select!, catalog, title);
  if (!ids.length) throw new ToolFailure('No objects match this selection.');
  if (new Set(ids).size !== ids.length) throw new ToolFailure('Use distinct object IDs.');
  return ids;
}
export const selectionFields = {
  pageId: z.uuid(),
  ids: z.array(z.uuid()).min(1).max(300).optional(),
  select: selector.optional(),
};
const rect = z
  .strictObject({
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
  })
  .describe('Top left and dimensions in page pixels.');
export const designOperations = [
  z.strictObject({
    op: z.literal('align'),
    ...selectionFields,
    edge: z.enum(['left', 'centerX', 'right', 'top', 'centerY', 'bottom']),
    relativeTo: z.enum(['selection', 'page']).optional(),
  }),
  z.strictObject({
    op: z.literal('distribute'),
    ...selectionFields,
    axis: z.enum(['x', 'y']),
    gap: z.number().min(-8192).max(8192).optional(),
  }),
  z.strictObject({
    op: z.literal('matchSize'),
    ...selectionFields,
    referenceId: z.uuid().optional(),
  }),
  z.strictObject({
    op: z.literal('matchFont'),
    ...selectionFields,
    referenceId: z.uuid().optional(),
    fontSize: z.number().min(1).max(1200).optional(),
  }),
  z.strictObject({
    op: z.literal('fit'),
    ...selectionFields,
    rect,
    padding: z.number().nonnegative().optional(),
  }),
  z.strictObject({ op: z.literal('center'), ...selectionFields, rect: rect.optional() }),
] as const;
type Design = z.infer<(typeof designOperations)[number]>;
function font(page: CanvasPage, id: string) {
  const o = page.objects.find(o => o.id === id);
  if (o && 'fontSize' in o) return o.fontSize;
  const group = page.groups.find(g => g.id === id && hasHeader(g));
  if (group) return headerFrame(page, group).fontSize;
  throw new ToolFailure('Choose text, notes or group headers for font matching.');
}
function visualBounds(page: CanvasPage, ids: string[]) {
  const box = bounds(page, ids);
  const selected = new Set(ids);
  for (const group of page.groups) {
    if (!hasHeader(group) || !group.members.every(id => selected.has(id))) continue;
    const header = headerFrame(page, group);
    box.top = Math.min(box.top, header.y - header.h / 2);
    box.left = Math.min(box.left, header.x - header.w / 2);
    box.right = Math.max(box.right, header.x + header.w / 2);
  }
  return box;
}

export function design(page: CanvasPage, op: Design, ids: string[]): CanvasPage {
  const selected = new Set(ids);
  const items = page.objects.filter(o => selected.has(o.id));
  if (items.some(o => o.locked)) throw new ToolFailure('Unlock selected objects before editing.');
  if (op.op === 'matchFont') {
    if (op.referenceId && op.fontSize !== undefined)
      throw new ToolFailure('Use a reference or a font size.');
    const size = op.fontSize ?? font(page, op.referenceId ?? ids[0]);
    for (const id of ids) font(page, id);
    if (page.groups.some(g => selected.has(g.id)) && (size < 16 || size > 38))
      throw new ToolFailure('Headers support font sizes 16 through 38.');
    return {
      ...page,
      objects: page.objects.map(o =>
        selected.has(o.id) && 'fontSize' in o ? { ...o, fontSize: size } : o,
      ),
      groups: page.groups.map(g => (selected.has(g.id) ? { ...g, headerFontSize: size } : g)),
    };
  }
  if (items.length !== ids.length)
    throw new ToolFailure('Select page objects for positioning. Group headers follow their cards.');
  const box = bounds(page, ids),
    width = box.right - box.left,
    height = box.bottom - box.top;
  const pivot = { x: box.left + width / 2, y: box.top + height / 2 };
  if (op.op === 'fit' || op.op === 'center') {
    const r = op.rect ?? { x: 0, y: 0, width: page.width, height: page.height };
    const padding = op.op === 'fit' ? (op.padding ?? 0) : 0;
    let placed = page;
    if (op.op === 'fit') {
      const limitW = r.width - 2 * padding,
        limitH = r.height - 2 * padding;
      // Header text has independent minimum sizes. Measure the resulting
      // outline after scaling instead of scaling its old bounds.
      const scale = (factor: number) => transform(page, ids, { x: 0, y: 0 }, factor, pivot);
      const fits = (p: CanvasPage) => {
        const b = visualBounds(p, ids);
        return b.right - b.left <= limitW + 0.0001 && b.bottom - b.top <= limitH + 0.0001;
      };
      let low = 0.01,
        high = Math.min(10, limitW / (width || 1), limitH / (height || 1));
      if (high < low || !fits(scale(low))) throw new ToolFailure('The selected area is too small.');
      if (!fits(scale(high))) {
        for (let i = 0; i < 18; i++) {
          const mid = (low + high) / 2;
          if (fits(scale(mid))) low = mid;
          else high = mid;
        }
        high = low;
      }
      placed = scale(high);
    }
    const b = visualBounds(placed, ids);
    const result = transform(placed, ids, {
      x: r.x + (r.width - b.left - b.right) / 2,
      y: r.y + (r.height - b.top - b.bottom) / 2,
    });
    const actual = visualBounds(result, ids);
    if (
      op.op === 'fit' &&
      (actual.left < r.x + padding - 0.01 ||
        actual.right > r.x + r.width - padding + 0.01 ||
        actual.top < r.y + padding - 0.01 ||
        actual.bottom > r.y + r.height - padding + 0.01)
    )
      throw new ToolFailure('Cannot fit the selection. Include attached arrow targets.');
    return result;
  }
  const boxes = items.filter((o): o is CanvasBox => o.kind !== 'arrow');
  if (boxes.length !== items.length)
    throw new ToolFailure('Select boxes for alignment, spacing or size matching.');
  if (op.op === 'matchSize') {
    const ref = page.objects.find(o => o.id === (op.referenceId ?? ids[0]));
    if (!ref || ref.kind === 'arrow') throw new ToolFailure('Choose an object with dimensions.');
    return {
      ...page,
      groups: page.groups.map(g =>
        g.members.some(id => selected.has(id)) ? { ...g, fitScale: 1 } : g,
      ),
      objects: page.objects.map((o): CanvasObject => {
        if (!selected.has(o.id) || o.kind === 'arrow') return o;
        if ((o.kind === 'card') !== (ref.kind === 'card'))
          throw new ToolFailure('Match cards to other cards.');
        return o.kind === 'card' && o.w > o.h !== ref.w > ref.h
          ? { ...o, w: ref.h, h: ref.w }
          : { ...o, w: ref.w, h: ref.h };
      }),
    };
  }
  const horizontal =
    op.op === 'align' ? ['left', 'right', 'centerX'].includes(op.edge) : op.axis === 'x';
  const start = horizontal ? 'left' : 'top',
    end = horizontal ? 'right' : 'bottom',
    axis = horizontal ? 'x' : 'y';
  const spans = boxes
    .map(o => {
      const b = boundsOf(page, o);
      return { o, left: b[start], length: b[end] - b[start] };
    })
    .sort((a, b) => a.left - b.left);
  const positions = new Map<string, number>();
  if (op.op === 'align') {
    const from = op.relativeTo === 'page' ? 0 : box[start],
      to = op.relativeTo === 'page' ? (horizontal ? page.width : page.height) : box[end];
    const factor = op.edge === start ? 0 : op.edge === end ? 1 : 0.5;
    for (const { o, left, length } of spans)
      positions.set(o.id, o[axis] + from + (to - from - length) * factor - left);
  } else {
    if (spans.length < 2) throw new ToolFailure('Choose at least two objects to distribute.');
    const total = spans.reduce((sum, s) => sum + s.length, 0);
    const gap = op.gap ?? (box[end] - box[start] - total) / (spans.length - 1);
    let cursor = (box[start] + box[end] - total - gap * (spans.length - 1)) / 2;
    for (const { o, left, length } of spans) {
      positions.set(o.id, o[axis] + cursor - left);
      cursor += length + gap;
    }
  }
  const result = {
    ...page,
    objects: page.objects.map(o =>
      positions.has(o.id) ? { ...o, [axis]: positions.get(o.id)! } : o,
    ),
  };

  if (op.op === 'align' && op.relativeTo === 'page') {
    const b = visualBounds(result, ids);
    const length = horizontal ? page.width : page.height;
    const adjustment =
      op.edge === start
        ? -b[start]
        : op.edge === end
          ? length - b[end]
          : (length - b[start] - b[end]) / 2;
    return transform(result, ids, horizontal ? { x: adjustment, y: 0 } : { x: 0, y: adjustment });
  }
  return result;
}
