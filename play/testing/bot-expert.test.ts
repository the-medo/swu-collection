import { expect, test } from 'bun:test';
import { LocalGame } from '../host/session.ts';
import { searchPolicy } from '../bot/agent.ts';
import { invariantPosition } from '../bot/eval/invariance.ts';
import { decide, observeDecision, projector } from '../bot/eval/policy.ts';
import { quota } from '../bot/eval/storage.ts';
import { options } from '../bot/moves.ts';
import { profile } from '../bot/profile.ts';
import { noisyPrior, Search } from '../bot/search.ts';
import { simulationCopy } from '../bot/sim.ts';
import { baseline } from '../bot/training/baseline.ts';
import { pairChecksum, physicalCpus, timeoutOnly } from '../bot/training/arena.ts';
import type { GameResult } from '../bot/eval/arena.ts';
import { leagueSchema, opponentFor } from '../bot/training/league.ts';
import { playouts } from '../bot/training/trajectory.ts';
import { training, syntheticPrior } from './bot-positions.ts';
import { choose } from './helpers.ts';

test('expert mulligans respond to the learned prior while the warm start keeps its profiler', () => {
  const deck = training[0]!;
  const game = new LocalGame(
    {
      gameId: 'expert-opening',
      initiativeChooser: 'alice',
      players: [
        { id: 'alice', ...deck },
        { id: 'bob', ...training[1]! },
      ],
    },
    max => max - 1,
  );
  const state = game.submit(
    choose(game.state, i => i.kind === 'initiative' && i.playerId === 'alice'),
  );
  const view = projector(state.gameId, 'alice', 71).project(state);
  const run = (learnedOpenings: boolean, action: number) => {
    const agent = searchPolicy('puct', { ms: 100, work: 32 }, syntheticPrior, false, {
      learnedOpenings,
      alpha: 0.5,
      network: {
        eval: rows =>
          rows.map(p => ({
            prior: Array.from({ length: p.a }, (_, i) => Number(i === action)),
            value: 0,
          })),
      },
    }).create({ seat: 'alice', own: deck });
    observeDecision(agent, state, view);
    return decide(agent, state, 'alice', view, 13);
  };
  const warm = run(false, 0);
  expect(warm).toEqual(run(false, 1));
  const left = run(true, 0),
    right = run(true, 1);
  expect(left).toEqual(run(true, 0));
  expect(left.move).not.toEqual(right.move);
  for (const answer of [left, right]) {
    expect(answer.nodes).toBe(warm.nodes);
    expect(answer.policy).toHaveLength(2);
    expect(answer.policy.every(item => item.p >= 0.05)).toBeTrue();
    expect(answer.policy.find(item => item.move.option === answer.move.option)!.p).toBeGreaterThan(
      0.65,
    );
  }
});

