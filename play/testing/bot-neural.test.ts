import { test, expect } from 'bun:test';
import { LocalGame } from '../host/session.ts';
import { searchPolicy } from '../bot/agent.ts';
import { assertInvariance, invariantPosition } from '../bot/eval/invariance.ts';
import { projector, decide, observeDecision } from '../bot/eval/policy.ts';
import { options } from '../bot/moves.ts';
import { profile } from '../bot/profile.ts';
import { evaluate } from '../bot/evaluate.ts';
import { Search } from '../bot/search.ts';
import { simulationCopy } from '../bot/sim.ts';
import { guideForSeat, type Guide } from '../bot/nn/guide.ts';
import { prediction, type Network } from '../bot/nn/network.ts';
import { Knowledge } from '../bot/beliefs/knowledge.ts';
import { training, syntheticPrior } from './bot-positions.ts';
import { choose, step } from './early-set-completion-helpers.ts';

const deck = training[0]!,
  ctx = { seat: 'alice', profile: profile(deck), names: [], avoid: new Set<string>() };
const uniform = (n: number) => Array<number>(n).fill(1 / n);
const fixed: Network = { eval: rows => rows.map(p => ({ prior: uniform(p.a), value: 0.6 })) };

test('neural policy and value on the acting seat, including opponent leaves and fail-closed output', () => {
  const state = invariantPosition(false);
  const k = new Knowledge({ seat: 'alice', own: deck }, syntheticPrior);
  k.observe(projector(state.gameId, 'alice', 42).project(state));
  const guide = guideForSeat(k, syntheticPrior, { alpha: 0.5, network: fixed })([state]);
  const legal = options(state, ctx);
  const tree = new Search([state], ctx, { ms: 100, work: 1 }, 9, 0, undefined, guide);
  const roots = tree.run(legal, 'puct');
  for (const r of roots) {
    const w = r.worlds[0]!;
    const sign = w.s.execution.decision!.playerId === 'alice' ? 1 : -1;
    expect(w.value).toBeCloseTo(evaluate(w.s, 'alice', ctx.profile) * 0.5 + sign * 0.3);
    expect(r.visits).toBe(1);
    expect(w.prior?.length).toBeGreaterThan(0);
  }
  const bad = (network: Network) =>
    guideForSeat(k, syntheticPrior, { alpha: 1, network })([state]).eval([
      { s: state, world: 0, choices: legal },
    ]);
  expect(() => bad({ eval: () => [] })).toThrow('Incomplete neural batch');
  expect(() => bad({ eval: () => [{ prior: [NaN], value: NaN }] })).toThrow(
    'Invalid neural evaluation',
  );
  expect(() => prediction(new Float32Array([NaN]), new Float32Array(3))).toThrow();
});

test('batches cross common worlds, flush partial virtual visits and preserve replay boundaries', () => {
  const state = invariantPosition(false);
  const legal = options(state, ctx).slice(0, 3);
  function run() {
    const batches: number[][] = [];
    const guide: Guide = {
      alpha: 1,
      batchSize: 4,
      eval(rows) {
        batches.push(rows.map(x => x.world));
        return rows.map(({ choices }) => ({ prior: uniform(choices.length), value: 0.4 }));
      },
    };
    const tree = new Search(
      [state, simulationCopy(state)],
      ctx,
      { ms: 100, timed: true },
      823,
      0,
      111,
      guide,
    );
    const roots = tree.run(legal, 'puct');
    expect(tree.cutoff).toBe(111);
    expect(tree.depth).toBeGreaterThanOrEqual(3);
    expect(batches.some(group => group.includes(0) && group.includes(1))).toBeTrue();
    expect(batches.filter(g => g.length === 4).length).toBeGreaterThan(1);
    expect(roots.every(r => r.visits >= 2 && r.values.every(v => v === 0.4))).toBeTrue();
    expect(roots.reduce((n, r) => n + r.visits, 0)).toBeGreaterThan(6);
    return { batches, results: roots.map(r => [r.visits, r.value]), nodes: tree.nodes };
  }
  expect(run()).toEqual(run());
});

