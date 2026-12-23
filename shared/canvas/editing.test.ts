import { expect, test } from 'bun:test';
import {
  blankCanvas,
  canvasLayouts,
  defaultLayout,
  draftSchema,
  type CanvasPage,
} from '../types/canvas.ts';
import {
  anchor,
  bounds,
  detachMissingTargets,
  endpoint,
  marqueeSelection,
  resizeEdge,
  scaleSelection,
  toggleSelection,
  transform,
} from './geometry.ts';
import {
  newCard,
  newLabel,
  newShape,
  duplicateSelection,
  copySelection,
  pasteSelection,
  headerBox,
  removeObjects,
} from './editing.ts';
import { moveLayers } from './moveLayers.ts';
import { arrange, cardSlots, sortCards } from './layout.ts';
import { copyPage } from './copy.ts';
import { newSlide, slideStep, stackArea, transferSlide } from './slides.ts';
import { viewArea } from './view.ts';
import { SwuAspect } from '../../types/enums.ts';

function fixture() {
  const page = blankCanvas().document.pages[0];
  const cards = Array.from({ length: 6 }, () => {
    const card = newCard(page, 'repeated', 'printing', {});
    page.objects.push(card);
    return card;
  });
  const ids = cards.map(c => c.id);
  page.groups.push({
    ...defaultLayout,
    id: crypto.randomUUID(),
    members: ids,
    header: 'Keep',
    showTotal: true,
  });
  const arrow = {
    kind: 'arrow' as const,
    id: crypto.randomUUID(),
    start: { x: 12, y: 12 },
    end: anchor(page, cards[0]),
    color: '#ffcc44',
    stroke: 8,
  };
  page.objects.push(arrow);
  return { page, cards, ids, arrow };
}
function valid(page: CanvasPage) {
  const draft = blankCanvas();
  draft.document.pages[0] = page;
  return draftSchema.safeParse(JSON.parse(JSON.stringify(draft))).success;
}
test('both ends attach in local coordinates to visible lettering, notes and highlight strokes', () => {
  const { page, arrow } = fixture();
  const headline = page.objects[0];
  if (headline.kind !== 'headline') throw Error('Expected headline');
  for (const kind of ['title', 'text', 'note'] as const) {
    const label = { ...newLabel(page, kind), x: 800, y: 900, rotation: 90 };
    page.objects.push(label);
    const start = anchor(page, headline);
    const end = anchor(page, { x: 800, y: 900 + label.w / 4 });
    expect(start.targetId).toBe(headline.id);
    expect(end.targetId).toBe(label.id);
    expect(end.x).toBeCloseTo(0.25);
    Object.assign(arrow, { start, end });
    expect(valid(page)).toBe(true);
    const moved = transform(page, [label.id], { x: 41, y: -50 });
    expect(endpoint(moved, end)).toEqual({ x: 841, y: 850 + label.w / 4 });
    const resized = resizeEdge(page, label.id, 'e', { x: 0, y: 80 });
    expect(endpoint(resized, end).y).toBeCloseTo(900 + label.w / 4 + 60);
    const removed = removeObjects(page, [label.id, headline.id]);
    const detached = removed.objects.find(o => o.kind === 'arrow')!;
    expect(detached.start).toEqual({ x: headline.x, y: headline.y });
    expect(detached.end).toEqual(endpoint(page, end));
    expect(anchor(removed, headline).targetId).toBeUndefined();
    expect(valid(removed)).toBe(true);
  }
  const outline = newShape('highlight', 800, 900);
  if (outline.kind !== 'highlight') throw Error('Expected outline');
  page.objects.push(outline);
  expect(anchor(page, outline).targetId).toBe(arrow.end.targetId);
  const stroke = anchor(page, { x: outline.x + outline.w / 2 + 1, y: outline.y });
  expect(stroke).toEqual({ targetId: outline.id, x: 0.5, y: 0 });
  const nearby = { x: outline.x + outline.w / 2 + 20, y: outline.y };
  expect(anchor(page, nearby).targetId).toBeUndefined();
  expect(anchor(page, nearby, 32)).toEqual(stroke);
  expect(anchor(page, { x: outline.x + outline.w / 2 - 40, y: outline.y }, 42).targetId).toBe(
    arrow.end.targetId,
  );
  arrow.end = stroke;
  expect(valid(page)).toBe(true);
  arrow.end = { targetId: arrow.id, x: 0, y: 0 };
  expect(valid(page)).toBe(false);
  headline.mode = 'hidden';
  arrow.end = { targetId: headline.id, x: 0, y: 0 };
  expect(valid(page)).toBe(false);
});

