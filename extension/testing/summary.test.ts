import { expect, test } from 'bun:test';
import { observer, type SummaryObservation } from '../src/capture.ts';
import { advanceRecording, observationSchema, type Draft } from '../src/session.ts';
import { advanceSummary, gameSummary, summaryObservation } from '../src/summary.ts';
import {
  gameSummarySchema,
  reachedRoundTwo,
  recordingSchema,
} from '../../shared/karabast/recording.ts';
import { gamePackets } from './game.ts';

function packet(raw: string, change: (value: any) => void) {
  const event = JSON.parse(raw.slice(2));
  change(event[1]);
  return '42' + JSON.stringify(event);
}
function simulate(resultsOnly: boolean) {
  let draft: Draft | undefined;
  const summaries: SummaryObservation[] = [];
  const now = new Date().toISOString();
  const read = observer(
    event => {
      const checked = observationSchema.safeParse(event);
      if (checked.success) draft = advanceRecording(draft, checked.data, now);
      if (resultsOnly) expect(event.kind).toBe('score');
    },
    {
      resultsOnly,
      summary: event => {
        summaries.push(event);
        draft = advanceSummary(draft, summaryObservation.parse(event), now, undefined, resultsOnly);
      },
    },
  );
  return {
    read,
    summaries,
    get draft() {
      return draft!;
    },
  };
}
test('result mode projects the public matchup, tracks phase changes and excludes private content', () => {
  const [lobby, setup, action, end] = gamePackets(crypto.randomUUID(), crypto.randomUUID());
  const sim = simulate(true);
  sim.read(
    [
      lobby,
      setup,
      action,
      packet(action, p => {
        p.phase = 'regroup';
        p.newMessages = [];
      }),
      packet(end, p => {
        delete p.roundNumber;
        p.winners.push('Other person');
      }),
    ].join('\x1e'),
  );
  expect(sim.draft.frames).toHaveLength(1);
  expect(sim.draft.frames[0].cards).toHaveLength(4);
  const summary = gameSummary(sim.draft);
  expect(summary).toMatchObject({
    outcome: 'draw',
    roundNumber: 2,
    leader: '4841169874',
    opponentBase: '1055085019',
    deck: null,
  });
  expect(JSON.stringify(sim.summaries)).not.toMatch(
    /secret|playerChat|private-card|frames|hand|actions|resources|Test player/,
  );
  expect(gameSummarySchema.safeParse({ ...summary, note: 'private' }).success).toBe(false);
  expect(gameSummarySchema.safeParse({ ...summary, frames: [] }).success).toBe(false);
  expect(reachedRoundTwo(sim.draft)).toBe(true);
});
test('rejected terminal frame salvages the verified winner as a partial replay', () => {
  const [lobby, setup, action, end] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 6);
  const sim = simulate(false);
  sim.read(
    [
      lobby,
      setup,
      action,
      packet(end, p => {
        p.players.away.availableResources = 999;
      }),
    ].join('\x1e'),
  );
  const replay = recordingSchema.parse(sim.draft);
  expect(replay).toMatchObject({ outcome: 'win', partial: true });
  expect(reachedRoundTwo(replay)).toBe(true);
  expect(gameSummary(sim.draft).roundNumber).toBe(6);
  const normal = simulate(false);
  normal.read([lobby, setup, action, end].join('\x1e'));
  expect(normal.draft.partial).toBe(false);
  expect(normal.draft.frames).toHaveLength(3);
  const early = simulate(true);
  early.read(gamePackets(crypto.randomUUID(), crypto.randomUUID()).join('\x1e'));
  expect(reachedRoundTwo(early.draft)).toBe(false);
});
test('a fresh lobby result settles only its active Bo1 and yields to a real winning board', async () => {
  const [lobby, setup, action, end] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 6);
  const score = packet(lobby, p => {
    p.winHistory.lastWinnerId = 'away';
  });
  const round6 = packet(action, p => {
    p.roundNumber = 6;
  });
  const pending = simulate(false),
    board = simulate(false),
    rematch = simulate(true),
    stale = simulate(true);
  for (const sim of [pending, board, rematch]) sim.read([lobby, setup, round6, score].join('\x1e'));
  board.read(end);
  rematch.read(
    packet(setup, p => {
      p.id = crypto.randomUUID();
    }),
  );
  stale.read([score, setup, round6, score].join('\x1e'));
  await Bun.sleep(850);
  expect(pending.draft).toMatchObject({ outcome: 'loss', partial: true });
  expect(board.draft).toMatchObject({ outcome: 'win', partial: false });
  expect(rematch.draft.outcome).toBeNull();
  expect(stale.draft.outcome).toBeNull();
});