test('changing invisible slots leaves raw and blended decisions invariant', () => {
  for (const raw of [false, true])
    expect(
      assertInvariance(
        searchPolicy('puct', { ms: 100, work: 45 }, syntheticPrior, false, {
          network: fixed,
          alpha: 0.5,
          raw,
        }),
      ),
    ).toBeTrue();
});

test('raw policy chooses opening offers without search, PUCT compares setup pairs at matched plies', () => {
  const game = new LocalGame(
    {
      gameId: 'test-neural',
      initiativeChooser: 'alice',
      players: [
        { id: 'alice', ...deck },
        { id: 'bob', ...training[1]! },
      ],
    },
    max => max - 1,
  );
  const net: Network = {
    eval: rows =>
      rows.map(p => ({
        prior: Array.from({ length: p.a }, (_, i) => Number(i === p.a - 1)),
        value: 0.25,
      })),
  };
  const agent = searchPolicy('puct', { ms: 0 }, syntheticPrior, false, {
    alpha: 1,
    raw: true,
    network: net,
  }).create({ seat: 'alice', own: deck });
  const p = projector('test-neural', 'alice', 50);
  const chooseLast = () => {
    const state = game.state,
      view = p.project(state);
    observeDecision(agent, state, view);
    const ans = decide(agent, state, 'alice', view, 13);
    expect(ans.move).toEqual(options(state, ctx).at(-1)!.move);
    expect(ans.nodes).toBe(0);
    expect(ans.value).toBe(0.25);
  };
  chooseLast();
  game.submit(choose(game.state, i => i.kind === 'initiative' && i.playerId === 'alice'));
  chooseLast();
  while (game.state.execution.decision!.kind === 'mulligan')
    game.submit(choose(game.state, i => i.kind === 'mulligan' && !i.take));
  chooseLast();
  const state = game.state;
  const choices = options(state, ctx);
  // Constant predictions make the paired correction observable: equal
  // matched plies cancel exactly even if a branch has unequal visit depth.
  const tree = new Search(
    [state, simulationCopy(state)],
    ctx,
    { ms: 100, work: 105 },
    49,
    0,
    undefined,
    {
      batchSize: 4,
      alpha: 1,
      eval: rows => rows.map(({ choices }) => ({ value: 0.2, prior: uniform(choices.length) })),
    },
  );
  const roots = tree.run(choices, 'puct');
  expect(tree.depth).toBeGreaterThan(2);
  expect(roots.every(r => r.choice.move.picks.length === 2 && r.worlds.length === 2)).toBeTrue();
  expect(roots.every(r => Math.abs(r.value - roots[0]!.value) < 0.004)).toBeTrue();
});

test('the simulated rival learns only from our public cards across roots', () => {
  const root = invariantPosition(false);
  const leaf = step(simulationCopy(root), 'pass');
  const k = new Knowledge({ seat: 'alice', own: deck }, syntheticPrior);
  k.observe(projector(root.gameId, 'alice', 84).project(root));
  let belief: Float32Array | undefined;
  const factory = guideForSeat(k, syntheticPrior, {
    alpha: 0.5,
    network: {
      eval(rows) {
        const row = rows[0]!;
        belief = row.entities.slice(3 * row.width, 4 * row.width);
        return fixed.eval(rows);
      },
    },
  });
  const read = () => {
    factory([root]).eval([{ s: leaf, world: 0, choices: options(leaf, ctx) }]);
    return belief!;
  };
  expect(leaf.execution.decision!.playerId).toBe('bob');
  const initial = read();
  const a = root.players.alice!;
  for (const id of [a.hand[0]!, a.resources[0]!, a.deck[0]!]) root.cards[id]!.cardId = 'open-fire';
  expect(read()).toEqual(initial);
  const move = a.hand.shift()!;
  a.discard.push(move);
  root.cards[move]!.zone = 'discard';
  const informed = read();
  expect(informed).not.toEqual(initial);
  expect(read()).toEqual(informed);
  factory([root]).eval([{ s: root, world: 0, choices: options(root, ctx) }]);
  expect(belief).not.toEqual(informed);
});
