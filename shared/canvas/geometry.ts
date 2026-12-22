import type {
  CanvasBox,
  CanvasGroup,
  CanvasObject,
  CanvasPage,
  Endpoint,
} from '../types/canvas.ts';
import { arrowTargetIds, hasHeader, isArrowTarget, maxObjectSize } from '../types/canvas.ts';

export type Point = { x: number; y: number };
export type Bounds = { left: number; top: number; right: number; bottom: number };
// A slightly rotated or overhanging card still belongs to the page for layout.
export function centerOutsidePage(page: CanvasPage, b: Bounds) {
  const x = (b.left + b.right) / 2,
    y = (b.top + b.bottom) / 2;
  return x < 0 || y < 0 || x > page.width || y > page.height;
}
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
export const visible = (o: CanvasObject) => o.kind !== 'headline' || o.mode !== 'hidden';
const radians = (box: Pick<CanvasBox, 'rotation'>) => (box.rotation * Math.PI) / 180;
function rotate({ x, y }: Point, a: number) {
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}

export function headerText(page: CanvasPage, group: CanvasGroup) {
  if (group.header && !group.showTotal) return group.header;
  const total = page.objects.reduce(
    (sum, o) => (o.kind === 'card' && group.members.includes(o.id) ? sum + o.amount : sum),
    0,
  );
  return group.header
    ? group.header + ' (' + total + ')'
    : total + (total === 1 ? ' card' : ' cards');
}

// A narrow section still needs room for its entire label, including totals.
export function headerLabelWidth(label: string, fontSize: number) {
  return Math.max(128, label.length * fontSize * 0.7);
}

// A group header follows its members. Use the same frame for drawing,
// hit testing and resolving an attached arrow after a layout change.
export function headerFrame(page: CanvasPage, group: CanvasGroup, label?: string) {
  const b = bounds(page, group.members);
  const fontSize = group.headerFontSize ?? clamp((b.bottom - b.top) * 0.115, 16, 38);
  // A label and its optional total can be wider than a one-card row.
  // Reserve the same space for painting, editing and arrow attachments.
  const labelWidth = group.headerFontSize
    ? Math.min(page.width, headerLabelWidth(label ?? headerText(page, group), fontSize))
    : 0;
  return {
    id: group.id,
    x: (b.left + b.right) / 2,
    y: b.top - fontSize,
    w: clamp(Math.max(b.right - b.left, labelWidth), 128, maxObjectSize),
    h: fontSize * 1.6,
    rotation: 0,
    fontSize,
  };
}

export function arrowTarget(page: CanvasPage, id: string) {
  const object = page.objects.find(o => o.id === id);
  if (object && isArrowTarget(object)) return object;
  const group = page.groups.find(g => g.id === id);
  return group && hasHeader(group) ? headerFrame(page, group) : undefined;
}

export function endpoint(page: CanvasPage, p: Endpoint): Point {
  if (!p.targetId) return p;
  const box = arrowTarget(page, p.targetId);
  if (!box) return { x: p.x, y: p.y };
  const offset = rotate({ x: p.x * box.w, y: p.y * box.h }, radians(box));
  return { x: box.x + offset.x, y: box.y + offset.y };
}

function hit(
  box: CanvasBox | ReturnType<typeof headerFrame>,
  p: Point,
  tolerance = 0,
): Endpoint | undefined {
  const local = rotate({ x: p.x - box.x, y: p.y - box.y }, -radians(box));
  const dx = Math.abs(local.x) - box.w / 2,
    dy = Math.abs(local.y) - box.h / 2;
  // Only the stroke of a highlight captures the pointer. A card or label
  // inside the empty outline remains a target.
  if ('kind' in box && box.kind === 'highlight') {
    if (Math.abs(Math.max(dx, dy)) > Math.max(1.5, box.w * 0.013) + tolerance) return;
    if (dx > dy) local.x = ((local.x < 0 ? -1 : 1) * box.w) / 2;
    else local.y = ((local.y < 0 ? -1 : 1) * box.h) / 2;
  } else if (dx > 0 || dy > 0) return;
  return {
    targetId: box.id,
    x: clamp(local.x / box.w, -0.5, 0.5),
    y: clamp(local.y / box.h, -0.5, 0.5),
  };
}

