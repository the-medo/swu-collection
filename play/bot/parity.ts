import assert from 'node:assert/strict';
import { LocalGame } from '../host/session.ts';
import { createGame, type GameState } from '../engine/index.ts';
import { drive, tournamentGame } from './benchmark.ts';
import { seeded } from './random.ts';
import { randomInput, simulate, type SimInput } from './sim.ts';

// Include every rules field, including the *contents* of Exploit rollback,
// except for the intentionally omitted journal (including its nested copy).
function withoutJournal(state: GameState): GameState {
  const playPayment = state.playPayment;
  return {
    ...state,
    facts: [],
    playPayment: playPayment && {
      ...playPayment,
      rollback: JSON.stringify(withoutJournal(JSON.parse(playPayment.rollback))),
    },
  };
}

export function parity(games = 100) {
  let decisions = 0,
    forced = 0,
    random = 0;
  const leaders = new Set<string>();
  for (let i = 0; i < games; i++) {
    const config = tournamentGame(i);
    for (const seat of config.players) leaders.add(seat.leader);
    const seed = 0x5010 + i;
    const hostRandom = seeded(seed),
      simRandom = seeded(seed),
      policy = seeded(0x1234 + i);
    const tape: [number, number][] = [];
    const game = new LocalGame(config, upper => {
      const n = hostRandom(upper);
      tape.push([upper, n]);
      return n;
    });
    let expected = game.state;
    const rng = (upper: number) => {
      const n = simRandom(upper);
      assert.deepStrictEqual(tape.shift(), [upper, n]);
      return n;
    };
    function compare(state: GameState) {
      assert.equal(tape.length, 0);
      assert.equal(state.facts.length, 0);
      assert.deepStrictEqual(withoutJournal(state), withoutJournal(expected));
    }
    function automatic(state: GameState, input: SimInput) {
      if (input.type === 'random') {
        random++;
        return;
      }
      compare(state);
      expected = game.submit(input);
      forced++;
      decisions++;
    }
    const start = createGame(config);
    let branch = simulate(start, randomInput(start, rng), rng, automatic);
    random++;
    compare(branch);
    while (!expected.result) {
      assert.ok(expected.revision < 1500, 'Nonterminating ' + config.gameId);
      const input = drive(expected, hostRandom, policy);
      assert.equal(input.type, 'decision');
      expected = game.submit(input);
      decisions++;
      branch = simulate(branch, input, rng, automatic);
      compare(branch);
    }
    assert.deepStrictEqual(branch.result, expected.result);
  }
  return { games, leaders: leaders.size, decisions, forced, random, mismatches: 0 };
}

if (import.meta.main) console.log(JSON.stringify(parity()));
