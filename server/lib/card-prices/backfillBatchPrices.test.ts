import { expect, spyOn, test } from 'bun:test';
import { S3Client } from '@aws-sdk/client-s3';
import { cardList } from '../../db/lists.ts';
import { indexCardPrintings } from '../../../shared/lib/cardGroupPrintings.ts';
import { getSetCardBatch } from '../../../shared/lib/setCardBatches.ts';
import { SwuSet } from '../../../types/enums.ts';
import {
  InvalidPriceArchive,
  MissingPriceArchive,
  readArchivedCardmarketGuide,
  readArchivedTcgplayerGuide,
} from './archivedPriceGuides.ts';
import { parseBatchPriceBackfillOptions } from './backfillBatchPriceOptions.ts';
import { cardmarketBatchQuotes, tcgplayerBatchQuotes } from './batchPriceQuotes.ts';
import { readPriceFile } from './priceImportStorage.ts';

const day = '2026-12-11';
const cmKey = `card-prices/cardmarket/raw/${day}.json`;
const groupsKey = `card-prices/tcgplayer/raw/groups/${day}.json`;
const groupKey = `card-prices/tcgplayer/raw/1-${day}.json`;
const v2Key = `card-prices/tcgplayer/v2/${day}.json`;
const product = {
  idProduct: 1,
  idCategory: 1644,
  avg: 1,
  low: 1.23,
  trend: 1,
  avg1: 1,
  avg7: 1,
  avg30: 1,
  'avg-foil': 3,
  'low-foil': 3.45,
  'trend-foil': 3,
  'avg1-foil': 3,
  'avg7-foil': 3,
  'avg30-foil': 3,
};
const cmRaw = { createdAt: `${day}T02:42:40+0100`, priceGuides: [product] };
const prices = [' Normal ', 'Foil'].map((subTypeName, index) => ({
  productId: 1,
  subTypeName,
  marketPrice: index ? 4.56 : 2.34,
  lowPrice: null,
  midPrice: null,
  highPrice: null,
  directLowPrice: null,
}));
const success = <T>(results: T[]) => ({ success: true, errors: [], results });
const reader = (files: Record<string, unknown>) => async (key: string) => files[key] ?? null;

test('default is a dry run for 30 completed UTC days across month/year boundaries', () => {
  const options = parseBatchPriceBackfillOptions([], new Date('2027-01-01T00:01:00Z'));
  expect(options).toMatchObject({
    help: false,
    apply: false,
    sources: ['cardmarket', 'tcgplayer'],
  });
  if (options.help) throw new Error('unexpected help');
  expect(options.priceDays).toHaveLength(30);
  expect(options.priceDays[0]).toBe('2026-12-02');
  expect(options.priceDays.at(-1)).toBe('2026-12-31');
  expect(
    parseBatchPriceBackfillOptions([
      '--apply',
      '--source',
      'tcgplayer',
      '--days',
      '3',
      '--end-date',
      '2024-03-01',
    ]),
  ).toMatchObject({
    apply: true,
    sources: ['tcgplayer'],
    priceDays: ['2024-02-28', '2024-02-29', '2024-03-01'],
  });
});

test('rejects invalid flags/dates/ranges and unfinished days before accessing storage', () => {
  for (const args of [
    ['--days', '0'],
    ['--days', '94'],
    ['--days', '1.5'],
    ['--days', 'NaN'],
    ['--end-date', '2026-02-30'],
    ['--end-date', '2026-12-12'],
    ['--end-date', '2026-12-13'],
    ['--source', 'swubase'],
    ['--force'],
    ['30'],
  ])
    expect(() => parseBatchPriceBackfillOptions(args, new Date('2026-12-12T23:59:59Z'))).toThrow();
});

