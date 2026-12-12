// Imported only by the opt-in subprocess tests. No network or R2 writes are permitted.
import { mock } from 'bun:test';
if (process.env.SET_BATCH_PRICE_DB_TEST !== '1') throw new Error('Test preload only');
mock.module('@sentry/bun', () => ({
  init: () => {},
  captureCheckIn: (value: unknown) => {
    console.log('check-in', JSON.stringify(value));
    return 'fixture-check-in';
  },
  captureException: () => {},
  flush: async () => {
    console.log('monitor flushed');
    return true;
  },
}));
function guide() {
  if (process.env.PRICE_CRON_FIXTURE_FAIL === '1') throw new Error('fixture import failed');
  return { version: 2, priceDay: '2098-02-01', products: {} };
}
mock.module('../fetch-and-upload-cardmarket-pricing-guide.ts', () => ({
  fetchAndUploadCardMarketPricingGuide: async () => guide(),
}));
mock.module('../fetch-and-upload-tcgplayer-prices.ts', () => ({
  fetchAndUploadTCGPlayerPricing: async () => guide(),
}));
