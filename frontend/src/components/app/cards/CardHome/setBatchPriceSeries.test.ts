import { expect, test } from 'bun:test';
import {
  buildSetBatchPriceSeries,
  buildSetBatchPriceAxis,
  formatSetBatchPriceAxisTick,
} from './setBatchPriceSeries.ts';
import type {
  SetBatchPriceHistory,
  SetBatchPricePoint,
} from '../../../../../../types/SetBatchPrices.ts';
import { CardPriceSourceType } from '../../../../../../types/CardPrices.ts';

const observation = (
  day: number,
  subtotal: string | null,
  membershipHash = 'a',
): SetBatchPricePoint => ({
  priceDay: `2026-01-0${day}`,
  subtotal,
  memberCount: 2,
  pricedCount: subtotal === null ? 0 : 1,
  membershipHash,
  computedAt: '',
});
const history: SetBatchPriceHistory = {
  batchId: 'set:hmw:prestige:standard-prestige',
  name: 'Test',
  sourceType: CardPriceSourceType.CARDMARKET,
  currency: 'EUR',
  startDay: '2026-01-01',
  endDay: '2026-01-05',
  points: [
    observation(1, '1.23'),
    observation(3, '2.00'),
    observation(4, '3.00', 'b'),
    observation(5, null, 'b'),
  ],
};

test('missing days and changed membership break the source line without inventing samples', () => {
  const series = buildSetBatchPriceSeries(history);
  expect(series.points).toHaveLength(5);
  expect(series.segments).toEqual([
    { key: 'cardmarket-0', source: CardPriceSourceType.CARDMARKET },
    { key: 'cardmarket-1', source: CardPriceSourceType.CARDMARKET },
  ]);
  expect(series.points.map(p => p.values['cardmarket-0'])).toEqual([
    1.23,
    undefined,
    2,
    undefined,
    undefined,
  ]);
  expect(series.points.map(p => p.values['cardmarket-1'])).toEqual([
    undefined,
    undefined,
    undefined,
    3,
    null,
  ]);
  expect(series.points[0].observations.cardmarket?.pricedCount).toBe(1);
  expect(buildSetBatchPriceSeries()).toEqual({ points: [], segments: [] });
});

test('marketplaces share dates while coverage, gaps and membership changes stay independent', () => {
  const tcgplayer: SetBatchPriceHistory = {
    ...history,
    sourceType: CardPriceSourceType.TCGPLAYER,
    currency: 'USD',
    points: [
      observation(1, '4.00'),
      observation(2, '5.00'),
      { ...observation(3, '6.00', 'c'), pricedCount: 2 },
      observation(4, '7.00', 'c'),
      observation(5, '8.00', 'c'),
    ],
  };
  const series = buildSetBatchPriceSeries(history, tcgplayer);
  expect(series.points).toHaveLength(5);
  expect(series.segments.map(s => s.key)).toEqual([
    'cardmarket-0',
    'cardmarket-1',
    'tcgplayer-0',
    'tcgplayer-1',
  ]);
  expect(series.points.map(p => p.values['tcgplayer-0'])).toEqual([
    4,
    5,
    undefined,
    undefined,
    undefined,
  ]);
  expect(series.points.map(p => p.values['tcgplayer-1'])).toEqual([undefined, undefined, 6, 7, 8]);
  expect(series.points[2].observations.cardmarket?.pricedCount).toBe(1);
  expect(series.points[2].observations.tcgplayer?.pricedCount).toBe(2);
  expect(series.points[3].values['tcgplayer-1']).toBe(7);
});

test('one unavailable source does not hide the other and differing UTC windows merge by date', () => {
  const tcgplayer: SetBatchPriceHistory = {
    ...history,
    sourceType: CardPriceSourceType.TCGPLAYER,
    currency: 'USD',
    startDay: '2026-01-02',
    endDay: '2026-01-06',
    points: [observation(6, '9.00')],
  };
  const solo = buildSetBatchPriceSeries(undefined, tcgplayer);
  expect(solo.segments).toEqual([{ key: 'tcgplayer-0', source: CardPriceSourceType.TCGPLAYER }]);
  expect(solo.points[solo.points.length - 1]?.values['tcgplayer-0']).toBe(9);
  const combined = buildSetBatchPriceSeries(history, tcgplayer);
  expect(combined.points.map(p => new Date(p.time).toISOString().slice(0, 10))).toEqual([
    '2026-01-01',
    '2026-01-02',
    '2026-01-03',
    '2026-01-04',
    '2026-01-05',
    '2026-01-06',
  ]);
  expect(combined.points[combined.points.length - 1]?.observations.cardmarket).toBeUndefined();
  expect(combined.points[combined.points.length - 1]?.observations.tcgplayer?.subtotal).toBe(
    '9.00',
  );
});

test('shared axes use round ticks and compact labels for large totals', () => {
  const series = buildSetBatchPriceSeries({ ...history, points: [observation(1, '23456.78')] });
  const axes = buildSetBatchPriceAxis(series.points);
  expect(axes.domain).toEqual([0, 30000]);
  expect(axes.ticks).toEqual([0, 10000, 20000, 30000]);
  expect(formatSetBatchPriceAxisTick(25000, CardPriceSourceType.CARDMARKET, 30000)).toBe('25K €');
  expect(formatSetBatchPriceAxisTick(25000, CardPriceSourceType.TCGPLAYER, 30000)).toBe('$25K');
});

test('small subtotals retain meaningful ticks and empty axes have a finite range', () => {
  const series = buildSetBatchPriceSeries({ ...history, points: [observation(1, '0.01')] });
  const axes = buildSetBatchPriceAxis(series.points);
  expect(axes.domain[1]).toBeGreaterThan(0.01);
  expect(formatSetBatchPriceAxisTick(0.005, CardPriceSourceType.CARDMARKET, axes.domain[1])).toBe(
    '0.005 €',
  );
  expect(buildSetBatchPriceAxis([]).domain).toEqual([0, 1]);
});
