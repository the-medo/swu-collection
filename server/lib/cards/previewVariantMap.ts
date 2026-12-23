import type { CardDataWithVariants, CardListVariants } from '../../../lib/swu-resources/types.ts';
import { selectDefaultVariant } from './selectDefaultVariant.ts';

export function buildPreviewVariantIdMap(
  preview: CardDataWithVariants<CardListVariants>,
  official: CardDataWithVariants<CardListVariants>,
): Record<string, string> {
  const officialVariants = Object.values(official.variants).filter(variant => !!variant);
  const officialDefaultVariantId = selectDefaultVariant(official);
  const previewDefaultVariantId = selectDefaultVariant(preview);

  return Object.fromEntries(
    Object.entries(preview.variants).map(([previewVariantId, previewVariant]) => {
      const matchingOfficialVariant = officialVariants.find(
        officialVariant => officialVariant.variantName === previewVariant?.variantName,
      );

      if (matchingOfficialVariant) {
        return [previewVariantId, matchingOfficialVariant.variantId];
      }

      if (previewVariantId === previewDefaultVariantId && officialDefaultVariantId) {
        return [previewVariantId, officialDefaultVariantId];
      }

      return [previewVariantId, officialDefaultVariantId ?? previewVariantId];
    }),
  );
}
