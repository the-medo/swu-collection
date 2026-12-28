import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Tensor } from 'onnxruntime-node';
// The synchronous binding keeps the seeded engine call stack synchronous.
// Its private ABI is pinned to 1.23.2. Run bench.ts on any runtime upgrade.
import { binding, initOrt } from 'onnxruntime-node/dist/binding.js';
import { bundledCatalog } from '../../cards/catalog.ts';
import { sha } from '../eval/storage.ts';
import { precompute } from './card-features.ts';
import type { Position } from './encode.ts';
import { prediction, type Network } from './network.ts';
import { loadText, type FrozenText } from './text.ts';
import layout from './layout.json';

type Batch = Pick<Position, 'actions' | 'links' | 'picks' | 'entities' | 'relations'>;
function pad(rows: readonly Position[], n: number, a: number, w: number): Batch {
  if (rows.length === 1) return rows[0]!;
  const b = rows.length;
  const entities = new Float32Array(b * n * w),
    relations = new Uint8Array(b * n * n),
    actions = new Float32Array(b * a * layout.action),
    links = new Int32Array(b * a * 2),
    picks = new Float32Array(b * a * n);
  for (const [i, p] of rows.entries()) {
    entities.set(p.entities, i * n * w);
    actions.set(p.actions, i * a * layout.action);
    links.set(p.links, i * a * 2);
    if (p.n === n) {
      relations.set(p.relations, i * n * n);
      picks.set(p.picks, i * a * n);
    } else {
      for (let j = 0; j < p.n; j++)
        relations.set(p.relations.subarray(j * p.n, (j + 1) * p.n), (i * n + j) * n);
      for (let j = 0; j < p.a; j++)
        picks.set(p.picks.subarray(j * p.n, (j + 1) * p.n), (i * a + j) * n);
    }
  }
  return { entities, relations, actions, links, picks };
}

export class CpuNetwork implements Network {
  private readonly session;
  readonly text?: FrozenText;
  readonly hash: string;
  readonly width: number;

  constructor(dir: string, precision: 'fp32' | 'int8' = 'fp32', threads = 1) {
    const meta = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
    if (
      meta.arch !== 'entity-128x2-v1' ||
      !isDeepStrictEqual(meta.layout, layout) ||
      !['A', 'B'].includes(meta.variant)
    )
      throw new Error('Incompatible model layout');
    if (meta.variant === 'B') this.text = loadText();
    if ((this.text?.hash ?? null) !== meta.text) throw new Error('Mismatched text release');
    this.width = layout.live + layout.ast + (this.text ? layout.text : 0);
    const file = join(dir, precision + '.onnx');
    this.hash = sha(readFileSync(file));
    if (this.hash !== meta.weights[precision]) throw new Error('ONNX checksum mismatch');
    if (!Number.isInteger(threads) || threads < 1 || threads > 8)
      throw new Error('Invalid CPU thread count');
    precompute(bundledCatalog.data.cards);
    initOrt();
    this.session = new binding.InferenceSession();
    this.session.loadModel(file, {
      intraOpNumThreads: threads,
      interOpNumThreads: 1,
      executionMode: 'sequential',
      graphOptimizationLevel: 'all',
      executionProviders: ['cpu'],
    });
  }
  logits(rows: readonly Position[]) {
    const b = rows.length,
      w = this.width;
    if (!b || rows.some(p => p.width !== w || !p.a || !p.n))
      throw new Error('Empty or mismatched batch');
    const n = Math.max(...rows.map(p => p.n)),
      a = Math.max(...rows.map(p => p.a));
    const data = pad(rows, n, a, w);
    const result = this.session.run(
      {
        entities: new Tensor('float32', data.entities, [b, n, w]),
        relations: new Tensor('uint8', data.relations, [b, n, n]),
        actions: new Tensor('float32', data.actions, [b, a, layout.action]),
        links: new Tensor('int32', data.links, [b, a, 2]),
        picks: new Tensor('float32', data.picks, [b, a, n]),
      },
      { policy: null, value: null },
      {},
    );
    const policy = result.policy!.data as Float32Array,
      value = result.value!.data as Float32Array;
    if (policy.length !== b * a || value.length !== b * 3)
      throw new Error('Unexpected prediction shape');
    return rows.map((p, i) => ({
      policy: policy.subarray(i * a, i * a + p.a),
      value: value.subarray(3 * i, 3 * i + 3),
    }));
  }
  eval(rows: readonly Position[]) {
    return this.logits(rows).map(x => prediction(x.policy, x.value));
  }
  close() {
    this.session.dispose();
  }
}
