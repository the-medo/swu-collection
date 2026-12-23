import type { CardList } from '../../lib/swu-resources/types.ts';
import type { CanvasPage, CanvasCard, CanvasObject, CanvasGroup } from '../types/canvas.ts';
import { pageWidth, pageHeight, pageSchema, canvasObjectLimit } from '../types/canvas.ts';
import {
  bounds,
  boundsOf,
  transform,
  detachMissingTargets,
  headerFrame,
  headerText,
  visible,
  type Point,
} from './geometry.ts';
import { copyObjects } from './copy.ts';

// MCP works on parsed drafts, while most editor operations reuse references.
// Validate the result so swaps, layout changes and full-page replacements
// cannot move or drop a locked object indirectly.
export function changesLockedObjects(before: CanvasPage, next: CanvasPage | undefined) {
  if (!before.objects.some(o => o.locked)) return false;
  if (!next) return true;
  const updated = new Map(next.objects.map(o => [o.id, o]));
  // When an unlocked target disappears, attached arrows stay in place.
  const expected = detachMissingTargets(before, before, next);
  return expected.objects.some(o => {
    if (!o.locked) return false;
    const item = updated.get(o.id);
    return item !== o && JSON.stringify(item) !== JSON.stringify(o);
  });
}

export function faceSize(card: CanvasCard, catalog: CardList) {
  const data = catalog[card.cardId],
    variant = data?.variants[card.variantId];
  const horizontal = variant?.[card.face]?.horizontal ?? data?.[card.face]?.horizontal ?? false;
  const small = Math.min(card.w, card.h),
    large = Math.max(card.w, card.h);
  return horizontal ? { w: large, h: small } : { w: small, h: large };
}

export function newCard(
  page: CanvasPage,
  cardId: string,
  variantId: string,
  catalog: CardList,
): CanvasCard {
  const card: CanvasCard = {
    kind: 'card',
    id: crypto.randomUUID(),
    cardId,
    variantId,
    x: pageWidth / 2,
    y: pageHeight / 2,
    w: 186,
    h: 259,
    rotation: 0,
    amount: 1,
    showAmount: true,
    face: 'front',
  };
  Object.assign(card, faceSize(card, catalog));
  const others = page.objects.filter(o => o.kind === 'card');
  for (const y of [480, 810]) {
    for (let x = 64 + card.w / 2; x <= pageWidth - card.w / 2; x += card.w + 24) {
      if (
        !others.some(
          o =>
            Math.abs(o.x - x) < (o.w + card.w) / 2 + 12 &&
            Math.abs(o.y - y) < (o.h + card.h) / 2 + 12,
        )
      )
        return { ...card, x, y };
    }
  }
  return {
    ...card,
    x: pageWidth / 2 + ((others.length % 10) - 5) * 32,
    y: pageHeight / 2 + ((others.length % 6) - 3) * 32,
  };
}

// Keep new text clear of existing artwork whenever there is room on the page.
export function newLabel(page: CanvasPage, kind: 'title' | 'text' | 'note') {
  const note = kind === 'note',
    title = kind === 'title';
  const shape = {
    id: crypto.randomUUID(),
    x: pageWidth / 2,
    y: pageHeight / 2,
    rotation: 0,
    kind,
    w: note ? 290 : 500,
    h: note ? 164 : 98,
    text: note ? 'Add a note' : title ? 'New title' : 'Add text',
    fontSize: note ? 28 : title ? 48 : 32,
    color: note ? '#ffe49e' : '#ffffff',
  };
  const occupied = page.objects.filter(visible).map(o => boundsOf(page, o));
  for (const y of [pageHeight / 2, 840, 312, 690, 930]) {
    for (const x of [pageWidth / 2, 1428, 492, pageWidth - shape.w / 2 - 48, shape.w / 2 + 48]) {
      if (
        occupied.every(
          b =>
            x + shape.w / 2 + 20 < b.left ||
            x - shape.w / 2 - 20 > b.right ||
            y + shape.h / 2 + 20 < b.top ||
            y - shape.h / 2 - 20 > b.bottom,
        )
      )
        return { ...shape, x, y };
    }
  }
  const offset = (page.objects.length % 5) * 24;
  return { ...shape, x: shape.x + offset, y: shape.y + offset };
}

