import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { Position } from '../nn/encode.ts';
import { pack } from '../nn/wire.ts';
import { prediction, type Network } from '../nn/network.ts';
import { loadText, type FrozenText } from '../nn/text.ts';
import layout from '../nn/layout.json';

// Optional cloud training actor only. CPU arena and search use CpuNetwork.
export class RemoteNetwork implements Network {
  private readonly worker: Worker;
  readonly text?: FrozenText;
  readonly pin: string;
  constructor(
    dir: string,
    private readonly port = 8721,
    transport?: Worker,
  ) {
    const meta = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
    if (
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      meta.arch !== 'entity-128x2-v1' ||
      !isDeepStrictEqual(meta.layout, layout) ||
      !['A', 'B'].includes(meta.variant) ||
      !/^[a-f0-9]{64}$/.test(meta.checkpoint)
    )
      throw new Error('Incompatible actor model');
    if (meta.variant === 'B') this.text = loadText();
    if ((this.text?.hash ?? null) !== meta.text) throw new Error('Mismatched actor cache');
    this.pin = meta.checkpoint;
    this.worker = transport ?? new Worker(join(import.meta.dir, 'transport.ts'));
  }
  eval(rows: readonly Position[]) {
    if (!rows.length || rows.length > 8) throw new Error('Expected 1-8 actor leaves');
    const body = Buffer.concat(rows.map(pack));
    const response = new SharedArrayBuffer(4 * (1 + rows.reduce((n, r) => n + 3 + r.a, 0)));
    const status = new Int32Array(response, 0, 1);
    this.worker.postMessage({ body, response, port: this.port, pin: this.pin });
    if (Atomics.wait(status, 0, 0, 26000) === 'timed-out') throw new Error('Actor deadline');
    if (status[0] !== 1) throw new Error('Inference server failure ' + status[0]);
    const data = new Float32Array(response, 4);
    let at = 0;
    return rows.map(p => {
      const start = at;
      at += p.a + 3;
      return prediction(data.subarray(start, at - 3), data.subarray(at - 3, at));
    });
  }
  close() {
    void this.worker.terminate();
  }
}
