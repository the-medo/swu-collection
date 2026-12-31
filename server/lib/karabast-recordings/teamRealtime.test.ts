import { expect, test } from 'bun:test';
import { WSContext } from 'hono/ws';
import { extensionOrigin, issueTeamTicket, teamConnection } from './teamRealtime.ts';

const origin = 'chrome-extension://' + 'a'.repeat(32);
const other = 'chrome-extension://' + 'b'.repeat(32);
function admission(from = origin) {
  const scope = {
    owner: 'player',
    client: crypto.randomUUID(),
    teamId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    origin: from,
  };
  const frame = { v: 1, type: 'team.connect', ticket: issueTeamTicket(scope) };
  return { scope, frame };
}

function client(from = origin) {
  const events: string[] = [];
  const codes: number[] = [];
  const connection = teamConnection(from);
  const ws = new WSContext({
    raw: {},
    readyState: 1,
    send(data) {
      events.push(JSON.parse(String(data)).type);
    },
    close(code) {
      codes.push(code!);
      connection.onClose(new CloseEvent('close', { code }));
    },
  });
  connection.onOpen(new Event('open'), ws);
  return {
    events,
    codes,
    close: () => ws.close(1000),
    send: (input: unknown) =>
      connection.onMessage(new MessageEvent('message', { data: JSON.stringify(input) }), ws),
  };
}

test('Firefox tickets bind to the exact profile origin and cannot cross browsers', async () => {
  const firefox = 'moz-extension://' + crypto.randomUUID();
  expect(extensionOrigin(firefox)).toBe(true);
  for (const invalid of [
    'moz-extension://companion@swubase.com',
    'moz-extension://' + 'a'.repeat(32),
    firefox + '.test',
    firefox + '/',
    firefox + ':443',
    firefox.replace('moz-extension:', 'https:'),
  ])
    expect(extensionOrigin(invalid)).toBe(false);
  const { frame } = admission(firefox);
  for (const from of [origin, 'moz-extension://' + crypto.randomUUID()]) {
    const denied = client(from);
    await denied.send(frame);
    expect(denied.codes).toEqual([4403]);
  }
  const live = client(firefox);
  await live.send(frame);
  expect(live.events).toEqual(['team.connected']);
  live.close();
});

test('Admission requires a scoped single-use extension ticket before sending data', async () => {
  expect(extensionOrigin(origin)).toBe(true);
  for (const candidate of [
    undefined,
    'https://karabast.net',
    'null',
    origin + '.example',
    origin + '/',
  ])
    expect(extensionOrigin(candidate)).toBe(false);
  const { frame, scope } = admission();
  const page = client(other);
  await page.send(frame);
  expect(page.codes).toEqual([4403]);
  const before = client();
  await before.send({ v: 1, type: 'team.ping' });
  expect(before.codes).toEqual([4401]);
  const live = client();
  await live.send(frame);
  expect(live.events).toEqual(['team.connected']);
  const replay = client();
  await replay.send(frame);
  expect(replay.codes).toEqual([4410]);
  for (const denied of [page, before, replay]) expect(denied.events).toEqual([]);
  await live.send({
    v: 1,
    type: 'team.sync',
    input: { teamId: scope.teamId, client: crypto.randomUUID(), activity: { state: 'offline' } },
  });
  expect(live.codes).toEqual([4403]);
});

test('A replacement socket retires the old transport without closing a different tab', async () => {
  const { scope, frame } = admission();
  const first = client(),
    second = client(),
    unrelated = client();
  await first.send(frame);
  await unrelated.send({
    ...frame,
    ticket: issueTeamTicket({ ...scope, client: crypto.randomUUID() }),
  });
  await second.send({ ...frame, ticket: issueTeamTicket(scope) });
  expect(first.codes).toEqual([4409]);
  await second.send({ v: 1, type: 'team.ping' });
  expect(second.events).toEqual(['team.connected', 'team.pong']);
  expect(unrelated.codes).toEqual([]);
  await unrelated.send({ v: 1, type: 'team.sync', input: {} });
  expect(unrelated.codes).toEqual([4400]);
  second.close();
});
