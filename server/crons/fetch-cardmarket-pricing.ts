/** Fetch, pair and publish daily cardmarket batch prices. Scheduled by Coolify. */
import * as Sentry from '@sentry/bun';
import { fetchAndUploadCardMarketPricingGuide } from '../lib/card-prices/fetch-and-upload-cardmarket-pricing-guide.ts';
import { pairCardmarketPricesToDatabase } from '../lib/card-prices/pair-cardmarket-prices-to-database.ts';
import { recomputeBatchPrices } from '../lib/card-prices/recomputeBatchPrices.ts';
import { withPriceImportLock } from '../lib/card-prices/withPriceImportLock.ts';
import { CardPriceSourceType } from '../../types/CardPrices.ts';
import { CRON_SENTRY_MONITOR_SLUGS } from './cron-sentry/sentry-init.ts';
import { SentryCron } from './cron-sentry/sentry-cron.ts';

const cron = new SentryCron(CRON_SENTRY_MONITOR_SLUGS['fetch-cardmarket-pricing']);
let exitCode = 0;
cron.started();
try {
  const result = await withPriceImportLock(CardPriceSourceType.CARDMARKET, async () => {
    const guide = await fetchAndUploadCardMarketPricingGuide();
    const input = await pairCardmarketPricesToDatabase(guide);
    const summary = await recomputeBatchPrices(input);
    console.log('cardmarket daily prices published', {
      source: input.sourceType,
      priceDay: input.priceDay,
      ...summary,
    });
    return summary;
  });
  if (result === null) console.log('cardmarket import already running; skipping.');
  cron.finished();
} catch (error) {
  console.error('cardmarket price import failed:', error);
  cron.crashed(error);
  exitCode = 1;
} finally {
  await Sentry.flush(2000);
}
process.exit(exitCode);