test('a repeated Bo1 winner needs fresh end evidence before settling the rematch', async () => {
  const lobbyId = crypto.randomUUID();
  const [lobby, setup, , win] = gamePackets(crypto.randomUUID(), lobbyId, 6);
  const [, next, action] = gamePackets(crypto.randomUUID(), lobbyId);
  const won = packet(lobby, p => {
    p.winHistory.lastWinnerId = 'home';
  });
  const again = packet(won, p => {
    p.rematchRequest = { initiator: 'home' };
  });
  const sim = simulate(true);
  sim.read(
    [
      lobby,
      setup,
      won,
      win,
      again,
      won,
      next,
      packet(action, p => {
        p.roundNumber = 3;
      }),
      won,
    ].join('\x1e'),
  );
  expect(sim.draft.outcome).toBeNull();
  sim.read(again);
  await Bun.sleep(850);
  expect(gameSummary(sim.draft)).toMatchObject({ outcome: 'win', roundNumber: 3 });
});

test('changing capture mode retains the lobby without keeping private positions', () => {
  const [lobby, setup, action, win] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3);
  const summaries: SummaryObservation[] = [];
  const read = observer(() => {}, { resultsOnly: false, summary: e => summaries.push(e) });
  read(lobby);
  read(setup);
  read.setResultsOnly(true);
  read(action);
  read(
    packet(win, p => {
      p.newMessages = {};
      p.phase = 'end';
    }),
  );
  expect(summaries).toHaveLength(2);
  expect(summaryObservation.parse(summaries.at(-1))).toMatchObject({
    outcome: 'win',
    phase: 'action',
    round: 3,
  });
  expect(JSON.stringify(summaries)).not.toMatch(
    /playerChat|private-card|frames|hand|actions|resources/,
  );
});

test('the fallback remembers the round after enabling recording and follows a phase rollback', () => {
  const [lobby, setup, action, win] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3);
  const summaries: SummaryObservation[] = [];
  const read = observer(() => {}, { resultsOnly: true, summary: e => summaries.push(e) });
  read(lobby);
  read(setup);
  read.setResultsOnly(false);
  read(
    packet(action, p => {
      p.roundNumber = 6;
    }),
  );
  const noRound = packet(win, p => {
    delete p.roundNumber;
  });
  read(noRound);
  expect(summaries.at(-1)?.round).toBe(6);
  read(
    packet(action, p => {
      p.animationEpoch = 1;
      p.newMessages = [
        {
          message: {
            alert: {
              message: [
                { type: 'player', id: 'home' },
                ' has rolled back to the start of the action phase (round 2)',
              ],
            },
          },
        },
      ];
    }),
  );
  read(noRound);
  expect(summaries.at(-1)?.round).toBe(2);
});

test('both modes count each play once, even when logs and moves arrive separately', () => {
  const [lobby, setup, action, end] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3);
  const event = packet(action, game => {
    game.players.home.cardPiles.groundArena = [];
    game.players.home.cardPiles.hand = JSON.parse(
      setup.slice(2),
    )[1].players.home.cardPiles.hand.slice(0, 1);
  });
  const updates = [lobby, setup, event, action, action, end].join('\x1e');
  const results = simulate(true);
  const recorded = simulate(false);
  results.read(updates);
  recorded.read(updates);
  expect(results.summaries.slice(0, -1).every(s => !s.cardMetrics)).toBe(true);
  const metrics = gameSummary(results.draft).cardMetrics;
  expect(metrics).toEqual({
    '4317911650': { drawn: 2, played: 1, resourced: 1 },
    '1900571801': {},
  });
  expect(metrics).toEqual(gameSummary(recorded.draft).cardMetrics);
  expect(results.draft.frames).toHaveLength(1);
  expect(JSON.stringify(results.draft)).not.toMatch(/secondMarine|private-card|secret|playerChat/);
});

