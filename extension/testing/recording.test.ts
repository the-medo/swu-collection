import { teamReplay } from '../../server/lib/karabast-recordings/teamReplay.ts';
import { expect, test } from 'bun:test';
import { observer, type Observation } from '../src/capture.ts';
import { advanceRecording, observationSchema, type Draft } from '../src/session.ts';
import { recordingSchema, maxFrames, reachedRoundTwo } from '../../shared/karabast/recording.ts';
import { panelView } from '../src/panel.ts';
import {
  browserResult,
  observedMetrics,
  resolveCompanionMetrics,
  resolveRecording,
} from '../../server/lib/karabast-recordings/results.ts';
import { karabastView } from '../../frontend/src/components/app/crossfire/karabastView.ts';
import { gamePackets } from './game.ts';

const now = new Date().toISOString();
function game() {
  const events: Observation[] = [];
  const receive = observer(e => events.push(e));
  const packets = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  receive(packets.join('\x1e'));
  return events.map(e => observationSchema.parse(e));
}
function complete() {
  let current: Draft | undefined;
  for (const event of game()) current = advanceRecording(current, event, now);
  return recordingSchema.parse(current);
}
test('visible states reach the read-only board without private faces, names, chat or links', () => {
  const recording = complete();
  expect(recording.frames).toHaveLength(3);
  expect(JSON.stringify(recording)).not.toMatch(/secret|hidden|private|Test player|Other person/);
  const replay = resolveRecording(recording, uid =>
    uid === '4317911650' ? 'battlefield-marine' : (uid ?? null),
  );
  const final = karabastView(replay, 2, {});
  expect(final.decision).toBeNull();
  expect(final.cards.find(c => c.id === 'secondBase')?.damage).toBe(30);
  expect(final.cards.find(c => c.controller === 'p2' && c.zone === 'resources')?.face).toBeNull();
  expect(observedMetrics(replay)['1900571801']).toEqual({});
  expect(observedMetrics(replay)['battlefield-marine']).toEqual({
    drawn: 2,
    resourced: 1,
    played: 1,
  });
  expect(karabastView(replay, 0, {}).cards.filter(c => c.zone === 'hand')).toHaveLength(2);
  expect(recording.match).toMatchObject({ bestOf: 1, wins: 1, status: 'complete' });
});
test('unknown, malformed and spectator traffic yields no frames', () => {
  const events: Observation[] = [];
  const receive = observer(e => events.push(e));
  const [lobby, ...boards] = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  for (const input of [
    '42["gamestate",broken',
    '42["chat",{}]',
    lobby.replace('minDeckSize', 'other'),
    ...boards,
  ])
    receive(input);
  expect(events).toHaveLength(0);
});
test('schema rejects unknown fields, opponent private cards and repeated physical references', () => {
  const r = complete();
  expect(recordingSchema.safeParse({ ...r, accessToken: 'secret' }).success).toBe(false);
  const hand = r.frames[0].cards.find(c => c.zone === 'hand')!;
  hand.player = 'p2';
  expect(recordingSchema.safeParse(r).success).toBe(false);
  hand.player = 'p1';
  r.frames[0].cards.push(hand);
  expect(recordingSchema.safeParse(r).success).toBe(false);
});
test('duplicate packets, mid-game starts, BO1 conversion, forfeit and rematch', () => {
  const events = game();
  const end = events[3];
  if (end.kind !== 'board') throw Error();
  const first = advanceRecording(undefined, end, now)!;
  expect(first.partial).toBe(true);
  const match = { ...end.match, bestOf: 3 as const, wins: 1 };
  const second = advanceRecording(
    first,
    { kind: 'score', lobbyId: end.lobbyId, match, gameNumber: 2 },
    now,
  )!;
  expect(second.match.status).toBe('in-progress');
  const next = { ...end, gameId: crypto.randomUUID(), outcome: null, gameNumber: 2, match };
  const playing = advanceRecording(second, next, now)!;
  expect(advanceRecording(playing, next, now)).toBe(playing);
  expect(playing.seriesId).toBe(first.gameId);
  const done = advanceRecording(playing, { ...next, outcome: 'loss' }, now)!;
  const forfeited = advanceRecording(
    done,
    {
      kind: 'score',
      gameNumber: 2,
      lobbyId: end.lobbyId,
      match: { ...match, status: 'complete', outcome: 'win', reason: 'forfeit' },
    },
    now,
  )!;
  expect(forfeited.match.reason).toBe('forfeit');
  const fresh = advanceRecording(
    forfeited,
    { ...next, gameId: crypto.randomUUID(), gameNumber: 1 },
    now,
  )!;
  expect(fresh.seriesId).not.toBe(first.seriesId);
});

