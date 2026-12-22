// SWUBASE_CANVAS_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/canvas.import.browser.ts
import { chromium, expect as baseExpect } from 'playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { eq } from 'drizzle-orm';
import { db } from '../../server/db';
import { cardList } from '../../server/db/lists.ts';
import { user } from '../../server/db/schema/auth-schema.ts';
import { authEmailOutbox } from '../../server/db/schema/auth-email.ts';
import { recipientHash, openEmail } from '../../server/lib/auth-email/crypto.ts';
import { cardPools, cardPoolCards } from '../../server/db/schema/card_pool.ts';
import { cardPoolDecks, cardPoolDeckCards } from '../../server/db/schema/card_pool_deck.ts';
import { deck } from '../../server/db/schema/deck.ts';
import { deckCard } from '../../server/db/schema/deck_card.ts';
import { deckInformation } from '../../server/db/schema/deck_information.ts';
import { deleteDecksOwnedByUser } from '../../server/lib/decks/deleteDecks.ts';

const database = new URL(process.env.DATABASE_URL!);
const origin = process.env.BETTER_AUTH_URL!;
if (
  process.env.SWUBASE_CANVAS_BROWSER_TEST !== '1' ||
  database.hostname !== '127.0.0.1' ||
  !database.pathname.startsWith('/swubase_') ||
  process.env.AUTH_EMAIL_MODE !== 'capture' ||
  (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname) &&
    !new URL(origin).hostname.endsWith('.ts.net'))
)
  throw Error('Requires the local worktree in capture mode.');
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 940 } });
const page = await context.newPage();
const email = `canvas-${crypto.randomUUID()}@invalid.local`,
  password = crypto.randomUUID();
const poolId = crypto.randomUUID(),
  deckId = crypto.randomUUID(),
  limitedId = crypto.randomUUID();
