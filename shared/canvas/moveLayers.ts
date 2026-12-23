import type { CanvasCard, CanvasPage } from '../types/canvas.ts';
import {
  bounds,
  boundsOf,
  centerOutsidePage,
  clamp,
  detachMissingTargets,
  scaleSelection,
  transform,
  visible,
} from './geometry.ts';
import { headerBox } from './editing.ts';
import { arrange } from './layout.ts';

export type LayerDrop = {
  // A folder's rows follow its layout order. Root rows run front to back.
  groupId?: string;
  anchorId?: string;
  after?: boolean;
};

function insert(order: string[], ids: string[], { anchorId, after }: LayerDrop) {
  const rest = order.filter(id => !ids.includes(id));
  const index = anchorId ? rest.indexOf(anchorId) : rest.length;
  if (index < 0) return;
  rest.splice(index + Number(!!after), 0, ...ids);
  return rest;
}

const equal = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

// Keep a detached card close to its old position without burying it in the
// reflowed hand. Try the edges of existing artwork, then the least covered
// position on a crowded page. Treat a multi-card drag as one block.
function placeOutside(page: CanvasPage, ids: string[]) {
  const original = bounds(page, ids);
  const offPage = centerOutsidePage(page, original);
  const fit = Math.min(
    1,
    (page.width - 60) / (original.right - original.left),
    (page.height - 60) / (original.bottom - original.top),
  );
  if (!offPage && fit < 1) page = scaleSelection(page, ids, fit);
  const box = bounds(page, ids);
  const w = box.right - box.left,
    h = box.bottom - box.top;
  const taken = [
    ...page.objects.filter(
      o => !ids.includes(o.id) && visible(o) && o.kind !== 'arrow' && o.kind !== 'highlight',
    ),
    ...page.groups.filter(g => g.header || g.showTotal).map(g => headerBox(page, g)),
  ].map(o => boundsOf(page, o));
  let best = { x: 0, y: 0, area: Infinity, distance: Infinity };
  function consider(left: number, top: number) {
    const x = offPage ? left : clamp(left, 30, page.width - 30 - w);
    const y = offPage ? top : clamp(top, 30, page.height - 30 - h);
    const distance = Math.hypot(x - box.left, y - box.top);
    if (best.area === 0 && distance >= best.distance) return;
    let area = 0;
    for (const b of taken) {
      area +=
        Math.max(0, Math.min(x + w, b.right + 8) - Math.max(x, b.left - 8)) *
        Math.max(0, Math.min(y + h, b.bottom + 8) - Math.max(y, b.top - 8));
      if (area > best.area) return;
    }
    if (area < best.area || distance < best.distance)
      best = { x: x - box.left, y: y - box.top, area, distance };
  }
  consider(box.left, box.top);
  for (const b of taken) {
    for (const x of [b.left - w - 12, b.right + 12, box.left])
      for (const y of [b.top - h - 12, b.bottom + 12, box.top]) consider(x, y);
  }
  return best.distance ? transform(page, ids, best) : page;
}

// A folder drag moves a whole layer block. Row drags move placements between
// folders without changing IDs, card details, or the targets of annotations.
export function moveLayers(page: CanvasPage, moving: string[], drop: LayerDrop): CanvasPage {
  const folder = moving.length === 1 && page.groups.find(g => g.id === moving[0]);
  const ids = folder ? folder.members : moving;
  const objects = new Map(page.objects.map(o => [o.id, o]));
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !objects.has(id)))
    return page;
  const target = page.groups.find(g => g.id === drop.groupId);
  if (drop.groupId && (!target || folder || ids.some(id => objects.get(id)?.kind !== 'card')))
    return page;

  const groups = page.groups.map(g => {
    if (folder) return g;
    const members =
      g === target ? insert(g.members, ids, drop) : g.members.filter(id => !ids.includes(id));
    if (!members || equal(g.members, members)) return g;
    return { ...g, members };
  });
  const changed = groups.filter((g, i) => g !== page.groups[i]);
  let order = page.objects.map(o => o.id);
  if (target) {
    const dest = changed.find(g => g.id === target.id);
    if (!dest) return page;
    const reference = objects.get(target.members[0]) as CanvasCard;
    // Keep existing layer slots and fit newcomers to the destination card size.
    const incoming = ids.filter(id => !target.members.includes(id));
    for (const id of incoming) {
      const o = objects.get(id) as CanvasCard;
      if (target.layout !== 'free') {
        const ratio = Math.min(reference.w, reference.h) / Math.min(o.w, o.h);
        objects.set(id, { ...o, w: Math.max(1, o.w * ratio), h: Math.max(1, o.h * ratio) });
      }
    }
    order = order.filter(id => !incoming.includes(id));
    const last = Math.max(...target.members.map(id => order.indexOf(id)));
    order.splice(last + 1, 0, ...incoming);
    let i = 0;
    order = order.map(id => (dest.members.includes(id) ? dest.members[i++] : id));
  } else {
    const front = order.slice().reverse();
    const block = front.filter(id => ids.includes(id));
    const anchor = page.groups.find(g => g.id === drop.anchorId);
    if (anchor && anchor.members.some(id => ids.includes(id))) return page;
    const anchors = front.filter(id => anchor?.members.includes(id));
    const anchorId = anchor
      ? drop.after
        ? anchors[anchors.length - 1]
        : anchors[0]
      : drop.anchorId;
    const result = anchorId
      ? insert(front, block, { ...drop, anchorId })
      : [...block, ...front.filter(id => !ids.includes(id))];
    if (!result || (!changed.length && equal(result, front))) return page;
    order = result.reverse();
    // Auto-fit and fan rotation belong to the folder, not the loose card.
    for (const id of ids) {
      const card = objects.get(id);
      const source = page.groups.find(g => g.members.includes(id));
      if (!source || folder || source.layout === 'free' || card?.kind !== 'card') continue;
      const scale = Math.min(
        1 / (source.fitScale ?? 1),
        (page.width - 60) / card.w,
        (page.height - 60) / card.h,
      );
      objects.set(id, {
        ...card,
        rotation: 0,
        w: Math.max(1, card.w * scale),
        h: Math.max(1, card.h * scale),
      });
    }
  }

  let next: CanvasPage = detachMissingTargets(page, {
    ...page,
    groups: groups.filter(g => g.members.length),
    objects: order.map(id => objects.get(id)!),
  });
  // Make space at the source before fitting the destination.
  for (const group of changed.sort(
    (a, b) => Number(a.id === target?.id) - Number(b.id === target?.id),
  )) {
    if (!group.members.length || group.layout === 'free') continue;
    const previous = page.groups.find(g => g.id === group.id)!;
    next = arrange(next, group.members, group, bounds(page, previous.members));
  }
  return !target && changed.length && ids.every(id => objects.get(id)?.kind === 'card')
    ? placeOutside(next, ids)
    : next;
}
