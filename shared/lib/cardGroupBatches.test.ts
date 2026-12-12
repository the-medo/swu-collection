import { expect, test } from 'bun:test';
import { getCardGroupBatch } from './cardGroupBatches.ts';
import { getBatchMembershipHash } from './setBatchMembership.ts';

const group = { id: 'group-id', title: 'Prize Wall', variantIds: ['second', 'missing', 'first'] };
test('group IDs and membership survive renaming/reordering but distinguish finishes and missing members', async () => {
  const batch = getCardGroupBatch(group);
  expect(batch.id).toBe('group:group-id:nonfoil');
  const hash = await getBatchMembershipHash(batch);
  expect(
    await getBatchMembershipHash(
      getCardGroupBatch({
        ...group,
        title: 'Renamed',
        variantIds: [...group.variantIds].reverse(),
      }),
    ),
  ).toBe(hash);
  expect(await getBatchMembershipHash(getCardGroupBatch(group, 'foil'))).not.toBe(hash);
  expect(
    await getBatchMembershipHash(getCardGroupBatch({ ...group, variantIds: ['first', 'second'] })),
  ).not.toBe(hash);
});

test('finish membership excludes incompatible printings, retains missing IDs and omits impossible batches', async () => {
  const { cardList } = await import('../../server/db/lists.ts');
  const { indexCardPrintings } = await import('./cardGroupPrintings.ts');
  const { getCardGroupBatches } = await import('./cardGroupBatches.ts');
  const { getPrintingFinishes } = await import('./cardPrintingFinishes.ts');
  const index = indexCardPrintings(cardList);
  const showcase = [...index.values()].find(p => p.variant.variantName === 'Showcase')!;
  const onlyFoil = { ...group, variantIds: [showcase.variant.variantId] };
  expect(getCardGroupBatches(onlyFoil, index).map(b => b.finish)).toEqual(['foil']);
  const unresolved = getCardGroupBatches(
    { ...onlyFoil, variantIds: [...onlyFoil.variantIds, 'missing'] },
    index,
  );
  expect(unresolved.find(b => b.finish === 'nonfoil')?.variantIds).toEqual(['missing']);
  expect(unresolved.find(b => b.finish === 'foil')?.variantIds).toHaveLength(2);
  const promo = {
    ...showcase.variant,
    variantName: 'Special Promo',
    hasFoil: false,
    hasNonfoil: false,
  };
  expect(getPrintingFinishes(promo)).toEqual(['normal', 'foil']);
  expect(
    getPrintingFinishes(promo, { sibling: { ...promo, variantName: 'Special Promo Foil' } }),
  ).toEqual(['normal']);
  expect(getPrintingFinishes({ ...promo, variantName: 'Hyperspace' })).toEqual(['normal']);
});
