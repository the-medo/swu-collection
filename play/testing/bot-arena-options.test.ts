import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchPolicy } from '../bot/agent.ts';
import { Knowledge } from '../bot/beliefs/knowledge.ts';
import { assertInvariance, invariantPosition } from '../bot/eval/invariance.ts';
import { projector } from '../bot/eval/policy.ts';
import { fixed } from '../bot/eval/registry.ts';
import { evaluate } from '../bot/evaluate.ts';
import { options } from '../bot/moves.ts';
import { guideForSeat, type PriorSource } from '../bot/nn/guide.ts';
import type { Network } from '../bot/nn/network.ts';
import { profile } from '../bot/profile.ts';
import { Search } from '../bot/search.ts';
import { anchorCells, arenaOptions } from '../bot/training/arena.ts';
import { syntheticPrior, training } from './bot-positions.ts';

const args = ['--run', 'probe', '--a', 'check', '--a-only'];
const cells = (...extra: string[]) =>
  anchorCells('A', 'check', 'hash', arenaOptions([...args, ...extra]).comparison);

test('anchor diagnostics preserve the default matrix and pin each requested blend and opening', () => {
  const ordinary = cells();
  expect(ordinary.map(c => c.key)).toEqual([
    'A-raw-0',
    'A-pure-300',
    'A-pure-1000',
    'A-blend-300',
    'A-blend-1000',
  ]);
  expect(ordinary[1]!.x.network!.priorSource).toBe('neural');
  expect(ordinary[1]!.x.network!.learnedOpenings).toBeFalse();
  const custom = cells(
    '--alphas',
    '0,0.5,0.75,1',
    '--budgets',
    '300',
    '--prior-source',
    'heuristic',
    '--learned-openings',
  );
  expect(custom[0]).toEqual(ordinary[0]!);
  expect(custom.slice(1).map(c => c.x.network!.alpha)).toEqual([0, 0.5, 0.75, 1]);
  expect(new Set(custom.map(c => c.key)).size).toBe(5);
  for (const { x, y } of custom.slice(1)) {
    expect(x.timed).toBeTrue();
    expect(x.network!.priorSource).toBe('heuristic');
    expect(x.network!.learnedOpenings).toBeTrue();
    expect(fixed(x).network).toEqual(x.network);
    expect(y).toEqual({ id: 'ef22785e', budget: 300, timed: true });
  }
});

test('reject ambiguous diagnostics and keep promotion settings and local caps separate', () => {
  for (const value of ['', '0,', '0,,1', '0.5,.50', 'NaN', 'Infinity', '-1', '1.1', '0xff'])
    expect(() => cells('--alphas', value)).toThrow('alphas');
  expect(() => cells('--budgets', '300,300')).toThrow('budgets');
  expect(() => cells('--budgets', '0')).toThrow('budgets');
  expect(() => cells('--prior-source', 'random')).toThrow('prior-source');
  expect(() => cells('--workers', '9')).toThrow();
  expect(() => cells('--cloud', '--workers', '257')).toThrow();
  expect(cells('--cloud', '--workers', '256')).toHaveLength(5);
  for (const override of [
    ['--alphas', '0'],
    ['--budgets', '300'],
    ['--prior-source', 'heuristic'],
    ['--learned-openings'],
    ['--search-only'],
  ])
    expect(() => cells('--gate-against', 'old', ...override)).toThrow('promotion gate');
});

test('the generator accepts 256 cloud workers and still enforces the local cap before scheduling', () => {
  // An intentionally insufficient disk quota stops the accepted maximum
  // at preflight. This needs no deck data, server or actual actor processes.
  const check = (...args: string[]) => {
    const result = Bun.spawnSync([
      process.execPath,
      '--no-env-file',
      join(import.meta.dir, '../bot/training/generate.ts'),
      '--run',
      'worker-limit',
      '--plan-only',
      '--ast-only',
      '--disk-gb',
      '1',
      ...args,
    ]);
    expect(result.exitCode).not.toBe(0);
    return result.stderr.toString();
  };
  expect(check('--cloud', '--workers', '256')).toContain('artifact quota');
  expect(check('--cloud', '--workers', '257')).toContain('Invalid actor options');
  expect(check('--workers', '9')).toContain('Invalid actor options');
});

test('anchor-check launches only the three learned-opening AST searches against the pin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anchor-'));
  try {
    writeFileSync(join(dir, 'bun'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
    const result = Bun.spawnSync(
      [
        'bash',
        'play/bot/training/cloud.sh',
        'anchor-check',
        ...args.slice(0, 4),
        '--budgets',
        '300',
      ],
      {
        cwd: join(import.meta.dir, '../..'),
        env: { ...process.env, PATH: dir + ':' + process.env.PATH },
      },
    );
    expect(result.exitCode).toBe(0);
    const command = result.stdout.toString().trim().split('\n');
    expect(command.slice(0, 2)).toEqual(['--no-env-file', 'play/bot/training/arena.ts']);
    const { comparison, v } = arenaOptions(command.slice(2));
    expect(v['a-only']).toBeTrue();
    expect(comparison).toEqual({
      alphas: [0.5, 0.75, 1],
      budgets: [300],
      priorSource: 'neural',
      learnedOpenings: true,
      raw: false,
    });
    expect(
      anchorCells('A', 'check', 'hash', comparison).every(c => c.y.id === 'ef22785e'),
    ).toBeTrue();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const net = (last: boolean): Network => ({
  eval: rows =>
    rows.map(p => ({
      prior: Array.from({ length: p.a }, (_, i) => Number(i === (last ? p.a - 1 : 0))),
      value: 0.6,
    })),
});

test('heuristic priors ignore neural action logits at every depth but still blend signed values', () => {
  const s = invariantPosition(false);
  const own = training[0]!,
    seat = 'alice';
  const ctx = { seat, profile: profile(own), names: [], avoid: new Set<string>() };
  const k = new Knowledge({ seat, own }, syntheticPrior);
  k.observe(projector(s.gameId, seat, 42).project(s));
  const run = (priorSource: PriorSource, alpha: number, last: boolean) => {
    const guide = guideForSeat(k, syntheticPrior, { network: net(last), priorSource, alpha })([s]);
    const tree = new Search([s], ctx, { ms: 300, visits: 96 }, 29, 0, undefined, guide);
    const roots = tree.run(options(s, ctx).slice(0, 3), 'puct');
    expect(tree.depth).toBeGreaterThan(2);
    return roots.map(r => {
      const w = r.worlds[0]!;
      const sign = w.s.execution.decision!.playerId === seat ? 1 : -1;
      expect(w.value).toBeCloseTo(
        (1 - alpha) * evaluate(w.s, seat, ctx.profile) + alpha * sign * 0.6,
      );
      if (priorSource === 'heuristic') expect(w.prior!.every(p => p > 0)).toBeTrue();
      return [r.visits, r.value, w.prior];
    });
  };
  expect(run('heuristic', 0.5, false)).toEqual(run('heuristic', 0.5, true));
  expect(run('neural', 0, false)).not.toEqual(run('neural', 0, true));
  for (const priorSource of ['heuristic', 'neural'] as const)
    expect(
      assertInvariance(
        searchPolicy('puct', { ms: 100, work: 45 }, syntheticPrior, false, {
          priorSource,
          network: net(false),
          alpha: priorSource === 'heuristic' ? 0.5 : 0,
        }),
      ),
    ).toBeTrue();
});
