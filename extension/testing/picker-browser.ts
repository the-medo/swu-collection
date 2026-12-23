import { expect, type BrowserContext } from 'playwright/test';
import type postgres from 'postgres';

export async function testDeckPicker(
  context: BrowserContext,
  sql: postgres.Sql,
  owner: string,
  api: string,
) {
  const page = await context.newPage();
  const other = 'picker-' + crypto.randomUUID(),
    winner = crypto.randomUUID(),
    eventId = crypto.randomUUID();
  const emptyList = crypto.randomUUID();
  const folder = crypto.randomUUID();
  const child = crypto.randomUUID();
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  try {
    await sql`insert into deck_folder(id,user_id,name) values(${folder},${owner},'Private league')`;
    for (const [i, id] of ids.entries()) {
      await sql`insert into deck(id,user_id,name,format,leader_card_id_1,base_card_id,public)
      values(${id},${owner},${i ? 'Rebel rush' : 'Training'},1,'sabine-wren--galvanized-revolutionary','energy-conversion-lab',${i ? 0 : 1})`;
      await sql`insert into deck_card(deck_id,card_id,quantity,board) values
      (${id},'battlefield-marine',3,1),(${id},'battlefield-marine',1,2),(${id},'battlefield-marine',2,3)`;
    }
    await sql`insert into deck_folder_deck(deck_id,folder_id) values(${ids[1]},${folder})`;
    const library = await (await context.request.get(api + '/decks')).json();
    expect(library.data.decks).toHaveLength(2);
    expect(library.data.folders[0].name).toBe('Private league');
    expect(library.data.decks.find((d: { id: string }) => d.id === ids[1]).folderId).toBe(folder);
    expect(
      (
        await context.request.get(api + '/decks/' + ids[0], {
          headers: { 'X-Swubase-Account': 'other' },
        })
      ).status(),
    ).toBe(403);
    const header = { 'X-Swubase-Account': owner };
    const getSummary = async () =>
      (await (await context.request.get(api + '/decks?paged=1')).json()).data;
    const getPage = async (params: string) =>
      (await (await context.request.get(api + '/decks/page?' + params, { headers: header })).json())
        .data;
    await sql`insert into deck_folder(id,user_id,name,parent_id) values(${child},${owner},'Subfolder',${folder})`;
    await sql`insert into deck(id,user_id,name,format,leader_card_id_1,base_card_id,updated_at)
      select gen_random_uuid(),${owner},'Paged fixture '||n,1,'han-solo--audacious-smuggler','echo-base',now()-n*interval '1 minute'
      from generate_series(1,602) n`;
    await sql`insert into deck_folder_deck(deck_id,folder_id) select id,${child} from deck where user_id=${owner} and name='Paged fixture 602'`;
    expect(await getSummary()).toMatchObject({
      decks: [],
      counts: { all: 604, favorites: 0, unfiled: 602, [folder]: 2, [child]: 1 },
    });
    expect(
      (
        await context.request.get(api + '/decks/page?folder=all', {
          headers: { 'X-Swubase-Account': 'other' },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await context.request.get(api + '/decks/page?folder=all&offset=-1', { headers: header })
      ).status(),
    ).toBe(400);
    const first = await getPage('folder=all');
    expect(first.decks).toHaveLength(24);
    expect(first.nextOffset).toBe(24);
    expect((await getPage('folder=all&offset=24')).decks[0].name).toBe('Paged fixture 23');
    const end = await getPage('folder=all&offset=600');
    expect(end.decks).toHaveLength(4);
    expect(end.nextOffset).toBeNull();
    const pin = 'folder=all&lastUsed=' + end.decks[3].id;
    expect((await getPage(pin)).decks[0].name).toBe('Paged fixture 602');
    expect((await getPage(pin + '&offset=600')).decks.at(-1).name).toBe('Paged fixture 601');
    expect((await getPage('folder=' + folder)).decks).toHaveLength(2);
    expect((await getPage('folder=unfiled&search=602')).decks).toHaveLength(0);
    expect((await getPage('folder=all&search=602+eCHo+Solo&format=Premier')).decks).toMatchObject([
      { name: 'Paged fixture 602' },
    ]);
    expect((await getPage('folder=all&search=602&format=Eternal')).decks).toHaveLength(0);
    expect(
      (await (await context.request.get(api + '/decks/' + ids[0], { headers: header })).json())
        .list,
    ).toMatchObject([
      { count: 3, board: 1, image: expect.any(String) },
      { count: 1, board: 2, image: expect.any(String) },
    ]);
    const build = await Bun.build({
      entrypoints: ['frontend/tests/karabast-deck-form.tsx'],
      target: 'browser',
      format: 'iife',
      define: { 'process.env.NODE_ENV': '"production"' },
    });
    if (!build.success) throw new AggregateError(build.logs);
    const script = await build.outputs[0].text();
    await page.route('https://karabast.net/**', route =>
      route.fulfill({
        contentType: 'text/html',
        body: '<body style="margin:30px;width:548px;background:#02070d;color:#eef6ff"><main></main><script src="/form.js"></script>',
      }),
    );
    await page.route('https://karabast.net/form.js', route =>
      route.fulfill({ contentType: 'text/javascript', body: script }),
    );
    // An older installation can have a private deck saved before the disclosure.
    const worker = context.serviceWorkers()[0]!;
    await worker.evaluate(
      ([user, id]) => chrome.storage.local.set({ ['picker:' + user]: { lastUsed: id } }),
      [owner, ids[1]!],
    );
    await page.goto('https://karabast.net/');
    const mount = page.locator('[data-swubase-picker]');
    await expect(mount).toBeVisible();
    expect(await mount.evaluate(e => e.shadowRoot === null)).toBe(true);
    await expect(page.locator('fieldset')).toBeHidden();
    await page.getByText('Join queue').click();
    await expect(page.locator('output')).toBeEmpty();
    const disclosure = await context.newCDPSession(page);
    const accessibility = async () => (await disclosure.send('Accessibility.getFullAXTree')).nodes;
    await expect
      .poll(async () =>
        (await accessibility()).some(n => String(n.name?.value).includes('even if private')),
      )
      .toBe(true);
    await expect(page.locator('input[type=text]')).toHaveCount(0);
    await disclosure.detach();
    await page.keyboard.type('Rebel');
    await page.keyboard.press('Enter');
    const input = page.locator('input[type=text]');
    await expect(input).toHaveValue(/Rebel rush/);
    await expect(input).toBeHidden();
    const deck = JSON.parse(await input.inputValue());
    expect(deck.deckID).toBe(ids[1]);
    expect(deck.deckSource).toBe('SWUBase');
    expect(deck.metadata).toEqual({ name: 'Rebel rush' });
    expect(deck.deck).toEqual([{ id: 'SOR_095', count: 3 }]);
    expect(deck.sideboard).toEqual([{ id: 'SOR_095', count: 1 }]);
    await page.getByText('Join queue').click();
    await expect(page.locator('output')).toContainText('Rebel rush');
    await page.reload();
    await expect(mount).toBeVisible();
    // No action is needed on reload. Automatic selection never submits a form.
    await expect(page.locator('output')).toBeEmpty();
    await expect(input).toHaveValue(/Rebel rush/);
    await page.reload();
    await expect(mount).toBeVisible();
    await expect(input).toHaveValue(/Rebel rush/);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.locator('fieldset')).toBeVisible();
    await expect(mount).toHaveCount(0);
    // If Karabast replaces its field, the extension must release the submit guard.
    await page.reload();
    await expect(mount).toBeVisible();
    await expect(input).toHaveValue(/Rebel rush/);
    await page.evaluate(() => {
      document.querySelector('fieldset')!.nextElementSibling!.remove();
      document.querySelector('form')!.requestSubmit();
    });
    await expect(page.locator('output')).toBeEmpty();
    await expect(mount).toHaveCount(0);
    console.log('Private library, React form, last deck and native fallback passed');
    // Use real keyboard input and Chromium's accessibility tree, keeping the
    // extension's private shadow root closed to the host app throughout.
    const cdp = await context.newCDPSession(page);
    const tree = async () => (await cdp.send('Accessibility.getFullAXTree')).nodes;
    const find = async (name: string) =>
      (await tree()).find(n => n.role?.value === 'button' && n.name?.value === name);
    async function press(name: string) {
      await expect.poll(async () => !!(await find(name)), { message: name }).toBe(true);
      await cdp.send('DOM.focus', { backendNodeId: (await find(name))!.backendDOMNodeId! });
      await page.keyboard.press('Enter');
    }
    await sql`update deck set updated_at=now()-interval '2 days' where id=${ids[1]}`;
    await page.goto('https://karabast.net/');
    await expect(input).toHaveValue(/Rebel rush/);
    await press('Change deck');
    await expect.poll(async () => !!(await find('Paged fixture 22'))).toBe(true);
    expect(
      (await find('Rebel rush'))?.properties?.find(p => p.name === 'pressed')?.value?.value,
    ).toBe('true');
    expect(await find('Paged fixture 23')).toBeUndefined();
    await cdp.send('DOM.scrollIntoViewIfNeeded', {
      backendNodeId: (await find('Load more decks'))!.backendDOMNodeId!,
    });
    await expect.poll(async () => !!(await find('Paged fixture 46'))).toBe(true);
    expect(await find('Paged fixture 47')).toBeUndefined();
    const search = (await tree()).find(n => n.role?.value === 'searchbox');
    await cdp.send('DOM.focus', { backendNodeId: search!.backendDOMNodeId! });
    await page.keyboard.type('602 echo');
    await expect.poll(async () => !!(await find('Paged fixture 602'))).toBe(true);
    expect(await find('Paged fixture 46')).toBeUndefined();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await sql`delete from deck where user_id=${owner} and name like 'Paged fixture %'`;
    console.log(
      '604 decks, nested totals, bounded results, scrolling and search beyond the loaded page passed',
    );
    // The two home tabs share a single controlled deck value. Picking a
    // different deck in Quick Match must also change the private lobby deck.
    await page.goto('https://karabast.net/unfamiliar');
    await expect(page.locator('fieldset')).toBeVisible();
    await expect(mount).toHaveCount(0);
    await page.goto('https://karabast.net/?prefill');
    await expect(input).toHaveValue('Native selection');
    await expect(input).toBeVisible();
    await expect(mount).toHaveCount(0);
    await page.goto('https://karabast.net/?tabs');
    await expect(mount).toHaveCount(1);
    await expect(input.first()).toHaveValue(/Rebel rush/);
    await press('Dismiss automatic loading notice');
    await press('Change deck');
    await page.keyboard.type('Training');
    await page.keyboard.press('Enter');
    await expect(input.last()).toHaveValue(/Training/);
    await expect(page.locator('output')).toHaveAttribute('data-count', '0');
    const quickQueue = 'Join queue with selected deck';
    // The shortcut uses Quick Match even from Create Lobby. It must not
    // change the host's queue settings or submit the private form.
    await page.getByRole('tab', { name: 'Create Lobby' }).click();
    await press(quickQueue);
    await expect(page.locator('output')).toHaveAttribute('data-count', '1');
    expect(JSON.parse((await page.locator('output').textContent())!).deckID).toBe(ids[0]);
    await expect(page.locator('form').first()).toBeVisible();
    await page.reload();
    await expect(input.first()).toHaveValue(/Training/);
    const queueSubmit = page.locator('form').first().locator('button[type=submit]');
    await queueSubmit.evaluate(button => ((button as HTMLButtonElement).disabled = true));
    await press(quickQueue);
    await expect
      .poll(async () =>
        (await tree()).some(n => String(n.name?.value).includes('Check Karabast’s Quick Match')),
      )
      .toBe(true);
    await expect(page.locator('output')).toHaveAttribute('data-count', '0');
    await queueSubmit.evaluate(button => ((button as HTMLButtonElement).disabled = false));
    await press(quickQueue);
    await expect(page.locator('output')).toHaveAttribute('data-count', '1');
    expect(JSON.parse((await page.locator('output').textContent())!).deckID).toBe(ids[0]);
    await page.reload();
    await expect(input.first()).toHaveValue(/Training/);
    await press('Private Bo3');
    await expect(page.locator('output')).toHaveAttribute('data-count', '1');
    const sent = JSON.parse((await page.locator('output').textContent())!);
    expect(sent).toMatchObject({ privacy: 'Private', mode: 'bestOfThree' });
    expect(JSON.parse(sent.value).deckID).toBe(ids[0]);
    await page.getByRole('tab', { name: 'Quick Match' }).click();
    await expect(mount).toBeVisible();
    await press('Use Karabast controls');
    await expect(mount).toHaveCount(0);
    await expect(page.locator('fieldset:visible')).toHaveCount(1);
    await expect(input).toHaveCount(0);
    for (const scenario of ['guest', 'stuck']) {
      await page.goto('https://karabast.net/?tabs&' + scenario);
      await press('Private Bo3');
      expect(await find('Dismiss automatic loading notice')).toBeUndefined();
      await expect
        .poll(async () =>
          (await tree()).some(n =>
            String(n.name?.value).includes(scenario === 'guest' ? 'log in' : 'Could not verify'),
          ),
        )
        .toBe(true);
      await expect(page.locator('output')).toHaveAttribute('data-count', '0');
    }
    await page.goto('https://karabast.net/lobby');
    await expect(mount).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy Invite Link' })).toBeVisible();
    await expect(page.locator('output')).toHaveAttribute('data-count', '0');
    await expect(input).toHaveCount(0);
    expect(await find(quickQueue)).toBeUndefined();
    await press('Change lobby deck');
    await page.keyboard.type('Rebel');
    await expect.poll(async () => !!(await find('Rebel rush'))).toBe(true);
    await press('Import deck');
    await expect(page.locator('output')).toContainText('Rebel rush');
    await expect(page.locator('output')).toHaveAttribute('data-count', '1');
    await page.getByRole('button', { name: 'Ready', exact: true }).click();
    await expect(mount).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Import Deck' })).toBeDisabled();
    await page.getByRole('button', { name: 'Unready' }).click();
    await expect(mount).toBeVisible();
    await expect(page.locator('output')).toHaveAttribute('data-count', '1');
    await press('Change lobby deck');
    await page.keyboard.type('Training');
    await page.keyboard.press('Enter');
    await expect(page.locator('output')).toContainText('Training');
    await expect(page.locator('output')).toHaveAttribute('data-count', '2');
    console.log(
      'Quick Match, Private Bo3, disabled and unconfirmed options, lobby reload and deck change passed',
    );
    await page.goto('https://karabast.net/');
    await expect(input).toHaveValue(/Training/);
    const favoriteApi = new URL('/api/deck/' + winner + '/favorite', api).href;
    expect(
      (
        await context.request.post(favoriteApi, {
          headers: { 'X-Swubase-Account': 'other' },
          data: { isFavorite: true },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await context.request.get(api + '/tournaments', {
          headers: { 'X-Swubase-Account': 'other' },
        })
      ).status(),
    ).toBe(403);
    await sql`insert into game_result(user_id,game_id,game_source,deck_id,created_at) values
        (${owner},${crypto.randomUUID()},'karabast',${ids[1]},now()-interval '31 days'),
        (${owner},${crypto.randomUUID()},'crossfire',${ids[0]},now())`;
    const getLibrary = async () => (await (await context.request.get(api + '/decks')).json()).data;
    expect((await getLibrary()).recentIds).toEqual([]);
    await sql`insert into game_result(user_id,game_id,game_source,deck_id,created_at) values
        (${owner},${crypto.randomUUID()},'karabast',${ids[0]},now()-interval '1 day'),
        (${owner},${crypto.randomUUID()},'karabast',${ids[0]},now()-interval '2 days')`;
    expect((await getLibrary()).recentIds).toEqual([ids[0]]);
    await sql`insert into "user" (id,name,display_name,email,email_verified,currency,role,created_at,updated_at)
      values (${other},'Player',${other},${other + '@invalid.local'},true,'USD','user',now(),now())`;
    await sql`insert into deck(id,user_id,name,format,leader_card_id_1,base_card_id,public)
      values(${winner},${other},'Top cut fixture',1,'sabine-wren--galvanized-revolutionary','energy-conversion-lab',1),
      (${emptyList},${other},'Missing list',1,'sabine-wren--galvanized-revolutionary','energy-conversion-lab',1)`;
    await sql`insert into deck_card(deck_id,card_id,quantity,board) values
      (${winner},'battlefield-marine',3,1),(${winner},'battlefield-marine',1,2)`;
    await sql`insert into tournament(id,user_id,type,location,continent,name,attendance,format,meta,days,date,imported,bracket_info)
      select ${eventId},${other},(select id from tournament_type order by id limit 1),'cz','Europe','Fixture event',32,1,id,1,current_date,true,'top4'
      from meta where format=1 and date<=to_char(current_date,'YYYY-MM-DD') order by meta.date desc,meta.id desc limit 1`;
    await sql`insert into tournament_deck(tournament_id,deck_id,placement,top_relative_to_player_count,record_win,record_lose,record_draw,points,melee_player_username)
      values(${eventId},${winner},1,true,7,0,0,21,'Tester'),
        (${eventId},${ids[1]},2,true,6,1,0,18,'Private'),
        (${eventId},${emptyList},3,true,6,1,0,18,'No cards'),
        (${eventId},${ids[0]},5,true,5,2,0,15,'Outside cut')`;
    const bracketUrl = api + '/tournaments/' + eventId + '/bracket';
    const getBracket = async () =>
      (await (await context.request.get(bracketUrl, { headers: header })).json()).data;
    expect(
      (
        await context.request.get(bracketUrl, { headers: { 'X-Swubase-Account': 'other' } })
      ).status(),
    ).toBe(403);
    expect(
      (
        await context.request.get(api + '/tournaments/' + crypto.randomUUID() + '/bracket', {
          headers: header,
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await context.request.get(api + '/tournaments/invalid/bracket', { headers: header })
      ).status(),
    ).toBe(400);
    expect(await getBracket()).toEqual([]);
    await sql`insert into tournament_match(tournament_id,round,p1_username,p1_points,p2_username,p2_points,game_win,game_lose,game_draw,result,bye)
      values(${eventId},5,'Swiss 1',3,'Swiss 2',0,2,0,0,3,false),
      (${eventId},5,'Swiss 3',3,'Swiss 4',0,2,0,0,3,false),
      (${eventId},5,'Swiss 5',3,'Swiss 6',0,2,0,0,3,false)`;
    expect(await getBracket()).toEqual([]);
    await sql`insert into tournament_match(tournament_id,round,p1_username,p1_points,p2_username,p2_points,game_win,game_lose,game_draw,result,bye)
      values(${eventId},6,'No cards',0,'Tester',3,1,2,0,0,false),
      (${eventId},6,'Private',3,'Fourth player',0,2,0,0,3,false),
      (${eventId},7,'Private',0,'Tester',3,1,2,0,0,false)`;
    const bracket = await getBracket();
    expect(bracket[0].map((m: { winnerUsername: string }) => m.winnerUsername)).toEqual([
      'Private',
      'Tester',
    ]);
    expect(bracket[1]).toEqual([
      {
        p1Username: 'Private',
        p2Username: 'Tester',
        gameWin: 1,
        gameLose: 2,
        gameDraw: 0,
        winnerUsername: 'Tester',
      },
    ]);
    const tournaments = await (
      await context.request.get(api + '/tournaments', { headers: header })
    ).json();
    expect(tournaments.data.events.find((e: { id: string }) => e.id === eventId).country).toBe(
      'CZ',
    );
    expect(tournaments.data.events.find((e: { id: string }) => e.id === eventId).entries).toEqual([
      { deckId: winner, placement: 1, record: '7–0–0', player: 'Tester' },
    ]);
    await page.reload();
    await expect(mount).toBeVisible();
    await expect(input).toHaveValue(/deckSource/);
    await press('Change deck');
    expect((await find('Recent'))?.properties?.find(p => p.name === 'pressed')?.value?.value).toBe(
      'true',
    );
    await press('Spotlight');
    const bounds = async (label: string) => {
      const backendNodeId = (await find(label))!.backendDOMNodeId!;
      return (await cdp.send('DOM.getBoxModel', { backendNodeId })).model.border;
    };
    const deckRight = (await bounds('Training'))[2];
    for (const action of ['View deck list', 'Cancel', 'Select deck'])
      expect((await bounds(action))[0]).toBeGreaterThan(deckRight);
    expect((await tree()).some(n => n.name?.value === 'Navigate')).toBe(false);
    await press('Cancel');
    await expect(input).toHaveValue(/Training/);
    await press('Change deck');
    await press('Tournaments');
    await press('Fixture event');
    await expect
      .poll(async () => (await tree()).some(n => n.name?.value === '1 of 4 lists'))
      .toBe(true);
    await press('View bracket');
    await expect
      .poll(async () => !!(await find('Tester, Final, 2 game wins, match winner. View deck')))
      .toBe(true);
    const unavailable = await find('Private, Final, 1 game win. Deck unavailable');
    expect(unavailable?.properties?.find(p => p.name === 'disabled')?.value?.value).toBe(true);
    await press('Tester, Final, 2 game wins, match winner. View deck');
    await expect
      .poll(async () => (await tree()).some(n => n.name?.value === 'Battlefield Marine'))
      .toBe(true);
    await press('Close list');
    await press('Back to decks');
    await press('View deck list');
    await expect
      .poll(async () => (await tree()).some(n => n.name?.value === 'Battlefield Marine'))
      .toBe(true);
    await press('Close list');
    await press('View bracket');
    await press('Add to favorites · Top cut fixture');
    await expect
      .poll(async () => !!(await find('Remove from favorites · Top cut fixture')))
      .toBe(true);
    expect((await getSummary()).counts.favorites).toBe(1);
    expect(
      (await getPage('folder=favorites')).decks.find((d: { id: string }) => d.id === winner),
    ).toMatchObject({
      favorite: true,
      owned: false,
      folderId: null,
    });
    await expect(input).toHaveValue(/Training/);
    await press('Select deck');
    await expect.poll(async () => !!(await find('Change deck'))).toBe(true);
    await expect(input).toHaveValue(/Top cut fixture/);
    await page.reload();
    await expect(mount).toBeVisible();
    await expect(input).toHaveValue(/Top cut fixture/);
    await press('Change deck');
    await press('Favorites');
    await press('Remove from favorites · Top cut fixture');
    await expect.poll(async () => (await getLibrary()).decks.length).toBe(2);
    await page.reload();
    await expect(mount).toBeVisible();
    await expect(input).toHaveValue(/Top cut fixture/);
    await sql`update deck set public=0 where id=${winner}`;
    await sql`insert into user_deck_favorite(user_id,deck_id) values(${owner},${winner})`;
    expect((await getLibrary()).decks).toHaveLength(2);
    expect((await getSummary()).counts.favorites).toBe(0);
    expect((await getPage('folder=favorites')).decks).toHaveLength(0);
    expect(
      (
        await context.request.get(api + '/decks/' + winner + '/summary', { headers: header })
      ).status(),
    ).toBe(404);
    expect(
      (await context.request.get(api + '/decks/' + winner, { headers: header })).status(),
    ).toBe(404);
    console.log(
      'Recent, top cuts, bracket, list preview, favorites, export and revoked access passed',
    );
  } finally {
    await page.close();
    await sql`delete from deck where user_id=${owner} and name like 'Paged fixture %'`;
    await sql`delete from tournament_match where tournament_id=${eventId}`;
    await sql`delete from tournament_deck where tournament_id=${eventId}`;
    await sql`delete from tournament where id=${eventId}`;
    await sql`delete from game_result where user_id=${owner} and deck_id in ${sql(ids)}`;
    await sql`delete from deck_card where deck_id=${winner}`;
    await sql`delete from deck where id in (${winner},${emptyList})`;
    await sql`delete from "user" where id=${other}`;
    await sql`delete from deck_card where deck_id in ${sql(ids)}`;
    await sql`delete from deck_folder where id=${folder}`;
    await sql`delete from deck where id in ${sql(ids)}`;
  }
}
