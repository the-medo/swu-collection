import { testTeamReplay } from './team-replay-browser.ts';
import { testShortGame } from './short-game-browser.ts';
import { testArchive } from './archive.ts';
import { gzipSync } from 'node:zlib';
import { testDeckPicker } from './picker-browser.ts';
import { db } from '../../server/db';
import { chromium, expect } from 'playwright/test';
import { getCookies } from 'better-auth/cookies';
import { serializeSignedCookie } from 'better-call';
import postgres from 'postgres';
import { gamePackets } from './game.ts';
import { resolve } from 'node:path';

const origin = process.env.BETTER_AUTH_URL!;
const url = new URL(process.env.DATABASE_URL!);
const app = new URL(origin);
if (
  process.env.COMPANION_BROWSER_TEST !== '1' ||
  url.hostname !== '127.0.0.1' ||
  !url.pathname.startsWith('/swubase_') ||
  !(['localhost', '127.0.0.1'].includes(app.hostname) || app.hostname.endsWith('.ts.net'))
)
  throw Error('Use an isolated development worktree with COMPANION_BROWSER_TEST=1.');
const directory = resolve('extension/dist');
const manifest = await Bun.file(directory + '/manifest.json').json();
expect(manifest.host_permissions).toEqual([app.protocol + '//' + app.hostname + '/*']);
const sql = postgres(url.href, { max: 1 });
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--disable-extensions-except=' + directory, '--load-extension=' + directory],
  viewport: { width: 1360, height: 940 },
});
context.setDefaultTimeout(15000);
context.on('response', response => {
  if (response.url().includes('karabast-recordings') && response.request().method() === 'POST')
    console.log('Upload response', response.status());
});
const avatarUrl = 'https://images.swubase.com/avatars/companion-test.webp';
const ids = ['recorder-' + crypto.randomUUID(), 'other-' + crypto.randomUUID()];
const gameId = crypto.randomUUID(),
  lobbyId = crypto.randomUUID();
const played = crypto.randomUUID(),
  duplicate = crypto.randomUUID();
