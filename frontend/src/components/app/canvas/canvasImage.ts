import { canvasAsset } from '@/api/canvases/sharing';
import { DECK_IMAGE_BACKGROUND_URL } from '@/lib/deckImageStyle';
import { SWU_CARD_IMAGE_BASE_URL } from '@/components/app/global/cardImageLib';
import { outputSize, type ViewArea } from '../../../../../shared/canvas/view.ts';

export { outputSize };

async function inlineAsset(href: string, signal: AbortSignal, backgroundId?: string) {
  if (/^data:image\/(webp|jpeg);base64,/.test(href)) return href;
  if (
    !backgroundId &&
    href !== DECK_IMAGE_BACKGROUND_URL &&
    !href.startsWith(SWU_CARD_IMAGE_BASE_URL + '/')
  )
    return;
  const file =
    href === DECK_IMAGE_BACKGROUND_URL ? 'grain' : href.slice(SWU_CARD_IMAGE_BASE_URL.length + 1);
  if (!backgroundId && file !== 'grain' && !/^[a-zA-Z0-9_-]+\.(?:png|webp|jpe?g)$/i.test(file))
    return;
  const blob = await canvasAsset(file, signal, backgroundId);
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the artwork.'));
    reader.readAsDataURL(blob);
  });
}

// Rasterize a separate copy of the clean viewer. The exported file contains
// only pixels within its viewBox, never the SVG or the editable document.
export async function canvasImage(
  scene: SVGSVGElement,
  area: ViewArea,
  signal: AbortSignal,
  format: 'png' | 'jpeg' | 'webp' = 'png',
  size = outputSize(area),
) {
  const svg = scene.cloneNode(true) as SVGSVGElement;
  const { width, height } = size;
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  const images = Array.from(svg.querySelectorAll('image'));
  const sources = new Map(images.map(el => [el.getAttribute('href')!, el.dataset.backgroundId]));
  const urls = [...sources.keys()];
  const embedded = new Map<string, string>();
  const missing = new Set<string>();
  async function load() {
    while (urls.length) {
      signal.throwIfAborted();
      const url = urls.pop()!;
      try {
        const image = await inlineAsset(url, signal, sources.get(url));
        if (image) embedded.set(url, image);
      } catch {
        // The scene already draws the card name and a solid background
        // underneath the art. Preserve those fallbacks if the CDN is down.
        signal.throwIfAborted();
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(urls.length, 6) }, load));
  // Slides can share a page-sized image. Keep a single copy of each texture.
  const backgrounds = new Map<string, string>();
  for (const el of images) {
    el.style.removeProperty('display');
    const href = el.getAttribute('href')!;
    const data = embedded.get(href);
    if (data && el.id && (href === DECK_IMAGE_BACKGROUND_URL || el.dataset.backgroundId)) {
      const key = href + ':' + el.getAttribute('opacity');
      const existing = backgrounds.get(key);
      if (existing) {
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#' + existing);
        el.replaceWith(use);
        continue;
      }
      backgrounds.set(key, el.id);
    }
    if (data) el.setAttribute('href', data);
    else {
      missing.add(
        el.closest('[data-kind=card]')?.querySelector('text')?.textContent || 'Background texture',
      );
      el.remove();
    }
  }
  signal.throwIfAborted();
  const xml = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The image is too large for this device.');
    context.drawImage(img, 0, 0, width, height);
    const file = await new Promise<File>((resolve, reject) =>
      canvas.toBlob(
        blob =>
          blob?.type === 'image/' + format
            ? resolve(new File([blob], 'canvas.' + format, { type: 'image/' + format }))
            : reject(new Error('This device could not export that image format or size.')),
        'image/' + format,
        0.95,
      ),
    );
    return { file, missing: [...missing] };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function downloadImage(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.download = file.name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