test('header anchors follow layouts, whole selections, copies and slide transfers', () => {
  const { page, ids, arrow } = fixture();
  const group = page.groups[0];
  const header = headerBox(page, group);
  arrow.end = anchor(page, header);
  expect(arrow.end).toEqual({ targetId: group.id, x: 0, y: 0 });
  const fan = arrange(page, ids, { ...defaultLayout, layout: 'fan' });
  const after = headerBox(fan, fan.groups[0]);
  expect(endpoint(fan, arrow.end)).toEqual({ x: after.x, y: after.y });
  const selection = [...ids, arrow.id];
  for (const copied of [copyPage(page), duplicateSelection(page, selection, 'Title').page]) {
    const lastGroup = copied.groups[copied.groups.length - 1];
    const arrows = copied.objects.filter(o => o.kind === 'arrow');
    expect(lastGroup.id).not.toBe(group.id);
    expect(arrows[arrows.length - 1].end.targetId).toBe(lastGroup.id);
    expect(valid(copied)).toBe(true);
  }
  for (const moving of [ids, selection]) {
    const transfer = transferSlide(
      [page, newSlide(page)],
      transform(page, moving, { x: 0, y: slideStep }),
      moving,
      'Title',
    )!;
    const together = moving.includes(arrow.id);
    const result = transfer.pages[Number(together)].objects.find(o => o.kind === 'arrow')!;
    expect(result.end).toEqual(together ? arrow.end : endpoint(page, arrow.end));
    expect(transfer.pages.every(valid)).toBe(true);
  }
});

test('hiding a header or emptying a group detaches arrows, ungrouping keeps the title linked', () => {
  const { page, ids, arrow } = fixture();
  const group = page.groups[0];
  const header = headerBox(page, group);
  arrow.end = anchor(page, header);
  const hidden = { ...page, groups: [{ ...group, header: '', showTotal: false }] };
  expect(valid(hidden)).toBe(false);
  expect(anchor(hidden, header).targetId).toBeUndefined();
  for (const next of [
    detachMissingTargets(page, hidden),
    moveLayers(page, ids, {}),
    removeObjects(page, ids),
  ]) {
    expect(next.objects.find(o => o.kind === 'arrow')!.end).toEqual({ x: header.x, y: header.y });
    expect(valid(next)).toBe(true);
  }
  const ungrouped = { ...page, groups: [], objects: [...page.objects, header] };
  expect(endpoint(ungrouped, arrow.end)).toEqual({ x: header.x, y: header.y });
  expect(valid(ungrouped)).toBe(true);
});

test('slides preserve local references and reject duplicate identities, cross-slide anchors and empty stacks', () => {
  const { page, arrow } = fixture();
  const copy = copyPage(page);
  const draft = blankCanvas();
  draft.document.pages = [page, copy];
  expect(draftSchema.parse(draft)).toEqual(draft);
  expect(stackArea([page, copy]).height).toBe(slideStep + page.height + 36);
  const copiedArrow = copy.objects.find(o => o.kind === 'arrow')!;
  expect(copiedArrow.end.targetId).toBe(copy.groups[0].members[0]);
  copiedArrow.end = arrow.end;
  expect(draftSchema.safeParse(draft).success).toBe(false);
  draft.document.pages = [page, page];
  expect(draftSchema.safeParse(draft).success).toBe(false);
  draft.document.pages = [];
  expect(draftSchema.safeParse(draft).success).toBe(false);
});
test('dragging a group between slides preserves placements and detaches only arrows left behind', () => {
  const { page, ids, arrow } = fixture();
  const target = newSlide(page);
  const before = endpoint(page, arrow.end);
  const moving = transform(page, ids, { x: 0, y: slideStep });
  const crossed = transferSlide([page, target], moving, ids, 'Example')!;
  expect(crossed.to).toBe(1);
  expect(crossed.pages[1].groups[0]).toEqual(page.groups[0]);
  expect(crossed.pages[0].objects.find(o => o.kind === 'arrow')?.end).toEqual(before);
  expect(crossed.pages.every(valid)).toBe(true);
  const together = [...ids, arrow.id];
  const both = transferSlide(
    [page, target],
    transform(page, together, { x: 0, y: slideStep }),
    together,
    'Example',
  )!;
  expect(both.pages[1].objects.find(o => o.kind === 'arrow')?.end.targetId).toBe(ids[0]);
  expect(both.pages.every(valid)).toBe(true);
  expect(
    transferSlide([page, target], transform(page, ids, { x: -3000, y: slideStep }), ids, 'Example'),
  ).toBeUndefined();
});
test('distinct placements, group and anchor IDs survive layout and round trip', () => {
  const { page, ids, arrow } = fixture();
  expect(arrow.end.targetId).toBe(ids[0]);
  for (const layout of canvasLayouts) {
    const next = arrange(page, ids, { ...defaultLayout, layout });
    expect(valid(next)).toBe(true);
    expect(next.groups[0].members).toEqual(ids);
    const target = next.objects.find(o => o.id === ids[0])!;
    expect(endpoint(next, arrow.end)).toMatchObject({
      x: 'x' in target ? target.x : 0,
      y: 'y' in target ? target.y : 0,
    });
    const b = bounds(next, ids);
    expect(b.left).toBeGreaterThan(0);
    expect(b.right).toBeLessThan(page.width);
    expect(b.bottom).toBeLessThan(page.height);
  }
});
function splitHand() {
  const { page, ids, cards, arrow } = fixture();
  const keep = { ...page.groups[0], members: ids.slice(0, 4), layout: 'fan' as const };
  const resources = {
    ...keep,
    id: crypto.randomUUID(),
    header: 'Resources',
    members: ids.slice(4),
    layout: 'row' as const,
  };
  page.groups = [keep, resources];
  for (const [i, card] of cards.entries())
    Object.assign(card, { x: i < 4 ? 400 + i * 150 : 1200 + (i - 4) * 210, y: 450 });
  Object.assign(cards[0], { amount: 3, showAmount: false, variantId: 'alternate' });
  return { page, ids, cards, arrow, keep, resources };
}

