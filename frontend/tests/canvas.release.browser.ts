// SWUBASE_CANVAS_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/canvas.release.browser.ts
import { chromium, expect as baseExpect } from 'playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { eq } from 'drizzle-orm';
import { db } from '../../server/db';
import { cardList } from '../../server/db/lists.ts';
import { user } from '../../server/db/schema/auth-schema.ts';
import { authEmailOutbox } from '../../server/db/schema/auth-email.ts';
import { recipientHash, openEmail } from '../../server/lib/auth-email/crypto.ts';
import { templateDraft } from '../../shared/canvas/templates.ts';
import { blankCanvas } from '../../shared/types/canvas.ts';
import { copyPage } from '../../shared/canvas/copy.ts';
import { canvasService } from '../../server/lib/canvases/service.ts';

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
const expect = baseExpect.configure({ timeout: 15000 });
page.setDefaultTimeout(15000);
const errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const dialog = page.getByRole('dialog');
const stage = page.getByRole('region', { name: 'Canvas stage' });
const title = page.getByLabel('Canvas title');
const shot = async (label: string) => {
  if (process.env.CANVAS_SCREENSHOTS !== '1') return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: '.swubase/canvas-release-' + label + '.png' });
};
async function post(path: string, data: object) {
  const res = await context.request.post(origin + '/api/auth/' + path, {
    headers: { Origin: origin },
    data,
  });
  if (!res.ok()) throw Error('Sign-in failed at ' + path);
}

