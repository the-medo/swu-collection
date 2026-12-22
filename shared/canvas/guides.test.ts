import { test, expect } from 'bun:test';
import { blankCanvas } from '../types/canvas.ts';
import { snapMove } from './guides.ts';
import { changesLockedObjects, newLabel, removeObjects } from './editing.ts';
test('snap the whole selection to page center and locked neighbors but ignore hidden objects', () => {
  const page = blankCanvas().document.pages[0];
  const a = { ...newLabel(page, 'title'), w: 100, h: 50, x: 100, y: 300 };
  const b = { ...a, id: crypto.randomUUID(), x: 300 };
  const c = { ...a, id: crypto.randomUUID(), x: 602, y: 755, locked: true };
  const headline = page.objects[0];
  if (headline.kind !== 'headline') throw Error('Expected headline');
  // This would be a closer snap target than the page center if it were visible.
  page.objects = [{ ...headline, mode: 'hidden', x: 958 }, a, b, c];
  expect(snapMove(page, [a.id, b.id], { x: 758, y: 453 }, 4)).toMatchObject({
    delta: { x: 760, y: 455 },
    x: 960,
    y: 755,
  });
  expect(snapMove(page, [a.id], { x: 405, y: 0 }, 4).delta.x).toBe(402);
  expect(snapMove(page, [a.id], { x: 405, y: 0 }, 1).delta.x).toBe(405);
});

test('a locked arrow detaches at the last visible point when its unlocked target is deleted', () => {
  const page = blankCanvas().document.pages[0];
  const label = newLabel(page, 'note');
  page.objects.push(label, {
    id: crypto.randomUUID(),
    kind: 'arrow',
    locked: true,
    stroke: 5,
    color: '#ffffff',
    start: { x: 0, y: 0, targetId: label.id },
    end: { x: 300, y: 400 },
  });
  const detached = removeObjects(page, [label.id]);
  expect(changesLockedObjects(page, detached)).toBe(false);
  const arrow = detached.objects[detached.objects.length - 1];
  if (arrow.kind !== 'arrow') throw Error('Expected arrow');
  expect(arrow.start).toEqual({ x: label.x, y: label.y });
  arrow.start.x++;
  expect(changesLockedObjects(page, detached)).toBe(true);
  expect(changesLockedObjects(page, undefined)).toBe(true);
});
