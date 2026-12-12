import { expect, test } from 'bun:test';
import { cardList } from '../../db/lists.ts';
import { indexCardPrintings } from '../../../shared/lib/cardGroupPrintings.ts';
import { getSetCardBatch } from '../../../shared/lib/setCardBatches.ts';
import { SwuSet } from '../../../types/enums.ts';
import { CardPriceSourceType } from '../../../types/CardPrices.ts';
import { computeBatchPrices } from './setBatchPricing.ts';
import { getPrintingFinishes } from './priceQuotes.ts';
import type { BatchPriceImport, BatchPriceQuote } from './priceQuotes.ts';

const printings = [...indexCardPrintings(cardList).values()];
const compute = (prices: BatchPriceQuote[]) =>
  computeBatchPrices(
    {
      sourceType: CardPriceSourceType.CARDMARKET,
      priceDay: '2098-01-02',
      prices,
    },
    cardList,
  );

test('exact cents, coverage, missing quotes and separate Prestige finishes', async () => {
  const members = getSetCardBatch(printings, SwuSet.HMW, 'prestige').printings;
  const rows = await compute(
    members.slice(0, 3).map((p, index) => ({
      cardId: p.card.cardId,
      variantId: p.variant.variantId,
      finish: 'normal',
      price: ['0.10', '0.20', '0.00'][index],
    })),
  );
  expect(rows.find(r => r.batchId === 'set:hmw:prestige:standard-prestige')).toMatchObject({
    subtotal: '0.30',
    memberCount: 48,
    pricedCount: 2,
  });
  expect(rows.find(r => r.batchId === 'set:hmw:prestige:foil-prestige')).toMatchObject({
    subtotal: null,
    memberCount: 48,
    pricedCount: 0,
  });
  expect(rows.find(r => r.batchId === 'set:hmw:prestige:serialized-prestige')?.memberCount).toBe(
    48,
  );
  expect(rows.some(r => r.batchId === 'set:sor:prestige:standard-prestige')).toBe(false);
  const foil = getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'foil-prestige').printings[0];
  expect(getPrintingFinishes(foil.variant)).toEqual(['foil']);
});

test('shared variant IDs use their requested finish; source and day are retained', async () => {
  const member = getSetCardBatch(printings, SwuSet.SOR, 'all', 'standard-foil').printings[0];
  const rows = await compute(
    ['normal', 'foil'].map(finish => ({
      cardId: member.card.cardId,
      variantId: member.variant.variantId,
      finish: finish as 'normal' | 'foil',
      price: finish === 'foil' ? '9.99' : '1.23',
    })),
  );
  expect(rows.find(r => r.batchId === 'set:sor:all:standard')).toMatchObject({
    subtotal: '1.23',
    pricedCount: 1,
  });
  expect(rows.find(r => r.batchId === 'set:sor:all:standard-foil')).toMatchObject({
    subtotal: '9.99',
    pricedCount: 1,
    priceDay: '2098-01-02',
    sourceType: 'cardmarket',
  });
});

for (const [cardId, set] of [
  ['padawan-starfighter', SwuSet.TWI],
  ['hunting-nexu', SwuSet.SHD],
] as const) {
  test(`${cardId}: aliases count once, direct quotes win, reprints stay separate`, async () => {
    const member = getSetCardBatch(printings, set, 'all').printings.find(
      p => p.card.cardId === cardId,
    )!;
    const alias = Object.values(member.card.variants).find(
      v => v && v.variantId !== member.variant.variantId && v.swuId === member.variant.swuId,
    )!;
    const quote: BatchPriceQuote = {
      cardId,
      variantId: alias.variantId,
      finish: 'normal',
      price: '2.34',
    };
    const aliasRows = await compute([quote]);
    expect(aliasRows.find(r => r.batchId === `set:${set}:all:standard`)).toMatchObject({
      subtotal: '2.34',
      pricedCount: 1,
    });
    expect(aliasRows.find(r => r.batchId === 'set:lof:all:standard')?.subtotal).toBeNull();
    const directRows = await compute([
      quote,
      { ...quote, variantId: member.variant.variantId, price: '4.56' },
    ]);
    expect(directRows.find(r => r.batchId === `set:${set}:all:standard`)).toMatchObject({
      subtotal: '4.56',
      pricedCount: 1,
    });
    expect(directRows.find(r => r.batchId === `set:${set}:all:standard`)?.membershipHash).toBe(
      aliasRows.find(r => r.batchId === `set:${set}:all:standard`)?.membershipHash,
    );
  });
}

