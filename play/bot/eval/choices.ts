import { disclosureComplete } from '../../view/disclosure.ts';
import type { VisibleDecision } from '../../view/types.ts';

export type Selection = NonNullable<VisibleDecision['selection']>;
export function descending(cards: readonly string[], score: (id: string) => number) {
  const scores = cards.map(score);
  return cards.map((_, i) => i).sort((a, b) => scores[b]! - scores[a]!);
}

// Complete a whole option at once. Ordering follows preference except where
// a more expensive pick would leave no legal way to cover the required minimum.
export function complete(s: Selection, order: number[], want: number): number[] | undefined {
  const out: number[] = [];
  if (s.disclose) {
    const required = s.disclose.required.slice();
    for (const i of order) {
      let useful = false;
      for (const value of s.disclose.icons[s.cards[i]!] ?? []) {
        const at = required.indexOf(value);
        if (at >= 0) {
          required.splice(at, 1);
          useful = true;
        }
      }
      if (useful || out.length < s.min) out.push(i);
      if (!required.length && out.length >= s.min) break;
    }
    return out.length <= s.max &&
      disclosureComplete(
        s.disclose,
        out.map(i => s.cards[i]!),
      )
      ? out
      : undefined;
  }
  const quantum = s.allocation?.quantum ?? 1;
  let budget = s.budget?.max ?? Infinity;
  const count = Math.max(s.min, Math.min(want, s.max));
  for (const [k, i] of order.entries()) {
    const id = s.cards[i]!;
    const cost = s.budget?.costs[id] ?? 0;
    const limit = s.allocation?.limits[id] ?? 1;
    if (s.budget && out.length + 1 < s.min) {
      const need = s.min - out.length - 1;
      const rest = order
        .slice(k + 1)
        .map(j => s.budget!.costs[s.cards[j]!]!)
        .sort((a, b) => a - b);
      if (rest.length < need || cost + rest.slice(0, need).reduce((a, b) => a + b, 0) > budget)
        continue;
    }
    for (
      let n = quantum;
      n <= limit && out.length + quantum <= count && cost * quantum <= budget;
      n += quantum
    ) {
      for (let j = 0; j < quantum; j++) out.push(i);
      budget -= cost * quantum;
    }
    if (out.length >= count) break;
  }
  return out.length >= s.min ? out : undefined;
}
