import type { CanvasPage, CanvasObject, Endpoint } from '../types/canvas.ts';

// Remap members and connectors together. A partial selection keeps external targets.
export function copyObjects(
  page: CanvasPage,
  ids: string[],
  newId: () => string = () => crypto.randomUUID(),
) {
  const selected = page.objects.filter(o => ids.includes(o.id));
  const remap = new Map(selected.map(o => [o.id, newId()]));
  const groups = page.groups
    .filter(g => g.members.every(m => remap.has(m)))
    .map(g => {
      const id = newId();
      remap.set(g.id, id);
      return { ...g, id, members: g.members.map(m => remap.get(m)!) };
    });
  const mapEnd = (p: Endpoint) =>
    p.targetId ? { ...p, targetId: remap.get(p.targetId) ?? p.targetId } : p;
  const objects = selected.map((o): CanvasObject => {
    const id = remap.get(o.id)!;
    return o.kind === 'arrow'
      ? { ...o, id, start: mapEnd(o.start), end: mapEnd(o.end) }
      : { ...o, id };
  });
  return { objects, groups };
}

export function copyPage(page: CanvasPage): CanvasPage {
  return copyPageWithIds(page, () => crypto.randomUUID());
}

export function copyPageWithIds(page: CanvasPage, newId: () => string): CanvasPage {
  const id = newId();
  const copy = copyObjects(
    page,
    page.objects.map(o => o.id),
    newId,
  );
  const remap = new Map([
    ...page.objects.map((o, i) => [o.id, copy.objects[i].id] as const),
    ...page.groups.map((g, i) => [g.id, copy.groups[i].id] as const),
  ]);
  const source = page.source && {
    ...page.source,
    sections: page.source.sections.map(s => ({
      ...s,
      groupId: remap.get(s.groupId) ?? newId(),
      members: s.members.flatMap(m => (remap.has(m) ? [remap.get(m)!] : [])),
    })),
  };
  return { ...page, id, ...copy, ...(source ? { source } : {}) };
}