test('BO3 score updates settle the last game even after entering sideboarding', () => {
  const events: Observation[] = [];
  const receive = observer(e => events.push(e));
  const [lobby, ...boards] = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  const state = JSON.parse(lobby.slice(2))[1];
  function update(n: number, wins: number, setEndResult?: object) {
    state.winHistory = {
      gamesToWinMode: 'bestOfThree',
      currentGameNumber: n,
      winsPerPlayer: { home: wins, away: 0 },
      setEndResult,
    };
    receive('42' + JSON.stringify(['lobbystate', state]));
  }
  update(1, 0);
  receive(boards.join('\x1e'));
  update(1, 1);
  let current: Draft | undefined;
  for (const event of events)
    current = advanceRecording(current, observationSchema.parse(event), now);
  expect(current?.match).toMatchObject({
    bestOf: 3,
    status: 'in-progress',
    outcome: null,
    wins: 1,
  });
  for (const [reason, outcome] of [
    [{ endedReason: 'concede', concedingPlayerId: 'home' }, 'loss'],
    [{ endedReason: 'onePlayerLobbyTimeout', timeoutPlayerId: 'away' }, 'win'],
    [{ endedReason: 'bothPlayersLobbyTimeout' }, null],
  ] as const) {
    update(2, 1, reason);
    const next = advanceRecording(current, observationSchema.parse(events.at(-1)), now);
    expect(next?.match).toMatchObject({ status: outcome ? 'complete' : 'abandoned', outcome });
    expect(next?.gameNumber).toBe(1);
  }
  update(1, 2, { endedReason: 'wonTwoGames' });
  expect(
    advanceRecording(current, observationSchema.parse(events.at(-1)), now)?.match,
  ).toMatchObject({ status: 'complete', reason: 'score', outcome: 'win' });
});

test('public credits, draw, and partial games preserve visibility and uncertainty', () => {
  const frames: Observation[] = [];
  const receive = observer(e => frames.push(e));
  const packets = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  receive(packets[0]);
  const last = JSON.parse(packets.at(-1)!.slice(2));
  last[1].players.away.credits = [{ uuid: 'publicCredit', id: 'secret' }];
  last[1].winners.push('Other person');
  receive('42' + JSON.stringify(last));
  const recording = recordingSchema.parse(
    advanceRecording(undefined, observationSchema.parse(frames.at(-1)), now),
  );
  expect(recording.outcome).toBe('draw');
  expect(recording.frames[0].cards.find(c => c.ref === 'publicCredit')).toMatchObject({
    uid: 'credit',
    player: 'p2',
  });
  expect(JSON.stringify(recording)).not.toContain('secret');
  expect(observedMetrics(resolveRecording(recording, uid => uid ?? null))).toEqual({});
});

