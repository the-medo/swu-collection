import { expect, test } from 'bun:test';
import { gamePackets } from '../../../extension/testing/game.ts';
import { observer, type Observation } from '../../../extension/src/capture.ts';
import { advanceRecording, observationSchema, type Draft } from '../../../extension/src/session.ts';
import { recordingSchema } from '../../../shared/karabast/recording.ts';
import { resolveRecording } from './results.ts';
import { extractStatistics } from './statistics.ts';
import { currentWindows } from './deckStatistics.ts';

function fixture() {
  const events: Observation[] = [];
  observer(e => events.push(e))(gamePackets(crypto.randomUUID(), crypto.randomUUID()).join('\x1e'));
  let current: Draft | undefined;
  for (const [i, event] of events.entries())
    current = advanceRecording(
      current,
      observationSchema.parse(event),
      new Date(1000 * i).toISOString(),
    );
  const replay = resolveRecording(recordingSchema.parse(current), uid =>
    uid === '4317911650' ? 'marine' : (uid ?? null),
  );
  if (replay.version !== 2) throw Error('Expected version 2');
  return replay;
}
test('observed card totals and round snapshots exclude ambiguous damage', () => {
  const replay = fixture();
  replay.sideboarding = {
    in: replay.deck!.main.filter(c => c.uid === '4317911650'),
    out: replay.deck!.sideboard,
  };
  replay.frames[2].actions.push(
    {
      type: 'damage',
      batch: 1,
      seq: 2,
      target: 'secondBase',
      amount: 3,
      sources: ['marine', 'homeLeader'],
    },
    { type: 'ability', actor: 'p1', source: 'marine', targets: [], paid: 2 },
    { type: 'ability', actor: 'p1', source: 'marine', targets: [], paid: 1 },
    { type: 'attack', actor: 'p2', source: 'awayLeader', targets: ['myBase'] },
  );
  const { cards, rounds } = extractStatistics(replay);
  expect(cards.find(c => c.cardId === 'marine')).toMatchObject({
    copies: 2,
    drawn: 2,
    resourced: 1,
    played: 1,
    attacks: 1,
    abilities: 2,
    paid: 3,
    firstPlayed: 1,
    damage: 30,
    boardedIn: 2,
  });
  expect(cards.find(c => c.cardId === '6472095064')).toMatchObject({
    copies: 0,
    sideboard: 2,
    boardedOut: 2,
    paid: null,
  });
  expect(rounds).toEqual([
    {
      round: 1,
      baseHp: 30,
      opponentHp: 0,
      hand: 0,
      resources: 1,
      ready: 0,
      actions: 4,
      opponentActions: 1,
      durationMs: 1000,
    },
  ]);
});
test('undo removes abandoned damage, actions and time, partial recordings contribute no rows', () => {
  const replay = fixture();
  const action = replay.frames[1];
  replay.frames.push({
    ...action,
    at: new Date(10000).toISOString(),
    sequence: 10,
    undo: { kind: 'action', actor: 'p1', toSequence: action.sequence },
  });
  const stats = extractStatistics(replay);
  expect(stats.cards.find(c => c.cardId === 'marine')).toMatchObject({
    attacks: 0,
    played: 1,
    damage: 0,
  });
  expect(stats.rounds[0]).toMatchObject({ actions: 1, opponentHp: 30, durationMs: 0 });
  expect(extractStatistics({ ...replay, partial: true })).toEqual({ cards: [], rounds: [] });
});
test('v1 recalculation preserves unknown fields and infers rounds from phases', () => {
  const replay = fixture();
  const [setup, action, end] = replay.frames.map(
    ({ phase, initiative, claimed, active, p1, p2, cards }) => ({
      phase,
      initiative,
      claimed,
      active,
      p1,
      p2,
      cards,
    }),
  );
  const { cards, rounds } = extractStatistics({
    ...replay,
    version: 1,
    deckUids: ['4317911650'],
    frames: [setup, action, { ...action, phase: 'regroup' }, end],
  });
  expect(cards.find(c => c.cardId === 'marine')).toMatchObject({
    played: 1,
    copies: null,
    firstPlayed: 1,
    damage: null,
    attacks: null,
    paid: null,
  });
  expect(rounds[0]).toMatchObject({ round: 1, durationMs: null, actions: null, opponentHp: 30 });
  expect(rounds[1]).toMatchObject({ round: 2, opponentHp: 0 });
});
test('one set can span multiple metas and formats have independent start dates', () => {
  const periods = [
    { formatName: 'Premier', name: 'After ban', set: 'B', date: '2026-03-01' },
    { formatName: 'Sealed play', name: 'Release', set: 'B', date: '2026-02-05' },
    { formatName: 'Premier', name: 'Release', set: 'B', date: '2026-02-01' },
    { formatName: 'Premier', name: 'Previous set', set: 'A', date: '2026-01-01' },
  ];
  expect(currentWindows(periods, 'meta').get('premier')).toEqual({
    name: 'After ban',
    start: '2026-03-01',
  });
  expect(currentWindows(periods, 'set').get('premier')).toEqual({ name: 'B', start: '2026-02-01' });
  expect(currentWindows(periods, 'meta').get('limited')?.start).toBe('2026-02-05');
  expect(currentWindows(periods, 'all').size).toBe(0);
});

test('missing historical mappings consistently use the visible UID', () => {
  const replay = fixture();
  delete replay.cardIds['4317911650'];
  const { cards } = extractStatistics(replay);
  expect(cards.find(c => c.cardId === '4317911650')).toMatchObject({
    played: 1,
    copies: 2,
    damage: 30,
    drawn: 2,
  });
  expect(cards.some(c => !c.cardId || c.cardId === 'undefined')).toBe(false);
});
