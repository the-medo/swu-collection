import { cardGroup } from '../../db/schema/card_group.ts';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { and, eq, inArray } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { db } from '../../db';
import { setBatchPriceDaily } from '../../db/schema/set_batch_price_daily.ts';
import { withPriceImportLock } from './withPriceImportLock.ts';
import { CardPriceSourceType } from '../../../types/CardPrices.ts';

const enabled = process.env.SET_BATCH_PRICE_DB_TEST === '1';
if (enabled) {
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/swubase_'))
    throw new Error('Use an isolated local worktree database');
}
async function run(source: string, fail = false) {
  const child = Bun.spawn(
    [
      Bun.which('bun')!,
      '--preload',
      fileURLToPath(new URL('./fixtures/priceCron.preload.ts', import.meta.url)),
      fileURLToPath(new URL(`../../crons/fetch-${source}-pricing.ts`, import.meta.url)),
    ],
    {
      env: { ...process.env, PRICE_CRON_FIXTURE_FAIL: fail ? '1' : '0' },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, output: stdout + stderr };
}

describe.skipIf(!enabled)('price cron entrypoints', () => {
  const id = crypto.randomUUID();
  const ids = [`group:${id}:nonfoil`, `group:${id}:foil`];
  beforeAll(async () => {
    await db
      .insert(cardGroup)
      .values({
        id,
        title: 'Cron price fixture',
        variantIds: ['unresolved-fixture'],
        published: true,
      });
  });
  afterAll(async () => {
    await db.delete(cardGroup).where(eq(cardGroup.id, id));
    await db.delete(setBatchPriceDaily).where(eq(setBatchPriceDaily.priceDay, '2098-02-01'));
  });
  for (const source of [CardPriceSourceType.CARDMARKET, CardPriceSourceType.TCGPLAYER] as const) {
    test(`${source}: success, repeated run, overlap and failed import exit/check-in paths`, async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await run(source);
        expect(result.code).toBe(0);
        expect(result.output).toContain('daily prices published');
        expect(result.output).toContain(`cron-fetch-and-pair-${source}-pricing`);
        expect(result.output).toContain('"status":"in_progress"');
        expect(result.output).toContain('"status":"ok"');
        expect(result.output).toContain('monitor flushed');
        const groups = await db
          .select()
          .from(setBatchPriceDaily)
          .where(
            and(
              inArray(setBatchPriceDaily.batchId, ids),
              eq(setBatchPriceDaily.sourceType, source),
              eq(setBatchPriceDaily.priceDay, '2098-02-01'),
            ),
          );
        expect(groups).toHaveLength(2);
        expect(
          groups.every(
            row => row.memberCount === 1 && row.pricedCount === 0 && row.subtotal === null,
          ),
        ).toBe(true);
      }
      await withPriceImportLock(source, async () => {
        const skipped = await run(source, true);
        expect(skipped.code).toBe(0);
        expect(skipped.output).toContain('already running; skipping');
        expect(skipped.output).toContain('"status":"ok"');
        expect(skipped.output).not.toContain('"status":"error"');
      });
      const failed = await run(source, true);
      expect(failed.code).toBe(1);
      expect(failed.output).toContain('"status":"error"');
      expect(failed.output).toContain('monitor flushed');
      expect(failed.output).not.toContain('daily prices published');
    }, 30000);
  }
});
