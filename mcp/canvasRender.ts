import { inspectText, designIssues, type Metrics } from './canvasChecks.ts';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { getCardImageUrl } from '../frontend/src/components/app/global/cardImageLib.ts';
import { DECK_IMAGE_BACKGROUND_URL } from '../frontend/src/lib/deckImageStyle.ts';
import {
  isPresentation,
  visiblePages,
  type CanvasDraft,
  type CanvasPage,
  type CanvasImages,
} from '../shared/types/canvas.ts';
import { stackArea } from '../shared/canvas/slides.ts';
import { outputSize, viewArea } from '../shared/canvas/view.ts';
import { boundsOf, visible } from '../shared/canvas/geometry.ts';
import { headerBox } from '../shared/canvas/editing.ts';
import type { CardList } from '../lib/swu-resources/types.ts';
import { ToolFailure } from './tools/results.ts';

export type Target = { scope: 'page' | 'everything' | 'presentation'; pageId?: string | null };
export function renderPages(draft: CanvasDraft, target: Target) {
  const pages = visiblePages(draft.document);
  if (target.scope === 'page') {
    const page = target.pageId ? pages.find(p => p.id === target.pageId) : pages[0];
    if (!page)
      throw new ToolFailure(
        'Page missing or hidden. Revoke a live page link before removing its page.',
        409,
      );
    return [page];
  }
  if (target.pageId) throw new ToolFailure('pageId applies only to page scope.');
  if (target.scope === 'presentation' && !isPresentation(draft.document))
    throw new ToolFailure(
      'Presentation scope requires a presentation. Revoke a live slideshow before switching to classic.',
      409,
    );
  return pages;
}

// Bounding boxes are hints. Intentional overlaps, including fans, are legal.
export function composition(page: CanvasPage, metrics: Metrics = []) {
  const headers = page.groups.filter(g => g.header || g.showTotal).map(g => headerBox(page, g));
  const boxes = [...page.objects.filter(visible), ...headers].map(o => ({
    id: o.id,
    kind: o.kind,
    ...boundsOf(page, o),
  }));
  const outside = boxes
    .filter(o => o.left < 0 || o.top < 0 || o.right > page.width || o.bottom > page.height)
    .map(o => o.id);
  const items = boxes.filter(o => o.kind !== 'arrow' && o.kind !== 'highlight');
  const overlappingLayouts = new Set(['spread', 'fan', 'stack', 'cascade', 'ring']);
  const groups = new Map(
    page.groups
      .filter(g => overlappingLayouts.has(g.layout))
      .flatMap(g => g.members.map(id => [id, g.id] as const)),
  );
  let intentionalOverlapCount = 0;
  const overlaps: { ids: string[]; percentOfSmaller: number }[] = [];
  const area = (o: (typeof items)[number]) => (o.right - o.left) * (o.bottom - o.top);
  for (const [i, a] of items.entries())
    for (const b of items.slice(i + 1)) {
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (width > 0 && height > 0 && groups.has(a.id) && groups.get(a.id) === groups.get(b.id)) {
        intentionalOverlapCount++;
        continue;
      }
      if (width > 0 && height > 0)
        overlaps.push({
          ids: [a.id, b.id],
          percentOfSmaller: Math.round((100 * width * height) / Math.min(area(a), area(b))),
        });
    }
  return {
    pageId: page.id,
    outside,
    intentionalOverlapCount,
    issues: designIssues(page, metrics).slice(0, 40),
    suggestions: [
      ...(outside.length
        ? [
            'Use fit or center on the objects meant to stay on the page. For an outside header, include all its member cards.',
          ]
        : []),
      ...(overlaps.length
        ? ['Inspect overlapping IDs and use distribute or move to separate them.']
        : []),
    ],
    overlapCount: overlaps.length,
    overlaps: overlaps.sort((a, b) => b.percentOfSmaller - a.percentOfSmaller).slice(0, 20),
  };
}