test('moving to a group reflows both around their old centers without losing IDs or counts', () => {
  const { page, ids, arrow, keep, resources } = splitHand();
  const next = moveLayers(page, [ids[0]], { groupId: resources.id, anchorId: ids[5] });
  expect(valid(next)).toBe(true);
  expect(next.groups[0].members).toEqual(ids.slice(1, 4));
  expect(next.groups[1].members).toEqual([ids[4], ids[0], ids[5]]);
  expect(headerBox(next, next.groups[1]).text).toBe('Resources (5)');
  expect(headerBox(next, next.groups[0]).text).toBe('Keep (3)');
  const moved = next.objects.find(o => o.id === ids[0])!;
  expect(moved).toMatchObject({
    amount: 3,
    showAmount: false,
    variantId: 'alternate',
    rotation: 0,
  });
  expect(endpoint(next, arrow.end).x).toBeCloseTo(headerBox(page, resources).x, 5);
  expect(headerBox(next, next.groups[0]).x).toBeCloseTo(headerBox(page, keep).x, 5);
  expect(keep.members).toHaveLength(4);
  expect(resources.members).toHaveLength(2);
  expect(next.objects.find(o => o.kind === 'arrow')).toBe(arrow);
});

test('moving out places a card clear of the group and on the top layer', () => {
  const { page, ids, keep } = splitHand();
  const next = moveLayers(page, [ids[1]], {});
  const source = bounds(
    next,
    keep.members.filter(id => id !== ids[1]),
  );
  const detached = bounds(next, [ids[1]]);
  expect(next.objects[next.objects.length - 1].id).toBe(ids[1]);
  expect(
    detached.left >= source.right ||
      detached.right <= source.left ||
      detached.bottom <= source.top ||
      detached.top >= source.bottom,
  ).toBe(true);
  expect(valid(next)).toBe(true);
});

test('a card taken from an auto-fitted fan is upright at its preferred size inside the page', () => {
  const { page, ids, cards } = splitHand();
  page.groups[0].fitScale = 0.5;
  const card = cards[0];
  const { w, h } = card;
  Object.assign(card, { x: 25, y: 30, rotation: -24, w: w / 2, h: h / 2 });
  const outside = moveLayers(page, [card.id], {});
  expect(outside.objects.find(o => o.id === ids[0])).toMatchObject({ w, h, rotation: 0 });
  const b = bounds(outside, [card.id]);
  expect(b.left).toBeGreaterThanOrEqual(30);
  expect(b.top).toBeGreaterThanOrEqual(30);
  expect(valid(outside)).toBe(true);
});

