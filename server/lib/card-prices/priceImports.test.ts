import { cardList } from '../../db/lists.ts';
import { getProductFinishes } from './priceQuotes.ts';
import { expect, test } from 'bun:test';
import { fetchAndUploadTCGPlayerPricing } from './fetch-and-upload-tcgplayer-prices.ts';
import { fetchAndUploadCardMarketPricingGuide } from './fetch-and-upload-cardmarket-pricing-guide.ts';
import { selectCardmarketPricing, selectTcgPlayerPricing } from './priceGuideParsing.ts';
import type { CardMarketPricingObject, TcgPlayerPriceData } from '../../../types/CardPrices.ts';

const price = (finish: string, value: number): TcgPlayerPriceData => ({
  subTypeName: finish,
  marketPrice: value,
  lowPrice: null,
  midPrice: null,
  highPrice: null,
  directLowPrice: null,
});
const cm: CardMarketPricingObject = {
  idProduct: 1,
  idCategory: 1,
  avg: 1,
  low: 1,
  trend: 1,
  avg1: 1,
  avg7: 1,
  avg30: 1,
  'avg-foil': null,
  'low-foil': null,
  'trend-foil': null,
  'avg1-foil': null,
  'avg7-foil': null,
  'avg30-foil': null,
};
function memoryIO(fetcher: (url: string) => Promise<Response>) {
  const files = new Map<string, unknown>();
  return {
    files,
    exists: async (key: string) => files.has(key),
    fetch: fetcher,
    read: async <T>(key: string) => (files.get(key) as T) ?? null,
    write: async (key: string, value: unknown) => {
      files.set(key, value);
    },
  };
}
const response = (results: unknown[]) => Response.json({ success: true, errors: [], results });

test('TCGplayer publishes a complete file containing both finishes and safely reuses it', async () => {
  let requests = 0;
  const io = memoryIO(async url => {
    requests++;
    return url.endsWith('/groups')
      ? response([{ groupId: 1 }])
      : response([
          { productId: 1, ...price('Normal', 1) },
          { productId: 1, ...price('Foil', 3) },
        ]);
  });
  const guide = await fetchAndUploadTCGPlayerPricing(false, io);
  expect(guide.products['1']).toHaveLength(2);
  expect(selectTcgPlayerPricing(guide.products['1'], 'normal')?.marketPrice).toBe(1);
  expect(selectTcgPlayerPricing(guide.products['1'], 'foil')?.marketPrice).toBe(3);
  expect(await fetchAndUploadTCGPlayerPricing(false, io)).toEqual(guide);
  expect(requests).toBe(2);
});

test('one failed group aborts publication and retries all groups despite legacy cache', async () => {
  let fail = true;
  const io = memoryIO(async url =>
    url.endsWith('/groups')
      ? response([{ groupId: 1 }, { groupId: 2 }])
      : url.endsWith('/2/prices') && fail
        ? new Response('unavailable', { status: 503 })
        : response([{ productId: 1, ...price('Normal', 1) }]),
  );
  const today = new Date().toISOString().slice(0, 10);
  io.files.set(`card-prices/tcgplayer/${today}.json`, { legacyPartial: true });
  await expect(fetchAndUploadTCGPlayerPricing(false, io)).rejects.toThrow('503');
  expect(io.files.has(`card-prices/tcgplayer/v2/${today}.json`)).toBe(false);
  fail = false;
  expect((await fetchAndUploadTCGPlayerPricing(false, io)).products['1']).toHaveLength(2);
});

test('HTTP 200 provider error is an import failure', async () => {
  const io = memoryIO(async () => Response.json({ success: false, results: [], errors: ['bad'] }));
  await expect(fetchAndUploadTCGPlayerPricing(false, io)).rejects.toThrow(
    'Invalid TCGplayer response',
  );
  expect(io.files.size).toBe(0);
});

test('ambiguous and unlabeled TCGplayer finishes are missing', () => {
  expect(selectTcgPlayerPricing([price('', 1)], 'normal')).toBeUndefined();
  expect(
    selectTcgPlayerPricing([price('Normal', 1), price('Normal', 2)], 'normal'),
  ).toBeUndefined();
  expect(
    selectTcgPlayerPricing([price('Normal', 1), price('Normal', 1)], 'normal')?.marketPrice,
  ).toBe(1);
});

