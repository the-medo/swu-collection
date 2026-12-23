import { sortByAspectArrays } from '../lib/aspectLib.ts';
import type { CardDataWithVariants } from '../../lib/swu-resources/types.ts';
import {
  pageWidth,
  pageHeight,
  type CanvasCard,
  type CanvasGroup,
  type CanvasPage,
} from '../types/canvas.ts';
import { bounds, boundsOf, clamp, centerOutsidePage, visible, type Bounds } from './geometry.ts';

export type CardSort = 'cost' | 'aspect' | 'name' | 'type' | 'amount';
type SortCatalog = Record<
  string,
  Pick<CardDataWithVariants, 'cost' | 'aspects' | 'name' | 'type'> | undefined
>;
export type Layout = Pick<CanvasGroup, 'layout' | 'gap' | 'spread'>;

// Keep clear space to nearby artwork when a layout grows along either axis.
// Ignore existing overlaps (intentional layering) and overlaid annotations.
function layoutRoom(page: CanvasPage, ids: string[], frame: Bounds, top: number) {
  const room = { left: 30, top, right: pageWidth - 30, bottom: pageHeight - 30 };
  for (const o of page.objects) {
    if (ids.includes(o.id) || !visible(o) || o.kind === 'arrow' || o.kind === 'highlight') continue;
    const b = boundsOf(page, o);
    if (b.top < frame.bottom && b.bottom > frame.top) {
      if (b.right <= frame.left)
        room.left = Math.max(room.left, Math.min(frame.left, b.right + 12));
      if (b.left >= frame.right)
        room.right = Math.min(room.right, Math.max(frame.right, b.left - 12));
    }
    if (b.left < frame.right && b.right > frame.left) {
      if (b.bottom <= frame.top) room.top = Math.max(room.top, Math.min(frame.top, b.bottom + 12));
      if (b.top >= frame.bottom)
        room.bottom = Math.min(room.bottom, Math.max(frame.bottom, b.top - 12));
    }
  }
  return room;
}

export function compareCards(a: CanvasCard, b: CanvasCard, sort: CardSort, catalog: SortCatalog) {
  if (sort === 'amount') return b.amount - a.amount;
  const x = catalog[a.cardId],
    y = catalog[b.cardId];
  if (!x || !y) return Number(!x) - Number(!y);
  if (sort === 'aspect') return sortByAspectArrays(x.aspects, y.aspects);
  if (sort === 'cost') return (x.cost ?? Infinity) - (y.cost ?? Infinity);
  return x[sort].localeCompare(y[sort], 'en');
}

// Cards placed by hand rarely have perfectly aligned centers. Find rows
// from top to bottom before sorting within each row from left to right.
function readingOrder(cards: CanvasCard[]) {
  const rows: CanvasCard[][] = [];
  for (const card of cards.sort((a, b) => a.y - b.y)) {
    const row = rows[rows.length - 1];
    if (!row || card.y - row[0].y >= Math.min(card.h, row[0].h) / 2) rows.push([card]);
    else row.push(card);
  }
  return rows.flatMap(row => row.sort((a, b) => a.x - b.x));
}

export function cardSlots(page: CanvasPage, ids: string[], temporaryLayout?: Layout['layout']) {
  const selected = new Set(ids);
  const slots = page.objects.filter(
    (o): o is CanvasCard => o.kind === 'card' && selected.has(o.id),
  );
  const parent = page.groups.find(g => ids.every(id => g.members.includes(id)));
  const group = parent?.members.length === ids.length ? parent : undefined;
  const layout = group?.layout ?? temporaryLayout ?? parent?.layout ?? 'free';
  // Temporary layouts place cards in layer order. Otherwise follow the
  // folder (including fans and rings), or reading order for loose cards.
  if (layout === 'free') return { slots: readingOrder(slots), layout };
  if (parent && (group || !temporaryLayout)) {
    slots.sort((a, b) => parent.members.indexOf(a.id) - parent.members.indexOf(b.id));
    // Reflow only a contiguous run. Gaps with unselected cards in them
    // must keep their original positions.
    const first = parent.members.indexOf(slots[0]?.id);
    if (slots.some((o, i) => parent.members[first + i] !== o.id))
      return { slots, layout: undefined };
  }
  return { slots, layout };
}