test('a fitted group recovers its preferred size after a round trip, including across reload', () => {
  const { page, ids, keep, resources, cards } = splitHand();
  // Keep the destination near the right edge on the wider Full HD page.
  for (const card of cards.slice(4)) card.x += 320;
  const moved = moveLayers(page, [ids[0]], { groupId: resources.id });
  expect(moved.groups[1].fitScale!).toBeLessThan(1);
  const next = moveLayers(JSON.parse(JSON.stringify(moved)), [ids[0]], {
    groupId: keep.id,
    anchorId: ids[1],
  });
  expect(valid(next)).toBe(true);
  for (const card of cards) {
    const restored = next.objects.find(o => o.id === card.id);
    if (restored?.kind !== 'card') throw Error('Missing card');
    expect(restored.w).toBeCloseTo(card.w, 5);
    expect(restored.h).toBeCloseTo(card.h, 5);
  }
});

test('multiple placements can leave a named singleton, return to its layout or leave the last folder', () => {
  const { page, ids, keep, resources } = splitHand();
  const moved = moveLayers(page, ids.slice(0, 3), { groupId: resources.id });
  expect(valid(moved)).toBe(true);
  expect(moved.groups[0]).toMatchObject({ ...keep, members: [ids[3]] });
  expect(moved.groups[1].members).toEqual([...resources.members, ...ids.slice(0, 3)]);
  const back = moveLayers(moved, [ids[1]], { groupId: keep.id });
  expect(back.groups[0].members).toEqual([ids[3], ids[1]]);
  expect(back.objects.filter(o => o.kind === 'card' && o.rotation)).toHaveLength(2);
  const outside = moveLayers(moved, [ids[3]], {});
  expect(outside.groups).toHaveLength(1);
  expect(outside.objects).toHaveLength(page.objects.length);
  expect(valid(outside)).toBe(true);
  expect(valid({ ...page, groups: [{ ...keep, members: [] }] })).toBe(false);
});

test('member order drives a layout, whole folders and notes can move as layers without reflow', () => {
  const { page, ids, keep, resources, arrow } = splitHand();
  const ordered = moveLayers(page, [ids[0]], { groupId: keep.id, anchorId: ids[2], after: true });
  expect(ordered.groups[0].members).toEqual([ids[1], ids[2], ids[0], ids[3]]);
  expect(ordered.objects.filter(o => o.kind === 'card').map(o => o.id)).toEqual([
    ...ordered.groups[0].members,
    ...resources.members,
  ]);
  const stacked = moveLayers(ordered, [keep.id], { anchorId: resources.id });
  expect(stacked.groups).toEqual(ordered.groups);
  expect(stacked.objects.filter(o => o.kind === 'card').map(o => o.id)).toEqual([
    ...resources.members,
    ...ordered.groups[0].members,
  ]);
  const behind = moveLayers(stacked, [arrow.id], { anchorId: resources.id, after: true });
  expect(behind.objects[1]).toBe(arrow);
  expect(valid(behind)).toBe(true);
  for (const id of [arrow.id, keep.id, 'invalid'])
    expect(moveLayers(page, [id], { groupId: resources.id })).toBe(page);
  expect(moveLayers(page, [ids[0]], { groupId: resources.id, anchorId: ids[1] })).toBe(page);
  expect(moveLayers(page, [ids[0]], { groupId: keep.id, anchorId: ids[1] })).toBe(page);
});

test('adding or removing a member leaves the rest of the selection alone', () => {
  const { ids, arrow } = fixture();
  const first = [ids[0]];
  expect(toggleSelection(first, first)).toEqual([]);
  expect(toggleSelection(first, ids)).toEqual(ids);
  expect(toggleSelection([arrow.id], first)).toEqual([arrow.id, ids[0]]);
  expect(toggleSelection(ids, first)).toEqual(ids.slice(1));
  expect(toggleSelection([...ids, arrow.id], ids)).toEqual([arrow.id]);
});