test('Cardmarket uses the guide UTC data day and preserves both finishes', async () => {
  const guide = await readArchivedCardmarketGuide(day, reader({ [cmKey]: cmRaw }));
  expect(guide).toEqual({ priceDay: day, products: { 1: product } });
  await expect(
    readArchivedCardmarketGuide(
      day,
      reader({
        [cmKey]: { ...cmRaw, createdAt: '2026-12-12T00:30:00+0100' },
      }),
    ),
  ).resolves.toEqual(guide);
  for (const createdAt of ['bad', '2026-12-12T02:00:00Z', `${day}T02:00:00`])
    await expect(
      readArchivedCardmarketGuide(
        day,
        reader({
          [cmKey]: { ...cmRaw, createdAt },
        }),
      ),
    ).rejects.toThrow('requested UTC data day');
});

test('missing Cardmarket raw archive never falls back to lossy legacy/current prices', async () => {
  await expect(
    readArchivedCardmarketGuide(
      day,
      reader({
        [`card-prices/cardmarket/${day}.json`]: { 1: { low: 999 } },
      }),
    ),
  ).rejects.toBeInstanceOf(MissingPriceArchive);
  await expect(
    readArchivedCardmarketGuide(
      day,
      reader({
        [cmKey]: { ...cmRaw, priceGuides: [product, { ...product, low: 99 }] },
      }),
    ),
  ).rejects.toThrow('Conflicting product');
});

test('Cardmarket omitted foil fields are missing quotes, matching the real archive format', async () => {
  const rawProduct = {
    idProduct: 755039,
    idCategory: 1644,
    avg: null,
    low: null,
    trend: null,
    avg1: null,
    avg7: null,
    avg30: null,
  };
  const guide = await readArchivedCardmarketGuide(
    day,
    reader({
      [cmKey]: { ...cmRaw, priceGuides: [rawProduct] },
    }),
  );
  expect(guide.products['755039']).toEqual({
    ...rawProduct,
    'avg-foil': null,
    'low-foil': null,
    'trend-foil': null,
    'avg1-foil': null,
    'avg7-foil': null,
    'avg30-foil': null,
  });
});

test('TCGplayer reconstructs all raw groups, preserving normal and foil; empty groups are valid', async () => {
  const guide = await readArchivedTcgplayerGuide(
    day,
    reader({
      [groupsKey]: success([{ groupId: 1 }, { groupId: 2 }]),
      [groupKey]: success(prices),
      [`card-prices/tcgplayer/raw/2-${day}.json`]: success([]),
    }),
  );
  expect(guide.products['1'].map(p => [p.subTypeName, p.marketPrice])).toEqual([
    [' Normal ', 2.34],
    ['Foil', 4.56],
  ]);
  expect(guide.products['1'][0]).not.toHaveProperty('productId');
});

test('TCGplayer missing group skips the entire day, even with a legacy combined guide', async () => {
  await expect(
    readArchivedTcgplayerGuide(
      day,
      reader({
        [groupsKey]: success([{ groupId: 1 }, { groupId: 2 }]),
        [groupKey]: success(prices),
        [`card-prices/tcgplayer/${day}.json`]: { 1: prices[1] },
      }),
    ),
  ).rejects.toThrow(`Missing archive: card-prices/tcgplayer/raw/2-${day}.json`);
});

test('TCGplayer v2 takes precedence and malformed data does not silently fall back', async () => {
  const complete = { version: 2, priceDay: day, products: { 1: prices } };
  expect(
    (await readArchivedTcgplayerGuide(day, reader({ [v2Key]: complete }))).products['1'],
  ).toHaveLength(2);
  for (const invalid of [
    { ...complete, priceDay: '2026-12-10' },
    { ...complete, version: 1 },
    { ...complete, products: {} },
    { ...complete, products: { 1: [] } },
    { ...complete, products: { 1: [{ ...prices[0], marketPrice: '1.23' }] } },
  ])
    await expect(
      readArchivedTcgplayerGuide(
        day,
        reader({
          [v2Key]: invalid,
          [groupsKey]: success([{ groupId: 1 }]),
          [groupKey]: success(prices),
        }),
      ),
    ).rejects.toThrow('Invalid archive');
});