// Sort once by filling the selected slots. A partial selection can span
// multiple folders, but it never changes membership or the other slots.
export function sortCards(
  page: CanvasPage,
  ids: string[],
  catalog: SortCatalog,
  sort: CardSort,
  temporaryLayout?: Layout['layout'],
): CanvasPage {
  const { slots, layout } = cardSlots(page, ids, temporaryLayout);
  if (slots.length < 2 || slots.length !== ids.length) return page;
  const selected = new Set(ids);
  const sorted = [...slots].sort((a, b) => compareCards(a, b, sort, catalog));
  const groups = page.groups.map(group => {
    const members = new Set(group.members);
    const order = sorted.filter(card => members.has(card.id));
    if (order.length < 2) return group;
    let i = 0;
    const next = group.members.map(id => (selected.has(id) ? order[i++].id : id));
    return next.every((id, i) => id === group.members[i]) ? group : { ...group, members: next };
  });
  if (sorted.every((card, i) => card === slots[i]) && groups.every((g, i) => page.groups[i] === g))
    return page;
  // Keep the layer of each slot, even if a card has been brought to front.
  // Rows and columns use variable-size slots. Preserve the outside edges
  // and gaps when a wider or taller card moves earlier in the sequence.
  const replacements = new Map<string, CanvasCard>();
  let offset = 0;
  slots.forEach((slot, i) => {
    const card = sorted[i];
    const delta = layout === 'row' ? card.w - slot.w : layout === 'column' ? card.h - slot.h : 0;
    const shift = offset + delta / 2;
    offset += delta;
    replacements.set(slot.id, {
      ...card,
      x: slot.x + (layout === 'row' ? shift : 0),
      y: slot.y + (layout === 'column' ? shift : 0),
      rotation: slot.rotation,
    });
  });
  const objects = page.objects.map(o => replacements.get(o.id) ?? o);
  return { ...page, objects, groups };
}

