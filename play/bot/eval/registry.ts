import { greedy, random } from './anchors.ts';
import type { Policy } from './policy.ts';

export type Spec = { id: string; budget: number; work?: number; timed?: boolean };
// An anchor takes exactly one scripted decision. A timed policy must have
// a repeatable work limit for both the routing and hidden-slot controls.
export function fixed(spec: Spec): Spec {
  return { ...spec, timed: false, work: isAnchor(spec) ? 1 : (spec.work ?? spec.budget) };
}
export function resolvePolicy({ id }: Spec): Policy {
  if (id === 'greedy') return greedy;
  if (id === 'random') return random;
  throw new Error('Unregistered arena policy ' + id);
}
export function isAnchor(spec: Spec) {
  return spec.id === 'greedy' || spec.id === 'random';
}
