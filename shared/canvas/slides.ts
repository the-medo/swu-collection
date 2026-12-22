import {
  blankCanvas,
  pageHeight,
  pageWidth,
  type CanvasPage,
  type CanvasObject,
  type Endpoint,
} from '../types/canvas.ts';
import { bounds, endpoint } from './geometry.ts';
import { viewArea, type ViewArea } from './view.ts';

export const slideGap = 64;
export const slideStep = pageHeight + slideGap;

export function newSlide(after: CanvasPage): CanvasPage {
  const fresh = blankCanvas().document.pages[0];
  const headline = fresh.objects[0];
  if (headline.kind === 'headline') headline.mode = 'hidden';
  return { ...fresh, background: { ...after.background, aspects: [...after.background.aspects] } };
}

export function stackArea(pages: CanvasPage[]): ViewArea {
  const areas = pages.map((page, i) => {
    const area = viewArea(page, 'everything');
    return { ...area, y: area.y + i * slideStep };
  });
  const x = Math.min(...areas.map(a => a.x));
  const y = Math.min(...areas.map(a => a.y));
  return {
    x,
    y,
    width: Math.max(...areas.map(a => a.x + a.width)) - x,
    height: Math.max(...areas.map(a => a.y + a.height)) - y,
  };
}

export function slideAt(x: number, y: number, count: number) {
  const index = Math.floor(y / slideStep);
  if (index < 0 || index >= count || x < 0 || x > pageWidth || y - index * slideStep > pageHeight)
    return -1;
  return index;
}

// A drag transfers the whole selection when its center lands inside another
// frame. Keep groups and local anchors intact. An arrow left behind becomes
// detached at the point it occupied before the move.
export function transferSlide(
  pages: CanvasPage[],
  moved: CanvasPage,
  ids: string[],
  title: string,
) {
  if (pages.length < 2 || !ids.length) return;
  const from = pages.findIndex(p => p.id === moved.id);
  if (from < 0) return;
  const b = bounds(moved, ids);
  const to = slideAt(
    (b.left + b.right) / 2,
    from * slideStep + (b.top + b.bottom) / 2,
    pages.length,
  );
  if (to < 0 || to === from) return;
  const selected = new Set(ids);
  const groups = moved.groups.filter(g => g.members.every(id => selected.has(id)));
  for (const group of groups) selected.add(group.id);
  const shift = (from - to) * slideStep;
  const detach = (p: Endpoint) =>
    p.targetId && selected.has(p.targetId) ? endpoint(pages[from], p) : p;
  const relocate = (p: Endpoint) => {
    if (p.targetId && selected.has(p.targetId)) return p;
    const { x, y } = endpoint(moved, p);
    return { x, y: y + shift };
  };
  const incoming: CanvasObject[] = [];
  const remaining: CanvasObject[] = [];
  for (const o of moved.objects) {
    if (!selected.has(o.id)) {
      remaining.push(o.kind === 'arrow' ? { ...o, start: detach(o.start), end: detach(o.end) } : o);
    } else if (o.kind === 'arrow') {
      incoming.push({ ...o, start: relocate(o.start), end: relocate(o.end) });
    } else if (o.kind === 'headline') {
      // The destination already owns a headline. Retain the moved object's
      // identity as a title and give the source a new, hidden headline.
      const { mode, ...box } = o;
      incoming.push({
        ...box,
        kind: 'title',
        y: o.y + shift,
        text: mode === 'linked' ? title : o.text,
      });
      remaining.push(newSlide(moved).objects[0]);
    } else incoming.push({ ...o, y: o.y + shift });
  }
  if (!incoming.length) return;
  const source = {
    ...moved,
    objects: remaining,
    groups: moved.groups
      .map(g => ({ ...g, members: g.members.filter(id => !selected.has(id)) }))
      .filter(g => g.members.length),
  };
  const target = {
    ...pages[to],
    objects: [...pages[to].objects, ...incoming],
    groups: [...pages[to].groups, ...groups],
  };
  return {
    pages: pages.map((p, i) => (i === from ? source : i === to ? target : p)),
    to,
    ids: incoming.map(o => o.id),
  };
}
