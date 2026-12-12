import { expect, test } from 'bun:test';
import { cardList } from '../../server/db/lists.ts';
import { getSetCardBatch } from './setCardBatches.ts';
import { getSetBatchMembershipHash } from './setBatchMembership.ts';
import { SwuSet } from '../../types/enums.ts';

test('membership hash has a fixed format, is order independent, and includes finish and identity', async () => {
  const card = Object.values(cardList)[0]!;
  const variant = Object.values(card.variants)[0]!;
  const batch = getSetCardBatch([], SwuSet.HMW, 'all');
  batch.printings = ['a', 'b'].map(id => ({
    card: { ...card, cardId: `card-${id}` },
    variant: { ...variant, variantId: `variant-${id}` },
  }));
  expect(await getSetBatchMembershipHash(batch)).toBe(
    '5b55d3bf80ddf9a02a3bf551fae9b59a329127f78fa3379e88efff104f69f575',
  );
  expect(
    await getSetBatchMembershipHash({ ...batch, printings: [...batch.printings].reverse() }),
  ).toBe(await getSetBatchMembershipHash(batch));
  expect(await getSetBatchMembershipHash({ ...batch, variant: 'standard-foil' })).not.toBe(
    await getSetBatchMembershipHash(batch),
  );
  expect(
    await getSetBatchMembershipHash({ ...batch, printings: batch.printings.slice(0, 1) }),
  ).not.toBe(await getSetBatchMembershipHash(batch));
});
