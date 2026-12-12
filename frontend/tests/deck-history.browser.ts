// DECK_HISTORY_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/deck-history.browser.ts
import { chromium, expect as baseExpect, type BrowserContext } from 'playwright/test';
import postgres from 'postgres';
import { getCookies } from 'better-auth/cookies';
import { serializeSignedCookie } from 'better-call';

const expect = baseExpect.configure({ timeout: 20_000 });
const database = new URL(process.env.DATABASE_URL!);
const origin = process.env.BETTER_AUTH_URL!;
if (
  process.env.DECK_HISTORY_BROWSER_TEST !== '1' ||
  database.hostname !== '127.0.0.1' ||
  !database.pathname.startsWith('/swubase_')
)
  throw new Error('Explicitly enable history tests against an isolated worktree database.');
const sql = postgres(database.toString(), { max: 2 });
async function authenticate(context: BrowserContext, id: string) {
  const token = crypto.randomUUID();
  await sql`INSERT INTO session (id, token, expires_at, user_id, created_at, updated_at)
    VALUES (${crypto.randomUUID()}, ${token}, now() + interval '1 hour', ${id}, now(), now())`;
  const name = getCookies({
    baseURL: origin,
    advanced: { cookiePrefix: process.env.BETTER_AUTH_COOKIE_PREFIX },
  }).sessionToken.name;
  const signed = (await serializeSignedCookie(name, token, process.env.BETTER_AUTH_SECRET!)).split(
    ';',
  )[0]!;
  await context.clearCookies();
  await context.addCookies([
    {
      name,
      value: signed.slice(signed.indexOf('=') + 1),
      url: origin,
      httpOnly: true,
      secure: origin.startsWith('https:'),
      sameSite: 'Lax',
    },
  ]);
}
const id = crypto.randomUUID();
const owner = crypto.randomUUID();
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addInitScript(() => {
  if (location.protocol.startsWith('http')) {
    localStorage.setItem('cookie-consent', 'true');
    localStorage.setItem('vite-ui-theme', localStorage.getItem('vite-ui-theme') ?? 'light');
  }
});
const page = await context.newPage();
const errors: string[] = [];
page.on('pageerror', err => errors.push(err.message));
const url = origin + '/decks/' + id;
try {
  await sql`INSERT INTO "user" (id,name,email,email_verified,created_at,updated_at,display_name,currency)
    VALUES (${owner},'Test pilot',${owner + '@invalid.local'},false,now(),now(),'Test pilot','USD')`;
  await sql`INSERT INTO deck (id,user_id,format,name,public,leader_card_id_1,base_card_id)
    VALUES (${id},${owner},1,'Rebel pilots',2,'sabine-wren--galvanized-revolutionary','command-center')`;
  await sql`INSERT INTO deck_information (deck_id) VALUES (${id})`;
  await sql`INSERT INTO deck_card (deck_id,card_id,board,quantity) VALUES (${id},'fleet-lieutenant',1,2)`;
  await authenticate(context, owner);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const versions = page.getByRole('region', { name: 'Versions' });
  await expect(versions).toBeVisible();
  const note = versions.getByLabel('Version note');
  const addNote = versions.getByRole('button', { name: 'Add note', exact: true });
  await expect(addNote).toBeVisible();
  await page.setViewportSize({ width: 320, height: 820 });
  await expect(versions).toBeVisible();
  expect(await versions.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await versions.screenshot({ path: '.swubase/versions-narrow.png' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await versions.screenshot({ path: '.swubase/versions-empty-light.png' });
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await versions.screenshot({ path: '.swubase/versions-empty-dark.png' });
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  const info = versions.getByRole('button', { name: 'About versions' });
  await info.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/The maybeboard stays/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(info).toBeFocused();
  await addNote.click();
  await expect(note).toBeFocused();
  await expect(versions.getByText(/can read this note/)).toBeVisible();
  await note.fill('First draft');
  await versions.screenshot({ path: '.swubase/versions-note.png' });
  await versions.getByRole('button', { name: 'Save first version' }).click();
  const initial = versions.getByRole('link', { name: 'Saved v1' });
  await expect(initial).toBeVisible();
  await expect(versions.getByText('Initial list')).toHaveCount(0);
  await expect(versions.getByText('Fleet Lieutenant')).toHaveCount(0);
  await expect(versions.getByText(/Test pilot/)).toHaveCount(0);
  const date = versions.locator('time').first();
  const timestamp = await date.getAttribute('datetime');
  await expect(date).not.toContainText(':');
  await versions.getByRole('button', { name: 'About v1' }).hover();
  const versionInfo = page.getByRole('dialog', { name: 'About v1' });
  await expect(versionInfo).toContainText('Saved by Test pilot');
  await expect(versionInfo.locator('time')).toContainText(/\d+:\d+:\d+/);
  await page.keyboard.press('Escape');
  await versions.getByRole('button', { name: 'Edit note for v1' }).click();
  const edit = versions.getByLabel('Note for v1', { exact: true });
  const saveNote = versions.getByRole('button', { name: 'Save note' });
  await expect(edit).toHaveValue('First draft');
  await edit.fill('');
  await versions.getByRole('button', { name: 'Remove note' }).click();
  await expect(initial).toContainText('Initial version');
  await versions.getByRole('button', { name: 'Add note to v1' }).click();
  await edit.fill('Opening build');
  const versionId = (await initial.getAttribute('href'))!.split('/').pop();
  const competingNote = await context.request.patch(
    origin + '/api/deck/' + id + '/versions/' + versionId + '/note',
    {
      data: { expectedChangeNote: null, changeNote: 'Another draft' },
    },
  );
  expect(competingNote.status()).toBe(200);
  await saveNote.click();
  await expect(versions.getByText('This note changed while you were editing.')).toBeVisible();
  await expect(edit).toHaveValue('Opening build');
  await versions.getByRole('button', { name: 'Keep my draft' }).click();
  await versions.screenshot({ path: '.swubase/versions-edit-note.png' });
  await saveNote.click();
  await expect(initial).toContainText('Opening build');
  await expect(date).toHaveAttribute('datetime', timestamp!);
  await expect(versions.getByRole('link')).toHaveCount(2);
  const quantity = page.locator('article input[type=number]').first();
  await expect(quantity).toHaveValue('2');
  // The timeline opens the parent directly. The copy button still shares
  // the reserved version URL, which becomes a snapshot at the next save.
  const current = versions.getByRole('link', { name: /Current changes/ });
  await expect(current).toHaveAttribute('href', '/decks/' + id);
  await expect(current).toHaveAttribute('aria-current', 'page');
  const [open] = await sql`SELECT id FROM deck_version WHERE deck_id=${id} AND saved_at IS NULL`;
  const openUrl = origin + '/decks/' + open.id;
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await versions.getByRole('button', { name: /Copy link to Current changes/ }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(openUrl);
  const nav = page.getByRole('navigation', { name: 'Deck version' });
  await initial.click();
  await expect(nav.getByText('Saved v1')).toBeVisible();
  await nav.getByText('Next →').click();
  await expect(page).toHaveURL(url);
  await expect(quantity).toHaveValue('2');
  await page.goBack();
  await expect(nav.getByText('Saved v1')).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(url);
  await expect(quantity).toHaveValue('2');

  await page.goto(openUrl + '/edit?deckbuilder=true', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(
    u => u.pathname === '/decks/' + id + '/edit' && u.searchParams.get('deckbuilder') === 'true',
  );
  await expect(page.getByRole('link', { name: 'Close deckbuilder' })).toBeVisible();
  await page.goto(openUrl + '?deckTab=charts&formatId=1#preview', {
    waitUntil: 'domcontentloaded',
  });
  await expect(page).toHaveURL(
    u =>
      u.pathname === '/decks/' + id &&
      u.searchParams.get('deckTab') === 'charts' &&
      u.searchParams.get('formatId') === '1' &&
      u.hash === '#preview',
  );
  await expect(page.getByRole('tab', { name: 'Charts' })).toHaveAttribute('aria-selected', 'true');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Decklist' }).click();
  await expect(page).toHaveURL(
    u => u.pathname === '/decks/' + id && !u.searchParams.has('deckTab'),
  );
  await expect(quantity).toHaveValue('2');
  await page.goto(openUrl, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('button', { name: 'Edit deck' })).toBeVisible();
  await expect(nav).toHaveCount(0);
  const save = versions.getByRole('button', { name: 'Save v2' });
  await expect(versions.getByRole('button', { name: /^Save v/ })).toHaveCount(0);
  await page.route('**/api/deck/*/card', async route => {
    if (route.request().method() === 'PUT') await new Promise(resolve => setTimeout(resolve, 500));
    await route.continue();
  });
  await quantity.fill('3');
  await quantity.blur();
  await expect(versions.getByText('Waiting for edits…')).toBeVisible();
  await expect(save).toBeEnabled();
  await addNote.click();
  await note.fill('Extra lieutenant');
  await expect(versions.getByText(/Changes from v/)).toHaveCount(0);
  await expect(versions.getByText('Main deck', { exact: true })).toHaveCount(0);
  await expect(versions.getByText('2 → 3')).toBeVisible();
  await versions.getByText('Fleet Lieutenant').hover();
  const image = page
    .locator('[data-radix-popper-content-wrapper] img[alt="card-fleet-lieutenant"]')
    .first();
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src', /\/cards\//);
  await page.mouse.move(1, 1);
  await expect(image).toHaveCount(0);
  await versions.screenshot({ path: '.swubase/versions-changes.png' });
  await page.screenshot({ path: '.swubase/history-wide.png', fullPage: true });
  await page.route(
    '**/api/deck/*/versions',
    route => route.fulfill({ status: 503, json: { message: 'Try later' } }),
    { times: 1 },
  );
  await save.click();
  await expect(versions.getByText('Try later')).toBeVisible();
  await expect(note).toHaveValue('Extra lieutenant');
  // A second editor changes the list between the first editor's review and save.
  const second = await context.request.put(origin + '/api/deck/' + id + '/card', {
    data: {
      id: { deckId: id, cardId: 'fleet-lieutenant', board: 1 },
      data: { note: 'Keep for the opening hand' },
    },
  });
  expect(second.status()).toBe(201);
  const conflict = page.waitForResponse(
    r => r.request().method() === 'POST' && r.url().endsWith('/versions'),
  );
  await save.click();
  expect((await conflict).status()).toBe(409);
  await expect(versions.getByText(/This deck has changed/)).toBeVisible();
  await expect(note).toHaveValue('Extra lieutenant');
  await versions.getByRole('button', { name: 'Main deck card note change' }).hover();
  await expect(page.getByText('Keep for the opening hand', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await save.click();
  await expect(versions.getByRole('link', { name: 'Saved v2' })).toBeVisible();
  await versions.getByRole('link', { name: 'Saved v1' }).click();
  await expect(nav.getByText('Saved v1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit deck' })).toHaveCount(0);
  await expect(quantity).toHaveCount(0);
  // The open URL was visited when the deck had two copies. Its newly saved
  // snapshot must never show those cached cards while the final list loads.
  const savedDetail = origin + '/api/deck/' + open.id;
  const savedCards = savedDetail + '/card';
  let releaseCards!: () => void;
  const held = new Promise<void>(resolve => {
    releaseCards = resolve;
  });
  await page.route(savedCards, async route => {
    await held;
    await route.continue();
  });
  try {
    const details = page.waitForResponse(savedDetail);
    await nav.getByText('Next →').click();
    expect((await (await details).json()).reference.kind).toBe('saved');
    await expect(page.getByRole('status').filter({ hasText: 'Loading deck…' })).toBeVisible();
    await expect(nav.getByText('Saved v2')).toHaveCount(0);
  } finally {
    releaseCards();
    await page.unroute(savedCards);
  }
  await expect(nav.getByText('Saved v2')).toBeVisible();
  await expect(page).toHaveURL(openUrl);
  await expect(quantity).toHaveCount(0);
  const snapshot = page.locator('article').filter({ hasText: 'Fleet Lieutenant' }).first();
  await expect(snapshot.locator('span.text-md.px-2')).toHaveText('3');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem('vite-ui-theme', 'dark'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(nav.getByText('Saved v2')).toBeVisible();
  await expect(versions.getByText('2 → 3')).toBeVisible();
  await versions.screenshot({ path: '.swubase/versions-saved.png' });
  await page.screenshot({ path: '.swubase/history-mobile.png', fullPage: true });
  expect(await versions.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await nav.getByText('Current deck').click();
  await expect(quantity).toHaveValue('3');
  await page.route(
    '**/api/deck/*/card',
    async route => {
      await new Promise(resolve => setTimeout(resolve, 300));
      await route.fulfill({ status: 503, json: { message: 'Offline' } });
    },
    { times: 1 },
  );
  await quantity.fill('1');
  await quantity.blur();
  await expect(page.getByText('Card update failed', { exact: true })).toBeVisible();
  await expect(quantity).toHaveValue('3');
  await expect(versions.getByRole('button', { name: /^Save v/ })).toHaveCount(0);
  // The same card on two boards must only occupy one line.
  for (const board of [1, 2]) {
    const added = await context.request.post(origin + '/api/deck/' + id + '/card', {
      data: { board, cardId: 'cassian-andor--rebellions-are-built-on-hope', quantity: board },
    });
    expect(added.status()).toBe(201);
  }
  await page.setViewportSize({ width: 320, height: 820 });
  const historyRequest = /\/api\/deck\/[^/]+\/versions\?/;
  await page.route(historyRequest, route =>
    route.fulfill({ status: 503, json: { message: 'Unavailable' } }),
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(versions.getByText(/Could not load versions/)).toBeVisible();
  await page.unroute(historyRequest);
  await versions.getByRole('button', { name: 'Retry' }).click();
  const cassian = versions.getByText(/Cassian Andor/);
  await expect(cassian).toHaveCount(1);
  await expect(cassian).toHaveText('Cassian Andor, Rebellions Are Built On Hope');
  await expect(versions.getByText('Main deck', { exact: true })).toBeVisible();
  await expect(versions.getByText('Sideboard', { exact: true })).toBeVisible();
  await expect(cassian).toHaveCSS('text-overflow', 'ellipsis');
  expect(
    await cassian.evaluate(el => el.scrollWidth > el.clientWidth && el.clientHeight <= 24),
  ).toBe(true);
  await expect(versions.getByText('0 → 1')).toBeVisible();
  await expect(versions.getByText('0 → 2')).toBeVisible();
  expect(await versions.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await versions.screenshot({ path: '.swubase/versions-boards.png' });
  expect(errors).toEqual([]);
  console.log('Deck history browser checks passed');
} catch (error) {
  console.error('Page errors', errors);
  await page.screenshot({ path: '.swubase/history-error.png', fullPage: true });
  throw error;
} finally {
  await browser.close();
  await sql`DELETE FROM deck_information WHERE deck_id=${id}`;
  await sql`DELETE FROM deck_card WHERE deck_id=${id}`;
  await sql`DELETE FROM deck WHERE id=${id}`;
  await sql`DELETE FROM "user" WHERE id=${owner}`;
  await sql.end();
}
