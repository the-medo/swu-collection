import { expect, test } from 'bun:test';
import { localWindow } from '../src/team/socket.ts';
import { teamPayload } from '../src/team/service.ts';
import { teamRooms } from '../../server/lib/karabast-recordings/team.ts';
import {
  teamSocketMessage,
  teamSync,
  type TeamCommand,
  type Activity,
} from '../../shared/karabast/team.ts';
import { teamObserver, type Signal } from '../src/team/activity.ts';
import { gamePackets } from './game.ts';

const room = { id: crypto.randomUUID(), name: 'Team' };
const members = ['a', 'b', 'c'].map(id => ({ id, name: id, image: null }));
const a = crypto.randomUUID(),
  b = crypto.randomUUID(),
  c = crypto.randomUUID();
const available: Activity = { state: 'available' };
const playing: Activity = {
  state: 'playing',
  details: { format: 'premier', bestOf: 3, game: 1, round: 6 },
};
const invite: TeamCommand = { type: 'invite', target: 'b', bestOf: 3, format: 'premier' };
function fixture() {
  const rooms = teamRooms();
  let now = 0;
  const send = (
    user: string,
    client: string,
    activity: Activity = available,
    command?: TeamCommand,
    roster = members,
  ) => rooms.sync(room, roster, user, { teamId: room.id, client, activity, command }, now);
  const host = (command?: TeamCommand) => send('a', a, available, command)!;
  const guest = (command?: TeamCommand, activity: Activity = available) =>
    send('b', b, activity, command)!;
  guest(undefined, playing);
  const id = host(invite).invitation!.id;
  return { rooms, send, host, guest, id, tick: (ms: number) => (now += ms) };
}
test('Only the accepted pair can hand off one private lobby after the whole match', () => {
  const { send, host, guest, id } = fixture();
  expect(send('stranger', c)).toBeUndefined();
  expect(send('a', c, available, { type: 'open', id })?.error).toBeTruthy();
  expect(send('c', c, available, invite)?.error).toBeTruthy();
  expect(host({ type: 'accept', id }).error).toBeTruthy();
  expect(guest({ type: 'accept', id }, playing).invitation?.status).toBe('accepted');
  expect(host({ type: 'open', id }).error).toBeTruthy();
  guest();
  expect(host({ type: 'open', id }).invitation?.status).toBe('opening');
  expect(host({ type: 'open', id }).error).toBeTruthy();
  const lobbyId = crypto.randomUUID();
  expect(guest({ type: 'lobby', id, lobbyId }).error).toBeTruthy();
  expect(host({ type: 'lobby', id, lobbyId }).invitation?.lobbyId).toBeUndefined();
  expect(guest(undefined, playing).invitation?.lobbyId).toBeUndefined();
  expect(send('c', c)?.invitation).toBeUndefined();
  expect(send('b', c)?.invitation).toBeUndefined();
  expect(guest().invitation?.lobbyId).toBe(lobbyId);
  expect(guest({ type: 'joined', id, lobbyId: crypto.randomUUID() }).error).toBeTruthy();
  expect(guest({ type: 'joined', id, lobbyId }).invitation?.status).toBe('joined');
  expect(host().invitation?.status).toBe('joined');
  expect(guest().invitation?.lobbyId).toBeUndefined();
});
test('Leaving the team, opting out, expiry and cancellation invalidate the invitation', () => {
  for (const exit of ['removed', 'offline', 'timeout', 'cancel', 'decline']) {
    const { send, guest, host, id, tick } = fixture();
    if (exit === 'removed')
      expect(
        send('a', a, available, undefined, [members[0], members[2]])?.invitation,
      ).toBeUndefined();
    if (exit === 'offline') guest(undefined, { state: 'offline' });
    if (exit === 'timeout') tick(91000);
    if (exit === 'cancel') host({ type: 'cancel', id });
    if (exit === 'decline') guest({ type: 'decline', id });
    expect(guest({ type: 'accept', id }).error).toBeTruthy();
    expect(host({ type: 'open', id }).error).toBeTruthy();
  }
});
test('No opponent, private card, or extra URL fields allowed in presence', () => {
  const body = { teamId: room.id, client: a, activity: playing };
  expect(teamSync.safeParse(body).success).toBe(true);
  expect(teamSync.safeParse({ ...body, activity: { ...playing, opponent: 'x' } }).success).toBe(
    false,
  );
  expect(
    teamSync.safeParse({
      ...body,
      command: { type: 'lobby', id: a, lobbyId: 'https://example.net' },
    }).success,
  ).toBe(false);
});
test('Online projection knows Bo1 results, Bo3 sideboarding, set completion and private ownership', () => {
  const id = crypto.randomUUID(),
    packets = gamePackets(crypto.randomUUID(), id, 6);
  const values: Signal[] = [];
  const observe = teamObserver(v => values.push(v));
  const lobby = JSON.parse(packets[0].slice(2))[1];
  const feed = () => observe('42' + JSON.stringify(['lobbystate', lobby]));
  observe(packets.join('\x1e'));
  expect(values.at(-1)?.finished).toBe(true);
  Object.assign(lobby, {
    gameOngoing: true,
    gameFormat: 'premier',
    winHistory: { gamesToWinMode: 'bestOfThree', currentGameNumber: 1, winsPerPlayer: { home: 1 } },
  });
  feed();
  observe(packets[3]);
  expect(values.at(-1)).toMatchObject({
    playing: true,
    finished: false,
    details: { round: 6, bestOf: 3, leader: '4841169874' },
  });
  const safe = JSON.stringify(values);
  for (const hidden of ['Test player', 'Other person', 'secret', 'private', 'hidden', 'marine', id])
    expect(safe).not.toContain(hidden);
  lobby.winHistory.winsPerPlayer.home = 2;
  feed();
  expect(values.at(-1)?.finished).toBe(true);
  Object.assign(lobby, {
    id: crypto.randomUUID(),
    gameOngoing: false,
    isPrivate: true,
    gameType: 'privateLobby',
    lobbyOwnerId: 'home',
    winHistory: { gamesToWinMode: 'bestOfThree' },
    connectionLink: 'https://example.net/lobby?lobbyId=' + id,
  });
  feed();
  expect(values.at(-1)?.privateLobby).toBeUndefined();
  lobby.connectionLink = 'https://karabast.net/lobby?lobbyId=' + lobby.id;
  feed();
  expect(values.at(-1)?.privateLobby).toMatchObject({ id: lobby.id, owner: true, bestOf: 3 });
  const count = values.length;
  feed();
  expect(values).toHaveLength(count);
  observe.reset();
  feed();
  expect(values).toHaveLength(count + 1);
});
test('The participating tabs can open and join while unrelated tabs are busy', () => {
  const { host, guest, send, id } = fixture();
  send('a', crypto.randomUUID(), { state: 'busy' });
  const spectator = crypto.randomUUID();
  send('b', spectator, { state: 'busy' });
  guest({ type: 'accept', id });
  expect(host().invitation?.other.state).toBe('available');
  expect(host({ type: 'open', id }).invitation?.status).toBe('opening');
  const lobbyId = crypto.randomUUID();
  host({ type: 'lobby', id, lobbyId });
  expect(guest().invitation?.lobbyId).toBe(lobbyId);
  expect(send('b', spectator)?.invitation).toBeUndefined();
});

