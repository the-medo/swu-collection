import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { visiblePages, type CanvasDraft } from '../../../../../shared/types/canvas.ts';
import { stackArea } from '../../../../../shared/canvas/slides.ts';
import { viewArea } from '../../../../../shared/canvas/view.ts';
import type { CardList } from '../../../../../lib/swu-resources/types.ts';
import { CanvasScene } from './CanvasScene';
import type { ReportProgress } from '@/api/canvases/sharing';
import { canvasImage } from './canvasImage';

// Always render the acknowledged revision, independent of the current selection,
// camera and any edits made while uploading. The visitor never receives the scene.
export async function renderSaved(
  draft: CanvasDraft,
  link: { scope: 'page' | 'everything'; pageId?: string | null },
  catalog: CardList,
  signal: AbortSignal,
  format: 'png' | 'jpeg' = 'png',
) {
  const pages = visiblePages(draft.document);
  const all = link.scope === 'everything';
  const page = all ? pages[0] : pages.find(p => p.id === link.pageId);
  if (!page) return;
  const area = all ? stackArea(pages) : viewArea(page, 'page');
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    flushSync(() =>
      root.render(
        <CanvasScene
          page={page}
          slides={all ? pages : undefined}
          area={area}
          images={draft.document.images}
          title={draft.title}
          catalog={catalog}
          thumbnail
        />,
      ),
    );
    const { file, missing } = await canvasImage(node.querySelector('svg')!, area, signal, format);
    if (missing.length) throw Error('Some artwork is unavailable.');
    return file;
  } finally {
    root.unmount();
  }
}

export async function slideImages(
  draft: CanvasDraft,
  catalog: CardList,
  signal: AbortSignal,
  report: ReportProgress,
  previous?: CanvasDraft,
) {
  const slides: File[] = [];
  let bytes = 0;
  const pages = visiblePages(draft.document);
  for (const [i, page] of pages.entries()) {
    const { id } = page;
    if (
      previous &&
      previous.document.pages.length === pages.length &&
      previous.title === draft.title &&
      previous.document.pages[i] === page
    ) {
      slides.push(new File([], 'unchanged'));
      continue;
    }
    signal.throwIfAborted();
    report({ phase: 'rendering', slide: i + 1, total: pages.length });
    const file = await renderSaved(draft, { scope: 'page', pageId: id }, catalog, signal, 'jpeg');
    signal.throwIfAborted();
    if (!file) throw Error('A slide could not be rendered.');
    bytes += file.size;
    if (bytes > 63_900_000) throw Error('The rendered slides exceed 64 MB.');
    slides.push(file);
  }
  return slides;
}
