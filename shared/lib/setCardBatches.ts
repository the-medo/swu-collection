import { z } from 'zod';
import type { CardVariant } from '../../lib/swu-resources/types.ts';
import { setInfo, weeklyPromoSets } from '../../lib/swu-resources/set-info.ts';
import type { SwuSet } from '../../types/enums.ts';
import type { CardPrinting } from './cardGroupPrintings.ts';

export const setGalleryCategory = z.enum(['all', 'leaders', 'prestige', 'weekly']);
export type SetGalleryCategory = z.infer<typeof setGalleryCategory>;
// Showcase is a shortcut to Leaders / Showcase, including in older shared links.
export const setGalleryShortcut = z.enum(['all', 'leaders', 'showcases', 'prestige', 'weekly']);
export type SetGalleryShortcut = z.infer<typeof setGalleryShortcut>;
export const setGalleryLabels: Record<SetGalleryShortcut, string> = {
  all: 'All cards',
  leaders: 'Leaders',
  showcases: 'Showcases',
  prestige: 'Prestige',
  weekly: 'Weekly promo',
};
export const setGalleryVariant = z.enum([
  'standard',
  'standard-foil',
  'hyperspace',
  'hyperspace-foil',
  'showcase',
  'standard-prestige',
  'foil-prestige',
  'serialized-prestige',
  'weekly-play',
  'weekly-play-foil',
]);
export type SetGalleryVariant = z.infer<typeof setGalleryVariant>;
export const setGalleryVariantLabels: Record<SetGalleryVariant, string> = {
  standard: 'Standard',
  'standard-foil': 'Standard Foil',
  hyperspace: 'Hyperspace',
  'hyperspace-foil': 'Hyperspace Foil',
  showcase: 'Showcase',
  'standard-prestige': 'Standard Prestige',
  'foil-prestige': 'Foil Prestige',
  'serialized-prestige': 'Serialized Prestige',
  'weekly-play': 'Weekly Play',
  'weekly-play-foil': 'Weekly Play Foil',
};
export const setGalleryVariants: Record<SetGalleryCategory, readonly SetGalleryVariant[]> = {
  all: ['standard', 'standard-foil', 'hyperspace', 'hyperspace-foil'],
  leaders: ['standard', 'hyperspace', 'showcase'],
  prestige: ['standard-prestige', 'foil-prestige', 'serialized-prestige'],
  weekly: ['weekly-play', 'weekly-play-foil'],
};
export const setGallerySearchSchema = z.object({
  csCategory: setGalleryShortcut.default('all').catch('all'),
  csVariant: setGalleryVariant.optional().catch(undefined),
});

export function resolveSetGallerySelection(
  shortcut: SetGalleryShortcut,
  variant?: SetGalleryVariant,
): { category: SetGalleryCategory; variant: SetGalleryVariant } {
  const category = shortcut === 'showcases' ? 'leaders' : shortcut;
  return {
    category,
    variant:
      variant && setGalleryVariants[category].includes(variant)
        ? variant
        : shortcut === 'showcases'
          ? 'showcase'
          : setGalleryVariants[category][0],
  };
}

function matchesTreatment(variant: CardVariant, treatment: SetGalleryVariant) {
  const name = variant.variantName;
  // Earlier sets share a variant ID for both finishes. HMW also uses the
  // Hyperspace name for separate foil-only printings, distinguished by these flags.
  const nonfoil = !variant.hasFoil || variant.hasNonfoil;
  switch (treatment) {
    case 'standard':
      return name === 'Standard' && nonfoil;
    case 'standard-foil':
      return name === 'Standard Foil' || (name === 'Standard' && variant.hasFoil);
    case 'hyperspace':
      return name === 'Hyperspace' && nonfoil;
    case 'hyperspace-foil':
      return name === 'Hyperspace Foil' || (name === 'Hyperspace' && variant.hasFoil);
    case 'showcase':
      return name === 'Showcase';
    case 'standard-prestige':
      return name === 'Standard Prestige';
    case 'foil-prestige':
      return name === 'Foil Prestige';
    case 'serialized-prestige':
      return name.startsWith('Serialized Prestige');
    case 'weekly-play':
      return (name === 'Weekly Play' || name === 'OP Promo') && nonfoil;
    case 'weekly-play-foil':
      return (
        name === 'Weekly Play Foil' ||
        name === 'OP Promo Foil' ||
        ((name === 'Weekly Play' || name === 'OP Promo') && variant.hasFoil)
      );
  }
}

export function getGalleryVariantLabel(variant: CardVariant, treatment?: SetGalleryVariant) {
  const sharedFinishName = ['Standard', 'Hyperspace', 'Weekly Play', 'OP Promo'].includes(
    variant.variantName,
  );
  const showingFoil = treatment?.endsWith('-foil') || (variant.hasFoil && !variant.hasNonfoil);
  return sharedFinishName && showingFoil ? `${variant.variantName} Foil` : variant.variantName;
}

export function getSetPrintings(
  printings: CardPrinting[],
  set: SwuSet,
  shortcut: SetGalleryShortcut,
  treatment?: SetGalleryVariant,
) {
  const { category, variant: selectedVariant } = resolveSetGallerySelection(shortcut, treatment);
  const matching = printings
    .filter(({ card, variant }) => {
      if (card.type === 'Token') return false;
      const belongsToSet =
        category === 'weekly' ? weeklyPromoSets[set]?.includes(variant.set) : variant.set === set;
      return (
        belongsToSet &&
        (category !== 'leaders' || card.type === 'Leader') &&
        matchesTreatment(variant, selectedVariant)
      );
    })
    .sort(
      (a, b) =>
        a.variant.cardNo - b.variant.cardNo ||
        a.variant.variantId.localeCompare(b.variant.variantId),
    );
  if (category !== 'all' && category !== 'leaders') return matching;
  // Older catalog entries can contain duplicate IDs for the same printing.
  const seenCards = new Set<string>();
  return matching.filter(({ card }) => {
    if (seenCards.has(card.cardId)) return false;
    seenCards.add(card.cardId);
    return true;
  });
}

export interface SetCardBatch {
  id: `set:${SwuSet}:${SetGalleryCategory}:${SetGalleryVariant}`;
  name: string;
  setCode: SwuSet;
  category: SetGalleryCategory;
  variant: SetGalleryVariant;
  printings: CardPrinting[];
}

// Persist this canonical ID for prices. Display names can change independently.
export function getSetCardBatch(
  printings: CardPrinting[],
  set: SwuSet,
  shortcut: SetGalleryShortcut,
  treatment?: SetGalleryVariant,
): SetCardBatch {
  const { category, variant } = resolveSetGallerySelection(shortcut, treatment);
  const label = category === 'leaders' && variant === 'showcase' ? 'showcases' : category;
  return {
    id: `set:${set}:${category}:${variant}`,
    name: `${setInfo[set].name} — ${setGalleryLabels[label]} · ${setGalleryVariantLabels[variant]}`,
    setCode: set,
    category,
    variant,
    printings: getSetPrintings(printings, set, category, variant),
  };
}

// Include empty batches so a directly linked gallery still has an identity.
export function getSetCardBatches(printings: CardPrinting[], set: SwuSet): SetCardBatch[] {
  return setGalleryCategory.options.flatMap(category =>
    setGalleryVariants[category].map(variant => getSetCardBatch(printings, set, category, variant)),
  );
}
