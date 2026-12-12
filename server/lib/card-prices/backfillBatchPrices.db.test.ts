import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { cardList } from '../../db/lists.ts';
import { cardGroup } from '../../db/schema/card_group.ts';
import { cardVariantPrice } from '../../db/schema/card_variant_price.ts';
import { setBatchPriceDaily } from '../../db/schema/set_batch_price_daily.ts';
import { getPrintingFinishes } from './priceQuotes.ts';
import { persistBatchPrices, type BatchPriceObservation } from './persistBatchPrices.ts';
import { CardPriceSourceType } from '../../../types/CardPrices.ts';

const enabled = process.env.SET_BATCH_PRICE_DB_TEST === '1';
if (enabled) {
  const url = new URL(process.env.DATABASE_URL!);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.pathname.startsWith('/swubase_'))
    throw new Error('Backfill tests require an isolated local worktree database');
}
const days = ['2001-03-01', '2001-03-02', '2001-03-03'];
const fixtureRows = inArray(setBatchPriceDaily.priceDay, days);
const groupId = crypto.randomUUID();
let directory: string;
let ownsFixtureDates = false;
const selectDay = (day = days[0]) =>
  db
    .select()
    .from(setBatchPriceDaily)
    .where(eq(setBatchPriceDaily.priceDay, day))
    .orderBy(setBatchPriceDaily.batchId, setBatchPriceDaily.sourceType);