test('Target the recently focused homepage unless another tab is in a game', () => {
  for (const inGame of [true, false]) {
    const rooms = teamRooms();
    function sync(
      user: string,
      client: string,
      now: number,
      activity: Activity = available,
      focused = false,
      command?: TeamCommand,
    ) {
      return rooms.sync(
        room,
        members,
        user,
        { teamId: room.id, client, activity, focused, command },
        now,
      )!;
    }
    sync('b', b, 10, available, true);
    sync('b', c, 11, inGame ? playing : available);
    const i = sync('a', a, 12, available, true, invite).invitation!;
    expect(i.other).not.toHaveProperty('focusedAt');
    expect(sync('b', inGame ? c : b, 13).invitation?.id).toBe(i.id);
    expect(sync('b', inGame ? b : c, 14).invitation).toBeUndefined();
  }
});

test('Spectating needs a live player game, Karabast permission and the exact native link', () => {
  const id = crypto.randomUUID();
  const packets = gamePackets(crypto.randomUUID(), id, 6);
  const lobby = JSON.parse(packets[0].slice(2))[1];
  const link = 'https://karabast.net/spectate?lobbyId=' + id;
  Object.assign(lobby, {
    gameOngoing: true,
    gameFormat: 'premier',
    isPrivate: true,
    settings: { allowSpectators: true },
    winHistory: { gamesToWinMode: 'bestOfThree', currentGameNumber: 1, winsPerPlayer: { home: 0 } },
  });
  const values: Signal[] = [];
  const observe = teamObserver(value => values.push(value));
  const feed = () => observe('42' + JSON.stringify(['lobbystate', lobby]));
  const offered = () => values.at(-1)?.spectateLobbyId;
  for (const bad of [
    undefined,
    link + '&player=true',
    link.replace(id, crypto.randomUUID()),
    link.replace('karabast.net', 'example.com'),
    link.replace('/spectate?', '/lobby?'),
  ]) {
    lobby.spectateLink = bad;
    feed();
    observe(packets[1]);
    expect(offered()).toBeUndefined();
  }
  lobby.spectateLink = link;
  lobby.settings.allowSpectators = false;
  feed();
  expect(offered()).toBeUndefined();
  lobby.settings.allowSpectators = true;
  feed();
  expect(offered()).toBe(id);
  expect(JSON.stringify(values)).not.toContain('https://');
  observe(packets[3]);
  expect(values.at(-1)?.playing).toBe(true);
  expect(offered()).toBeUndefined();
  feed();
  expect(offered()).toBeUndefined();
  lobby.gameOngoing = false;
  lobby.winHistory.currentGameNumber = 2;
  feed();
  expect(offered()).toBeUndefined();
  lobby.gameOngoing = true;
  feed();
  expect(offered()).toBeUndefined();
  observe(packets[2]);
  expect(offered()).toBe(id);
  const players = lobby.users;
  lobby.users = [];
  feed();
  expect(offered()).toBeUndefined();
  lobby.users = players;
  feed();
  observe(packets[2]);
  expect(offered()).toBe(id);
  lobby.winHistory.winsPerPlayer.home = 2;
  feed();
  expect(offered()).toBeUndefined();
});

