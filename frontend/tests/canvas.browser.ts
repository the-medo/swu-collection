// SWUBASE_CANVAS_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/canvas.browser.ts
import { chromium, expect as baseExpect } from 'playwright/test';
import sharp from 'sharp';
import { eq } from 'drizzle-orm';
import { db } from '../../server/db';
import { createUserFileService } from '../../server/lib/user-files/service.ts';
import { user } from '../../server/db/schema/auth-schema.ts';
import { authEmailOutbox } from '../../server/db/schema/auth-email.ts';
import { recipientHash, openEmail } from '../../server/lib/auth-email/crypto.ts';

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
const context = await browser.newContext({ viewport: { width: 1480, height: 940 } });
const page = await context.newPage();
const email = `canvas-${crypto.randomUUID()}@invalid.local`;
const password = crypto.randomUUID();
const errors: string[] = [];
page.on('pageerror', err => errors.push(err.message));
page.setDefaultTimeout(14000);
const expect = baseExpect.configure({ timeout: 14000 });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const shot = async (name: string) => {
  if (process.env.CANVAS_SCREENSHOTS === '1') {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `.swubase/canvas-${name}.png` });
  }
};
const post = async (path: string, data: object) => {
  const result = await context.request.post(origin + '/api/auth/' + path, {
    headers: { Origin: origin },
    data,
  });
  if (!result.ok()) throw Error('Local sign-in failed at ' + path);
};
try {
  expect((await context.request.get(origin + '/api/canvases')).status()).toBe(401);
  await page.addLocatorHandler(button('Dismiss'), () => button('Dismiss').click());
  const stage = page.getByRole('region', { name: 'Canvas stage' });
  const cards = stage.locator('[data-kind=card]');
  const title = page.getByLabel('Canvas title');
  const previewRequests: string[] = [];
  page.on('request', request => {
    if (
      page.url() === origin + '/canvas/preview' &&
      new URL(request.url()).pathname.startsWith('/api/canvases')
    )
      previewRequests.push(request.method());
  });
  await page.goto(origin + '/canvas/preview');
  await expect(title).toHaveValue('Sabine’s opening hand');
  await expect(cards.locator('image')).toHaveCount(8);
  await expect(button('Save a copy')).toHaveCount(0);
  // A long object list must scroll inside the tools panel without pushing the stage up.
  const tools = page.getByRole('complementary', { name: 'Canvas tools' });
  const paper = stage.locator('svg[role=group]');
  const initialPaper = (await paper.boundingBox())!;
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0);
  await tools.hover();
  await page.mouse.wheel(0, 500);
  await expect.poll(() => tools.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await tools.evaluate(node => (node.scrollTop = 0));
  expect(await paper.boundingBox()).toEqual(initialPaper);

  const atX = Math.round(initialPaper.x + initialPaper.width * 0.3);
  const atY = Math.round(initialPaper.y + initialPaper.height * 0.4);
  await page.mouse.move(atX, atY);
  await page.mouse.wheel(0, -120);
  await expect
    .poll(async () => (await paper.boundingBox())!.width)
    .toBeGreaterThan(initialPaper.width);
  const zoomed = (await paper.boundingBox())!;
  const ratio = zoomed.width / initialPaper.width;
  expect(zoomed.x + (atX - initialPaper.x) * ratio).toBeCloseTo(atX, 0);
  expect(zoomed.y + (atY - initialPaper.y) * ratio).toBeCloseTo(atY, 0);
  await page.mouse.wheel(0, 120);
  await expect
    .poll(async () => (await paper.boundingBox())!.width)
    .toBeCloseTo(initialPaper.width, 0);
  expect(await page.evaluate(() => scrollY)).toBe(0);

  const panCard = cards.first();
  const cardRect = (await panCard.boundingBox())!;
  const panX = Math.round(cardRect.x + cardRect.width / 2);
  const panY = Math.round(cardRect.y + cardRect.height / 2);
  await page.mouse.move(panX, panY);
  await page.mouse.down({ button: 'middle' });
  await expect(stage).toHaveCSS('cursor', 'grabbing');
  await expect(panCard).toHaveCSS('cursor', 'grabbing');
  await page.mouse.move(panX + 60, panY + 30);
  await page.mouse.up({ button: 'middle' });
  await expect(stage).toHaveCSS('cursor', 'default');
  await expect(panCard).toHaveCSS('cursor', 'move');
  const panned = (await paper.boundingBox())!;
  expect(panned.x - initialPaper.x).toBeCloseTo(60, 0);
  expect(panned.y - initialPaper.y).toBeCloseTo(30, 0);
  await expect(button('Undo')).toBeDisabled();
  await button('Fit to window').click();
  await button('Pan').click();
  await expect(panCard).toHaveCSS('cursor', 'grab');
  await page.mouse.move(panX, panY);
  await page.mouse.down();
  await expect(panCard).toHaveCSS('cursor', 'grabbing');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(panCard).toHaveCSS('cursor', 'move');

  const folder = (label: string) =>
    page.locator('[data-folder]').filter({ has: button('Collapse ' + label) });
  await expect(folder('Resources').locator('[data-layer]')).toHaveCount(2);
  await expect(folder('Keep').locator('[data-layer]')).toHaveCount(4);
  for (const name of ['Keep', 'Resources'])
    await expect(folder(name).getByText('Battlefield Marine')).toHaveCount(1);
  await button('Collapse Resources').click();
  await expect(page.getByText('Poe Dameron', { exact: true })).toHaveCount(0);
  await button('Expand Resources').click();
  const member = (name: string, label: string) =>
    folder(name).locator('[data-layer]').filter({ hasText: label });
  // Select just the middle two cards of the fan, then toggle individual
  // members without selecting the whole folder.
  const subset = page.locator('[data-layer][aria-pressed=true]');
  const keepRows = folder('Keep').locator('[data-layer]');
  const floating = page.getByRole('group', { name: 'Selection controls' });
  const sortButton = floating.getByRole('button', { name: 'Sort cards' });
  const layoutButton = floating.getByRole('button', { name: 'Card layout' });
  await page.mouse.move(
    initialPaper.x + initialPaper.width * 0.43,
    initialPaper.y + initialPaper.height * 0.7,
  );
  await page.mouse.down();
  await page.mouse.move(
    initialPaper.x + initialPaper.width * 0.53,
    initialPaper.y + initialPaper.height * 0.35,
    { steps: 6 },
  );
  await page.mouse.up();
  await expect(subset).toHaveCount(2);
  await expect(keepRows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(keepRows.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(layoutButton).toBeVisible();
  await expect(sortButton).toBeVisible();
  await expect(button('Ungroup')).toHaveCount(0);
  await cards.nth(4).click({ modifiers: ['Shift'] });
  await expect(subset).toHaveCount(1);
  await cards.nth(2).click({ modifiers: ['Control'] });
  await expect(subset).toHaveCount(2);
  const lastKeep = await cards.nth(5).boundingBox();
  await layoutButton.click();
  await button('Column').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-folder]')).toHaveCount(2);
  await expect(button('Layout for Keep')).toHaveText(/fan/i);
  await sortButton.click();
  const sortMenu = page.getByRole('menu', { name: 'Sort cards' });
  await expect(sortMenu.getByRole('menuitem')).toHaveCount(5);
  await sortMenu.getByRole('menuitem', { name: 'Name' }).click();
  await expect(sortMenu).toHaveCount(0);
  await expect(keepRows.first()).toContainText('Battlefield Marine');
  await expect(keepRows.nth(1)).toContainText('Green Squadron');
  await expect(keepRows.nth(2)).toContainText('Wing Leader');
  await expect(subset).toHaveCount(2);
  expect(await cards.nth(5).boundingBox()).toEqual(lastKeep);
  await button('Undo').click();
  await expect(keepRows.first()).toContainText('Green Squadron');
  await button('Undo').click();
  await expect(button('Undo')).toBeDisabled();
  const marine = member('Keep', 'Battlefield Marine');
  const marineId = await marine.getAttribute('data-layer');
  await marine.dragTo(folder('Resources').getByText('Resources', { exact: true }));
  const marines = member('Resources', 'Battlefield Marine');
  await expect(marines).toHaveCount(2);
  await expect(marines.last()).toHaveAttribute('data-layer', marineId!);
  await marines.last().click();
  await expect(marines.first()).toHaveAttribute('aria-pressed', 'false');
  await expect(marines.last()).toHaveAttribute('aria-pressed', 'true');
  await button('Undo').click();
  await expect(marine).toHaveAttribute('data-layer', marineId!);
  const wing = member('Keep', 'Wing Leader');
  const wingId = await wing.getAttribute('data-layer');
  await wing.dragTo(folder('Resources').getByText('Resources', { exact: true }));
  await expect(member('Resources', 'Wing Leader')).toHaveAttribute('data-layer', wingId!);
  await expect(stage.getByText('Resources (3)')).toBeVisible();
  await expect(stage.getByText('Keep (3)')).toBeVisible();
  await button('Undo').click();
  await expect(wing).toHaveAttribute('data-layer', wingId!);
  await button('Redo').click();
  await expect(member('Resources', 'Wing Leader')).toBeVisible();
  await button('Undo').click();
  await wing.click();
  await member('Keep', 'Fleet Lieutenant').click({ modifiers: ['Control'] });
  await wing.dragTo(folder('Resources').getByText('Resources', { exact: true }));
  await expect(stage.getByText('Keep (2)')).toBeVisible();
  await expect(stage.getByText('Resources (4)')).toBeVisible();
  await button('Undo').click();
  const firstKeep = member('Keep', 'Green Squadron');
  await firstKeep.dragTo(page.getByLabel('Find objects'));
  await expect(stage.getByText('Keep (3)')).toBeVisible();
  await expect(folder('Keep').locator('[data-layer]')).toHaveCount(3);
  await button('Undo').click();
  await wing.press('Space');
  await expect(wing).toHaveAttribute('aria-pressed', 'true');
  await wing.press('m');
  await stage.focus();
  await expect(page.locator('[data-outside]')).toHaveCount(0);
  await wing.press('m');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(folder('Keep').locator('[data-layer]').nth(1)).toHaveAttribute(
    'data-layer',
    wingId!,
  );
  await button('Undo').click();
  await button('Layout for Keep').click();
  for (const preset of [
    'Column',
    'Grid',
    'Spread',
    'Stack',
    'Cascade',
    'Ring',
    'Free',
    'Row',
    'Fan',
  ]) {
    await button(preset).click();
    await expect(button(preset)).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('Escape');
  await button('Reset example').click();
  await stage.getByText('Resources (2)', { exact: true }).dblclick();
  const groupTitle = page.getByLabel('Edit group title');
  await expect(groupTitle).toHaveValue('Resources');
  await groupTitle.fill('Discard me');
  await groupTitle.press('Escape');
  await expect(stage.getByText('Resources (2)', { exact: true })).toBeVisible();
  await stage.getByText('Resources (2)', { exact: true }).dblclick();
  await groupTitle.fill('Opening resources');
  await groupTitle.press('Enter');
  await expect(stage.getByText('Opening resources (2)')).toBeVisible();
  await expect(stage.locator('[data-kind=title]')).toHaveCount(1);
  await folder('Opening resources').getByText('Opening resources', { exact: true }).dblclick();
  const folderName = page.getByLabel('Rename group');
  await folderName.fill('Spend first');
  await folderName.press('Enter');
  await expect(stage.getByText('Spend first (2)')).toBeVisible();
  await button('Undo').click();
  await expect(stage.getByText('Opening resources (2)')).toBeVisible();
  await folder('Opening resources').getByText('Opening resources', { exact: true }).click();
  await folder('Keep')
    .getByText('Keep', { exact: true })
    .click({ modifiers: ['Shift'] });
  await stage.getByText('Opening resources (2)').click();
  await expect(page.locator('[data-folder] [data-layer][aria-pressed=true]')).toHaveCount(6);
  await stage.getByText('Leader & base', { exact: true }).dblclick();
  await page.getByLabel('Edit text on canvas').fill('Leader and home');
  await page.keyboard.press('Enter');
  await expect(stage.getByText('Leader and home')).toBeVisible();
  await page.locator('[data-layer]').getByText('Leader and home', { exact: true }).dblclick();
  await page.getByLabel('Rename title').fill('New base');
  await page.getByLabel('Rename title').press('Enter');
  await expect(stage.getByText('New base', { exact: true })).toBeVisible();
  for (const kind of ['title', 'text', 'headline']) {
    const label = stage.locator(`[data-kind=${kind}]`);
    const original = await label.textContent();
    await label.dblclick();
    const field = page.getByLabel('Edit text on canvas');
    await field.fill('Temporary wording');
    await field.press('Escape');
    await expect(label).toHaveText(original!);
  }
  await expect(button('Use title')).toHaveAttribute('aria-pressed', 'true');
  await button('Reset example').click();
  await cards.first().click();
  await button('Flip').click();
  await title.fill('Practice hand');
  await stage.focus();
  await page.keyboard.press('Control+s');
  await expect(
    page.getByText('Preview edits are temporary.', { exact: true }).first(),
  ).toBeVisible();
  await button('Reset example').click();
  await expect(title).toHaveValue('Sabine’s opening hand');
  await button('Undo').click();
  await expect(title).toHaveValue('Practice hand');
  await page.reload();
  await expect(title).toHaveValue('Sabine’s opening hand');
  await page.goto(origin + '/canvas');
  await page.getByRole('link', { name: 'Try an example canvas' }).click();
  await expect(title).toHaveValue('Sabine’s opening hand');
  expect(previewRequests).toEqual([]);
  await post('sign-up/email', { email, password, name: 'Canvas fixture' });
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
  await page.goto(origin + '/canvas');
  await expect(page.getByText('Create your first canvas')).toBeVisible();
  await shot('empty');
  await button('New canvas').last().click();
  await page.getByLabel('Canvas title').fill('Opening hand');
  await button('Command').click();
  await button('Cunning').click();
  const aspects = page.getByRole('group', { name: 'Background aspects' });
  const picked = aspects.locator('button[aria-pressed=true]');
  await expect(aspects.getByRole('button')).toHaveCount(6);
  await expect(picked.first()).toHaveAttribute('aria-label', 'Command');
  await button('Cunning').dragTo(button('Command'));
  await expect(picked).toHaveCount(2);
  await expect(picked.first()).toHaveAttribute('aria-label', 'Cunning');
  await button('Undo').click();
  await expect(picked.first()).toHaveAttribute('aria-label', 'Command');
  await button('Cunning').press('ArrowLeft');
  await expect(picked.first()).toHaveAttribute('aria-label', 'Cunning');
  await button('Aggression').click();
  await button('Cunning').press('ArrowRight');
  await expect(button('Cunning')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(picked.nth(2)).toHaveAttribute('aria-label', 'Cunning');
  await page.keyboard.press('Enter');
  await expect(button('Cunning')).toBeFocused();
  await expect(picked).toHaveCount(2);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(picked.first()).toHaveAttribute('aria-label', 'Cunning');
  await button('Aggression').click();
  const menu = page.getByRole('dialog', { name: 'Workspace layout' });
  const grain = tools.getByRole('switch', { name: 'Grain' });
  await grain.click();
  await expect(stage.locator('pattern')).toHaveCount(0);
  await grain.click();
  await expect(stage.locator('pattern use')).toHaveCount(3);
  const expectWorkspace = async (...options: string[]) => {
    await button('Workspace').click();
    for (const name of options) {
      await expect(menu.getByRole('button', { name, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  };
  const choose = async (option: string) => {
    await button('Workspace').click();
    await menu.getByRole('button', { name: option, exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  };
  const add = async (name: string) => {
    if (await button('Add content').isVisible()) await button('Add content').click();
    else if (await button('Add card').isVisible()) await button('Add card').click();
    const field = page.getByPlaceholder('Search...').last();
    await field.fill(name);
    await page.locator('[cmdk-item]').first().click();
  };
  await expect(
    page.getByRole('group', { name: 'Add content' }).getByPlaceholder('Search...'),
  ).toBeVisible();
  await expect(page.locator('[data-objects=layers]')).toBeVisible();
  await add('Chancellor Palpatine Playing Both Sides');
  await expect(cards).toHaveCount(1);
  await expect(page.locator('[data-controls=top]')).toBeVisible();
  await expect(page.locator('[data-controls=below]')).toBeVisible();
  const initial = await cards.first().boundingBox();
  await page.mouse.move(initial!.x + initial!.width / 2, initial!.y + initial!.height / 2);
  await page.mouse.down();
  await page.mouse.move(initial!.x + initial!.width / 2 + 348, initial!.y + initial!.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  const cardBox = (await cards.first().boundingBox())!;
  const controls = page.locator('[data-controls]');
  const countDisplay = page.getByRole('combobox', { name: 'Count display', exact: true });
  const expectCountsHidden = async () => {
    await expect(button('Increase count')).toHaveCount(0);
    await expect(button('Decrease count')).toHaveCount(0);
    await expect(button('Hide counts')).toHaveCount(0);
    await expect(page.locator('[data-controls=below]')).toHaveCount(0);
    await expect(button('Enlarge selection')).toBeVisible();
  };
  for (const [option, placement] of [
    ['Strip', 'above'],
    ['Side panel', 'right'],
    ['Split', 'below'],
  ]) {
    await choose(option);
    const bar = page.locator(`[data-controls=${placement}]`);
    await expect(bar).toBeVisible();
    const position = (await bar.boundingBox())!;
    if (placement === 'right') expect(position.x).toBeGreaterThan(cardBox.x + cardBox.width);
    else if (placement === 'above') expect(position.y + position.height).toBeLessThan(cardBox.y);
    else {
      expect(position.y).toBeGreaterThan(cardBox.y + cardBox.height);
      const top = page.locator('[data-controls=top]');
      await expect(top).toBeVisible();
      const toolbar = (await top.boundingBox())!;
      expect(toolbar.y + toolbar.height).toBeLessThan(cardBox.y);
      await expect(top.getByText('Count')).toHaveCount(0);
    }
    await button('Increase count').click();
    await expect(bar.locator('[aria-live]')).toHaveText('2');
    await page.mouse.move(8, 8);
    await shot(option.replace(' ', '-').toLowerCase());
    await button('Decrease count').click();
    await expect(bar.locator('[aria-live]')).toHaveText('1');
    await button('Selection details').click();
    await countDisplay.selectOption('hidden');
    await expectCountsHidden();
    await countDisplay.selectOption('visible');
    await page.keyboard.press('Escape');
    await expect(bar.locator('[aria-live]')).toHaveText('1');
  }
  await choose('Strip');
  const x = cardBox.x + cardBox.width / 2,
    y = cardBox.y + cardBox.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 1, y);
  await expect(controls).toBeVisible();
  await page.mouse.up();
  const width = (await controls.boundingBox())!.width;
  await button('Zoom in').click();
  await button('Zoom in').click();
  expect((await controls.boundingBox())!.width).toBe(width);
  const area = (await stage.boundingBox())!;
  await page.mouse.move(area.x + 20, area.y + 30);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(area.x + area.width - 20, area.y + 30, { steps: 10 });
  await page.mouse.up({ button: 'middle' });
  await expect(controls).toHaveCount(0);
  // The mirrored background covers the viewport even completely outside the page.
  for (let i = 0; i < 5; i++) await button('Zoom out').click();
  await page.mouse.move(area.x + 20, area.y + 30);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(area.x + area.width - 20, area.y + area.height - 30, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  const offscreen = (await stage.locator('svg[role=group]').boundingBox())!;
  expect(offscreen.x).toBeGreaterThan(area.x + area.width);
  const backdrop = (await stage.locator('rect[fill*="-tile"]').boundingBox())!;
  expect(backdrop.x).toBeLessThanOrEqual(area.x);
  expect(backdrop.y).toBeLessThanOrEqual(area.y);
  expect(backdrop.x + backdrop.width).toBeGreaterThanOrEqual(area.x + area.width);
  expect(backdrop.y + backdrop.height).toBeGreaterThanOrEqual(area.y + area.height);
  await button('Fit to window').click();
  await expect(controls).toBeVisible();
  const enlarge = button('Enlarge selection');
  const start = (await enlarge.boundingBox())!;
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(start.x + start.width / 2, start.y + start.height / 2);
    expect(Math.abs((await enlarge.boundingBox())!.y - start.y)).toBeLessThan(1);
  }
  expect((await cards.first().boundingBox())!.width).toBeGreaterThan(initial!.width * 1.3);
  for (let i = 0; i < 3; i++) await button('Undo').click();
  await cards.first().click();
  await button('Flip').click();
  await button('Variant').click();
  await shot('variant');
  const alternate = page.locator('[data-variant][aria-pressed=false]').first();
  const variantId = await alternate.getAttribute('data-variant');
  await alternate.click();
  await button('Increase count').click();
  await button('Hide counts').click();
  await expect(cards.first().locator('circle')).toHaveCount(0);
  await expect(page.locator('[data-layer][aria-pressed=true]')).toHaveAccessibleName(
    /Count 2 \(hidden\)/,
  );
  await expectCountsHidden();
  await button('Selection details').click();
  await expect(countDisplay).toHaveValue('hidden');
  await countDisplay.selectOption('visible');
  await page.keyboard.press('Escape');
  await expect(controls.locator('[aria-live]')).toHaveText('2');
  await expect(cards.first().locator('circle')).toHaveCount(1);
  await choose('Toolbar');
  await shot('toolbar');
  await choose('Add menu');
  await button('Add content').click();
  await shot('menu');
  await page.keyboard.press('Escape');
  await add('Darth Vader Dark Lord of the Sith');
  await choose('Card search');
  await shot('search');
  await add('Luke Skywalker Jedi Knight');
  await choose('Toolbar');
  await add('Luke Skywalker Jedi Knight');
  await expect(cards).toHaveCount(4);
  const lukes = tools.locator('[data-layer]').filter({ hasText: 'Luke Skywalker' });
  await expect(lukes).toHaveCount(2);
  await lukes.first().click();
  await button('Increase count').click();
  await expect(lukes.first()).toHaveAccessibleName(/Count 2/);
  await expect(lukes.last()).toHaveAccessibleName(/Count 1/);
  await button('Decrease count').click();
  const artboard = await stage.locator('svg[role=group]').boundingBox();
  if (!artboard) throw Error('Missing canvas page');
  await page.mouse.move(artboard.x + 5, artboard.y + artboard.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(artboard.x + artboard.width - 5, artboard.y + artboard.height * 0.9, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(button('Group')).toBeEnabled();
  await button('Hidden').click();
  await stage.focus();
  await page.keyboard.press('Control+a');
  await button('Card layout').click();
  await button('Fan').click();
  await page.keyboard.press('Escape');
  await button('Group').click();
  await button('Selection details').click();
  await page.getByLabel('Group header').fill('Cards');
  await page.keyboard.press('Escape');
  await stage.locator('[data-group]').dblclick();
  await groupTitle.fill('Keep these');
  await groupTitle.press('Enter');
  await sortButton.click();
  await page.getByRole('menuitem', { name: 'Cost' }).click();
  await button('Layout for Keep these').click();
  await button('Spread').click();
  await page.getByRole('slider', { name: 'Spread' }).press('ArrowRight');
  await page.keyboard.press('Escape');
  await button('Use title').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await shot('group');
  const first = await cards.first().boundingBox();
  if (!first) throw Error('No card to move');
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2 + 80, first.y + first.height / 2 + 25, {
    steps: 5,
  });
  await page.mouse.up();
  const moved = await cards.first().boundingBox();
  expect(moved!.x - first.x).toBeCloseTo(80, 0);
  const handle = await stage.locator('[data-handle=se]').boundingBox();
  if (!handle) throw Error('No selection');
  await page.mouse.move(handle.x + 4, handle.y + 4);
  await page.mouse.down();
  await page.mouse.move(handle.x - 60, handle.y - 25, { steps: 5 });
  await page.mouse.up();
  await button('Undo').click();
  await button('Redo').click();
  await button('Note').click();
  await page.getByLabel('Edit text on canvas').fill('Hold');
  await page.keyboard.press('Enter');
  await stage.locator('[data-kind=note]').dblclick();
  await page.getByLabel('Edit text on canvas').fill('Hold for turn two');
  await page.keyboard.press('Enter');
  await button('Arrow').click();
  const note = await stage.locator('[data-kind=note]').boundingBox();
  const target = await cards.first().boundingBox();
  if (!note || !target) throw Error('Missing artwork');
  await page.mouse.move(note.x + note.width * 0.25, note.y + note.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(stage.locator('[data-kind=arrow]')).toHaveCount(1);
  const endHandle = stage.locator('[data-handle=end]');
  const groupHeader = stage.locator('[data-group]');
  const destination = (await groupHeader.boundingBox())!;
  await endHandle.hover();
  await page.mouse.down();
  await page.mouse.move(
    destination.x + destination.width / 2,
    destination.y + destination.height / 2,
    { steps: 5 },
  );
  await expect(stage.locator('[data-snap-target]')).toHaveAttribute(
    'data-snap-target',
    (await groupHeader.getAttribute('data-group'))!,
  );
  await page.mouse.up();
  await expect(stage.locator('[data-snap-target]')).toHaveCount(0);
  await expect(stage.locator('[data-handle][fill="#86ebca"]')).toHaveCount(2);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await shot('stage');
  await button('Info').click();
  await button('Background').click();
  for (const [option, mode] of [
    ['Layers', 'layers'],
    ['By type', 'type'],
    ['Thumbnails', 'grid'],
    ['Compact', 'list'],
  ]) {
    await choose(option);
    await expect(page.locator(`[data-objects=${mode}]`)).toBeVisible();
    await expect(folder('Keep these')).toBeVisible();
    await expect(member('Keep these', 'Luke Skywalker')).toHaveCount(2);
    await shot(mode);
  }
  const filter = page.getByLabel('Find objects');
  await choose('Layers');
  await filter.fill('Luke');
  await expect(page.locator('[data-layer]')).toHaveCount(2);
  await page
    .locator('[data-objects=layers]')
    .getByRole('button', { name: /^Keep these/ })
    .click();
  await expect(button('Ungroup')).toBeVisible();
  const row = page.locator('[data-layer]').first();
  await row.click();
  await expect(button('Variant')).toBeVisible();
  await row.click({ modifiers: ['Shift'] });
  await expect(controls).toHaveCount(0);
  await row.click({ modifiers: ['Shift'] });
  await expect(subset).toHaveCount(1);
  await page
    .locator('[data-layer]')
    .last()
    .click({ modifiers: ['Shift'] });
  await expect(subset).toHaveCount(2);
  await expect(sortButton).toBeVisible();
  await expect(button('Ungroup')).toHaveCount(0);
  await filter.fill('');
  await folder('Keep these').getByText('Keep these', { exact: true }).click();
  await expect(button('Ungroup')).toBeVisible();
  const allCounts = page.getByRole('switch', { name: 'Show all card counts' });
  await allCounts.click();
  await expect(cards.locator('circle')).toHaveCount(0);
  await expectCountsHidden();
  await allCounts.click();
  await expect(cards.locator('circle')).toHaveCount(4);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const path = page.url();
  const saved = async () =>
    (await (await context.request.get(path.replace('/canvas/', '/api/canvases/'))).json()).data;
  const record = await saved();
  const doc = record.document.pages[0];
  expect(doc.background.aspects).toEqual(['Cunning', 'Command']);
  expect(doc.groups[0].members.length).toBe(4);
  expect(doc.groups[0].header).toBe('Keep these');
  expect(doc.groups[0].layout).toBe('spread');
  expect(doc.groups[0].spread).toBe(49);
  expect(
    doc.objects.some(
      (o: { face: string; amount: number; variantId: string }) =>
        o.face === 'back' && o.amount === 2 && o.variantId === variantId,
    ),
  ).toBe(true);
  expect(doc.objects.at(-1).start.targetId).toBe(
    await stage.locator('[data-kind=note]').getAttribute('data-object'),
  );
  expect(doc.objects.at(-1).end.targetId).toBe(doc.groups[0].id);
  // Temporarily clearing a header during a rename must not break an attachment.
  const connector = stage.locator('[data-kind=arrow]');
  const attachedBounds = await connector.boundingBox();
  await groupHeader.dblclick();
  await groupTitle.fill('');
  expect(await connector.boundingBox()).toEqual(attachedBounds);
  await groupTitle.fill('Temporary');
  await groupTitle.fill('');
  expect(await connector.boundingBox()).toEqual(attachedBounds);
  await groupTitle.fill('Keep these');
  await groupTitle.press('Enter');
  expect(await connector.boundingBox()).toEqual(attachedBounds);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect((await saved()).document.pages[0].objects.at(-1).end.targetId).toBe(doc.groups[0].id);
  await button('Ungroup').click();
  await expect(stage.locator('[data-kind=title]')).toHaveAttribute('data-object', doc.groups[0].id);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const afterUngroup = (await saved()).document.pages[0];
  expect(afterUngroup.objects.find((o: { kind: string }) => o.kind === 'arrow').end.targetId).toBe(
    doc.groups[0].id,
  );
  await button('Undo').click();
  await expect(groupHeader).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  // The retired stacks preference falls back to Layers without changing other choices.
  await page.evaluate(() => {
    const key = 'swubase:canvas:workspace:v1';
    const workspace = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...workspace, objects: 'stacks' }));
  });
  await page.reload();
  await expect(cards).toHaveCount(4);
  await expectWorkspace('Strip', 'Toolbar', 'Layers');
  await expect(member('Keep these', 'Luke Skywalker')).toHaveCount(2);
  await choose('Reset');
  await expectWorkspace('Split', 'Card search', 'Layers');
  await page.getByRole('link', { name: 'All canvases' }).click();
  await expect(page.getByRole('link', { name: 'Open Opening hand' })).toBeVisible();
  await shot('gallery');
  await button('Options for Opening hand').click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.getByRole('link', { name: 'Open Opening hand (copy)' })).toBeVisible();
  await button('Options for Opening hand (copy)').click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await button('Delete canvas').click();
  await expect(page.getByRole('link', { name: 'Open Opening hand (copy)' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open Opening hand', exact: true }).click();
  await expect(cards).toHaveCount(4);
  await expectWorkspace('Split', 'Card search', 'Layers');
  // Selecting one member leaves room for the group header by combining the controls.
  await folder('Keep these')
    .locator('[data-layer]')
    .filter({ hasText: 'Chancellor Palpatine' })
    .click();
  await expect(page.locator('[data-controls=above]')).toBeVisible();
  await expect(page.locator('[data-controls=top]')).toHaveCount(0);
  await expect(button('Variant')).toBeVisible();
  const changeElsewhere = async () => {
    const latest = await saved();
    const result = await context.request.patch(path.replace('/canvas/', '/api/canvases/'), {
      headers: { 'X-Requested-With': 'swubase', Origin: origin },
      data: { revision: latest.revision, title: 'External change', document: latest.document },
    });
    expect(result.status()).toBe(200);
    await page.getByLabel('Canvas title').fill('My draft');
    await expect(button('Save as copy')).toBeVisible();
  };
  await changeElsewhere();
  page.once('dialog', dialog => dialog.accept());
  await button('Reload latest').click();
  await expect(page.getByLabel('Canvas title')).toHaveValue('External change');
  await changeElsewhere();
  await button('Save as copy').click();
  await page.waitForURL(url => url.href !== path);
  await expect(page.getByLabel('Canvas title')).toHaveValue('My draft');
  await expect(cards).toHaveCount(4);
  expect((await saved()).title).toBe('External change');
  expect(await cards.first().getAttribute('data-object')).not.toBe(doc.groups[0].members[0]);
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Show tools').click();
  await expect(page.getByLabel('Canvas title')).toBeVisible();
  await shot('mobile');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Canvas title')).toHaveCount(0);
  await shot('mobile-stage');
  await add('Luke Skywalker Faithful Friend');
  await expect(cards).toHaveCount(5);
  await expect(button('Flip')).toBeEnabled();
  await shot('mobile-selected');
  const leader = cards.last().locator('image');
  const dimensions = () =>
    leader.evaluate(
      node => Number(node.getAttribute('width')) / Number(node.getAttribute('height')),
    );
  expect(await dimensions()).toBeGreaterThan(1);
  await button('Flip').click();
  expect(await dimensions()).toBeLessThan(1);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1480, height: 940 });
  await page.evaluate(() => localStorage.setItem('vite-ui-theme', 'light'));
  await page.route('https://images.swubase.com/cards/**', route => route.abort());
  await page.reload();
  await expect(cards).toHaveCount(5);
  await expect(cards.first().locator('image')).toBeHidden();
  await expect(stage.locator('[data-kind=note]')).toContainText('Hold for turn two');
  await button('Highlight').click();
  const rect = await stage.locator('svg[role=group]').boundingBox();
  if (!rect) throw Error('Missing canvas page');
  await page.mouse.move(rect.x + 10, rect.y + 35);
  await page.mouse.down();
  await page.mouse.move(rect.x + 200, rect.y + 205, { steps: 5 });
  await page.mouse.up();
  await expect(stage.locator('[data-kind=highlight]')).toHaveCount(1);
  // Measure the rectangle itself. Its outer stroke scales with the width.
  const shape = stage.locator('[data-kind=highlight] rect');
  const dimensionsOnScreen = () =>
    shape.evaluate(el => {
      const node = el as SVGRectElement;
      const box = node.getBBox(),
        matrix = node.getScreenCTM()!;
      return { width: box.width * matrix.a, height: box.height * matrix.d };
    });
  const shapeBox = await dimensionsOnScreen();
  for (const handle of ['e', 's']) {
    const grip = await stage.locator(`[data-handle=${handle}]`).boundingBox();
    if (!grip) throw Error('Missing shape resize handle');
    const x = grip.x + grip.width / 2,
      y = grip.y + grip.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 32, y + 26, { steps: 4 });
    await page.mouse.up();
    const after = await dimensionsOnScreen();
    expect(after.width - shapeBox.width).toBeCloseTo(32, 0);
    expect(after.height - shapeBox.height).toBeCloseTo(handle === 's' ? 26 : 0, 0);
  }
  await page.keyboard.press('Delete');
  await expect(stage.locator('[data-kind=highlight]')).toHaveCount(0);
  await shot('unavailable');
  await page.getByRole('link', { name: 'All canvases' }).click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'New canvas' })
    .click();
  await expect(page.getByLabel('Canvas title')).toHaveValue('Untitled canvas');
  await expect(page.getByLabel('Canvas title')).toBeFocused();
  await page.route('**/api/canvases/*', route => route.abort(), { times: 1 });
  await page.getByLabel('Canvas title').fill('Offline example');
  await expect(button('Retry')).toBeVisible();
  await expect(page.getByLabel('Canvas title')).toHaveValue('Offline example');
  await button('Retry').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Canvas title')).toHaveValue('Offline example');
  await page.getByRole('link', { name: 'All canvases' }).click();
  await page.getByRole('link', { name: 'Try example' }).click();
  await expect(cards).toHaveCount(8);
  const original = await cards.first().getAttribute('data-object');
  await cards.first().click();
  await button('Flip').click();
  await title.fill('My opening hand');
  await stage.focus();
  await page.keyboard.press('Control+s');
  await expect(
    page.getByText('Choose Save a copy to keep your edits.', { exact: true }).first(),
  ).toBeVisible();
  const discard = page.waitForEvent('dialog');
  await page.evaluate(() => window.history.back());
  const warning = await discard;
  await warning.dismiss();
  expect(warning.message()).toContain('Discard your preview edits');
  await expect(title).toHaveValue('My opening hand');
  await page.waitForTimeout(1000); // Longer than the private editor's autosave delay.
  expect(previewRequests).toEqual([]);
  await button('Save a copy').click();
  await page.waitForURL(/\/canvas\/[a-f0-9-]{36}$/);
  await expect(cards).toHaveCount(8);
  expect(await cards.first().getAttribute('data-object')).not.toBe(original);
  const poe = member('Resources', 'Poe Dameron');
  const poeId = await poe.getAttribute('data-layer');
  await poe.dragTo(folder('Keep').getByText('Keep', { exact: true }));
  await expect(stage.locator('[data-group]').filter({ hasText: 'Resources' })).toHaveText(
    /Resources\s*\(1\)/,
  );
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(title).toHaveValue('My opening hand');
  await expect(member('Keep', 'Poe Dameron')).toHaveAttribute('data-layer', poeId!);
  await expect(folder('Resources').locator('[data-layer]')).toHaveCount(1);
  await expect(cards).toHaveCount(8);
  const copied = (
    await (await context.request.get(page.url().replace('/canvas/', '/api/canvases/'))).json()
  ).data.document.pages[0];
  expect(copied.objects.find((o: { kind: string }) => o.kind === 'card').face).toBe('back');
  expect(copied.objects.find((o: { kind: string }) => o.kind === 'arrow').end.targetId).toBe(
    copied.groups[0].members[0],
  );
  // Park the note completely outside the page, then reopen the saved draft.
  const parked = stage.locator('[data-kind=note]');
  for (let i = 0; i < 3; i++) await button('Zoom out').click();
  const frame = (await paper.boundingBox())!;
  await parked.hover();
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width * 1.25, frame.y + frame.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(parked).toBeVisible();
  for (let i = 0; i < 3; i++) await button('Zoom out').click();
  const restored = (await parked.boundingBox())!;
  expect(restored.x).toBeGreaterThan(frame.x + frame.width);
  await parked.click();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await parked.boundingBox())!.x).toBeGreaterThan(restored.x);
  await button('View canvas').click();
  const viewer = page.getByRole('dialog', { name: 'View canvas' });
  const scene = viewer.locator('svg[role=img]');
  await expect(scene).toHaveAttribute('viewBox', '0 0 1920 1080');
  await expect(viewer.locator('[data-handle]')).toHaveCount(0);
  await page.route('**/api/canvases/assets/wing-leader-*.webp', route =>
    route.fulfill({ status: 404 }),
  );
  await button('Share').click();
  await expect(viewer.getByRole('alert')).toContainText('Wing Leader');
  await expect(button('Download PNG')).toBeEnabled();
  await page.unroute('**/api/canvases/assets/wing-leader-*.webp');
  await button('Retry artwork').click();
  await expect(button('Download PNG')).toBeEnabled();
  await expect(viewer.getByRole('alert')).toHaveCount(0);
  const guest = await browser.newPage();
  await guest.addLocatorHandler(guest.getByRole('button', { name: 'Dismiss' }), () =>
    guest.getByRole('button', { name: 'Dismiss' }).click(),
  );
  for (const scope of ['Page', 'Everything']) {
    await button(scope).click();
    const width = Number((await scene.getAttribute('viewBox'))!.split(' ')[2]);
    if (scope === 'Page') expect(width).toBe(1920);
    else expect(width).toBeGreaterThan(2400);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      button('Download PNG').click(),
    ]);
    const png = sharp(await download.path());
    expect(await png.metadata()).toMatchObject({
      width,
      height: 1080,
      format: 'png',
    });
    if (scope === 'Everything') {
      // The yellow note is now entirely beyond the page's right edge.
      const pixel = await png
        .extract({ left: 2180, top: 486, width: 1, height: 1 })
        .removeAlpha()
        .raw()
        .toBuffer();
      expect([...pixel]).toEqual([255, 223, 156]);
    }
    await button('Create link').click();
    const link = viewer.getByLabel('Read-only link');
    await expect(link).toBeVisible();
    await guest.goto(await link.inputValue());
    await button(scope === 'Page' ? 'Everything' : 'Page').click();
    await expect(link).toHaveCount(0);
    await expect(button('Copy link')).toHaveCount(0);
    await button(scope).click();
    await expect(link).toBeVisible();
    const shared = guest.getByRole('img', { name: 'Shared canvas' });
    await expect(shared).toBeVisible({ timeout: 20000 });
    expect(await shared.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(width);
    await expect(guest.getByLabel('Canvas title')).toHaveCount(0);
    page.once('dialog', dialog => dialog.accept());
    await button('Remove link').click();
    await expect(link).toHaveCount(0);
    const revoked = guest.waitForResponse('**/api/canvases/shared');
    await guest.reload();
    expect((await revoked).status()).toBe(404);
    await expect(guest.getByText('This link is invalid or has been removed.')).toBeVisible();
  }
  await guest.close();
  await page.keyboard.press('Escape');
  // Slides use independent backgrounds, retain stable IDs and save as one document.
  await expect(button('Classic canvas')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Add slide')).toHaveCount(0);
  await button('Presentation').click();
  // Park an object below the cover before there is a slide under it.
  for (let i = 0; i < 3; i++) await button('Zoom out').click();
  const cover = (await paper.boundingBox())!;
  const offPageNote = stage.locator('[data-kind=note]');
  await offPageNote.hover();
  await page.mouse.down();
  await page.mouse.move(cover.x + cover.width / 2, cover.y + cover.height * 1.35, { steps: 10 });
  await page.mouse.up();
  await button('Add slide').click();
  await expect(offPageNote).toHaveAttribute('opacity', '0.25');
  await button('View canvas').click();
  await expect(scene.locator('[data-kind=note]')).toHaveCount(0);
  await button('Everything').click();
  await expect(scene.locator('[data-kind=note]')).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await button('Undo').click();
  await button('Undo').click();
  await expect(offPageNote).toHaveCSS('opacity', '1');
  await button('Duplicate slide').click();
  await expect(stage.locator('[data-frame]')).toHaveCount(2);
  const secondSlide = stage.locator('[data-slide="1"]');
  const firstSlide = stage.locator('[data-slide="0"]');
  await expect(secondSlide.locator('[data-kind=card]')).toHaveCount(8);
  const movedId = await secondSlide.locator('[data-kind=card]').first().getAttribute('data-object');
  expect(movedId).not.toBe(
    await firstSlide.locator('[data-kind=card]').first().getAttribute('data-object'),
  );
  await grain.click();
  await expect(grain).not.toBeChecked();
  await button('Go to slide 1').click();
  await expect(grain).toBeChecked();
  await button('Go to slide 2').click();
  for (let i = 0; i < 3; i++) await button('Zoom out').click();
  const slides = stage.locator('[data-frame]');
  const topFrame = (await slides.first().boundingBox())!;
  const lowerFrame = (await slides.last().boundingBox())!;
  const gap = lowerFrame.y - topFrame.y - topFrame.height;
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(topFrame.height / 10);
  const movedCard = `[data-object="${movedId}"]`;
  await secondSlide.locator(movedCard).hover();
  await page.mouse.down();
  await page.mouse.move(topFrame.x + topFrame.width * 0.25, topFrame.y + topFrame.height * 0.8, {
    steps: 10,
  });
  await page.mouse.up();
  await expect(firstSlide.locator(movedCard)).toHaveCount(1);
  await expect(button('Go to slide 1')).toHaveAttribute('aria-current', 'page');
  await button('Undo').click();
  await expect(secondSlide.locator(movedCard)).toHaveCount(1);
  await button('Add slide').click();
  await expect(slides).toHaveCount(3);
  await button('Move slide up').click();
  await expect(secondSlide.locator('[data-object]')).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await button('Delete slide').click();
  await expect(slides).toHaveCount(2);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(secondSlide.locator(movedCard)).toHaveCount(1);
  await button('Go to slide 2').click();
  await expect(grain).not.toBeChecked();
  await button('View canvas').click();
  await expect(scene.locator('[data-kind=card]')).toHaveCount(8);
  await button('Everything').click();
  await expect(scene.locator('[data-kind=card]')).toHaveCount(16);
  expect(Number((await scene.getAttribute('viewBox'))!.split(' ')[3])).toBeGreaterThanOrEqual(2224);
  await button('Share').click();
  const [stackImage] = await Promise.all([
    page.waitForEvent('download'),
    button('Download PNG').click(),
  ]);
  const stackSize = await sharp(await stackImage.path()).metadata();
  expect(stackSize.height).toBeGreaterThan(1080);
  expect(stackSize.format).toBe('png');
  await page.keyboard.press('Escape');
  await button('Play slideshow').click();
  const player = page.getByRole('dialog', { name: 'Slideshow' });
  await expect(player.getByText('1 / 2')).toBeVisible();
  await expect(player.locator('svg[role=img]')).toHaveCSS('width', '1480px');
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await button('Full screen').click();
    await expect(button('Exit full screen')).toBeVisible();
    expect(await player.boundingBox()).toMatchObject({ x: 0, y: 0 });
    await button('Exit full screen').click();
    await expect(button('Full screen')).toBeVisible();
  }
  await page.keyboard.press('ArrowRight');
  await expect(player.getByText('2 / 2')).toBeVisible();
  await button('Previous slide').click();
  await button('Autoplay every 5 seconds').click();
  await expect(player.getByText('2 / 2')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(player).toHaveCount(0);
  await expect(button('Go to slide 2')).toHaveAttribute('aria-current', 'page');
  await expect(button('Play slideshow')).toBeFocused();
  await page.keyboard.press('PageUp');
  await expect(button('Go to slide 1')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('PageDown');
  await expect(button('Go to slide 2')).toHaveAttribute('aria-current', 'page');
  // Backgrounds, native image sharing and a live guest following a specific slide.
  // Use real owner, quota, optimization and persistence with in-memory object storage.
  const [owner] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  const objects = new Map<string, Uint8Array>();
  const uploads = createUserFileService({
    available: () => true,
    publicUrl: key => 'https://images.swubase.com/' + key,
    async put(key, bytes) {
      objects.set(key, bytes);
    },
    async remove(key) {
      objects.delete(key);
    },
  });
  const imageResponse = (key: string) => ({
    contentType: 'image/webp',
    body: Buffer.from(objects.get(key)!),
  });
  await context.route('https://images.swubase.com/user-files/**', route =>
    route.fulfill(imageResponse(new URL(route.request().url()).pathname.slice(1))),
  );
  await context.route('**/api/user-files*', async route => {
    const req = route.request();
    if (req.method() === 'GET')
      return route.fulfill({ json: { data: await uploads.list(owner.id, 0) } });
    const form = await new Request(req.url(), {
      method: 'POST',
      headers: { 'Content-Type': req.headers()['content-type'] },
      body: new Uint8Array(req.postDataBuffer()!),
    }).formData();
    const data = await uploads.create(owner.id, form.get('file') as File);
    return route.fulfill({ status: 201, json: { data } });
  });
  await context.route('**/api/canvases/backgrounds/*', route =>
    route.fulfill(
      imageResponse(
        'user-files/' + owner.id + '/' + route.request().url().split('/').pop() + '.webp',
      ),
    ),
  );
  await button('Choose image').click();
  const background = page.getByLabel('Choose background image');
  await expect(background).toBeEnabled();
  const green = await sharp({
    create: { width: 720, height: 540, channels: 3, background: '#10df46' },
  })
    .png()
    .toBuffer();
  await background.setInputFiles({ name: 'grass.png', mimeType: 'image/png', buffer: green });
  const photos = stage.locator('image[data-background-id]');
  await expect(photos).toHaveCount(1);
  await expect(photos).toHaveAttribute('preserveAspectRatio', 'xMidYMid slice');
  const library = await uploads.list(owner.id, 0);
  expect(library.fileCount).toBe(1);
  await button('Replace image').click();
  await expect(button('Select grass.png')).toHaveAttribute('aria-pressed', 'true');
  await button('Select grass.png').click();
  await expect(photos).toHaveCount(1);
  await button('Apply to all slides').click();
  await expect(photos).toHaveCount(2);
  await button('Undo').click();
  await expect(photos).toHaveCount(1);
  await button('Apply to all slides').click();
  await button('Classic canvas').click();
  await expect(stage.locator('[data-frame]')).toHaveCount(1);
  await expect(button('Play slideshow')).toHaveCount(0);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(button('Classic canvas')).toHaveAttribute('aria-pressed', 'true');
  const layoutSave = page.waitForRequest(
    request => request.method() === 'PATCH' && /\/api\/canvases\/[\da-f-]+$/.test(request.url()),
  );
  await button('Presentation').click();
  await expect(photos).toHaveCount(2);
  await button('Go to slide 2').click();
  await button('Share canvas').click();
  const bar = viewer.getByRole('region', { name: 'Share canvas' });
  const height = () => bar.evaluate(el => el.clientHeight);
  const beforeHeight = await height();
  const preview = viewer.getByRole('img', { name: 'Canvas PNG' });
  await expect(preview).toBeVisible();
  expect(await preview.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(1920);
  await preview.evaluate(el =>
    el.addEventListener(
      'contextmenu',
      evt => {
        queueMicrotask(() => el.setAttribute('data-native-menu', String(!evt.defaultPrevented)));
      },
      { once: true },
    ),
  );
  await preview.click({ button: 'right' });
  await expect(preview).toHaveAttribute('data-native-menu', 'true');
  await context.grantPermissions(['clipboard-write', 'clipboard-read'], { origin });
  await button('Copy image').click();
  await expect(viewer.getByRole('status')).toHaveText('Image copied.');
  expect(await height()).toBe(beforeHeight);
  await expect(page.getByLabel('Link updates')).toHaveValue('fixed');
  await page.getByLabel('Link updates').selectOption('live');
  await button('Create link').click();
  const liveLink = viewer.getByLabel('Read-only link');
  await expect(liveLink).toBeVisible();
  const sent = (await layoutSave).postDataJSON();
  expect(sent.document.pages[0].background.imageId).toBe(library.files[0].id);
  expect(sent.document.pages[1].background.imageId).toBe(library.files[0].id);
  expect((await uploads.list(owner.id, 0)).usedBytes).toBe(library.usedBytes);
  expect(sent.document.images).toBeUndefined();
  expect(await height()).toBe(beforeHeight);
  const visitor = await browser.newPage();
  await visitor.addLocatorHandler(visitor.getByRole('button', { name: 'Dismiss' }), () =>
    visitor.getByRole('button', { name: 'Dismiss' }).click(),
  );
  await visitor.goto(await liveLink.inputValue());
  const liveImage = visitor.getByRole('img', { name: 'Shared canvas' });
  await expect(liveImage).toBeVisible({ timeout: 25000 });
  const dominant = () =>
    liveImage.evaluate(el => {
      const canvas = document.createElement('canvas'),
        ctx = canvas.getContext('2d')!;
      ctx.drawImage(el as HTMLImageElement, 0, 0);
      const [r, g, b] = ctx.getImageData(14, 14, 1, 1).data;
      return r > g && r > b ? 'red' : g > b ? 'green' : 'blue';
    });
  await expect.poll(dominant).toBe('green');
  const settings = await context.newPage();
  await settings.addLocatorHandler(settings.getByRole('button', { name: 'Dismiss' }), () =>
    settings.getByRole('button', { name: 'Dismiss' }).click(),
  );
  await settings.goto(origin + '/settings?page=uploads');
  await settings.getByRole('button', { name: 'View grass.png' }).click();
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  const removal = settings.getByRole('alertdialog');
  await expect(removal).toContainText('Used by 1 canvas');
  await expect(removal).toContainText('2 pages');
  await removal.getByRole('button', { name: 'Keep image' }).click();
  await settings.close();
  await page.keyboard.press('Escape');
  let undoMessage = '';
  page.once('dialog', dialog => {
    undoMessage = dialog.message();
    return dialog.dismiss();
  });
  await button('Undo').click();
  expect(undoMessage).toContain('revokes its live link');
  await expect(button('Go to slide 2')).toHaveAttribute('aria-current', 'page');
  // A failed live upload must leave the saved document and the last public image intact.
  await page.route(/\/api\/canvases\/[^/]+\/share\?revision=/, route => route.abort());
  await button('Move slide up').click();
  await page.getByLabel('Background color').fill('#fe1212');
  await button('Go to slide 2').click();
  await page.getByLabel('Background color').fill('#1010ee');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect(button('Retry live update')).toBeVisible();
  expect(await dominant()).toBe('green');
  await page.unroute(/\/api\/canvases\/[^/]+\/share\?revision=/);
  await button('Retry live update').click();
  await expect.poll(dominant, { timeout: 30000 }).toBe('red');
  await button('Share canvas').click();
  await expect(liveLink).toHaveCount(0);
  await button('Show linked page 1').click();
  await expect(preview).toBeVisible();
  await expect(liveLink).toBeVisible();
  page.once('dialog', d => d.accept());
  await button('Remove link').click();
  await expect(viewer.getByRole('status')).toHaveText('Link removed.');
  expect(await height()).toBe(beforeHeight);
  await expect(visitor.getByText('This link is invalid or has been removed.')).toBeVisible();
  await visitor.close();
  await page.keyboard.press('Escape');
  await page.goBack();
  await expect(title).toHaveValue('Sabine’s opening hand');
  await page.goForward();
  await expect(title).toHaveValue('My opening hand');
  await page.goBack();
  await expect(title).toHaveValue('Sabine’s opening hand');
  // Hold a copy request open while the player continues editing the example.
  let releaseCopy!: () => void;
  const ready = new Promise<void>(resolve => {
    releaseCopy = resolve;
  });
  await page.route(
    '**/api/canvases',
    async route => {
      await ready;
      await route.continue();
    },
    { times: 1 },
  );
  await button('Save a copy').click();
  await expect(button('Saving…')).toBeVisible();
  await title.fill('Edits after save');
  releaseCopy();
  await expect(page.getByRole('link', { name: 'Open saved copy' })).toBeVisible();
  await expect(title).toHaveValue('Edits after save');
  page.once('dialog', dialog => dialog.accept());
  await page.evaluate(() => window.history.back());
  await expect(page.getByRole('link', { name: 'Try example' })).toBeVisible();
  expect(errors).toEqual([]);
  console.log('Canvas browser flow passed');
} catch (error) {
  await shot('failure');
  console.error(errors.slice(0, 3));
  throw error;
} finally {
  await browser.close();
  await db.delete(user).where(eq(user.email, email));
  await db.delete(authEmailOutbox).where(eq(authEmailOutbox.recipientHash, recipientHash(email)));
}
process.exit(0);
