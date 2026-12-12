import { z } from 'zod';
import type { CardMarketRawData } from '../../../types/CardPrices.ts';
import { legacyCardmarketPricing, type CardmarketGuide } from './priceGuideParsing.ts';
import { priceImportIO } from './priceImportStorage.ts';

const guideUrl =
  'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_21.json';

export async function fetchAndUploadCardMarketPricingGuide(
  forceUpload = false,
  io = priceImportIO,
): Promise<CardmarketGuide> {
  const response = await io.fetch(guideUrl);
  if (!response.ok) throw new Error(`Cardmarket guide request failed: ${response.status}`);
  const raw = (await response.json()) as CardMarketRawData;
  if (!Array.isArray(raw.priceGuides) || !raw.priceGuides.length)
    throw new Error('Empty Cardmarket guide');
  const priceDay = z.iso.date().parse(new Date(raw.createdAt).toISOString().slice(0, 10));
  const rawKey = `card-prices/cardmarket/raw/${priceDay}.json`;
  const parsedKey = `card-prices/cardmarket/${priceDay}.json`;
  if (forceUpload || !(await io.exists(rawKey))) await io.write(rawKey, raw);
  // Repair a missing parsed file even if an earlier run uploaded the raw file.
  if (forceUpload || !(await io.exists(parsedKey))) {
    await io.write(
      parsedKey,
      Object.fromEntries(
        raw.priceGuides.map(product => [
          String(product.idProduct),
          legacyCardmarketPricing(product),
        ]),
      ),
    );
  }
  return {
    priceDay,
    products: Object.fromEntries(
      raw.priceGuides.map(product => [String(product.idProduct), product]),
    ),
  };
}
