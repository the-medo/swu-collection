import type { CardList } from '../../../lib/swu-resources/types.ts';
import { indexCardPrintings, type CardPrinting } from '../../../shared/lib/cardGroupPrintings.ts';
import { getSetCardBatches, getSetPrintings } from '../../../shared/lib/setCardBatches.ts';
import { getBatchMembershipHash } from '../../../shared/lib/setBatchMembership.ts';
import {
  getCardGroupBatches,
  type CardPriceBatch,
  type PriceableCardGroup,
} from '../../../shared/lib/cardGroupBatches.ts';
import { SwuSet } from '../../../types/enums.ts';
import {
  batchPriceFinish,
  getPrintingFinishes,
  type BatchPriceImport,
  type PriceFinish,
} from './priceQuotes.ts';

function aliasKey({ card, variant }: CardPrinting) {
  return JSON.stringify([card.cardId, variant.swuId, variant.set, variant.cardNo]);
}

function priceInCents(price: string | null): bigint | null {
  if (price === null || !/^\d+\.\d{2}$/.test(price)) return null;
  const cents = BigInt(price.replace('.', ''));
  return cents > 0n ? cents : null;
}

export async function computeBatchPrices(
  input: BatchPriceImport,
  cards: CardList,
  groups: readonly PriceableCardGroup[] = [],
  groupCatalog: CardList = cards,
) {
  const printingIndex = indexCardPrintings(cards);
  const printings = [...printingIndex.values()];
  const aliases = new Map<string, CardPrinting[]>();
  for (const printing of printings) {
    const key = aliasKey(printing);
    const group = aliases.get(key) ?? [];
    group.push(printing);
    aliases.set(key, group);
  }
  for (const group of aliases.values()) {
    group.sort((a, b) => a.variant.variantId.localeCompare(b.variant.variantId));
  }
  const quotes = new Map(
    input.prices.map(quote => [
      JSON.stringify([quote.cardId, quote.variantId, quote.finish]),
      priceInCents(quote.price),
    ]),
  );
  const batches: CardPriceBatch[] = Object.values(SwuSet)
    .flatMap(set => getSetCardBatches(printings, set))
    .filter(batch => batch.printings.length > 0);

  // Membership understands previews; quote lookup stays on the official printing index.
  const groupPrintingIndex =
    groupCatalog === cards ? printingIndex : indexCardPrintings(groupCatalog);
  batches.push(...groups.flatMap(group => getCardGroupBatches(group, groupPrintingIndex)));

  return Promise.all(
    batches.map(async batch => {
      let total = 0n;
      let pricedCount = 0;
      const isGroup = 'groupId' in batch;
      const members = isGroup ? batch.variantIds.map(id => printingIndex.get(id)) : batch.printings;
      const finish: PriceFinish = isGroup
        ? batch.finish === 'foil'
          ? 'foil'
          : 'normal'
        : batchPriceFinish[batch.variant];
      for (const member of members) {
        if (
          !member ||
          (isGroup && !getPrintingFinishes(member.variant, member.card.variants).includes(finish))
        )
          continue;
        const candidates = [member, ...(aliases.get(aliasKey(member)) ?? [])];
        for (const candidate of candidates) {
          if (
            isGroup
              ? !getPrintingFinishes(candidate.variant, candidate.card.variants).includes(finish)
              : !getSetPrintings([candidate], batch.setCode, batch.category, batch.variant).length
          )
            continue;
          const price = quotes.get(
            JSON.stringify([candidate.card.cardId, candidate.variant.variantId, finish]),
          );
          if (price == null) continue;
          total += price;
          pricedCount += 1;
          break;
        }
      }
      return {
        batchId: batch.id,
        sourceType: input.sourceType,
        priceDay: input.priceDay,
        subtotal: pricedCount
          ? `${total / 100n}.${(total % 100n).toString().padStart(2, '0')}`
          : null,
        memberCount: members.length,
        pricedCount,
        membershipHash: await getBatchMembershipHash(batch),
      };
    }),
  );
}