try {
  await post('sign-up/email', { email, password, name: 'Canvas release fixture' });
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
  // Open the preceding Dexie schema first, with a sentinel in an existing store.
  await page.route(origin + '/test-upgrade', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script type="module" src="/@vite/client"></script>',
    }),
  );
  await page.route('**/src/dexie/db.ts*', async route => {
    const response = await route.fetch();
    const code = await response.text();
    await route.fulfill({
      response,
      body: code.replace(/this\.version\(12\)\.stores\([\s\S]*?\}\);/, ''),
    });
  });
  await page.goto(origin + '/test-upgrade');
  expect(
    await page.evaluate(async () => {
      const path = '/src/dexie/db.ts';
      const { db } = await import(path);
      await db.cardListCache.put({ key: 'upgrade-test', value: 'still here' });
      return db.verno;
    }),
  ).toBe(11);
  await page.unroute('**/src/dexie/db.ts*');
  const template = templateDraft('hand', cardList);
  template.title = 'Opening lesson';
  const source = await canvasService.create(userId, template);
  const target = await canvasService.create(userId, { ...blankCanvas(), title: 'Private tactics' });
  const show = templateDraft('hand', cardList);
  show.title = 'Full workshop';
  while (show.document.pages.length < 20)
    show.document.pages.push(copyPage(show.document.pages[show.document.pages.length % 2]));
  const workshop = await canvasService.create(userId, show);
  await page.addLocatorHandler(button('Dismiss'), () => button('Dismiss').click());
  await page.goto(origin + '/canvas');
  const search = page.getByLabel('Search canvases');
  const type = page.getByLabel('Filter by type');
  await expect(search).toBeVisible();
  expect(
    await page.evaluate(async () => {
      const path = '/src/dexie/db.ts';
      const { db } = await import(path);
      return [
        db.verno,
        (await db.cardListCache.get('upgrade-test'))?.value,
        await db.canvasBackups.count(),
      ];
    }),
  ).toEqual([12, 'still here', 0]);
  await type.selectOption('presentation');
  await expect(page.locator('article')).toHaveCount(2);
  await search.fill('OPENING');
  await expect(page.locator('article')).toHaveCount(1);
  await page.getByRole('link', { name: 'Open Opening lesson' }).click();
  await expect(title).toHaveValue(source.title);
  const menu = (name: string) => page.getByRole('menuitem', { name, exact: true });
  const first = stage.locator('[data-slide="0"] [data-kind=card]').first();
  await first.click({ button: 'right' });
  await expect(menu('Ungroup')).toBeVisible();
  await shot('menu');
  await menu('Layout').hover();
  await page.getByRole('menuitem', { name: /^grid$/i }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect((await canvasService.get(userId, source.id)).document.pages[0].groups[0].layout).toBe(
    'grid',
  );
  await stage.focus();
  await page.keyboard.press('Control+c');
  await expect(page.getByText('6 objects copied', { exact: true })).toBeVisible();
  await page.goto(origin + '/canvas/' + target.id);
  await expect(title).toHaveValue(target.title);
  await stage.focus();
  await page.keyboard.press('Control+v');
  const cards = stage.locator('[data-kind=card]');
  await expect(cards).toHaveCount(6);
  await expect(stage.locator('[data-group]')).toHaveCount(1);
  const firstBounds = (await cards.first().boundingBox())!;
  await page.keyboard.press('Control+v');
  await expect(cards).toHaveCount(12);
  const pastedBounds = (await cards.nth(6).boundingBox())!;
  expect(pastedBounds.x).toBeGreaterThan(firstBounds.x);
  expect(pastedBounds.y).toBeGreaterThan(firstBounds.y);
  await page.keyboard.press('Control+z');
  await expect(cards).toHaveCount(6);
  await cards.first().click({ button: 'right' });
  await menu('Lock').click();
  await cards.first().click({ button: 'right' });
  await expect(menu('Delete')).toHaveAttribute('aria-disabled', 'true');
  await menu('Unlock').click();
  await stage.click({ position: { x: 40, y: 70 }, button: 'right' });
  await menu('Paste here').click();
  await expect(cards).toHaveCount(12);
  await button('Undo').click();
  await expect(cards).toHaveCount(6);
  await title.fill('Updated tactics');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await button('Version history').click();
  await dialog.getByRole('button', { name: /v0 ·/ }).click();
  await expect(button('Restore version')).toBeEnabled();
  await shot('history');
  await button('Restore version').click();
  await expect(title).toHaveValue(target.title);
  await expect(cards).toHaveCount(0);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await button('Undo').click();
  await expect(title).toHaveValue('Updated tactics');
  await expect(cards).toHaveCount(6);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  // Simulate a dropped autosave followed by closing the tab without a successful retry.
  const path = origin + '/canvas/' + target.id;
  const lost = await context.newPage();
  await lost.goto(path);
  const field = lost.getByLabel('Canvas title');
  await expect(field).toHaveValue('Updated tactics');
  await lost.route('**/api/canvases/' + target.id, route =>
    route.request().method() === 'PATCH' ? route.abort() : route.continue(),
  );
  await field.fill('Recovered strategy');
  await expect(lost.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  const local = await page.evaluate(async () => {
    const database = '/src/dexie/db.ts',
      storage = '/src/dexie/canvas.ts';
    const { db } = await import(database);
    const { readClipboard, savedBackups } = await import(storage);
    const [backup] = await db.canvasBackups.toArray();
    return [
      backup.draft.title,
      Object.hasOwnProperty.call(backup.draft.document, 'images'),
      (await savedBackups('someone-else', backup.canvasId)).length,
      !!(await readClipboard('someone-else')),
      (await savedBackups(backup.userId, backup.canvasId)).length,
    ];
  });
  expect(local).toEqual(['Recovered strategy', false, 0, false, 0]);
  await lost.close();
  await page.reload();
  await expect(dialog).toContainText('Unsaved draft found');
  await expect(button('Restore draft')).toBeEnabled();
  await shot('draft');
  await button('Restore draft').click();
  await expect(title).toHaveValue('Recovered strategy');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(title).toHaveValue('Recovered strategy');
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(async () => {
      const database = '/src/dexie/db.ts';
      return (await import(database)).db.canvasBackups.count();
    }),
  ).toBe(0);
  console.log('Upgrade, filters, context menu, clipboard, history and recovery passed');
  await page.goto(origin + '/canvas/' + workshop.id);
  await expect(title).toHaveValue(show.title);
  await button('Share canvas').click();
  await button('Export options').click();
  await button('PDF').click();
  const [pdf] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    button('Export PDF').click(),
  ]);
  expect((await PDFDocument.load(await readFile(await pdf.path()))).getPageCount()).toBe(20);
  await page.keyboard.press('Escape');
  await dialog.getByLabel('Link updates').selectOption('slides-live');
  const cancel = dialog.getByRole('button', { name: 'Cancel publishing' });
  const retry = dialog.getByRole('button', { name: 'Retry', exact: true });
  const link = dialog.getByLabel('Read-only link');
  const footer = dialog.getByRole('region', { name: 'Share canvas' });
  const height = await footer.evaluate(node => node.clientHeight);
  await button('Create link').click();
  await expect(dialog.getByRole('progressbar')).toHaveAttribute(
    'aria-valuetext',
    /Rendering slide \d+ of 20/,
  );
  expect(await footer.evaluate(node => node.clientHeight)).toBe(height);
  await cancel.click();
  await expect(retry).toBeVisible();
  await expect(link).toHaveCount(0);

  // The next upload fails. Subsequent retries should reuse the same frames.
  await page.route('**/presentation?*', route => route.abort(), { times: 1 });
  await retry.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Publishing slideshow"]')
        ?.getAttribute('aria-valuetext') === 'Rendering slide 17 of 20',
    undefined,
    { timeout: 120000 },
  );
  await shot('rendering');
  await expect(dialog.getByRole('alert')).toContainText('Connection lost', { timeout: 60000 });
  await expect(retry).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 750000,
  });
  await retry.click();
  await expect(dialog.getByText(/Uploading slides · [1-9]\d?%/)).toBeVisible();
  await shot('uploading');
  await cancel.click();
  await expect(retry).toBeVisible();
  await cdp.detach();

  await retry.click();
  await expect(dialog.getByText('Processing slides…')).toBeVisible();
  await shot('processing');
  await cancel.click();
  await expect(retry).toBeVisible();
  await expect(link).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 940 });
  await retry.click();
  await expect(link).toBeVisible({ timeout: 120000 });
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await guest.goto(await link.inputValue());
  await expect(guest.getByRole('img', { name: 'Slide 1', exact: true })).toBeVisible();
  await guest.keyboard.press('End');
  await expect(guest.getByRole('img', { name: 'Slide 20' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'All canvases' }).click();
  await expect(page.locator('article').getByText('Live link')).toBeVisible();
  await shot('gallery');
  await page.getByLabel('Filter by sharing').selectOption('live');
  await expect(page.locator('article')).toHaveCount(1);
  await expect(page.locator('article')).toContainText('Full workshop');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('gallery-mobile');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(errors).toEqual([]);
  console.log('20-slide PDF, publication and mobile viewing passed');
} catch (error) {
  await shot('failure');
  throw error;
} finally {
  await browser.close();
  await db.delete(user).where(eq(user.email, email));
  await db.delete(authEmailOutbox).where(eq(authEmailOutbox.recipientHash, recipientHash(email)));
}
process.exit(0);