const expect = baseExpect.configure({ timeout: 15000 });
page.setDefaultTimeout(15000);
const errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const dialog = page.getByRole('dialog');
async function checkDeckHeadings(container: typeof dialog) {
  const headings = await container.locator('[data-group] text').evaluateAll(nodes =>
    nodes.map(node => ({
      size: node.getAttribute('font-size'),
      lines: node.querySelectorAll('tspan').length,
      top: node.getBoundingClientRect().top,
      left: node.getBoundingClientRect().left,
      right: node.getBoundingClientRect().right,
      text: node.textContent,
    })),
  );
  expect(headings.length).toBeGreaterThan(1);
  expect(headings[0].size).toBeTruthy();
  expect(headings[0].text).toBe('Leader & base');
  expect(headings[0].top).toBeCloseTo(headings[1].top, 0);
  for (const [i, heading] of headings.entries()) {
    expect(heading.size).toBe(headings[0].size);
    expect(heading.lines).toBe(1);
    if (i) {
      expect(heading.left).toBeGreaterThan(headings[0].right);
      if (Math.abs(heading.top - headings[i - 1].top) < 1) {
        expect(heading.left).toBeGreaterThan(headings[i - 1].right);
      } else expect(heading.top).toBeGreaterThan(headings[i - 1].top);
    }
  }
  const space = headings.find(h => h.text?.startsWith('Space units'));
  const events = headings.find(h => h.text?.startsWith('Events'));
  if (space && events) expect(space.top).toBeCloseTo(events.top, 0);
}
const grouping = dialog.getByRole('combobox', { name: /^Group/ });
const sorting = dialog.getByRole('combobox', { name: 'Sort by' });
const copiesMode = dialog.getByRole('combobox', { name: 'Copies' });
const totals = dialog.getByRole('checkbox', { name: 'Group totals' });
const create = dialog.getByRole('button', { name: 'Create canvas', exact: true });
const stage = page.getByRole('region', { name: 'Canvas stage' });
const title = page.getByLabel('Canvas title');
const shot = async (label: string) => {
  if (process.env.CANVAS_SCREENSHOTS !== '1') return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: '.swubase/canvas-import-' + label + '.png' });
};
async function post(path: string, data: object) {
  const res = await context.request.post(origin + '/api/auth/' + path, {
    headers: { Origin: origin },
    data,
  });
  if (!res.ok()) throw Error('Sign-in failed at ' + path);
}
let fixtureOwner: string | undefined;
try {
  await post('sign-up/email', { email, password, name: 'Canvas import fixture' });
  const [message] = await db
    .select()
    .from(authEmailOutbox)
    .where(eq(authEmailOutbox.recipientHash, recipientHash(email)));
  const captured = openEmail(message.payload!) as { email: { url: string } };
  const verify = await context.request.get(captured.email.url, { maxRedirects: 0 });
  await post('reset-password', {
    token: new URL(verify.headers().location).searchParams.get('token'),
    newPassword: password,
  });
  await post('sign-in/email', { email, password });
  const [{ id: userId }] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  const leader = 'sabine-wren--galvanized-revolutionary',
    base = 'energy-conversion-lab',
    marine = 'battlefield-marine';
  const rest = Object.values(cardList)
    .filter(
      card =>
        card?.set === 'sor' &&
        card.cardId !== marine &&
        ['Unit', 'Event', 'Upgrade'].includes(card.type),
    )
    .map(card => card!.cardId);
  const leaders = [
    leader,
    ...Object.values(cardList)
      .filter(card => card?.set === 'sor' && card.type === 'Leader' && card.cardId !== leader)
      .slice(0, 5)
      .map(card => card!.cardId),
  ];
  const pool = [...leaders, marine, marine, ...rest.slice(0, 82)];
  const deckName = 'Sabine testing',
    poolName = 'Spark of Rebellion',
    limitedName = 'Sealed build';
  await db.transaction(async tx => {
    await tx.insert(cardPools).values({
      id: poolId,
      userId,
      set: 'sor',
      type: 'sealed',
      status: 'ready',
      name: poolName,
      visibility: 'private',
      leaders: leaders.join(','),
    });
    await tx
      .insert(cardPoolCards)
      .values(pool.map((cardId, i) => ({ cardPoolId: poolId, cardId, cardPoolNumber: i + 1 })));
    const meta = {
      userId,
      leaderCardId1: leader,
      baseCardId: base,
      description: 'Private description',
    };
    await tx.insert(deck).values([
      { ...meta, id: deckId, name: deckName, format: 1 },
      { ...meta, id: limitedId, name: limitedName, format: 3, cardPoolId: poolId },
    ]);
    await tx.insert(deckInformation).values([{ deckId }, { deckId: limitedId }]);
    await tx.insert(deckCard).values([
      ...[marine, ...rest.slice(0, 18)].map((cardId, i) => ({
        deckId,
        cardId,
        board: 1,
        quantity: i < 12 ? 3 : 2,
        note: 'Private note',
      })),
      ...[marine, ...rest.slice(18, 22)].map(cardId => ({
        deckId,
        cardId,
        board: 2,
        quantity: 2,
      })),
      { deckId, cardId: rest[22], board: 3, quantity: 2 },
    ]);
    await tx
      .insert(cardPoolDecks)
      .values({ deckId: limitedId, cardPoolId: poolId, userId, visibility: 'private' });
    await tx.insert(cardPoolDeckCards).values(
      pool.map((_, i) => ({
        deckId: limitedId,
        cardPoolNumber: i + 1,
        location:
          i === 89 ? ('trash' as const) : i >= 6 && i < 36 ? ('deck' as const) : ('pool' as const),
      })),
    );
  });
  fixtureOwner = userId;
  await page.addLocatorHandler(button('Dismiss'), () => button('Dismiss').click());
  await page.addInitScript(() => {
    if (!localStorage.getItem('vite-ui-theme')) localStorage.setItem('vite-ui-theme', 'light');
  });
  await page.goto(origin + '/canvas');
  await button('Templates').click();
  await expect(dialog.locator('svg[role=img]')).toHaveCount(4);
  await shot('templates');
  await dialog.getByRole('button', { name: 'Keep or mulligan?' }).click();
  await expect(title).toHaveValue('Keep or mulligan?');
  await button('Share canvas').click();
  await button('Export options').click();
  await button('WebP').click();
  const exportWidth = page.getByLabel('Export width');
  await exportWidth.fill('9000');
  await expect(button('Export WebP')).toBeDisabled();
  await exportWidth.fill('1440');
  const [webp] = await Promise.all([page.waitForEvent('download'), button('Export WebP').click()]);
  expect(await sharp(await webp.path()).metadata()).toMatchObject({
    width: 1440,
    height: 810,
    format: 'webp',
  });
  await button('PNG').click();
  await button('1280').click();
  const [png] = await Promise.all([page.waitForEvent('download'), button('Export PNG').click()]);
  expect(await sharp(await png.path()).metadata()).toMatchObject({
    width: 1280,
    height: 720,
    format: 'png',
  });
  await button('PDF').click();
  const [pdf] = await Promise.all([page.waitForEvent('download'), button('Export PDF').click()]);
  expect((await PDFDocument.load(await readFile(await pdf.path()))).getPageCount()).toBe(2);
  await page.keyboard.press('Escape');
  await dialog.getByLabel('Link updates').selectOption('slides-fixed');
  // Drop the response after the server commits. Recover the real link without retrying.
  await page.route(
    '**/presentation?*',
    async route => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await button('Create link').click();
  const link = dialog.getByLabel('Read-only link');
  await expect(link).toBeVisible({ timeout: 30000 });
  const guest = await browser.newPage();
  await guest.goto(await link.inputValue());
  await expect(guest.getByRole('img', { name: 'Slide 1' })).toBeVisible();
  await guest.keyboard.press('ArrowRight');
  await expect(guest.getByRole('img', { name: 'Slide 2' })).toBeVisible();
  await expect(guest.getByLabel('Canvas title')).toHaveCount(0);
  page.once('dialog', d => d.accept());
  await button('Remove link').click();
  await expect(link).toHaveCount(0);
  await guest.reload();
  await expect(guest.getByRole('alert')).toContainText('removed');
  await dialog.getByLabel('Link updates').selectOption('slides-live');
  await button('Create link').click();
  await expect(link).toBeVisible({ timeout: 30000 });
  await guest.goto(await link.inputValue());
  const cover = guest.getByRole('img', { name: 'Slide 1' });
  await expect(cover).toBeVisible();
  const oldCover = await cover.getAttribute('src');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Live · Slideshow', { exact: true })).toBeVisible();
  const caption = stage.locator('[data-slide="0"] [data-kind=text]').first();
  await expect(caption).toBeVisible();
  const box = (await caption.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 1, y + 15, { steps: 3 });
  // SVG vertical lines have zero bounding width even when stroked.
  await expect(stage.locator('[data-guides] line[x1="960"][x2="960"]')).toHaveCount(1);
  await shot('guide');
  await page.keyboard.down('Alt');
  await page.mouse.move(x + 2, y + 16);
  await expect(stage.locator('[data-guides]')).toHaveCount(0);
  // Hold the first image request so the update cannot finish before cancellation.
  let resume!: () => void;
  const paused = new Promise<void>(resolve => {
    resume = resolve;
  });
  await page.route(
    '**/api/canvases/assets/*',
    async route => {
      await paused;
      await route.continue().catch(() => undefined);
    },
    { times: 1 },
  );
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  try {
    // Queue another revision behind the held update. Cancel covers both.
    await expect(button('Cancel publishing')).toBeVisible();
    await title.fill('Updated opening hand');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await button('Cancel publishing').click();
    await expect(button('Retry live update')).toBeVisible();
    await expect(cover).toHaveAttribute('src', oldCover!);
  } finally {
    resume();
  }
  await button('Retry live update').click();
  await expect(cover).not.toHaveAttribute('src', oldCover!, { timeout: 30000 });
  await expect(cover).toBeVisible();
  await guest.keyboard.press('ArrowRight');
  await expect(guest.getByRole('img', { name: 'Slide 2' })).toBeVisible();
  const confirmation = page.waitForEvent('dialog');
  const switchMode = button('Classic canvas').click();
  const prompt = await confirmation;
  await prompt.accept();
  await switchMode;
  expect(prompt.message()).toContain('revokes the live slideshow link');
  await expect(guest.getByRole('alert')).toContainText('removed');
  await guest.close();
  await button('Share canvas').click();
  await button('Export options').click();
  await expect(button('WebP')).toBeVisible();
  await expect(button('PDF')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(button('WebP')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await button('Presentation').click();
  const firstHand = stage.locator('[data-slide="0"] [data-kind=card]').first();
  await firstHand.click();
  await page.keyboard.press('l');
  await expect(firstHand).toHaveAttribute('data-locked', 'true');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(firstHand).toHaveAttribute('data-locked', 'true');
  await firstHand.click();
  await expect(button('Delete selection')).toBeDisabled();
  await expect(stage).toBeFocused();
  const lockedBox = await firstHand.boundingBox();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Delete');
  await expect(stage.locator('[data-slide="0"] [data-kind=card]')).toHaveCount(6);
  expect(await firstHand.boundingBox()).toEqual(lockedBox);
  await expect(firstHand).toHaveAttribute('data-locked', 'true');
  await button('Unlock selection').click();
  await expect(firstHand).not.toHaveAttribute('data-locked', 'true');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.goto(origin + '/canvas');
  await button('From deck').click();
  const search = dialog.getByRole('searchbox');
  await search.fill('No matching deck');
  await expect(dialog.getByText(/No matches/)).toBeVisible();
  await search.fill('Sabine');
  await shot('picker');
  const sourceRead = /\/api\/deck\/bulk\/data\?/;
  await page.route(sourceRead, route => route.fulfill({ json: { decks: {}, cards: {} } }));
  await dialog.getByRole('button', { name: /Sabine testing/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('Deck not found');
  await expect(create).toBeDisabled();
  await page.unroute(sourceRead);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(create).toBeEnabled();
  await expect(dialog.getByRole('checkbox', { name: /Sideboard/ })).toBeChecked();
  const maybe = dialog.getByRole('checkbox', { name: /Maybeboard/ });
  await expect(maybe).not.toBeChecked();
  await expect(grouping).toHaveValue('none');
  await expect(dialog.getByText('Main deck (50)', { exact: true })).toBeVisible();
  await expect(dialog.locator('[data-group]').filter({ hasText: 'Sideboard (10)' })).toBeVisible();
  await checkDeckHeadings(dialog);
  await shot('deck');
  const template = dialog.getByRole('combobox', { name: 'Template' });
  await template.selectOption('breakdown');
  await expect(dialog.locator('[data-group]').filter({ hasText: /Space units/ })).toHaveCount(1);
  await checkDeckHeadings(dialog);
  await template.selectOption('hand');
  await dialog.getByRole('button', { name: 'Show answer' }).click();
  await expect(dialog.locator('[data-group]').filter({ hasText: 'Resources' })).toHaveCount(1);
  await template.selectOption('sideboard');
  await expect(dialog.locator('[data-group]')).toHaveCount(2);
  await template.selectOption('');
  await grouping.selectOption('cost');
  await expect(dialog.locator('[data-group]').filter({ hasText: /Cost\s*2/ })).toHaveCount(1);
  await shot('curve');
  await grouping.selectOption('type');
  await sorting.selectOption('name');
  await copiesMode.selectOption('separate');
  await expect(dialog.locator('[data-kind=card]')).toHaveCount(62);
  await shot('copies');
  await copiesMode.selectOption('hidden');
  await totals.click();
  await maybe.click();
  await expect(dialog.locator('[data-kind=card]')).toHaveCount(27);
  await checkDeckHeadings(dialog);
  await shot('type');
  const sent = page.waitForRequest(
    r => r.method() === 'POST' && r.url() === origin + '/api/canvases',
  );
  await create.click();
  expect((await sent).postData()).not.toContain('Private');
  await expect(title).toHaveValue(deckName);
  await expect(stage.locator('[data-group]').filter({ hasText: /^Ground\s*units$/ })).toBeVisible();
  await expect(stage.getByText('Sideboard', { exact: true })).toBeVisible();
  await expect(stage.getByText('Maybeboard', { exact: true })).toBeVisible();
  await shot('deck-editor');
  await title.fill('Edited copy');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(title).toHaveValue('Edited copy');
  await checkDeckHeadings(stage);
  const [original] = await db.select().from(deck).where(eq(deck.id, deckId));
  expect(original.name).toBe(deckName);
  await page.goto(origin + '/decks/' + deckId);
  await button('Create canvas').first().click();
  await expect(create).toBeEnabled();
  await expect(grouping).toHaveValue('type');
  await expect(sorting).toHaveValue('name');
  await expect(copiesMode).toHaveValue('hidden');
  await expect(totals).not.toBeChecked();
  await expect(maybe).not.toBeChecked();
  await grouping.selectOption('rarity');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await button('Create canvas').first().click();
  await expect(grouping).toHaveValue('type');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await page.goto(origin + '/limited/deck/' + limitedId);
  await button('Create canvas').first().click();
  const unused = dialog.getByRole('checkbox', { name: 'All unused cards (58)' });
  const trash = dialog.getByRole('checkbox', { name: 'All trashed cards (1)' });
  await expect(unused).toBeChecked();
  await expect(trash).not.toBeChecked();
  await expect(grouping).toHaveValue('none');
  await expect(copiesMode).toHaveCount(0);
  await expect(totals).toBeChecked();
  await grouping.selectOption('cost');
  await sorting.selectOption('number');
  await unused.click();
  await expect(dialog.locator('[data-kind=card]')).toHaveCount(32);
  await unused.click();
  await trash.click();
  await expect(dialog.locator('[data-kind=card]')).toHaveCount(91);
  await trash.click();
  await shot('limited');
  await create.click();
  await expect(title).toHaveValue(limitedName);
  await expect(stage.locator('[data-kind=card]')).toHaveCount(90);
  await expect(stage.locator('[data-group]').filter({ hasText: /Cost\s*2/ })).toHaveCount(1);
  await expect(
    stage.locator('[data-group]').filter({ hasText: /Unused\s*cards\s*\(53\)/ }),
  ).toBeVisible();
  await expect(
    stage.locator('[data-group]').filter({ hasText: /Unused\s*leaders\s*\(5\)/ }),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem('vite-ui-theme', 'dark'));
  await page.goto(origin + '/canvas');
  await expect(button('From card pool')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot('gallery');
  await button('From card pool').click();
  await dialog.getByRole('button', { name: /Spark of Rebellion/ }).click();
  await expect(grouping).toHaveValue('aspect');
  await expect(sorting).toHaveValue('cost');
  await grouping.selectOption('rarity');
  await expect(dialog.locator('[data-group]').filter({ hasText: /Common/ })).toHaveCount(1);
  await shot('mobile');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await page.keyboard.press('Escape');
  await page.goto(origin + '/limited/pool/' + poolId + '/detail');
  await button('Create canvas').click();
  await expect(grouping).toHaveValue('aspect');
  await grouping.selectOption('cost');
  await sorting.selectOption('number');
  await expect(dialog.locator('svg[role=img]')).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot('pool');
  await create.click();
  await expect(stage.getByText(poolName, { exact: true })).toBeVisible();
  await expect(stage.locator('[data-kind=card]')).toHaveCount(90);
  await expect(stage.locator('[data-group]').filter({ hasText: 'Cost 2' })).toHaveCount(1);
  await page.reload();
  await expect(stage.locator('[data-kind=card]')).toHaveCount(90);
  const record = await (
    await context.request.get(
      origin + '/api/canvases/' + new URL(page.url()).pathname.split('/').pop(),
    )
  ).json();
  expect(record.data.document.pages[0].source).toMatchObject({
    kind: 'pool',
    id: poolId,
    group: 'cost',
    sort: 'number',
  });
  const tracked = record.data.document.pages[0].source.sections.flatMap(
    (s: { members: string[] }) => s.members,
  );
  expect(new Set(tracked).size).toBe(90);
  const copies = record.data.document.pages[0].objects.filter(
    (o: { cardId?: string }) => o.cardId === marine,
  );
  expect(copies.map((o: { cardPoolNumber: number }) => o.cardPoolNumber)).toEqual([7, 8]);
  expect(copies[0].id).not.toBe(copies[1].id);
  await page.setViewportSize({ width: 1400, height: 920 });
  await stage.locator('[data-kind=card][data-object="' + copies[0].id + '"]').dblclick();
  await button('Selection details').click();
  await expect(page.getByText('Pool card #7', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  console.log('Canvas deck, pool and limited deck imports passed');
} catch (error) {
  await shot('failure');
  throw error;
} finally {
  await browser.close();
  if (fixtureOwner) {
    await deleteDecksOwnedByUser(fixtureOwner, [deckId, limitedId]);
    await db.delete(cardPoolCards).where(eq(cardPoolCards.cardPoolId, poolId));
    await db.delete(cardPools).where(eq(cardPools.id, poolId));
  }
  await db.delete(user).where(eq(user.email, email));
  await db.delete(authEmailOutbox).where(eq(authEmailOutbox.recipientHash, recipientHash(email)));
}
process.exit(0);