export function arrange(
  page: CanvasPage,
  ids: string[],
  options: Layout,
  frame?: Bounds,
): CanvasPage {
  const selected = page.objects.filter(
    (o): o is CanvasCard => o.kind === 'card' && ids.includes(o.id),
  );
  if (!selected.length || selected.length !== ids.length) return page;
  const group = page.groups.find(
    g => g.members.length === ids.length && g.members.every(id => ids.includes(id)),
  );
  // A temporary selection supplies its current slot order. The original
  // page used for sizing a layout preview may have different layer order.
  const byId = new Map(selected.map(o => [o.id, o]));
  const cards = (group?.members ?? ids).map(id => byId.get(id)!);
  const { layout, spread } = options;
  // Switching to manual placement should never move, rotate or restack the cards.
  if (layout === 'free') {
    if (!group || group.layout === 'free') return page;
    return { ...page, groups: page.groups.map(g => (g === group ? { ...g, layout } : g)) };
  }
  // Scale spacing with the cards so repeated fits never shrink the same layout.
  const gap = (options.gap * Math.max(...cards.map(o => Math.min(o.w, o.h)))) / 186;
  const n = cards.length;
  const columns = Math.ceil(Math.sqrt(n > 6 ? n * 1.8 : n));
  const maxW = Math.max(...cards.map(o => o.w)),
    maxH = Math.max(...cards.map(o => o.h));
  let offset = 0;
  const proposed = cards.map((o, i) => {
    if (layout === 'row') {
      const x = offset + o.w / 2;
      offset += o.w + gap;
      return { ...o, x, y: 0, rotation: 0 };
    }
    if (layout === 'column') {
      const y = offset + o.h / 2;
      offset += o.h + gap;
      return { ...o, x: 0, y, rotation: 0 };
    }
    if (layout === 'grid')
      return {
        ...o,
        x: (i % columns) * (maxW + gap),
        y: Math.floor(i / columns) * (maxH + gap),
        rotation: 0,
      };
    if (layout === 'spread' || layout === 'stack' || layout === 'cascade') {
      const step = i * (0.09 + 0.0085 * spread);
      return {
        ...o,
        x: layout === 'stack' ? 0 : step * maxW * (layout === 'cascade' ? 0.68 : 1),
        y: layout === 'spread' ? 0 : step * maxH * (layout === 'cascade' ? 0.48 : 0.62),
        rotation: 0,
      };
    }
    if (layout === 'ring') {
      const angle = (2 * Math.PI * i) / n;
      const radius = (0.55 + spread / 100) / (2 * Math.sin(Math.PI / Math.max(2, n)));
      return {
        ...o,
        x: Math.sin(angle) * radius * maxW * Math.SQRT2,
        y: -Math.cos(angle) * radius * maxH * Math.SQRT2,
        rotation: 0,
      };
    }
    const t = n === 1 ? 0 : (2 * i) / (n - 1) - 1;
    return {
      ...o,
      x: i * (maxW * (0.18 + spread / 160) + gap),
      y: (t * t * maxH * spread) / 200,
      rotation: t * spread * 0.45,
    };
  });
  const before = frame ?? bounds(page, ids),
    after = bounds({ ...page, objects: proposed }, ids);
  const headline = page.objects.find(o => o.kind === 'headline');
  const headlineHeight =
    headline &&
    headline.mode !== 'hidden' &&
    !centerOutsidePage(page, boundsOf(page, headline)) &&
    headline.y <= 180
      ? headline.y + headline.h / 2
      : 0;
  const header = (group?.header || group?.showTotal ? 80 : 0) + Math.min(230, headlineHeight);
  const w = after.right - after.left,
    h = after.bottom - after.top;
  // Keep the group's previous center when possible, even when adding cards.
  const cx = (before.left + before.right) / 2;
  const cy = (before.top + before.bottom) / 2;
  // Layouts on the pasteboard stay around the existing selection, including
  // when a card is transferred from a folder on the page.
  const room = centerOutsidePage(page, before)
    ? {
        left: cx - pageWidth / 2,
        right: cx + pageWidth / 2,
        top: cy - pageHeight / 2,
        bottom: cy + pageHeight / 2,
      }
    : layoutRoom(page, ids, before, header + 30);
  // A group laid over the headline or against the bleed can start outside
  // the usable region. Fall back to the full page on a blocked axis.
  if (room.right <= room.left) {
    room.left = 30;
    room.right = pageWidth - 30;
  }
  if (room.bottom <= room.top) {
    room.top = header + 30;
    room.bottom = pageHeight - 30;
  }
  const width = frame
    ? Math.min(
        room.right - room.left,
        Math.max(before.right - before.left, 2 * Math.min(cx - room.left, room.right - cx)),
      )
    : room.right - room.left;
  // Recover the original card size when a hand becomes smaller or changes
  // layout. Repeated transfers and slider adjustments should be reversible.
  const priorFit = group?.fitScale ?? 1;
  const scale = Math.min(1 / priorFit, width / w, (room.bottom - room.top) / h);
  const fitScale = clamp(priorFit * scale, 0.000001, 1);
  const x = clamp(cx, room.left + (w * scale) / 2, room.right - (w * scale) / 2);
  const y = clamp(cy, room.top + (h * scale) / 2, room.bottom - (h * scale) / 2);
  const placed = proposed.map(o => ({
    ...o,
    x: x + (o.x - (after.left + after.right) / 2) * scale,
    y: y + (o.y - (after.top + after.bottom) / 2) * scale,
    w: Math.max(1, o.w * scale),
    h: Math.max(1, o.h * scale),
  }));
  let index = 0;
  return {
    ...page,
    objects: page.objects.map(o => (ids.includes(o.id) ? placed[index++] : o)),
    groups: page.groups.map(g =>
      g === group
        ? { ...g, layout, fitScale, gap: options.gap, spread, members: cards.map(o => o.id) }
        : g,
    ),
  };
}
