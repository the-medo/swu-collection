import { and, eq, inArray } from 'drizzle-orm';
import { previewCard } from '../../db/schema/preview_card.ts';
import { buildPreviewVariantIdMap } from '../cards/previewVariantMap.ts';
import type { CardList } from '../../../lib/swu-resources/types.ts';
import type { CanvasDraft } from '../../../shared/types/canvas.ts';
import type { Database } from '../creators/types.ts';

// A draft from an older tab may still use the preview IDs that triggered
// the revision conflict. Reuse the official migration's printing rules.
export async function recoverMigratedCards(tx: Database, draft: CanvasDraft, catalog: CardList) {
  const cards = draft.document.pages.flatMap(page => page.objects.filter(o => o.kind === 'card'));
  const outdated = cards.filter(o => {
    const card = catalog[o.cardId];
    return card?.preview || !card?.variants?.[o.variantId]?.image?.front;
  });
  if (!outdated.length) return;
  const rows = await tx
    .select({
      cardId: previewCard.cardId,
      officialCardId: previewCard.officialCardId,
      payload: previewCard.payload,
    })
    .from(previewCard)
    .where(
      and(
        eq(previewCard.status, 'migrated'),
        inArray(previewCard.cardId, [...new Set(outdated.map(o => o.cardId))]),
      ),
    );
  for (const row of rows) {
    const official = row.officialCardId && catalog[row.officialCardId];
    if (!official || official.preview) continue;
    const variants = buildPreviewVariantIdMap(row.payload, official);
    for (const card of outdated) {
      if (
        card.cardId !== row.cardId ||
        !Object.prototype.hasOwnProperty.call(variants, card.variantId)
      )
        continue;
      card.cardId = official.cardId;
      card.variantId = variants[card.variantId];
    }
  }
}
