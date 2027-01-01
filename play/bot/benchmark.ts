import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { disclosureSatisfied } from '../engine/disclose.ts';
import { advance, createGame, versions } from '../engine/index.ts';
import type { EngineInput, GameConfig, GameState } from '../engine/index.ts';
import type { RandomSource } from '../host/session.ts';
import targets from '../testing/fixtures/meta-targets.json';
import { seeded, shuffled } from './random.ts';
import { simStep, type SimInput } from './sim.ts';

const decks = shuffled(
  targets.top8.filter(
    d => d.leader && d.base && !d.secondLeader && d.cards.some(c => c.board === 1),
  ),
  seeded(1595),
);

export function tournamentGame(n: number): GameConfig {
  const seat = (i: number, id: string) => {
    const d = decks[i % decks.length]!;
    return {
      id,
      leader: d.leader!,
      base: d.base!,
      deck: d.cards
        .filter(c => c.board === 1)
        .map(({ cardId, quantity }) => ({ cardId, quantity })),
    };
  };
  return { gameId: 'bench-' + n, players: [seat(n * 2, 'A'), seat(n * 2 + 1, 'B')] };
}

// Frozen workload, independent of the search policy. Mix scripted progress with
// randomized ordering, choices, targets, payments, and passes.
export function drive(state: GameState, rng: RandomSource, policy: RandomSource): SimInput {
  const { gameId, revision: expectedRevision } = state;
  const { random, decision: d } = state.execution;
  if (random)
    return {
      gameId,
      expectedRevision,
      type: 'random',
      requestId: random.id,
      values: random.bounds.map(upper => rng(upper)),
    };
  if (!d) throw new Error('Unsettled state');
  const disclosure = d.selection?.disclose;
  const options = shuffled(d.options, policy).filter(
    o =>
      !disclosure ||
      o.intent.kind === 'decline-effect' ||
      disclosureSatisfied(disclosure.required, disclosure.icons, d.selection!.cards),
  );
  const option =
    (policy(4) === 0
      ? undefined
      : (options.find(
          o => o.intent.kind === 'attack' && state.cards[o.intent.defender]?.zone === 'base',
        ) ??
        options.find(o => o.intent.kind === 'play') ??
        options.find(o => o.intent.kind === 'attack') ??
        options.find(o => o.intent.kind === 'use-ability') ??
        options.find(o => o.intent.kind === 'take-initiative'))) ?? options[0]!;
  const selections: string[] = [];
  const s = d.selection;
  if (s && option.intent.kind !== 'decline-effect') {
    const count = s.disclose ? s.max : d.kind === 'resource' ? s.max : s.min;
    let budget = s.budget?.max ?? Infinity;
    const quantum = s.allocation?.quantum ?? 1;
    const cards = shuffled(s.cards, policy);
    if (s.budget) cards.sort((a, b) => s.budget!.costs[a]! - s.budget!.costs[b]!);
    for (const id of cards) {
      const cost = s.budget?.costs[id] ?? 0;
      const limit = s.allocation?.limits[id] ?? 1;
      for (
        let i = quantum;
        i <= limit && selections.length + quantum <= count && cost <= budget;
        i += quantum
      ) {
        for (let j = 0; j < quantum; j++) selections.push(id);
        budget -= cost;
      }
    }
  }
  const frame = state.execution.frames[0];
  const effect = frame?.kind === 'effect' ? frame.effect.kind : undefined;
  return {
    gameId,
    expectedRevision,
    type: 'decision',
    playerId: d.playerId,
    decisionId: d.id,
    optionId: option.id,
    selections,
    ...(effect === 'name-card' ? { namedCardId: 'battlefield-marine' } : {}),
    ...(effect === 'choose-number' ? { chosenNumber: 0 } : {}),
  };
}

type Step = (state: GameState, input: SimInput) => GameState;
export function benchmark(step: Step, games = 40, start = 0) {
  const times: number[] = [];
  const digest = createHash('sha256');
  const leaders = new Set<string>();
  let decisions = 0;
  let actions = 0;
  for (let n = start - 4; n < start + games; n++) {
    const i = n < start ? n + games + 100 : n;
    const config = tournamentGame(i);
    const rng = seeded(0x5010 + i),
      policy = seeded(0x1234 + i);
    let state = createGame(config);
    if (n >= start) for (const p of config.players) leaders.add(p.leader);
    while (!state.result) {
      if (state.revision >= 1500) throw new Error('Command cap in ' + state.gameId);
      const input = drive(state, rng, policy);
      const now = performance.now();
      const next = step(state, input);
      const elapsed = performance.now() - now;
      if (n >= start) {
        times.push(elapsed);
        if (input.type === 'decision') decisions++;
        if (state.execution.decision?.kind === 'action') actions++;
        digest.update(JSON.stringify([input, next.execution.decision, next.result]));
      }
      state = next;
    }
    if (n >= start) digest.update(JSON.stringify(state.cards));
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    engine: versions.engine,
    games,
    start,
    leaders: leaders.size,
    steps: times.length,
    decisions,
    actions,
    meanMs: mean,
    p50Ms: times[Math.floor(times.length * 0.5)],
    p95Ms: times[Math.floor(times.length * 0.95)],
    stepsPerSecond: 1000 / mean,
    digest: digest.digest('hex'),
  };
}

// Original authoritative input, decision, result and final-card traces,
// captured on 85bf5564 before introducing the simulator or the 1.6 catalog.
export function assertFrozen(result: ReturnType<typeof benchmark>) {
  assert.equal(result.start, 0);
  if (result.games === 40)
    assert.equal(result.digest, '4e04e3144f809ddc716d3d2c096dece3525331bb35c7ef0bc9431bfc431d7039');
  else if (result.games === 100)
    assert.equal(result.digest, '2e98edd187832f291705bb9f1bb5d7455ba94ea05ae5b6bec3cfcf5f3d8516a8');
  else throw new Error('No historical trace for this workload');
}

if (import.meta.main) {
  const games = Number(Bun.argv[2] ?? 40);
  const step =
    Bun.argv[3] === 'sim'
      ? simStep
      : (state: GameState, input: EngineInput) => advance(state, input).state;
  const result = benchmark(step, games);
  console.log(JSON.stringify(result));
  if (games === 40 || games === 100) assertFrozen(result);
}
