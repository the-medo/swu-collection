import { downloadAndTransformImage } from './downloadAndTransformImage.ts';
import type { OfficialRequest } from './fetchWithRetry.ts';
import type { CardVariant } from '../types.ts';

export async function downloadAndTransformVariantImages(
  variant: CardVariant,
  output: string,
  request: OfficialRequest,
  previous?: CardVariant,
) {
  for (const side of ['front', 'back'] as const) {
    const url = variant.image[side];
    if (!url) continue;
    const filename = previous?.image[side] ?? `${variant.variantId}-${side}.webp`;
    if (!/^[a-z0-9-]+\.webp$/.test(filename)) throw new Error(`Invalid image name ${filename}`);
    variant[side] = await downloadAndTransformImage(
      url,
      filename.slice(0, -5),
      output,
      request,
      variant[side]?.horizontal,
    );
    variant.image[side] = filename;
  }
}