test('a marquee selects the cards it touches, excluding empty corners of a fan and nearby annotations', () => {
  const { page, ids, arrow, cards } = splitHand();
  Object.assign(cards[0], { rotation: 45 });
  Object.assign(arrow, { start: { x: 425, y: 210 }, end: { x: 900, y: 465 } });
  const box = { left: 564, right: 703, top: 399, bottom: 465 };
  expect(marqueeSelection(page, box)).toEqual([ids[1], ids[2]]);
  expect(marqueeSelection(page, box, [ids[1], ids[5]])).toEqual([ids[1], ids[5], ids[2]]);
  expect(marqueeSelection(page, { left: 251, right: 256, top: 298, bottom: 306 })).toEqual([]);
  expect(marqueeSelection(page, { left: 425, right: 450, top: 210, bottom: 235 })).toEqual([
    arrow.id,
  ]);
});
test('copy remaps connectors and members, deletion leaves a free endpoint', () => {
  const { page, ids, arrow } = fixture();
  const copy = copyPage(page);
  expect(valid(copy)).toBe(true);
  expect(copy.groups[0].members.every(id => !ids.includes(id))).toBe(true);
  const result = duplicateSelection(page, [...ids, arrow.id], 'Example');
  expect(valid(result.page)).toBe(true);
  const copied = result.page.objects.find(o => o.kind === 'arrow' && o.id !== arrow.id);
  expect(copied?.kind === 'arrow' && copied.end.targetId).toBe(result.page.groups[1].members[0]);
  const removed = removeObjects(page, [ids[0]]);
  expect(valid(removed)).toBe(true);
  expect(removed.objects.find(o => o.kind === 'arrow')?.end).toEqual(endpoint(page, arrow.end));
});
test('pasting across canvases remaps groups and anchors, detaches missing targets and leaves the new headline alone', () => {
  const { page, arrow, ids } = fixture();
  const target = blankCanvas().document.pages[0];
  const content = copySelection(
    page,
    page.objects.map(o => o.id),
    'Source title',
  );
  const first = pasteSelection(target, content);
  const second = pasteSelection(first.page, content, { x: -500, y: 1600 });
  expect(valid(second.page)).toBe(true);
  expect(second.page.objects.filter(o => o.kind === 'headline')).toHaveLength(1);
  expect(
    second.page.objects.filter(o => o.kind === 'title' && o.text === 'Source title'),
  ).toHaveLength(2);
  expect(
    second.page.groups[1].members.every(id => second.selected.includes(id) && !ids.includes(id)),
  ).toBe(true);
  expect(second.page.objects.filter(o => o.kind === 'arrow')[1].end.targetId).toBe(
    second.page.groups[1].members[0],
  );
  const b = bounds(second.page, second.selected);
  expect((b.left + b.right) / 2).toBeCloseTo(-500);
  expect((b.top + b.bottom) / 2).toBeCloseTo(1600);
  const partial = pasteSelection(target, copySelection(page, [ids[1], arrow.id], 'Source'));
  expect(partial.page.groups).toHaveLength(0);
  expect(partial.page.objects.find(o => o.kind === 'arrow')?.end).toEqual(
    endpoint(page, arrow.end),
  );
  expect(valid(partial.page)).toBe(true);
});
test('successive keyboard pastes stagger on the source slide and across canvases', () => {
  const { page, ids } = fixture();
  const selection = copySelection(page, ids, 'Source');
  for (const destination of [page, blankCanvas().document.pages[0]]) {
    const first = pasteSelection(destination, selection);
    const second = pasteSelection(first.page, selection);
    const origin = bounds(page, ids);
    const a = bounds(first.page, first.selected);
    const b = bounds(second.page, second.selected);
    expect(a.left - origin.left).toBeCloseTo(destination === page ? 36 : 0);
    expect(b.left - a.left).toBeCloseTo(36);
    expect(b.top - a.top).toBeCloseTo(36);
    expect(valid(second.page)).toBe(true);
  }
});
test('selections move beyond the page as a unit and scale preserves spacing', () => {
  const { page, ids } = fixture();
  const b = bounds(page, ids);
  const moved = bounds(transform(page, ids, { x: 9999, y: 0 }), ids);
  expect(moved.right).toBe(b.right + 9999);
  expect(moved.right - moved.left).toBe(b.right - b.left);
  const scaled = bounds(scaleSelection(page, ids, 0.5), ids);
  expect(scaled.right - scaled.left).toBe((b.right - b.left) / 2);
});
test('rejects duplicate IDs, overlapping groups and broken references', () => {
  const { page, ids, arrow } = fixture();
  expect(valid({ ...page, objects: [...page.objects, arrow] })).toBe(false);
  expect(
    valid({ ...page, groups: [...page.groups, { ...page.groups[0], id: crypto.randomUUID() }] }),
  ).toBe(false);
  expect(valid({ ...page, objects: page.objects.filter(o => o.id !== ids[0]) })).toBe(false);
});

test('nudging an oversized rotated selection never changes its dimensions', () => {
  const page = blankCanvas().document.pages[0];
  const box = {
    id: crypto.randomUUID(),
    kind: 'highlight' as const,
    color: '#ffffff',
    w: 1500,
    h: 880,
    x: 800,
    y: 450,
    rotation: 5,
  };
  page.objects.push(box);
  const next = transform(page, [box.id], { x: 1, y: 1 });
  expect(next.objects[1]).toEqual({ ...box, x: 801, y: 451 });
  expect(scaleSelection(page, [box.id], 1.1).objects[1]).toMatchObject({
    w: 1500 * 1.1,
    h: 880 * 1.1,
  });
  expect(scaleSelection(page, [box.id], 0.95).objects[1]).toMatchObject({ w: 1425, h: 836 });
});