const api = origin + '/api/karabast-recordings';
async function login(user: string, browserContext = context) {
  const token = crypto.randomUUID();
  await sql`insert into "user" (id,name,display_name,email,email_verified,currency,role,created_at,updated_at)
    values (${user},'Replay tester',${user},${user + '@invalid.local'},true,'USD','user',now(),now())`;
  if (user === ids[0]) await sql`update "user" set image=${avatarUrl} where id=${user}`;
  await sql`insert into session (id,token,user_id,expires_at,created_at,updated_at)
    values (${crypto.randomUUID()},${token},${user},now()+interval '1 hour',now(),now())`;
  const name = getCookies({
    baseURL: origin,
    advanced: { cookiePrefix: process.env.BETTER_AUTH_COOKIE_PREFIX },
  }).sessionToken.name;
  const signed = (await serializeSignedCookie(name, token, process.env.BETTER_AUTH_SECRET!)).split(
    ';',
  )[0]!;
  await browserContext.addCookies([
    {
      name,
      value: signed.slice(signed.indexOf('=') + 1),
      url: origin,
      httpOnly: true,
      secure: app.protocol === 'https:',
      sameSite: 'Lax',
    },
  ]);
}
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const popup = await context.newPage();
  const popupUrl = new URL('popup.html', worker.url()).href;
  await popup.setViewportSize({ width: 376, height: 600 });
  await popup.route(avatarUrl, route =>
    route.fulfill({ path: 'extension/dist/icon-128.png', contentType: 'image/png' }),
  );
  await popup.goto(popupUrl);
  await expect(popup.locator('#connect')).toHaveText('Sign in to SWUBASE');
  await expect(popup.locator('#account')).toHaveText('Welcome!');
  await expect(popup.locator('#avatar')).toBeHidden();
  await expect(popup.locator('#handle')).toBeHidden();
  await popup.locator('#home img').evaluate(img => (img as HTMLImageElement).decode());
  await expect(popup.locator('#home img')).toBeVisible();
  await expect(popup.locator('nav')).toBeHidden();
  await expect(popup.locator('#action')).toBeHidden();
  await popup.locator('summary').click();
  await expect(popup.locator('details p').first()).toContainText('private');
  await expect(popup.locator('#policy')).toHaveAttribute(
    'href',
    new URL('guide.html#privacy', worker.url()).href,
  );
  await popup.locator('body').screenshot({ path: '.swubase/popup-check-anonymous.png' });
  const [policy] = await Promise.all([
    context.waitForEvent('page'),
    popup.locator('#policy').click(),
  ]);
  await expect(policy.locator('article #privacy h2')).toBeInViewport({ timeout: 30000 });
  await expect(policy.locator('article #contact')).toContainText('info@swubase.com');
  await policy.goto(origin + '/privacy');
  await expect(policy.getByRole('heading', { name: /Privacy policy/i }).first()).toBeVisible({
    timeout: 30000,
  });
  await expect(policy.locator('a[href="/extension"]')).toHaveCount(0);
  await policy.locator('a[href="/companion#privacy"]').click();
  await expect(policy.locator('article #privacy h2')).toBeInViewport({ timeout: 30000 });
  for (const section of ['contact', 'help', 'privacy']) {
    await policy.goto(origin + '/companion#' + section);
    await policy.reload();
    await expect(policy.locator('article #' + section + ' h2')).toBeInViewport({ timeout: 15000 });
    await expect(policy.locator('a[href="/extension"]')).toHaveCount(0);
  }
  expect(
    (
      await context.request.get(origin + '/api/admin/companion/recordings', {
        headers: { 'X-Requested-With': 'swubase' },
      })
    ).status(),
  ).toBe(401);
  await policy.goto(origin + '/companion');
  await expect(
    policy.getByRole('button', { name: 'Sign in to SWUBase', exact: true }),
  ).toBeVisible();
  await expect(policy.getByRole('button', { name: 'Preview Choose a deck' })).toBeVisible();
  expect((await context.request.get(api + '/overview')).status()).toBe(401);
  // A fresh cache entry simulates the next ZIP without modifying the running server.
  const releaseKey = 'release:' + origin;
  await worker.evaluate(
    async key =>
      chrome.storage.local.set({
        [key]: { checkedAt: Date.now(), release: { version: '99.0.0', bytes: 1000 } },
      }),
    releaseKey,
  );
  await popup.reload();
  await expect(popup.locator('#update-link')).toHaveText(/99.0.0/);
  await expect(popup.locator('#update-link')).toHaveAttribute('href', origin + '/extension#update');
  const [updates] = await Promise.all([
    context.waitForEvent('page'),
    popup.locator('#update-link').click(),
  ]);
  await expect(updates.getByText(/replace the files in the original folder/)).toBeVisible({
    timeout: 30000,
  });
  await updates.close();
  await popup.locator('#dismiss-update').click();
  await expect
    .poll(() =>
      worker.evaluate(
        async key => (await chrome.storage.local.get(key))[key],
        'dismissed-release:' + origin,
      ),
    )
    .toBe('99.0.0');
  await popup.reload();
  await expect(popup.locator('#account')).toHaveText('Welcome!');
  await expect(popup.locator('#update')).toBeHidden();
  await worker.evaluate(async key => chrome.storage.local.remove(key), releaseKey);
  await policy.goto(origin + '/extension');
  await expect(policy.locator('meta[name=robots]').first()).toHaveAttribute('content', /noindex/);
  const download = policy.getByRole('link', { name: 'Download ZIP' });
  await expect(download).toBeVisible();
  await policy.reload();
  await expect(download).toBeVisible();
  const downloadResponse = await context.request.get(
    new URL((await download.getAttribute('href'))!, origin).href,
  );
  expect(downloadResponse.status()).toBe(200);
  expect(downloadResponse.headers()['content-type']).toContain('application/zip');
  expect(downloadResponse.headers()['x-robots-tag']).toContain('noindex');
  const filename = 'swubase-companion-' + manifest.version + '.zip';
  expect(downloadResponse.headers()['content-disposition']).toBe(
    'attachment; filename="' + filename + '"',
  );
  expect(
    (await downloadResponse.body()).equals(
      await Bun.file('.swubase/chrome-store/' + filename).bytes(),
    ),
  ).toBe(true);
  await policy.close();
  expect((await context.request.get(api + '/account')).status()).toBe(401);
  expect((await context.request.get(api + '/decks')).status()).toBe(401);
  expect((await context.request.post(api + '/result', { data: {} })).status()).toBe(401);
  await login(ids[0]);
  expect((await context.request.post(api + '/result', { data: {} })).status()).toBe(403);
  await testDeckPicker(context, sql, ids[0], api);
  // First authenticated Karabast visit sets both defaults without a popup open.
  expect(await worker.evaluate(async () => (await chrome.storage.local.get('owner')).owner)).toBe(
    ids[0],
  );
  // A player without a team keeps Karabast's original public games.
  expect(await worker.evaluate(() => chrome.storage.local.getKeys())).not.toContain(
    'team:' + ids[0],
  );
  await popup.reload();
  await expect(popup.locator('#account')).toHaveText('Replay tester');
  await expect(popup.locator('#team')).toBeHidden();
  await expect(popup.locator('#handle')).toHaveText('@' + ids[0]);
  await expect(popup.locator('#avatar')).toBeVisible();
  await expect(popup.locator('#avatar img')).toHaveAttribute('src', avatarUrl);
  await popup.locator('#avatar img').evaluate(img => (img as HTMLImageElement).decode());
  await expect(popup.locator('#decks')).toHaveAttribute('href', origin + '/decks/your');
  await expect(popup.locator('#history')).toHaveAttribute('href', origin + '/statistics/history');
  await expect(popup.locator('#stats')).toHaveAttribute('href', origin + '/statistics/decks');
  const toggle = popup.getByRole('switch', { name: 'Automatic game recording' });
  const results = popup.getByRole('switch', { name: 'Save game results' });
  await expect(toggle).toBeChecked();
  await expect(results).toBeChecked();
  await popup.screenshot({ path: '.swubase/recording-default.png' });
  await toggle.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect(results).toBeChecked();
  // Losing network access must not change the setting or its display.
  await worker.evaluate(endpoint => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (String(input) === endpoint) {
        globalThis.fetch = original;
        return new Response(null, { status: 503 });
      }
      return original(input, init);
    };
  }, api + '/account');
  await popup.reload();
  await expect(popup.locator('#state')).toContainText('Couldn’t check');
  await expect(toggle).not.toBeChecked();
  await expect(results).toBeChecked();
  await results.click();
  await expect(results).not.toBeChecked();
  await popup.reload();
  await expect(popup.locator('#account')).toHaveText('Replay tester');
  await expect(toggle).not.toBeChecked();
  await expect(results).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  // Losing access to IndexedDB cannot prevent a confirmed recording opt-out.
  await worker.evaluate(() => {
    const proto = IDBObjectStore.prototype;
    const getAllKeys = proto.getAllKeys,
      remove = proto.delete;
    proto.getAllKeys = function () {
      proto.getAllKeys = getAllKeys;
      throw new Error('Queue unavailable');
    };
    proto.delete = function () {
      proto.delete = remove;
      throw new Error('Cannot delete');
    };
  });
  await toggle.click();
  await popup.locator('#discard').click();
  await expect(toggle).not.toBeChecked();
  await expect(popup.locator('#state')).toContainText('Pending local deletion');
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(
    await worker.evaluate(async () =>
      (await chrome.storage.local.getKeys()).some(k => k.includes(':cleanup:')),
    ),
  ).toBe(false);
  let page = await context.newPage();
  const packets = gamePackets(gameId, lobbyId, 2);
  // No external game, login, or Karabast server is used.
  await page.route('https://karabast.net/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>body{background:#152136;color:white;font:16px sans-serif}.MuiDrawer-paper{float:right;display:flex;flex-direction:column;width:238px} [role=tabpanel]{width:820px;margin:40px 50px}</style>
    <div class="MuiDrawer-paper"><div><button aria-label="game menu">Game menu</button></div><div><input placeholder="Chat"></div></div>
    <header><h1>Preferences</h1></header>
    <section role="tabpanel" hidden id="vertical-tabpanel-0">
      <div><h3>Actions</h3><div><button>Concede Game</button></div><div><button>Return Home</button></div><div><button>Request Rematch</button></div><div><button>Convert to Best of 3</button></div><div><button>Report Bug</button></div><div><button>Report opponent</button></div></div>
      <div><h3>Thanks for playing</h3><a href="#">Discord</a></div>
    </section>`,
    }),
  );
  await page.route('https://karabast.net/ws/**', route =>
    route.fulfill({ contentType: 'text/plain', body: packets[0] }),
  );
  let finish: () => void;
  await page.routeWebSocket('wss://karabast.net/**', socket => {
    socket.onMessage(() => {
      finish = () => socket.send(packets.at(-1)!);
      for (const packet of packets.slice(1, -1)) {
        socket.send(packet);
        socket.send(packet);
      }
    });
  });
  await sql`insert into deck(id,user_id,name,format,leader_card_id_1,base_card_id,public)
      values(${played},${ids[0]},'Recording fixture',1,'sabine-wren--galvanized-revolutionary','energy-conversion-lab',0)`;
  await sql`insert into deck_card(deck_id,card_id,quantity,board) values
      (${played},'battlefield-marine',2,1),(${played},'overwhelming-barrage',1,1),(${played},'vanquish',2,2)`;
  const form = await Bun.build({
    entrypoints: ['frontend/tests/karabast-deck-form.tsx'],
    target: 'browser',
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  await page.route('https://karabast.net/', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<main></main><script src="/form.js"></script>',
    }),
  );
  const script = await form.outputs[0].text();
  await page.route('https://karabast.net/form.js', route =>
    route.fulfill({ contentType: 'text/javascript', body: script }),
  );
  await page.goto('https://karabast.net/');
  await expect(page.locator('[data-swubase-picker]')).toBeVisible();
  await page.getByText('Join queue').click();
  await page.keyboard.type('Recording fixture');
  await page.keyboard.press('Enter');
  await expect(page.locator('input[type=text]')).toHaveValue(/Recording fixture/);
  expect(await sql`select id from deck_version where deck_id=${played}`).toHaveLength(0);
  await page.goto('https://karabast.net/GameBoard');
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await popup.reload();
  await expect(popup.locator('#state')).toContainText('Results and card stats');
  await expect(results).toBeChecked();
  const onlyId = crypto.randomUUID();
  const resultPackets = gamePackets(onlyId, crypto.randomUUID(), 6);
  await page.routeWebSocket('wss://karabast.net/ws/?EIO=4&summary=true', socket => {
    socket.onMessage(() => {
      for (const packet of resultPackets) socket.send(packet);
    });
  });
  // Network loss during a manual result retry must keep both switches
  // accurate and leave the queue usable.
  await worker.evaluate(endpoint => {
    const original = globalThis.fetch;
    let attempts = 0;
    globalThis.fetch = async (input, init) => {
      if (String(input) === endpoint && init?.method === 'POST') {
        if (++attempts === 2) globalThis.fetch = original;
        throw new TypeError('Simulated network loss');
      }
      return original(input, init);
    };
  }, api + '/result');
  await page.evaluate(() => {
    const ws = new WebSocket('wss://karabast.net/ws/?EIO=4&summary=true');
    ws.onopen = () => ws.send('play');
  });
  const resultChat = page.frameLocator('iframe[title="SWUBASE recording"]');
  await expect(resultChat.locator('.status')).toHaveText('Upload pending');
  await popup.reload();
  await popup.locator('#retry').click();
  await expect(popup.locator('#retry')).toBeEnabled();
  await expect(results).toBeChecked();
  await expect(toggle).not.toBeChecked();
  const resultResponse = context.waitForEvent('response', r => r.url() === api + '/result');
  await popup.locator('#retry').click();
  const sent = await resultResponse;
  expect(sent.status()).toBe(200);
  const only = sent.request().postDataJSON();
  expect(only).toMatchObject({
    gameId: onlyId,
    cardMetrics: { '4317911650': { drawn: 2, played: 1, resourced: 1 } },
    roundNumber: 6,
    outcome: 'win',
    selection: { deckId: played },
  });
  expect(JSON.stringify(only)).not.toMatch(
    /frames|note|actions|hand|bookmarks|resources|secret|private-card/,
  );
  await expect(resultChat.locator('.status')).toHaveText('Result saved');
  await expect(resultChat.getByLabel('Private game note')).toBeHidden();
  await expect(resultChat.getByRole('link')).toHaveCount(0);
  const postResult = (data: unknown, user = ids[0]) =>
    context.request.post(api + '/result', { headers: { 'X-Swubase-Account': user }, data });
  expect((await postResult(only)).status()).toBe(200);
  expect((await postResult(only, ids[1])).status()).toBe(403);
  expect((await postResult({ ...only, frames: [] })).status()).toBe(400);
  expect((await postResult({ ...only, roundNumber: 1 })).status()).toBe(422);
  expect((await postResult({ ...only, lobbyId: crypto.randomUUID() })).status()).toBe(409);
  expect(
    await sql`select g.deck_id, g.is_winner, g.card_metrics, r.result_id from game_result g
    left join karabast_recording r on g.id=r.result_id
    where g.user_id=${ids[0]} and g.game_id=${onlyId}`,
  ).toMatchObject([
    {
      deck_id: played,
      is_winner: true,
      card_metrics: { 'battlefield-marine': { drawn: 2, played: 1, resourced: 1 } },
      result_id: null,
    },
  ]);
  const overview = (user: string) =>
    context.request.get(api + '/overview', { headers: { 'X-Swubase-Account': user } });
  expect((await overview(ids[1])).status()).toBe(403);
  expect((await (await overview(ids[0])).json()).data).toMatchObject({
    decks: [{ id: played, name: 'Recording fixture' }],
    replays: [],
  });
  await sql`delete from game_result where user_id=${ids[0]} and game_id=${onlyId}`;
  await results.click();
  await expect(results).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.reload();
  // A transient outage saves the result while the private replay stays
  // queued. A permanent rejection on retry keeps that one result.
  const backupId = crypto.randomUUID();
  await worker.evaluate(endpoint => {
    const original = globalThis.fetch;
    const failures = [503, 413];
    globalThis.fetch = async (input, init) => {
      if (String(input) === endpoint && init?.method === 'POST') {
        const status = failures.shift();
        if (!failures.length) globalThis.fetch = original;
        return new Response(null, { status });
      }
      return original(input, init);
    };
  }, api);
  let correct: () => void;
  await page.routeWebSocket('wss://karabast.net/ws/?EIO=4&backup=true', socket => {
    socket.onMessage(() => {
      const fixture = gamePackets(backupId, crypto.randomUUID(), 3);
      for (const packet of fixture) socket.send(packet);
      correct = () => {
        const resume = JSON.parse(fixture[2]!.slice(2));
        resume[1].roundNumber = 4;
        socket.send('42' + JSON.stringify(resume));
        const gameOver = JSON.parse(fixture[3]!.slice(2));
        gameOver[1].winners = ['Other person'];
        delete gameOver[1].roundNumber;
        socket.send('42' + JSON.stringify(gameOver));
      };
    });
  });
  await page.evaluate(() => {
    const ws = new WebSocket('wss://karabast.net/ws/?EIO=4&backup=true');
    ws.onopen = () => ws.send('play');
  });
  await expect(resultChat.locator('.status')).toContainText('Result saved · Replay pending');
  await popup.reload();
  await popup.locator('#retry').click();
  await expect(resultChat.locator('.status')).toContainText('Result saved');
  await expect(popup.locator('#retry')).toBeHidden();
  const corrected = context.waitForEvent('response', r => r.url() === api + '/result');
  correct!();
  expect((await corrected).request().postDataJSON()).toMatchObject({
    outcome: 'loss',
    roundNumber: 4,
    cardMetrics: null,
  });
  expect(
    await sql`delete from game_result where user_id=${ids[0]} and game_id=${backupId} returning deck_id, is_winner, card_metrics`,
  ).toEqual([expect.objectContaining({ deck_id: played, is_winner: false, card_metrics: {} })]);
  console.log('Recording defaults, results-only mode and replay upload fallback passed');
  // Clear the completed fixture through the real opt-out flow. A reload
  // alone must preserve the game's session.
  await results.click();
  await expect(results).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.reload();
  const skipped = await testShortGame(page, popup, api);
  const chat = page.frameLocator('iframe[title="SWUBASE recording"]');
  await page.evaluate(
    () =>
      new Promise<void>((done, fail) => {
        const poll = new XMLHttpRequest();
        poll.open('GET', '/ws/?EIO=4&transport=polling');
        poll.onload = () => done();
        poll.onerror = fail;
        poll.send();
      }),
  );
  await page.evaluate(() => {
    const socket = new WebSocket('wss://karabast.net/ws/?EIO=4&transport=websocket');
    socket.onopen = () => socket.send('start');
  });
  await expect
    .poll(
      async () => {
        await popup.reload();
        await popup.locator('#action').waitFor();
        return popup.locator('#state').textContent();
      },
      { timeout: 10000 },
    )
    .toBe('Recording this game…');
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('swubase:board', { detail: '{broken' }));
  });
  await popup.reload();
  await expect(popup.locator('#state')).toHaveText('Recording this game…');
  await expect(popup.locator('#deck')).toHaveAttribute('href', origin + '/decks/' + played);
  await expect(popup.locator('#deckName')).toHaveText('Recording fixture');
  await toggle.click();
  await expect(popup.locator('#confirm')).toBeVisible();
  await popup.locator('#cancel').click();
  await expect(toggle).toBeChecked();
  await expect(chat.locator('.status')).toContainText('Recording');
  const badge = () =>
    worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return chrome.action.getBadgeText({ tabId: tab.id });
    });
  await page.bringToFront();
  expect(await badge()).toBe('REC');
  await expect(chat.getByLabel('Private game note')).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Save note' })).toHaveCount(0);
  await chat.getByLabel('Private game note').pressSequentially('Review the opening');
  await expect(chat.locator('.note-status')).toHaveText('Saved locally');
  await page.locator('iframe[title="SWUBASE recording"]').evaluate((frame: HTMLIFrameElement) => {
    frame.src = frame.src;
  });
  await expect(chat.getByLabel('Private game note')).toHaveValue('Review the opening');
  await chat.getByRole('button', { name: 'Bookmark position' }).click();
  await expect(chat.getByRole('button', { name: 'Bookmark position' })).toContainText('Bookmarked');
  await expect(page.getByPlaceholder('Chat')).toHaveValue('');
  await expect(page.locator('iframe[title="SWUBASE game summary"]')).toHaveCount(0);
  const modal = page.locator('[role=tabpanel]');
  const summary = page.frameLocator('[role=tabpanel] iframe[title="SWUBASE game summary"]');
  await modal.evaluate(node => node.removeAttribute('hidden'));
  await expect(page.locator('.swb-result')).toHaveText('In progress');
  await expect(summary.getByLabel('Private game note')).toHaveValue('Review the opening');
  await summary.getByLabel('Private game note').fill('');
  await expect(chat.getByLabel('Private game note')).toHaveValue('');
  await summary.getByLabel('Private game note').fill('Review the opening');
  await expect(chat.getByLabel('Private game note')).toHaveValue('Review the opening');
  await expect(chat.getByRole('button', { name: 'Bookmark position' })).toBeDisabled();
  await modal.evaluate(node => node.setAttribute('hidden', ''));
  await expect(page.locator('iframe[title="SWUBASE game summary"]')).toHaveCount(0);
  await expect(page.locator('.swb-face')).toHaveCount(0);
  // A full IndexedDB must still allow an immediate upload and session retry.
  await worker.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      IDBObjectStore.prototype.put = put;
      throw new DOMException('No space', 'QuotaExceededError');
    };
  });
  // Simulate session expiry at the terminal position, then retry with the dialog open.
  const cookies = await context.cookies(origin);
  await context.clearCookies();
  const rejected = context.waitForEvent(
    'response',
    r => r.url() === api && r.request().method() === 'POST',
  );
  finish!();
  expect((await rejected).status()).toBe(401);
  await context.addCookies(cookies);
  await popup.reload();
  await expect(popup.locator('#state')).toContainText('Retry before closing Chrome');
  await modal.evaluate(node => {
    node.querySelector('button')!.textContent = 'Requeue';
    node.removeAttribute('hidden');
  });
  await expect(page.locator('.swb-main button')).toHaveText('Requeue');
  await expect(page.locator('.swb-result')).toContainText('Victory');
  await expect(page.locator('.swb-main button')).toBeEnabled();
  await expect(page.locator('.swb-face')).not.toContainText('Review the opening');
  await expect(summary.getByLabel('Private game note')).toHaveValue('Review the opening');
  await expect(summary.getByRole('button', { name: 'Bookmark position' })).toHaveCount(0);
  await expect(summary.locator('.status')).toContainText('Upload pending');
  const dialogNote = summary.getByLabel('Private game note');
  await dialogNote.fill('Review during retry');
  await expect(chat.getByLabel('Private game note')).toHaveValue('Review during retry');
  await expect(summary.locator('.note-status')).toHaveText('Saved locally');
  expect(await badge()).toBe('');
  // A subsequent release should still appear despite an earlier dismissal.
  // A pending upload must stay actionable alongside the notice.
  await worker.evaluate(
    async key =>
      chrome.storage.local.set({
        [key]: { checkedAt: Date.now(), release: { version: '99.0.1', bytes: 1000 } },
      }),
    releaseKey,
  );
  await popup.reload();
  await expect(popup.locator('#update-link')).toHaveText(/99.0.1/);
  await expect(popup.locator('#update')).toContainText('wait for uploads');
  await worker.evaluate(async key => chrome.storage.local.remove(key), releaseKey);
  await expect(popup.locator('#retry')).toBeVisible();
  await expect(popup.locator('#state')).toContainText('Upload pending');
  await toggle.click();
  await expect(popup.locator('#confirm')).toBeVisible();
  await popup.locator('#cancel').click();
  await popup.locator('#retry').click();
  await expect(popup.locator('#state')).toHaveText('Game and replay saved.');
  await expect(popup.locator('#retry')).toBeHidden();
  await expect(summary.locator('.outcome')).toContainText('Victory');
  await expect(summary.locator('.tracker')).toContainText('1W');
  await expect(summary.locator('.status')).toHaveText('Replay saved');
  await expect(summary.getByRole('link', { name: 'Watch replay' })).toBeVisible();
  await page.screenshot({ path: '.swubase/game-companion.png' });
  // A late Bo3 conversion may need another upload. Even if that upload
  // fails, the note editor must keep writing to the already saved game.
  await context.clearCookies();
  const update = context.waitForEvent(
    'response',
    r => r.url() === api && r.request().method() === 'POST',
  );
  await page.evaluate(lobbyId => {
    const score = {
      kind: 'score',
      lobbyId,
      gameNumber: 2,
      match: {
        bestOf: 3,
        wins: 1,
        losses: 0,
        status: 'complete',
        outcome: 'win',
        reason: 'forfeit',
      },
    };
    window.dispatchEvent(new CustomEvent('swubase:board', { detail: JSON.stringify(score) }));
  }, lobbyId);
  expect((await update).status()).toBe(401);
  await context.addCookies(cookies);
  await expect(summary.locator('.status')).toContainText('Update pending');
  await expect(summary.locator('.outcome')).toContainText('Set 1–0');
  await expect(page.locator('.swb-score b')).toHaveText(['1', '0']);
  await expect(summary.getByRole('link', { name: 'Watch replay' })).toBeVisible();
  await expect(dialogNote).toHaveValue('Review during retry');
  await dialogNote.focus();
  await expect(summary.locator('.note-status')).toHaveText('Saved');
  await context.clearCookies();
  await dialogNote.fill('Keep this edit');
  await expect(summary.locator('.note-status')).toHaveText('Unsaved');
  await expect(dialogNote).toHaveValue('Keep this edit');
  await context.addCookies(cookies);
  await summary.getByRole('button', { name: 'Retry note' }).click();
  await expect(chat.getByLabel('Private game note')).toHaveValue('Keep this edit');
  await expect(summary.locator('.note-status')).toHaveText('Saved');
  await dialogNote.fill('  Check the opening  ');
  await modal.evaluate(node => node.setAttribute('hidden', ''));
  await expect(chat.getByLabel('Private game note')).toHaveValue('  Check the opening  ');
  await page.close();
  // Simulate Chrome losing every session key on restart. The only remaining
  // copy of the pending score correction must be in the owner's IndexedDB.
  const alarm = 'retry-completed-games';
  await worker.evaluate(async other => {
    await chrome.storage.session.clear();
    await chrome.storage.local.set({ owner: other });
  }, ids[1]);
  await popup.reload();
  await expect(popup.locator('#state')).toContainText('paused');
  await expect(popup.locator('#retry')).toBeHidden();
  await worker.evaluate(async owner => chrome.storage.local.set({ owner }), ids[0]);
  await popup.reload();
  await expect(popup.locator('#retry')).toBeVisible();
  await toggle.click();
  await expect(popup.locator('#confirm')).toBeVisible();
  await popup.locator('#cancel').click();
  const recovered = context.waitForEvent(
    'response',
    r => r.url() === api && r.request().method() === 'POST',
  );
  expect(await worker.evaluate(name => chrome.alarms.get(name), alarm)).toBeTruthy();
  await worker.evaluate(name => chrome.alarms.create(name, { when: Date.now() + 200 }), alarm);
  expect((await recovered).ok()).toBe(true);
  await expect
    .poll(() => worker.evaluate(async () => (await chrome.storage.session.get('message')).message))
    .toBe('Game and replay saved.');
  await popup.reload();
  await expect(popup.locator('#state')).toHaveText('Game and replay saved.');
  await expect(popup.locator('#retry')).toBeHidden();
  await expect(popup.locator('#tracker')).toContainText('1W');
  await expect(popup.locator('#deck')).toBeVisible();
  expect(
    await popup.evaluate(
      () => document.body.scrollWidth <= 376 && document.body.scrollHeight <= 600,
    ),
  ).toBe(true);
  await popup.locator('body').screenshot({ path: '.swubase/popup-check-saved.png' });
  const latest = await popup.locator('#latest').getAttribute('href');
  expect(latest?.startsWith(origin + '/crossfire/karabast/')).toBe(true);
  const id = latest!.split('/').at(-1)!;
  const response = await context.request.get(api + '/' + id);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  const { data } = await response.json();
  const [sizes] =
    await sql`select raw_bytes,uploaded_bytes,stored_bytes,positions,stats_version from karabast_recording where result_id=${id}`;
  expect(sizes.uploaded_bytes).toBeLessThan(sizes.raw_bytes);
  expect(sizes.stored_bytes).toBeGreaterThan(0);
  expect(sizes.positions).toBe(3);
  expect(sizes.stats_version).toBeGreaterThan(0);
  console.log('Recording measured', sizes);
  const statsUrl = api + '/decks/' + played + '/statistics';
  const recorded = async (query = '') =>
    (await (await context.request.get(statsUrl + query)).json()).data;
  const measured = await recorded();
  expect(measured.games).toBe(1);
  expect(
    measured.cards.find((c: { cardId: string }) => c.cardId === 'battlefield-marine'),
  ).toMatchObject({ drawn: 2, resourced: 1, played: 1, damage: 30, firstPlayed: 1, attacks: 1 });
  expect(measured.rounds).toMatchObject([
    { round: 1, games: 1, resources: 1, opponentHp: 30 },
    { round: 2, games: 1, resources: 1, opponentHp: 0 },
  ]);
  expect((await recorded('?stage=post')).games).toBe(0);
  expect((await recorded('?period=set&stage=pre')).games).toBe(1);
  expect((await recorded('?versionId=' + crypto.randomUUID())).games).toBe(0);
  expect((await context.request.get(statsUrl + '?period=bad')).status()).toBe(400);
  const sendEncoded = (body: Buffer, encoding = 'gzip') =>
    context.request.post(api, {
      headers: {
        'X-Swubase-Account': ids[0],
        'Content-Type': 'application/json',
        'Content-Encoding': encoding,
      },
      data: body,
    });
  expect((await sendEncoded(Buffer.from('invalid'))).status()).toBe(400);
  expect((await sendEncoded(gzipSync(Buffer.alloc(6 * 1024 * 1024 + 1)))).status()).toBe(413);
  expect((await sendEncoded(Buffer.from('invalid'), 'br')).status()).toBe(415);
  expect(data.frames.length).toBe(3);
  expect(data.version).toBe(2);
  expect(data.note).toBe('Check the opening');
  expect(data.match).toMatchObject({ bestOf: 3, reason: 'forfeit' });
  expect(data.bookmarks).toMatchObject([{ sequence: data.frames[1].sequence }]);
  expect(data.selection).toEqual({ deckId: played, deckVersionId: expect.any(String) });
  expect(data.deck.sideboard).toMatchObject([{ code: 'SOR_078', count: 2 }]);
  expect(data.mulligan.decision).toBe('keep');
  expect(data.frames[2].actions.map((a: { type: string }) => a.type)).toEqual(['attack', 'damage']);
  expect(Date.parse(data.frames[2].at)).toBeGreaterThan(Date.parse(data.frames[0].at));
  expect(JSON.stringify(data)).not.toMatch(/secret|private|Test player|Other person/);
  const { cardIds, ...recording } = data;
  expect(cardIds['4317911650']).toBe('battlefield-marine');
  const upload = (body: unknown) =>
    context.request.post(api, { headers: { 'X-Swubase-Account': ids[0] }, data: body as object });
  const tooShort = structuredClone(recording);
  tooShort.gameId = crypto.randomUUID();
  tooShort.frames.at(-1).round = 1;
  expect((await upload(tooShort)).status()).toBe(422);
  expect(await sql`select id from game_result where game_id=${tooShort.gameId}`).toHaveLength(0);
  expect((await upload({ ...recording, chat: 'private' })).status()).toBe(400);
  expect(
    (await upload({ ...recording, bookmarks: [{ sequence: 999, label: 'missing' }] })).status(),
  ).toBe(400);
  expect((await upload({ ...recording, note: 'x'.repeat(2001) })).status()).toBe(400);
  expect((await upload({ ...recording, note: 'Earlier text' })).status()).toBe(200);
  expect((await upload({ ...recording, lobbyId: crypto.randomUUID() })).status()).toBe(409);
  expect(
    (
      await upload({
        ...recording,
        partial: true,
        bookmarks: [],
        frames: [recording.frames.at(-1)],
      })
    ).status(),
  ).toBe(200);
  // A matching but different deck cannot acquire version history through a rejected request.
  await sql`insert into deck(id,user_id,name,format,leader_card_id_1,base_card_id,public)
      values(${duplicate},${ids[0]},'Conflict fixture',1,'sabine-wren--galvanized-revolutionary','energy-conversion-lab',0)`;
  await sql`insert into deck_card(deck_id,card_id,quantity,board) select ${duplicate},card_id,quantity,board from deck_card where deck_id=${played}`;
  const attempt = { ...recording, selection: { deckId: duplicate, deckVersionId: null } };
  expect((await upload({ ...attempt, lobbyId: crypto.randomUUID() })).status()).toBe(409);
  expect((await upload({ ...attempt, partial: true })).status()).toBe(200);
  expect(await sql`select id from deck_version where deck_id=${duplicate}`).toHaveLength(0);
  // Editing the parent during the set must not move game two to another version.
  await sql`update deck_card set quantity=3 where deck_id=${played} and card_id='battlefield-marine'`;
  // Open the immutable snapshot using the real deck page and a fresh,
  // fully intercepted Karabast tab. No deck ID appears in the destination URL.
  const versionId = data.selection.deckVersionId;
  const headers = { 'X-Swubase-Account': ids[0] };
  const versions = await context.request.get(api + '/decks/' + played + '/versions', { headers });
  expect((await versions.json()).data).toMatchObject([{ id: versionId }]);
  await context.route('https://karabast.net/**', route =>
    route.fulfill(
      route.request().url().endsWith('/form.js')
        ? { contentType: 'text/javascript', body: script }
        : { contentType: 'text/html', body: '<main></main><script src="/form.js"></script>' },
    ),
  );
  const detail = await context.newPage();
  await detail.addLocatorHandler(
    detail.getByRole('button', { name: 'Dismiss', exact: true }),
    async locator => {
      await locator.click();
    },
  );
  await detail.goto(origin + '/decks/' + versionId);
  const play = detail.getByRole('button', { name: 'Play on Karabast' });
  await expect(play).toBeVisible({ timeout: 60000 });
  const [launched] = await Promise.all([context.waitForEvent('page'), play.click()]);
  await launched.waitForURL('https://karabast.net/');
  const field = launched.locator('input[type=text]');
  await expect(field).toHaveValue(new RegExp(versionId));
  expect(JSON.parse(await field.inputValue()).deck).toContainEqual({ id: 'SOR_095', count: 2 });
  await expect(launched.locator('output')).toBeEmpty();
  await launched.reload();
  await expect(field).toHaveValue(new RegExp(versionId));
  const cdp = await context.newCDPSession(launched);
  async function focus(name: string) {
    const find = async () =>
      (await cdp.send('Accessibility.getFullAXTree')).nodes.find(
        n =>
          n.name?.value === name &&
          (n.role?.value === 'button' || n.role?.value === 'combobox') &&
          !n.properties?.some(p => p.name === 'disabled' && p.value?.value),
      );
    await expect.poll(async () => !!(await find()), { message: name }).toBe(true);
    await cdp.send('DOM.focus', { backendNodeId: (await find())!.backendDOMNodeId! });
  }
  async function choose(key: string) {
    await focus('Change deck');
    await launched.keyboard.press('Enter');
    await focus('Deck version');
    await launched.keyboard.press(key);
    await focus('Select deck');
    await launched.keyboard.press('Enter');
  }
  await choose('Home');
  await expect(field).toHaveValue(new RegExp(played));
  expect(JSON.parse(await field.inputValue()).deck).toContainEqual({ id: 'SOR_095', count: 3 });
  await choose('End');
  await expect(field).toHaveValue(new RegExp(versionId));
  // The target may take a long time to sign in. Never silently fill a
  // different deck on timeout. A reload should return to normal behavior.
  await launched.bringToFront();
  const key = await worker.evaluate(
    async ({ owner, id }) => {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const key = 'launch:' + tabs[0]!.id;
      await chrome.storage.session.set({ [key]: { owner, id, expires: Date.now() - 1 } });
      return key;
    },
    { owner: ids[0], id: played },
  );
  await launched.reload();
  await focus('Choose a deck');
  await expect(field).toHaveCount(0);
  expect(await worker.evaluate(async key => chrome.storage.session.get(key), key)).toEqual({});
  await launched.reload();
  await expect(field).toHaveValue(new RegExp(versionId));
  await cdp.detach();
  await launched.close();
  await detail.close();
  console.log('Deck detail launch and switching between current and saved lists passed');
  const g2 = crypto.randomUUID();
  const gameTwo = {
    ...recording,
    gameId: g2,
    gameNumber: 2,
    match: { ...recording.match, bestOf: 3, wins: 2 },
    deck: { ...recording.deck, main: recording.deck.sideboard, sideboard: recording.deck.main },
    sideboarding: { in: recording.deck.sideboard, out: recording.deck.main },
  };
  const next = await upload(gameTwo);
  expect(next.status()).toBe(200);
  const saved = (await next.json()).data;
  expect(saved.selection).toEqual(data.selection);
  const second = await (await context.request.get(api + '/' + saved.id)).json();
  expect(second.data.selection).toEqual(data.selection);
  expect(second.data.sideboarding.in).toEqual(recording.deck.sideboard);
  expect((await recorded()).games).toBe(2);
  expect(
    (await recorded('?stage=post')).cards.find((c: { cardId: string }) => c.cardId === 'vanquish')
      .boardedIn,
  ).toBe(2);
  await sql`update karabast_recording set played_at='2020-01-01' where result_id=${saved.id}`;
  expect((await recorded()).games).toBe(1);
  expect((await recorded('?period=all')).games).toBe(2);
  const params = new URLSearchParams({
    start: new Date(Date.now() - 3600000).toISOString(),
    end: new Date(Date.now() + 3600000).toISOString(),
    deckId: played,
  });
  const tracker = await context.request.get(api + '/tracker?' + params, { headers });
  expect((await tracker.json()).data).toMatchObject({ today: { wins: 1 }, deck: { wins: 2 } });
  await testArchive(sql, ids[0], saved.id, async () => {
    expect((await upload(gameTwo)).status()).toBe(200);
  });
  // A subsequent game using edited contents must get a stable saved version.
  const edited = structuredClone(recording);
  edited.gameId = edited.seriesId = crypto.randomUUID();
  edited.selection.deckVersionId = null;
  edited.deck.main.find((c: { code: string }) => c.code === 'SOR_095').count = 3;
  const modified = await upload(edited);
  expect(modified.status()).toBe(200);
  const bound = (await modified.json()).data;
  expect(bound.selection.deckVersionId).not.toBe(data.selection.deckVersionId);
  expect(
    await sql`select id from deck_version where id=${bound.selection.deckVersionId} and saved_at is not null`,
  ).toHaveLength(1);
  await sql`update deck_card set quantity=1 where deck_id=${played} and card_id='battlefield-marine'`;
  const retry = await upload({ ...edited, selection: bound.selection });
  expect((await retry.json()).data.selection).toEqual(bound.selection);
  const stale = await upload({ ...edited, selection: data.selection });
  expect((await stale.json()).data.selection).toBeNull();
  const [unlinked] =
    await sql`select deck_id,deck_version_id from game_result where id=${bound.id}`;
  expect(unlinked).toMatchObject({ deck_id: null, deck_version_id: null });
  await sql`delete from game_result where id=${bound.id} and user_id=${ids[0]}`;
  const preserved = await (await context.request.get(api + '/' + id)).json();
  expect(preserved.data.frames).toHaveLength(3);
  expect(preserved.data.partial).toBe(false);
  expect(preserved.data.note).toBe('Check the opening');
  const stats = await (await context.request.get(origin + '/api/game-results')).json();
  expect(stats.length).toBe(1);
  expect(stats[0].otherData.karabastReplay).toMatchObject({ bookmarkCount: 1, hasNote: true });
  expect(JSON.stringify(stats)).not.toContain('Check the opening');
  expect(stats[0]).toMatchObject({ ...data.selection, hasMulligan: false, hasInitiative: true });
  expect(await sql`select id from deck_version where deck_id=${played}`).toHaveLength(3);
  expect(stats[0].otherData.karabastReplay.match.outcome).toBe('win');
  expect(stats[0].cardMetrics['battlefield-marine'].played).toBe(1);
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addLocatorHandler(
    page.getByRole('button', { name: 'Dismiss', exact: true }),
    async () => {
      await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    },
  );
  const recent = await overview(ids[0]);
  expect(recent.headers()['cache-control']).toContain('no-store');
  const activity = (await recent.json()).data;
  expect(activity).toMatchObject({ decks: [{ id: played }], replays: [{ id, winner: true }] });
  expect(JSON.stringify(activity)).not.toMatch(/frames|bookmark|note|Check the opening/i);
  const images = 'https://images.swubase.com/cards/**';
  await page.route(images, route =>
    route.fulfill({ path: 'extension/dist/icon-128.png', contentType: 'image/png' }),
  );
  await page.goto(origin + '/companion');
  await expect(
    page.getByRole('heading', { name: 'Your decks, your team, on Karabast' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Karabast' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Recording fixture/ })).toHaveAttribute(
    'href',
    '/decks/' + played,
  );
  await expect(
    page.getByRole('link', { name: /Recording fixture/ }).locator('img'),
  ).toHaveAttribute('src', /^https:\/\/images\.swubase\.com\/cards\/.+/);
  await page.unroute(images);
  await expect(page.getByRole('region', { name: 'Teammates' })).toContainText('Join a team');
  const watch = page.getByRole('link', { name: /Watch replay/ });
  await expect(watch).toHaveAttribute('href', '/crossfire/karabast/' + id);
  await page.screenshot({ path: '.swubase/companion-installed.png' });
  await watch.click();
  await expect(page.getByTestId('karabast-replay')).toBeVisible();
  await page.goto(origin + '/statistics/decks?sDeckId=' + played + '&sSubpage=card-stats');
  await expect(page.getByText('Card data for 1 of 1 game')).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('Recording fixture', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Include Companion estimates/ })).toHaveCount(0);
  const panel = page.getByRole('region', { name: 'Private recording statistics' });
  await panel
    .getByRole('button', { name: 'Karabast recording statistics' })
    .click({ timeout: 30000 });
  await expect(panel.getByText('Battlefield Marine', { exact: false })).toBeVisible();
  await panel
    .getByRole('radio', { name: 'Rounds' })
    .or(panel.getByRole('button', { name: 'Rounds' }))
    .click();
  await expect(panel.getByText('Opp. HP')).toBeVisible();
  await panel.getByText('Current set', { exact: true }).click();
  await expect(panel.getByText('1 recorded game', { exact: false })).toBeVisible();
  await panel.screenshot({ path: '.swubase/recording-stats.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByText('Round', { exact: true })).toBeVisible();
  await panel.screenshot({ path: '.swubase/recording-stats-mobile.png' });
  await page.setViewportSize({ width: 1360, height: 940 });
  await page.goto(origin + '/statistics/history');
  const link = page.locator('a[href*="/crossfire/karabast/"]').first();
  await expect(link).toBeVisible({ timeout: 30000 });
  await link.click();
  await expect(page.getByTestId('karabast-replay')).toBeVisible();
  await page.getByLabel('Recorded timing').check();
  await expect(page.getByLabel('Elapsed time')).toHaveText('0:00');
  await expect(page.getByLabel('Base health')).toContainText('You 30');
  await expect(page.locator('[data-hand-card]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Private note' }).click();
  await expect(page.getByText('Check the opening')).toBeVisible();
  await page.getByRole('button', { name: 'Private note' }).click();
  await page.getByLabel('Jump to bookmark').selectOption('1');
  await expect(page.getByLabel('Replay position')).toHaveValue('1');
  await expect(page.locator('[data-card-handle="marine"]')).toHaveAttribute('data-zone', 'ground');
  await page
    .locator('[data-card-handle="marine"] img')
    .first()
    .evaluate(el => (el as HTMLImageElement).decode())
    .catch(() => {});
  await page.screenshot({ path: '.swubase/replay.png' });
  await page.getByRole('button', { name: 'Go to end' }).click();
  await expect(page.getByText('You won', { exact: false }).first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId('karabast-replay')).toBeVisible();
  await page
    .locator('[data-hand-card] img')
    .first()
    .evaluate(el => (el as HTMLImageElement).decode());
  await page.screenshot({ path: '.swubase/replay-mobile.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(errors).toEqual([]);
  const memberBrowser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const member = 'member-' + crypto.randomUUID();
  ids.push(member);
  try {
    const memberContext = await memberBrowser.newContext();
    await login(member, memberContext);
    await testTeamReplay(memberContext, sql, origin, ids[0], member, played, id, context);
  } finally {
    await memberBrowser.close();
  }
  // Simulate the calculated round rows of a 0.10.0 concession. Replays
  // remain readable, but even a setup-only game contributes no totals.
  const totals = async () =>
    (await (await context.request.get(api + '/tracker?' + params, { headers })).json()).data;
  const empty = { wins: 0, losses: 0, draws: 0 };
  expect(stats[0].otherData.roundNumber).toBe(2);
  await sql`update game_result set other_data=other_data - 'roundNumber' where id=${id}`;
  expect((await totals()).today.wins).toBe(1);
  await sql`delete from karabast_round_stat where result_id=${id} and round >= 2`;
  expect(await totals()).toEqual({ today: empty, deck: empty });
  expect((await recorded('?period=all')).games).toBe(0);
  await sql`delete from karabast_round_stat where result_id=${id}`;
  expect(await totals()).toEqual({ today: empty, deck: empty });
  expect((await context.request.get(api + '/' + id)).status()).toBe(200);
  // The linked account plays a SWUBASE deck. Exercise actual integration
  // processing before and after the matching recording, including a retry.
  const { processKarabastGame } = await import(
    '../../server/lib/game-results/processKarabastGame.ts'
  );
  const another = crypto.randomUUID();
  const linked = (
    key: string,
    roundNumber: number,
    lobby = lobbyId,
    deckId: string | null = played,
  ) =>
    processKarabastGame({
      id: crypto.randomUUID(),
      integrationId: 1,
      gameId: key,
      lobbyId: lobby,
      userId1: ids[0],
      userId2: null,
      createdAt: new Date().toISOString(),
      data: {
        format: 'premier',
        sequenceNumber: key === gameId ? 1 : 2,
        roundNumber,
        players: [
          {
            data: {
              leader: '4841169874',
              base: '8327910265',
              deck: { id: deckId },
              isWinner: false,
            },
            cardMetrics: { '4317911650': { drawn: 5 } },
          },
          { data: { leader: '8660874785', base: '1055085019', isWinner: true } },
        ],
      },
    });
  // A native report triggered by the opponent can lack our deck ID.
  for (const nativeFirst of [true, false]) {
    const extra = crypto.randomUUID();
    const lobby = crypto.randomUUID();
    if (nativeFirst) await linked(extra, 3, lobby, null);
    expect(
      (
        await postResult({
          ...only,
          gameId: extra,
          seriesId: extra,
          lobbyId: lobby,
          selection: data.selection,
        })
      ).status(),
    ).toBe(200);
    if (!nativeFirst) await linked(extra, 3, lobby, null);
    expect(
      await sql`select deck_id, deck_version_id, is_winner, card_metrics from game_result where user_id=${ids[0]} and game_id=${extra}`,
    ).toMatchObject([
      {
        deck_id: played,
        deck_version_id: data.selection.deckVersionId,
        is_winner: false,
        card_metrics: { 'battlefield-marine': { drawn: 5 } },
      },
    ]);
    await sql`delete from game_result where user_id=${ids[0]} and game_id=${extra}`;
  }
  // Deliberately disagree with the browser's round 2. Karabast wins in either order.
  const fromBrowser = { ...only, gameId, lobbyId, selection: data.selection };
  expect((await postResult(fromBrowser)).status()).toBe(200);
  await linked(gameId, 3);
  expect((await postResult(fromBrowser)).status()).toBe(200);
  await linked(another, 3);
  await linked(another, 3);
  expect((await upload({ ...recording, gameId: another, seriesId: another })).status()).toBe(200);
  expect((await upload(recording)).status()).toBe(200);
  const refreshed = await (await context.request.get(origin + '/api/game-results')).json();
  expect(refreshed.length).toBe(2);
  for (const row of refreshed) {
    expect(row.deckId).toBe(played);
    expect(row.isWinner).toBe(false);
    expect(row.otherData.roundNumber).toBe(3);
    expect(row.cardMetrics['battlefield-marine'].drawn).toBe(5);
    expect(row.otherData.karabastReplay).toBeTruthy();
  }
  const twoLosses = { wins: 0, losses: 2, draws: 0 };
  expect(await totals()).toEqual({ today: twoLosses, deck: twoLosses });
  expect((await recorded('?period=all')).games).toBe(2);
  // Even if Karabast sends the excluded game separately, its explicit
  // round takes precedence and no browser recording is needed to filter it.
  await linked(skipped.gameId, 1, skipped.lobbyId);
  expect(await totals()).toEqual({ today: twoLosses, deck: twoLosses });
  expect((await recorded('?period=all')).games).toBe(2);
  await sql`delete from game_result where user_id=${ids[0]} and game_id=${skipped.gameId}`;
  console.log('Round-one exclusion, tracker totals and linked results in both orders passed');
  // Revoking the session must stop access even when the browser still holds the cookie.
  await sql`delete from session where user_id=${ids[0]}`;
  for (const suffix of [
    '/account',
    '/decks',
    '/decks/page?folder=all',
    '/tracker',
    '/tournaments',
    '/decks/' + played + '/statistics',
    '/' + id,
  ]) {
    const denied = await context.request.get(api + suffix, { headers });
    expect(denied.status(), suffix).toBe(401);
    expect(denied.headers()['cache-control']).toContain('no-store');
  }
  expect((await upload(recording)).status()).toBe(401);
  expect(
    (
      await context.request.put(api + '/' + id + '/note', { headers, data: { note: 'Denied' } })
    ).status(),
  ).toBe(401);
  expect((await context.request.get(origin + '/api/game-results')).status()).toBe(401);
  await popup.reload();
  await expect(popup.locator('#latest')).toBeHidden();
  await expect(popup.locator('#deck')).toBeHidden();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(results).toBeChecked();
  console.log('Anonymous download, non-admin features and session revocation passed');
  await login(ids[1]);
  expect((await recorded('?period=all')).games).toBe(0);
  expect((await context.request.get(api + '/tracker?' + params, { headers })).status()).toBe(403);
  const theirs = { 'X-Swubase-Account': ids[1] };
  expect(
    (
      await context.request.get(api + '/decks/' + versionId + '/summary', { headers: theirs })
    ).status(),
  ).toBe(404);
  expect(
    (await context.request.get(api + '/decks/' + versionId, { headers: theirs })).status(),
  ).toBe(404);
  expect(
    (
      await (
        await context.request.get(api + '/decks/' + played + '/versions', { headers: theirs })
      ).json()
    ).data,
  ).toEqual([]);
  expect((await upload(recording)).status()).toBe(403);
  expect((await context.request.get(api + '/' + id)).status()).toBe(404);
  expect(
    (
      await context.request.put(api + '/' + id + '/note', {
        headers: { 'X-Swubase-Account': ids[1] },
        data: { note: 'Not yours' },
      })
    ).status(),
  ).toBe(404);
  await popup.reload();
  await expect(popup.locator('#state')).toContainText('paused');
  await expect(popup.locator('#latest')).toBeHidden();
  await expect(popup.locator('#deck')).toBeHidden();
  await expect(popup.locator('#avatar')).toHaveText('RT');
  await expect(popup.locator('#avatar img')).toHaveCount(0);
  await expect(popup.locator('#retry')).toBeHidden();
  await page.reload();
  await expect(page.getByText('This recording is unavailable to your account.')).toBeVisible();
  console.log('Companion browser smoke passed');
} finally {
  await context.close();
  await sql`delete from deck_card where deck_id in (${played},${duplicate})`;
  await sql`delete from deck where id in (${played},${duplicate})`;
  await sql`delete from "user" where id in ${sql(ids)}`;
  await sql.end();
  await db.$client.end();
}
