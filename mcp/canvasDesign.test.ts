import { expect, test } from 'bun:test';
import {
  blankCanvas,
  draftSchema,
  pageSchema,
  type CanvasCard,
  type CanvasPage,
} from '../shared/types/canvas.ts';
import { newLabel, headerBox } from '../shared/canvas/editing.ts';
import { boundsOf } from '../shared/canvas/geometry.ts';
import { copyPage } from '../shared/canvas/copy.ts';
import { canvasFromSections, rememberSource } from '../shared/canvas/import.ts';
import { cardList } from '../server/db/lists.ts';
import { editDraft, operations } from './canvasDraft.ts';
import { composition } from './canvasRender.ts';
import { matching } from './canvasDesign.ts';
import { reconcile } from './canvasSync.ts';

const guard = 'coruscant-guard',
  agent = 'agent-kallus--seeking-the-rebels',
  leader = 'ahsoka-tano--snips';
const sourceId = crypto.randomUUID();
function imported(ids = [guard, agent], amount = 1) {
  const page = canvasFromSections(
    'Test',
    [{ header: 'Main deck', entries: ids.map(cardId => ({ cardId, amount })) }],
    cardList,
  ).document.pages[0];
  rememberSource(page, {
    kind: 'deck',
    id: sourceId,
    group: 'none',
    sort: 'cost',
    copies: 'counts',
    include: [],
    totals: true,
  });
  return page;
}
function cards(page: CanvasPage) {
  return page.objects.filter((o): o is CanvasCard => o.kind === 'card');
}
function edit(page: CanvasPage, ...ops: object[]) {
  const draft = blankCanvas();
  draft.document.pages = [page];
  return draftSchema.parse(
    editDraft(
      draft,
      operations.parse(ops.map(op => ({ pageId: page.id, ...op }))),
      cardList,
      new Map(),
      'test',
    ),
  ).document.pages[0];
}
test('semantic filters target exact cards, headers and locked placements', () => {
  const page = imported();
  const a = cards(page).find(o => o.cardId === guard)!;
  const data = cardList[guard]!;
  const filter = {
    kind: 'card' as const,
    group: 'MAIN DECK',
    aspect: data.aspects[0],
    cost: { max: data.cost! },
    name: 'Coruscant',
  };
  expect(matching(page, filter, cardList, 'Test')).toEqual([a.id]);
  const moved = edit(page, { op: 'move', select: filter, dx: 40, dy: -10 });
  expect(moved.objects.find(o => o.id === a.id)).toMatchObject({ x: a.x + 40, y: a.y - 10 });
  expect(
    edit(page, { op: 'matchFont', select: { kind: 'header' }, fontSize: 31 }).groups[0]
      .headerFontSize,
  ).toBe(31);
  a.locked = true;
  expect(() => edit(page, { op: 'center', select: filter })).toThrow('Unlock');
  expect(() => edit(page, { op: 'move', ids: [a.id], select: filter, dx: 0, dy: 1 })).toThrow(
    'ids or',
  );
  expect(() => edit(page, { op: 'layout', select: { kind: 'note' }, layout: 'row' })).toThrow(
    'No objects',
  );
});
test('align and distribute use rotated edges and scale only intended objects', () => {
  const page = imported([guard, agent, leader]);
  const all = cards(page);
  all[0].rotation = 23;
  const ids = all.map(o => o.id);
  const placed = edit(
    page,
    { op: 'matchSize', ids, referenceId: all[1].id },
    { op: 'align', ids, edge: 'bottom' },
    { op: 'distribute', ids, axis: 'x', gap: 24 },
  );
  const boxes = cards(placed)
    .map(o => boundsOf(placed, o))
    .sort((a, b) => a.left - b.left);
  expect(boxes[0].bottom).toBeCloseTo(boxes[2].bottom);
  expect(boxes[1].left - boxes[0].right).toBeCloseTo(24);
  expect(boxes[2].left - boxes[1].right).toBeCloseTo(24);
  expect(placed.objects[0]).toEqual(page.objects[0]);
  const stamp = edit(page, { op: 'align', ids, relativeTo: 'page', edge: 'top' });
  expect(boundsOf(stamp, headerBox(stamp, stamp.groups[0])).top).toBeCloseTo(0);
});
test('fit and center include the header and respect padding on every edge', () => {
  const page = imported();
  const select = { kind: 'card' };
  const fitted = edit(page, {
    op: 'fit',
    select,
    rect: { x: 50, y: 110, width: 700, height: 315 },
    padding: 10,
  });
  const boxes = [...cards(fitted), headerBox(fitted, fitted.groups[0])].map(o =>
    boundsOf(fitted, o),
  );
  for (const b of boxes) {
    expect(b.top).toBeGreaterThanOrEqual(119.99);
    expect(b.bottom).toBeLessThanOrEqual(415.01);
    expect(b.left).toBeGreaterThanOrEqual(59.99);
    expect(b.right).toBeLessThanOrEqual(740.01);
  }
  const centered = edit(fitted, { op: 'center', select });
  const top = boundsOf(centered, headerBox(centered, centered.groups[0])).top;
  const bottom = Math.max(...cards(centered).map(c => boundsOf(centered, c).bottom));
  expect((top + bottom) / 2).toBeCloseTo(540);
  expect(() =>
    edit(page, { op: 'fit', select, rect: { x: 0, y: 0, width: 30, height: 30 } }),
  ).toThrow('too small');
});
test('design checks distinguish intentional overlaps, text compression and inconsistent sizing', () => {
  const page = imported();
  const [a, b] = cards(page);
  Object.assign(b, { x: a.x, y: a.y, w: a.w * 0.5, h: a.h * 0.5 });
  expect(composition(page).overlapCount).toBeGreaterThan(0);
  page.groups[0].layout = 'fan';
  const review = composition(page, [
    { id: page.objects[0].id, width: 2500, height: 60, size: 18, squeezed: true, contrast: 1.55 },
  ]);
  expect(review.intentionalOverlapCount).toBe(1);
  expect(review.issues.map(i => i.code)).toEqual(
    expect.arrayContaining(['cardSize', 'textFit', 'contrast']),
  );
});
test('sync keeps annotations, manual copies, arrows, independent placement and custom headers', () => {
  const page = imported([guard, agent]);
  const [a, b] = cards(page);
  const manual = { ...a, id: crypto.randomUUID(), amount: 8 };
  const note = newLabel(page, 'note');
  const arrow = {
    id: crypto.randomUUID(),
    kind: 'arrow' as const,
    stroke: 4,
    color: '#ffffff',
    start: { x: 0, y: 0, targetId: a.id },
    end: { x: 0, y: 0, targetId: b.id },
  };
  page.objects.push(manual, note, arrow);
  a.x = 122;
  a.rotation = 25;
  page.groups[0].header = 'Keep';
  const fresh = imported([a.cardId, leader], 3);
  const { page: next, changes } = reconcile(page, fresh, cardList);
  expect(pageSchema.safeParse(next).success).toBe(true);
  expect(next.groups[0].header).toBe('Keep');
  expect(next.objects.find(o => o.id === a.id)).toMatchObject({ amount: 3, x: 122, rotation: 25 });
  expect(next.objects.find(o => o.id === manual.id)).toEqual(manual);
  expect(next.objects.find(o => o.id === note.id)).toEqual(note);
  const connector = next.objects.find(o => o.id === arrow.id);
  expect(connector).toMatchObject({ start: arrow.start, end: { x: b.x, y: b.y } });
  expect(changes.added).toHaveLength(1);
  expect(changes.removed[0].id).toBe(b.id);
  expect(changes.counts).toHaveLength(1);
  const fork = copyPage(next);
  expect(fork.source?.sections[0].groupId).toBe(fork.groups[0].id);
  expect(fork.source?.sections[0].members.every(id => fork.groups[0].members.includes(id))).toBe(
    true,
  );
  expect(reconcile(fork, fresh, cardList).changes.added).toHaveLength(0);
  a.locked = true;
  expect(() => reconcile(page, fresh, cardList)).toThrow('Unlock');
});
test('sync tracks physical numbers, applies count settings and rejects misspelled mappings', () => {
  const page = imported([guard, guard]);
  const [a, b] = cards(page);
  a.cardPoolNumber = 1;
  b.cardPoolNumber = 2;
  const fresh = imported([guard]);
  cards(fresh)[0].cardPoolNumber = 2;
  fresh.source!.copies = 'hidden';
  fresh.source!.totals = false;
  fresh.groups[0].showTotal = false;
  cards(fresh)[0].showAmount = false;
  const update = reconcile(page, fresh, cardList);
  expect(cards(update.page)).toEqual([{ ...b, showAmount: false }]);
  expect(update.page.groups[0].showTotal).toBe(false);
  expect(update.changes.display).toHaveLength(2);
  expect(() =>
    reconcile(page, fresh, cardList, [{ groupId: page.groups[0].id, section: 'Typo' }]),
  ).toThrow('Main deck');
});

