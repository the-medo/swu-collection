import type { CardList } from '../../lib/swu-resources/types.ts';
import type { CanvasDraft } from '../types/canvas.ts';

// Missing printings already on a saved canvas may remain until replaced.
export function checkPrintings(
  draft: CanvasDraft,
  catalog: CardList,
  current?: CanvasDraft['document'],
) {
  const placements = draft.document.pages.flatMap(page =>
    page.objects.filter(o => o.kind === 'card'),
  );
  const existing =
    current?.pages.flatMap(page => page.objects.filter(o => o.kind === 'card')) ?? [];
  const previews = new Set<string>();
  for (const o of placements) {
    const card = catalog[o.cardId],
      variant = card?.variants?.[o.variantId];
    if (
      !variant?.image?.front ||
      (o.face === 'back' && (card?.type !== 'Leader' || !variant.image.back))
    ) {
      if (
        existing.some(
          p => p.cardId === o.cardId && p.variantId === o.variantId && p.face === o.face,
        )
      )
        continue;
      return null;
    }
    if (card?.preview) previews.add(o.cardId);
  }
  return [...previews];
}
