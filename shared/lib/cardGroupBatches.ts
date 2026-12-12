import type { CardPrinting } from './cardGroupPrintings.ts';
import { getPrintingFinishes } from './cardPrintingFinishes.ts';
import { z } from 'zod';
import type { CardGroup } from '../../types/CardGroup.ts';
import type { SetCardBatch } from './setCardBatches.ts';

export const cardGroupPriceFinish = z.enum(['nonfoil', 'foil']);
export type CardGroupPriceFinish = z.infer<typeof cardGroupPriceFinish>;
export type PriceableCardGroup = Pick<CardGroup, 'id' | 'title' | 'variantIds'>;

export interface CardGroupBatch {
  id: `group:${string}:${CardGroupPriceFinish}`;
  name: string;
  groupId: string;
  finish: CardGroupPriceFinish;
  variantIds: string[];
}
export type CardPriceBatch = SetCardBatch | CardGroupBatch;

export function getCardGroupBatch(
  group: PriceableCardGroup,
  finish: CardGroupPriceFinish = 'nonfoil',
): CardGroupBatch {
  return {
    id: `group:${group.id}:${finish}`,
    name: `${group.title} · ${finish === 'foil' ? 'Foil' : 'Non-foil'}`,
    groupId: group.id,
    finish,
    variantIds: [...new Set(group.variantIds)],
  };
}

/** Missing IDs remain unpriced members; known incompatible printings are excluded. */
export function getCardGroupBatches(
  group: PriceableCardGroup,
  printings: ReadonlyMap<string, CardPrinting>,
): CardGroupBatch[] {
  return (['nonfoil', 'foil'] as const)
    .map(finish => {
      const batch = getCardGroupBatch(group, finish);
      batch.variantIds = batch.variantIds.filter(id => {
        const printing = printings.get(id);
        return (
          !printing ||
          getPrintingFinishes(printing.variant, printing.card.variants).includes(
            finish === 'foil' ? 'foil' : 'normal',
          )
        );
      });
      return batch;
    })
    .filter(batch => batch.variantIds.length > 0);
}
