// Greedy drives a fixed public trajectory. On the first eligible action
// each round, compare all CPU batch sizes on that exact turn and RNG seed.
// Rotate their order to avoid giving one setting the warm cache every time.
import { join } from 'node:path';
import { storage } from '../eval/storage.ts';
import { greedy } from '../eval/anchors.ts';
import { playGame } from '../eval/arena.ts';
import { readSplit, roster } from '../eval/manifest.ts';
import type { Policy } from '../eval/policy.ts';
import { searchPolicy } from '../agent.ts';
import { CpuNetwork } from './ort.ts';
import { cpuBatchSize } from './guide.ts';
import type { Network } from './network.ts';

const name = process.argv[2] ?? '';
const mode = process.argv[3] ?? 'mean';
if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) || !['mean', 'loss', 'compare'].includes(mode))
  throw new Error('Expected AST model name and mean, loss or compare');
const cpu = new CpuNetwork(join(storage, 'models', name, 'export'));
if (cpu.text) throw new Error('Expected AST model');
let rows = 0,
  inference = 0,
  measured = 0;
const network: Network = {
  eval(inputs) {
    const start = performance.now();
    const out = cpu.eval(inputs);
    inference += performance.now() - start;
    rows += inputs.length;
    return out;
  },
};
const configs = [300, 1000].flatMap(ms =>
  mode === 'compare'
    ? [false, true].map(virtualMean => ({ ms, batchSize: cpuBatchSize, virtualMean }))
    : [1, 2, 4, 8].map(batchSize => ({ ms, batchSize, virtualMean: mode === 'mean' })),
);
const agents = configs.map(({ ms, batchSize, virtualMean }) =>
  searchPolicy('puct', { ms, timed: true }, undefined, false, {
    network,
    alpha: 0.5,
    batchSize,
    virtualMean,
  }),
);
const results = configs.map(c => ({
  ...c,
  turns: 0,
  depth: 0,
  visits: 0,
  rows: 0,
  nodes: 0,
  msTotal: 0,
  inference: 0,
}));
const fixture: Policy = {
  name: 'timed batch comparison',
  create(setup) {
    const probes = agents.map(p => p.create(setup)),
      driver = greedy.create(setup);
    let round = 0;
    return {
      sample: probes[0]!.sample,
      observe(v) {
        for (const p of probes) p.observe!(v);
      },
      acted(v, m) {
        for (const p of probes) p.acted!(v, m);
      },
      decide(t) {
        const d = t.view.decision;
        if (
          d.kind === 'action' &&
          t.view.round > round &&
          t.view.round <= 5 &&
          d.options.length >= 3
        ) {
          round = t.view.round;
          const all = [];
          for (let offset = 0; offset < probes.length; offset++) {
            const i = (offset + measured) % probes.length;
            inference = rows = 0;
            const start = performance.now();
            const a = probes[i]!.decide(t);
            all.push({
              i,
              ms: performance.now() - start,
              depth: a.search?.depth,
              visits: a.search?.visits,
              nodes: a.nodes,
              rows,
              inference,
            });
          }
          if (all.every(v => v.visits)) {
            measured++;
            for (const r of all) {
              const result = results[r.i]!;
              result.turns++;
              result.depth += r.depth!;
              result.visits += r.visits!;
              result.nodes += r.nodes!;
              result.rows += r.rows;
              result.msTotal += r.ms;
              result.inference += r.inference;
            }
          }
        }
        return driver.decide(t);
      },
    };
  },
};
for (const split of ['val-seen-leaders', 'val-unseen-cards']) {
  const entries = roster(readSplit(split), 78133);
  for (let i = 0; i < 4; i++) {
    const { game } = playGame(entries[2 * i]!, entries[2 * i + 1]!, fixture, greedy, 'A', {
      seed: 78133 + i,
      timeoutMs: 20000,
      traces: false,
    });
    if (game.score === null) throw new Error('Incomplete fixture');
    console.error(split, i, measured);
  }
}
cpu.close();
if (measured < 16) throw new Error('Insufficient matched searches');
for (const c of results)
  console.log(
    JSON.stringify({
      ...c,
      hash: cpu.hash,
      meanDepth: c.depth / c.turns,
      visitsPerSec: (1000 * c.visits) / c.msTotal,
      nodesPerSec: (1000 * c.nodes) / c.msTotal,
      msPerRow: c.inference / c.rows,
    }),
  );
