import { chromium, expect, type BrowserContext } from 'playwright/test';
import { getCookies } from 'better-auth/cookies';
import { serializeSignedCookie } from 'better-call';
import postgres from 'postgres';
import { resolve } from 'node:path';
import { announce, cancel } from '../../server/lib/karabast-recordings/deploymentGate.ts';
import { gamePackets } from './game.ts';

const origin = process.env.BETTER_AUTH_URL!;
const dbUrl = new URL(process.env.DATABASE_URL!);
const app = new URL(origin);
if (
  process.env.COMPANION_BROWSER_TEST !== '1' ||
  dbUrl.hostname !== '127.0.0.1' ||
  !dbUrl.pathname.startsWith('/swubase_') ||
  !(['localhost', '127.0.0.1'].includes(app.hostname) || app.hostname.endsWith('.ts.net'))
)
  throw Error('Use an isolated development worktree.');
const directory = resolve('extension/dist');
const manifest = await Bun.file(directory + '/manifest.json').json();
expect(manifest.host_permissions).toEqual([app.protocol + '//' + app.hostname + '/*']);
const sql = postgres(dbUrl.href, { max: 1 });
const contexts: BrowserContext[] = [];
const team = crypto.randomUUID(),
  otherTeam = crypto.randomUUID(),
  deck = crypto.randomUUID(),
  lobbyId = crypto.randomUUID();