test('v2 timestamps visible changes, preserves confirmed actions and ignores repeated batches', () => {
  const [lobby, setup, action, end] = game();
  let draft = advanceRecording(undefined, lobby, now);
  const start = '2026-01-02T03:04:05.000Z',
    middle = '2026-01-02T03:04:07.000Z',
    finish = '2026-01-02T03:04:10.000Z';
  draft = advanceRecording(draft, setup, start);
  draft = advanceRecording(draft, action, middle);
  expect(advanceRecording(draft, action, finish)).toBe(draft);
  draft = advanceRecording(draft, end, finish)!;
  expect(advanceRecording(draft, end, finish)).toBe(draft);
  expect(draft.frames.map(f => f.at)).toEqual([start, middle, finish]);
  expect(draft.frames[1]).toMatchObject({ round: 1, roundSource: 'karabast' });
  expect(draft.frames[2].actions).toMatchObject([
    { actor: 'p1', type: 'attack', source: 'marine', targets: ['secondBase'] },
    { type: 'damage', amount: 30, sources: ['marine'], target: 'secondBase', batch: 0, seq: 0 },
  ]);
  expect(draft.mulligan).toEqual({
    original: ['4317911650', '4317911650'],
    decision: 'keep',
    replacement: null,
  });
  const replay = resolveRecording(recordingSchema.parse(draft), u => u ?? null);
  expect(karabastView(replay, 2, {}).events.filter(e => e.type === 'damage')).toHaveLength(1);
  expect(karabastView(replay, 2, {}).events.find(e => e.type === 'attack')?.cards).toHaveLength(2);
  draft.frames[1].at = '2025-01-01T00:00:00.000Z';
  expect(recordingSchema.safeParse(draft).success).toBe(false);
});

test('redraw, effect targets, costs, physical resources and animation sources are projected safely', () => {
  const [lobby, setup] = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  let draft: Draft | undefined;
  const receive = observer(e => {
    draft = advanceRecording(draft, observationSchema.parse(e), now);
  });
  receive(lobby);
  receive(setup);
  const wire = JSON.parse(setup.slice(2));
  const packet = wire[1],
    player = { type: 'player', id: 'home' },
    hand = packet.players.home.cardPiles.hand;
  hand[0] = { id: '1900571801', uuid: 'event', type: 'event' };
  hand[1] = { id: '6472095064', uuid: 'other', type: 'event' };
  const send = (messages: unknown[]) => {
    packet.messageOffset = packet.totalMessages;
    packet.totalMessages += messages.length;
    packet.newMessages = messages.map(message => ({ message }));
    receive('42' + JSON.stringify(wire));
  };
  send([[player, ' will mulligan']]);
  expect(draft!.mulligan).toEqual({
    original: ['4317911650', '4317911650'],
    decision: 'redraw',
    replacement: ['1900571801', '6472095064'],
  });
  packet.phase = 'action';
  packet.players.home.cardPiles.resources = [hand.pop()];
  packet.players.home.availableResources = 1;
  send([{ alert: { type: 'notification', message: ['Round: 7 - Action Phase'] } }]);
  packet.players.home.cardPiles.resources[0].exhausted = true;
  packet.players.home.availableResources = 0;
  packet.players.home.cardPiles.discard = [hand.pop()];
  packet.winners = ['Test player'];
  packet.newAnimations = [
    {
      kind: 'damage',
      seq: 0,
      batch: 1,
      sourceCardIds: ['event', 'hidden'],
      cardId: 'secondBase',
      amount: 2,
    },
    { kind: 'defeat', seq: 1, batch: 1, cardId: 'hidden' },
  ];
  packet.totalAnimations = 2;
  const card = (uuid: string) => ({ type: 'card', uuid, name: 'private' });
  send([
    [player, ' plays ', card('event'), ', paying 1 resource'],
    [player, ' uses ', card('homeLeader'), ' to exhaust ', card('awayLeader')],
    [{ type: 'playerChat', id: 'home' }, ' plays ', card('event')],
    [player, ' uses ', card('hidden'), ' to target ', card('other')],
  ]);
  expect(draft!.frames.at(-1)).toMatchObject({
    round: 7,
    actions: [
      { type: 'play', source: 'event', paid: 1 },
      { type: 'ability', source: 'homeLeader', targets: ['awayLeader'] },
      { type: 'damage', sources: ['event'], amount: 2 },
      { type: 'resourcesExhausted', actor: 'p1', refs: ['other'], amount: 1 },
    ],
  });
  expect(JSON.stringify(draft)).not.toMatch(/hidden|private|secret/);
  const replay = resolveRecording(recordingSchema.parse(draft), u => u ?? null);
  expect(observedMetrics(replay)['1900571801'].played).toBe(1);
  expect(karabastView(replay, 3, {}).round).toBe(7);
});

