import { z } from 'zod';
import type { CardmarketGuide, TcgPlayerGuide } from './priceGuideParsing.ts';

export type PriceArchiveReader = (key: string) => Promise<unknown | null>;

export class MissingPriceArchive extends Error {
  constructor(readonly key: string) {
    super(`Missing archive: ${key}`);
  }
}

export class InvalidPriceArchive extends Error {
  constructor(
    readonly key: string,
    reason: string,
  ) {
    super(`Invalid archive ${key}: ${reason}`);
  }
}

async function readArchive(read: PriceArchiveReader, key: string) {
  try {
    return await read(key);
  } catch (error) {
    if (error instanceof SyntaxError) throw new InvalidPriceArchive(key, 'Invalid JSON');
    throw new Error(
      `Failed to read archive ${key}: ${error instanceof Error ? error.message : 'Unknown read error'}`,
      { cause: error },
    );
  }
}

const amount = z.number().nonnegative().nullable();
const productId = z.number().int().positive();
const cardmarketProduct = z.object({
  idProduct: productId,
  idCategory: productId,
  avg: amount,
  low: amount,
  trend: amount,
  avg1: amount,
  avg7: amount,
  avg30: amount,
  // Real guides omit the entire foil bucket for some products with no foil quotes.
  'avg-foil': amount.optional().default(null),
  'low-foil': amount.optional().default(null),
  'trend-foil': amount.optional().default(null),
  'avg1-foil': amount.optional().default(null),
  'avg7-foil': amount.optional().default(null),
  'avg30-foil': amount.optional().default(null),
});
const tcgPrice = z.object({
  lowPrice: amount,
  midPrice: amount,
  highPrice: amount,
  marketPrice: amount,
  directLowPrice: amount,
  subTypeName: z.string().nullable().optional().default(null),
});
const response = <T extends z.ZodType>(item: T) =>
  z.object({
    success: z.literal(true),
    errors: z.array(z.unknown()).max(0).optional(),
    results: z.array(item),
  });

function parseArchive<T>(schema: z.ZodType<T>, value: unknown, key: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new InvalidPriceArchive(key, `${issue.path.join('.')} ${issue.message}`);
  }
  return parsed.data;
}

async function requiredArchive(read: PriceArchiveReader, key: string) {
  const value = await readArchive(read, key);
  if (value === null) throw new MissingPriceArchive(key);
  return value;
}

export async function readArchivedCardmarketGuide(
  priceDay: string,
  read: PriceArchiveReader,
): Promise<CardmarketGuide> {
  z.iso.date().parse(priceDay);
  const key = `card-prices/cardmarket/raw/${priceDay}.json`;
  const raw = parseArchive(
    z.object({
      createdAt: z.string().refine(value => {
        // Cardmarket uses offsets such as +0100, which z.iso.datetime does not accept.
        const date = new Date(value);
        return (
          /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) &&
          Number.isFinite(date.getTime()) &&
          date.toISOString().slice(0, 10) === priceDay
        );
      }, 'must identify the requested UTC data day'),
      priceGuides: z.array(cardmarketProduct).min(1),
    }),
    await requiredArchive(read, key),
    key,
  );
  const products: CardmarketGuide['products'] = {};
  for (const product of raw.priceGuides) {
    const previous = products[product.idProduct];
    if (previous && JSON.stringify(previous) !== JSON.stringify(product))
      throw new InvalidPriceArchive(key, `Conflicting product ${product.idProduct}`);
    products[product.idProduct] = product;
  }
  return { priceDay, products };
}

export async function readArchivedTcgplayerGuide(
  priceDay: string,
  read: PriceArchiveReader,
): Promise<TcgPlayerGuide> {
  z.iso.date().parse(priceDay);
  const completeKey = `card-prices/tcgplayer/v2/${priceDay}.json`;
  const complete = await readArchive(read, completeKey);
  if (complete !== null) {
    return parseArchive(
      z.object({
        version: z.literal(2),
        priceDay: z.literal(priceDay),
        products: z
          .record(z.string().regex(/^[1-9]\d*$/), z.array(tcgPrice).min(1))
          .refine(products => Object.keys(products).length > 0, 'must contain products'),
      }),
      complete,
      completeKey,
    );
  }
  // The legacy combined guide discarded all but the last subtype. Rebuild from
  // every raw group instead; never publish an incompletely archived import.
  const groupsKey = `card-prices/tcgplayer/raw/groups/${priceDay}.json`;
  const groups = parseArchive(
    response(z.object({ groupId: productId })).extend({
      results: z.array(z.object({ groupId: productId })).min(1),
    }),
    await requiredArchive(read, groupsKey),
    groupsKey,
  );
  const guide: TcgPlayerGuide = { version: 2, priceDay, products: {} };
  for (const groupId of new Set(groups.results.map(group => group.groupId))) {
    const key = `card-prices/tcgplayer/raw/${groupId}-${priceDay}.json`;
    const prices = parseArchive(
      response(tcgPrice.extend({ productId })),
      await requiredArchive(read, key),
      key,
    );
    for (const { productId, ...price } of prices.results)
      (guide.products[productId] ??= []).push(price);
  }
  if (!Object.keys(guide.products).length)
    throw new InvalidPriceArchive(groupsKey, 'Empty TCGplayer pricing archive');
  return guide;
}