test('side handles keep the opposite edge fixed and preserve type size and card proportions', () => {
  const { page, ids } = fixture();
  const box = {
    kind: 'note' as const,
    id: crypto.randomUUID(),
    x: 500,
    y: 400,
    w: 200,
    h: 100,
    text: 'Test',
    fontSize: 24,
    rotation: 0,
    color: '#ffffff',
  };
  page.objects.push(box);
  const index = page.objects.length - 1;
  expect(resizeEdge(page, box.id, 'w', { x: 40, y: 20 }).objects[index]).toEqual({
    ...box,
    x: 520,
    w: 160,
  });
  expect(resizeEdge(page, box.id, 's', { x: 70, y: 20 }).objects[index]).toEqual({
    ...box,
    y: 410,
    h: 120,
  });
  expect(resizeEdge(page, box.id, 'n', { x: 0, y: -800 }).objects[index]).toEqual({
    ...box,
    y: 0,
    h: 900,
  });
  expect(resizeEdge(page, ids[0], 'w', { x: 40, y: 0 })).toBe(page);
  box.rotation = 90;
  const rotated = resizeEdge(page, box.id, 'e', { x: -10, y: 30 });
  expect(rotated.objects[index]).toEqual({ ...box, y: 415, w: 230 });
  expect(valid(rotated)).toBe(true);
  box.rotation = 45;
  const before = bounds(page, [box.id]);
  const diagonal = resizeEdge(page, box.id, 'e', { x: 1200, y: 1200 });
  const after = bounds(diagonal, [box.id]);
  expect(after.bottom).toBeCloseTo(before.bottom + 1200, 6);
  expect(after.left).toBeCloseTo(before.left, 6);
  expect(after.top).toBeCloseTo(before.top, 6);
  const tiny = resizeEdge(page, box.id, 'e', { x: -1200, y: -1200 });
  expect(tiny.objects[index]).toMatchObject({ w: 8, h: 100, fontSize: 24 });
  expect(valid(tiny)).toBe(true);
});

test('sorting by cost is stable, puts unknowns last and keeps the arrow on the intended copy', () => {
  const { page, cards, ids, arrow } = fixture();
  cards[1].cardId = 'cheap';
  cards[3].cardId = 'unknown';
  const common = { type: 'Unit', name: 'Card', aspects: [SwuAspect.AGGRESSION] };
  const catalog = {
    repeated: { ...common, cost: 5 },
    cheap: { ...common, cost: 1, aspects: [SwuAspect.CUNNING] },
    unknown: {
      ...common,
      cost: null,
      aspects: [SwuAspect.VIGILANCE, SwuAspect.COMMAND, SwuAspect.HEROISM],
    },
  };
  const layout = { ...defaultLayout, layout: 'row' as const };
  const next = sortCards(arrange(page, ids, layout), ids, catalog, 'cost');
  expect(next.groups[0].members).toEqual([ids[1], ids[0], ids[2], ids[4], ids[5], ids[3]]);
  const moved = transform(next, ids, { x: 50, y: 30 });
  const target = moved.objects.filter(o => o.kind === 'card')[1];
  expect(target.id).toBe(arrow.end.targetId!);
  expect(endpoint(moved, arrow.end)).toEqual({ x: target.x, y: target.y });
  expect(valid(moved)).toBe(true);
  const sorted = sortCards(moved, ids, catalog, 'aspect');
  expect(sorted.groups[0].members).toEqual([ids[3], ids[0], ids[2], ids[4], ids[5], ids[1]]);
});

