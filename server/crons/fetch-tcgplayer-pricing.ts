/** Fetch, pair and publish daily tcgplayer batch prices. Scheduled by Coolify. */
import * as Sentry from '@sentry/bun';
import { fetchAndUploadTCGPlayerPricing } from '../lib/card-prices/fetch-and-upload-tcgplayer-prices.ts';
import { pairTCGPlayerPricesToDatabase } from '../lib/card-prices/pair-tcgplayer-prices-to-database.ts';
import { recomputeBatchPrices } from '../lib/card-prices/recomputeBatchPrices.ts';
import { withPriceImportLock } from '../lib/card-prices/withPriceImportLock.ts';
import { CardPriceSourceType } from '../../types/CardPrices.ts';
import { CRON_SENTRY_MONITOR_SLUGS } from './cron-sentry/sentry-init.ts';
import { SentryCron } from './cron-sentry/sentry-cron.ts';

const cron = new SentryCron(CRON_SENTRY_MONITOR_SLUGS['fetch-tcgplayer-pricing']);
let exitCode = 0;
cron.started();
try {
  const result = await withPriceImportLock(CardPriceSourceType.TCGPLAYER, async () => {
    const guide = await fetchAndUploadTCGPlayerPricing();
    const input = await pairTCGPlayerPricesToDatabase(guide);
    const summary = await recomputeBatchPrices(input);
    console.log('tcgplayer daily prices published', {
      source: input.sourceType,
      priceDay: input.priceDay,
      ...summary,
    });
    return summary;
  });
  if (result === null) console.log('tcgplayer import already running; skipping.');
  cron.finished();
} catch (error) {
  console.error('tcgplayer price import failed:', error);
  cron.crashed(error);
  exitCode = 1;
} finally {
  await Sentry.flush(2000);
}
process.exit(exitCode);
