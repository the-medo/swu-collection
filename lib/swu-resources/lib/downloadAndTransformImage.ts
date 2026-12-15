import { join } from 'path';
import { mkdir, writeFile } from 'fs/promises';
import sharp from 'sharp';
import type { OfficialRequest } from './fetchWithRetry.ts';

const MAX_WEBP_DIMENSION = 419;

export async function downloadAndTransformImage(
  url: string,
  filename: string,
  output: string,
  request: OfficialRequest,
  horizontal = false,
) {
  const pngPath = join(output, 'images/png');
  const webpPath = join(output, 'images/webp');
  const png = join(pngPath, filename + '.png');
  const webp = join(webpPath, filename + '.webp');
  // A corrected printing can have a new CDN URL but the same persisted filename.
  const source = Bun.file(png + '.url');
  const cached =
    (await Bun.file(png).exists()) && (await source.exists()) && (await source.text()) === url;
  const input = cached ? png : Buffer.from(await (await request(url)).arrayBuffer());
  const image = sharp(input);
  // The CDN stores some landscape cards (e.g. HMW bases) on their left side.
  if (horizontal) {
    const { width, height } = await image.metadata();
    if (width < height) image.rotate(90);
  }
  await mkdir(webpPath, { recursive: true });
  const { width, height } = await image
    .resize({
      width: MAX_WEBP_DIMENSION,
      height: MAX_WEBP_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .toFile(webp);
  // Don't leave an HTTP error page or partially decoded download in the PNG cache.
  if (typeof input !== 'string') {
    await mkdir(pngPath, { recursive: true });
    await writeFile(png, input);
    await writeFile(png + '.url', url);
  }
  return { horizontal: width > height };
}