test('a rollback restores an earlier position for stats and keeps the original playback', () => {
  const [, setup, play] = game();
  if (setup.kind !== 'board' || play.kind !== 'board') throw Error();
  const original = advanceRecording(undefined, setup, now)!;
  const start = {
    ...setup,
    frame: { ...setup.frame, phase: 'action' as const },
    signals: { ...setup.signals, round: 1 },
  };
  const before = advanceRecording(original, start, now);
  const played = advanceRecording(before, play, now);
  const rollback = {
    ...start,
    outcome: 'win' as const,
    signals: { actions: [], epoch: 1, messageOffset: 4, totalMessages: 5 },
  };
  const draft = advanceRecording(played, rollback, now)!;
  expect(draft.frames.at(-1)?.undo?.toSequence).toBe(1);
  expect(draft.partial).toBe(false);
  const replay = resolveRecording(recordingSchema.parse(draft), u => u ?? null);
  expect(replay.frames).toHaveLength(4);
  expect(observedMetrics(replay)['4317911650']).toEqual({ drawn: 2 });
  const unknown = advanceRecording(
    played,
    { ...rollback, frame: { ...rollback.frame, claimed: true } },
    now,
  )!;
  expect(unknown.frames.at(-1)?.undo?.toSequence).toBeNull();
  expect(unknown.partial).toBe(true);
  expect(observedMetrics(resolveRecording(recordingSchema.parse(unknown), u => u ?? null))).toEqual(
    {},
  );
});

test('only actual rollback alerts trigger an undo on servers without animation epochs', () => {
  const packets = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  const events: Observation[] = [];
  const receive = observer(e => events.push(e));
  receive(packets[0]);
  const wire = JSON.parse(packets[1].slice(2));
  for (const text of [
    ' has requested to undo',
    ' has denied the undo request',
    ' has rolled back to the start of the action phase (round 4)',
  ]) {
    wire[1].newMessages = [
      {
        message: {
          alert: { type: 'notification', message: [{ type: 'player', id: 'home' }, text] },
        },
      },
    ];
    receive('42' + JSON.stringify(wire));
  }
  expect(
    events.flatMap(e => (e.kind === 'board' && e.signals.rollback ? [e.signals.rollback] : [])),
  ).toEqual([{ actor: 'p1', kind: 'phase', round: 4, logIndex: 0 }]);
});

