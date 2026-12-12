import { cardGroup } from '../../db/schema/card_group.ts';
import { getCardGroupBatch } from '../../../shared/lib/cardGroupBatches.ts';
import { getBatchPriceHistory } from './getSetBatchPriceHistory.ts';
import { cardGroupService } from '../card-groups/service.ts';
import { createCardGroupsRouter } from '../../routes/card-groups/router.ts';
import { afterAll, describe, expect, test } from 'bun:test';
import { and, eq, gte, lte } from 'drizzle-orm';
import { db } from '../../db';
import { cardList } from '../../db/lists.ts';
import { setBatchPriceDaily } from '../../db/schema/set_batch_price_daily.ts';
import { cardVariantPrice } from '../../db/schema/card_variant_price.ts';
import { cardVariantPriceHistory } from '../../db/schema/card_variant_price_history.ts';
import { CardPriceSourceType } from '../../../types/CardPrices.ts';
import { setBatchPriceQuery } from '../../../types/SetBatchPrices.ts';
import { SwuSet } from '../../../types/enums.ts';
import { indexCardPrintings } from '../../../shared/lib/cardGroupPrintings.ts';
import { getSetCardBatch } from '../../../shared/lib/setCardBatches.ts';
import { recomputeBatchPrices } from './recomputeBatchPrices.ts';
import { withPriceImportLock } from './withPriceImportLock.ts';
import { getSetBatchPriceHistory } from './getSetBatchPriceHistory.ts';
import { setPricesRoute } from '../../routes/sets/prices/get.ts';
import { pairCardmarketPricesToDatabase } from './pair-cardmarket-prices-to-database.ts';
import { pairTCGPlayerPricesToDatabase } from './pair-tcgplayer-prices-to-database.ts';
import type { BatchPriceImport } from './priceQuotes.ts';

const enabled = process.env.SET_BATCH_PRICE_DB_TEST === '1';
if (enabled) {
  const url = new URL(process.env.DATABASE_URL!);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.pathname.startsWith('/swubase_')) {
    throw new Error('Batch price DB tests require an isolated local worktree database');
  }
}
const fixtureDays = and(
  gte(setBatchPriceDaily.priceDay, '2098-01-01'),
  lte(setBatchPriceDaily.priceDay, '2098-01-05'),
);
const batchId = 'set:hmw:prestige:standard-prestige';
const printings = [...indexCardPrintings(cardList).values()];
const member = getSetCardBatch(printings, SwuSet.HMW, 'prestige').printings[0];
const input: BatchPriceImport = {
  sourceType: CardPriceSourceType.CARDMARKET,
  priceDay: '2098-01-02',
  prices: [
    {
      cardId: member.card.cardId,
      variantId: member.variant.variantId,
      finish: 'normal',
      price: '1.23',
    },
  ],
};
const selectDay = () =>
  db
    .select()
    .from(setBatchPriceDaily)
    .where(
      and(
        eq(setBatchPriceDaily.priceDay, input.priceDay),
        eq(setBatchPriceDaily.sourceType, input.sourceType),
      ),
    );

