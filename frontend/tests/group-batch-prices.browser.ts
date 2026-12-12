// SET_BATCH_PRICE_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/group-batch-prices.browser.ts
import { chromium, expect as baseExpect } from 'playwright/test';
import { eq, inArray } from 'drizzle-orm';
import { mkdir } from 'node:fs/promises';
import { db } from '../../server/db';
import { cardList } from '../../server/db/lists.ts';
import { cardGroup } from '../../server/db/schema/card_group.ts';
import { setBatchPriceDaily } from '../../server/db/schema/set_batch_price_daily.ts';
import { indexCardPrintings } from '../../shared/lib/cardGroupPrintings.ts';
import { getCardGroupBatch } from '../../shared/lib/cardGroupBatches.ts';
import { getBatchMembershipHash } from '../../shared/lib/setBatchMembership.ts';
import { CardPriceSourceType } from '../../types/CardPrices.ts';

const database = new URL(process.env.DATABASE_URL!);
const origin = process.env.BETTER_AUTH_URL!;
if (
  process.env.SET_BATCH_PRICE_BROWSER_TEST !== '1' ||
  database.hostname !== '127.0.0.1' ||
  !database.pathname.startsWith('/swubase_')
)
  throw new Error('Use an isolated local worktree database.');
if (
  !['localhost', '127.0.0.1'].includes(new URL(origin).hostname) &&
  !new URL(origin).hostname.endsWith('.ts.net')
)
  throw new Error('Use a development origin.');
const expect = baseExpect.configure({ timeout: 20000 });
const group = {
  id: crypto.randomUUID(),
  title: 'Group batch price fixture',
  published: true,
  variantIds: [...indexCardPrintings(cardList).values()]
    .filter(p => p.variant.variantName === 'SQ Prize Wall')
    .slice(0, 12)
    .map(p => p.variant.variantId),
};
expect(group.variantIds).toHaveLength(12);
const batches = [getCardGroupBatch(group), getCardGroupBatch(group, 'foil')];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
await page.addLocatorHandler(page.getByRole('button', { name: 'Dismiss', exact: true }), () =>
  page.getByRole('button', { name: 'Dismiss', exact: true }).press('Enter'),
);
const screenshots = '.swubase/set-prices-screenshots';
await mkdir(screenshots, { recursive: true });
try {
  await db.insert(cardGroup).values(group);
  for (const batch of batches) {
    for (const sourceType of [
      CardPriceSourceType.CARDMARKET,
      CardPriceSourceType.TCGPLAYER,
    ] as const) {
      for (let offset = 1; offset >= 0; offset--) {
        const day = new Date();
        day.setUTCDate(day.getUTCDate() - offset);
        const total =
          (batch.finish === 'foil' ? 330 : 110) + (sourceType === 'tcgplayer' ? 100 : 0);
        await db.insert(setBatchPriceDaily).values({
          batchId: batch.id,
          sourceType,
          priceDay: day.toISOString().slice(0, 10),
          subtotal: (total - offset).toFixed(2),
          memberCount: 12,
          pricedCount: batch.finish === 'foil' && sourceType === 'tcgplayer' ? 11 : 12,
          membershipHash: await getBatchMembershipHash(batch),
        });
      }
    }
  }
  const path = `/cards/groups/${group.id}`;
  await page.goto(origin + path);
  const panel = page.getByRole('region', { name: 'Batch price history' });
  const cm = panel.getByRole('region', { name: 'Cardmarket price summary' });
  const tcg = panel.getByRole('region', { name: 'TCGplayer price summary' });
  const finishes = page.getByRole('navigation', { name: 'Batch price finish' });
  await expect(cm.getByText('110.00 €', { exact: true })).toBeVisible();
  await expect(tcg.getByText('$210.00', { exact: true })).toBeVisible();
  await expect(panel.locator('.recharts-line')).toHaveCount(2);
  await expect(panel.getByText(/Only .* cards priced/)).toHaveCount(0);
  await expect(page.locator('article.group')).toHaveCount(12);
  await expect(finishes.getByRole('link', { name: 'Non-foil', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const compact = (await panel.boundingBox())!;
  const first = (await page.locator('article.group').first().boundingBox())!;
  const secondRow = (await page.locator('article.group').nth(3).boundingBox())!;
  expect(Math.abs(secondRow.y - first.y - first.height - 16)).toBeLessThan(2);
  expect(Math.abs(compact.y + compact.height - first.y - first.height)).toBeLessThan(2);
  await page.screenshot({ path: `${screenshots}/group-nonfoil.png`, fullPage: true });
  await panel.getByRole('button', { name: 'Expand price chart' }).click();
  expect((await panel.boundingBox())!.width).toBeGreaterThan(compact.width * 2);
  await finishes.getByRole('link', { name: 'Foil', exact: true }).click();
  await expect(page).toHaveURL(/cgFinish=foil/);
  await expect(cm.getByText('330.00 €', { exact: true })).toBeVisible();
  await expect(tcg.getByText('$430.00', { exact: true })).toBeVisible();
  await expect(tcg.getByRole('status')).toContainText('Only 11/12 cards priced');
  for (const width of [1600, 1100, 640]) {
    await page.setViewportSize({ width, height: 1100 });
    const tile = (await panel.boundingBox())!;
    const portrait = (await page.locator('article.group').first().boundingBox())!;
    expect(Math.abs(tile.y + tile.height - portrait.y - portrait.height)).toBeLessThan(2);
  }
  await page.setViewportSize({ width: 1600, height: 1100 });
  await expect(panel.getByRole('button', { name: 'Expand price chart' })).toBeVisible();
  await page.reload();
  await expect(cm.getByText('330.00 €', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(cm.getByText('110.00 €', { exact: true })).toBeVisible();
  // Saved membership changes warn about historical coverage until the next import.
  await db
    .update(cardGroup)
    .set({ variantIds: group.variantIds.slice(0, 11) })
    .where(eq(cardGroup.id, group.id));
  await page.reload();
  await expect(
    panel.getByRole('button', { name: /Cardmarket and TCGplayer batch changed/ }),
  ).toBeVisible();
  await expect(page.locator('article.group')).toHaveCount(11);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cm.getByText('110.00 €', { exact: true })).toBeVisible();
  const mobile = (await panel.boundingBox())!;
  expect(mobile.width).toBeLessThanOrEqual(390);
  expect(mobile.width).toBeGreaterThan(300);
  await page.screenshot({ path: `${screenshots}/group-mobile.png`, fullPage: true });
  const showcase = [...indexCardPrintings(cardList).values()].find(
    p => p.variant.variantName === 'Showcase',
  )!;
  await db
    .update(cardGroup)
    .set({ variantIds: [showcase.variant.variantId] })
    .where(eq(cardGroup.id, group.id));
  await page.goto(origin + path);
  await expect(page).toHaveURL(/cgFinish=foil/);
  await expect(finishes.getByRole('link', { name: 'Non-foil', exact: true })).toHaveCount(0);
  await expect(finishes.getByRole('link', { name: 'Foil', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(errors).toEqual([]);
  console.log(
    'PASS: group finish URL/default/reload/back, separate marketplace totals, partial coverage, expansion reset, card flow, membership warning and mobile layout.',
  );
} finally {
  await browser.close();
  await db.delete(setBatchPriceDaily).where(
    inArray(
      setBatchPriceDaily.batchId,
      batches.map(batch => batch.id),
    ),
  );
  await db.delete(cardGroup).where(eq(cardGroup.id, group.id));
  await db.$client.end();
}