test('results with incomplete observations, undo or missing setup omit card totals', () => {
  const [lobby, setup, action, end] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3);
  for (const updates of [
    [lobby, action, end],
    [lobby, setup, end],
    [
      lobby,
      setup,
      action,
      packet(end, game => {
        game.animationEpoch = 1;
      }),
    ],
  ]) {
    const results = simulate(true);
    results.read(updates.join('\x1e'));
    const summary = gameSummary(results.draft);
    expect(summary.outcome).toBe('win');
    expect(summary.cardMetrics).toBeUndefined();
  }
});

test('summary counters only accept bounded totals and cannot carry extra information', () => {
  const results = simulate(true);
  results.read(gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3).join('\x1e'));
  const summary = gameSummary(results.draft);
  for (const cardMetrics of [
    { abc: { drawn: -1 } },
    { abc: { played: 1.5 } },
    { abc: { resourced: 10000 } },
    { abc: { actions: [] } },
    { constructor: {} },
    Object.fromEntries(Array.from({ length: 501 }, (_, i) => [String(i), {}])),
  ])
    expect(gameSummarySchema.safeParse({ ...summary, cardMetrics }).success).toBe(false);
});

test('a late winning board fills in counters after the lobby already settled a game', async () => {
  const [lobby, setup, action, win] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3);
  const summary = simulate(true);
  const recording = simulate(false);
  const lateStart = simulate(false);
  const round = packet(action, game => {
    game.roundNumber = 3;
  });
  const result = packet(lobby, state => {
    state.winHistory.lastWinnerId = 'home';
  });
  for (const sim of [summary, recording]) sim.read([lobby, setup, round, result].join('\x1e'));
  lateStart.read([lobby, round, result].join('\x1e'));
  await Bun.sleep(850);
  expect(recording.draft.partial).toBe(true);
  expect(gameSummary(summary.draft).cardMetrics).toBeUndefined();
  for (const sim of [summary, recording]) {
    expect(sim.draft.outcome).toBe('win');
    sim.read(win);
    expect(gameSummary(sim.draft).cardMetrics?.['4317911650']).toEqual({
      drawn: 2,
      played: 1,
      resourced: 1,
    });
  }
  expect(recordingSchema.parse(recording.draft).frames).toHaveLength(3);
  lateStart.read(win);
  expect(lateStart.draft.partial).toBe(true);
  expect(gameSummary(lateStart.draft).cardMetrics).toBeNull();
});

test('a reload after choosing resources cannot report a partial starting hand', () => {
  const [lobby, setup, action, win] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3);
  const resumed = packet(setup, game => {
    const piles = game.players.home.cardPiles;
    piles.resources.push(piles.hand.pop());
  });
  for (const resultsOnly of [true, false]) {
    const sim = simulate(resultsOnly);
    sim.read([lobby, resumed, action, win].join('\x1e'));
    expect(gameSummary(sim.draft).cardMetrics).toBe(resultsOnly ? undefined : null);
    expect(sim.draft.partial).toBe(!resultsOnly);
  }
});

test('resuming a finished game invalidates the first ending’s totals after an undo', () => {
  const [lobby, setup, action, win] = gamePackets(crypto.randomUUID(), crypto.randomUUID(), 3);
  for (const resultsOnly of [true, false]) {
    const sim = simulate(resultsOnly);
    sim.read([lobby, setup, action, win].join('\x1e'));
    expect(gameSummary(sim.draft).cardMetrics?.['4317911650'].played).toBe(1);
    sim.read(
      packet(action, game => {
        // This position is absent from the replay, so the undo cannot be resolved.
        game.animationEpoch = 1;
        game.players.away.base.damage = 10;
      }),
    );
    sim.read(
      packet(win, game => {
        game.animationEpoch = 1;
        game.winners = ['Other person'];
      }),
    );
    expect(gameSummary(sim.draft)).toMatchObject({ outcome: 'loss', cardMetrics: null });
  }
});
