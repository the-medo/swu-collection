import type { CanvasPage } from '../types/canvas.ts';
import { boundsOf, visible } from './geometry.ts';
import { headerBox } from './editing.ts';

export type ViewScope = 'page' | 'everything';
export type ViewArea = { x: number; y: number; width: number; height: number };

// The page is always included. Expand only the edges that the artwork crosses,
// including the visible width of arrowheads, count badges and rotated outlines.
export function viewArea(page: CanvasPage, scope: ViewScope): ViewArea {
  let left = 0,
    top = 0,
    right: number = page.width,
    bottom: number = page.height;
  if (scope === 'everything') {
    const headers = page.groups.filter(g => g.header || g.showTotal).map(g => headerBox(page, g));
    for (const o of [...page.objects.filter(visible), ...headers]) {
      const b = boundsOf(page, o);
      const bleed =
        o.kind === 'arrow'
          ? 2 * o.stroke
          : o.kind === 'highlight'
            ? Math.max(1.5, o.w * 0.013)
            : o.kind === 'card'
              ? o.showAmount
                ? 0.035 * Math.min(o.w, o.h)
                : 0.5
              : 0;
      left = Math.min(left, b.left - bleed);
      top = Math.min(top, b.top - bleed);
      right = Math.max(right, b.right + bleed);
      bottom = Math.max(bottom, b.bottom + bleed);
    }
    if (left < 0) left = Math.floor(left) - 32;
    if (top < 0) top = Math.floor(top) - 32;
    if (right > page.width) right = Math.ceil(right) + 32;
    if (bottom > page.height) bottom = Math.ceil(bottom) + 32;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function outputSize(area: ViewArea) {
  // Keep the uncompressed RGBA pixels inside the 18 MB transfer budget.
  const scale = Math.min(
    1,
    4096 / Math.max(area.width, area.height),
    2048 / Math.sqrt(area.width * area.height),
  );
  return {
    width: Math.max(1, Math.round(area.width * scale)),
    height: Math.max(1, Math.round(area.height * scale)),
  };
}