test('mapping an unlinked design preserves display preferences unless explicitly overridden', () => {
  const page = imported([guard]);
  delete page.source;
  const group = page.groups[0];
  group.showTotal = false;
  cards(page)[0].showAmount = false;
  const fresh = imported([guard]);
  const slots = [{ groupId: group.id, section: 'Main deck' }];
  const retained = reconcile(page, fresh, cardList, slots);
  expect(cards(retained.page)[0].showAmount).toBe(false);
  expect(retained.page.groups[0].showTotal).toBe(false);
  const explicit = reconcile(page, fresh, cardList, slots, { copies: 'counts', totals: true });
  expect(cards(explicit.page)[0].showAmount).toBe(true);
  expect(explicit.page.groups[0].showTotal).toBe(true);
  expect(explicit.changes.display).toHaveLength(2);
});

test('explicit template slots supersede inherited destinations and retain displaced IDs', () => {
  const page = canvasFromSections(
    'Test',
    [
      { header: 'Main deck', entries: [{ cardId: guard, amount: 1 }] },
      { header: 'Sideboard', entries: [{ cardId: agent, amount: 1 }] },
    ],
    cardList,
  ).document.pages[0];
  rememberSource(page, {
    kind: 'deck',
    id: sourceId,
    group: 'none',
    sort: 'cost',
    copies: 'counts',
    include: ['sideboard'],
    totals: true,
  });
  const a = page.groups.find(g => g.header === 'Main deck')!;
  const b = page.groups.find(g => g.header === 'Sideboard')!;
  const fresh = imported([guard]);
  const slots = [{ groupId: b.id, section: 'Main deck' }];
  for (const previous of [page, { ...page, groups: [b] }]) {
    const next = reconcile(previous, fresh, cardList, slots);
    expect(cards(next.page).map(c => c.cardId)).toEqual([guard]);
    expect(next.page.groups).toHaveLength(1);
    expect(next.page.groups[0].id).toBe(b.id);
    expect(next.page.groups[0].members).toEqual(a.members);
    expect(pageSchema.safeParse(next.page).success).toBe(true);
  }
  expect(() =>
    reconcile(page, fresh, cardList, [...slots, { groupId: a.id, section: 'MAIN DECK' }]),
  ).toThrow('only appear once');
});