test('deck and version follow a matching list across games, with count-aware sideboard changes', () => {
  const [, first] = game();
  if (first.kind !== 'board' || !first.deck) throw Error();
  const match = { ...first.match, bestOf: 3 as const };
  const selection = { deckId: crypto.randomUUID(), deckVersionId: crypto.randomUUID() };
  const exported = {
    selection,
    deck: {
      leader: { id: 'SOR_014', count: 1 },
      base: { id: 'SOR_022', count: 1 },
      deck: [
        { id: 'SOR_095', count: 2 },
        { id: 'SOR_092', count: 1 },
      ],
      sideboard: [{ id: 'SOR_078', count: 2 }],
    },
  };
  const original = advanceRecording(undefined, { ...first, match, outcome: 'win' }, now, exported)!;
  expect(original.selection).toEqual(selection);
  const deck = structuredClone(first.deck);
  const incoming = deck.sideboard.pop()!,
    outgoing = deck.main.find(c => c.code === 'SOR_095')!;
  deck.main.push(incoming);
  deck.sideboard.push({ ...outgoing, count: 1 });
  outgoing.count--;
  const next = { ...first, deck, match, gameNumber: 2, gameId: crypto.randomUUID() };
  const gameTwo = advanceRecording(original, next, now)!;
  expect(gameTwo.sideboarding).toEqual({ in: [incoming], out: [{ ...outgoing, count: 1 }] });
  expect(gameTwo.selection).toEqual(selection);
  expect(original.deck!.main.find(c => c.code === 'SOR_095')?.count).toBe(2);
  const changed = advanceRecording(
    original,
    { ...next, deck: { ...deck, sideboard: [] } },
    now,
    exported,
  )!;
  expect(changed.sideboarding).toBeNull();
  expect(changed.selection).toBeNull();
  const unavailable = advanceRecording(original, { ...next, deck: null }, now, exported)!;
  expect(unavailable.sideboarding).toBeNull();
  expect(unavailable.selection).toBeNull();
});

test('v1 uploads and playback retain legacy phase counting and estimated metrics', () => {
  const frames = game().flatMap(e => (e.kind === 'board' ? [e.frame] : []));
  const { gameId, lobbyId, seriesId, match, startedAt, finishedAt, format, outcome, gameNumber } =
    complete();
  const legacy = recordingSchema.parse({
    gameId,
    lobbyId,
    seriesId,
    match,
    startedAt,
    finishedAt,
    format,
    outcome,
    gameNumber,
    version: 1,
    partial: false,
    deckUids: ['legacy'],
    frames: [...frames, { ...frames[2], phase: 'regroup' }, frames[2]],
  });
  const replay = resolveRecording(legacy, u => u ?? null);
  expect(karabastView(replay, 4, {}).round).toBe(2);
  expect(observedMetrics(replay).legacy).toEqual({});
});

test('initiative uses only the surviving branch and ambiguous rewinds disable estimates', () => {
  const [, setup, play] = game();
  if (setup.kind !== 'board' || play.kind !== 'board') throw Error();
  const original = advanceRecording(undefined, setup, now)!;
  const played = advanceRecording(original, play, now);
  const rollback = advanceRecording(played, { ...setup, signals: { epoch: 1, actions: [] } }, now)!;
  const updated = advanceRecording(
    rollback,
    {
      ...play,
      frame: { ...play.frame, initiative: 'p2' },
      signals: { epoch: 1, actions: [] },
      outcome: 'win',
    },
    now,
  );
  const replay = resolveRecording(recordingSchema.parse(updated), uid => uid ?? null);
  expect(browserResult('owner', replay, uid => uid ?? null).hasInitiative).toBe(false);
  const actionOnly = advanceRecording(
    played,
    {
      ...play,
      signals: {
        epoch: 0,
        actions: [{ type: 'ability', actor: 'p1', source: 'marine', targets: [] }],
      },
    },
    now,
  );
  const ambiguous = advanceRecording(
    actionOnly,
    { ...play, signals: { epoch: 1, actions: [] } },
    now,
  );
  expect(ambiguous?.partial).toBe(true);
  expect(ambiguous?.frames.at(-1)?.undo?.toSequence).toBeNull();
});

