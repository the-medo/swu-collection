import { join } from 'node:path';
import { storage } from './storage.ts';
import type { CpuNetwork } from '../nn/ort.ts';
import type { PriorSource } from '../nn/guide.ts';
import type { Boundary } from '../search.ts';
import { searchPolicy } from '../agent.ts';
import { greedy, random } from './anchors.ts';
import type { Policy } from './policy.ts';

export type Spec = {
  id: string;
  budget: number;
  work?: number;
  timed?: boolean;
  uniform?: boolean;
  network?: {
    name: string;
    hash: string;
    alpha: number;
    raw: boolean;
    learnedOpenings?: boolean;
    priorSource?: PriorSource;
  };
};
// An anchor takes exactly one scripted decision. A timed policy must have
// a repeatable work limit for both the routing and hidden-slot controls.
export function fixed(spec: Spec): Spec {
  return { ...spec, timed: false, work: isAnchor(spec) ? 1 : (spec.work ?? spec.budget) };
}
const nets = new Map<string, CpuNetwork>();
export function resolvePolicy(
  { id, budget, work, timed, uniform, network }: Spec,
  replay?: readonly Boundary[],
): Policy {
  if (id === 'ef22785e') {
    const { original } =
      require('../training/baseline.ts') as typeof import('../training/baseline.ts');
    return original()('puct', { ms: budget, work, timed, replay }, undefined, uniform);
  }
  if (id === 'neural' && network) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(network.name)) throw new Error('Invalid model name');
    if (!nets.has(network.hash)) {
      const { CpuNetwork } = require('../nn/ort.ts') as typeof import('../nn/ort.ts');
      const model = new CpuNetwork(join(storage, 'models', network.name, 'export'));
      if (model.hash !== network.hash) throw new Error('Changed model during arena run');
      nets.set(model.hash, model);
    }
    return searchPolicy('puct', { ms: budget, work, timed, replay }, undefined, uniform, {
      network: nets.get(network.hash)!,
      alpha: network.alpha,
      raw: network.raw,
      learnedOpenings: network.learnedOpenings,
      priorSource: network.priorSource,
    });
  }
  if (id === 'beam' || id === 'puct')
    return searchPolicy(id, { ms: budget, work, timed, replay }, undefined, uniform);
  if (id === 'greedy') return greedy;
  if (id === 'random') return random;
  throw new Error('Unregistered arena policy ' + id);
}
export function isAnchor(spec: Spec) {
  return spec.id === 'greedy' || spec.id === 'random';
}
