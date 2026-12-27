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
};
// An anchor takes exactly one scripted decision. A timed policy must have
// a repeatable work limit for both the routing and hidden-slot controls.
export function fixed(spec: Spec): Spec {
  return { ...spec, timed: false, work: isAnchor(spec) ? 1 : (spec.work ?? spec.budget) };
}
export function resolvePolicy(
  { id, budget, work, timed, uniform }: Spec,
  replay?: readonly Boundary[],
): Policy {
  if (id === 'beam' || id === 'puct')
    return searchPolicy(id, { ms: budget, work, timed, replay }, undefined, uniform);
  if (id === 'greedy') return greedy;
  if (id === 'random') return random;
  throw new Error('Unregistered arena policy ' + id);
}
export function isAnchor(spec: Spec) {
  return spec.id === 'greedy' || spec.id === 'random';
}
