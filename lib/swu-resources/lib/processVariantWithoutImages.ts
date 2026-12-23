import { setInfo } from '../set-info.ts';
import { SwuSet } from '../../../types/enums.ts';
import type { CardVariant } from '../types.ts';
import type { Printing } from './officialApi.ts';
import { variantFilename } from './variantFilename.ts';

// The new site groups weekly play codes together. Reuse an existing printing's
// stored code below, especially for sets split between e.g. jtlp and jtlw.
const weeklyCodes: Record<string, string> = {
  jtlwp: 'jtlp',
  lofwp: 'lofp',
  secwp: 'secp',
  lawwp: 'lawp',
  ashwp: 'ashp',
  hmwwp: 'hmwp',
};

export function processVariantWithoutImages(
  printing: Printing,
  cardId: string,
  previous: CardVariant[] = [],
): CardVariant {
  const code = printing.set.code.toLowerCase();
  const set = (weeklyCodes[code] ?? code) as SwuSet;
  const info = setInfo[set];
  const variantName = printing.variantType.name;
  const cardNo = printing.cardNumber;
  const swuId = printing.legacyId ?? printing.id;
  // Older sets put special treatments in distinct numbered series. From
  // Homeworlds on, alternate printings use the main series too.
  const baseSet =
    !info ||
    info.sortValue >= setInfo[SwuSet.HMW].sortValue ||
    ['standard', 'reprint'].includes(printing.printingType.slug) ||
    (info.sortValue < setInfo[SwuSet.JTL].sortValue && cardNo > info.cardCount);
  const variant: CardVariant = {
    swuId,
    set,
    cardNo,
    baseSet,
    variantName,
    fullSetName: baseSet ? printing.set.name : `${printing.set.name} - ${variantName}`,
    hasFoil: printing.hasFoil,
    hasNonfoil: !printing.hasFoil,
    artist: printing.artist?.name ?? '',
    variantId: '',
    image: { front: '', back: null },
  };
  variant.variantId = variantFilename(variant, cardId);

  const matches = previous.filter(v => v.swuId === swuId || v.swuId === printing.id);
  const exact = previous.find(v => v.variantId === variant.variantId);
  // Several older promo treatments shared a numeric ID. Only disambiguate by
  // a unique treatment or an exact saved ID, never by catalog iteration order.
  const sameTreatment = matches.filter(v => v.variantName === variantName);
  const old =
    matches.length > 1
      ? sameTreatment.length === 1
        ? sameTreatment[0]
        : exact
      : (matches[0] ?? exact);
  if (matches.length > 1 && (!old || !matches.includes(old))) {
    throw new Error(`Ambiguous existing printing ${swuId} for ${cardId}`);
  }
  if (exact && (old !== exact || (!matches.length && exact.variantName !== variantName))) {
    throw new Error(`Conflicting printing identities for ${variant.variantId}`);
  }
  if (old) {
    if (old.cardNo !== cardNo || (old.set !== set && !weeklyCodes[code])) {
      throw new Error(`Set or number changed for ${old.variantId}. Review before replacing it.`);
    }
    // Preserve the saved printing identity, classification and finish conventions.
    return {
      ...old,
      swuId: printing.legacyId ?? old.swuId,
      artist: printing.artist?.name ?? old.artist,
      image: variant.image,
    };
  }
  if (!variant.artist) throw new Error(`Missing artist for ${printing.id}`);
  return variant;
}