test('groups retain unresolved members in coverage and use distinct explicit promo finish quotes', async () => {
  const member = printings.find(
    p => p.variant.variantId === 'maul--one-last-lesson-240-2026-promo',
  )!;
  expect(member.variant.hasFoil).toBe(false);
  expect(member.variant.hasNonfoil).toBe(false);
  expect(getPrintingFinishes(member.variant)).toEqual(['normal', 'foil']);
  const groups = [
    {
      id: 'prize-wall',
      title: 'Prize Wall',
      variantIds: [member.variant.variantId, 'missing-preview'],
    },
  ];
  const input: BatchPriceImport = {
    sourceType: CardPriceSourceType.CARDMARKET,
    priceDay: '2098-01-02',
    prices: [
      {
        cardId: member.card.cardId,
        variantId: member.variant.variantId,
        finish: 'normal' as const,
        price: '1.23',
      },
    ],
  };
  const rows = await computeBatchPrices(input, cardList, groups);
  expect(rows.find(r => r.batchId === 'group:prize-wall:nonfoil')).toMatchObject({
    subtotal: '1.23',
    memberCount: 2,
    pricedCount: 1,
  });
  expect(rows.find(r => r.batchId === 'group:prize-wall:foil')).toMatchObject({
    subtotal: null,
    memberCount: 2,
    pricedCount: 0,
  });
  const foilRows = await computeBatchPrices(
    { ...input, prices: [...input.prices, { ...input.prices[0], finish: 'foil', price: '4.56' }] },
    cardList,
    groups,
  );
  expect(foilRows.find(r => r.batchId === 'group:prize-wall:foil')).toMatchObject({
    subtotal: '4.56',
    memberCount: 2,
    pricedCount: 1,
  });
  const unresolved = await computeBatchPrices(input, {}, groups);
  expect(unresolved).toHaveLength(2);
  expect(unresolved.every(row => row.memberCount === 2 && row.pricedCount === 0)).toBe(true);
  expect(unresolved[0].membershipHash).toBe(
    rows.find(r => r.batchId === unresolved[0].batchId)!.membershipHash,
  );
});

test('groups use printing aliases once without borrowing a known incompatible finish', async () => {
  const member = printings.find(
    p =>
      p.card.cardId === 'padawan-starfighter' &&
      p.variant.set === 'twi' &&
      getPrintingFinishes(p.variant).includes('normal'),
  )!;
  const alias = Object.values(member.card.variants).find(
    v => v && v.variantId !== member.variant.variantId && v.swuId === member.variant.swuId,
  )!;
  const showcase = getSetCardBatch(printings, SwuSet.ASH, 'leaders', 'showcase').printings[0];
  const rows = await computeBatchPrices(
    {
      sourceType: CardPriceSourceType.TCGPLAYER,
      priceDay: '2098-01-02',
      prices: [
        { cardId: member.card.cardId, variantId: alias.variantId, finish: 'normal', price: '2.34' },
        {
          cardId: showcase.card.cardId,
          variantId: showcase.variant.variantId,
          finish: 'normal',
          price: '100.00',
        },
        {
          cardId: showcase.card.cardId,
          variantId: showcase.variant.variantId,
          finish: 'foil',
          price: '12.34',
        },
      ],
    },
    cardList,
    [
      {
        id: 'mixed',
        title: 'Mixed',
        variantIds: [member.variant.variantId, showcase.variant.variantId],
      },
    ],
  );
  expect(rows.find(r => r.batchId === 'group:mixed:nonfoil')).toMatchObject({
    subtotal: '2.34',
    memberCount: 1,
    pricedCount: 1,
  });
  expect(rows.find(r => r.batchId === 'group:mixed:foil')).toMatchObject({
    subtotal: '12.34',
    memberCount: 2,
    pricedCount: 1,
  });
});

