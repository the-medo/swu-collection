import { auditHidden } from './audit.ts';
import { LocalGame } from '../../host/session.ts';
import { IllegalInput, type GameState } from '../../engine/model.ts';
import { forcedInput } from '../sim.ts';
import { seeded } from '../random.ts';
import { Projector } from '../../projection/projector.ts';
import { sha } from './storage.ts';
import {
  command,
  decide,
  observeDecision,
  policyView,
  type Policy,
  type SearchStats,
} from './policy.ts';
import { lossPriority, point, eventsSince, type TracePoint } from './forensics.ts';
import type { Deck, Entry } from './decks.ts';

export type Seat = 'A' | 'B';
export type GameResult = {
  seed: number;
  seat: Seat;
  decks: [string, string];
  score: number | null;
  inputDigest?: string;
  commands: number;
  rounds: number;
  latency: number[];
  opponentLatency?: number[];
  searches?: SearchStats[];
  opponentSearches?: SearchStats[];
  auditedPositions?: number;
  nodes: number;
  end: string;
};
export type Loss = {
  priority: number;
  game: GameResult;
  trace: TracePoint[];
  endEvents: ReturnType<typeof eventsSince>;
};
export type Match = { game: GameResult; loss?: Loss };
export type Conditions = {
  seed: number;
  openList?: boolean;
  maxCommands?: number;
  timeoutMs?: number;
  traces?: boolean;
};
export class ArenaFailure extends Error {
  constructor(
    public readonly kind: 'illegal' | 'error',
    public readonly game: GameResult,
    public readonly trace: TracePoint[],
    cause: unknown,
    public readonly endEvents: ReturnType<typeof eventsSince> = [],
  ) {
    super(
      kind +
        ' at seed ' +
        game.seed +
        ', seat ' +
        game.seat +
        ', input ' +
        game.commands +
        ': ' +
        String(cause),
      { cause },
    );
  }
}
function own({ leader, base, deck }: Deck) {
  return { leader, base, deck: structuredClone(deck) };
}

// Seats, lists, opening draws and host stream are fixed within a pair.
// Only the two policy assignments change. Policy RNG is never the host RNG.
export function playGame(
  a: Entry,
  b: Entry,
  candidate: Policy,
  opponent: Policy,
  seat: Seat,
  opts: Conditions,
): Match {
  const { seed } = opts;
  const gameId = 'offline-arena';
  const local = new LocalGame(
    {
      gameId,
      players: [
        { id: 'A', ...own(a) },
        { id: 'B', ...own(b) },
      ],
    },
    seeded(seed),
  );
  const make = (id: Seat, list: Entry, enemy: Deck) => ({
    agent: (id === seat ? candidate : opponent).create({
      seat: id,
      own: own(list),
      ...(opts.openList ? { openList: own(enemy) } : {}),
    }),
    // Fresh opaque handles. A policy seed depends only on its own list
    // and seat. Neither the host RNG nor the opponent list contributes.
    p: new Projector(gameId, { role: 'player', playerId: id }),
    rand: seeded(parseInt(sha('decision/' + id + '/' + list.id).slice(0, 8), 16)),
  });
  const sides = { A: make('A', a, b), B: make('B', b, a) };
  let state: GameState = local.state,
    since = 0;
  const trace: TracePoint[] = [];
  const inputs: string[] = [];
  const submit = (input: Parameters<typeof local.submit>[0]) => {
    inputs.push(JSON.stringify(input));
    return local.submit(input);
  };
  const game: GameResult = {
    seed,
    seat,
    decks: [a.id, b.id],
    score: null,
    latency: [],
    opponentLatency: [],
    searches: [],
    opponentSearches: [],
    auditedPositions: 0,
    commands: 0,
    rounds: 0,
    nodes: 0,
    end: 'cutoff',
  };
  try {
    while (!state.result && game.commands < (opts.maxCommands ?? 1500)) {
      const actor = state.execution.decision?.playerId;
      if (actor !== 'A' && actor !== 'B') throw new Error('Missing host decision');
      const current = sides[actor];
      const inactive = sides[actor === 'A' ? 'B' : 'A'];
      if (inactive.agent.observe) inactive.agent.observe(policyView(inactive.p.project(state)));
      const forced = forcedInput(state);
      game.rounds = state.round;
      if (forced && !current.agent.observe && !current.agent.acted) {
        state = submit(forced);
        game.commands++;
        continue;
      }
      const view = current.p.project(state);
      observeDecision(current.agent, state, view);
      if (forced) {
        state = submit(forced);
        current.agent.acted?.(policyView(view), {
          option: 0,
          picks: forced.selections.map(() => 0),
        });
        game.commands++;
        continue;
      }
      const start = performance.now();
      const answer = decide(current.agent, state, actor, view, current.rand(2 ** 32));
      const elapsed = performance.now() - start;
      if (current.agent.sample && auditHidden(current.agent.sample, state, actor, current.p, view))
        game.auditedPositions!++;
      if (answer.search)
        (actor === seat ? game.searches! : game.opponentSearches!).push(answer.search);
      if (actor === seat) {
        game.latency.push(elapsed);
        game.nodes += answer.nodes ?? 0;
        if (opts.traces) {
          trace.push(point(view, seat, answer, since));
          since = view.events.length;
        }
      } else game.opponentLatency!.push(elapsed);
      if (elapsed > (opts.timeoutMs ?? 5000)) {
        game.end = 'timeout';
        return { game };
      }
      const input = current.p.command(state, command(view, answer.move));
      state = submit(input);
      current.agent.acted?.(policyView(view), answer.move);
      game.commands++;
    }
    game.inputDigest = sha(inputs.join('\n'));
    game.rounds = state.round;
    if (state.result) {
      game.end = state.result.reason;
      game.score = state.result.winner === null ? 0.5 : Number(state.result.winner === seat);
    }
    return {
      game,
      ...(game.score === 0 && trace.length
        ? {
            loss: {
              game,
              trace,
              priority: lossPriority(trace),
              endEvents: eventsSince(sides[seat].p.project(state), since),
            },
          }
        : {}),
    };
  } catch (e) {
    game.inputDigest = sha(inputs.slice(0, game.commands).join('\n'));
    game.end = e instanceof IllegalInput ? 'illegal' : 'error';
    throw new ArenaFailure(
      game.end === 'illegal' ? 'illegal' : 'error',
      game,
      trace,
      e,
      opts.traces ? eventsSince(sides[seat].p.project(state), since) : [],
    );
  }
}
export function pair(a: Entry, b: Entry, x: Policy, y: Policy, opts: Conditions) {
  return (['A', 'B'] as const).map(seat => playGame(a, b, x, y, seat, opts));
}