const users = ['RebelPilot', 'MiraSol', 'Jett'].map(name => name + team.slice(0, 5));
const api = origin + '/api/karabast-recordings/teams';
const admin = origin + '/api/admin/companion';
const adminHeaders = { 'X-Requested-With': 'swubase' };
let testDeadline: number | undefined;
const script = await Bun.build({
  entrypoints: ['frontend/tests/karabast-deck-form.tsx'],
  target: 'browser',
  format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
});
if (!script.success) throw new AggregateError(script.logs);
const form = await script.outputs[0].text();
async function player(id: string) {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--disable-extensions-except=' + directory, '--load-extension=' + directory],
    viewport: { width: 1920, height: 1080 },
  });
  contexts.push(context);
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  // Observe real worker traffic without collecting tickets, frames or lobby IDs.
  await worker.evaluate(endpoint => {
    const probe = {
      connections: 0,
      pushes: 0,
      posts: 0,
      pongs: 0,
      retired: 0,
      blocked: false,
      socket: null as WebSocket | null,
    };
    Object.assign(globalThis, { teamProbe: probe });
    globalThis.fetch = new Proxy(fetch, {
      apply(target, self, args) {
        if (String(args[0]) === endpoint && args[1]?.method === 'POST') probe.posts++;
        return Reflect.apply(target, self, args);
      },
    });
    globalThis.WebSocket = new Proxy(WebSocket, {
      construct(target, args) {
        if (new URL(String(args[0])).pathname !== '/api/ws/companion')
          return Reflect.construct(target, args);
        if (probe.blocked) throw Error('WebSocket unavailable');
        const socket = (probe.socket = new target(String(args[0])));
        socket.addEventListener('close', e => {
          if (e.code === 4409) probe.retired++;
        });
        socket.addEventListener('message', e => {
          const event = JSON.parse(e.data);
          if (event.type === 'team.connected') probe.connections++;
          if (event.type === 'team.changed') probe.pushes++;
          if (event.type === 'team.pong') probe.pongs++;
        });
        return socket;
      },
    });
  }, api);
  const transport = () =>
    worker.evaluate(() => {
      const { connections, pushes, posts, pongs, retired } = (globalThis as any).teamProbe;
      return { connections, pushes, posts, pongs, retired };
    });
  const blockSocket = (blocked: boolean) =>
    worker.evaluate(value => {
      const probe = (globalThis as any).teamProbe;
      probe.blocked = value;
      if (value) {
        // The worker observes a broken transport. Simulate a missing close
        // frame so the server still has the old socket when HTTP takes over.
        Object.defineProperty(probe.socket, 'close', { value: () => {} });
        probe.socket.dispatchEvent(new Event('error'));
      }
    }, blocked);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 376, height: 600 });
  const token = crypto.randomUUID();
  await sql`insert into session (id,token,user_id,expires_at,created_at,updated_at)
 values (${crypto.randomUUID()},${token},${id},now()+interval '1 hour',now(),now())`;
  const name = getCookies({
    baseURL: origin,
    advanced: { cookiePrefix: process.env.BETTER_AUTH_COOKIE_PREFIX },
  }).sessionToken.name;
  const signed = (await serializeSignedCookie(name, token, process.env.BETTER_AUTH_SECRET!)).split(
    ';',
  )[0]!;
  await context.addCookies([
    {
      name,
      value: signed.slice(signed.indexOf('=') + 1),
      url: origin,
      httpOnly: true,
      secure: app.protocol === 'https:',
      sameSite: 'Lax',
    },
  ]);
  const headers = { 'X-Swubase-Account': id };
  expect((await context.request.get(api, { headers })).status()).toBe(200);
  expect(
    (await context.request.get(api, { headers: { 'X-Swubase-Account': 'other' } })).status(),
  ).toBe(403);
  expect((await context.request.post(api, { headers, data: { teamId: team } })).status()).toBe(400);
  expect(
    (
      await context.request.post(api, {
        headers,
        data: {
          teamId: crypto.randomUUID(),
          client: crypto.randomUUID(),
          activity: { state: 'offline' },
        },
      })
    ).status(),
  ).toBe(403);
  // A page on the web cannot obtain an extension ticket. Even an extension
  // must use the current account and a team that account belongs to.
  const ticketUrl = api + '/socket';
  const extensionOrigin = worker.url().split('/').slice(0, 3).join('/');
  const data = { teamId: team, client: crypto.randomUUID() };
  for (const [requestHeaders, scope] of [
    [{ ...headers, Origin: origin }, data],
    [
      { ...headers, Origin: extensionOrigin },
      { ...data, teamId: otherTeam },
    ],
    [{ 'X-Swubase-Account': 'other', Origin: extensionOrigin }, data],
  ] as const) {
    expect(
      (await context.request.post(ticketUrl, { headers: requestHeaders, data: scope })).status(),
    ).toBe(403);
  }
  if (id === users[0])
    await worker.evaluate(
      async ({ id, deck }) => {
        await chrome.storage.local.set({
          ['picker:' + id]: { lastUsed: deck, autoLoad: true },
          ['picker-notice:' + id]: true,
        });
      },
      { id, deck },
    );
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const tree = async () => (await cdp.send('Accessibility.getFullAXTree')).nodes;
  const find = async (name: string) =>
    (await tree()).find(
      n =>
        n.role?.value === 'button' &&
        n.name?.value === name &&
        !n.properties?.some(p => p.name === 'disabled' && p.value.value),
    );
  async function press(name: string) {
    await expect
      .poll(async () => !!(await find(name)), { timeout: 22000, message: name })
      .toBe(true);
    await cdp.send('DOM.focus', { backendNodeId: (await find(name))!.backendDOMNodeId! });
    await page.keyboard.press('Enter');
  }
  async function see(text: string) {
    await expect
      .poll(async () => (await tree()).some(n => String(n.name?.value).includes(text)), {
        timeout: 15000,
        message: text,
      })
      .toBe(true);
  }
  const home =
    '<div style="width:604px;height:828px;overflow:auto"><div><h2>Public Games</h2><h3>Available Lobbies</h3><hr><p>No lobbies.</p><div><h3>Games in Progress</h3><h3>11</h3></div><button>Spectate</button></div></div><main></main><script src="/form.js"></script>';
  const game =
    '<div role="dialog"><button onclick="location.href=\'/\'">Return Home</button></div>';
  let packet = '';
  await page.route('**/*', async r => {
    const url = new URL(r.request().url());
    if (url.hostname !== 'karabast.net') return r.abort();
    if (url.pathname === '/ws/') return r.fulfill({ contentType: 'text/plain', body: packet });
    if (url.pathname === '/form.js')
      return r.fulfill({ contentType: 'text/javascript', body: form });
    return r.fulfill({
      contentType: 'text/html',
      body:
        '<body style="display:flex;background:#111827;color:white">' +
        (url.pathname === '/'
          ? home
          : url.pathname === '/GameBoard'
            ? game
            : '<h2>Private Lobby</h2>') +
        '</body>',
    });
  });
  async function emit(data: string) {
    packet = data;
    await page.evaluate(
      () =>
        new Promise<void>(resolve => {
          const x = new XMLHttpRequest();
          x.open('GET', '/ws/?EIO=4&transport=polling');
          x.onload = () => resolve();
          x.send();
        }),
    );
  }
  // The first Karabast visit must discover membership before the popup ever opens.
  if (id === users[0]) {
    await page.goto('https://karabast.net/?tabs');
    await see('Nova Squadron');
    await expect(page.getByText('Public Games')).toBeHidden();
  }
  await popup.goto(new URL('popup.html', worker.url()).href);
  const show = popup.getByRole('switch', { name: 'Show online teammates' });
  const online = popup.getByRole('switch', { name: 'Appear online' });
  const details = popup.getByRole('switch', { name: 'Share match details' });
  const spectate = popup.getByRole('switch', { name: 'Let teammates spectate' });
  for (const toggle of [show, online, details, spectate]) await expect(toggle).toBeChecked();
  // A fresh profile records by default. Exercise team play with both saves disabled.
  await expect(popup.locator('#action')).toBeChecked();
  await popup.locator('#results').click();
  await expect(popup.locator('#results')).not.toBeChecked();
  await expect(popup.locator('#action')).not.toBeChecked();
  return {
    id,
    page,
    context,
    popup,
    press,
    see,
    emit,
    online,
    show,
    details,
    worker,
    transport,
    blockSocket,
    spectate,
    find,
  };
}
try {
  for (const id of users)
    await sql`insert into "user" (id,name,display_name,email,email_verified,currency,role,created_at,updated_at)
 values (${id},${id},${id},${id + '@invalid.local'},true,'USD',${id === users[0] ? 'admin' : 'user'},now(),now())`;
  await sql`insert into team(id,name) values(${team},'Nova Squadron')`;
  for (const id of users) await sql`insert into team_member(team_id,user_id) values(${team},${id})`;
  await sql`insert into deck(id,user_id,name,format,leader_card_id_1,base_card_id,public)
 values(${deck},${users[0]},'Sabine Rush',1,'sabine-wren--galvanized-revolutionary','energy-conversion-lab',0)`;
  await sql`insert into deck_card(deck_id,card_id,quantity,board) values(${deck},'battlefield-marine',3,1)`;
  const h = await player(users[0]),
    g = await player(users[1]);
  expect((await g.context.request.get(admin, { headers: adminHeaders })).status()).toBe(403);
  const health = admin + '/recordings';
  expect((await g.context.request.get(health, { headers: adminHeaders })).status()).toBe(403);
  expect((await h.context.request.get(health)).status()).toBe(403);
  expect(
    (await h.context.request.get(health + '?period=bad', { headers: adminHeaders })).status(),
  ).toBe(400);
  const aggregate = await h.context.request.get(health + '?period=7d', { headers: adminHeaders });
  expect(aggregate.status()).toBe(200);
  expect(aggregate.headers()['cache-control']).toContain('no-store');
  const report = (await aggregate.json()).data;
  expect(typeof report.recordings).toBe('number');
  expect(Object.values(report).every(v => v === null || typeof v === 'number')).toBe(true);
  await h.press('Games in progress');
  await expect(h.page.getByText('Spectate')).toBeVisible();
  await expect(h.page.getByText('Available Lobbies')).toBeHidden();
  await h.press('Back to teammates');
  await expect(h.page.locator('input[type=text]').first()).toHaveValue(/Sabine Rush/);
  await g.page.goto('https://karabast.net/GameBoard');
  await g.page.waitForTimeout(1000);
  const packets = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 6);
  const state = JSON.parse(packets[0].slice(2))[1];
  state.gameFormat = 'premier';
  state.gameOngoing = true;
  state.settings = { allowSpectators: true };
  state.spectateLink = 'https://karabast.net/spectate?lobbyId=' + state.id;
  state.winHistory = {
    gamesToWinMode: 'bestOfThree',
    currentGameNumber: 1,
    winsPerPlayer: { home: 0, away: 0 },
  };
  const lobby = () => '42' + JSON.stringify(['lobbystate', state]);
  await g.emit(lobby() + '\x1e' + packets[1]);
  await h.see('Bo3 · G1');
  const watch = 'Spectate ' + users[1];
  // Spectating starts on. Opting out removes the link without hiding details.
  await h.see(watch);
  await g.spectate.click();
  await expect.poll(async () => !!(await h.find(watch)), { timeout: 10000 }).toBe(false);
  await g.details.click();
  await g.spectate.click();
  await h.online.click();
  await h.see('You appear offline');
  await h.press(watch);
  await h.page.waitForURL(state.spectateLink, { timeout: 10000 });
  // Karabast owns viewer authentication. Its spectator feed must never
  // be treated as another player sharing the same match.
  await h.online.click();
  await h.page.goto('https://karabast.net/GameBoard?spectator=true');
  await h.page.waitForTimeout(1000);
  await h.page.evaluate(() => {
    window.addEventListener('swubase:activity', () => (document.body.dataset.player = 'yes'));
  });
  await h.emit(lobby() + '\x1e' + packets[1]);
  expect(await h.page.locator('body').getAttribute('data-player')).toBeNull();
  await h.page.goto('https://karabast.net/?tabs');
  await h.see(watch);
  await g.details.click();
  await h.see('Bo3 · G1');
  // Exercise an actual dashboard start, pushes to both players and an HTTP
  // fallback command. Avoid changing an already announced maintenance window.
  expect((await h.context.request.get(admin)).status()).toBe(403);
  const getStatus = async () =>
    (await (await h.context.request.get(admin, { headers: adminHeaders })).json()).data;
  expect((await getStatus()).maintenance).toBeNull();
  const dashboard = await h.context.newPage();
  await dashboard.goto(origin + '/admin?page=companion');
  const start = dashboard.getByRole('button', { name: 'Start 3-minute countdown' });
  await expect(start).toBeVisible({ timeout: 30000 });
  const panel = dashboard.getByRole('region', { name: 'Recording health' });
  await expect(panel.getByText('Replay storage · all time')).toBeVisible();
  await dashboard.route('**/companion/recordings?period=7d', route =>
    route.fulfill({
      json: {
        data: {
          ...report,
          recordings: 825,
          partial: 33,
          partial_percent: 4,
          avg_positions: 230,
          position_samples: 825,
          avg_stored_bytes: 42000,
          p95_stored_bytes: 87000,
          storage_samples: 825,
          upload_compression_ratio: 8.5,
          measured: 809,
          local_count: 6000,
          local_bytes: 300000000,
          archived: 24000,
          archived_bytes: 1200000000,
          pending_rebuilds: 23,
          pending_deletes: 4,
          recording_retries: 1,
        },
      },
    }),
  );
  await panel.getByRole('button', { name: '7 days' }).click();
  await expect(panel.getByRole('button', { name: '7 days' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(panel.getByText('33 partial · 4%')).toBeVisible();
  await expect(panel.getByText(/1[.,]5 GB measured/)).toBeVisible();
  await expect(panel.getByText(/8[.,]5×/)).toBeVisible();
  await dashboard.screenshot({ path: '.swubase/recording-health.png', fullPage: true });
  await dashboard.unroute('**/companion/recordings?period=7d');
  await dashboard.route('**/companion/recordings?*', route =>
    route.fulfill({ status: 503, json: { message: 'unavailable' } }),
  );
  await panel.getByRole('button', { name: 'Refresh recording health' }).click();
  await expect(panel.getByRole('alert')).toContainText('Showing the last successful report.');
  await expect(panel.getByText('33 partial · 4%')).toBeVisible();
  await expect(start).toBeEnabled();
  await dashboard.unroute('**/companion/recordings?*');
  await panel.getByRole('button', { name: 'Refresh recording health' }).click();
  await expect(panel.getByRole('alert')).toBeHidden();
  await panel.getByRole('button', { name: 'All time' }).click();
  await expect(panel.getByText('Worker queues · all time')).toBeVisible();
  await start.click();
  await dashboard
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Start 3-minute countdown' })
    .click();
  const stop = dashboard.getByRole('button', { name: 'Cancel countdown' });
  await expect(stop).toBeVisible();
  const status = await getStatus();
  testDeadline = status.maintenance.deadline;
  expect(await Promise.all([announce(sql), announce(sql)])).toEqual([testDeadline, testDeadline]);
  await cancel(sql, status.maintenance.deadline - 1);
  expect((await getStatus()).maintenance.deadline).toBe(testDeadline);
  expect(status.online).toBeGreaterThanOrEqual(2);
  expect(status.playing).toBeGreaterThanOrEqual(1);
  expect(status.maintenance.paused).toBe(false);
  await h.see('Team maintenance in');
  await g.see('Team maintenance in');
  expect(await h.find(watch)).toBeUndefined();
  expect(await h.find('Invite ' + users[1] + ' to game')).toBeUndefined();
  await expect(h.page.locator('input[type=text]').first()).toHaveValue(/Sabine Rush/);
  const fallback = await h.context.request.post(api, {
    headers: { 'X-Swubase-Account': h.id },
    data: {
      teamId: team,
      client: crypto.randomUUID(),
      activity: { state: 'available' },
      command: { type: 'invite', target: g.id, format: 'premier', bestOf: 3 },
    },
  });
  expect((await fallback.json()).data.error).toContain('maintenance');
  await h.popup.reload();
  await expect(h.popup.locator('#team')).toContainText('Invites paused');
  await dashboard.screenshot({ path: '.swubase/maintenance-admin.png' });
  await dashboard.setViewportSize({ width: 390, height: 844 });
  await expect(stop).toBeVisible();
  expect(await dashboard.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  );
  await stop.click();
  await dashboard
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Cancel countdown' })
    .click();
  await expect(start).toBeVisible();
  await dashboard.close();
  testDeadline = undefined;
  await h.see(watch);
  await h.press('Invite ' + users[1] + ' to game');
  await h.press('Send invite');
  await h.see('INVITATION SENT');
  await g.press('Accept for next match');
  await g.see('Joining after this match');
  await g.emit(packets[3]);
  state.winHistory.winsPerPlayer.home = 1;
  await g.emit(lobby());
  await h.see('INVITE ACCEPTED');
  for (const player of [h, g]) {
    const state = await player.transport();
    expect(state.connections).toBe(1);
    expect(state.pushes).toBeGreaterThan(0);
    expect(state.posts).toBe(0);
  }
  // An accepted invitation survives transport loss. Block subsequent upgrades
  // as well, so passing this requires HTTP polling and a later reconnection.
  await g.blockSocket(true);
  await expect
    .poll(async () => (await g.transport()).posts, { timeout: 8500 })
    .toBeGreaterThanOrEqual(2);
  await g.see('Joining after this match');
  await expect.poll(async () => (await g.transport()).retired).toBe(1);
  await g.blockSocket(false);
  await expect
    .poll(async () => (await g.transport()).connections, { timeout: 12000 })
    .toBeGreaterThan(1);
  await expect(h.page.locator('output')).toHaveAttribute('data-count', '0');
  expect(new URL(g.page.url()).pathname).toBe('/GameBoard');
  await h.page.reload();
  await h.see('INVITE ACCEPTED');
  await expect(h.page.locator('input[type=text]').first()).toHaveValue(/Sabine Rush/);
  state.winHistory.winsPerPlayer.home = 2;
  await g.emit(lobby());
  await expect(h.page.locator('output')).toHaveAttribute('data-count', '1', { timeout: 15000 });
  expect(JSON.parse((await h.page.locator('output').textContent())!)).toMatchObject({
    privacy: 'Private',
    mode: 'bestOfThree',
  });
  await h.page.evaluate(() => {
    history.pushState(null, '', '/lobby');
    document.body.replaceChildren(document.createElement('main'));
  });
  Object.assign(state, {
    id: lobbyId,
    lobbyOwnerId: 'home',
    gameOngoing: false,
    isPrivate: true,
    gameType: 'privateLobby',
    connectionLink: 'https://karabast.net/lobby?lobbyId=' + lobbyId,
    winHistory: { gamesToWinMode: 'bestOfThree' },
    users: state.users.slice(0, 1),
  });
  // The guest gets a single immediate lobby packet on a new document.
  const guestLobby = structuredClone(state);
  guestLobby.lobbyOwnerId = 'away';
  guestLobby.users.push({ id: 'away' });
  await g.page.route('https://karabast.net/lobby?*', r =>
    r.fulfill({
      contentType: 'text/html',
      body: '<body><h2>Private Lobby</h2><script>const req=new XMLHttpRequest();req.open("GET","/ws/?EIO=4&transport=polling");req.send();</script>',
    }),
  );
  await g.page.route('https://karabast.net/ws/**', r =>
    r.fulfill({
      contentType: 'text/plain',
      body: '42' + JSON.stringify(['lobbystate', guestLobby]),
    }),
  );
  // A transient account failure must not discard the only guest packet.
  let transientFailure = false;
  await g.context.route(
    api.replace(/teams$/, 'account'),
    async route => {
      transientFailure = true;
      await new Promise(resolve => setTimeout(resolve, 750));
      await route.fulfill({ status: 503 });
    },
    { times: 1 },
  );
  await h.emit(lobby());
  await g.page.waitForURL('https://karabast.net/lobby?lobbyId=' + lobbyId, { timeout: 15000 });
  await h.see('joined the lobby');
  await g.see('joined the lobby');
  expect(transientFailure).toBe(true);
  await expect.poll(async () => (await h.transport()).pongs, { timeout: 22000 }).toBeGreaterThan(0);
  expect((await h.transport()).posts).toBe(0);
  async function inviteFromHome() {
    await g.page.goto('https://karabast.net/');
    await g.see('Nova Squadron');
    await h.page.goto('https://karabast.net/?tabs');
    await h.see('Nova Squadron');
    await expect(h.page.locator('input[type=text]').first()).toHaveValue(/Sabine Rush/);
    await h.press('Invite ' + users[1] + ' to game');
    await h.press('Send invite');
    await g.press('Accept & join');
    await expect(h.page.locator('output')).toHaveAttribute('data-count', '1', { timeout: 15000 });
  }
  // An interrupted claim must not create another game or wait for expiry.
  await inviteFromHome();
  await h.page.reload();
  await h.see('Invitation cancelled');
  await expect(h.page.locator('output')).toHaveAttribute('data-count', '0');
  // Simulate a closed lobby which redirects the invited player back home.
  let attempts = 0;
  await g.page.route('https://karabast.net/lobby?*', r => {
    attempts++;
    return r.fulfill({ contentType: 'text/html', body: '<script>location.replace("/")</script>' });
  });
  await inviteFromHome();
  await h.page.evaluate(() => {
    history.pushState(null, '', '/lobby');
    document.body.replaceChildren(document.createElement('main'));
  });
  await h.emit(lobby());
  await g.see('Could not join the private lobby');
  await h.see('Invitation cancelled');
  expect(attempts).toBe(1);
  await h.page.goto('https://karabast.net/?tabs');
  await h.see('Nova Squadron');
  await h.show.click();
  await expect(h.page.getByText('Public Games')).toBeVisible();
  await h.show.click();
  await h.see('Nova Squadron');
  // Simulate the last second of a deployment with a native lobby opening.
  await inviteFromHome();
  expect((await getStatus()).waiting.opening).toBeGreaterThanOrEqual(1);
  testDeadline = Date.now() + 1500;
  await sql`insert into application_configuration(key, value)
    values ('companionMaintenanceDeadline', ${String(testDeadline)}) returning pg_notify('companion_maintenance', 'start')`;
  await h.see('Invitation cancelled');
  await g.see('Team matchmaking paused');
  expect((await getStatus()).waiting.opening).toBe(0);
  expect((await h.context.request.get(origin + '/api/health/ready')).status()).toBe(200);
  expect(
    (
      await h.context.request.post(admin, {
        headers: adminHeaders,
        data: { type: 'cancel', deadline: testDeadline },
      })
    ).status(),
  ).toBe(200);
  testDeadline = undefined;
  // Each team starts with its own defaults and remembers explicit opt-outs.
  await sql`insert into team(id,name) values(${otherTeam},'Other Squadron')`;
  await sql`insert into team_member(team_id,user_id) values(${otherTeam},${users[1]})`;
  await g.popup.reload();
  await expect(g.spectate).toBeChecked();
  const activeTeam = g.popup.getByRole('combobox', { name: 'Active team' });
  await g.popup.evaluate(() => {
    Object.defineProperty(chrome.storage.local, 'set', {
      value: async () => {
        throw new Error('Storage unavailable');
      },
    });
  });
  await activeTeam.selectOption(otherTeam);
  await expect(g.popup.getByText('Could not save your team settings.')).toBeVisible();
  await expect(activeTeam).toHaveValue(team);
  await expect(g.spectate).toBeChecked();
  await g.popup.reload();
  await g.online.click();
  await expect(g.online).not.toBeChecked();
  await expect(g.spectate).toBeDisabled();
  await expect(g.details).toBeDisabled();
  await activeTeam.selectOption(otherTeam);
  await expect(g.online).toBeChecked();
  await expect(g.spectate).toBeChecked();
  await activeTeam.selectOption(team);
  await expect(g.online).not.toBeChecked();
  await g.popup.reload();
  await expect(g.online).not.toBeChecked();
  await activeTeam.selectOption(otherTeam);
  await expect(g.online).toBeChecked();
  // Upgrade a 0.13 account after it lost its selected team. Rejoining
  // must not silently enable sharing for a team the user opted out of.
  await sql`delete from team_member where team_id=${team} and user_id=${g.id}`;
  await g.worker.evaluate(
    async ({ id, teamId }) => {
      await chrome.storage.local.remove('team-choices:' + id);
      await chrome.storage.local.set({
        ['team:' + id]: { teamId, show: true, online: false, details: false, spectate: false },
      });
    },
    { id: g.id, teamId: team },
  );
  await g.popup.reload();
  await expect(g.popup.locator('#team')).toContainText('Other Squadron');
  await expect(g.online).toBeChecked();
  await sql`insert into team_member(team_id,user_id) values(${team},${g.id})`;
  await g.popup.reload();
  await activeTeam.selectOption(team);
  await expect(g.show).toBeChecked();
  for (const toggle of [g.online, g.details, g.spectate]) await expect(toggle).not.toBeChecked();
  await activeTeam.selectOption(otherTeam);
  await expect(g.online).toBeChecked();
  // Clearing browser cookies leaves the original database session valid.
  // Its socket must still stop. Exercise this alongside team revocation.
  await g.see('Other Squadron');
  const beforeCookies = await g.transport();
  await g.context.clearCookies();
  const beforeRevocation = await h.transport();
  await sql`delete from team_member where team_id=${team} and user_id=${users[0]}`;
  await expect(h.page.getByText('Public Games')).toBeVisible({ timeout: 25000 });
  await expect(g.page.getByText('Public Games')).toBeVisible({ timeout: 26000 });
  expect((await g.transport()).posts).toBe(beforeCookies.posts);
  expect((await g.transport()).connections).toBe(beforeCookies.connections);
  expect((await h.transport()).posts).toBe(beforeRevocation.posts);
  expect((await h.transport()).connections).toBe(beforeRevocation.connections);
  await h.popup.reload();
  await expect(h.popup.locator('#account')).toHaveText(h.id);
  await expect(h.popup.locator('#team')).toBeHidden();
  await h.page.reload();
  await expect(h.page.getByText('Public Games')).toBeVisible();
  await expect(h.page.locator('input[type=text]').first()).toHaveValue(/Sabine Rush/);
  expect((await h.transport()).connections).toBe(beforeRevocation.connections);
  await sql`update "user" set role='user' where id=${h.id}`;
  for (const [player, status] of [
    [h, 403],
    [g, 401],
  ] as const) {
    const response = await player.context.request.post(api + '/socket', {
      headers: {
        'X-Swubase-Account': player.id,
        Origin: player.worker.url().split('/').slice(0, 3).join('/'),
      },
      data: { teamId: team, client: crypto.randomUUID() },
    });
    expect(response.status()).toBe(status);
    expect((await player.context.request.get(admin, { headers: adminHeaders })).status()).toBe(
      status,
    );
    expect(
      (
        await player.context.request.post(admin, { headers: adminHeaders, data: { type: 'start' } })
      ).status(),
    ).toBe(status);
  }
  console.log(
    'WebSocket push, heartbeat, HTTP fallback, reconnect, cookie and membership revocation, team defaults and spectator opt-out, Bo3 deferral, native host and guest handoff passed.',
  );
} finally {
  if (testDeadline)
    await sql`delete from application_configuration
    where key = 'companionMaintenanceDeadline' and value = ${String(testDeadline)}
    returning pg_notify('companion_maintenance', 'cancel')`;
  for (const context of contexts) await context.close();
  await sql`delete from team where id in (${team},${otherTeam})`;
  await sql`delete from deck_card where deck_id=${deck}`;
  await sql`delete from deck where id=${deck}`;
  await sql`delete from "user" where id in ${sql(users)}`;
  await sql.end();
}