test('a shared product for separate Jango OP Promo printings counts once per eligible finish', async () => {
  const card = cardList['jango-fett--renowned-bounty-hunter']!;
  const normal =
    card.variants['jango-fett--renowned-bounty-hunter-18-shadows-of-the-galaxy---op-promo']!;
  const foil =
    card.variants['jango-fett--renowned-bounty-hunter-18-shadows-of-the-galaxy---op-promo-foil']!;
  expect(getPrintingFinishes(normal, card.variants)).toEqual(['normal']);
  expect(getPrintingFinishes(foil, card.variants)).toEqual(['foil']);
  const rows = await computeBatchPrices(
    {
      sourceType: CardPriceSourceType.CARDMARKET,
      priceDay: '2098-01-02',
      prices: [
        { cardId: card.cardId, variantId: normal.variantId, finish: 'normal', price: '1.00' },
        // Even if an upstream mapping supplies this incompatible quote, it cannot count.
        { cardId: card.cardId, variantId: normal.variantId, finish: 'foil', price: '5.00' },
        { cardId: card.cardId, variantId: foil.variantId, finish: 'foil', price: '5.00' },
      ],
    },
    cardList,
    [{ id: 'jango', title: 'OP Promo', variantIds: [normal.variantId, foil.variantId] }],
  );
  expect(rows.find(r => r.batchId === 'group:jango:nonfoil')).toMatchObject({
    subtotal: '1.00',
    memberCount: 1,
    pricedCount: 1,
  });
  expect(rows.find(r => r.batchId === 'group:jango:foil')).toMatchObject({
    subtotal: '5.00',
    memberCount: 1,
    pricedCount: 1,
  });
});

test('preview membership matches the browser without adding previews to official pricing or set batches', async () => {
  const { getCardGroupBatches } = await import('../../../shared/lib/cardGroupBatches.ts');
  const { getBatchMembershipHash } = await import('../../../shared/lib/setBatchMembership.ts');
  const member = printings.find(
    p => p.variant.variantId === 'maul--one-last-lesson-240-2026-promo',
  )!;
  const previewVariant = {
    ...member.variant,
    variantId: 'preview-standard',
    variantName: 'Standard',
    hasFoil: false,
    hasNonfoil: true,
    preview: true,
  };
  const preview = {
    ...member.card,
    cardId: 'preview-card',
    preview: true,
    variants: { [previewVariant.variantId]: previewVariant },
  };
  const merged = { ...cardList, [preview.cardId]: preview };
  const group = {
    id: 'preview-group',
    title: 'Preview group',
    variantIds: [member.variant.variantId, previewVariant.variantId],
  };
  const input: BatchPriceImport = {
    sourceType: CardPriceSourceType.CARDMARKET,
    priceDay: '2098-01-02',
    prices: [
      {
        cardId: member.card.cardId,
        variantId: member.variant.variantId,
        finish: 'normal',
        price: '1.00',
      },
      {
        cardId: member.card.cardId,
        variantId: member.variant.variantId,
        finish: 'foil',
        price: '5.00',
      },
      {
        cardId: preview.cardId,
        variantId: previewVariant.variantId,
        finish: 'normal',
        price: '99.00',
      },
    ],
  };
  const rows = await computeBatchPrices(input, cardList, [group], merged);
  expect(rows.find(r => r.batchId === 'group:preview-group:nonfoil')).toMatchObject({
    subtotal: '1.00',
    memberCount: 2,
    pricedCount: 1,
  });
  expect(rows.find(r => r.batchId === 'group:preview-group:foil')).toMatchObject({
    subtotal: '5.00',
    memberCount: 1,
    pricedCount: 1,
  });
  for (const batch of getCardGroupBatches(group, indexCardPrintings(merged)))
    expect(rows.find(r => r.batchId === batch.id)?.membershipHash).toBe(
      await getBatchMembershipHash(batch),
    );
  const officialOnly = await computeBatchPrices(input, cardList);
  expect(rows.filter(r => r.batchId.startsWith('set:'))).toEqual(officialOnly);
});
