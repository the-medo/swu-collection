import type { CanvasPage } from '../types/canvas.ts';
import { bounds, boundsOf, visible, type Point } from './geometry.ts';

type Alignment = { shift: number; line: number };
function nearest(start: number, end: number, targets: number[], threshold: number) {
  let best: Alignment | undefined;
  for (const line of targets) {
    for (const at of [(start + end) / 2, start, end]) {
      const shift = line - at;
      if (Math.abs(shift) <= threshold && (!best || Math.abs(shift) < Math.abs(best.shift)))
        best = { shift, line };
    }
  }
  return best;
}

// Compare the outer bounds of the selection. Guide tolerance stays in
// screen pixels even on the pasteboard and at high zoom.
export function snapMove(page: CanvasPage, ids: string[], delta: Point, threshold: number) {
  const box = bounds(page, ids);
  const x = [page.width / 2, 0, page.width],
    y = [page.height / 2, 0, page.height];
  const selected = new Set(ids);
  for (const o of page.objects) {
    if (selected.has(o.id) || !visible(o) || o.kind === 'arrow') continue;
    const b = boundsOf(page, o);
    x.push((b.left + b.right) / 2, b.left, b.right);
    y.push((b.top + b.bottom) / 2, b.top, b.bottom);
  }
  const horizontal = nearest(box.left + delta.x, box.right + delta.x, x, threshold);
  const vertical = nearest(box.top + delta.y, box.bottom + delta.y, y, threshold);
  return {
    delta: { x: delta.x + (horizontal?.shift ?? 0), y: delta.y + (vertical?.shift ?? 0) },
    x: horizontal?.line,
    y: vertical?.line,
  };
}