test('Only a current teammate can resolve a live spectator reference, including while appearing offline', () => {
  const rooms = teamRooms();
  let time = 1;
  const lobby = crypto.randomUUID();
  const broadcast = (spectateLobbyId?: string) =>
    rooms.sync(
      room,
      members,
      'b',
      { teamId: room.id, client: b, activity: playing, spectateLobbyId },
      time,
    )!;
  const view = (command?: TeamCommand, roster = members) =>
    rooms.sync(
      room,
      roster,
      'a',
      { teamId: room.id, client: a, activity: { state: 'offline' }, command },
      time,
    );
  broadcast(lobby);
  const roster = view()!;
  const key = roster.members.find(m => m.id === 'b')!.spectateKey!;
  expect(key).toBeTruthy();
  expect(JSON.stringify(roster)).not.toContain(lobby);
  const watch = { type: 'spectate' as const, target: 'b', key };
  expect(view(watch)?.spectateLobbyId).toBe(lobby);
  expect(view({ ...watch, target: 'c' })?.spectateLobbyId).toBeUndefined();
  expect(view(watch, members.slice(1))).toBeUndefined();
  broadcast(lobby);
  expect(view(watch)?.spectateLobbyId).toBe(lobby);
  expect(
    JSON.stringify(
      rooms.sync(
        room,
        members,
        'a',
        { teamId: room.id, client: a, activity: available, command: invite },
        time,
      ),
    ),
  ).not.toContain(lobby);
  broadcast();
  expect(view(watch)?.spectateLobbyId).toBeUndefined();
  broadcast(lobby);
  expect(view(watch)?.spectateLobbyId).toBeUndefined();
  const latest = () => ({ ...watch, key: view()!.members[0].spectateKey! });
  const old = latest();
  broadcast(crypto.randomUUID());
  expect(view(old)?.spectateLobbyId).toBeUndefined();
  expect(view(latest(), [members[0], members[2]])?.spectateLobbyId).toBeUndefined();
  broadcast(lobby);
  const expired = latest();
  time += 76000;
  expect(view(expired)?.spectateLobbyId).toBeUndefined();
});

