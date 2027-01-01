// Each actor owns one loopback client for the lifetime of a worker.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { searchPolicy } from '../agent.ts';
import { assertInvariance } from '../eval/invariance.ts';
import { storage } from '../eval/storage.ts';
import { unpack } from '../nn/wire.ts';
import { prediction } from '../nn/network.ts';
import { RemoteNetwork } from './remote.ts';
import { trajectory, type Settings } from './trajectory.ts';
import type { Pairing } from './mix.ts';
import type { Budget } from '../search.ts';

export function createActor(name: string, port = 8721, alpha = 1) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(name)) throw new Error('Expected model name');
  const dir = join(storage, 'models', name, 'export');
  const network = new RemoteNetwork(dir, port);
  const neural = { network, alpha };
  return {
    dir,
    network,
    policy: (budget: Budget) => searchPolicy('puct', budget, undefined, false, neural),
    play: (job: Pairing, settings: Omit<Settings, 'text' | 'neural'>) =>
      trajectory(job, { ...settings, text: network.text, neural }),
    close: () => network.close(),
  };
}

// CLI preflight only. No training games or scheduler are started here.
if (import.meta.main) {
  const actor = createActor(process.argv[2] ?? '', Number(process.argv[3] ?? 8721));
  const { dir, network: server } = actor;
  try {
    const file = join(storage, 'check', server.text ? 'B.swu' : 'A.swu');
    const rows = [...unpack(readFileSync(file))];
    const refs = JSON.parse(readFileSync(join(dir, 'reference.json'), 'utf8')) as [
      number[],
      number[],
    ][];
    let maxAbs = 0;
    if (rows.length !== refs.length || !rows.length) throw new Error('Missing reference data');
    for (let i = 0; i < rows.length; i += 8) {
      const result = server.eval(rows.slice(i, i + 8));
      for (const [j, out] of result.entries()) {
        const [p, v] = refs[i + j]!;
        const expected = prediction(Float32Array.from(p), Float32Array.from(v));
        maxAbs = Math.max(
          maxAbs,
          Math.abs(out.value - expected.value),
          ...out.prior.map((x, k) => Math.abs(x - expected.prior[k]!)),
        );
      }
    }
    if (!Number.isFinite(maxAbs) || maxAbs >= 1e-4)
      throw new Error('Actor parity failed ' + maxAbs);
    const invariant = assertInvariance(actor.policy({ ms: 100, work: 32 }));
    console.log(
      JSON.stringify({ checkpoint: server.pin, positions: rows.length, maxAbs, invariant }),
    );
  } finally {
    actor.close();
  }
}
