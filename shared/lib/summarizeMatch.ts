import type { CrossfireMatchStatistics } from '../types/crossfire-statistics.ts';

type MatchGame = {
  isWinner?: boolean | null;
  crossfire?: { updated: number; match: CrossfireMatchStatistics };
  companion?: { gameNumber: number; match?: CrossfireMatchStatistics | null };
};
export type MatchSummary = {
  type: 'Bo1' | 'Bo3' | 'other';
  result?: 0 | 1 | 3;
  finalWins: number;
  finalLosses: number;
  status?: CrossfireMatchStatistics['status'];
  completionReason?: NonNullable<CrossfireMatchStatistics['reason']>;
};

/** A between-games forfeit, an ongoing BO3 or an abandoned match cannot be
 * reconstructed by counting individual game wins. Prefer the latest score. */
export function summarizeGames(games: readonly MatchGame[]): MatchSummary {
  let crossfire: MatchGame['crossfire'];
  let companion: MatchGame['companion'];
  let wins = 0,
    losses = 0;
  for (const game of games) {
    if (game.crossfire && (!crossfire || game.crossfire.updated > crossfire.updated))
      crossfire = game.crossfire;
    if (game.companion && (!companion || game.companion.gameNumber > companion.gameNumber))
      companion = game.companion;
    if (game.isWinner === true) wins++;
    if (game.isWinner === false) losses++;
  }
  const score = crossfire?.match ?? (companion?.match?.bestOf === 3 ? companion.match : undefined);
  if (score)
    return {
      type: score.bestOf === 3 ? 'Bo3' : 'Bo1',
      result:
        score.status !== 'complete'
          ? undefined
          : score.outcome === 'win'
            ? 3
            : score.outcome === 'loss'
              ? 0
              : 1,
      finalWins: score.wins,
      finalLosses: score.losses,
      status: score.status,
      completionReason: score.reason ?? undefined,
    };
  return {
    type: games.length === 1 ? 'Bo1' : games.length <= 3 ? 'Bo3' : 'other',
    result: wins > losses ? 3 : wins === losses ? 1 : 0,
    finalWins: wins,
    finalLosses: losses,
  };
}