describe.skipIf(!enabled)('daily batch prices in PostgreSQL', () => {
  afterAll(async () => {
    await db.delete(setBatchPriceDaily).where(fixtureDays);
  });

  test('reruns replace rows atomically, failures preserve them, and sources stay independent', async () => {
    await db.delete(setBatchPriceDaily).where(fixtureDays);
    const { batches: count } = await recomputeBatchPrices(input);
    expect(count).toBeGreaterThan(100);
    await recomputeBatchPrices({ ...input, sourceType: CardPriceSourceType.TCGPLAYER });
    const before = await selectDay();
    await expect(
      recomputeBatchPrices({
        ...input,
        prices: [{ ...input.prices[0], price: '999999999999999.99' }],
      }),
    ).rejects.toThrow();
    expect(await selectDay()).toEqual(before);
    await Promise.all([recomputeBatchPrices(input), recomputeBatchPrices(input)]);
    expect(await selectDay()).toHaveLength(count);
    await recomputeBatchPrices({ ...input, prices: [{ ...input.prices[0], price: '2.34' }] });
    expect((await selectDay()).find(row => row.batchId === batchId)).toMatchObject({
      subtotal: '2.34',
      pricedCount: 1,
      memberCount: 48,
    });
    await recomputeBatchPrices(input, {});
    const unresolvedGroups = await selectDay();
    expect(
      unresolvedGroups.every(
        row => row.batchId.startsWith('group:') && row.subtotal === null && row.pricedCount === 0,
      ),
    ).toBe(true);
    const other = await db
      .select()
      .from(setBatchPriceDaily)
      .where(
        and(
          eq(setBatchPriceDaily.sourceType, CardPriceSourceType.TCGPLAYER),
          eq(setBatchPriceDaily.priceDay, input.priceDay),
        ),
      );
    expect(other.find(row => row.batchId === batchId)?.subtotal).toBe('1.23');
  });

  test('published groups persist both finishes; edits change membership and unpublishing hides saved history', async () => {
    const id = crypto.randomUUID();
    const priceDay = '2098-01-05';
    const memberId = input.prices[0].variantId;
    await db.insert(cardGroup).values({
      id,
      title: 'Batch price fixture',
      variantIds: [memberId, 'unresolved-fixture'],
      published: true,
    });
    try {
      await recomputeBatchPrices({ ...input, priceDay });
      const history = await getBatchPriceHistory(
        getCardGroupBatch({ id, title: 'Fixture', variantIds: [] }),
        setBatchPriceQuery.parse({ days: 1 }),
        new Date(priceDay),
      );
      expect(history.points).toHaveLength(1);
      expect(history.points[0]).toMatchObject({ subtotal: '1.23', memberCount: 2, pricedCount: 1 });
      const firstHash = history.points[0].membershipHash;
      const foil = await getBatchPriceHistory(
        getCardGroupBatch({ id, title: 'Fixture', variantIds: [] }, 'foil'),
        setBatchPriceQuery.parse({ days: 1 }),
        new Date(priceDay),
      );
      expect(foil.points[0]).toMatchObject({ subtotal: null, memberCount: 1, pricedCount: 0 });
      await db
        .update(cardGroup)
        .set({ variantIds: [memberId] })
        .where(eq(cardGroup.id, id));
      await recomputeBatchPrices({ ...input, priceDay });
      const updated = await getBatchPriceHistory(
        getCardGroupBatch({ id, title: 'Fixture', variantIds: [] }),
        setBatchPriceQuery.parse({ days: 1 }),
        new Date(priceDay),
      );
      expect(updated.points[0]).toMatchObject({ memberCount: 1, pricedCount: 1 });
      expect(updated.points[0].membershipHash).not.toBe(firstHash);
      const route = createCardGroupsRouter(cardGroupService, getBatchPriceHistory);
      expect((await route.request(`/${id}/prices`)).status).toBe(200);
      await db.update(cardGroup).set({ published: false }).where(eq(cardGroup.id, id));
      expect((await route.request(`/${id}/prices`)).status).toBe(404);
      await recomputeBatchPrices({ ...input, priceDay });
      const remaining = await db
        .select()
        .from(setBatchPriceDaily)
        .where(eq(setBatchPriceDaily.batchId, `group:${id}:nonfoil`));
      expect(remaining).toHaveLength(0);
      await db.delete(cardGroup).where(eq(cardGroup.id, id));
      expect((await route.request(`/${id}/prices?finish=foil`)).status).toBe(404);
    } finally {
      await db.delete(cardGroup).where(eq(cardGroup.id, id));
    }
  });

  test('source lock skips overlaps, allows the other source and releases after failure', async () => {
    await expect(
      withPriceImportLock(input.sourceType, async () => {
        expect(
          await withPriceImportLock(input.sourceType, async () => 'should not execute'),
        ).toBeNull();
        expect(
          await withPriceImportLock(CardPriceSourceType.TCGPLAYER, async () => 'other source'),
        ).toBe('other source');
        throw new Error('fixture failure');
      }),
    ).rejects.toThrow('fixture failure');
    expect(await withPriceImportLock(input.sourceType, async () => 'released')).toBe('released');
  });

  test('history is bounded, ordered, canonical and source-specific; route validates inputs', async () => {
    for (const priceDay of ['2098-01-01', '2098-01-03', '2098-01-02'])
      await recomputeBatchPrices({ ...input, priceDay });
    const history = await getSetBatchPriceHistory(
      SwuSet.HMW,
      setBatchPriceQuery.parse({ csCategory: 'prestige', days: 2 }),
      new Date('2098-01-02T18:00:00Z'),
    );
    expect(history).toMatchObject({
      batchId,
      currency: 'EUR',
      startDay: '2098-01-01',
      endDay: '2098-01-02',
    });
    expect(history.points.map(p => p.priceDay)).toEqual(['2098-01-01', '2098-01-02']);
    expect(history.points[0]).toMatchObject({ subtotal: '1.23', memberCount: 48, pricedCount: 1 });
    expect(history.points[0].membershipHash).toMatch(/^[a-f0-9]{64}$/);
    const valid = await setPricesRoute.request(
      '/hmw/prices?csCategory=prestige&csVariant=foil-prestige&sourceType=tcgplayer',
    );
    expect(valid.status).toBe(200);
    expect((await valid.json()).data).toMatchObject({
      batchId: 'set:hmw:prestige:foil-prestige',
      currency: 'USD',
    });
    for (const path of [
      '/bad/prices',
      '/hmw/prices?sourceType=swubase',
      '/hmw/prices?days=94',
      '/hmw/prices?days=0',
    ])
      expect((await setPricesRoute.request(path)).status).toBe(400);
    const normalized = await setPricesRoute.request(
      '/hmw/prices?csCategory=prestige&csVariant=standard',
    );
    expect((await normalized.json()).data.batchId).toBe(batchId);
  });

  for (const shared of [
    getSetCardBatch(printings, SwuSet.SOR, 'all', 'standard-foil').printings[0],
    printings.find(p => p.variant.variantId === 'maul--one-last-lesson-240-2026-promo')!,
  ]) {
    test(`pairers return both explicit finishes for ${shared.variant.variantId}`, async () => {
      const identity = and(
        eq(cardVariantPrice.cardId, shared.card.cardId),
        eq(cardVariantPrice.variantId, shared.variant.variantId),
      );
      const backup = await db.select().from(cardVariantPrice).where(identity);
      const started = new Date();
      try {
        for (const sourceType of [CardPriceSourceType.CARDMARKET, CardPriceSourceType.TCGPLAYER]) {
          await db
            .insert(cardVariantPrice)
            .values({
              cardId: shared.card.cardId,
              variantId: shared.variant.variantId,
              sourceType,
              sourceLink: 'https://example.invalid/batch-price-test',
              sourceProductId: 'batch-price-test',
              price: '99.00',
            })
            .onConflictDoUpdate({
              target: [
                cardVariantPrice.cardId,
                cardVariantPrice.variantId,
                cardVariantPrice.sourceType,
              ],
              set: { sourceProductId: 'batch-price-test' },
            });
        }
        const cm = await pairCardmarketPricesToDatabase({
          priceDay: '2098-01-04',
          products: {
            'batch-price-test': {
              idProduct: 1,
              idCategory: 1,
              // Legacy current prices choose the foil bucket when regular averages are absent.
              avg: null,
              low: 1,
              trend: null,
              avg1: null,
              avg7: null,
              avg30: null,
              'avg-foil': 3,
              'low-foil': 3,
              'trend-foil': 3,
              'avg1-foil': 3,
              'avg7-foil': 3,
              'avg30-foil': 3,
            },
          },
        });
        expect(cm.priceDay).toBe('2098-01-04');
        expect(cm.prices.map(p => [p.finish, p.price])).toEqual([
          ['normal', '1.00'],
          ['foil', '3.00'],
        ]);
        const tcg = await pairTCGPlayerPricesToDatabase({
          version: 2,
          priceDay: '2098-01-04',
          products: {
            'batch-price-test': ['Normal', 'Foil'].map(subTypeName => ({
              subTypeName,
              marketPrice: subTypeName === 'Normal' ? 2 : 4,
              lowPrice: null,
              midPrice: null,
              highPrice: null,
              directLowPrice: null,
            })),
          },
        });
        expect(tcg.prices.map(p => [p.finish, p.price])).toEqual([
          ['normal', '2.00'],
          ['foil', '4.00'],
        ]);
        await recomputeBatchPrices(cm);
        await recomputeBatchPrices(tcg);
        const stored = await db.select().from(cardVariantPrice).where(identity);
        expect(stored.find(row => row.sourceType === 'cardmarket')?.price).toBe('3.00');
        expect(stored.find(row => row.sourceType === 'tcgplayer')?.price).toBe('4.00');
      } finally {
        await db
          .delete(cardVariantPriceHistory)
          .where(
            and(
              eq(cardVariantPriceHistory.cardId, shared.card.cardId),
              eq(cardVariantPriceHistory.variantId, shared.variant.variantId),
              gte(cardVariantPriceHistory.createdAt, started),
            ),
          );
        await db.delete(cardVariantPrice).where(identity);
        if (backup.length) await db.insert(cardVariantPrice).values(backup);
      }
    });
  }
});
