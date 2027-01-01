// CPU parity and latency on an actual, variable-shape decision corpus.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { storage } from '../eval/storage.ts';
import { CpuNetwork } from './ort.ts';
import { unpack } from './wire.ts';

const dir = process.argv[2]!,
  threads = Number(process.argv[3] ?? 1);
const meta = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
const rows = [...unpack(readFileSync(join(storage, 'check', meta.variant + '.swu')))];
const refs = JSON.parse(readFileSync(join(dir, 'reference.json'), 'utf8')) as [
  number[],
  number[],
][];
if (rows.length !== refs.length || rows.length < 128)
  throw new Error('Missing reference positions');
const best = (values: number[]) => values.indexOf(Math.max(...values));

for (const precision of ['fp32', 'int8'] as const) {
  const model = new CpuNetwork(dir, precision, threads);
  for (const batch of [1, 8]) {
    let maxAbs = 0,
      equal = 0,
      meanValueError = 0;
    const groups = [];
    for (let start = 0; start < rows.length; start += batch) {
      const group = rows.slice(start, start + batch);
      groups.push(group);
      for (const [j, out] of model.logits(group).entries()) {
        const [p, v] = refs[start + j]!;
        equal += Number(best(p) === best(Array.from(out.policy)));
        for (const [k, x] of out.policy.entries()) maxAbs = Math.max(maxAbs, Math.abs(x - p[k]!));
        for (const [k, x] of out.value.entries()) {
          const error = Math.abs(x - v[k]!);
          maxAbs = Math.max(maxAbs, error);
          meanValueError += error / (rows.length * 3);
        }
      }
    }
    if (!Number.isFinite(maxAbs) || (precision === 'fp32' && maxAbs >= 1e-4))
      throw new Error('Bun parity failed ' + maxAbs);
    const runs: number[] = [];
    for (let r = 0; r < 5; r++)
      for (const g of groups) {
        const begin = performance.now();
        const pred = model.eval(g);
        runs.push((performance.now() - begin) / g.length);
        if (
          pred.some(
            (q, i) =>
              q.prior.length !== g[i]!.a ||
              Math.abs(q.value) > 1 ||
              Math.abs(q.prior.reduce((x, y) => x + y, 0) - 1) > 1e-6,
          )
        )
          throw new Error('Invalid prediction');
      }
    runs.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        variant: meta.variant,
        hash: model.hash,
        precision,
        batch,
        threads,
        rows: rows.length,
        maxAbs,
        top1: equal / rows.length,
        meanValueError,
        ms: runs.reduce((a, b) => a + b) / runs.length,
        p50: runs[runs.length >> 1],
        p95: runs[Math.floor(0.95 * runs.length)],
      }),
    );
  }
  model.close();
}