test('invalid guides are distinguishable from missing archives and fatal storage errors', async () => {
  for (const invalid of [
    { success: false, results: prices },
    { ...success(prices), errors: ['upstream error'] },
    success([{ ...prices[0], marketPrice: -1 }]),
  ])
    await expect(
      readArchivedTcgplayerGuide(
        day,
        reader({
          [groupsKey]: success([{ groupId: 1 }]),
          [groupKey]: invalid,
        }),
      ),
    ).rejects.toThrow('Invalid archive');
  await expect(
    readArchivedTcgplayerGuide(
      day,
      reader({
        [groupsKey]: success([{ groupId: 1 }]),
        [groupKey]: success([]),
      }),
    ),
  ).rejects.toThrow('Empty TCGplayer');
  await expect(
    readArchivedCardmarketGuide(day, async () => {
      throw new Error('AccessDenied');
    }),
  ).rejects.toThrow(`Failed to read archive ${cmKey}: AccessDenied`);
  await expect(
    readArchivedTcgplayerGuide(day, async () => {
      throw new Error('Timeout');
    }),
  ).rejects.toThrow(`Failed to read archive ${v2Key}: Timeout`);
  await expect(
    readArchivedCardmarketGuide(day, async () => JSON.parse('{bad')),
  ).rejects.toBeInstanceOf(InvalidPriceArchive);
  await expect(readArchivedTcgplayerGuide(day, async () => JSON.parse('{bad'))).rejects.toThrow(
    `Invalid archive ${v2Key}: Invalid JSON`,
  );
});

test('archived guides share nightly finish selection, including identical duplicate quotes', async () => {
  const printings = [...indexCardPrintings(cardList).values()];
  const member = getSetCardBatch(printings, SwuSet.SOR, 'all', 'standard-foil').printings[0];
  const mappings = [
    { cardId: member.card.cardId, variantId: member.variant.variantId, sourceProductId: '1' },
  ];
  const cm = await readArchivedCardmarketGuide(day, reader({ [cmKey]: cmRaw }));
  const tcg = await readArchivedTcgplayerGuide(
    day,
    reader({
      [groupsKey]: success([{ groupId: 1 }, { groupId: 2 }]),
      [groupKey]: success(prices),
      [`card-prices/tcgplayer/raw/2-${day}.json`]: success(
        prices.map(p => ({ ...p, extra: 'ignored' })),
      ),
    }),
  );
  expect(
    cardmarketBatchQuotes(cm, mappings, cardList).prices.map(p => [p.finish, p.price]),
  ).toEqual([
    ['normal', '1.23'],
    ['foil', '3.45'],
  ]);
  expect(
    tcgplayerBatchQuotes(tcg, mappings, cardList).prices.map(p => [p.finish, p.price]),
  ).toEqual([
    ['normal', '2.34'],
    ['foil', '4.56'],
  ]);
  tcg.products['1'].push({ ...tcg.products['1'][0], marketPrice: 99 });
  expect(tcgplayerBatchQuotes(tcg, mappings, cardList).prices.map(p => p.finish)).toEqual(['foil']);
});

test('empty R2 objects are invalid archives, while nightly reads still fail', async () => {
  // Narrow the SDK's callback/promise overloads to the async call under test.
  const client = S3Client.prototype as unknown as { send: (command: unknown) => Promise<unknown> };
  const send = spyOn(client, 'send').mockResolvedValue({
    Body: { transformToString: async () => '' },
  });
  try {
    await expect(readPriceFile(cmKey)).rejects.toThrow(`Empty price file: ${cmKey}`);
    await expect(readArchivedCardmarketGuide(day, readPriceFile)).rejects.toBeInstanceOf(
      InvalidPriceArchive,
    );
    await expect(readArchivedTcgplayerGuide(day, readPriceFile)).rejects.toThrow(
      `Invalid archive ${v2Key}: Invalid JSON`,
    );
  } finally {
    send.mockRestore();
  }
});