export function anchor(page: CanvasPage, p: Point, outlineTolerance = 0): Endpoint {
  // Match the SVG paint order, with group headers above ordinary objects.
  for (let i = page.groups.length - 1; i >= 0; i--) {
    const group = page.groups[i];
    if (!hasHeader(group)) continue;
    const attached = hit(headerFrame(page, group), p);
    if (attached) return attached;
  }
  let nearby: Endpoint | undefined;
  for (let i = page.objects.length - 1; i >= 0; i--) {
    const object = page.objects[i];
    if (!isArrowTarget(object)) continue;
    const attached = hit(object, p);
    if (attached) return attached;
    // A close miss on a thin outline should never steal a direct hit.
    if (!nearby && object.kind === 'highlight' && outlineTolerance)
      nearby = hit(object, p, outlineTolerance);
  }
  return nearby ?? { x: p.x, y: p.y };
}

// Removing or hiding a target leaves its arrows at the last visible position.
export function detachMissingTargets(
  before: CanvasPage,
  after: CanvasPage,
  targetPage = after,
): CanvasPage {
  if (!after.objects.some(o => o.kind === 'arrow')) return after;
  const targets = arrowTargetIds(targetPage);
  const detach = (p: Endpoint) =>
    p.targetId && !targets.has(p.targetId) ? endpoint(before, p) : p;
  let changed = false;
  const objects = after.objects.map(o => {
    if (o.kind !== 'arrow') return o;
    const start = detach(o.start),
      end = detach(o.end);
    if (start === o.start && end === o.end) return o;
    changed = true;
    return { ...o, start, end };
  });
  return changed ? { ...after, objects } : after;
}

export function between(a: Point, b: Point): Bounds {
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y),
    bottom: Math.max(a.y, b.y),
  };
}

export function boundsOf(page: CanvasPage, o: CanvasObject): Bounds {
  if (o.kind === 'arrow') return between(endpoint(page, o.start), endpoint(page, o.end));
  const a = radians(o),
    cos = Math.abs(Math.cos(a)),
    sin = Math.abs(Math.sin(a));
  const dx = (cos * o.w + sin * o.h) / 2,
    dy = (sin * o.w + cos * o.h) / 2;
  return { left: o.x - dx, right: o.x + dx, top: o.y - dy, bottom: o.y + dy };
}

export function bounds(page: CanvasPage, ids: string[]): Bounds {
  const boxes = page.objects.filter(o => ids.includes(o.id)).map(o => boundsOf(page, o));
  if (!boxes.length) return { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    left: Math.min(...boxes.map(b => b.left)),
    right: Math.max(...boxes.map(b => b.right)),
    top: Math.min(...boxes.map(b => b.top)),
    bottom: Math.max(...boxes.map(b => b.bottom)),
  };
}

export function transform(
  page: CanvasPage,
  ids: string[],
  delta: Point,
  scale = 1,
  pivot: Point = { x: 0, y: 0 },
): CanvasPage {
  if (ids.length === 0) return page;
  // Only the size of an individual object is bounded. The distance between
  // selected objects may be arbitrarily larger than the page.
  const largest = Math.max(
    1,
    ...page.objects.map(o => (o.kind !== 'arrow' && ids.includes(o.id) ? Math.max(o.w, o.h) : 0)),
  );
  const k = clamp(scale, 0.01, Math.min(10, maxObjectSize / largest));
  const x = (value: number) => pivot.x + (value - pivot.x) * k;
  const y = (value: number) => pivot.y + (value - pivot.y) * k;
  const move = (p: Point) => ({ x: x(p.x) + delta.x, y: y(p.y) + delta.y });
  const moving = new Set(ids);
  for (const group of page.groups)
    if (group.members.every(id => moving.has(id))) moving.add(group.id);
  function moveEnd(p: Endpoint) {
    if (p.targetId && moving.has(p.targetId)) return p;
    const point = move(endpoint(page, p));
    return p.targetId ? anchor(page, point) : point;
  }
  return {
    ...page,
    // A manual resize sets a new preferred size for the next automatic layout.
    groups:
      k === 1
        ? page.groups
        : page.groups.map(g =>
            g.fitScale && g.members.some(id => ids.includes(id)) ? { ...g, fitScale: 1 } : g,
          ),
    objects: page.objects.map((o): CanvasObject => {
      if (!ids.includes(o.id)) return o;
      if (o.kind === 'arrow')
        return {
          ...o,
          start: moveEnd(o.start),
          end: moveEnd(o.end),
          stroke: clamp(o.stroke * k, 1, 180),
        };
      return {
        ...o,
        ...move(o),
        w: clamp(o.w * k, 1, maxObjectSize),
        h: clamp(o.h * k, 1, maxObjectSize),
        ...('fontSize' in o ? { fontSize: clamp(o.fontSize * k, 1, 1200) } : {}),
      };
    }),
  };
}