async function run(...args: string[]) {
  const child = Bun.spawn(
    [
      process.execPath,
      'scripts/backfill-batch-prices.ts',
      '--archive-dir',
      directory,
      '--days',
      '1',
      '--end-date',
      days[0],
      ...args,
    ],
    { env: process.env, stdout: 'pipe', stderr: 'pipe' },
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

describe.skipIf(!enabled)('batch-price backfill CLI in PostgreSQL', () => {
  beforeAll(async () => {
    // Refuse to overwrite any data outside this test's newly reserved fixture dates.
    expect(await db.select().from(setBatchPriceDaily).where(fixtureRows)).toHaveLength(0);
    ownsFixtureDates = true;
    directory = await mkdtemp(join(tmpdir(), 'swubase-batch-backfill-'));
    const mappings = await db.select().from(cardVariantPrice);
    const cm = mappings.find(mapping => {
      const variant = cardList[mapping.cardId]?.variants[mapping.variantId];
      return (
        mapping.sourceType === 'cardmarket' &&
        /^\d+$/.test(mapping.sourceProductId ?? '') &&
        variant &&
        getPrintingFinishes(variant, cardList[mapping.cardId]?.variants).length === 2 &&
        mappings.some(
          other =>
            other.sourceType === 'tcgplayer' &&
            other.variantId === mapping.variantId &&
            other.cardId === mapping.cardId &&
            /^\d+$/.test(other.sourceProductId ?? ''),
        )
      );
    });
    if (!cm) throw new Error('Fixture needs a shared-finish printing with both provider mappings');
    const tcg = mappings.find(
      mapping =>
        mapping.sourceType === 'tcgplayer' &&
        mapping.variantId === cm.variantId &&
        mapping.cardId === cm.cardId,
    )!;
    await db.insert(cardGroup).values({
      id: groupId,
      title: 'Backfill integration fixture',
      published: true,
      variantIds: [cm.variantId, 'backfill-unresolved-member'],
    });
    await Bun.write(
      join(directory, `card-prices/cardmarket/raw/${days[0]}.json`),
      JSON.stringify({
        createdAt: `${days[0]}T12:00:00Z`,
        priceGuides: [
          {
            idProduct: Number(cm.sourceProductId),
            idCategory: 1644,
            avg: 1.23,
            low: 1.23,
            trend: 1.23,
            avg1: 1.23,
            avg7: 1.23,
            avg30: 1.23,
            'avg-foil': 3.45,
            'low-foil': 3.45,
            'trend-foil': 3.45,
            'avg1-foil': 3.45,
            'avg7-foil': 3.45,
            'avg30-foil': 3.45,
          },
        ],
      }),
    );
    await Bun.write(
      join(directory, `card-prices/tcgplayer/v2/${days[0]}.json`),
      JSON.stringify({
        version: 2,
        priceDay: days[0],
        products: {
          [tcg.sourceProductId!]: ['Normal', 'Foil'].map((subTypeName, index) => ({
            subTypeName,
            marketPrice: index ? 4.56 : 2.34,
            lowPrice: null,
            midPrice: null,
            highPrice: null,
            directLowPrice: null,
          })),
        },
      }),
    );
  });

  afterAll(async () => {
    if (!ownsFixtureDates) return;
    await db.delete(setBatchPriceDaily).where(fixtureRows);
    await db.delete(cardGroup).where(eq(cardGroup.id, groupId));
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  test('dry run, apply and concurrent reruns preserve existing history and all individual prices', async () => {
    const fingerprint = () =>
      db.execute(sql`
      SELECT
        (SELECT md5(string_agg(t::text, '' ORDER BY card_id, variant_id, source_type)) FROM card_variant_price t) AS prices,
        (SELECT md5(string_agg(t::text, '' ORDER BY card_id, variant_id, source_type, created_at)) FROM card_variant_price_history t) AS history,
        (SELECT md5(string_agg(t::text, '' ORDER BY batch_id, source_type, price_day)) FROM set_batch_price_daily t
          WHERE price_day NOT IN ('2001-03-01', '2001-03-02', '2001-03-03')) AS other_batches
    `);
    const before = await fingerprint();
    const dry = await run();
    expect(dry.code).toBe(0);
    const drySummary = JSON.parse(dry.stdout.trim().split('\n').at(-1)!).summary;
    expect(drySummary).toMatchObject({ mode: 'dry-run', inserted: 0 });
    expect(drySummary.wouldInsert).toBeGreaterThan(0);
    expect(await selectDay()).toHaveLength(0);
    const applied = await run('--apply');
    expect(applied.code).toBe(0);
    const rows = await selectDay();
    expect(drySummary.wouldInsert).toBe(rows.length);
    expect(JSON.parse(applied.stdout.trim().split('\n').at(-1)!).summary.inserted).toBe(
      drySummary.wouldInsert,
    );
    expect(rows.length).toBeGreaterThan(200);
    for (const [source, finish, subtotal] of [
      ['cardmarket', 'nonfoil', '1.23'],
      ['cardmarket', 'foil', '3.45'],
      ['tcgplayer', 'nonfoil', '2.34'],
      ['tcgplayer', 'foil', '4.56'],
    ])
      expect(
        rows.find(row => row.sourceType === source && row.batchId === `group:${groupId}:${finish}`),
      ).toMatchObject({ subtotal, memberCount: 2, pricedCount: 1 });
    // Change the archived quote: a rerun must preserve previously recorded values and timestamps.
    const path = join(directory, `card-prices/cardmarket/raw/${days[0]}.json`);
    const raw = await Bun.file(path).json();
    raw.priceGuides[0].low = 999;
    await Bun.write(path, JSON.stringify(raw));
    const repeated = await Promise.all([run('--apply'), run('--apply')]);
    for (const result of repeated) {
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout.trim().split('\n').at(-1)!).summary.inserted).toBe(0);
    }
    expect(await selectDay()).toEqual(rows);
    expect(await fingerprint()).toEqual(before);
  }, 30000);

  test('missing archives exit 2; invalid archives exit 1 after continuing through later dates', async () => {
    expect((await run('--end-date', days[2], '--apply')).code).toBe(2);
    expect(await selectDay(days[2])).toHaveLength(0);
    await Bun.write(join(directory, `card-prices/cardmarket/raw/${days[2]}.json`), '{invalid');
    const bad = await run('--end-date', days[2], '--apply');
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain(
      `Invalid archive card-prices/cardmarket/raw/${days[2]}.json: Invalid JSON`,
    );
    expect(await selectDay(days[2])).toHaveLength(0);
    await Bun.write(join(directory, `card-prices/cardmarket/raw/${days[1]}.json`), '{invalid');
    const cm = await Bun.file(join(directory, `card-prices/cardmarket/raw/${days[0]}.json`)).json();
    cm.createdAt = `${days[2]}T12:00:00Z`;
    await Bun.write(
      join(directory, `card-prices/cardmarket/raw/${days[2]}.json`),
      JSON.stringify(cm),
    );
    const tcg = await Bun.file(join(directory, `card-prices/tcgplayer/v2/${days[0]}.json`)).json();
    tcg.priceDay = days[2];
    await Bun.write(
      join(directory, `card-prices/tcgplayer/v2/${days[2]}.json`),
      JSON.stringify(tcg),
    );
    const continued = await run('--days', '2', '--end-date', days[2], '--apply');
    expect(continued.code).toBe(1);
    const summary = JSON.parse(continued.stdout.trim().split('\n').at(-1)!).summary;
    expect(summary.completedSourceDays).toBe(2);
    expect(summary.invalidArchives).toHaveLength(1);
    expect(summary.missingArchives).toHaveLength(1);
    expect(await selectDay(days[1])).toHaveLength(0);
    expect((await selectDay(days[2])).length).toBeGreaterThan(200);
    expect((await run('--help')).code).toBe(0);
    expect((await run('--days', '0')).code).toBe(1);
  }, 30000);

  test('day transaction rolls back failed inserts and serializes backfill with nightly replacement', async () => {
    const source = CardPriceSourceType.CARDMARKET;
    const priceDay = days[1];
    const row: BatchPriceObservation = {
      batchId: 'group:backfill-transaction:nonfoil',
      sourceType: source,
      priceDay,
      memberCount: 1,
      pricedCount: 1,
      subtotal: '1.00',
      membershipHash: 'fixture',
    };
    await expect(
      persistBatchPrices(
        source,
        priceDay,
        [
          row,
          {
            ...row,
            batchId: 'group:backfill-overflow:nonfoil',
            subtotal: '999999999999999.99',
          },
        ],
        'insert-missing',
      ),
    ).rejects.toThrow();
    expect(await selectDay(priceDay)).toHaveLength(0);
    await Promise.all([
      persistBatchPrices(source, priceDay, [row], 'insert-missing'),
      persistBatchPrices(source, priceDay, [{ ...row, subtotal: '2.00' }], 'replace'),
    ]);
    expect(await selectDay(priceDay)).toMatchObject([{ subtotal: '2.00' }]);
    await expect(
      persistBatchPrices(source, priceDay, [{ ...row, priceDay: days[2] }], 'insert-missing'),
    ).rejects.toThrow('locked source/day');
  });
});