test('one-time sorting changes only the chosen fan slots, keeping IDs, arrows and folder settings', () => {
  const { page, ids, cards, arrow } = fixture();
  cards[0].cardId = 'z';
  cards[3].cardId = 'a';
  const common = { type: 'Unit', aspects: [], cost: 2 };
  const catalog = { z: { ...common, name: 'Zulu' }, a: { ...common, name: 'Alpha' } };
  const fan = arrange(page, ids, { ...defaultLayout, layout: 'fan' });
  const selected = [ids[0], ids[3]];
  const next = sortCards(fan, selected, catalog, 'name');
  const order = [ids[3], ids[1], ids[2], ids[0], ids[4], ids[5]];
  expect(next.groups).toEqual([{ ...fan.groups[0], members: order }]);
  const before = fan.objects.filter(o => o.kind === 'card');
  const after = next.objects.filter(o => o.kind === 'card');
  expect(after.map(o => o.id)).toEqual(order);
  expect(after[0]).toMatchObject({
    x: before[0].x,
    y: before[0].y,
    rotation: before[0].rotation,
    cardId: 'a',
  });
  expect(after[3]).toMatchObject({
    x: before[3].x,
    y: before[3].y,
    rotation: before[3].rotation,
    cardId: 'z',
  });
  expect(endpoint(next, arrow.end)).toEqual({ x: before[3].x, y: before[3].y });
  expect(sortCards(next, selected, catalog, 'name')).toBe(next);
  const stacked = arrange(next, selected, { ...defaultLayout, layout: 'stack' });
  expect(stacked.groups).toEqual(next.groups);
  for (const [i, o] of fan.objects.entries()) {
    if (!selected.includes(o.id)) expect(stacked.objects[i]).toBe(o);
  }
  expect(valid(stacked)).toBe(true);
});

test('sorting free cards fills reading order without restacking overlapping slots', () => {
  const { page, ids, cards } = fixture();
  page.groups = [];
  Object.assign(cards[0], { x: 510, y: 430, amount: 4 });
  Object.assign(cards[1], { x: 450, y: 438, amount: 1 });
  const next = sortCards(page, ids.slice(0, 2), {}, 'amount');
  const [back, front] = next.objects.filter(o => o.kind === 'card');
  expect(back).toMatchObject({ x: 510, id: ids[1], amount: 1 });
  expect(front).toMatchObject({ x: 450, y: 438, id: ids[0], amount: 4 });
  expect(sortCards(next, ids.slice(0, 2), {}, 'amount')).toBe(next);
  const order = cardSlots(next, ids.slice(0, 2)).slots.map(o => o.id);
  const fan = arrange(next, order, { ...defaultLayout, layout: 'fan' });
  const hand = fan.objects.filter(o => o.kind === 'card');
  expect(hand[0].amount).toBe(4);
  expect(hand[0].x).toBeLessThan(hand[1].x);
});

test('sorting mixed sizes keeps row and column spacing, including a temporary layout', () => {
  const { page, cards, ids } = fixture();
  Object.assign(cards[1], { w: cards[1].h, h: cards[1].w, amount: 3 });
  for (const layout of ['row', 'column'] as const) {
    const axis = layout === 'row' ? 'x' : 'y';
    const size = layout === 'row' ? 'w' : 'h';
    for (const selected of [ids, ids.slice(0, 3)]) {
      const original = arrange(page, selected, { ...defaultLayout, layout });
      const sorted = sortCards(
        original,
        selected,
        {},
        'amount',
        selected === ids ? undefined : layout,
      );
      const edges = (p: CanvasPage) =>
        p.objects
          .filter(o => o.kind === 'card')
          .filter(o => selected.includes(o.id))
          .map(o => ({ id: o.id, start: o[axis] - o[size] / 2, end: o[axis] + o[size] / 2 }));
      const before = edges(original),
        after = edges(sorted);
      expect(after[0].id).toBe(ids[1]);
      expect(after[0].start).toBeCloseTo(before[0].start);
      expect(after[after.length - 1].end).toBeCloseTo(before[before.length - 1].end);
      for (let i = 1; i < after.length; i++) {
        expect(after[i].start - after[i - 1].end).toBeCloseTo(before[i].start - before[i - 1].end);
      }
    }
  }
});

test('a partial sort can reflow adjacent mixed sizes without moving the next card', () => {
  const { page, cards, ids } = fixture();
  Object.assign(cards[1], { w: cards[1].h, h: cards[1].w, amount: 3 });
  const row = arrange(page, ids, { ...defaultLayout, layout: 'row' });
  const next = sortCards(row, ids.slice(0, 2), {}, 'amount');
  const before = row.objects.filter(o => o.kind === 'card');
  const after = next.objects.filter(o => o.kind === 'card');
  expect(after[0].id).toBe(ids[1]);
  expect(after[0].x - after[0].w / 2).toBeCloseTo(before[0].x - before[0].w / 2);
  expect(after[1].x + after[1].w / 2).toBeCloseTo(before[1].x + before[1].w / 2);
  expect(after[2]).toBe(before[2]);
});