export function scaleSelection(page: CanvasPage, ids: string[], factor: number) {
  const b = bounds(page, ids);
  return transform(page, ids, { x: 0, y: 0 }, factor, {
    x: (b.left + b.right) / 2,
    y: (b.top + b.bottom) / 2,
  });
}

export type Edge = 'n' | 's' | 'e' | 'w';
// Project the pointer onto the shape's own axis. Moving the center by
// half the change keeps the opposite edge fixed even after rotation.
export function resizeEdge(page: CanvasPage, id: string, edge: Edge, delta: Point): CanvasPage {
  const o = page.objects.find(item => item.id === id);
  if (!o || o.kind === 'arrow' || o.kind === 'card') return page;
  const horizontal = edge === 'e' || edge === 'w';
  const sign = edge === 'n' || edge === 'w' ? -1 : 1;
  const axis = rotate(horizontal ? { x: sign, y: 0 } : { x: 0, y: sign }, radians(o));
  const size = horizontal ? o.w : o.h;
  const growth = maxObjectSize - size;
  const change = clamp(delta.x * axis.x + delta.y * axis.y, Math.min(8, size) - size, growth);
  if (Math.abs(change) < 1e-8) return page;
  const resized = {
    ...o,
    x: o.x + (axis.x * change) / 2,
    y: o.y + (axis.y * change) / 2,
    w: horizontal ? size + change : o.w,
    h: horizontal ? o.h : size + change,
  };
  return { ...page, objects: page.objects.map(item => (item === o ? resized : item)) };
}

export function expandGroups(page: CanvasPage, ids: string[]) {
  const set = new Set(ids);
  for (const group of page.groups)
    if (group.members.some(id => set.has(id))) group.members.forEach(id => set.add(id));
  return [...set];
}

// A card contributes only its own ID. Folder rows and headers explicitly
// supply all the member IDs when the user targets the whole group.
export function toggleSelection(selected: string[], ids: string[]) {
  return ids.every(id => selected.includes(id))
    ? selected.filter(id => !ids.includes(id))
    : [...new Set([...selected, ...ids])];
}

export function marqueeSelection(page: CanvasPage, box: Bounds, previous: string[] = []) {
  const selected = new Set(previous);
  const cx = (box.left + box.right) / 2,
    cy = (box.top + box.bottom) / 2;
  const w = (box.right - box.left) / 2,
    h = (box.bottom - box.top) / 2;
  for (const o of page.objects) {
    if (!visible(o)) continue;
    const b = boundsOf(page, o);
    if (b.right < box.left || b.left > box.right || b.bottom < box.top || b.top > box.bottom)
      continue;
    // Test the object's own axes too. The empty corners of a fanned card
    // and the empty area beside a diagonal arrow aren't part of the art.
    if (o.kind === 'arrow') {
      const a = endpoint(page, o.start),
        end = endpoint(page, o.end);
      const dx = end.x - a.x,
        dy = end.y - a.y;
      if (Math.abs((cx - a.x) * dy - (cy - a.y) * dx) > w * Math.abs(dy) + h * Math.abs(dx))
        continue;
    } else {
      const angle = radians(o);
      const local = rotate({ x: cx - o.x, y: cy - o.y }, -angle);
      const cos = Math.abs(Math.cos(angle)),
        sin = Math.abs(Math.sin(angle));
      const rx = w * cos + h * sin,
        ry = h * cos + w * sin;
      if (Math.abs(local.x) > o.w / 2 + rx || Math.abs(local.y) > o.h / 2 + ry) continue;
      if (
        o.kind === 'highlight' &&
        Math.abs(local.x) + rx < o.w / 2 &&
        Math.abs(local.y) + ry < o.h / 2
      )
        continue;
    }
    selected.add(o.id);
  }
  return [...selected];
}
