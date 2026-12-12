import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  batchPriceBackfillHelp,
  parseBatchPriceBackfillOptions,
} from '../server/lib/card-prices/backfillBatchPriceOptions.ts';
import type { PriceArchiveReader } from '../server/lib/card-prices/archivedPriceGuides.ts';

async function main() {
  const options = parseBatchPriceBackfillOptions(process.argv.slice(2));
  if (options.help) {
    console.log(batchPriceBackfillHelp);
    return 0;
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  let read: PriceArchiveReader;
  if (options.archiveDir !== undefined) {
    if (!options.archiveDir || !(await stat(options.archiveDir)).isDirectory())
      throw new Error('--archive-dir must be an existing directory');
    const directory = resolve(options.archiveDir);
    read = async key => {
      let contents: string;
      try {
        contents = await readFile(resolve(directory, key), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      return JSON.parse(contents);
    };
  } else {
    for (const name of ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'])
      if (!process.env[name]) throw new Error(`${name} is required (or use --archive-dir)`);
    const { readPriceFile } = await import('../server/lib/card-prices/priceImportStorage.ts');
    read = readPriceFile;
  }
  const { db } = await import('../server/db/index.ts');
  try {
    const { backfillBatchPrices } = await import(
      '../server/lib/card-prices/backfillBatchPrices.ts'
    );
    const summary = await backfillBatchPrices(options, read);
    return summary.invalidArchives.length ? 1 : summary.missingArchives.length ? 2 : 0;
  } finally {
    await db.$client.end();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Batch price backfill failed');
  process.exitCode = 1;
}