test('A spectator request cannot transport an arbitrary URL or publish from an idle tab', () => {
  const body = {
    teamId: room.id,
    client: b,
    activity: playing,
    spectateLobbyId: crypto.randomUUID(),
  };
  expect(teamSync.safeParse(body).success).toBe(true);
  expect(teamSync.safeParse({ ...body, activity: available }).success).toBe(false);
  expect(teamSync.safeParse({ ...body, spectateLobbyId: 'https://example.net' }).success).toBe(
    false,
  );
  expect(
    teamSync.safeParse({
      ...body,
      command: { type: 'spectate', target: 'a', key: 'https://example.net' },
    }).success,
  ).toBe(false);
});

test('A spectator click racing an invitation preserves the invitation and deck binding', () => {
  const { host, guest, id, rooms } = fixture();
  rooms.sync(
    room,
    members,
    'c',
    {
      teamId: room.id,
      client: c,
      activity: playing,
      spectateLobbyId: crypto.randomUUID(),
    },
    0,
  );
  const key = host().members.find(member => member.id === 'c')!.spectateKey!;
  expect(key).toBeTruthy();
  const cmd = { type: 'spectate' as const, target: 'c', key };
  for (const result of [host(cmd), guest(cmd)]) {
    expect(result.invitation?.id).toBe(id);
    expect(result.spectateLobbyId).toBeUndefined();
    expect(result.error).toBe('Finish your invitation before spectating.');
  }
});

test('Worker sends spectator IDs only when spectator sharing is enabled and accepts watch commands from the panel', () => {
  const incoming = { activity: playing, spectateLobbyId: a };
  const prefs = { teamId: room.id, show: true, online: true, details: false };
  const on = { ...prefs, spectate: true };
  expect(teamPayload(prefs, b, incoming).data?.spectateLobbyId).toBeUndefined();
  expect(teamPayload(on, b, incoming).data?.spectateLobbyId).toBe(a);
  expect(teamPayload(on, b, incoming).data?.activity).toEqual({ state: 'playing' });
  expect(teamPayload({ ...on, online: false }, b, incoming).data?.spectateLobbyId).toBeUndefined();
  expect(
    teamPayload(on, b, { ...incoming, activity: available }).data?.spectateLobbyId,
  ).toBeUndefined();
  const command = { type: 'spectate' as const, target: 'b', key: c };
  const msg = { ...incoming, home: true, command };
  expect(teamPayload({ ...prefs, online: false }, b, msg).data?.command).toEqual(command);
  expect(teamPayload({ ...prefs, show: false }, b, msg).data?.command).toBeUndefined();
  expect(teamPayload(prefs, b, { ...msg, home: false }).data?.command).toBeUndefined();
});

test('Pushes are read-only and bound to the exact participant tab', () => {
  const rooms = teamRooms();
  const send = (user: string, client: string, command?: TeamCommand) =>
    rooms.sync(
      room,
      members,
      user,
      { teamId: room.id, client, activity: available, command },
      1000,
    )!;
  send('b', b);
  send('b', c);
  const target = send('a', a, invite).invitation!;
  const guest = rooms.view(room, members, 'b', b)?.invitation ? b : c;
  expect(rooms.view(room, members, 'b', guest)?.invitation?.status).toBe('pending');
  expect(rooms.view(room, members, 'b', guest === b ? c : b)?.invitation).toBeUndefined();
  expect(rooms.view(room, members, 'stranger', guest)).toBeUndefined();
  const id = target.id;
  send('b', guest, { type: 'accept', id });
  send('a', a, { type: 'open', id });
  const lobbyId = crypto.randomUUID();
  send('a', a, { type: 'lobby', id, lobbyId });
  expect(rooms.view(room, members, 'b', guest)?.invitation?.lobbyId).toBe(lobbyId);
  for (const view of [
    rooms.view(room, members, 'a', a),
    rooms.view(room, members, 'b', guest === b ? c : b),
    rooms.view(room, members, 'c', c),
  ]) {
    expect(JSON.stringify(view)).not.toContain(lobbyId);
  }
  expect(rooms.touch(room.id, 'a', guest, 60000)).toBe(false);
  expect(rooms.touch(room.id, 'b', guest, 60000)).toBe(true);
  expect(rooms.leave(room.id, 'a', guest, 60000)).toBe(false);
  expect(rooms.prune(76001)).toEqual([room.id]);
  expect(rooms.view(room, members, 'b', guest)?.invitation?.status).toBe('expired');
  expect(rooms.leave(room.id, 'b', guest, 76002)).toBe(true);
});

