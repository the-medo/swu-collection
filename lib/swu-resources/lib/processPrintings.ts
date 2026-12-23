import { setInfo } from '../set-info.ts';
import type { CardDataWithVariants, CardListVariants, CardVariant } from '../types.ts';
import type { Printing } from './officialApi.ts';
import { processVariantWithoutImages } from './processVariantWithoutImages.ts';

export type StoredCard = CardDataWithVariants<CardListVariants>;

export function processPrintings(
  printings: Printing[],
  cardId: string,
  previous?: Pick<StoredCard, 'set' | 'variants'>,
) {
  const old = Object.values(previous?.variants ?? {}).filter((v): v is CardVariant => !!v);
  const variants: CardVariant[] = [];
  let set = previous?.set;
  const paired = new Set<string>();
  for (const p of printings) {
    if (paired.has(p.id)) continue;
    // Pair only matching finishes. Distinct promos can share a set and number.
    const treatment = p.variantType.name.replace(/ Foil$/, '');
    const pair =
      ['Standard', 'Hyperspace'].includes(treatment) &&
      printings.find(
        other =>
          other.set.id === p.set.id &&
          other.cardNumber === p.cardNumber &&
          other.hasFoil !== p.hasFoil &&
          other.variantType.name.replace(/ Foil$/, '') === treatment,
      );
    const source = pair && p.hasFoil ? pair : p;
    const variant = processVariantWithoutImages(source, cardId, old);
    if (pair) {
      paired.add(pair.id);
      variant.hasFoil = true;
      variant.hasNonfoil = true;
    }
    variant.image = { front: source.cardImage.url, back: source.reverse?.cardImage?.url ?? null };
    variant.front = { horizontal: source.orientation === 'horizontal' };
    if (variant.image.back && source.reverse?.orientation) {
      variant.back = { horizontal: source.reverse.orientation === 'horizontal' };
    }
    if (previous?.variants[variant.variantId]?.image.back && !variant.image.back) {
      throw new Error(`Missing reverse image for ${variant.variantId}`);
    }
    // mergeCardData validates numeric ID collisions while retaining known legacy aliases.
    if (variants.some(v => v.variantId === variant.variantId)) {
      throw new Error(`Duplicate printing or image name for ${variant.variantId}`);
    }
    variants.push(variant);
    const currentOrder = set ? setInfo[set]?.sortValue : undefined;
    if ((setInfo[variant.set]?.sortValue ?? 0) > (currentOrder ?? 0)) set = variant.set;
  }
  if (!variants.length) throw new Error(`No published printings for ${cardId}`);
  if (!set || !setInfo[set]) throw new Error(`No known playable set for ${cardId}`);
  return { set, variants };
}
