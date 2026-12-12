import { parseArgs } from 'node:util';
import { z } from 'zod';
import { batchPriceSource } from '../../../types/SetBatchPrices.ts';

export const batchPriceBackfillHelp = `Usage: bun run prices:backfill [options]

Reconstruct set-batch and published-group totals from archived provider guides.
Defaults to a dry run for the last 30 completed UTC days, both marketplaces.

  --apply                 Insert missing daily observations (existing rows stay unchanged)
  --days N                Number of days, 1–93 (default: 30)
  --end-date YYYY-MM-DD    Inclusive last day (default: yesterday UTC)
  --source SOURCE         cardmarket, tcgplayer, or all (default: all)
  --archive-dir PATH      Read local archives with the same keys/layout as R2
  --help                  Show this help

Requires DATABASE_URL and, unless --archive-dir is used, R2_ENDPOINT,
R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY (read access to swu-images).
Uses current catalog, mappings and published group membership for every day.
Does not update individual-card prices/history or upload anything to R2.
Missing/invalid archives skip the affected source/day; storage/database errors stop the run.
Exit codes: 0 complete, 2 missing archives, 1 invalid input/archive or other failure.
`;

export function parseBatchPriceBackfillOptions(args: string[], now = new Date()) {
  const { values } = parseArgs({
    args,
    options: {
      apply: { type: 'boolean', default: false },
      days: { type: 'string', default: '30' },
      'end-date': { type: 'string' },
      source: { type: 'string', default: 'all' },
      'archive-dir': { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help) return { help: true as const };
  const days = z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(93))
    .parse(values.days);
  const yesterday = new Date(now);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const endDay = z.iso.date().parse(values['end-date'] ?? yesterday.toISOString().slice(0, 10));
  if (endDay >= now.toISOString().slice(0, 10))
    throw new Error('--end-date must be a completed UTC day (before today)');
  const source = z.union([batchPriceSource, z.literal('all')]).parse(values.source);
  const priceDays = Array.from({ length: days }, (_, index) => {
    const date = new Date(`${endDay}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - days + 1 + index);
    return date.toISOString().slice(0, 10);
  });
  return {
    help: false as const,
    apply: values.apply,
    priceDays,
    sources: source === 'all' ? batchPriceSource.options : [source],
    archiveDir: values['archive-dir'],
  };
}

export type BatchPriceBackfillOptions = Exclude<
  ReturnType<typeof parseBatchPriceBackfillOptions>,
  { help: true }
>;
