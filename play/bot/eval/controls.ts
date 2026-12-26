import type { Manifest } from './manifest.ts';
import { summary } from './ratings.ts';
import type { GameResult } from './arena.ts';
import type { scorePairs } from './tactics.ts';

export function assess(
  match: GameResult[],
  selfPlay: GameResult[],
  versusGreedy: GameResult[],
  tactics: ReturnType<typeof scorePairs>,
  anchor: boolean,
) {
  const main = summary(match),
    self = summary(selfPlay),
    baseline = summary(versusGreedy);
  const completed = [main, self, baseline].every(x => x.games > 0 && x.finished === x.games);
  const mirrored =
    selfPlay.length % 2 === 0 &&
    selfPlay.every((g, i) => {
      const other = selfPlay[i ^ 1]!;
      return (
        g.score !== null &&
        other.score !== null &&
        g.score + other.score === 1 &&
        g.seed === other.seed &&
        g.decks[0] === other.decks[0] &&
        g.decks[1] === other.decks[1] &&
        g.commands === other.commands &&
        g.rounds === other.rounds &&
        g.end === other.end &&
        g.inputDigest === other.inputDigest
      );
    });
  const controls = {
    selfPlay: mirrored && self.score !== null && self.score >= 0.45 && self.score <= 0.55,
    greedy: baseline.winRate !== null && baseline.winRate > 0.9,
    complete: completed,
    invariance: true,
    tactical: tactics.total >= 100 && tactics.total === tactics.both,
  };
  const status =
    !completed || !controls.selfPlay
      ? 'failed'
      : anchor
        ? 'calibration'
        : controls.greedy && controls.tactical
          ? 'eligible'
          : 'failed';
  return { main, self, baseline, controls, status } as const;
}

// A small ablation can pass its controls. Session qualification also
// requires actual closed-list coverage with the prescribed opponent.
export function qualification(
  result: ReturnType<typeof assess>,
  split: Manifest['split'],
  openList: boolean,
  againstGreedy: boolean,
) {
  if (result.status !== 'eligible') return result.status;
  return split === 'val-seen-leaders' &&
    !openList &&
    againstGreedy &&
    result.baseline.distinctDecks >= 500 &&
    result.baseline.finished >= 500 &&
    result.baseline.meanMs < 1000
    ? 'eligible'
    : 'controls-passed';
}