export function newShape(kind: 'arrow' | 'highlight', x: number, y: number): CanvasObject {
  const base = { id: crypto.randomUUID(), x, y, rotation: 0 };
  if (kind === 'arrow')
    return {
      id: base.id,
      kind,
      color: '#ffca54',
      stroke: 9,
      start: { x: x - 130, y: y + 60 },
      end: { x: x + 130, y: y - 60 },
    };
  return { ...base, kind, w: 235, h: 310, color: '#ffca54' };
}

export function headerBox(page: CanvasPage, g: CanvasGroup) {
  const text = headerText(page, g);
  return {
    kind: 'title' as const,
    ...headerFrame(page, g, text),
    color: '#ffffff',
    text,
  };
}

export function removeObjects(page: CanvasPage, ids: string[]): CanvasPage {
  return detachMissingTargets(page, {
    ...page,
    objects: page.objects
      .filter(o => o.kind === 'headline' || !ids.includes(o.id))
      .map(o => {
        if (o.kind === 'headline' && ids.includes(o.id)) return { ...o, mode: 'hidden' };
        return o;
      }),
    groups: page.groups
      .map(g => ({ ...g, members: g.members.filter(m => !ids.includes(m)) }))
      .filter(g => g.members.length > 0),
  });
}

function asTitles(objects: CanvasObject[], title: string) {
  return objects.map((o): CanvasObject => {
    if (o.kind !== 'headline') return o;
    const { mode, ...text } = o;
    return { ...text, kind: 'title', text: mode === 'linked' ? title : o.text };
  });
}

export type CanvasSelection = Pick<CanvasPage, 'objects' | 'groups' | 'id'>;

export function copySelection(page: CanvasPage, ids: string[], title: string): CanvasSelection {
  const selection = detachMissingTargets(page, {
    ...page,
    objects: page.objects.filter(o => ids.includes(o.id)),
    groups: page.groups.filter(g => g.members.every(member => ids.includes(member))),
  });
  return { id: page.id, objects: asTitles(selection.objects, title), groups: selection.groups };
}

export function pasteSelection(
  page: CanvasPage,
  content: CanvasSelection,
  position?: Point,
  newId?: () => string,
) {
  if (page.objects.length + content.objects.length > canvasObjectLimit)
    throw Error('This selection exceeds the slide’s object limit.');
  const copy = copyObjects(
    { ...page, ...content },
    content.objects.map(o => o.id),
    newId,
  );
  const selected = copy.objects.map(o => o.id);
  const fragment = { ...page, ...copy };
  const b = bounds(fragment, selected);
  let shift = content.id === page.id ? 36 : 0;
  // Keep the original position on another slide. If another paste already
  // occupies it, stagger the whole selection without changing its layout.
  if (!position && copy.objects.length) {
    const first = copy.objects[0];
    const origin = boundsOf(fragment, first);
    const occupied = page.objects.filter(o => o.kind === first.kind).map(o => boundsOf(page, o));
    while (
      occupied.some(
        box =>
          Math.abs(box.left - origin.left - shift) < 0.01 &&
          Math.abs(box.top - origin.top - shift) < 0.01,
      )
    )
      shift += 36;
  }
  const offset = position
    ? { x: position.x - (b.left + b.right) / 2, y: position.y - (b.top + b.bottom) / 2 }
    : { x: shift, y: shift };
  const next = transform(
    {
      ...page,
      objects: [...page.objects, ...copy.objects],
      groups: [...page.groups, ...copy.groups],
    },
    selected,
    offset,
  );
  if (!pageSchema.safeParse(next).success) throw Error('These objects cannot be pasted here.');
  return { page: next, selected };
}

export function duplicateSelection(page: CanvasPage, ids: string[], title: string) {
  const copy = copyObjects(page, ids);
  const selected = copy.objects.map(o => o.id);
  const objects = asTitles(copy.objects, title);
  const next = {
    ...page,
    objects: [...page.objects, ...objects],
    groups: [...page.groups, ...copy.groups],
  };
  const b = bounds(next, selected);
  return {
    page: transform(next, selected, {
      x: b.right + 36 < pageWidth ? 36 : -36,
      y: b.bottom + 36 < pageHeight ? 36 : -36,
    }),
    selected,
  };
}
