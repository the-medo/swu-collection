// GLOBAL_SEARCH_BROWSER_TEST=1 bun --env-file=.env.worktree frontend/tests/global-search.browser.ts
// Uses public historical Prague and Venezia results in the sanitized worktree database.
import { chromium, expect } from 'playwright/test';

const origin = process.env.BETTER_AUTH_URL!;
if (
  process.env.GLOBAL_SEARCH_BROWSER_TEST !== '1' ||
  !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL!).hostname) ||
  !(
    ['localhost', '127.0.0.1'].includes(new URL(origin).hostname) ||
    new URL(origin).hostname.endsWith('.ts.net')
  )
)
  throw Error('Use an isolated worktree.');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 920 } });
page.setDefaultTimeout(20000);
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => localStorage.setItem('vite-ui-theme', 'light'));
const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true });
await page.addLocatorHandler(dismiss, () => dismiss.click());
const trigger = page.getByRole('button', { name: 'Search SWUBase', exact: true });
const dialog = page.getByRole('dialog', { name: 'Search SWUBase' });
const recent = dialog.getByRole('group', { name: 'Recent searches' });
const historyKey = 'swubase:recent-searches:v1:guest';
const categories = page.getByRole('navigation', { name: 'Search categories' });
const decks = page.getByRole('region', { name: 'Decks', exact: true });
const chips = page.getByRole('group', { name: 'Active filters' });
const query = page.getByLabel('Search query');
const checkWidth = async () =>
  expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
const checkScroll = () =>
  expect.poll(() => page.locator('main').evaluate(el => el.scrollTop)).toBe(0);