test('temporary layouts and sorting across folders do not regroup cards or save a sort rule', () => {
  const { page, ids, cards } = splitHand();
  cards[5].amount = 7;
  const selected = [ids[0], ids[5]];
  const layout = { ...defaultLayout, layout: 'column' as const };
  const column = arrange(page, selected, layout);
  const next = sortCards(column, selected, {}, 'amount', 'column');
  expect(next.groups).toEqual(page.groups);
  const sorted = next.objects.filter(o => o.kind === 'card').filter(o => selected.includes(o.id));
  expect(sorted.map(o => o.id)).toEqual([ids[5], ids[0]]);
  expect(sorted[0].y).toBeLessThan(sorted[1].y);
  expect(valid(next)).toBe(true);
  sorted[1].amount = 12;
  const order = cardSlots(next, selected, 'column').slots.map(o => o.id);
  const row = arrange(next, order, { ...layout, layout: 'row' });
  expect(row.objects.filter(o => selected.includes(o.id)).map(o => o.id)).toEqual([ids[5], ids[0]]);
});

test('a dense grid fits and repeated layout operations do not accumulate drift', () => {
  const { page, ids } = fixture();
  while (ids.length < 100) {
    const card = newCard(page, 'repeated', 'printing', {});
    page.objects.push(card);
    ids.push(card.id);
  }
  const options = { ...defaultLayout, layout: 'grid' as const };
  const grid = arrange(page, ids, options);
  const b = bounds(grid, ids);
  expect(b.right).toBeLessThan(page.width);
  expect(b.bottom).toBeLessThan(page.height);
  expect(valid(grid)).toBe(true);
  const repeated = arrange(grid, ids, options);
  expect(bounds(repeated, ids).right).toBeCloseTo(b.right, 6);
  expect(bounds(repeated, ids).bottom).toBeCloseTo(b.bottom, 6);
});

test('a slight overhang keeps layouts inside the page while an outside center stays outside', () => {
  const { page, ids } = fixture();
  for (const shift of [1, 800]) {
    const before = bounds(page, ids);
    const moved = transform(page, ids, { x: page.width + shift - before.right, y: 0 });
    const result = arrange(moved, ids, { ...defaultLayout, layout: 'row' });
    const b = bounds(result, ids);
    if (shift === 1) expect(b.right).toBeLessThan(page.width);
    else expect((b.left + b.right) / 2).toBeGreaterThan(page.width);
  }
});

test('legacy drafts become Full HD once, preserving IDs and card-local anchors', () => {
  const { page, arrow, cards } = fixture();
  const input = {
    ...blankCanvas(),
    document: { schemaVersion: 1, pages: [{ ...page, width: 1600, height: 900 }] },
  };
  const next = draftSchema.parse(input);
  const result = next.document.pages[0];
  expect(result).toMatchObject({ id: page.id, width: 1920, height: 1080, groups: page.groups });
  expect(result.objects[1]).toMatchObject({
    id: cards[0].id,
    x: cards[0].x * 1.2,
    w: cards[0].w * 1.2,
  });
  expect(result.objects[result.objects.length - 1]).toMatchObject({
    id: arrow.id,
    end: arrow.end,
    start: { x: 12 * 1.2, y: 12 * 1.2 },
  });
  expect(draftSchema.parse(next)).toEqual(next);
  input.document.pages[0].height = 1080;
  expect(draftSchema.safeParse(input).success).toBe(false);
});

test('everything includes off-page groups, headers and arrows without expanding for a hidden headline', () => {
  const { page, ids, arrow } = fixture();
  const outside = transform(page, ids, { x: -9500, y: -6800 });
  const arranged = arrange(outside, ids, { ...defaultLayout, layout: 'fan' });
  const group = headerBox(arranged, arranged.groups[0]);
  expect(group.y).toBeLessThan(-5000);
  const start = anchor(arranged, { x: 9000, y: 5000 });
  expect(start).toEqual({ x: 9000, y: 5000 });
  arrow.start = start;
  const title = arranged.objects[0];
  if (title.kind !== 'headline') throw Error('Expected headline');
  Object.assign(title, { mode: 'hidden', x: 1000000 });
  expect(valid(arranged)).toBe(true);
  expect(viewArea(arranged, 'page')).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  const view = viewArea(arranged, 'everything');
  expect(view.x).toBeLessThan(bounds(arranged, ids).left);
  expect(view.y).toBeLessThan(group.y - group.h / 2);
  expect(view.x + view.width).toBeGreaterThan(start.x);
  expect(view.x + view.width).toBeLessThan(start.x + 100);
  expect(view.y + view.height).toBeGreaterThan(start.y);
});
