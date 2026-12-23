import type { Page } from 'playwright';
import sharp from 'sharp';
import type { CanvasPage } from '../shared/types/canvas.ts';
import { headerFrame } from '../shared/canvas/geometry.ts';

type Issue = { id: string; code: string; suggestion: string; ratio?: number };
const luminance = (rgb: ArrayLike<number>) => {
  const channel = (v: number) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
};

// Measure the actual laid-out SVG and sample a second pass with only lettering
// hidden. That preserves the grain, note paper, uploaded images and gradients.
export async function inspectText(tab: Page) {
  const labels = await tab.evaluate(() =>
    Array.from(document.querySelectorAll<SVGTextElement>('g[data-object] text')).flatMap(el => {
      const parent = el.closest<SVGGElement>('[data-object]')!;
      if (parent.dataset.kind === 'card' || !el.textContent?.trim()) return [];
      const b = el.getBBox(),
        matrix = el.getScreenCTM();
      if (!matrix) return [];
      const points = [0.15, 0.5, 0.85].flatMap(x =>
        [0.3, 0.7].map(y => {
          const p = new DOMPoint(b.x + b.width * x, b.y + b.height * y).matrixTransform(matrix);
          return { x: Math.floor(p.x), y: Math.floor(p.y) };
        }),
      );
      const color = getComputedStyle(el).fill.match(/\d+/g)?.map(Number);
      const size = parseFloat(getComputedStyle(el).fontSize);
      const squeezed = !!el.querySelector('tspan[textLength]');
      el.style.visibility = 'hidden';
      return [
        {
          id: parent.dataset.group ?? parent.dataset.object!,
          points,
          color,
          size,
          squeezed,
          width: b.width,
          height: b.height,
        },
      ];
    }),
  );
  if (!labels.length) return [];
  const { data, info } = await sharp(await tab.screenshot({ type: 'png' }))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return labels.map(({ id, color, size, squeezed, points, width, height }) => {
    const ratios = points
      .flatMap(({ x, y }) => {
        if (!color || color.length < 3 || x < 0 || y < 0 || x >= info.width || y >= info.height)
          return [];
        const i = (y * info.width + x) * info.channels;
        const bg = luminance(data.subarray(i, i + 3)),
          fg = luminance(color);
        return [(Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)];
      })
      .sort((a, b) => a - b);
    return {
      id,
      size,
      width,
      height,
      squeezed,
      contrast: ratios.length ? ratios[Math.floor(ratios.length / 4)] : undefined,
    };
  });
}
export type Metrics = Awaited<ReturnType<typeof inspectText>>;
export function designIssues(page: CanvasPage, metrics: Metrics) {
  const issues: Issue[] = [];
  const text = new Map(metrics.map(label => [label.id, label]));
  const headerSizes = new Map<number, string[]>();
  function inspect(box: { id: string; fontSize: number; w: number; h: number }) {
    const label = text.get(box.id);
    if (!label) return;
    if (
      label.width > box.w + 1 ||
      label.height > box.h + 1 ||
      label.squeezed ||
      label.size < box.fontSize * 0.95
    )
      issues.push({
        id: box.id,
        code: 'textFit',
        suggestion: 'Widen the text box or shorten the label to avoid compression or clipping.',
      });
    if (label.contrast !== undefined && label.contrast < (label.size >= 24 ? 3 : 4.5))
      issues.push({
        id: box.id,
        code: 'contrast',
        ratio: Math.round(label.contrast * 100) / 100,
        suggestion: 'Change the text or background color, or move the text to a clearer area.',
      });
  }
  for (const o of page.objects) if ('fontSize' in o) inspect(o);
  for (const group of page.groups) {
    if (group.header || group.showTotal) {
      const frame = headerFrame(page, group);
      inspect(frame);
      const size = Math.round(frame.fontSize);
      const names = headerSizes.get(size) ?? [];
      names.push(group.id);
      headerSizes.set(size, names);
    }
    const lengths = page.objects.flatMap(o =>
      o.kind === 'card' && group.members.includes(o.id) ? [Math.min(o.w, o.h)] : [],
    );
    if (lengths.length > 1 && Math.max(...lengths) > Math.min(...lengths) * 1.05)
      issues.push({
        id: group.id,
        code: 'cardSize',
        suggestion: 'Use matchSize on the group members to equalize card sizes.',
      });
  }
  if (headerSizes.size > 1)
    for (const ids of [...headerSizes.values()].sort((a, b) => b.length - a.length).slice(1))
      for (const id of ids)
        issues.push({
          id,
          code: 'headerSize',
          suggestion: 'Use matchFont on the headers for consistent section labels.',
        });
  return issues;
}
