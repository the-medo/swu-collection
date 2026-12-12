// SET_BATCH_PRICE_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/set-batch-prices.browser.ts
import { chromium, expect as baseExpect } from 'playwright/test';
import { and, eq, inArray } from 'drizzle-orm';
import { mkdir } from 'node:fs/promises';
import { db } from '../../server/db';
import { cardList } from '../../server/db/lists.ts';
import { setBatchPriceDaily } from '../../server/db/schema/set_batch_price_daily.ts';
import { indexCardPrintings } from '../../shared/lib/cardGroupPrintings.ts';
import { getSetCardBatch } from '../../shared/lib/setCardBatches.ts';
import { getSetBatchMembershipHash } from '../../shared/lib/setBatchMembership.ts';
import { SwuSet } from '../../types/enums.ts';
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
const printings = [...indexCardPrintings(cardList).values()];
const standard = getSetCardBatch(printings, SwuSet.HMW, 'prestige');
const foil = getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'foil-prestige');
const serialized = getSetCardBatch(printings, SwuSet.HMW, 'prestige', 'serialized-prestige');
const day = new Date().toISOString().slice(0, 10);
const ids = [standard.id, foil.id, serialized.id];
const where = and(inArray(setBatchPriceDaily.batchId, ids), eq(setBatchPriceDaily.priceDay, day));
const backup = await db.select().from(setBatchPriceDaily).where(where);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(20000);
await page.addLocatorHandler(page.getByRole('button', { name: 'Dismiss', exact: true }), () =>
  page.getByRole('button', { name: 'Dismiss', exact: true }).press('Enter'),
);
const screenshots = '.swubase/set-prices-screenshots';
await mkdir(screenshots, { recursive: true });
try {
  await db.delete(setBatchPriceDaily).where(where);
  for (const batch of [standard, foil]) {
    for (const source of [CardPriceSourceType.CARDMARKET, CardPriceSourceType.TCGPLAYER] as const) {
      await db.insert(setBatchPriceDaily).values({
        batchId: batch.id,
        sourceType: source,
        priceDay: day,
        subtotal:
          batch === standard
            ? source === 'cardmarket'
              ? '123.45'
              : '178.90'
            : source === 'cardmarket'
              ? '12345.67'
              : '23456.78',
        memberCount: 48,
        pricedCount: batch === standard && source === 'cardmarket' ? 47 : 48,
        membershipHash: await getSetBatchMembershipHash(batch),
      });
    }
  }
  const path = '/cards/sets/hmw?csCategory=prestige&csVariant=standard-prestige';
  let releasePrices!: () => void;
  const pricesReady = new Promise<void>(resolve => {
    releasePrices = resolve;
  });
  await page.route('**/api/set/hmw/prices?**', async route => {
    if (new URL(route.request().url()).searchParams.get('sourceType') === 'tcgplayer')
      await pricesReady;
    await route.continue();
  });
  await page.goto(origin + path);
  const panel = page.getByRole('region', { name: 'Batch price history' });
  const cm = panel.getByRole('region', { name: 'Cardmarket price summary' });
  const tcg = panel.getByRole('region', { name: 'TCGplayer price summary' });
  await expect(cm.getByText(/^123\.45 €/)).toBeVisible();
  await expect(tcg.getByText('Loading TCGplayer prices…')).toBeVisible();
  await expect(tcg.locator('span[aria-hidden]')).toBeHidden();
  await expect(panel.getByRole('img')).toBeVisible();
  await expect(panel.locator('.recharts-yAxis')).toHaveCount(1);
  releasePrices();
  await expect(tcg.getByText('$178.90', { exact: true })).toBeVisible();
  await page.unroute('**/api/set/hmw/prices?**');
  await expect(cm.getByRole('status')).toContainText('Only 47/48 cards priced');
  await expect(tcg.getByRole('status')).toHaveCount(0);
  await expect(tcg.getByText(/cards priced/)).toHaveCount(0);
  await expect(panel.locator('.recharts-wrapper')).toHaveCount(1);
  await expect(panel.locator('.recharts-line')).toHaveCount(2);
  // Compact axes retain all five labels, with enough space between them.
  for (const axis of await panel.locator('.recharts-yAxis').all()) {
    const ticks = axis.locator('.recharts-cartesian-axis-tick-value');
    await expect(ticks).toHaveCount(5);
    const bounds = (await Promise.all((await ticks.all()).map(tick => tick.boundingBox())))
      .filter(bound => bound !== null)
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < bounds.length; i++)
      expect(bounds[i].y).toBeGreaterThanOrEqual(bounds[i - 1].y + bounds[i - 1].height);
  }
  const dot = await panel.locator('.recharts-line-dot').first().boundingBox();
  expect(dot).not.toBeNull();
  await page.mouse.move(dot!.x + dot!.width / 2, dot!.y + dot!.height / 2);
  const tooltip = panel.locator('.recharts-tooltip-wrapper');
  await expect(tooltip).toContainText('Cardmarket (EUR)');
  await expect(tooltip).toContainText('TCGplayer (USD)');
  await expect(tooltip).toContainText('47/48 cards priced');
  await expect(tooltip).toContainText('48/48 cards priced');
  await page.mouse.move(0, 0);
  const gallery = panel.locator('..').locator('..');
  const cards = gallery.locator(':scope > article');
  const compact = (await panel.boundingBox())!;
  const firstCard = (await cards.first().boundingBox())!;
  const thirdCard = (await cards.nth(2).boundingBox())!;
  const fourthCard = (await cards.nth(3).boundingBox())!;
  expect(Math.abs(compact.width - (firstCard.width * 2 + 16))).toBeLessThan(2);
  expect(Math.abs(compact.y - firstCard.y)).toBeLessThan(2);
  expect(Math.abs(compact.y - thirdCard.y)).toBeLessThan(2);
  expect(fourthCard.y).toBeGreaterThan(compact.y);
  expect(thirdCard.x + thirdCard.width).toBeLessThan(compact.x);
  // Portrait cards and chart share one row; all five columns resume immediately below.
  const firstRows = await Promise.all(
    (await cards.all()).slice(0, 8).map(card => card.boundingBox()),
  );
  const firstRowBottom = Math.max(...firstRows.slice(0, 3).map(card => card!.y + card!.height));
  expect(Math.abs(fourthCard.y - firstRowBottom - 16)).toBeLessThan(2);
  expect(Math.abs(compact.y + compact.height - firstRowBottom)).toBeLessThan(2);
  expect(Math.abs(firstRows[7]!.y - fourthCard.y)).toBeLessThan(2);
  const details = page.getByRole('dialog', { name: 'About these prices' });
  await panel.getByRole('button', { name: 'About these prices' }).press('Enter');
  await expect(details.getByText('Cardmarket last recorded:', { exact: false })).toBeVisible();
  await expect(details.locator('time')).toHaveCount(2);
  expect(Math.abs((await panel.boundingBox())!.height - compact.height)).toBeLessThan(2);
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('button', { name: 'About these prices' })).toBeFocused();
  const legend = panel.locator('.recharts-legend-wrapper');
  await expect(legend).toHaveCount(0);
  for (const [summary, source] of [
    [cm, 'cardmarket'],
    [tcg, 'tcgplayer'],
  ] as const) {
    const marker = summary.locator('span[aria-hidden]');
    await expect(marker).toBeVisible();
    const markerColor = await marker.evaluate(element => getComputedStyle(element).backgroundColor);
    const lineColor = await panel
      .locator('.recharts-line-curve')
      .nth(source === 'cardmarket' ? 0 : 1)
      .evaluate(element => getComputedStyle(element).stroke);
    expect(markerColor).toBe(lineColor);
  }
  const compactPlot = (await panel.getByRole('img').boundingBox())!;
  await panel.getByRole('button', { name: 'Expand price chart' }).press('Enter');
  const collapse = panel.getByRole('button', { name: 'Collapse price chart' });
  await expect(collapse).toBeFocused();
  const expanded = (await panel.boundingBox())!;
  expect((await panel.getByRole('img').boundingBox())!.height).toBeGreaterThanOrEqual(
    compactPlot.height,
  );
  expect(Math.abs(expanded.width - (await gallery.boundingBox())!.width)).toBeLessThan(2);
  expect((await cards.first().boundingBox())!.y).toBeGreaterThan(expanded.y + expanded.height);
  expect(
    Math.abs((await cards.nth(4).boundingBox())!.y - (await cards.first().boundingBox())!.y),
  ).toBeLessThan(2);
  await page.screenshot({ path: `${screenshots}/standard-prestige-expanded.png`, fullPage: false });
  await collapse.press('Enter');
  await expect(panel.getByRole('button', { name: 'Expand price chart' })).toBeFocused();
  // Intermediate breakpoints keep two chart columns and the remaining cards alongside it.
  for (const [width, firstRowCards] of [
    [1440, 2],
    [900, 1],
    [640, 1],
  ]) {
    await page.setViewportSize({ width, height: 1100 });
    const chart = (await panel.boundingBox())!;
    const card = (await cards.first().boundingBox())!;
    expect(Math.abs(chart.width - (card.width * 2 + 16))).toBeLessThan(2);
    expect(Math.abs(chart.y - (await cards.nth(firstRowCards - 1).boundingBox())!.y)).toBeLessThan(
      2,
    );
    expect((await cards.nth(firstRowCards).boundingBox())!.y).toBeGreaterThan(chart.y);
    const rows = await Promise.all(
      (await cards.all()).slice(0, firstRowCards * 2).map(card => card.boundingBox()),
    );
    const row1Bottom = Math.max(
      ...rows.slice(0, firstRowCards).map(card => card!.y + card!.height),
    );
    expect(Math.abs(rows[firstRowCards]!.y - row1Bottom - 16)).toBeLessThan(2);
    expect(Math.abs(chart.y + chart.height - row1Bottom)).toBeLessThan(2);
  }
  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.screenshot({ path: `${screenshots}/standard-prestige.png`, fullPage: false });
  await panel.getByRole('button', { name: 'Expand price chart' }).press('Enter');
  await page
    .getByRole('navigation', { name: 'Card treatments' })
    .getByRole('link', { name: /^Foil Prestige/ })
    .click();
  await expect(cm.getByText('12345.67 €', { exact: true })).toBeVisible();
  await expect(tcg.getByText('$23456.78', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Expand price chart' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Collapse price chart' })).toHaveCount(0);
  const response = await page.request.get(
    origin + '/api/set/hmw/prices?csCategory=prestige&csVariant=foil-prestige&sourceType=tcgplayer',
  );
  expect(response.status()).toBe(200);
  expect((await response.json()).data.batchId).toBe(foil.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByText('$23456.78', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(
    Math.abs((await panel.boundingBox())!.width - (await gallery.boundingBox())!.width),
  ).toBeLessThan(2);
  expect((await cards.first().boundingBox())!.y).toBeGreaterThan((await panel.boundingBox())!.y);
  const chartBounds = await panel.getByRole('img').boundingBox();
  expect(chartBounds).not.toBeNull();
  const axisTicks = await panel
    .locator('.recharts-yAxis .recharts-cartesian-axis-tick-value')
    .all();
  expect(axisTicks.length).toBeGreaterThan(2);
  for (const tick of axisTicks) {
    const bounds = await tick.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(chartBounds!.x - 1);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(chartBounds!.x + chartBounds!.width + 1);
  }
  await panel.screenshot({ path: `${screenshots}/foil-prestige-mobile.png` });
  const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await panel.screenshot({ path: `${screenshots}/foil-prestige-mobile-light.png` });
  if (wasDark) await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page
    .getByRole('navigation', { name: 'Card treatments' })
    .getByRole('link', { name: /^Serialized Prestige/ })
    .click();
  await expect(cm.getByText('No price history in the last 3 months.')).toBeVisible();
  await expect(tcg.getByText('No price history in the last 3 months.')).toBeVisible();
  await expect(panel.getByRole('img')).toHaveCount(0);
  await expect(cm.locator('span[aria-hidden]')).toBeHidden();
  await expect(tcg.locator('span[aria-hidden]')).toBeHidden();
  await page.setViewportSize({ width: 1600, height: 1100 });
  const emptyPanel = (await panel.boundingBox())!;
  const emptyFirstRow = await Promise.all(
    (await cards.all()).slice(0, 3).map(card => card.boundingBox()),
  );
  const emptyRowBottom = Math.max(...emptyFirstRow.map(card => card!.y + card!.height));
  expect(emptyPanel.height).toBeLessThan(emptyRowBottom - emptyPanel.y);
  expect(Math.abs((await cards.nth(3).boundingBox())!.y - emptyRowBottom - 16)).toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 844 });
  // One marketplace failing must leave the other visible, with its own retry.
  await page.route('**/api/set/hmw/prices?**', route =>
    new URL(route.request().url()).searchParams.get('sourceType') === 'tcgplayer'
      ? route.fulfill({ status: 503, json: { message: 'Fixture price service unavailable' } })
      : route.continue(),
  );
  await page.goto(origin + path);
  await expect(cm.getByText(/^123\.45 €/)).toBeVisible();
  await expect(tcg.getByRole('alert')).toBeVisible({ timeout: 30000 });
  await expect(tcg.locator('span[aria-hidden]')).toBeHidden();
  await expect(panel.getByRole('img')).toBeVisible();
  await page.unroute('**/api/set/hmw/prices?**');
  await tcg.getByRole('button', { name: 'Retry TCGplayer' }).click();
  await expect(tcg.getByText('$178.90', { exact: true })).toBeVisible();
  // A stale refetch failure preserves the cached marketplace and both series.
  await page.route('**/api/set/hmw/prices?**', route =>
    new URL(route.request().url()).searchParams.get('sourceType') === 'tcgplayer'
      ? route.fulfill({ status: 503, json: { message: 'Fixture refresh unavailable' } })
      : route.continue(),
  );
  // Keep this later clock for the remaining navigations; they assert snapshot data,
  // not elapsed time, and each navigation creates a fresh query cache.
  await page.clock.setFixedTime(new Date(Date.now() + 6 * 60 * 1000));
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(tcg.getByRole('alert')).toContainText('Refresh failed.', {
    timeout: 30000,
  });
  await expect(tcg.locator('span[aria-hidden]')).toBeVisible();
  await expect(tcg.getByText('$178.90', { exact: true })).toBeVisible();
  await expect(cm.getByText(/^123\.45 €/)).toBeVisible();
  await expect(panel.locator('.recharts-line')).toHaveCount(2);
  await page.unroute('**/api/set/hmw/prices?**');
  await tcg.getByRole('button', { name: 'Retry TCGplayer' }).click();
  await expect(tcg.getByRole('alert')).toHaveCount(0);
  // An empty marketplace also leaves the other series available.
  await page.setViewportSize({ width: 640, height: 1100 });
  await page.route('**/api/set/hmw/prices?**', async route => {
    if (new URL(route.request().url()).searchParams.get('sourceType') !== 'tcgplayer')
      return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.data.points = [];
    await route.fulfill({ json: body });
  });
  await page.reload();
  await expect(tcg.getByText('No price history in the last 3 months.')).toBeVisible();
  await expect(cm.getByText(/^123\.45 €/)).toBeVisible();
  await expect(panel.getByRole('img')).toBeVisible();
  await expect(tcg.locator('span[aria-hidden]')).toBeHidden();
  const narrowEmpty = (await panel.boundingBox())!;
  const narrowPortrait = (await cards.first().boundingBox())!;
  expect(Math.abs(narrowEmpty.height - narrowPortrait.height)).toBeLessThan(2);
  for (const axis of await panel.locator('.recharts-yAxis').all()) {
    const ticks = (
      await Promise.all(
        (await axis.locator('.recharts-cartesian-axis-tick-value').all()).map(tick =>
          tick.boundingBox(),
        ),
      )
    )
      .filter(bound => bound !== null)
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < ticks.length; i++)
      expect(ticks[i].y).toBeGreaterThanOrEqual(ticks[i - 1].y + ticks[i - 1].height);
  }
  await page.unroute('**/api/set/hmw/prices?**');
  await db
    .update(setBatchPriceDaily)
    .set({ membershipHash: 'changed-catalog-fixture' })
    .where(
      and(
        eq(setBatchPriceDaily.batchId, standard.id),
        eq(setBatchPriceDaily.priceDay, day),
        eq(setBatchPriceDaily.sourceType, CardPriceSourceType.CARDMARKET),
      ),
    );
  await page.goto(origin + path);
  await expect(tcg.getByText('$178.90', { exact: true })).toBeVisible();
  const changedNotice = panel.getByRole('button', { name: /batch changed/ });
  await expect(changedNotice).toHaveCount(1);
  await expect(changedNotice).toHaveAccessibleName(/Cardmarket/);
  await expect(changedNotice).not.toHaveAccessibleName(/TCGplayer/);
  await changedNotice.press('Enter');
  await expect(details.getByText(/The cards in this batch have changed/)).toBeVisible();
  await page.keyboard.press('Escape');
  // Dense daily history must preserve a visible one-day gap, without overlapping dots.
  await page.route('**/api/set/hmw/prices?**', async route => {
    const response = await route.fetch();
    const body = await response.json();
    const observation = body.data.points.at(-1);
    body.data.points = Array.from({ length: 90 }, (_, i) => ({
      ...observation,
      priceDay: new Date(Date.parse(day + 'T00:00:00Z') - (89 - i) * 86400000)
        .toISOString()
        .slice(0, 10),
    })).filter((_, i) => body.data.sourceType !== 'cardmarket' || i !== 45);
    await route.fulfill({ json: body });
  });
  await page.reload();
  const curves = panel.locator('.recharts-line-curve');
  await expect(curves).toHaveCount(2);
  await expect
    .poll(async () => (await curves.nth(0).getAttribute('d'))?.match(/M/g)?.length)
    .toBe(2);
  expect((await curves.nth(1).getAttribute('d'))?.match(/M/g)).toHaveLength(1);
  await expect(panel.locator('circle.recharts-line-dot')).toHaveCount(0);
  await page.unroute('**/api/set/hmw/prices?**');
  // Zero coverage still gets a warning, with no misleading numeric subtotal.
  await page.route('**/api/set/hmw/prices?**', async route => {
    if (new URL(route.request().url()).searchParams.get('sourceType') !== 'tcgplayer')
      return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.data.points = body.data.points.map((point: object) => ({
      ...point,
      subtotal: null,
      pricedCount: 0,
    }));
    await route.fulfill({ json: body });
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.reload();
  await expect(tcg.getByText('No available subtotal', { exact: true })).toBeVisible();
  await expect(tcg.getByRole('status')).toContainText('Only 0/48 cards priced');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.unroute('**/api/set/hmw/prices?**');
  // Landscape cards are shorter than Prestige cards; the info popover must not stretch rows.
  const showcases = getSetCardBatch(printings, SwuSet.ASH, 'leaders', 'showcase');
  const showcaseHash = await getSetBatchMembershipHash(showcases);
  let showcaseState: 'full' | 'partial' | 'error' | 'changed' = 'full';
  await page.route('**/api/set/ash/prices?**', async route => {
    if (
      showcaseState === 'error' &&
      new URL(route.request().url()).searchParams.get('sourceType') === 'tcgplayer'
    )
      return route.fulfill({ status: 503, json: { message: 'Fixture source unavailable' } });
    const response = await route.fetch();
    const body = await response.json();
    body.data.points = [
      {
        priceDay: day,
        subtotal: '123.45',
        memberCount: showcases.printings.length,
        pricedCount:
          showcases.printings.length -
          (showcaseState === 'partial' || showcaseState === 'changed' ? 1 : 0),
        membershipHash: showcaseState === 'changed' ? 'changed-showcase-fixture' : showcaseHash,
        computedAt: new Date().toISOString(),
      },
    ];
    await route.fulfill({ json: body });
  });
  await page.goto(origin + '/cards/sets/ash?csCategory=leaders&csVariant=showcase');
  await expect(panel.locator('.recharts-line')).toHaveCount(2);
  for (const [width, alongside] of [
    [1600, 3],
    [640, 1],
  ]) {
    await page.setViewportSize({ width, height: 1100 });
    const tile = (await panel.boundingBox())!;
    const neighbors = await Promise.all(
      (await cards.all()).slice(0, alongside * 2).map(card => card.boundingBox()),
    );
    const firstBottom = Math.max(
      ...neighbors.slice(0, alongside).map(card => card!.y + card!.height),
    );
    const lastBottom = Math.max(...neighbors.slice(alongside).map(card => card!.y + card!.height));
    expect(Math.abs(neighbors[alongside]!.y - firstBottom - 16)).toBeLessThan(2);
    expect(Math.abs(tile.y + tile.height - lastBottom)).toBeLessThan(2);
    await panel.getByRole('button', { name: 'About these prices' }).press('Enter');
    await expect(details).toBeVisible();
    expect(Math.abs((await panel.boundingBox())!.height - tile.height)).toBeLessThan(2);
    expect(Math.abs((await cards.nth(alongside).boundingBox())!.y - firstBottom - 16)).toBeLessThan(
      2,
    );
    await page.keyboard.press('Escape');
  }
  // Incomplete prices and a single failed marketplace also fit beside short cards.
  for (const state of ['partial', 'error', 'changed'] as const) {
    showcaseState = state;
    await page.reload();
    if (state !== 'error')
      await expect(cm.getByRole('status')).toContainText('Only 17/18 cards priced');
    else await expect(tcg.getByRole('alert')).toContainText('Prices unavailable.');
    if (state === 'changed')
      await expect(
        panel.getByRole('button', { name: /Cardmarket and TCGplayer batch changed/ }),
      ).toBeVisible();
    const tile = (await panel.boundingBox())!;
    const top = (await cards.first().boundingBox())!;
    const bottom = (await cards.nth(1).boundingBox())!;
    expect(Math.abs(bottom.y - top.y - top.height - 16)).toBeLessThan(2);
    expect(Math.abs(tile.y + tile.height - bottom.y - bottom.height)).toBeLessThan(2);
  }
  await page.unroute('**/api/set/ash/prices?**');
  expect(errors).toEqual([]);
  console.log(
    'PASS: live gallery/API selections, partial coverage, combined marketplaces, independent loading/empty/error/retry states, tooltip coverage, changed membership, keyboard expansion and responsive grid layout.',
  );
} catch (error) {
  await page.screenshot({ path: `${screenshots}/failure.png`, fullPage: false });
  console.error('Browser errors:', errors);
  console.error(
    'Price panel:',
    await page
      .getByRole('region', { name: 'Batch price history' })
      .innerText()
      .catch(() => 'absent'),
  );
  throw error;
} finally {
  await browser.close();
  await db.delete(setBatchPriceDaily).where(where);
  if (backup.length) await db.insert(setBatchPriceDaily).values(backup);
  await db.$client.end();
}