test('private notes and bookmarks stay with their game through a score change and rematch', () => {
  const events = game();
  const end = events.at(-1)!;
  if (end.kind !== 'board') throw Error('Missing final board');
  let current: Draft | undefined;
  for (const event of events) current = advanceRecording(current, event, now);
  const draft = current!;
  draft.note = 'Keep this opening';
  draft.bookmarks = [{ sequence: 1, label: 'Turn one' }];
  const match = { ...end.match, bestOf: 3 as const, wins: 1 };
  const corrected = advanceRecording(
    draft,
    { kind: 'score', gameNumber: 2, lobbyId: draft.lobbyId, match },
    now,
  )!;
  expect(panelView('owner', corrected)).toMatchObject({
    note: draft.note,
    count: 1,
    summary: { game: 1, outcome: 'win', plays: 1, resources: 1, you: 30, opponent: 0, match },
  });
  const next = advanceRecording(
    corrected,
    { ...end, gameId: crypto.randomUUID(), gameNumber: 2, match, outcome: null },
    now,
  )!;
  expect(panelView('owner', next)).toMatchObject({ note: '', count: 0, summary: null });
  const duplicate = [...draft.bookmarks, ...draft.bookmarks];
  expect(recordingSchema.safeParse({ ...draft, bookmarks: duplicate }).success).toBe(false);
  expect(recordingSchema.safeParse({ ...draft, note: 'bad\0note' }).success).toBe(false);
});

test('the frame limit preserves the latest bookmark and the terminal board', () => {
  const events = game();
  const end = events.at(-1)!;
  let current: Draft | undefined;
  for (const event of events.slice(0, -1)) current = advanceRecording(current, event, now);
  const prior = current!;
  prior.frames = Array.from({ length: maxFrames }, (_, sequence) => ({
    ...prior.frames.at(-1)!,
    sequence,
  }));
  prior.bookmarks = [{ sequence: maxFrames - 1, label: 'Critical play' }];
  const draft = advanceRecording(prior, end, now)!;
  expect(draft.frames).toHaveLength(maxFrames);
  expect(draft.frames.at(-2)?.sequence).toBe(maxFrames - 1);
  expect(draft.frames.at(-1)?.sequence).toBe(maxFrames);
  expect(draft.partial).toBe(true);
  expect(recordingSchema.safeParse(draft).success).toBe(true);
});

test('only games finishing in round two or later are queued, including after undo', () => {
  const [, setup, play, end] = game();
  if (setup.kind !== 'board' || play.kind !== 'board' || end.kind !== 'board') throw Error();
  const start = advanceRecording(undefined, setup, now)!;
  const first = advanceRecording(start, play, now)!;
  const finished = advanceRecording(first, end, now)!;
  expect(panelView('owner', start)).toMatchObject({ skipped: false, pending: false });
  expect(panelView('owner', finished)).toMatchObject({ skipped: true, pending: false });
  expect(reachedRoundTwo(start)).toBe(false);
  const regroup = advanceRecording(
    first,
    {
      ...play,
      frame: { ...play.frame, phase: 'regroup' },
      signals: { actions: [] },
    },
    now,
  )!;
  const second = advanceRecording(regroup, { ...end, signals: { actions: [] } }, now)!;
  expect(panelView('owner', second)).toMatchObject({ round: 2, skipped: false, pending: true });
  const undone = advanceRecording(
    second,
    {
      ...end,
      signals: { actions: [], rollback: { actor: 'p1', kind: 'phase', round: 1 } },
    },
    now,
  )!;
  expect(panelView('owner', undone)).toMatchObject({ round: 1, skipped: true, pending: false });
  const unknown = advanceRecording(undefined, { ...end, signals: { actions: [] } }, now)!;
  expect(panelView('owner', unknown)).toMatchObject({ round: null, partial: true, skipped: true });
  expect(reachedRoundTwo({ version: 1, frames: [play.frame, end.frame] })).toBe(false);
  expect(
    reachedRoundTwo({ version: 1, frames: [{ ...play.frame, phase: 'regroup' }, end.frame] }),
  ).toBe(true);
});

test('the current board round wins over stale phase announcements', () => {
  const events: Observation[] = [];
  const [lobby, setup, action] = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  const packet = JSON.parse(action.slice(2));
  packet[1].roundNumber = 2;
  observer(e => events.push(e))([lobby, setup, '42' + JSON.stringify(packet)].join('\x1e'));
  expect(events.at(-1)).toMatchObject({ signals: { round: 2 } });
});