test('WebSocket sync uses the existing strict privacy contract', () => {
  const input = { teamId: room.id, client: a, activity: available };
  const frame = { v: 1, type: 'team.sync', input };
  expect(teamSocketMessage.safeParse(frame).success).toBe(true);
  for (const other of [
    { ...frame, v: 2 },
    { ...frame, ticket: a },
    { ...frame, input: { ...input, deck: 'private' } },
    { ...frame, input: { ...input, spectateLobbyId: c } },
    { v: 1, type: 'team.ping', client: a },
  ]) {
    expect(teamSocketMessage.safeParse(other).success).toBe(false);
  }
});

test('server countdown survives a client clock several minutes fast or slow', () => {
  for (const now of [1_000, 900_000]) {
    const value = localWindow(
      { serverNow: 400_000, deadline: 520_000, expiresAt: 940_000, paused: false },
      now,
    );
    expect(value.deadline - now).toBe(120_000);
    expect(value.expiresAt - now).toBe(540_000);
  }
});

test('maintenance drains existing pairs and blocks new invites or spectator handoffs', () => {
  const { rooms, send, host, guest, id } = fixture();
  const window = { deadline: 180000, expiresAt: 600000, paused: false };
  const shared = {
    teamId: room.id,
    client: c,
    activity: playing,
    spectateLobbyId: crypto.randomUUID(),
  };
  rooms.sync(room, members, 'c', shared, 0);
  const key = host().members.find(m => m.id === 'c')!.spectateKey!;
  expect(key).toBeTruthy();
  rooms.setMaintenance(window, 0);
  expect(host().members.find(m => m.id === 'c')!.spectateKey).toBeUndefined();
  expect(rooms.view(room, members, 'a', a)?.maintenance).toEqual(window);
  expect(send('c', c, available, invite)?.error).toContain('maintenance');
  expect(host({ type: 'spectate', target: 'c', key }).error).toContain('maintenance');
  expect(guest({ type: 'accept', id }).invitation?.status).toBe('accepted');
  host({ type: 'open', id });
  const lobbyId = crypto.randomUUID();
  host({ type: 'lobby', id, lobbyId });
  expect(guest({ type: 'joined', id, lobbyId }).invitation?.status).toBe('joined');
  expect(rooms.stats(0).waiting.ready).toBe(0);
  rooms.setMaintenance(undefined);
  expect(host().maintenance).toBeUndefined();
});

for (const stage of ['pending', 'accepted', 'opening', 'ready'] as const) {
  test('zero clears ' + stage + ' pairs without ending a game or exposing lobby IDs', () => {
    const { rooms, host, guest, id } = fixture();
    const lobbyId = crypto.randomUUID();
    if (stage !== 'pending')
      guest({ type: 'accept', id }, stage === 'accepted' ? playing : available);
    if (stage === 'opening' || stage === 'ready') host({ type: 'open', id });
    if (stage === 'ready') host({ type: 'lobby', id, lobbyId });
    expect(rooms.stats(0).waiting[stage]).toBe(1);
    expect(rooms.stats(0).online).toBe(2);
    expect(JSON.stringify(rooms.stats(0))).not.toContain(lobbyId);
    rooms.setMaintenance({ deadline: 1000, expiresAt: 421000, paused: true }, 1000);
    expect(rooms.stats(1000).waiting[stage]).toBe(0);
    if (stage === 'accepted') expect(rooms.stats(1000).playing).toBe(1);
    expect(guest().invitation?.status).toBe('cancelled');
    expect(guest().invitation?.lobbyId).toBeUndefined();
    expect(host({ type: 'lobby', id, lobbyId }).error).toContain('maintenance');
    rooms.setMaintenance(undefined);
    expect(guest({ type: 'joined', id, lobbyId }).error).toContain('no longer available');
  });
}