test('playout budgets are stratified and independent of the host random stream', () => {
  const a = playouts(34),
    b = playouts(34);
  for (let i = 0; i < 100; i++) {
    const block = Array.from({ length: 4 }, () => a());
    expect(block).toEqual(Array.from({ length: 4 }, () => b()));
    expect(block.filter(n => 16 <= n && n <= 24)).toHaveLength(3);
    expect(block.filter(n => 96 <= n && n <= 160)).toHaveLength(1);
  }
  const prior = [0.8, 0.2, 0];
  const noisy = noisyPrior(prior, 64);
  expect(noisy).toEqual(noisyPrior(prior, 64));
  expect(noisy).not.toEqual(noisyPrior(prior, 63));
  expect(noisy.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  expect(noisy[2]).toBeGreaterThan(0);
  expect(prior).toEqual([0.8, 0.2, 0]);
});

test('actual root visits include common worlds and the last partial batch', () => {
  const ctx = {
    seat: 'alice',
    profile: profile(training[0]!),
    names: [],
    avoid: new Set<string>(),
  };
  const s = invariantPosition(false);
  const legal = options(s, ctx).slice(0, 3);
  const run = (visits: number) => {
    const batches: number[] = [];
    const tree = new Search(
      [s, simulationCopy(s)],
      ctx,
      { ms: 300, visits, explore: visits >= 96 },
      42,
      0,
      undefined,
      {
        alpha: 0.5,
        batchSize: 8,
        virtualMean: true,
        eval(rows) {
          batches.push(rows.length);
          return rows.map(({ choices }) => ({
            value: 0.2,
            prior: choices.map(() => 1 / choices.length),
          }));
        },
      },
    );
    const roots = tree.run(legal, 'puct');
    expect(roots.reduce((n, r) => n + r.visits, 0)).toBe(visits);
    expect(roots.every(r => r.visits >= 2)).toBeTrue();
    expect(batches.every(n => n > 0 && n <= 8)).toBeTrue();
    return roots.map(r => [r.visits, r.value]);
  };
  for (const n of [16, 23, 97, 160]) expect(run(n)).toEqual(run(n));
  expect(() => run(1)).toThrow('cover all roots');
  for (const budget of [
    { visits: 20, work: 5 },
    { visits: 20, timed: true },
    { visits: 161 },
    { explore: true },
  ])
    expect(() => new Search([s], ctx, { ms: 100, ...budget }, 8, 0)).toThrow();
});

test('each league block balances seats and samples only promoted members or the anchor', () => {
  const member = (name: string) => ({ name, pin: name.repeat(64) });
  const league = leagueSchema.parse({
    current: member('c'),
    past: [member('a'), member('b')],
    generation: 4,
    alpha: 0.5,
    anchor: baseline,
  });
  const past: string[] = [];
  for (let start = 0; start < 300; start += 10) {
    const block = Array.from({ length: 10 }, (_, i) => opponentFor(league, 33, i + start));
    expect(block.filter(e => e.seat === 'A')).toHaveLength(5);
    expect(block.filter(e => e.pool === 'latest' && e.pin === league.current.pin)).toHaveLength(6);
    expect(block.filter(e => e.pool === 'anchor' && e.pin === baseline)).toHaveLength(1);
    const historical = block.filter(e => e.pool === 'past');
    expect(historical).toHaveLength(3);
    for (const e of historical) {
      expect(league.past.some(m => m.pin === e.pin)).toBeTrue();
      past.push(e.name);
    }
  }
  expect(new Set(past).size).toBe(2);
  expect(past.filter(x => x === 'b').length).toBeGreaterThan(past.length / 2);
  const first = { ...league, past: [] };
  for (let i = 0; i < 10; i++) {
    const rival = opponentFor(first, 33, i);
    if (rival.pool !== 'anchor') expect(rival.pin).toBe(first.current.pin);
  }
  expect(() =>
    leagueSchema.parse({ ...league, current: { ...league.current, name: '../unsafe' } }),
  ).toThrow();
  expect(quota(false, 40)).toBe(40_000_000_000);
  expect(() => quota(false, 41)).toThrow();
  expect(quota(true, 300)).toBe(300_000_000_000);
});

test('a saved gate pair binds the trial key, budgets, policies and results', () => {
  const x = {
    id: 'neural',
    budget: 300,
    network: { name: 'latest', hash: 'a', raw: false, alpha: 0.5 },
  };
  const y = { ...x, network: { ...x.network, hash: 'b' } };
  const result = { games: [], errors: [] };
  const sha = pairChecksum('k', x, y, result);
  expect(pairChecksum('k', x, y, { ...result, checksum: sha })).toBe(sha);
  expect(pairChecksum('other', x, y, result)).not.toBe(sha);
  expect(pairChecksum('k', y, x, result)).not.toBe(sha);
  expect(pairChecksum('k', { ...x, budget: 1000 }, y, result)).not.toBe(sha);
  expect(pairChecksum('k', x, y, { ...result, errors: ['invalid'] })).not.toBe(sha);
});

test('timed arena workers respect cpusets and do not share sibling cores', () => {
  const cpus = '# CPU,Socket,Core\n0,0,0\n1,0,0\n2,0,1\n3,0,1\n4,1,0\n5,1,0';
  expect(physicalCpus(cpus, '0-5', 48)).toEqual([0, 2, 4]);
  expect(physicalCpus(cpus, '1,3-5', 2)).toEqual([1, 3]);
  expect(() => physicalCpus(cpus, '6', 4)).toThrow();
  expect(() => physicalCpus(cpus, 'all', 4)).toThrow();
});

test('a timeout rerun requires an entire arena with no other failures', () => {
  const game: GameResult = {
    seed: 4,
    seat: 'A',
    decks: ['a', 'b'],
    score: 0,
    inputDigest: 'digest',
    commands: 84,
    rounds: 8,
    nodes: 1,
    latency: [1],
    auditedPositions: 42,
    end: 'defeat',
  };
  const timeout = {
    ...game,
    seat: 'B' as const,
    score: null,
    end: 'timeout',
    inputDigest: undefined,
  };
  const pair = { games: [game, timeout], errors: [] };
  expect(timeoutOnly([pair])).toBeTrue();
  expect(timeoutOnly([pair, undefined])).toBeFalse();
  expect(timeoutOnly([{ ...pair, errors: ['bad game'] }])).toBeFalse();
  expect(timeoutOnly([{ ...pair, games: [game, game] }])).toBeFalse();
  expect(timeoutOnly([{ ...pair, games: [timeout] }])).toBeFalse();
  for (const end of ['illegal', 'error', 'cutoff'])
    expect(timeoutOnly([{ ...pair, games: [timeout, { ...timeout, end }] }])).toBeFalse();
});