test('a Weakness token on the winning board cannot swallow a round six win', () => {
  const packets = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 6);
  const end = JSON.parse(packets.pop()!.slice(2));
  end[1].players.home.cardPiles.groundArena.push({
    type: 'tokenUpgrade',
    uuid: 'weakness',
    parentCardId: 'marine',
    id: '7816991190',
    power: -1,
    hp: -1,
  });
  let draft: Draft | undefined;
  observer(event => {
    const parsed = observationSchema.safeParse(event);
    if (parsed.success) draft = advanceRecording(draft, parsed.data, now);
  })([...packets, '42' + JSON.stringify(end)].join('\x1e'));
  expect(draft?.outcome).toBe('win');
  expect(
    recordingSchema
      .parse(draft)
      .frames.at(-1)
      ?.cards.find(c => c.ref === 'weakness')?.hp,
  ).toBe(-1);
  // A base still has a nonnegative printed HP.
  const bad = structuredClone(draft!);
  bad.frames[0].cards.find(c => c.kind === 'base')!.hp = -1;
  expect(recordingSchema.safeParse(bad).success).toBe(false);
});

test('team playback retains the player view but never includes annotations or deck-only card IDs', () => {
  const personal = resolveRecording(complete(), uid => uid ?? null);
  if (personal.version !== 2) throw Error('Expected current recording');
  personal.note = 'secret-note';
  personal.bookmarks = [{ sequence: personal.frames[0].sequence, label: 'secret-mark' }];
  personal.cardIds['secret-list'] = 'secret-card';
  const team = teamReplay(personal);
  expect(JSON.stringify(team)).not.toMatch(/secret|bookmarks|private-card/);
  expect(team).toMatchObject({
    selection: null,
    deck: null,
    sideboarding: null,
    mulligan: personal.mulligan,
  });
  expect(team.frames).toEqual(personal.frames);
  for (const index of [0, 2]) {
    expect(karabastView(team, index, {})).toEqual(karabastView(personal, index, {}));
  }
  expect(personal.note).toBe('secret-note');
  expect(personal.bookmarks).toHaveLength(1);
});

test('legacy team playback omits the private list and shows only the player’s resource faces', () => {
  const game = complete();
  const legacy = recordingSchema.parse({
    version: 1,
    gameId: game.gameId,
    lobbyId: game.lobbyId,
    seriesId: game.seriesId,
    gameNumber: game.gameNumber,
    format: game.format,
    startedAt: game.startedAt,
    finishedAt: game.finishedAt,
    partial: game.partial,
    outcome: game.outcome,
    match: game.match,
    deckUids: ['secret-list'],
    frames: game.frames.map(({ phase, initiative, claimed, active, p1, p2, cards }) => ({
      phase,
      initiative,
      claimed,
      active,
      p1,
      p2,
      cards,
    })),
  });
  const team = teamReplay(resolveRecording(legacy, uid => uid ?? null));
  expect(JSON.stringify(team)).not.toMatch(/secret-list|deckUids|private-card/);
  const resources = karabastView(team, 2, {}).cards.filter(
    c => c.controller === 'p1' && c.zone === 'resources',
  );
  expect(resources).toHaveLength(game.frames[2].p1.resources);
  expect(resources[0].face?.cardId).toBe('4317911650');
  expect(
    karabastView(team, 2, {}).cards.find(c => c.controller === 'p2' && c.zone === 'resources')
      ?.face,
  ).toBeNull();
});

test('different printings of one card combine before a Companion report is saved', () => {
  expect(
    resolveCompanionMetrics(
      {
        first: { drawn: 1, played: 1 },
        second: { drawn: 2, resourced: 1 },
        undrawn: {},
      },
      () => 'marine',
    ),
  ).toEqual({ marine: { drawn: 3, played: 1, resourced: 1 } });
});
