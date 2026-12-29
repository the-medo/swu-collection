import { seeded } from '../random.ts';
import type { GameResult } from '../eval/arena.ts';

// One sampling unit is an entire deck/chance pair. Optionally compare
// two model scores after matching both the seed and the exact lists.
export function paired(games: GameResult[], reference?: GameResult[]) {
  if (!games.length || games.length % 2 || games.some(g => g.score === null)) return null;
  if (reference && (reference.length !== games.length || reference.some(g => g.score === null)))
    return null;
  const scores: number[] = [];
  for (let i = 0; i < games.length; i += 2) {
    let sum = 0;
    for (const j of [i, i + 1]) {
      const x = games[j]!,
        y = reference?.[j] ?? games[i]!;
      if (
        x.seed !== games[i]!.seed ||
        x.decks[0] !== games[i]!.decks[0] ||
        x.decks[1] !== games[i]!.decks[1] ||
        x.seed !== y.seed ||
        x.decks[0] !== y.decks[0] ||
        x.decks[1] !== y.decks[1] ||
        x.seat !== (j === i ? 'A' : 'B') ||
        (reference && y.seat !== x.seat)
      )
        throw new Error('Unmatched arena pair');
      sum += x.score! - (reference ? y.score! : 0);
    }
    scores.push(sum / 2);
  }
  const rng = seeded(7177);
  const sample = Array.from({ length: 5000 }, () => {
    let sum = 0;
    for (let i = 0; i < scores.length; i++) sum += scores[rng(scores.length)]!;
    return sum / scores.length;
  }).sort((a, b) => a - b);
  const score = scores.reduce((a, b) => a + b) / scores.length;
  return {
    pairs: scores.length,
    score,
    interval: [sample[125], sample[4874]],
    elo:
      reference || score === 0 || score === 1 ? undefined : 400 * Math.log10(score / (1 - score)),
  };
}

// Distinguish an incomplete evaluation from a completed diagnostic failure.
// Even a full pass is a smoke result. It cannot authorize promotion.
export function controlStatus(
  assessment: { status: string },
  checks: { invariant: boolean; tactics: { both: number }; chains: Record<string, boolean> },
  missing: number,
  errors: number,
) {
  if (missing) return 'partial';
  const solved = Object.values(checks.chains);
  return !errors &&
    assessment.status === 'eligible' &&
    checks.invariant &&
    checks.tactics.both === 128 &&
    solved.length === 6 &&
    solved.every(Boolean)
    ? 'controls-passed'
    : 'failed';
}

// A failed game invalidates the run. For diagnosis only, also expose an
// interval on complete pairs, with identical exclusions on both models.
export function completePairs(games: GameResult[], reference?: GameResult[]) {
  if (games.length % 2 || (reference && reference.length !== games.length))
    throw new Error('Unequal roster lengths');
  const excluded: { seed: number; decks: [string, string] }[] = [];
  const keep: GameResult[] = [],
    other: GameResult[] = [];
  for (let i = 0; i < games.length; i += 2) {
    const row = games[i]!,
      twin = games[i + 1]!;
    if (
      [row, twin, ...(reference ? [reference[i]!, reference[i + 1]!] : [])].some(
        g => g.score === null,
      )
    ) {
      excluded.push({ seed: row.seed, decks: row.decks });
      continue;
    }
    keep.push(row, twin);
    if (reference) other.push(reference[i]!, reference[i + 1]!);
  }
  return { excluded, estimate: paired(keep, reference ? other : undefined) };
}
