import { expect, test } from 'bun:test';
import {
  blankCanvas,
  defaultLayout,
  draftSchema,
  type CanvasDraft,
} from '../shared/types/canvas.ts';
import { cardList } from '../server/db/lists.ts';
import { newCard } from '../shared/canvas/editing.ts';
import { editDraft, operations, type Sources } from './canvasDraft.ts';
import { composition, renderPages } from './canvasRender.ts';
import { compare } from './canvasStore.ts';

function edit(draft: CanvasDraft, edits: unknown, sources: Sources = new Map(), seed = 'canvas:1') {
  return draftSchema.parse(editDraft(draft, operations.parse(edits), cardList, sources, seed));
}
function fixture() {
  const draft = blankCanvas();
  const page = draft.document.pages[0];
  const cardId = 'ahsoka-tano--snips';
  const printings = Object.keys(cardList[cardId]!.variants);
  const cards = [1, 3, 7].map(amount => {
    const card = { ...newCard(page, cardId, printings[0], cardList), amount };
    page.objects.push(card);
    return card;
  });
  const group = {
    ...defaultLayout,
    id: crypto.randomUUID(),
    header: 'Resources',
    showTotal: false,
    members: cards.map(c => c.id),
  };
  page.groups.push(group);
  return { draft, page, group, cards, pageId: page.id, printings };
}
test('batch moves, scales, flips and changes the exact placement without changing another copy', () => {
  const {
    draft,
    pageId,
    cards: [a, b],
    printings,
  } = fixture();
  const s = { pageId, ids: [a.id] };
  const next = edit(draft, [
    { ...s, op: 'move', dx: -450, dy: 75 },
    { ...s, op: 'resize', factor: 1.5 },
    { ...s, op: 'flip' },
    { ...s, op: 'rotate', degrees: 20 },
    { ...s, op: 'changeVariant', variantId: printings[1] },
    { ...s, op: 'setCount', amount: 5, showAmount: false },
  ]);
  const page = next.document.pages[0];
  expect(page.objects[1]).toMatchObject({
    id: a.id,
    x: a.x - 450,
    y: a.y + 75,
    rotation: 20,
    face: 'back',
    variantId: printings[1],
    amount: 5,
    showAmount: false,
  });
  expect(page.objects[2]).toEqual(b);
  expect(composition(page).outside).toContain(a.id);
  expect(a.amount).toBe(1);
  expect(() => edit(draft, [{ ...s, op: 'changeVariant', variantId: 'unknown' }])).toThrow(
    'printing',
  );
  expect(() => edit(draft, [{ ...s, op: 'setCount' }])).toThrow('amount');
});
test('lock applies per operation and replacement cannot bypass it', () => {
  const {
    draft,
    page,
    cards: [a],
    pageId,
  } = fixture();
  const selection = { pageId, ids: [a.id] };
  a.locked = true;
  const move = { op: 'move', ...selection, dx: 1, dy: 2 };
  expect(() => edit(draft, [move, { op: 'unlock', ...selection }])).toThrow('Unlock');
  expect(() =>
    edit(draft, [
      {
        op: 'putPage',
        page: { ...page, objects: page.objects.map(o => ({ ...o, locked: false })) },
      },
    ]),
  ).toThrow('Unlock');
  expect(() => edit(draft, [{ op: 'removePage', pageId }])).toThrow('Unlock');
  const next = edit(draft, [
    { op: 'unlock', ...selection },
    move,
    { op: 'lock', ...selection },
    { op: 'lock', ...selection },
  ]);
  expect(next.document.pages[0].objects[1]).toMatchObject({ x: a.x + 1, locked: true });
});
test('temporary selection across folders leaves unselected placements and membership alone', () => {
  const {
    draft,
    page,
    pageId,
    group,
    cards: [a, b, c],
  } = fixture();
  group.members = [a.id, b.id];
  page.groups.push({ ...group, id: crypto.randomUUID(), members: [c.id] });
  const ids = [a.id, c.id];
  const arranged = edit(draft, [{ op: 'layout', pageId, ids, layout: 'column', gap: 12 }]);
  const next = edit(arranged, [{ op: 'sort', pageId, ids, by: 'amount', layout: 'column' }])
    .document.pages[0];
  expect(next.groups).toEqual(page.groups);
  expect(next.objects.find(o => o.id === b.id)).toEqual(b);
  expect(next.objects[1]).toMatchObject({ id: c.id });
  expect(next.objects[3]).toMatchObject({ id: a.id });
  expect(
    edit(draft, [{ op: 'layout', pageId, id: group.id, layout: 'fan' }]).document.pages[0].groups[0]
      .layout,
  ).toBe('fan');
  expect(() => edit(draft, [{ op: 'sort', pageId, ids: [b.id, b.id], by: 'name' }])).toThrow(
    'distinct',
  );
});
test('duplicate and cross-canvas paste remap connectors, folders and physical placements deterministically', () => {
  const { draft, page, pageId, cards, group } = fixture();
  cards[0].cardPoolNumber = 48;
  page.objects.push({
    kind: 'arrow',
    id: crypto.randomUUID(),
    stroke: 5,
    color: '#ff0000',
    start: { x: 0, y: 0, targetId: group.id },
    end: { x: 0, y: 0, targetId: cards[0].id },
  });
  const ids = page.objects.slice(1).map(o => o.id);
  const duplicate = [{ op: 'duplicate', ids, pageId }];
  const next = edit(draft, duplicate);
  expect(edit(draft, duplicate)).toEqual(next);
  expect(edit(next, duplicate, new Map(), 'canvas:2').document.pages[0].groups).toHaveLength(3);
  const dest = blankCanvas(),
    sourceCanvasId = crypto.randomUUID();
  const copy = edit(
    dest,
    [
      {
        op: 'copyFromCanvas',
        sourceCanvasId,
        sourceRevision: 1,
        sourcePageId: pageId,
        ids,
        pageId: dest.document.pages[0].id,
        position: { x: 960, y: 600 },
      },
    ],
    new Map([[sourceCanvasId, draft]]),
  );
  const pasted = copy.document.pages[0];
  expect(pasted.groups[0].id).not.toBe(group.id);
  expect(pasted.objects[1]).toMatchObject({ cardPoolNumber: 48 });
  expect(pasted.objects.at(-1)).toMatchObject({
    start: { targetId: pasted.groups[0].id },
    end: { targetId: pasted.objects[1].id },
  });
  expect(pasted.groups[0].members).toEqual(
    pasted.objects.filter(o => o.kind === 'card').map(o => o.id),
  );
});
test('slide order, layer order, comparison and rendering respect visible pages', () => {
  const {
    draft,
    pageId,
    cards: [a, b, c],
  } = fixture();
  const next = edit(draft, [
    { op: 'duplicatePage', pageId },
    { op: 'reorderPage', pageId, index: 1 },
    { op: 'reorderLayers', pageId, ids: [a.id, b.id], index: 2 },
  ]);
  expect(next.document.pages[1].objects.slice(1).map(o => o.id)).toEqual([c.id, a.id, b.id]);
  expect(compare(draft, next).contents[0].objects.reordered).toBe(true);
  expect(renderPages(next, { scope: 'presentation' })).toHaveLength(2);
  next.document.type = 'classic';
  expect(renderPages(next, { scope: 'everything' })).toHaveLength(1);
  expect(() => renderPages(next, { scope: 'page', pageId })).toThrow('hidden');
  expect(() => renderPages(next, { scope: 'presentation' })).toThrow('Presentation');
});

test('new cards and notes use editor defaults with optional explicit IDs for later operations', () => {
  const draft = blankCanvas();
  const pageId = draft.document.pages[0].id,
    id = crypto.randomUUID();
  const actions = [
    { op: 'addCard', pageId, id, cardId: 'ahsoka-tano--snips', amount: 3 },
    { op: 'flip', pageId, ids: [id] },
    { op: 'addText', pageId, kind: 'note', text: 'My note', position: { x: 1200, y: 300 } },
  ];
  const next = edit(draft, actions);
  expect(next.document.pages[0].objects[1]).toMatchObject({ id, amount: 3, face: 'back' });
  expect(next.document.pages[0].objects[2]).toMatchObject({
    kind: 'note',
    text: 'My note',
    x: 1200,
    y: 300,
  });
  expect(edit(draft, actions)).toEqual(next);
});
