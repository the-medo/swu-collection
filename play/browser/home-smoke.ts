import { BoardDriver } from './board-driver.ts';
import { versions } from '../engine/model.ts';
// Opt-in real API acceptance for the Crossfire play desk. No report endpoint calls or external notifications.
import { chromium, expect } from 'playwright/test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { getCookies } from 'better-auth/cookies';
import { serializeSignedCookie } from 'better-call';
import { CrossfireLobbies } from '../../server/lib/crossfire/lobbies.ts';

const url = process.env.CROSSFIRE_TEST_DATABASE_URL;
if (!url || url !== process.env.DATABASE_URL)
  throw new Error('Select the running worktree DB explicitly');
const db = new URL(url),
  origin = process.env.BETTER_AUTH_URL!;
if (db.hostname !== '127.0.0.1' || !db.pathname.startsWith('/swubase_'))
  throw new Error('Refusing non-worktree DB');
if (
  !['127.0.0.1', 'localhost'].includes(new URL(origin).hostname) &&
  !new URL(origin).hostname.endsWith('.ts.net')
)
  throw new Error('Refusing non-development origin');
const sql = postgres(url, { max: 3 });
const browser = await chromium.launch({ args: ['--disable-http2'] });
// A warm Chromium cache can exhaust the network request limit when reloading
// the Vite module graph. Pass the original source requests through Playwright.
async function newContext(options?: Parameters<typeof browser.newContext>[0]) {
  const context = await browser.newContext(options);
  await context.route('**/src/**', route => route.continue());
  return context;
}
const prefix = `crossfire-home-${randomUUID()}`;
const users = ['Alex', 'Nova', 'Kai', 'Tess'].map(name => ({
  name,
  displayName: `${name}-${prefix.slice(-6)}`,
  userId: `${prefix}-${name}`,
  sessionId: `${prefix}-${name}-session`,
  token: randomUUID(),
}));
const [host, guest] = users;
const kai = users[2]!.displayName;
const decks: string[] = [];
const teamId = randomUUID();
const catalog = await Bun.file(
  new URL('../../server/db/json/card-list.json', import.meta.url),
).json();
const service = new CrossfireLobbies(sql, catalog);
const screenshots = '.swubase/crossfire-home';
const captured: string[] = [];
const { mkdir, copyFile, writeFile } = await import('node:fs/promises');
await mkdir(screenshots, { recursive: true });
const context = await newContext({ viewport: { width: 1600, height: 1050 } });
const page = await context.newPage();
const hostBoard = new BoardDriver(page);
page.setDefaultTimeout(15_000);
await page.addLocatorHandler(
  page.getByRole('button', { name: 'Dismiss', exact: true }),
  async () => {
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  },
);
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
const cookieName = getCookies({
  baseURL: origin,
  advanced: { cookiePrefix: process.env.BETTER_AUTH_COOKIE_PREFIX },
}).sessionToken.name;
async function addDeck(
  name: string,
  owner: string,
  visibility = 0,
  leader = 'ahsoka-tano--trust-in-the-force',
  base = 'command-center',
) {
  const id = randomUUID();
  decks.push(id);
  await sql`INSERT INTO deck (id, user_id, format, name, public, leader_card_id_1, base_card_id) VALUES (${id}, ${owner}, 1, ${name}, ${visibility}, ${leader}, ${base})`;
  await sql`INSERT INTO deck_card (deck_id, card_id, board, quantity) VALUES (${id}, 'battlefield-marine', 1, 12)`;
  await sql`INSERT INTO deck_information (deck_id) VALUES (${id})`;
  return id;
}
async function theme(dark: boolean) {
  if ((await page.evaluate(() => document.documentElement.classList.contains('dark'))) === dark)
    return;
  const viewport = page.viewportSize()!;
  if (viewport.width < 1000) await page.setViewportSize({ width: 1600, height: 1050 });
  await page
    .getByRole('button', {
      name: dark ? 'Switch to dark theme' : 'Switch to light theme',
      exact: true,
    })
    .click();
  await expect(page.locator('html')).toHaveClass(dark ? /dark/ : /light/);
  if (viewport.width < 1000) await page.setViewportSize(viewport);
}
async function shot(name: string, target = page) {
  await target.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(
        document.querySelectorAll<HTMLImageElement>('.cf-home img, .cf-deck-picker img'),
      ).map(img => img.decode().catch(() => {})),
    );
  });
  await target.screenshot({
    path: `${screenshots}/${name}.png`,
    fullPage: false,
    animations: 'disabled',
  });
  if (!captured.includes(name)) captured.push(name);
}
try {
  for (const user of users) {
    await sql`INSERT INTO "user" (id,name,email,email_verified,created_at,updated_at,display_name,currency, role) VALUES (${user.userId},${user.name + ' private account name'},${user.userId + '@invalid.local'},false,now(),now(),${user.displayName},'USD', 'crossfire')`;
    await sql`INSERT INTO session (id,token,expires_at,user_id,created_at,updated_at) VALUES (${user.sessionId},${user.token},now()+interval '1 hour',${user.userId},now(),now())`;
  }
  await sql`INSERT INTO team (id, name) VALUES (${teamId}, 'Crossfire test team')`;
  await sql`INSERT INTO team_member (team_id, user_id) VALUES (${teamId}, ${host!.userId}), (${teamId}, ${guest!.userId}), (${teamId}, ${users[2]!.userId})`;
  const main = await addDeck('Ahsoka • A little unconventional', host!.userId);
  const sabine = await addDeck(
    'Sabine • Fast company',
    host!.userId,
    0,
    'sabine-wren--galvanized-revolutionary',
    'command-center',
  );
  const rival = await addDeck(
    'Vader • Imperial command',
    guest!.userId,
    0,
    'darth-vader--dark-lord-of-the-sith',
    'capital-city',
  );
  await addDeck('Public explorer ' + prefix, guest!.userId, 1);
  const unlisted = await addDeck('Shared tactics ' + prefix, guest!.userId, 2);
  const folder = randomUUID(),
    league = randomUUID(),
    testing = randomUUID();
  await sql`INSERT INTO deck_folder (id,user_id,name,parent_id,position) VALUES
    (${folder},${host!.userId},'Competitive',null,0),
    (${league},${host!.userId},'Weekly league',${folder},0),
    (${testing},${host!.userId},'Playtesting',null,1)`;
  const featured = [main, sabine];
  for (const [name, leader, base] of [
    ['Vader Control', 'darth-vader--dark-lord-of-the-sith', 'dagobah-swamp'],
    ['Han • Never tell me the odds', 'han-solo--audacious-smuggler', 'echo-base'],
    ['Droid Swarm', 'general-grievous--general-of-the-droid-armies', 'droid-manufactory'],
    ['Boba Fett • Bounty hunters', 'boba-fett--collecting-the-bounty', 'energy-conversion-lab'],
  ] as const)
    featured.push(await addDeck(name, host!.userId, 0, leader, base));
  for (const id of featured)
    await sql`INSERT INTO deck_folder_deck (deck_id, folder_id) VALUES (${id},${folder})`;
  await sql`INSERT INTO user_deck_favorite (user_id,deck_id) VALUES (${host!.userId},${sabine}),(${host!.userId},${featured[3]!})`;
  for (let i = 0; i < 18; i++)
    await addDeck(`Training ${String(i + 1).padStart(2, '0')}`, host!.userId);
  await sql`INSERT INTO deck_folder_deck (deck_id,folder_id) VALUES (${decks.at(-1)!},${league}),(${decks.at(-2)!},${testing})`;
  const unsupported = await addDeck('Missing leader', host!.userId, 0, 'not-a-real-leader');
  await sql`INSERT INTO deck_card(deck_id,card_id,board,quantity) VALUES (${unsupported},'another-unknown-card',1,2),(${unsupported},'command-center',1,1)`;
  const oldDeck = await addDeck('Older deck, recently edited', users[2]!.userId);
  const newDeck = await addDeck('Newest created deck', users[2]!.userId);
  await sql`UPDATE deck SET created_at = now() - interval '1 day', updated_at = now() + interval '1 day' WHERE id = ${oldDeck}`;
  const lobby = await service.create({ userId: host!.userId, sessionId: host!.sessionId }, main, {
    allowSpectators: true,
    handsToPlayers: false,
    handsToSpectators: false,
  });
  await service.join({ userId: guest!.userId, sessionId: guest!.sessionId }, lobby.id, rival, {
    allowSpectators: true,
    handsToPlayers: false,
    handsToSpectators: false,
  });
  // List-only activity fixtures; no report notification row or outbound delivery.
  const gameId = (await service.get(
    { userId: host!.userId, sessionId: host!.sessionId },
    lobby.id,
  ))!.gameId!;
  const position = 'a'.repeat(32),
    branch = 'b'.repeat(32);
  await sql`INSERT INTO play.bookmarks(id,user_id,game_id,position,branch,label) VALUES (${randomUUID()},${host!.userId},${gameId},${position},${branch},'Before the decisive attack')`;
  await sql`INSERT INTO play.practice_requests(id,source_game_id,requester_id,opponent_id,position,branch,label,game_id,lobby_id,expires_at)
    VALUES (${randomUUID()},${gameId},${host!.userId},${guest!.userId},${position},${branch},'Try another opening',${'practice-' + randomUUID()},${randomUUID()},now()+interval '1 hour')`;
  await sql`INSERT INTO play.problem_reports(id,user_id,game_id,position,branch,label,description,status)
    VALUES (${randomUUID()},${host!.userId},${gameId},${position},${branch},'Attack target highlight','The attack preview highlighted a different target from the one I selected.','open')`;
  const signed = (
    await serializeSignedCookie(cookieName, host!.token, process.env.BETTER_AUTH_SECRET!)
  ).split(';')[0]!;
  await context.addCookies([
    {
      name: cookieName,
      value: signed.slice(signed.indexOf('=') + 1),
      url: origin,
      httpOnly: true,
      secure: origin.startsWith('https:'),
      sameSite: 'Lax',
    },
  ]);
  await page.goto(origin + '/crossfire');
  await expect(page.getByText('Ready for Crossfire practice.', { exact: true })).toBeVisible();
  await expect(page.locator('.cf-selected-deck strong')).toHaveText(
    'Ahsoka • A little unconventional',
  );
  await expect(
    page
      .getByRole('link', { name: `Return to game against ${guest!.displayName}`, exact: true })
      .first(),
  ).toHaveAttribute('href', '/crossfire/' + lobby.id);
  const expectArtwork = async (row: ReturnType<typeof page.locator>) => {
    await expect(
      row.getByRole('img', {
        name: 'Ahsoka Tano, Trust in the Force / Command Center',
        exact: true,
      }),
    ).toHaveCount(1);
    await expect(
      row.getByRole('img', {
        name: 'Darth Vader, Dark Lord of the Sith / Capital City',
        exact: true,
      }),
    ).toHaveCount(1);
  };
  await expectArtwork(page.locator('.cf-running-list'));
  await expectArtwork(page.locator('.cf-recent-game-card').first());
  const selectDeck = (name: string) =>
    page
      .locator('[data-deck-picker]')
      .getByRole('button', { name: `Select deck: ${name}`, exact: true });
  const launch = page.getByRole('button', { name: 'Create invite link', exact: true });
  const search = page.getByRole('searchbox', { name: 'Search decks or paste a deck link' });
  await expect(page.getByRole('heading', { name: 'Crossfire', exact: true })).toBeVisible();
  await expect(launch).toBeEnabled();
  const pickerButton = page.getByRole('button', { name: 'Choose your deck', exact: true });
  const confirmDeck = page.getByRole('button', { name: 'Select deck', exact: true });
  const settings = page.getByRole('button', { name: 'Game settings', exact: true });
  const done = page.getByRole('button', { name: 'Done', exact: true });
  const bookmarks = page.getByRole('button', { name: 'Bookmarks', exact: true });
  await expect(pickerButton).toHaveAccessibleDescription(/Ahsoka.*Command Center/);
  await expect(page.locator('.cf-card-stack img')).toHaveCount(2);
  await expect(page.locator('.cf-swubot image')).toHaveAttribute('href', /chopper-sec147/);
  const artwork = page.locator('.cf-recent-game-card').first().locator('.leader-base-artwork');
  const left = (await artwork.first().boundingBox())!,
    right = (await artwork.last().boundingBox())!;
  expect(right.x - left.x - left.width).toBeGreaterThan(8);
  await shot('matchup');
  await page.getByRole('button', { name: /Play SWUBOT/ }).click();
  await expect(page.getByRole('button', { name: 'Start practice' })).toBeDisabled();
  await expect(page.getByRole('dialog')).toContainText('Solo practice is coming soon');
  const folderButton = page.getByRole('button', { name: 'Competitive', exact: true });
  await folderButton.click();
  await selectDeck('Vader Control').click();
  await expect(page.locator('.cf-linked-deck')).toContainText('Vader Control');
  await shot('swubot-preview');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Invitations/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Try another opening');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Choose teammate' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: `Select teammate ${guest!.displayName}` })
    .click();
  await expect(page.getByRole('button', { name: `Invite ${guest!.displayName}` })).toBeEnabled();
  await page.getByRole('button', { name: 'Clear selected teammate' }).click();
  await pickerButton.click();
  const myDeck = 'Ahsoka • A little unconventional';
  await page.getByRole('button', { name: `Favorite ${myDeck}`, exact: true }).click();
  const unfavorite = page.getByRole('button', { name: `Unfavorite ${myDeck}`, exact: true });
  await expect(unfavorite).toBeVisible();
  await page.getByRole('tab', { name: 'Favorites', exact: true }).click();
  await expect(selectDeck(myDeck)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Show list' }).click();
  await expect(page.locator('[data-deck-picker] .cf-card-stack')).toHaveCount(0);
  await unfavorite.click();
  await expect(selectDeck(myDeck)).toHaveCount(0);
  await page.getByRole('button', { name: 'Show gallery' }).click();
  // The shared picker supports folders, search and preview without changing the selected deck.
  await page.getByRole('tab', { name: 'Your decks', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unfiled decks', exact: true })).toBeVisible();
  const choices = page.locator('[data-deck-picker]').getByRole('button', { name: /^Select deck:/ });
  await expect(choices).toHaveCount(20);
  await page.getByRole('button', { name: 'Load more decks', exact: true }).click();
  await expect(choices).toHaveCount(25);
  for (const width of [1600, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 1050 });
    const picker = page.locator('.cf-deck-picker');
    const list = picker.getByRole('tabpanel');
    expect(await picker.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await picker.boundingBox())!.height).toBeLessThanOrEqual(600);
    expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    await list.evaluate(element => {
      element.scrollTop = element.scrollHeight;
    });
    expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(choices.last()).toBeInViewport();
  }
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.getByRole('button', { name: 'Weekly league' }).click();
  await expect(choices).toHaveCount(1);
  await page.getByRole('button', { name: 'Collapse Competitive' }).click();
  await expect(page.getByRole('button', { name: 'Weekly league' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand Competitive' }).click();
  await folderButton.click();
  await expect(choices).toHaveCount(6);
  await expect(page.getByText('Deck unfavorited', { exact: true })).toBeHidden({ timeout: 15000 });
  await shot('deck-picker');
  await search.fill('Sabine');
  await page
    .getByRole('button', { name: 'View decklist: Sabine • Fast company', exact: true })
    .click();
  await expect(page.getByRole('dialog', { name: 'Decklist', exact: true })).toContainText(
    'Battlefield Marine',
  );
  await expect(page.locator('.cf-selected-deck strong')).toHaveText(
    'Ahsoka • A little unconventional',
  );
  await page
    .getByRole('dialog', { name: 'Decklist' })
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'View decklist: Sabine • Fast company', exact: true }),
  ).toBeFocused();
  await selectDeck('Sabine • Fast company').click();
  await expect(page.locator('.cf-selected-deck strong')).toHaveText(
    'Ahsoka • A little unconventional',
  );
  await confirmDeck.click();
  await expect(pickerButton).toBeFocused();
  await expect(page.locator('.cf-selected-deck strong')).toHaveText('Sabine • Fast company');
  await pickerButton.click();
  await page.getByRole('tab', { name: 'Public decks', exact: true }).click();
  await search.fill(prefix);
  await expect(selectDeck('Public explorer ' + prefix)).toBeVisible();
  await search.fill('no-result-' + prefix);
  await expect(page.getByText('No matching decks.', { exact: true })).toBeVisible();
  await search.fill('');
  await search.evaluate(
    (input, link) => {
      const data = new DataTransfer();
      data.setData('text/plain', link);
      input.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    },
    'https://swubase.com/decks/' + unlisted + '?source=' + 'x'.repeat(200),
  );
  await expect(search).toHaveValue('');
  await expect(page.locator('.cf-linked-deck')).toContainText('Shared tactics ' + prefix);
  await confirmDeck.click();
  await expect(page.locator('.cf-selected-deck strong')).toHaveText('Shared tactics ' + prefix);
  await expect(launch).toBeEnabled();

  await page.goto(origin + '/decks/' + sabine);
  const play = page.getByRole('link', { name: 'Play', exact: true });
  await expect(play).toHaveAttribute('href', '/crossfire?cfDeck=' + sabine);
  await shot('deck-detail-play');
  await play.click();
  await expect(page.locator('.cf-selected-deck strong')).toHaveText('Sabine • Fast company');

  await page.reload();
  await expect(page.locator('.cf-selected-deck strong')).toHaveText('Sabine • Fast company');
  await shot('linked-deck');
  await pickerButton.click();
  await expect(page.locator('.cf-linked-deck')).toContainText('Sabine • Fast company');
  await selectDeck('Ahsoka • A little unconventional').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.cf-selected-deck strong')).toHaveText('Sabine • Fast company');
  await pickerButton.click();
  await page.getByRole('tab', { name: 'Your decks', exact: true }).click();
  await expect(choices).toHaveCount(20);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 1050 });
    const list = page.locator('[data-deck-picker]').getByRole('tabpanel');
    expect((await list.boundingBox())!.height).toBeGreaterThanOrEqual(160);
    await list.evaluate(element => {
      element.scrollTop = element.scrollHeight;
    });
    expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(choices.last()).toBeInViewport();
  }
  await page.setViewportSize({ width: 1600, height: 1050 });

  // Explicit inaccessible/unsupported selections must never silently become a playable default.
  await page.goto(origin + '/crossfire?cfDeck=' + rival);
  await expect(page.locator('.cf-selected-deck strong')).toHaveText('Deck unavailable');
  await expect(launch).toBeDisabled();
  await page.goto(origin + '/crossfire?cfDeck=' + unsupported);
  await expect(launch).toBeDisabled();
  await page.getByRole('button', { name: 'Deck needs attention', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Deck check', exact: true })).toBeVisible();
  await expect(page.locator('[data-deck-issue="unknown-card"] li')).toHaveCount(2);
  await shot('deck-check');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goto(origin + '/crossfire?cfDeck=' + main);
  await page.reload();
  await expect(page.locator('.cf-selected-deck strong')).toHaveText(
    'Ahsoka • A little unconventional',
  );
  await expect(launch).toBeEnabled();

  for (const user of users.slice(2)) {
    const other = await newContext();
    const signed = (
      await serializeSignedCookie(cookieName, user.token, process.env.BETTER_AUTH_SECRET!)
    ).split(';')[0]!;
    await other.addCookies([
      {
        name: cookieName,
        value: signed.slice(signed.indexOf('=') + 1),
        url: origin,
        httpOnly: true,
        secure: origin.startsWith('https:'),
        sameSite: 'Lax',
      },
    ]);
    const otherPage = await other.newPage();
    await otherPage.goto(origin + '/crossfire');
    await expect(otherPage.locator('.cf-selected-deck strong')).toHaveText(
      user.name === 'Kai' ? 'Newest created deck' : 'Choose a deck to begin.',
    );
    if (user.name === 'Kai') {
      await expect(
        otherPage.getByText('Ready for Crossfire practice.', { exact: true }),
      ).toBeVisible();
      const requested = await otherPage.request.get(origin + '/api/crossfire/decks?source=mine');
      expect((await requested.json()).data[0].id).toBe(newDeck);
    } else
      await expect(
        otherPage.getByRole('button', { name: 'Create invite link', exact: true }),
      ).toBeDisabled();
    await other.close();
  }

  // Match choice remains keyboard-operable; disabling spectators also removes hand disclosure.
  const one = page.getByRole('radio', { name: 'Best of 1', exact: true });
  const three = page.getByRole('radio', { name: 'Best of 3', exact: true });
  await expect(three).toBeChecked();
  await settings.click();
  await expect(
    page.getByRole('checkbox', { name: 'Play with open hands', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('checkbox', { name: 'Let spectators see both hands', exact: true }),
  ).toBeChecked();
  await done.click();
  await one.focus();
  await page.keyboard.down('ArrowRight');
  await expect(three).toBeChecked();
  await page.keyboard.up('ArrowRight');
  await settings.click();
  await page.getByRole('checkbox', { name: 'Let spectators see both hands', exact: true }).check();
  await page
    .getByRole('checkbox', { name: 'Allow spectators (only with invitation link)', exact: true })
    .uncheck();
  await expect(
    page.getByRole('checkbox', { name: 'Let spectators see both hands', exact: true }),
  ).toBeDisabled();
  await expect(page.locator('.cf-format-description')).toContainText('Sideboarding');
  await done.click();
  for (const dark of [false, true]) {
    await theme(dark);
    for (const width of [1600, 1024, 740, 390, 320]) {
      await page.setViewportSize({ width, height: 1050 });
      await expect(launch).toBeEnabled();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      expect(overflow).toBe(false);
      expect(
        await page.locator('.cf-running-list').evaluate(el => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      for (const control of [pickerButton, launch, bookmarks, settings]) {
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport();
      }
      if (width === 1600 || width === 390) {
        await page
          .getByRole('heading', { name: 'Crossfire', exact: true })
          .scrollIntoViewIfNeeded();
        await shot(`${width === 1600 ? 'desktop' : 'mobile'}-${dark ? 'dark' : 'light'}`);
        await settings.click();
        await shot(`${width === 1600 ? 'desktop' : 'mobile'}-settings-${dark ? 'dark' : 'light'}`);
        await done.click();
      }
    }
  }
  await page.setViewportSize({ width: 1600, height: 1050 });
  await bookmarks.click();
  for (const tab of ['Bookmarks', 'Bug reports']) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.locator('.cf-saved-activity article')).toBeVisible();
    await expectArtwork(page.locator('.cf-saved-activity article'));
  }
  for (const width of [1600, 390, 320]) {
    await page.setViewportSize({ width, height: 1050 });
    const report = page.locator('.cf-report-row');
    expect(await report.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const title = await report.getByText('Attack target highlight', { exact: true }).boundingBox();
    const description = await report
      .getByText('The attack preview highlighted a different target from the one I selected.', {
        exact: true,
      })
      .boundingBox();
    const link = await report.getByRole('link', { name: 'Open report', exact: true }).boundingBox();
    expect(description!.y).toBeGreaterThanOrEqual(title!.y + title!.height);
    expect(link!.y).toBeGreaterThanOrEqual(description!.y + description!.height);
  }
  await page.setViewportSize({ width: 1600, height: 1050 });
  await shot('activity');
  await page.getByRole('tab', { name: 'Bookmarks', exact: true }).click();
  await expect(page.locator('.cf-saved-activity article')).toBeVisible();
  await shot('activity-bookmarks', page);
  await page.keyboard.press('Escape');
  const touch = await newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await touch.addCookies(await context.cookies());
  const touchPage = await touch.newPage();
  await touchPage.goto(origin + '/crossfire?cfDeck=' + main);
  await expect(touchPage.getByText('Ready for Crossfire practice.', { exact: true })).toBeVisible();
  const touchDismiss = touchPage.getByRole('button', { name: 'Dismiss', exact: true });
  if (await touchDismiss.isVisible()) await touchDismiss.tap();
  await touchPage.getByText('Best of 3', { exact: true }).tap();
  await expect(touchPage.getByRole('radio', { name: 'Best of 3', exact: true })).toBeChecked();
  await touchPage.getByText('Best of 1', { exact: true }).tap();
  await expect(touchPage.getByRole('radio', { name: 'Best of 1', exact: true })).toBeChecked();
  await touchPage.getByRole('button', { name: 'Choose your deck' }).tap();
  await touchPage.getByRole('tab', { name: 'Your decks', exact: true }).tap();
  await expect(
    touchPage.locator('[data-deck-picker]').getByRole('button', { name: /^Select deck:/ }),
  ).toHaveCount(20);
  await touchPage.getByRole('tab', { name: 'Public decks', exact: true }).tap();
  await expect(touchPage.getByRole('tab', { name: 'Public decks', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const folderSelect = touchPage.getByRole('combobox', { name: 'Deck folder' });
  await expect(folderSelect).toHaveValue('');
  await folderSelect.selectOption('mine');
  const mine = touchPage.getByRole('tab', { name: 'Your decks', exact: true });
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await mine.press('ArrowRight');
  await expect(touchPage.getByRole('tab', { name: 'Favorites', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await touch.close();
  await page.setViewportSize({ width: 1600, height: 1050 });
  // Browser submission still goes through ordinary lobby admission with the selected policy.
  const sent = page.waitForRequest(
    r => r.method() === 'POST' && new URL(r.url()).pathname === '/api/crossfire/lobbies',
  );
  await page.getByRole('button', { name: 'Create invite link', exact: true }).click();
  const body = (await sent).postDataJSON();
  expect(body).toEqual({
    deckId: main,
    bestOf: 3,
    showLeader: true,
    policy: { allowSpectators: false, handsToPlayers: false, handsToSpectators: false },
  });
  await expect(
    page.getByRole('heading', { name: 'Waiting for your opponent', exact: true }),
  ).toBeVisible();

  // Real site-wide sockets, two accounts and a second recipient tab. No Discord calls.
  const guestContext = await newContext({ viewport: { width: 1600, height: 1050 } });
  const guestCookie = (
    await serializeSignedCookie(cookieName, guest!.token, process.env.BETTER_AUTH_SECRET!)
  ).split(';')[0]!;
  await guestContext.addCookies([
    {
      name: cookieName,
      value: guestCookie.slice(guestCookie.indexOf('=') + 1),
      url: origin,
      httpOnly: true,
      secure: origin.startsWith('https:'),
      sameSite: 'Lax',
    },
  ]);
  const guestPage = await guestContext.newPage();
  const guestBoard = new BoardDriver(guestPage);
  const otherTab = await guestContext.newPage();
  const frames: string[] = [],
    otherFrames: string[] = [];
  for (const [target, received] of [
    [guestPage, frames],
    [otherTab, otherFrames],
  ] as const) {
    await target.addInitScript(() => {
      const Native = window.WebSocket;
      const sockets: WebSocket[] = [];
      (window as unknown as { invitationTestSockets: WebSocket[] }).invitationTestSockets = sockets;
      window.WebSocket = class extends Native {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          sockets.push(this);
        }
      };
    });
    await target.addLocatorHandler(
      target.getByRole('button', { name: 'Dismiss', exact: true }),
      async () => {
        await target.getByRole('button', { name: 'Dismiss', exact: true }).click();
      },
    );
    target.on('pageerror', error => errors.push(error.message));
    target.on('websocket', socket => {
      if (socket.url().includes('/api/ws/events'))
        socket.on('framereceived', frame => received.push(String(frame.payload)));
    });
    await target.goto(origin + '/crossfire?cfDeck=' + rival);
    await expect.poll(() => received.some(f => f.includes('app.connected'))).toBe(true);
  }
  const connectedBefore = otherFrames.filter(f => f.includes('app.connected')).length;
  await otherTab.evaluate(() => {
    const sockets = (window as unknown as { invitationTestSockets: WebSocket[] })
      .invitationTestSockets;
    for (const socket of sockets) if (socket.url.includes('/api/ws/events')) socket.close();
  });
  await expect
    .poll(() => otherFrames.filter(f => f.includes('app.connected')).length)
    .toBeGreaterThan(connectedBefore);
  await guestPage.goto(origin + '/decks/your');
  await expect(
    guestPage.getByText('Vader • Imperial command', { exact: true }).first(),
  ).toBeVisible();
  await page
    .getByRole('region', { name: 'Waiting for your opponent', exact: true })
    .getByRole('button', { name: 'Cancel invitation', exact: true })
    .click();
  await page.goto(origin + '/crossfire?cfDeck=' + main);
  await settings.click();
  await expect(
    page.getByRole('checkbox', { name: 'Show my leader before game', exact: true }),
  ).toBeChecked();
  await done.click();
  await page.getByText('Best of 3', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Best of 3', exact: true })).toBeChecked();
  const teammateSection = page.getByRole('region', { name: 'Teammates', exact: true });
  await expect(teammateSection).toContainText('Nova');
  await expect(teammateSection).not.toContainText('private account name');
  const teammateButton = page.getByRole('button', {
    name: `Select teammate ${guest!.displayName} ·`,
  });
  const otherTeammate = page.getByRole('button', { name: `Select teammate ${kai} ·` });
  await expect(teammateButton).toContainText('Nova');
  await expect(teammateButton).toHaveAttribute('aria-pressed', 'false');
  await teammateSection.getByRole('button', { name: 'Info', exact: true }).click();
  await expect(page.getByText(/Nothing is sent until you confirm/)).toBeVisible();
  await page.keyboard.press('Escape');
  const sentBeforeDraft =
    await sql`SELECT id FROM play.lobbies WHERE creator_user_id = ${host!.userId}`;
  // Drafting works before deck readiness too: an invalid linked deck cannot accidentally be sent.
  const deckSearch = page.getByRole('searchbox', { name: 'Search decks or paste a deck link' });
  await pickerButton.click();
  await deckSearch.fill(randomUUID());
  await expect(page.locator('.cf-linked-deck')).toContainText('Deck unavailable');
  await expect(confirmDeck).toBeDisabled();
  await deckSearch.fill(unsupported);
  await expect(page.locator('.cf-linked-deck')).toContainText('Missing leader');
  await confirmDeck.click();
  await teammateButton.click();
  await expect(teammateButton).toBeFocused();
  await expect(teammateButton).toHaveAttribute('aria-pressed', 'true');
  await expect(teammateButton.locator('.cf-deck-row-check svg')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const sendInvitation = page.getByRole('button', {
    name: `Invite ${guest!.displayName}`,
    exact: true,
  });
  await expect(sendInvitation).toBeDisabled();
  await otherTeammate.click();
  await expect(otherTeammate).toHaveAttribute('aria-pressed', 'true');
  await expect(teammateButton).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: `Invite ${kai}`, exact: true })).toBeDisabled();
  await otherTeammate.click();
  await expect(otherTeammate).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Create invite link', exact: true })).toBeVisible();
  await teammateButton.focus();
  await page.keyboard.press('Enter');
  // Change the deck AFTER choosing the teammate, then explicitly send the reviewed selection.
  await pickerButton.click();
  await deckSearch.fill(main);
  await expect(page.locator('.cf-linked-deck')).toContainText('Ahsoka');
  await confirmDeck.click();
  await expect(sendInvitation).toBeEnabled();
  await page.getByRole('button', { name: 'Clear selected teammate', exact: true }).click();
  await expect(teammateButton).toHaveAttribute('aria-pressed', 'false');
  await teammateButton.click();
  await expect(teammateButton).toHaveAttribute('aria-pressed', 'true');
  await shot('teammate-invitation-draft');
  await page.setViewportSize({ width: 390, height: 844 });
  await teammateButton.click();
  await expect(teammateButton).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Space');
  await expect(teammateButton).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot('teammate-invitation-draft-mobile');
  await page.setViewportSize({ width: 1600, height: 1050 });
  const sentAfterDraft =
    await sql`SELECT id FROM play.lobbies WHERE creator_user_id = ${host!.userId}`;
  expect(sentAfterDraft).toEqual(sentBeforeDraft);
  await sendInvitation.click();
  const popup = guestPage.getByRole('dialog', { name: 'Crossfire invitation', exact: true });
  await expect(popup).toBeVisible({ timeout: 5000 });
  await expect(popup).toContainText('Alex');
  await expect(popup).not.toContainText('private account name');
  const [sentDeck] = await sql`SELECT p.deck_snapshot->>'sourceDeckId' AS deck_id, l.best_of
    FROM play.lobbies l JOIN play.participants p ON p.lobby_id = l.id AND p.seat = 'p1'
    JOIN play.invitations i ON i.lobby_id = l.id
    WHERE l.creator_user_id = ${host!.userId} AND i.recipient_user_id = ${guest!.userId}
      AND l.status = 'waiting'`;
  expect(sentDeck).toMatchObject({ deck_id: main, best_of: 3 });
  await expect(popup.locator('.cf-invitation-matchup .leader-base-artwork')).toHaveAttribute(
    'aria-label',
    'Ahsoka Tano, Trust in the Force / Command Center',
  );
  await expect(otherTab.getByLabel('1 Crossfire invitations', { exact: true })).toBeVisible({
    timeout: 5000,
  });
  await shot('incoming-invitation', guestPage);
  await shot('invitation-count', otherTab);
  await shot('host-waiting');
  await popup.getByRole('link', { name: 'Open invitation', exact: true }).click();
  await expect(
    guestPage.getByRole('button', { name: 'Choose your deck', exact: true }),
  ).toBeVisible();
  await expect(
    guestPage.getByRole('checkbox', { name: 'Play with open hands', exact: true }),
  ).toHaveCount(0);
  const invitationSettings = guestPage.getByRole('region', {
    name: 'Invitation settings',
    exact: true,
  });
  await expect(invitationSettings).toContainText('Best of 3');
  await expect(invitationSettings).toContainText('Spectators can see both hands.');
  await expect(guestPage.getByRole('radio')).toHaveCount(0);
  await expect(guestPage.getByRole('checkbox')).toHaveCount(0);
  await expect(guestPage.locator('.cf-lobby-banner')).toContainText(
    `${host!.displayName} invited you to Crossfire`,
  );
  await expect(guestPage.locator('.cf-lobby-banner .cf-card-stack img')).toHaveCount(2);
  await expect(guestPage.locator('.cf-lobby-banner')).toContainText('Ahsoka Tano');
  await expect(guestPage.locator('.cf-lobby-banner')).toContainText('Command Center');
  await expect(popup).toHaveCount(0);
  await expect(guestPage.locator('.cf-running-games')).toHaveCount(0);
  await expect(guestPage.locator('.cf-teammates')).toHaveCount(0);
  const chooseStep = guestPage.locator('.cf-lobby-banner .cf-seat').first();
  await expect(chooseStep).toHaveAttribute('aria-current', 'step');
  await expect(
    guestPage.getByRole('button', { name: 'Accept invitation and play', exact: true }),
  ).toBeDisabled();
  const guestDeckChoice = guestPage.getByRole('button', {
    name: 'Select deck: Vader • Imperial command',
    exact: true,
  });
  await expect(guestDeckChoice).toBeVisible();
  await shot('invitation-choose-deck', guestPage);
  await guestDeckChoice.focus();
  await guestPage.keyboard.press('Enter');
  await expect(
    guestPage.getByRole('button', { name: 'Accept invitation and play', exact: true }),
  ).toBeEnabled();
  await expect(chooseStep).not.toHaveAttribute('aria-current', 'step');
  await expect(guestPage.locator('[aria-current="step"]')).toHaveAccessibleName('Review and play');
  await shot('accept-invitation', guestPage);
  const beforeAccept = otherFrames.length;
  await guestPage.getByRole('button', { name: 'Accept invitation and play', exact: true }).click();
  await expect(guestPage).toHaveURL(/\/crossfire\/[0-9a-f-]{36}$/);
  await expect(page).toHaveURL(/\/crossfire\/[0-9a-f-]{36}$/, { timeout: 5000 });
  await expect(otherTab.getByLabel('1 Crossfire invitations', { exact: true })).toHaveCount(0, {
    timeout: 5000,
  });
  expect(otherFrames.slice(beforeAccept).some(f => f.includes('crossfire.invitation'))).toBe(true);
  // Real hand consent in both seats, with a separately authenticated spectator.
  await hostBoard.ready();
  await guestBoard.ready();
  for (let step = 0; step < 10; step++) {
    if (hostBoard.view!.players.every(player => player.handCount > 0)) break;
    const driver = [hostBoard, guestBoard].find(board => board.view?.decision);
    if (!driver?.view?.decision) throw new Error('No setup choice');
    const decision = driver.view.decision;
    await driver.choose(
      decision.options.find(option => option.kind === 'mulligan' && !option.takeMulligan) ??
        decision.options[0]!,
    );
  }
  expect(hostBoard.view!.players.every(player => player.handCount > 0)).toBe(true);
  const hostReveal = page.getByRole('checkbox', { name: 'Reveal my hand', exact: true });
  const guestReveal = guestPage.getByRole('checkbox', { name: 'Reveal my hand', exact: true });
  const handCount = (board: BoardDriver, owner: string) =>
    board.view?.cards.filter(card => card.zone === 'hand' && card.owner === owner).length ?? 0;
  await expect(hostReveal).not.toBeChecked();
  await expect(guestReveal).not.toBeChecked();
  expect(handCount(guestBoard, 'p1')).toBe(0);
  await hostReveal.click();
  await expect(hostReveal).toBeChecked();
  await expect.poll(() => handCount(guestBoard, 'p1')).toBeGreaterThan(0);
  expect(handCount(hostBoard, 'p2')).toBe(0);
  await guestReveal.click();
  await expect(guestReveal).toBeChecked();
  await expect.poll(() => handCount(hostBoard, 'p2')).toBeGreaterThan(0);
  hostBoard.view = null;
  await page.reload();
  await hostBoard.ready();
  await expect(hostReveal).toBeChecked();
  await hostReveal.click();
  await expect(hostReveal).not.toBeChecked();
  await expect.poll(() => handCount(guestBoard, 'p1')).toBe(0);
  expect(handCount(hostBoard, 'p2')).toBeGreaterThan(0);
  await shot('hand-reveal-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(hostReveal).toBeVisible();
  const controlBox = (await hostReveal.boundingBox())!;
  expect(controlBox.x).toBeGreaterThanOrEqual(0);
  expect(controlBox.x + controlBox.width).toBeLessThanOrEqual(390);
  await hostReveal.click();
  await expect(hostReveal).toBeChecked();
  await expect.poll(() => handCount(guestBoard, 'p1')).toBeGreaterThan(0);
  await shot('hand-reveal-mobile');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(hostReveal).toBeVisible();
  const landscapeControl = (await hostReveal.boundingBox())!;
  expect(landscapeControl.y).toBeGreaterThanOrEqual(0);
  expect(landscapeControl.y + landscapeControl.height).toBeLessThanOrEqual(390);
  await shot('hand-reveal-landscape');
  await page.setViewportSize({ width: 1600, height: 1050 });
  const observerContext = await newContext();
  const observerCookie = (
    await serializeSignedCookie(cookieName, users[2]!.token, process.env.BETTER_AUTH_SECRET!)
  ).split(';')[0]!;
  await observerContext.addCookies([
    {
      name: cookieName,
      value: observerCookie.slice(observerCookie.indexOf('=') + 1),
      url: origin,
      httpOnly: true,
      secure: origin.startsWith('https:'),
      sameSite: 'Lax',
    },
  ]);
  const observerPage = await observerContext.newPage();
  const observerBoard = new BoardDriver(observerPage);
  await observerPage.goto(page.url());
  await observerBoard.ready();
  expect(handCount(observerBoard, 'p1')).toBeGreaterThan(0);
  expect(handCount(observerBoard, 'p2')).toBeGreaterThan(0);
  await expect(
    observerPage.getByRole('checkbox', { name: 'Reveal my hand', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel('Spectator joined', { exact: true })).toContainText(
    `${kai} joined as a spectator.`,
  );
  await expect(guestPage.getByLabel('Spectator joined', { exact: true })).toContainText(
    `${kai} joined as a spectator.`,
  );
  await shot('spectator-joined');
  await observerPage.reload();
  await expect(page.getByLabel('Spectator joined', { exact: true })).toHaveCount(1);
  await observerContext.close();
  const anonymous = await newContext();
  const anonPage = await anonymous.newPage();
  const lobbyId = new URL(page.url()).pathname.split('/').at(-1)!;
  const anonymousTicket = await anonPage.request.post(
    origin + '/api/crossfire/lobbies/' + lobbyId + '/tickets',
    { data: { role: 'spectator' }, headers: { Origin: origin } },
  );
  expect(anonymousTicket.status()).toBe(401);
  await anonymous.close();

  // Expire a hidden-leader invite in PostgreSQL while recipient tabs stay open.
  await page.goto(origin + '/crossfire?cfDeck=' + main);
  await settings.click();
  await page.getByRole('checkbox', { name: 'Show my leader before game', exact: true }).uncheck();
  await done.click();
  await page.getByRole('button', { name: `Select teammate ${guest!.displayName} ·` }).click();
  await page.getByRole('button', { name: `Invite ${guest!.displayName}`, exact: true }).click();
  await expect(
    otherTab.getByRole('dialog', { name: 'Crossfire invitation', exact: true }),
  ).toBeVisible({ timeout: 5000 });
  await expect(
    otherTab.getByRole('dialog', { name: 'Crossfire invitation', exact: true }).locator('img'),
  ).toHaveCount(2); // two theme logos, no leader/base
  await expect(otherTab.locator('.cf-invitation-matchup')).toHaveCount(0);
  const response = await otherTab.request.get(origin + '/api/crossfire/invitations');
  const hidden = (await response.json()).data.find(
    (i: { direction: string }) => i.direction === 'incoming',
  );
  expect(hidden).not.toHaveProperty('leaderId');
  expect(hidden).not.toHaveProperty('baseId');
  await shot('hidden-leader-invitation', otherTab);
  const beforeExpire = otherFrames.length;
  await sql`UPDATE play.lobbies SET expires_at = clock_timestamp() - interval '1 second' WHERE id = ${hidden.lobbyId}`;
  await expect(otherTab.getByLabel('1 Crossfire invitations', { exact: true })).toHaveCount(0, {
    timeout: 5000,
  });
  await expect(
    otherTab.getByRole('dialog', { name: 'Crossfire invitation', exact: true }),
  ).toHaveCount(0);
  expect(otherFrames.slice(beforeExpire).some(f => f.includes('crossfire.invitation'))).toBe(true);
  await expect(page.getByText('This invitation has expired.', { exact: true })).toBeVisible({
    timeout: 5000,
  });
  for (const frame of [...frames, ...otherFrames]) {
    expect(frame).not.toContain(main);
    expect(frame).not.toContain('battlefield-marine');
    expect(frame).not.toContain('ahsoka-tano');
    expect(frame).not.toContain('command-center');
  }
  // Existing direct links use the same deck picker, and a stale link cannot join.
  await otherTab.goto(origin + '/crossfire/' + hidden.lobbyId);
  await expect(otherTab.getByText('This invitation has expired.', { exact: true })).toBeVisible();

  // Close a legacy incompatible game from its stopped screen; the other account
  // must lose the running-game row through its account socket without reloading.
  await sql`UPDATE play.games SET versions = ${sql.json({ ...versions, engine: 'legacy-browser-fixture' })} WHERE id = ${gameId}`;
  await sql`DELETE FROM play.matches WHERE id = ${lobby.id}`;
  await otherTab.goto(origin + '/crossfire');
  const guestRunning = otherTab.locator('.cf-running-games');
  await expect(guestRunning.locator(`a[href="/crossfire/${lobby.id}"]`)).toBeVisible();
  await page.goto(origin + '/crossfire/' + lobby.id);
  await expect(
    page.getByText('This game uses an older Crossfire version and cannot be resumed.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator('.cf-header-phase')).toHaveText('Disconnected');
  await expect(page.getByRole('link', { name: 'Open replay' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconnect', exact: true })).toHaveCount(0);
  await shot('unavailable-game');
  await page.getByRole('button', { name: 'Leave game', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toContainText('no winner');
  await shot('close-game-confirmation');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('close-game-mobile');
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.getByRole('button', { name: 'Close game', exact: true }).click();
  await expect(page).toHaveURL(origin + '/crossfire');
  await expect(guestRunning.locator(`a[href="/crossfire/${lobby.id}"]`)).toHaveCount(0);
  await expect(page.getByText('Abandoned — incompatible version')).toBeVisible();
  await shot('closed-game-history');
  await page.goto(origin + '/crossfire/' + lobby.id);
  await expect(page.locator('.cf-header-phase')).toHaveText('Game closed');
  await expect(page.getByRole('link', { name: 'Open replay' })).toBeVisible();

  // The accepted BO3 remains on the guest board. Conceding just this game keeps
  // the match open; leaving during sideboarding then forfeits the match.
  const matchUrl = guestPage.url();
  await page.goto(matchUrl);
  await expect(page.locator('.cf-connection')).toHaveText('Connected');
  await page.getByRole('button', { name: 'Leave game', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Concede current game', exact: true }),
  ).toBeVisible();
  await shot('leave-match-options');
  await page.getByRole('button', { name: 'Concede current game', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your opponent won this game', exact: true }),
  ).toBeVisible();
  await expect(
    guestPage.getByRole('heading', { name: 'You won this game', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Go to sideboarding', exact: true })).toBeVisible({
    timeout: 45_000,
  });
  await page.getByRole('dialog').getByRole('button', { name: 'Leave game', exact: true }).click();
  await page.getByRole('button', { name: 'Forfeit entire match', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your opponent won the match', exact: true }),
  ).toBeVisible();
  await expect(
    guestPage.getByRole('heading', { name: 'You won the match', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('You forfeited the match. Your game history and replays are saved.', {
      exact: true,
    }),
  ).toBeVisible();
  await shot('forfeited-match');
  await page.getByRole('link', { name: 'Back to Crossfire', exact: true }).last().click();
  // Home rows offer the same exit without opening a board or connecting a game socket.
  const homeLobby = await service.create(
    { userId: host!.userId, sessionId: host!.sessionId },
    main,
    {
      allowSpectators: true,
      handsToPlayers: false,
      handsToSpectators: false,
    },
  );
  await service.join({ userId: guest!.userId, sessionId: guest!.sessionId }, homeLobby.id, rival, {
    allowSpectators: true,
    handsToPlayers: false,
    handsToSpectators: false,
  });
  await page.reload();
  await otherTab.reload();
  const homeRow = page
    .locator('.cf-running-games article')
    .filter({ has: page.locator(`a[href="/crossfire/${homeLobby.id}"]`) });
  await homeRow.getByRole('button', { name: 'Leave game', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Leave game', exact: true }).click();
  await expect(page.locator(`.cf-running-games a[href="/crossfire/${homeLobby.id}"]`)).toHaveCount(
    0,
  );
  await expect(
    otherTab.locator(`.cf-running-games a[href="/crossfire/${homeLobby.id}"]`),
  ).toHaveCount(0);
  const finishedRow = page
    .locator('.cf-recent-game-card')
    .filter({ has: page.getByLabel('Match score 0 to 1', { exact: true }) })
    .first();
  const score = finishedRow.getByLabel('Match score 0 to 1', { exact: true });
  await expect(score).toBeVisible();
  const scoreBox = (await score.boundingBox())!;
  const firstLeader = (await finishedRow.locator('.leader-base-artwork').first().boundingBox())!;
  expect(scoreBox.x + scoreBox.width).toBeLessThan(firstLeader.x);
  await shot('finished-games');
  await sql`UPDATE session SET expires_at = now() - interval '1 second' WHERE id = ${guest!.sessionId}`;
  const rejectedCode = await otherTab.evaluate(
    () =>
      new Promise<number>(resolve => {
        const url = new URL('/api/ws/events', location.origin);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(url);
        ws.onclose = event => resolve(event.code);
        setTimeout(() => {
          ws.close();
          resolve(-1);
        }, 5000);
      }),
  );
  expect(rejectedCode).toBe(4401);
  await guestContext.close();
  expect(errors).toEqual([]);
  const gallery = captured.map(name => [name, name.replaceAll('-', ' ')]);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Crossfire · Play desk screenshots</title>
    <style>body{background:#0b1119;color:#eef6f6;font:15px system-ui;padding:24px;max-width:1400px;margin:auto}a{color:#7adbd1}nav{display:flex;flex-wrap:wrap;gap:16px}section{padding:16px;border:1px solid #2b3945;border-radius:12px;margin:24px 0}h2{font-size:17px}img{display:block;max-width:100%;height:auto;margin:auto;border-radius:7px}.mobile img{max-width:min(100%,390px)}</style>
    <h1>Crossfire · Play desk</h1><p>The real local SWUBASE page with synthetic decks and activity.</p><p><a href="/crossfire">Open Crossfire</a></p>
    <nav>${gallery.map(([name, title]) => `<a href="#${name}">${title}</a>`).join('')}</nav>
    ${gallery.map(([name, title]) => `<section id="${name}" class="${name!.includes('mobile') ? 'mobile' : 'desktop'}"><h2>${title}</h2><a href="${name}.png" target="_blank"><img src="${name}.png" alt="${title}" loading="lazy"></a></section>`).join('')}</html>`;
  await writeFile(`${screenshots}/index.html`, html);
  // Development-only directory outside public/; never included in production builds.
  const served = `frontend/${screenshots}`;
  await mkdir(served, { recursive: true });
  await copyFile(`${screenshots}/index.html`, `${served}/index.html`);
  await Promise.all(
    gallery.map(([name]) => copyFile(`${screenshots}/${name}.png`, `${served}/${name}.png`)),
  );
  console.log(
    'Crossfire home: deck selection, invitations, responsive layouts, default settings, independent hand reveal, authenticated spectator notices and match exits passed.',
  );
} catch (error) {
  await shot('failure');
  console.error((await page.locator('body').innerText()).slice(-2000));
  throw error;
} finally {
  await browser.close();
  const lobbies =
    await sql`SELECT id, game_id FROM play.lobbies WHERE creator_user_id = ANY(${users.map(u => u.userId)})`;
  await sql`DELETE FROM play.lobbies WHERE id = ANY(${lobbies.map(l => l.id)})`;
  await sql`DELETE FROM play.games WHERE id = ANY(${lobbies.flatMap(l => (l.game_id ? [l.game_id] : []))})`;
  await sql`DELETE FROM deck_card WHERE deck_id = ANY(${decks})`;
  await sql`DELETE FROM deck_information WHERE deck_id = ANY(${decks})`;
  await sql`DELETE FROM deck WHERE id = ANY(${decks})`;
  await sql`DELETE FROM team WHERE id = ${teamId}`;
  await sql`DELETE FROM session WHERE user_id = ANY(${users.map(u => u.userId)})`;
  await sql`DELETE FROM "user" WHERE id = ANY(${users.map(u => u.userId)})`;
  await sql.end();
}
