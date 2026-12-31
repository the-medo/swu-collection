import { expect, type BrowserContext } from 'playwright/test';
import type { Sql } from 'postgres';

export async function testTeamReplay(
  context: BrowserContext,
  sql: Sql,
  origin: string,
  player: string,
  member: string,
  deck: string,
  id: string,
  playerContext: BrowserContext,
) {
  const team = crypto.randomUUID();
  const api = origin + '/api/karabast-recordings/' + id;
  const shared = api + '?teamId=' + team;
  const stats = origin + '/api/game-results?teamId=' + team;
  const request = context.request;
  try {
    await sql`insert into team(id,name) values(${team},'Replay team')`;
    await sql`insert into team_member(team_id,user_id,role) values(${team},${player},'owner')`;
    await sql`insert into team_deck(team_id,deck_id) values(${team},${deck})`;
    const headers = { 'X-Swubase-Account': member };
    const roster = () =>
      request.get(origin + '/api/karabast-recordings/teams/' + team + '/roster', { headers });
    expect((await roster()).status()).toBe(403);
    expect((await request.get(shared)).status()).toBe(404);
    expect((await request.get(stats)).status()).toBe(403);
    await sql`insert into team_member(team_id,user_id) values(${team},${member})`;
    expect((await (await roster()).json()).data).toEqual([
      { id: player, name: player, image: expect.any(String), state: 'offline' },
    ]);
    const client = crypto.randomUUID();
    const teamApiBase = origin + '/api/karabast-recordings/teams';
    const playing = await request.post(teamApiBase, {
      headers,
      data: {
        teamId: team,
        client,
        spectateLobbyId: crypto.randomUUID(),
        activity: { state: 'playing', details: { format: 'premier', bestOf: 1 } },
      },
    });
    expect(playing.status()).toBe(200);
    const overview = await playerContext.newPage();
    try {
      await overview.goto(origin + '/companion');
      const teammates = overview.getByRole('region', { name: 'Teammates' });
      await expect(teammates).toContainText(member, { timeout: 30000 });
      await expect(teammates).toContainText('Playing');
      const status = await playerContext.request.get(teamApiBase + '/' + team + '/roster', {
        headers: { 'X-Swubase-Account': player },
      });
      expect((await status.json()).data).toEqual([
        { id: member, name: member, image: null, state: 'playing' },
      ]);
      // Merely opening the page never puts the viewer online.
      expect((await (await roster()).json()).data[0].state).toBe('offline');
    } finally {
      await overview.close();
      await request.post(teamApiBase, {
        headers,
        data: { teamId: team, client, activity: { state: 'offline' } },
      });
    }
    const personal = await request.get(origin + '/api/karabast-recordings/overview', { headers });
    expect((await personal.json()).data).toEqual({ decks: [], replays: [] });
    expect((await request.get(api)).status()).toBe(404);
    expect((await request.get(api + '?teamId=' + crypto.randomUUID())).status()).toBe(404);
    expect(
      (
        await request.put(api + '/note', {
          headers: { 'X-Swubase-Account': member },
          data: { note: 'Not yours' },
        })
      ).status(),
    ).toBe(404);
    const results = await (await request.get(stats)).json();
    expect(results).toHaveLength(1);
    expect(results[0].otherData).toMatchObject({
      deckInfo: { name: 'Recording fixture' },
      karabastReplay: { teamId: team },
    });
    expect(JSON.stringify(results)).not.toMatch(/hasNote|bookmarkCount|Check the opening|frames/);
    const response = await request.get(shared);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    const { data } = await response.json();
    expect(JSON.stringify(data)).not.toMatch(/Check the opening|bookmarks|private-card|secret/);
    expect(data).toMatchObject({ selection: null, deck: null, sideboarding: null });
    expect(data.frames[0].cards).toContainEqual(
      expect.objectContaining({ player: 'p1', zone: 'hand', uid: '4317911650' }),
    );
    expect(data.frames.at(-1).cards).toContainEqual(
      expect.objectContaining({ player: 'p1', zone: 'resources', uid: '4317911650' }),
    );

    const page = await context.newPage();
    await page.addLocatorHandler(
      page.getByRole('button', { name: 'Dismiss', exact: true }),
      async () => {
        await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
      },
    );
    // Signed in, without the extension. Keep the public screenshots and install link.
    await page.goto(origin + '/companion');
    await expect(page.getByRole('link', { name: 'Install from Chrome Web Store' })).toHaveAttribute(
      'href',
      /chromewebstore.google.com\/detail\/swubase-companion\//,
    );
    await expect(page.getByRole('button', { name: 'Preview Replay your games' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Latest replays' })).toHaveCount(0);
    const path = origin + '/teams/' + team + '/statistics';
    await page.goto(path + '/decks?sDeckId=' + deck + '&sSubpage=card-stats');
    await expect(page.getByText('Card data for 1 of 1 game')).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Recording fixture', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /Include Companion estimates/ })).toHaveCount(
      0,
    );
    await expect(page.getByRole('region', { name: 'Private recording statistics' })).toHaveCount(0);
    await page.goto(path + '/history');
    const link = page.locator('a[href*="/crossfire/karabast/"]').first();
    await expect(link).toHaveAttribute('href', new RegExp(id + '\\?teamId=' + team));
    // A team roster change must refresh already-open history without a reload.
    const teamApi = origin + '/api/teams/' + team;
    await sql`update team_member set role='owner' where team_id=${team} and user_id=${member}`;
    expect((await request.delete(teamApi + '/members/' + player)).status()).toBe(200);
    await expect(link).toHaveCount(0, { timeout: 15000 });
    const [join] =
      await sql`insert into team_join_request(team_id,user_id) values(${team},${player}) returning id`;
    expect(
      (
        await request.patch(teamApi + '/join-request/' + join.id, { data: { status: 'approved' } })
      ).status(),
    ).toBe(200);
    await expect(link).toHaveAttribute('href', new RegExp(id + '\\?teamId=' + team), {
      timeout: 15000,
    });
    await sql`update team_member set role=case when user_id=${player} then 'owner'::team_role else 'member'::team_role end where team_id=${team}`;
    await link.click();
    await expect(page.getByTestId('karabast-replay')).toBeVisible();
    await expect(page.getByText('Team replay', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Private note' })).toHaveCount(0);
    await expect(page.getByLabel('Jump to bookmark')).toHaveCount(0);
    await expect(page.locator('[aria-label="Player hand"] [data-hand-card]')).toHaveCount(2);
    await expect(page.locator('[aria-label="Opponent hand"] [data-hand-card]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Go to end' }).click();
    await page.screenshot({ path: '.swubase/team-replay.png' });
    await sql`delete from team_deck where team_id=${team}`;
    expect((await request.get(shared)).status()).toBe(404);
    expect(await (await request.get(stats)).json()).toEqual([]);
    const since = async () => {
      const [row] = await sql`select clock_timestamp() as stamp`;
      return stats + '&datetimeFrom=' + encodeURIComponent(new Date(row.stamp).toISOString());
    };
    const afterUnlink = await since();
    await sql`insert into team_deck(team_id,deck_id) values(${team},${deck})`;
    expect(await (await request.get(afterUnlink)).json()).toMatchObject([{ id }]);
    await sql`delete from team_member where team_id=${team} and user_id=${player}`;
    expect((await request.get(shared)).status()).toBe(404);
    const afterLeaving = await since();
    await sql`insert into team_member(team_id,user_id,role) values(${team},${player},'owner')`;
    expect(await (await request.get(afterLeaving)).json()).toMatchObject([{ id }]);
    await sql`delete from team_member where team_id=${team} and user_id=${member}`;
    expect((await roster()).status()).toBe(403);
    await page.reload();
    await expect(page.getByText('This recording is unavailable to your account.')).toBeVisible();
    await page.close();
    console.log('Team replay access, privacy and revocation passed');
  } finally {
    await sql`delete from team where id=${team}`;
  }
}
