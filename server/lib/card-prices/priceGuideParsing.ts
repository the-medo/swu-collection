import type {
  CardMarketPricingObject,
  ParsedPricingObject,
  TcgPlayerPriceData,
} from '../../../types/CardPrices.ts';
import type { PriceFinish } from './priceQuotes.ts';

export interface CardmarketGuide {
  priceDay: string;
  products: Record<string, CardMarketPricingObject>;
}
export interface TcgPlayerGuide {
  version: 2;
  priceDay: string;
  products: Record<string, TcgPlayerPriceData[]>;
}

export function cardmarketPricing(
  product: CardMarketPricingObject,
  finish: PriceFinish,
): ParsedPricingObject {
  if (finish === 'normal')
    return {
      avg: product.avg,
      low: product.low,
      trend: product.trend,
      avg1: product.avg1,
      avg7: product.avg7,
      avg30: product.avg30,
    };
  return {
    avg: product['avg-foil'],
    low: product['low-foil'],
    trend: product['trend-foil'],
    avg1: product['avg1-foil'],
    avg7: product['avg7-foil'],
    avg30: product['avg30-foil'],
  };
}

// Dedicated foil products may put all their quotes in Cardmarket's regular fields.
// A shared normal/foil product must always use the requested finish's fields.
export function selectCardmarketPricing(
  product: CardMarketPricingObject,
  finish: PriceFinish,
  exclusivelyFoil: boolean,
) {
  const exact = cardmarketPricing(product, finish);
  const hasQuote = Object.values(exact).some(value => typeof value === 'number' && value > 0);
  if (finish === 'foil' && exclusivelyFoil && !hasQuote)
    return cardmarketPricing(product, 'normal');
  return exact;
}

export function legacyCardmarketPricing(product: CardMarketPricingObject) {
  const regular = product.avg || product.trend || product.avg1 || product.avg7 || product.avg30;
  return cardmarketPricing(product, regular ? 'normal' : 'foil');
}

export function selectTcgPlayerPricing(
  prices: TcgPlayerPriceData[],
  finish: PriceFinish,
  exclusivelyFoil = false,
) {
  const subtype = (price: TcgPlayerPriceData) => price.subTypeName?.trim().toLowerCase();
  const unique = (entries: TcgPlayerPriceData[]) => [
    ...new Map(entries.map(price => [JSON.stringify(price), price])).values(),
  ];
  const exact = unique(prices.filter(price => subtype(price) === finish));
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  // Some dedicated foil products (e.g. SEC Weekly Play) are labelled Normal.
  // Only accept Normal for a dedicated foil product with one unambiguous price.
  // Never borrow a Foil quote for normal cards: those can be bad product mappings.
  if (finish !== 'foil' || !exclusivelyFoil || !prices.every(price => subtype(price) === 'normal'))
    return undefined;
  const fallback = unique(prices);
  return fallback.length === 1 ? fallback[0] : undefined;
}

export function tcgPlayerHeadlinePrice(price: TcgPlayerPriceData) {
  return (
    price.marketPrice ??
    price.midPrice ??
    price.lowPrice ??
    price.highPrice ??
    price.directLowPrice ??
    0
  );
}

export function priceString(price: number | null | undefined): string | null {
  return typeof price === 'number' && Number.isFinite(price) && price >= 0
    ? price.toFixed(2)
    : null;
}