test('Cardmarket foil fallback is restricted to exclusively foil products', () => {
  expect(selectCardmarketPricing(cm, 'foil', false).low).toBeNull();
  expect(selectCardmarketPricing(cm, 'foil', true).low).toBe(1);
  expect(selectCardmarketPricing({ ...cm, 'low-foil': 5 }, 'foil', true).low).toBe(5);
});

test('Cardmarket uses the guide UTC data day and repairs a missing parsed object', async () => {
  const io = memoryIO(async () =>
    Response.json({ version: 1, createdAt: '2026-01-02T00:30:00+02:00', priceGuides: [cm] }),
  );
  io.files.set('card-prices/cardmarket/raw/2026-01-01.json', {});
  const guide = await fetchAndUploadCardMarketPricingGuide(false, io);
  expect(guide.priceDay).toBe('2026-01-01');
  expect(guide.products['1']).toEqual(cm);
  expect(io.files.has('card-prices/cardmarket/2026-01-01.json')).toBe(true);
});

test('TCGplayer single-finish fallback requires consistent catalog mappings and one known subtype', () => {
  expect(selectTcgPlayerPricing([price('Normal', 3)], 'foil', true)?.marketPrice).toBe(3);
  expect(selectTcgPlayerPricing([price('Normal', 3)], 'foil', false)).toBeUndefined();
  expect(selectTcgPlayerPricing([price('', 3)], 'foil', true)).toBeUndefined();
  expect(
    selectTcgPlayerPricing([price('Normal', 3), price('Normal', 4)], 'foil', true),
  ).toBeUndefined();
  expect(
    selectTcgPlayerPricing([price('Normal', 3), price('Foil', 4)], 'foil', true)?.marketPrice,
  ).toBe(4);
});

test('SEC Weekly Play Foil accepts its Normal-only product unless another mapping contradicts the finish', () => {
  const mapping = {
    cardId: 'cantwell-arrestor-cruiser',
    variantId: 'cantwell-arrestor-cruiser-21-secrets-of-power-weekly-play',
    sourceProductId: '660681',
  };
  const finishes = getProductFinishes([mapping], cardList).get('660681')!;
  expect([...finishes]).toEqual(['foil']);
  expect(
    selectTcgPlayerPricing([price('Normal', 1.23)], 'foil', finishes.size === 1)?.marketPrice,
  ).toBe(1.23);
  const unknown = { ...mapping, variantId: 'unknown-variant' };
  const ambiguous = getProductFinishes([mapping, unknown], cardList).get('660681')!;
  expect(ambiguous.size).toBe(2);
  expect(
    selectTcgPlayerPricing([price('Normal', 1.23)], 'foil', ambiguous.size === 1),
  ).toBeUndefined();
  const shared = {
    cardId: 'hunting-nexu',
    variantId: 'hunting-nexu-168-shadows-of-the-galaxy',
    sourceProductId: '660681',
  };
  expect(getProductFinishes([mapping, shared], cardList).get('660681')?.size).toBe(2);
});

test('non-foil batches never borrow Foil-only quotes even when all mappings say normal', () => {
  expect(selectTcgPlayerPricing([price('Foil', 1.16)], 'normal', true)).toBeUndefined();
  expect(selectTcgPlayerPricing([price('Foil', 1.16)], 'normal', false)).toBeUndefined();
  expect(
    selectTcgPlayerPricing([price('Normal', 1), price('Foil', 1.16)], 'normal', true)?.marketPrice,
  ).toBe(1);
});

test('promo products without finish metadata only accept explicitly priced finish buckets', () => {
  const mapping = {
    cardId: 'maul--one-last-lesson',
    variantId: 'maul--one-last-lesson-240-2026-promo',
    sourceProductId: 'prize-wall',
  };
  expect(cardList[mapping.cardId]?.variants[mapping.variantId]).toBeDefined();
  const finishes = getProductFinishes([mapping], cardList).get('prize-wall')!;
  expect([...finishes]).toEqual(['normal', 'foil']);
  const exclusivelyFoil = finishes.size === 1 && finishes.has('foil');
  expect(selectCardmarketPricing(cm, 'foil', exclusivelyFoil).low).toBeNull();
  expect(selectTcgPlayerPricing([price('Normal', 1)], 'foil', exclusivelyFoil)).toBeUndefined();
  expect(selectCardmarketPricing({ ...cm, 'low-foil': 3 }, 'foil', exclusivelyFoil).low).toBe(3);
  expect(
    selectTcgPlayerPricing([price('Normal', 1), price('Foil', 3)], 'foil', exclusivelyFoil)
      ?.marketPrice,
  ).toBe(3);
});
