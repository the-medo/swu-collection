import { TCGCSV_HEADERS, TCGCSV_SWU_ID } from '../../../shared/consts/constants.ts';
import type { TcgPlayerPriceData } from '../../../types/CardPrices.ts';
import type { TcgPlayerGuide } from './priceGuideParsing.ts';
import { priceImportIO } from './priceImportStorage.ts';

export type TcgParsedPricingObject = TcgPlayerPriceData;
type PriceItem = TcgPlayerPriceData & { productId: number };
type ResponseData<T> = { success: boolean; errors?: unknown[]; results: T[] };

export async function fetchAndUploadTCGPlayerPricing(
  forceUpload = false,
  io = priceImportIO,
): Promise<TcgPlayerGuide> {
  // Capture the data day once, even when downloads cross UTC midnight.
  const priceDay = new Date().toISOString().slice(0, 10);
  const completeKey = `card-prices/tcgplayer/v2/${priceDay}.json`;
  if (!forceUpload) {
    const cached = await io.read<TcgPlayerGuide>(completeKey);
    if (
      cached?.version === 2 &&
      cached.priceDay === priceDay &&
      cached.products &&
      Object.keys(cached.products).length
    )
      return cached;
  }
  const root = `https://tcgcsv.com/tcgplayer/${TCGCSV_SWU_ID}`;
  async function request<T>(path: string): Promise<ResponseData<T>> {
    const response = await io.fetch(`${root}/${path}`, { headers: TCGCSV_HEADERS });
    if (!response.ok) throw new Error(`TCGplayer request failed (${path}): ${response.status}`);
    const payload = (await response.json()) as ResponseData<T>;
    if (!payload.success || payload.errors?.length || !Array.isArray(payload.results)) {
      throw new Error(`Invalid TCGplayer response (${path})`);
    }
    return payload;
  }
  const groups = await request<{ groupId: number }>('groups');
  if (!groups.results.length) throw new Error('Empty TCGplayer group list');
  await io.write(`card-prices/tcgplayer/raw/groups/${priceDay}.json`, groups);
  const guide: TcgPlayerGuide = { version: 2, priceDay, products: {} };
  const legacy: Record<string, TcgParsedPricingObject> = {};
  for (const group of groups.results) {
    const prices = await request<PriceItem>(`${group.groupId}/prices`);
    await io.write(`card-prices/tcgplayer/raw/${group.groupId}-${priceDay}.json`, prices);
    for (const item of prices.results) {
      const price: TcgPlayerPriceData = {
        lowPrice: item.lowPrice ?? null,
        midPrice: item.midPrice ?? null,
        highPrice: item.highPrice ?? null,
        marketPrice: item.marketPrice ?? null,
        directLowPrice: item.directLowPrice ?? null,
        subTypeName: item.subTypeName ?? null,
      };
      const key = String(item.productId);
      (guide.products[key] ??= []).push(price);
      legacy[key] = price;
    }
  }
  if (!Object.keys(guide.products).length) throw new Error('Empty TCGplayer pricing guide');
  await io.write(`card-prices/tcgplayer/${priceDay}.json`, legacy);
  // Only this versioned file is reusable as a complete, finish-aware import.
  await io.write(completeKey, guide);
  return guide;
}
