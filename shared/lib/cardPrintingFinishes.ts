import type { CardListVariants, CardVariant } from '../../lib/swu-resources/types.ts';

export type PriceFinish = 'normal' | 'foil';

/** Catalog treatment names take precedence over incomplete finish flags. */
export function getPrintingFinishes(
  variant: CardVariant,
  siblings: CardListVariants = {},
): PriceFinish[] {
  if (/Foil|Showcase|Serialized Prestige/.test(variant.variantName)) return ['foil'];
  if (variant.variantName === 'Standard Prestige') return ['normal'];
  if (variant.hasFoil && variant.hasNonfoil) return ['normal', 'foil'];
  if (variant.hasFoil) return ['foil'];
  if (variant.hasNonfoil) return ['normal'];
  // These names denote the non-foil treatment unless the flags explicitly share finishes.
  // A separately named foil sibling also establishes that a promo is non-foil.
  if (
    ['Standard', 'Hyperspace', 'Weekly Play', 'OP Promo'].includes(variant.variantName) ||
    Object.values(siblings).some(
      sibling =>
        sibling?.set === variant.set && sibling.variantName === `${variant.variantName} Foil`,
    )
  )
    return ['normal'];
  // Other promos (e.g. SQ Prize Wall) have unknown finishes. Probe explicit provider
  // buckets, but never classify their products as exclusively foil for fallback pricing.
  return ['normal', 'foil'];
}