const addCard = async (action: 'required' | 'excluded', query: string, title: string) => {
  const picker = page.getByRole('combobox', { name: 'Add ' + action + ' card' });
  await picker.fill(query);
  await page.getByRole('option').filter({ hasText: title }).first().click();
  await expect(picker).toHaveValue('');
};
try {
  // Exercise React's effect cleanup even on Chromium builds where scrollTo still returns void.
  const regression = await browser.newPage();
  await regression.addInitScript(() => {
    const scrollTo = Element.prototype.scrollTo;
    Element.prototype.scrollTo = async function (...args: unknown[]) {
      return Reflect.apply(scrollTo, this, args);
    };
  });
  await regression.goto(origin + '/search');
  await expect(regression.getByLabel('Search query')).toBeVisible();
  await regression
    .getByRole('navigation', { name: 'Search categories' })
    .getByRole('link', { name: 'Decks' })
    .click();
  await expect(regression.getByRole('region', { name: 'Decks', exact: true })).toBeVisible();
  await regression.close();

  await page.goto(origin + '/search');
  await expect(page.getByLabel('Search query')).toBeVisible();
  await trigger.waitFor();
  await query.fill('Luke');
  await query.press('Enter');
  const cards = page.getByRole('region', { name: 'Cards', exact: true });
  const firstCard = cards.getByRole('link', { name: /Luke Skywalker, A Hero's Beginning/ });
  const leaderCard = cards.getByRole('link', { name: /Luke Skywalker, Faithful Friend/ });
  await expect(firstCard.getByRole('img')).toBeVisible();
  await expect(leaderCard.getByRole('img')).toBeVisible();
  await expect(firstCard).toHaveText('');
  const upright = (await firstCard.getByRole('img').boundingBox())!;
  const landscape = (await leaderCard.getByRole('img').boundingBox())!;
  expect(upright.width).toBeGreaterThan(130);
  expect(upright.height).toBeGreaterThan(upright.width);
  expect(landscape.width).toBeGreaterThan(landscape.height);
  expect(Math.abs(upright.y - landscape.y)).toBeLessThan(3);
  await leaderCard.click();
  await expect(page).toHaveURL(/modalCardId=luke-skywalker--faithful-friend/);
  await expect(page.getByRole('dialog', { name: 'Card details' })).toBeVisible();
  await page.goBack();
  await expect(page).not.toHaveURL(/modalCardId=/);
  await expect(query).toHaveValue('Luke');
  await page.goBack();
  await expect(query).toHaveValue('');
  await page.evaluate(key => localStorage.removeItem(key), historyKey);
  await page.keyboard.press('Control+b');
  await trigger.click();
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await expect(recent).toHaveCount(0);
  await dialog.getByRole('combobox').fill('Never submitted');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(recent).toHaveCount(0);
  const quickCategories = dialog.getByRole('group', { name: 'Search categories' });
  await quickCategories.getByRole('button', { name: 'Tournaments', exact: true }).press('Enter');
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await quickCategories.getByRole('button', { name: 'All', exact: true }).press('Enter');
  await dialog.getByRole('combobox').fill('Prague');
  const events = dialog.getByRole('group', { name: 'Tournaments' });
  const seeAll = events.getByRole('option', { name: 'See all tournaments' });
  await expect(seeAll).toBeVisible();
  await expect(events.getByAltText('CZ', { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Home');
  for (let i = 1; i < (await events.getByRole('option').count()); i++)
    await page.keyboard.press('ArrowDown');
  await expect(seeAll).toHaveAttribute('aria-selected', 'true');
  await dialog.getByText('View all results for', { exact: false }).click();
  const tournaments = page.getByRole('region', { name: 'Tournaments' });
  await expect(tournaments).toContainText('Prague');
  const regional = tournaments.getByRole('link').filter({ hasText: 'RC - Prague' }).first();
  const planetary = tournaments.getByRole('link').filter({ hasText: 'PQ - Prague' }).first();
  await expect(regional.getByRole('img', { name: 'Regional Qualifier' })).toBeVisible();
  const pq = planetary.getByRole('img', { name: 'Planetary Qualifier' });
  await expect(pq).toBeVisible();
  await expect(pq).toHaveText('PQ');
  await expect(regional.getByAltText('CZ', { exact: true })).toBeVisible();
  await trigger.click();
  await expect(recent.getByRole('option')).toHaveCount(1);
  await expect(recent.getByRole('option')).toContainText('Prague');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('combobox')).toHaveValue('Prague');
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await dialog.getByRole('combobox').fill('  PRAGUE ');
  await dialog.getByText('View all results for', { exact: false }).click();
  await expect(page).toHaveURL(/q=PRAGUE/);
  await trigger.click();
  await expect(recent.getByRole('option')).toHaveCount(1);
  await expect(recent.getByRole('option')).toContainText('PRAGUE');
  await page.keyboard.press('Escape');
  await categories.getByRole('link', { name: 'Decks' }).click();
  await page.getByPlaceholder('Name or location').fill('Pending edit');
  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/[?&]p=2/);
  await expect(page.getByPlaceholder('Name or location')).toHaveValue('Pending edit');
  await checkScroll();
  await page.goBack();
  await expect(page).not.toHaveURL(/[?&]p=2/);
  await page.getByLabel('Search query').fill('');
  await page.getByPlaceholder('Name or location').fill('Prague');
  await page.getByRole('combobox', { name: 'Placement', exact: true }).selectOption('8');
  await addCard('required', 'Aggressive Negotiations', 'Aggressive Negotiations');
  const where = page.getByLabel('Board for required card Aggressive Negotiations');
  await where.selectOption('main');
  const sort = page.getByRole('combobox', { name: 'Sort results' });
  await sort.selectOption('recent');
  await expect(page).toHaveURL(/orderBy=recent/);
  await expect(page).toHaveURL(/q=PRAGUE/);
  await expect(page).not.toHaveURL(/cards=|top=|event=/);
  await expect(query).toHaveValue('');
  await expect(page.getByPlaceholder('Name or location')).toHaveValue('Prague');
  await expect(where).toHaveValue('main');
  await expect(chips).toHaveCount(0);
  await page.goBack();
  await expect(sort).toHaveValue('');
  await expect(where).toHaveValue('main');
  await page.goForward();
  await expect(sort).toHaveValue('recent');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/cards=.*aggressive-negotiations/);
  await expect(page).toHaveURL(/orderBy=recent/);
  await expect(page).not.toHaveURL(/q=PRAGUE/);
  await checkScroll();
  await page.reload();
  await expect(decks.getByRole('link').first()).toContainText('Prague');
  const firstDeck = decks.getByRole('link').first();
  await expect(firstDeck.locator('.compact-deck-card-leader')).toBeVisible();
  await expect(firstDeck.locator('.compact-deck-card-base')).toBeVisible();
  await expect(firstDeck.getByAltText('CZ', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Placement', exact: true })).toHaveValue('8');
  await expect(where).toHaveValue('main');
  await trigger.click();
  await expect(recent.getByRole('option')).toHaveCount(1);
  await recent.getByRole('button', { name: /Remove PRAGUE/ }).click();
  await expect(recent).toHaveCount(0);
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.goto(
    origin + '/search?scope=decks&include=aggressive-negotiations&board=main&copies=2',
  );
  await expect(where).toHaveValue('main');
  await expect(page.getByLabel('Minimum copies of Aggressive Negotiations')).toHaveValue('2');
  await expect(chips).toContainText('Aggressive Negotiations · Min 2 · Main deck');
  await page.getByRole('link', { name: 'Reset filters' }).click();
  await expect(page).not.toHaveURL(/include=|top=|event=/);
  for (const [type, term, id] of [
    ['Leader', 'Piett', 'admiral-piett--commanding-the-armada'],
    ['Base', 'Contested', 'contested-caverns'],
  ]) {
    await page.getByRole('heading', { name: type, exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Select a ' + type.toLowerCase() });
    await picker.getByPlaceholder('Search', { exact: true }).fill(term);
    await picker
      .getByAltText('card-' + id, { exact: true })
      .first()
      .click();
    await picker.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('aside').getByAltText('card-' + id, { exact: true })).toBeVisible();
  }
  await addCard('required', 'gnk', 'GNK Power Droid');
  await addCard('required', 'hk 47', 'HK-47');
  await addCard('excluded', 'luke skywalker jedi knight', 'Jedi Knight');
  await addCard('excluded', 'luke skywalker dreaming', 'Dreaming Farmboy');
  await page.getByLabel('Minimum copies of GNK Power Droid').fill('1.5');
  await expect(
    page.getByText('Enter a whole number from 1 to 100 for GNK Power Droid.'),
  ).toBeVisible();
  await page.getByLabel('Minimum copies of GNK Power Droid').fill('2');
  await page.getByLabel('Board for required card GNK Power Droid').selectOption('main');
  await page.getByLabel('Maximum copies of Luke Skywalker, Dreaming Farmboy').fill('1');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/cards=.*gnk-power-droid.*hk-47/);
  await page.reload();
  await expect(decks.getByRole('link').first()).toContainText('Admiral Piett');
  await expect(page.getByLabel('Minimum copies of GNK Power Droid')).toHaveValue('2');
  await expect(chips).toContainText('GNK Power Droid · Min 2 · Main deck');
  await expect(chips).toContainText('Luke Skywalker, Dreaming Farmboy · Max 1');
  await expect(page.getByLabel('Board for required card HK-47', { exact: false })).toHaveValue('');
  await expect(page.getByLabel('Maximum copies of Luke Skywalker, Dreaming Farmboy')).toHaveValue(
    '1',
  );
  await page
    .getByRole('button', { name: /Remove excluded card Luke Skywalker, Dreaming Farmboy/ })
    .click();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).not.toHaveURL(/dreaming-farmboy/);
  await expect(page).toHaveURL(/jedi-knight/);
  const slowSearch = /\/api\/search\/?\?.*cards=/;
  const timeoutMessage = 'Search took too long. Try fewer cards or narrow the tournament filters.';
  await page.route(slowSearch, route =>
    route.fulfill({ status: 503, json: { message: timeoutMessage } }),
  );
  await page.reload();
  await expect(page.getByText(timeoutMessage)).toBeVisible();
  await page.unroute(slowSearch);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(decks.getByRole('link').first()).toContainText('Admiral Piett');
  await page.getByRole('link', { name: 'Reset filters' }).click();
  await expect(page).not.toHaveURL(/cards=|leader=|base=/);
  await categories.getByRole('link', { name: 'Players' }).click();
  await query.fill('CheBato');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/q=CheBato/);
  await page
    .getByRole('region', { name: 'Melee nicknames' })
    .getByRole('link', { name: /^CheBato/ })
    .first()
    .click();
  await expect(page).toHaveURL(/exactPlayer=yes/);
  const venezia = tournaments
    .getByRole('link', { name: /PQ - Venezia/ })
    .filter({ hasText: 'Venezia' })
    .first();
  await expect(venezia).toContainText('#9 / 35');
  await expect(venezia).toContainText('4–2–0');
  const historyDeck = tournaments.getByRole('link', { name: /View deck for PQ - Venezia/ }).first();
  await expect(historyDeck).toHaveAttribute('href', /^\/decks\//);
  await expect(historyDeck.locator('.compact-deck-card-leader')).toBeVisible();
  await expect(historyDeck.locator('.compact-deck-card-base')).toBeVisible();
  await expect(tournaments.locator('a a')).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 812 });
  await checkWidth();
  await page.getByRole('link', { name: 'See public decks' }).click();
  await expect(page).toHaveURL(/scope=decks/);
  await expect(page).toHaveURL(/exactPlayer=yes/);
  await page.goBack();
  await expect(venezia).toBeVisible();
  await chips.getByRole('link', { name: /CheBato/ }).click();
  await expect(page).not.toHaveURL(/player=|exactPlayer=/);
  await query.fill('PQ Prague');
  await query.press('Enter');
  await expect(planetary).toBeVisible();
  await expect(regional).toHaveCount(0);

  await categories.getByRole('link', { name: 'Decks' }).click();
  await query.fill('GNK Power Droid');
  await expect(query).toHaveAttribute('aria-expanded', 'true');
  const title = page.getByRole('option', { name: /Search deck titles for/ });
  await expect(title).toHaveAttribute('aria-selected', 'true');
  await query.press('Enter');
  await expect(page).toHaveURL(/q=GNK/);
  const containsGNK = /Decks containing GNK Power Droid/;
  await page.getByRole('button', { name: containsGNK }).click();
  await expect(page).toHaveURL(/cards=.*gnk-power-droid/);
  await expect(query).toHaveValue('');
  await query.fill('hk 47');
  const containsHK = page.getByRole('option', { name: /Decks containing HK-47/ }).first();
  await expect(containsHK).toBeVisible();
  await checkWidth();
  await query.press('Escape');
  await expect(containsHK).toHaveCount(0);
  await expect(query).toHaveAttribute('aria-expanded', 'false');
  await query.click();
  await expect(title).toHaveAttribute('aria-selected', 'true');
  await query.press('ArrowDown');
  await expect(containsHK).toHaveAttribute('aria-selected', 'true');
  await query.press('Enter');
  await expect(page).toHaveURL(/cards=.*gnk-power-droid.*hk-47/);
  await checkWidth();
  await chips.getByRole('link', { name: /Remove filter · Include GNK Power Droid/ }).click();
  await expect(page).not.toHaveURL(/gnk-power-droid/);
  await expect(chips).toContainText('HK-47');
  await page.goBack();
  await expect(chips).toContainText('GNK Power Droid');
  await trigger.click();
  await quickCategories.getByRole('button', { name: 'Decks', exact: true }).click();
  await dialog.getByRole('combobox').fill('gnk');
  await dialog.getByRole('option', { name: containsGNK }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/cards=.*gnk-power-droid/);
  await expect(page).not.toHaveURL(/hk-47|q=/);
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByPlaceholder('Name or location').fill('Pending mobile edit');
  await sort.selectOption('name');
  await expect(page).toHaveURL(/orderBy=name/);
  await expect(page).not.toHaveURL(/event=/);
  await expect(page.getByPlaceholder('Name or location')).toHaveValue('Pending mobile edit');
  await expect(page.getByRole('button', { name: /^Hide filters/ })).toBeVisible();
  await checkWidth();
  await trigger.click();
  await expect(recent.getByRole('option').first()).toContainText('gnk');
  await recent.getByRole('option').first().click();
  await expect(dialog.getByRole('combobox')).toHaveValue('gnk');
  await expect(quickCategories.getByRole('button', { name: 'Decks' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByRole('combobox').fill('');
  await quickCategories.getByRole('button', { name: 'All', exact: true }).click();
  await recent.getByRole('button', { name: 'Clear recent searches' }).click();
  await expect(recent).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), historyKey)).toBeNull();
  await dialog.getByRole('combobox').fill('Luke');
  await dialog.getByRole('button', { name: 'Cards', exact: true }).click();
  const quickCards = dialog.getByRole('group', { name: 'Cards', exact: true });
  const options = quickCards.getByRole('option', { name: /Luke/ });
  await expect(options.first().getByRole('img')).toBeVisible();
  await expect(options.first()).toHaveText('');
  const first = (await options.first().boundingBox())!;
  const second = (await options.nth(1).boundingBox())!;
  expect(first.width).toBeGreaterThan(130);
  expect(first.y).toBe(second.y);
  expect(second.x).toBeGreaterThan(first.x);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/modalCardId=luke-skywalker--answering-the-call/);
  await expect(dialog).toHaveCount(0);
  await page.goBack();
  await expect(page).not.toHaveURL(/modalCardId=/);
  await checkWidth();
  await page.goto(origin + '/search?scope=decks&q=NoDeck-' + crypto.randomUUID());
  await expect(page.getByRole('heading', { name: 'No matches' })).toBeVisible();
  await checkWidth();
  await page.goto(origin + '/search?q=123');
  await expect(page.getByLabel('Search query')).toHaveValue('123');
  await page.goto(origin + '/search?scope=decks&p=-1');
  await page.getByRole('link', { name: 'Start a new search' }).click();
  await expect(page.getByLabel('Search query')).toHaveValue('');
  await page.getByLabel('Search query').fill('a');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(
    page.getByText('Type at least two characters to search beyond cards.'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cards', exact: true })).toBeVisible();
  const unavailable = /\/api\/search\/?\?.*Prague/;
  await page.route(unavailable, route => route.fulfill({ status: 500, json: {} }));
  await page.getByLabel('Search query').fill('Prague');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  await page.unroute(unavailable);
  await retry.click();
  await expect(page.getByRole('region', { name: 'Tournaments' })).toContainText('Prague');
  expect(errors).toEqual([]);
  console.log('Search browser checks passed');
} finally {
  await browser.close();
}