let bundle: Promise<string> | undefined;
async function buildScene() {
  const result = await Bun.build({
    entrypoints: [import.meta.dir + '/../frontend/src/components/app/canvas/renderMcp.tsx'],
    target: 'browser',
    format: 'iife',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  if (!result.success) throw Error('Canvas scene build failed.');
  return result.outputs[0].text();
}
type Asset = { body: Buffer; contentType: string };
const MiB = 1024 * 1024;
async function asset(url: string, signal: AbortSignal): Promise<Asset> {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok || !response.body) throw Error('Artwork unavailable');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > 12 * MiB) throw new ToolFailure('Artwork is too large.', 413);
    chunks.push(Buffer.from(chunk));
  }
  const body = Buffer.concat(chunks);
  const { format, pages } = await sharp(body, { limitInputPixels: 20_000_000 }).metadata();
  if (!['png', 'webp', 'jpeg'].includes(format) || (pages ?? 1) > 1) throw Error('Invalid artwork');
  return { body, contentType: 'image/' + format };
}
function sceneData(pages: CanvasPage[], catalog: CardList, images: CanvasImages) {
  const urls = new Set<string>();
  const cards = new Map<string, { name: string; variants: Record<string, unknown> }>();
  for (const page of pages) {
    if (page.background.grain) urls.add(DECK_IMAGE_BACKGROUND_URL);
    const id = page.background.imageId;
    if (id) {
      const url = images[id];
      if (!url || !url.startsWith('https://images.swubase.com/user-files/'))
        throw new ToolFailure('An uploaded background is unavailable.', 409);
      urls.add(url);
    }
    for (const o of page.objects) {
      if (o.kind !== 'card') continue;
      const card = catalog[o.cardId],
        image = card?.variants?.[o.variantId]?.image;
      const name = image?.[o.face];
      if (!card || !name || !/^[-a-zA-Z0-9_]+\.(?:png|webp|jpe?g)$/i.test(name))
        throw new ToolFailure('A card image is unavailable. Choose a different printing.', 409);
      urls.add(getCardImageUrl(name)!);
      const entry = cards.get(o.cardId) ?? { name: card.name, variants: Object.create(null) };
      entry.variants[o.variantId] = { image };
      cards.set(o.cardId, entry);
    }
  }
  return { catalog: Object.fromEntries(cards), urls: [...urls] };
}
let active = 0;
export async function renderCanvas(
  draft: CanvasDraft,
  target: Target,
  catalog: CardList,
  images: CanvasImages,
  format: 'preview' | 'png' | 'webp' | 'pdf',
) {
  const pages = renderPages(draft, target);
  const frames = target.scope === 'presentation' ? pages.map(p => [p]) : [pages];
  if (frames.length > 1 && format !== 'pdf' && format !== 'webp')
    throw new ToolFailure('Choose one page or everything for an image.');
  if (active >= 2) throw new ToolFailure('Canvas renderer busy. Retry shortly.', 429, 5);
  active++;
  const controller = new AbortController();
  const signal = controller.signal;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const timeout = setTimeout(() => {
    controller.abort();
    void browser?.close().catch(() => {});
  }, 90000);
  try {
    const script = await (bundle ??= buildScene().catch(error => {
      bundle = undefined;
      throw error;
    }));
    browser = await chromium.launch({
      executablePath: process.env.MCP_CHROMIUM_PATH,
      headless: true,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '/tmp' },
    });
    const tab = await browser.newPage({ serviceWorkers: 'block' });
    const assets = new Map<string, Asset>();
    await tab.route('**/*', route => {
      const item = assets.get(route.request().url());
      return item && route.request().method() === 'GET' ? route.fulfill(item) : route.abort();
    });
    await tab.addScriptTag({ content: script });
    const output: Buffer[] = [];
    let total = 0,
      assetSize = 0;
    const pdf = format === 'pdf' ? await PDFDocument.create() : undefined;
    const dimensions = [];
    let metrics: Metrics = [];
    for (const slides of frames) {
      signal.throwIfAborted();
      const page = slides[0];
      const area = target.scope === 'everything' ? stackArea(slides) : viewArea(page, 'page');
      const size = outputSize(area);
      if (format === 'preview' && size.width > 1280) {
        size.height = Math.max(1, Math.round((size.height * 1280) / size.width));
        size.width = 1280;
      }
      dimensions.push(size);
      const scene = sceneData(slides, catalog, images);
      const pending = scene.urls.filter(url => !assets.has(url));
      async function load() {
        while (pending.length) {
          const url = pending.pop()!;
          const item = await asset(url, signal);
          assetSize += item.body.length;
          if (assetSize > 96 * MiB)
            throw new ToolFailure('Too much artwork. Render fewer pages.', 413);
          assets.set(url, item);
        }
      }
      await Promise.all(Array.from({ length: Math.min(pending.length, 6) }, load));
      await tab.setViewportSize(size);
      await tab.evaluate(
        props =>
          (
            window as Window &
              typeof globalThis & { renderCanvas: (props: unknown) => Promise<void> }
          ).renderCanvas(props),
        { page, slides, title: draft.title, images, catalog: scene.catalog, area },
      );
      const raster = await tab.screenshot(
        format === 'pdf' || format === 'preview' ? { type: 'jpeg', quality: 94 } : { type: 'png' },
      );
      if (format === 'preview') metrics = await inspectText(tab);
      const bytes =
        format === 'webp' ? await sharp(raster).webp({ quality: 94 }).toBuffer() : raster;
      total += bytes.length;
      if (total > 64 * MiB)
        throw new ToolFailure('Rendered output is too large. Export fewer pages.', 413);
      if (pdf) {
        const image = await pdf.embedJpg(bytes);
        const sheet = pdf.addPage([size.width / 2, size.height / 2]);
        sheet.drawImage(image, { width: sheet.getWidth(), height: sheet.getHeight() });
      } else output.push(bytes);
    }
    if (pdf) output.push(Buffer.from(await pdf.save()));
    return { output, dimensions, metrics, pageIds: pages.map(p => p.id) };
  } catch (error) {
    if (error instanceof ToolFailure) throw error;
    if (signal.aborted) throw new ToolFailure('Canvas rendering timed out. Try fewer slides.', 504);
    throw new ToolFailure(
      'Could not render the canvas. Check artwork availability and retry.',
      503,
    );
  } finally {
    clearTimeout(timeout);
    controller.abort();
    await browser?.close().catch(() => {});
    active--;
  }
}

// Render sequentially so one comparison never occupies both renderer slots.
export async function sideBySide(
  before: CanvasDraft,
  after: CanvasDraft,
  fromTarget: Target,
  toTarget: Target,
  catalog: CardList,
  images: CanvasImages,
) {
  const left = await renderCanvas(before, fromTarget, catalog, images, 'preview');
  const right = await renderCanvas(after, toTarget, catalog, images, 'preview');
  const frames = [left, right];
  const width = Math.max(...frames.map(r => r.dimensions[0].width)),
    height = Math.max(...frames.map(r => r.dimensions[0].height));
  const bytes = await sharp({
    create: { width: width * 2 + 10, height, channels: 3, background: '#22272b' },
  })
    .composite(
      frames.map((r, i) => ({
        input: r.output[0],
        left: i * (width + 10) + Math.floor((width - r.dimensions[0].width) / 2),
        top: Math.floor((height - r.dimensions[0].height) / 2),
      })),
    )
    .jpeg({ quality: 90 })
    .toBuffer();
  return {
    image: { type: 'image' as const, mimeType: 'image/jpeg', data: bytes.toString('base64') },
    review: renderPages(after, toTarget).map(page => composition(page, right.metrics)),
  };
}
